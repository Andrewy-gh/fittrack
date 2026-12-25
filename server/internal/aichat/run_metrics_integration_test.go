package aichat

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/require"
)

func TestRunMetricsCountEachRunOnce(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	ctx := context.Background()
	const userID = "aichat-run-metrics-user"
	seedAIChatRepositoryTestUser(t, pool, userID)
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	start := func() *PreparedMessageStream {
		prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "prompt", defaultModelName, "req")
		require.NoError(t, err)
		return prepared
	}
	outcomes := []string{runOutcomeCompleted, runOutcomeFailed, runOutcomeStopped, runOutcomeInterrupted}
	expect := func(name string, started float64, want map[string]float64, act func()) {
		t.Helper()
		startedBefore := testutil.ToFloat64(aiChatRunsStartedTotal)
		before := map[string]float64{}
		for _, outcome := range outcomes {
			before[outcome] = testutil.ToFloat64(aiChatRunsFinishedTotal.WithLabelValues(outcome))
		}
		act()
		require.Equal(t, started, testutil.ToFloat64(aiChatRunsStartedTotal)-startedBefore, name)
		for _, outcome := range outcomes {
			require.Equal(t, want[outcome], testutil.ToFloat64(aiChatRunsFinishedTotal.WithLabelValues(outcome))-before[outcome], "%s: %s", name, outcome)
		}
	}
	now := time.Now().UTC()

	expect("complete, then a late failure", 1, map[string]float64{runOutcomeCompleted: 1}, func() {
		run := start()
		_, _, err := repo.CompleteRun(ctx, run, "answer", "", nil, now)
		require.NoError(t, err)
		require.ErrorIs(t, repo.FailRun(ctx, run, "", ErrGenerationTimeout, now), pgx.ErrNoRows)
	})
	expect("fail", 1, map[string]float64{runOutcomeFailed: 1}, func() {
		require.NoError(t, repo.FailRun(ctx, start(), "", errors.New("provider"), now))
	})
	expect("stop twice", 1, map[string]float64{runOutcomeStopped: 1}, func() {
		run := start()
		for range 2 {
			_, err := repo.StopRun(ctx, conversation.ID, run.Run.ID, userID, now)
			require.NoError(t, err)
		}
	})
	expect("interrupt twice", 1, map[string]float64{runOutcomeInterrupted: 1}, func() {
		run := start()
		require.NoError(t, repo.InterruptRun(ctx, run, "lease expired", now))
		require.Error(t, repo.InterruptRun(ctx, run, "lease expired", now))
	})
	expect("busy conversation", 1, nil, func() {
		start()
		_, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "prompt", defaultModelName, "req")
		require.ErrorIs(t, err, ErrConversationBusy)
	})
	_, err = pool.Exec(ctx, `UPDATE ai_chat_run SET updated_at=now()-interval '1 day', generation_lease_expires_at=NULL WHERE user_id=$1 AND status='streaming'`, userID)
	require.NoError(t, err)
	expect("replace an abandoned run, then delete all history", 1, map[string]float64{runOutcomeInterrupted: 1, runOutcomeStopped: 1}, func() {
		start()
		result, err := repo.DeleteAllConversations(ctx, userID, now)
		require.NoError(t, err)
		require.Len(t, result.StoppedRunIDs, 1)
	})
}
