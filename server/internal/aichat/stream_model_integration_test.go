package aichat

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"
)

// The oracle only knows which writer holds the lease, the deltas a reader
// should see, and the first terminal decision. Nothing comes from a DB read.
type streamModel struct {
	owner    string
	expires  time.Time
	deltas   []string
	terminal string
}

func (m streamModel) owns(writer string) bool { return m.terminal == "" && m.owner == writer }
func (m streamModel) text() string            { return strings.Join(m.deltas, "") }
func (m streamModel) status() string {
	switch m.terminal {
	case "":
		return "streaming"
	case "interrupted":
		return "failed"
	default:
		return m.terminal
	}
}

func TestStreamPersistenceModel(t *testing.T) {
	// The low two bits select the winning terminal op, so the default suite
	// always exercises all four. Each seed replays independently.
	seeds := []uint64{104, 237, 62, 991}
	if raw, ok := os.LookupEnv("AICHAT_STREAM_MODEL_SEED"); ok {
		seed, err := strconv.ParseUint(raw, 10, 64)
		require.NoError(t, err, "AICHAT_STREAM_MODEL_SEED must be an unsigned decimal integer")
		seeds = []uint64{seed}
	}
	for _, seed := range seeds {
		t.Run(fmt.Sprintf("seed_%d", seed), func(t *testing.T) { exerciseStreamModel(t, seed) })
	}
}

func exerciseStreamModel(t *testing.T, seed uint64) {
	t.Logf("Replay: AICHAT_STREAM_MODEL_SEED=%d go test -count=1 -run '^TestStreamPersistenceModel$' ./internal/aichat", seed)
	r, first := pollFixture(t)
	ctx := t.Context()
	c, id, u := first.Conversation.ID, first.Run.ID, first.Run.UserID
	rng := rand.New(rand.NewPCG(seed, 1))
	now := time.Unix(1800000000, 0).UTC()
	// testing.T keeps the ordered trace and emits it on failure, even without -v.
	logOp := func(format string, args ...any) {
		t.Logf("%s %s", now.Format(time.RFC3339), fmt.Sprintf(format, args...))
	}
	load := func() *PreparedMessageStream {
		logOp("load writer snapshot")
		p, err := r.LoadPreparedRunForRecovery(ctx, id, u)
		require.NoError(t, err)
		return p
	}
	writers := [...]*PreparedMessageStream{first, load()}
	owners := [...]string{"api:first", "api:second"}
	var m streamModel
	claim := func(w int) {
		logOp("claim %s", owners[w])
		err := r.ClaimRunGeneration(ctx, writers[w].Run, runOwner{owners[w]}, now)
		if m.owner != "" && !now.After(m.expires) {
			require.ErrorIs(t, err, pgx.ErrNoRows)
			return
		}
		require.NoError(t, err)
		m.owner, m.expires = owners[w], now.Add(30*time.Second)
	}
	heartbeat := func(w int) {
		logOp("heartbeat %s", owners[w])
		ok, err := r.HeartbeatRunGeneration(ctx, writers[w].Run, runOwner{owners[w]}, now)
		require.NoError(t, err)
		require.Equal(t, m.owns(owners[w]), ok)
		if m.owns(owners[w]) {
			m.expires = now.Add(30 * time.Second)
		}
	}
	appendDelta := func(w int, delta string) {
		logOp("append %s %q", owners[w], delta)
		seq, err := r.AppendStreamChunk(ctx, writers[w], delta, m.text()+delta, now)
		if !m.owns(owners[w]) {
			require.ErrorIs(t, err, pgx.ErrNoRows)
			return
		}
		require.NoError(t, err)
		m.deltas = append(m.deltas, delta)
		require.Equal(t, int32(len(m.deltas)), seq)
	}
	poll := func(cursor int) {
		logOp("poll after %d", cursor)
		run, chunks, err := r.PollStream(ctx, c, id, u, int32(cursor))
		require.NoError(t, err)
		require.Equal(t, m.status(), run.Status)
		if m.terminal == "" {
			require.Equal(t, &m.owner, run.GenerationOwner)
			require.NotNil(t, run.LeaseExpiresAt)
			require.True(t, m.expires.Equal(*run.LeaseExpiresAt), "lease expires at %v, want %v", *run.LeaseExpiresAt, m.expires)
		} else {
			require.Equal(t, m.terminal, run.GenerationStatus)
			require.Nil(t, run.GenerationOwner)
		}
		suffix := m.deltas[cursor:]
		require.Len(t, chunks, len(suffix))
		for i, delta := range suffix {
			require.Equal(t, StreamChunk{Sequence: int32(cursor + i + 1), Delta: delta}, chunks[i])
		}
	}
	finish := func(w int, kind string) {
		tail := ""
		if kind == "completed" || kind == "failed" {
			tail = fmt.Sprintf("/tail-%d", rng.Uint32())
		}
		logOp("%s %s tail=%q", kind, owners[w], tail)
		var err error
		switch kind {
		case "completed":
			_, _, err = r.CompleteRun(ctx, writers[w], m.text()+tail, tail, nil, now)
		case "failed":
			err = r.FailRun(ctx, writers[w], m.text()+tail, errors.New("provider failed"), now)
		case "interrupted":
			err = r.InterruptRun(ctx, writers[w], "", "lease expired", now)
		case "stopped":
			// Stop is a user action, not a writer action. Repeats return the
			// already-committed result without changing it.
			stopped, err := r.StopRun(ctx, c, id, u, now)
			require.NoError(t, err)
			if m.terminal == "" {
				m.terminal = kind
			}
			require.Equal(t, m.status(), stopped.Status)
			require.Equal(t, m.text(), stopped.Text)
			require.Equal(t, int32(len(m.deltas)), stopped.Sequence)
			return
		}
		if !m.owns(owners[w]) {
			require.ErrorIs(t, err, pgx.ErrNoRows)
			return
		}
		require.NoError(t, err)
		m.terminal = kind
		if tail != "" {
			m.deltas = append(m.deltas, tail)
		}
	}

	// Attempt takeover after the original lease would have expired, but
	// before its renewal expires. Only the subsequent attempt should win.
	claim(0)
	now = now.Add(time.Duration(8+rng.IntN(12)) * time.Second)
	heartbeat(0)
	now = now.Add(25 * time.Second)
	claim(1)
	now = m.expires.Add(time.Second)
	claim(1)
	heartbeat(0)
	appendDelta(0, "stale")
	terminals := [...]string{"completed", "failed", "stopped", "interrupted"}
	for _, kind := range []string{"completed", "failed", "interrupted"} {
		finish(0, kind)
	}

	appendDelta(1, "first")
	for i := range 8 + rng.IntN(8) {
		now = now.Add(time.Second)
		switch rng.IntN(4) {
		case 0:
			heartbeat(rng.IntN(2))
		case 1:
			appendDelta(0, "late")
		default:
			appendDelta(1, fmt.Sprintf(" %d\nλ", i))
		}
		poll(rng.IntN(len(m.deltas) + 1))
	}
	appendDelta(1, " last")
	winner := terminals[seed%4]
	if winner == "interrupted" {
		// Recovery interrupts using a current snapshot after lease expiry.
		now = m.expires.Add(time.Second)
		writers[1] = load()
	}
	finish(1, winner)
	// Use a fresh terminal snapshot so rejection cannot rely solely on a
	// mismatched owner token. No conflicting commit may change replay.
	writers[1] = load()
	appendDelta(1, "too late")
	heartbeat(1)
	for _, i := range rng.Perm(len(terminals)) {
		finish(1, terminals[i])
	}
	for cursor := 0; cursor <= len(m.deltas); cursor++ {
		poll(cursor)
	}
	logOp("load terminal resume snapshot")
	saved, err := r.LoadPreparedRunForResume(ctx, c, id, u, 0)
	require.NoError(t, err)
	require.Equal(t, m.text(), saved.AssistantMessage.Content)
	require.Equal(t, int32(len(m.deltas)), saved.LastSequence)
	require.Equal(t, m.status(), saved.AssistantMessage.Status)
	require.Equal(t, m.status(), saved.Run.Status)
	require.Equal(t, m.terminal, saved.Run.GenerationStatus)
}
