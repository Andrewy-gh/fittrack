package aichat

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/stretchr/testify/require"
)

func TestOldStreamChunksArePruned(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	ctx := context.Background()
	const owner, other = "aichat-chunk-owner", "aichat-chunk-other"
	seedAIChatRepositoryTestUser(t, pool, owner)
	seedAIChatRepositoryTestUser(t, pool, other)
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	service := NewService(slog.Default(), nil, nil, repo, nil)
	now := time.Now().UTC()

	start := func(userID string) *PreparedMessageStream {
		conversation, err := repo.CreateConversation(ctx, userID)
		require.NoError(t, err)
		prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "prompt", defaultModelName, "req")
		require.NoError(t, err)
		_, err = repo.AppendStreamChunk(ctx, prepared, "first ", "first ", now)
		require.NoError(t, err)
		return prepared
	}
	finish := func(run *PreparedMessageStream, at time.Time) {
		_, _, err := repo.CompleteRun(ctx, run, "first second", "second", nil, at)
		require.NoError(t, err)
	}
	chunks := func(run *PreparedMessageStream) (n int) {
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM ai_chat_stream_chunk WHERE run_id=$1`, run.Run.ID).Scan(&n))
		return n
	}

	old, recent, theirs, running := start(owner), start(owner), start(other), start(owner)
	finish(old, now.Add(-25*time.Hour))
	finish(theirs, now.Add(-25*time.Hour))
	finish(recent, now.Add(-23*time.Hour))
	require.Equal(t, 2, chunks(old))

	finish(start(owner), now)
	require.Zero(t, chunks(old))
	require.Equal(t, 2, chunks(recent))
	require.Equal(t, 2, chunks(theirs), "another user's history is untouched")
	require.Equal(t, 1, chunks(running))

	// A very late reader still receives the whole answer.
	resume, err := repo.PrepareResume(ctx, old.Conversation.ID, old.Run.ID, owner, 1)
	require.NoError(t, err)
	done, err := service.ResumeMessageStream(ctx, resume, func(StreamChunk) error {
		t.Error("pruned chunks must not be replayed")
		return nil
	})
	require.NoError(t, err)
	require.Equal(t, "first second", done.Text)
}
