package aichat

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/stretchr/testify/require"
)

type scriptedChunkRuntime struct {
	runtime
	script func(func(string) error) (*StreamDone, error)
}

func (r scriptedChunkRuntime) StreamChat(_ context.Context, _ string, _ []RuntimeChatMessage, append func(string) error) (*StreamDone, error) {
	return r.script(append)
}

func TestChunkBatchDurability(t *testing.T) {
	for _, ending := range []string{"complete", "fail", "stop", "recovery interruption"} {
		t.Run(ending, func(t *testing.T) {
			r, p := pollFixture(t)
			// Open the pool outside the fake clock. Database I/O blocks in real
			// time without advancing the batch deadline.
			synctest.Test(t, func(t *testing.T) {
				ctx := context.Background()
				now := time.Now()
				require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, newAPIRunOwner(), now))
				chunks := func() []StreamChunk {
					_, cs, err := r.PollStream(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, 0)
					require.NoError(t, err)
					return cs
				}
				big := strings.Repeat("é", 2047)
				tail := " tail "
				providerErr := errors.New("provider failed")
				rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) {
					require.NoError(t, write(""))
					start := time.Now()
					require.NoError(t, write(" first "))
					require.Less(t, time.Since(start), 200*time.Millisecond)
					require.Len(t, chunks(), 1)
					require.NoError(t, write(big))
					require.Len(t, chunks(), 1)
					require.NoError(t, write("é"))
					require.Len(t, chunks(), 2)
					require.NoError(t, write("x"))
					time.Sleep(100 * time.Millisecond)
					require.NoError(t, write("y"))
					// The 200 ms budget starts at x, not at the most recent delta.
					time.Sleep(100 * time.Millisecond)
					synctest.Wait()
					require.Len(t, chunks(), 3)
					require.NoError(t, write(tail))
					require.Len(t, chunks(), 3)
					snapshot, e := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
					require.NoError(t, e)
					require.Equal(t, " first "+big+"éxy", snapshot.AssistantMessage.Content)
					require.Equal(t, int32(3), snapshot.LastSequence)
					switch ending {
					case "fail":
						return nil, providerErr
					case "stop":
						_, e := r.StopRun(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, now)
						require.NoError(t, e)
					case "recovery interruption":
						require.NoError(t, r.InterruptRun(ctx, p, "", interruptionReasonStalePartial, now))
					}
					return &StreamDone{}, nil
				}}
				_, err := NewService(slog.Default(), nil, rt, r, nil).StreamMessage(ctx, p, nil)
				expected := []string{" first ", big + "é", "xy"}
				switch ending {
				case "complete":
					require.NoError(t, err)
					expected = append(expected, tail)
				case "fail":
					require.ErrorIs(t, err, providerErr)
					expected = append(expected, tail)
				default:
					require.ErrorIs(t, err, context.Canceled)
				}
				cs := chunks()
				require.Len(t, cs, len(expected))
				for i, c := range cs {
					require.Equal(t, int32(i+1), c.Sequence)
					require.Equal(t, expected[i], c.Delta)
				}
				snapshot, e := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
				require.NoError(t, e)
				require.Equal(t, strings.Join(expected, ""), snapshot.AssistantMessage.Content)
				require.Equal(t, int32(len(cs)), snapshot.LastSequence)
			})
		})
	}
}

// Simulate a committed append for which the caller never received the new
// sequence or content. Failure finalization must not overwrite or reinsert it.
type lostChunkReply struct{ Repository }

func (r lostChunkReply) AppendStreamChunk(ctx context.Context, p *PreparedMessageStream, d, full string, now time.Time) (int32, error) {
	copy := *p
	m := *p.AssistantMessage
	copy.AssistantMessage = &m
	_, err := r.Repository.AppendStreamChunk(ctx, &copy, d, full, now)
	if err != nil {
		return 0, err
	}
	return 0, errors.New("commit response lost")
}

// Stop and a size-triggered flush compete for the same run lock. Either can
// win, but Stop's response must describe exactly the sequence replay returns.
func TestStopRacesChunkFlush(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, newAPIRunOwner(), time.Now()))
	var stopped *StopRunResponse
	rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) {
		require.NoError(t, write("a"))
		require.NoError(t, write("unseen"))
		c, id, u := p.Conversation.ID, p.Run.ID, p.Run.UserID
		result := make(chan error, 1)
		go func() { var e error; stopped, e = r.StopRun(ctx, c, id, u, time.Now()); result <- e }()
		err := write(strings.Repeat("b", 4096))
		require.NoError(t, <-result)
		return &StreamDone{}, err
	}}
	_, err := NewService(slog.Default(), nil, rt, r, nil).StreamMessage(ctx, p, nil)
	require.ErrorIs(t, err, context.Canceled)
	_, chunks, err := r.PollStream(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, 0)
	require.NoError(t, err)
	require.Contains(t, []string{"a", "aunseen" + strings.Repeat("b", 4096)}, stopped.Text)
	var replay string
	for _, ch := range chunks {
		replay += ch.Delta
	}
	require.Equal(t, stopped.Text, replay)
	require.Equal(t, int32(len(chunks)), stopped.Sequence)
}

func TestChunkBatchLostCommitReply(t *testing.T) {
	repo, p := pollFixture(t)
	ctx := context.Background()
	r := lostChunkReply{repo}
	rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) { return nil, write("first ") }}
	_, err := NewService(slog.Default(), nil, rt, r, nil).StreamMessage(ctx, p, nil)
	require.EqualError(t, err, "commit response lost")
	snapshot, err := repo.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, statusFailed, snapshot.Run.Status)
	require.Equal(t, "first ", snapshot.AssistantMessage.Content)
	_, cs, err := repo.PollStream(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, 0)
	require.NoError(t, err)
	require.Equal(t, []StreamChunk{{Sequence: 1, Delta: "first "}}, cs)
}

func TestDraftReplacesStreamedList(t *testing.T) {
	r, p := pollFixture(t)
	list := "1. Bench Press\n2. Incline Dumbbell Press"
	draft := &workout.CreateWorkoutRequest{}
	rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) {
		require.NoError(t, write(list))
		return &StreamDone{Text: workoutDraftSummaryMessage, WorkoutDraft: draft}, nil
	}}
	ctx := context.Background()
	var deltas []string
	done, err := NewService(slog.Default(), nil, rt, r, nil).StreamMessage(ctx, p, func(chunk StreamChunk) error {
		deltas = append(deltas, chunk.Delta)
		return nil
	})
	require.NoError(t, err)
	require.Equal(t, []string{list}, deltas)
	require.Equal(t, workoutDraftSummaryMessage, done.Text)
	saved, err := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, workoutDraftSummaryMessage, saved.AssistantMessage.Content)
}

type appendBeforeClaim struct {
	Repository
	writer *PreparedMessageStream
}

func (r appendBeforeClaim) ClaimRunGeneration(ctx context.Context, run *ChatRun, owner runOwner, now time.Time) error {
	if _, err := r.AppendStreamChunk(ctx, r.writer, "late", "late", now); err != nil {
		return err
	}
	return r.Repository.ClaimRunGeneration(ctx, run, owner, now)
}

func TestRecoveryClaimAfterCommittedAppend(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, newAPIRunOwner(), time.Now().Add(-time.Hour)))
	rt := new(mockRuntime)
	rt.On("Available").Return(true)
	svc := NewService(slog.Default(), nil, rt, appendBeforeClaim{r, p}, nil)
	require.NoError(t, svc.RecoverStreamingRun(ctx, RunRecoveryRequest{RunID: p.Run.ID, UserID: p.Run.UserID}))
	saved, err := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, generationStatusInterrupted, saved.Run.GenerationStatus)
	require.Equal(t, "late", saved.AssistantMessage.Content)
}

func TestInterruptLegacyTrimmedSnapshot(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	_, err := r.AppendStreamChunk(ctx, p, "hello ", "hello", time.Now())
	require.NoError(t, err)
	require.NoError(t, r.InterruptRun(ctx, p, "hello", interruptionReasonStalePartial, time.Now()))
	saved, err := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, "hello ", saved.AssistantMessage.Content)
}

func TestTrimmedReplyReplaysBufferedTail(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) {
		require.NoError(t, write(" hello"))
		require.NoError(t, write(" world"))
		return &StreamDone{Text: "hello world"}, nil
	}}
	var live []StreamChunk
	done, err := NewService(slog.Default(), nil, rt, r, nil).StreamMessage(ctx, p, func(c StreamChunk) error { live = append(live, c); return nil })
	require.NoError(t, err)
	require.Equal(t, "hello world", done.Text)
	saved, err := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, done.Text, saved.AssistantMessage.Content)
	_, replay, err := r.PollStream(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, 0)
	require.NoError(t, err)
	require.Equal(t, []StreamChunk{{Sequence: 1, Delta: " hello"}, {Sequence: 2, Delta: " world"}}, replay)
	require.Equal(t, replay, live)
}

type rejectCompletion struct{ Repository }

func (r rejectCompletion) CompleteRun(context.Context, *PreparedMessageStream, string, string, *workout.CreateWorkoutRequest, time.Time) (*ChatMessage, *ChatRun, error) {
	return nil, nil, errors.New("completion failed")
}

func TestFailedDraftCompletionRetiresRun(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	rt := scriptedChunkRuntime{script: func(write func(string) error) (*StreamDone, error) {
		require.NoError(t, write("1. Bench Press"))
		require.NoError(t, write("\n2. Incline Dumbbell Press"))
		return &StreamDone{Text: workoutDraftSummaryMessage, WorkoutDraft: &workout.CreateWorkoutRequest{}}, nil
	}}
	_, err := NewService(slog.Default(), nil, rt, rejectCompletion{r}, nil).StreamMessage(ctx, p, nil)
	require.EqualError(t, err, "completion failed")
	saved, err := r.LoadPreparedRunForRecovery(ctx, p.Run.ID, p.Run.UserID)
	require.NoError(t, err)
	require.Equal(t, statusFailed, saved.Run.Status)
	require.Equal(t, "1. Bench Press\n2. Incline Dumbbell Press", saved.AssistantMessage.Content)
}
