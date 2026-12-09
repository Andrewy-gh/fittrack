package aichat

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat/streamevent"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"
)

func pollFixture(t *testing.T) (Repository, *PreparedMessageStream) {
	t.Helper()
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	t.Cleanup(cleanup)
	const u = "aichat-poll-fixture"
	seedAIChatRepositoryTestUser(t, pool, u)
	t.Cleanup(func() {
		_, err := pool.Exec(context.Background(), "DELETE FROM users WHERE user_id=$1", u)
		require.NoError(t, err)
	})
	r := NewRepository(slog.Default(), db.New(pool), pool)
	ctx := context.Background()
	c, err := r.CreateConversation(ctx, u)
	require.NoError(t, err)
	p, err := r.PrepareMessageStream(ctx, c.ID, u, "hello", defaultModelName, "")
	require.NoError(t, err)
	return r, p
}

func TestStreamTerminalCommitDuringReplay(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	c, id, u := p.Conversation.ID, p.Run.ID, p.Run.UserID
	s := NewService(slog.Default(), nil, nil, r, nil)
	appendChunk := func(delta, text string) {
		_, err := r.AppendStreamChunk(ctx, p, delta, text, time.Now())
		require.NoError(t, err)
	}
	owner := newAPIRunOwner()
	expires := time.Now().Add(time.Second)
	require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, owner, expires.Add(-generationLeaseDuration)))
	appendChunk("a", "a")
	appendChunk("b", "ab")
	_, err := r.PrepareMessageStream(ctx, c, "not-owner", "unauthorized", defaultModelName, "")
	require.ErrorIs(t, err, pgx.ErrNoRows)
	_, err = r.PrepareResume(ctx, c, id, "not-owner", 0)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	_, _, err = r.PollStream(ctx, c, id, "not-owner", 0)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	_, _, err = r.PollStream(ctx, c+1, id, u, 0)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	_, err = r.StopRun(ctx, c, id, "not-owner", time.Now())
	require.ErrorIs(t, err, pgx.ErrNoRows)
	start, err := r.PrepareResume(ctx, c, id, u, 0)
	require.NoError(t, err)
	var seen []int32
	disconnect := errors.New("disconnect")
	_, err = s.ResumeMessageStream(ctx, start, func(ch StreamChunk) error { seen = append(seen, ch.Sequence); return disconnect })
	require.ErrorIs(t, err, disconnect)
	reconnect, err := r.PrepareResume(ctx, c, id, u, seen[0])
	require.NoError(t, err)
	// Reconnect near the end of the writer's lease. While the reader is
	// flushing sequence 2, the writer renews its lease and finishes.
	done, err := s.ResumeMessageStream(ctx, reconnect, func(ch StreamChunk) error {
		seen = append(seen, ch.Sequence)
		if ch.Sequence == 2 {
			ok, err := r.HeartbeatRunGeneration(ctx, p.Run, owner, time.Now())
			require.NoError(t, err)
			require.True(t, ok)
			appendChunk("c", "abc")
			_, _, err = r.CompleteRun(ctx, p, "abc", "", nil, time.Now())
			require.NoError(t, err)
			time.Sleep(time.Until(expires.Add(time.Millisecond)))
		}
		return nil
	})
	require.NoError(t, err)
	require.Equal(t, []int32{1, 2, 3}, seen)
	require.Equal(t, int32(3), done.Sequence)
	completed, ok := streamevent.ParseDoneStatus(statusCompleted)
	require.True(t, ok)
	require.Equal(t, completed, done.Status)
	require.Equal(t, "abc", done.Text)
}

// Observe completed DB reads so the test measures idle time, not query latency.
type timedPollRepository struct {
	Repository
	polled   chan int
	proceed  chan struct{}
	delays   []time.Duration
	previous time.Time
}

func (r *timedPollRepository) PollStream(ctx context.Context, c, id int32, u string, seq int32) (*ChatRun, []StreamChunk, error) {
	if !r.previous.IsZero() {
		r.delays = append(r.delays, time.Since(r.previous))
	}
	state, chunks, err := r.Repository.PollStream(ctx, c, id, u, seq)
	select {
	case r.polled <- len(chunks):
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	}
	select {
	case <-r.proceed:
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	}
	r.previous = time.Now()
	return state, chunks, err
}

func TestStreamPollBackoffAndReset(t *testing.T) {
	repo, p := pollFixture(t)
	r := &timedPollRepository{Repository: repo, polled: make(chan int), proceed: make(chan struct{})}
	s := NewService(slog.Default(), nil, nil, r, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	start, err := repo.PrepareResume(ctx, p.Conversation.ID, p.Run.ID, p.Run.UserID, 0)
	require.NoError(t, err)
	finished := make(chan error, 1)
	go func() { _, err := s.ResumeMessageStream(ctx, start, nil); finished <- err }()
	defer func() { cancel(); <-finished }()
	for i, want := range []int{0, 0, 0, 0, 1, 0} {
		select {
		case got := <-r.polled:
			require.Equal(t, want, got)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
		if i == 3 {
			_, err := repo.AppendStreamChunk(ctx, p, "new", "new", time.Now())
			require.NoError(t, err)
		}
		if i == 5 {
			break
		}
		r.proceed <- struct{}{}
	}
	for i, ms := range []int{250, 500, 1000, 1000, 250} {
		want := time.Duration(ms) * time.Millisecond
		require.GreaterOrEqual(t, r.delays[i], want-10*time.Millisecond)
		require.Less(t, r.delays[i], want+350*time.Millisecond)
	}
}

func TestStreamLeaseTakeoverFencesPreviousWriter(t *testing.T) {
	r, p := pollFixture(t)
	ctx := context.Background()
	now := time.Now()
	old := newAPIRunOwner()
	require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, old, now))
	replacement := *p.Run
	next := newAPIRunOwner()
	require.ErrorIs(t, r.ClaimRunGeneration(ctx, &replacement, next, now.Add(29*time.Second)), pgx.ErrNoRows)
	require.NoError(t, r.ClaimRunGeneration(ctx, &replacement, next, now.Add(31*time.Second)))
	ok, err := r.HeartbeatRunGeneration(ctx, p.Run, old, now)
	require.NoError(t, err)
	require.False(t, ok)
	_, err = r.AppendStreamChunk(ctx, p, "x", "x", now)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	_, _, err = r.CompleteRun(ctx, p, "stale", "", nil, now)
	require.ErrorIs(t, err, pgx.ErrNoRows)
	p.Run = &replacement
	_, err = r.AppendStreamChunk(ctx, p, "y", "y", now)
	require.NoError(t, err)
}

type stopProbeRuntime struct {
	runtime
	active bool
	ready  chan struct{}
	exit   chan error
}

func (rt *stopProbeRuntime) StreamChat(ctx context.Context, _ string, _ []RuntimeChatMessage, write func(string) error) (*StreamDone, error) {
	if err := write("a"); err != nil {
		return nil, err
	}
	close(rt.ready)
	for {
		select {
		case <-ctx.Done():
			rt.exit <- ctx.Err()
			return nil, ctx.Err()
		case <-time.After(30 * time.Millisecond):
			if rt.active {
				if err := write("x"); err != nil {
					rt.exit <- ctx.Err()
					return nil, err
				}
			}
		}
	}
}

func TestStopFromDifferentInstance(t *testing.T) {
	for _, active := range []bool{false, true} {
		name := "silent"
		if active {
			name = "active"
		}
		t.Run(name, func(t *testing.T) {
			r, p := pollFixture(t)
			ctx := context.Background()
			c, id, u := p.Conversation.ID, p.Run.ID, p.Run.UserID
			rt := &stopProbeRuntime{active: active, ready: make(chan struct{}), exit: make(chan error, 1)}
			s := NewService(slog.Default(), nil, rt, r, nil)
			owner := newAPIRunOwner()
			require.NoError(t, r.ClaimRunGeneration(ctx, p.Run, owner, time.Now()))
			g, cancel := context.WithCancel(ctx)
			defer cancel()
			finished := make(chan error, 1)
			go func() { _, err := s.executeOwnedRun(g, p, owner, cancel); finished <- err }()
			select {
			case <-rt.ready:
			case <-time.After(3 * time.Second):
				t.Fatal("writer did not start")
			}
			time.Sleep(350 * time.Millisecond)
			stopped, err := r.StopRun(ctx, c, id, u, time.Now())
			require.NoError(t, err)
			require.Equal(t, statusStopped, stopped.Status)
			select {
			case err := <-rt.exit:
				require.ErrorIs(t, err, context.Canceled)
			case <-time.After(time.Second):
				t.Fatal("remote Stop did not cancel provider")
			}
			require.ErrorIs(t, <-finished, context.Canceled)
		})
	}
}
