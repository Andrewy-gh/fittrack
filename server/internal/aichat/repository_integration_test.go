package aichat

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/billing"
	"github.com/Andrewy-gh/fittrack/server/internal/config"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRepositoryRunTimezoneSurvivesRecovery(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const userID = "aichat-zone-recovery"
	seedAIChatRepositoryTestUser(t, pool, userID)
	ctx := context.Background()
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	started := time.Date(2026, 3, 8, 4, 59, 0, 0, time.UTC)
	zoneCtx, err := withRunDate(ctx, "America/New_York", started)
	require.NoError(t, err)
	prepared, err := repo.PrepareMessageStream(zoneCtx, conversation.ID, userID, "hello", defaultModelName, "zone-recovery")
	require.NoError(t, err)
	require.Equal(t, "America/New_York", prepared.RequestTimezone)
	require.Contains(t, prepared.systemPrompt, "Current date: 2026-03-07.")
	recovered, err := repo.LoadPreparedRunForRecovery(ctx, prepared.Run.ID, userID)
	require.NoError(t, err)
	require.Equal(t, prepared.systemPrompt, recovered.systemPrompt)
	require.Equal(t, "America/New_York", recovered.RequestTimezone)
	runCtx, err := withRunDate(ctx, recovered.RequestTimezone, recovered.Run.StartedAt)
	require.NoError(t, err)
	prompt := buildChatSystemPrompt(nil, nil, runDate(runCtx, started.Add(48*time.Hour)), false)
	assert.Contains(t, prompt, "Current date: 2026-03-07.")
}

func TestRepositoryCompleteRun_PersistsWorkoutDraftJSONB(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-complete-run-user"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Build me a structured workout draft for today.", defaultModelName, "req-complete-run-jsonb")
	require.NoError(t, err)

	workoutFocus := "full body"
	weight := 50.0
	draft := &workout.CreateWorkoutRequest{
		Date:         "2026-04-22T12:00:00Z",
		WorkoutFocus: &workoutFocus,
		Exercises: []workout.ExerciseInput{
			{
				Name: "Goblet Squat",
				Sets: []workout.SetInput{
					{Weight: &weight, Reps: 10, SetType: "working"},
				},
			},
		},
	}

	require.NoError(t, repo.SetRunModel(ctx, prepared, lunaModel))
	_, run, err := repo.CompleteRun(ctx, prepared, workoutDraftSummaryMessage, "", draft, time.Date(2026, 4, 22, 16, 0, 0, 0, time.UTC))
	require.NoError(t, err)
	require.NotNil(t, run)
	assert.Equal(t, lunaModel, run.Model)
	require.NotNil(t, run.WorkoutDraft)
	assert.Equal(t, draft.Date, run.WorkoutDraft.Date)

	storedConversation, err := repo.GetConversation(ctx, conversation.ID, userID)
	require.NoError(t, err)
	require.NotNil(t, storedConversation.LatestWorkoutDraft)
	assert.Equal(t, draft.Date, storedConversation.LatestWorkoutDraft.Date)
	require.NotNil(t, storedConversation.LatestWorkoutDraft.WorkoutFocus)
	assert.Equal(t, workoutFocus, *storedConversation.LatestWorkoutDraft.WorkoutFocus)

	expectedJSON, err := json.Marshal(draft)
	require.NoError(t, err)

	var storedRunDraft []byte
	err = pool.QueryRow(ctx, "SELECT workout_draft FROM ai_chat_run WHERE id = $1 AND user_id = $2", run.ID, userID).Scan(&storedRunDraft)
	require.NoError(t, err)
	assert.JSONEq(t, string(expectedJSON), string(storedRunDraft))

	var storedLatestDraft []byte
	err = pool.QueryRow(ctx, "SELECT latest_workout_draft FROM ai_chat_conversation WHERE id = $1 AND user_id = $2", conversation.ID, userID).Scan(&storedLatestDraft)
	require.NoError(t, err)
	assert.JSONEq(t, string(expectedJSON), string(storedLatestDraft))
}

func TestRepositoryStopRun_SerializesWithConcurrentCompletion(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const (
		userID          = "aichat-stop-completion-race-user"
		advisoryLockKey = int64(242001)
	)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Finish while I try to stop you.", defaultModelName, "req-stop-completion-race")
	require.NoError(t, err)
	require.NoError(t, repo.ClaimRunGeneration(ctx, prepared.Run, newRunOwner(runOwnerKindAPI, "stop-completion-race"), time.Now().UTC()))

	_, err = pool.Exec(ctx, `
		CREATE OR REPLACE FUNCTION test_block_ai_chat_streaming_message_update()
		RETURNS trigger AS $$
		BEGIN
			IF OLD.status = 'streaming' AND NEW.status = 'completed' THEN
				PERFORM pg_advisory_xact_lock(242001);
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		CREATE TRIGGER test_block_ai_chat_streaming_message_update
		BEFORE UPDATE ON ai_chat_message
		FOR EACH ROW
		EXECUTE FUNCTION test_block_ai_chat_streaming_message_update();
	`)
	require.NoError(t, err)
	defer func() {
		_, cleanupErr := pool.Exec(context.Background(), `
			DROP TRIGGER IF EXISTS test_block_ai_chat_streaming_message_update ON ai_chat_message;
			DROP FUNCTION IF EXISTS test_block_ai_chat_streaming_message_update();
		`)
		require.NoError(t, cleanupErr)
	}()

	gate, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer gate.Release()
	_, err = gate.Exec(ctx, "SELECT pg_advisory_lock($1)", advisoryLockKey)
	require.NoError(t, err)
	defer gate.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", advisoryLockKey)

	completionResult := make(chan error, 1)
	go func() {
		_, _, completionErr := repo.CompleteRun(context.Background(), prepared, "completed response", "completed response", nil, time.Now().UTC())
		completionResult <- completionErr
	}()
	waitForAIChatRepositoryBlockedLocks(t, pool, 1)
	// The completion transaction inserted its tail before reaching the gate,
	// but a replaying reader must still see only the committed prefix.
	state, chunks, err := repo.PollStream(ctx, conversation.ID, prepared.Run.ID, userID, 0)
	require.NoError(t, err)
	require.Equal(t, statusStreaming, state.Status)
	require.Empty(t, chunks)

	type stopRunResult struct {
		response *StopRunResponse
		err      error
	}
	stopResult := make(chan stopRunResult, 1)
	go func() {
		response, stopErr := repo.StopRun(context.Background(), conversation.ID, prepared.Run.ID, userID, time.Now().UTC())
		stopResult <- stopRunResult{response: response, err: stopErr}
	}()
	waitForAIChatRunRowLock(t, pool, prepared.Run.ID, userID)

	_, err = gate.Exec(ctx, "SELECT pg_advisory_unlock($1)", advisoryLockKey)
	require.NoError(t, err)

	require.NoError(t, <-completionResult)
	stopped := <-stopResult
	require.NoError(t, stopped.err)
	require.NotNil(t, stopped.response)
	assert.Equal(t, statusCompleted, stopped.response.Status)
	assert.Equal(t, "completed response", stopped.response.Text)
	assert.Equal(t, int32(1), stopped.response.Sequence)
}

func TestRepositoryPrepareMessageStream_AllowsNextPromptWhenStopFinishesStaleCleanup(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const (
		userID          = "aichat-stop-stale-cleanup-race-user"
		advisoryLockKey = int64(242002)
	)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	stale, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Old prompt.", defaultModelName, "req-stop-stale-cleanup-old")
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		UPDATE ai_chat_run
		SET updated_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes'
		WHERE id = $1 AND user_id = $2
	`, stale.Run.ID, userID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		CREATE OR REPLACE FUNCTION test_block_ai_chat_stale_run_stop()
		RETURNS trigger AS $$
		BEGIN
			IF OLD.status = 'streaming' AND NEW.status = 'stopped' THEN
				PERFORM pg_advisory_xact_lock(242002);
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		CREATE TRIGGER test_block_ai_chat_stale_run_stop
		BEFORE UPDATE ON ai_chat_message
		FOR EACH ROW
		EXECUTE FUNCTION test_block_ai_chat_stale_run_stop();
	`)
	require.NoError(t, err)
	defer func() {
		_, cleanupErr := pool.Exec(context.Background(), `
			DROP TRIGGER IF EXISTS test_block_ai_chat_stale_run_stop ON ai_chat_message;
			DROP FUNCTION IF EXISTS test_block_ai_chat_stale_run_stop();
		`)
		require.NoError(t, cleanupErr)
	}()

	gate, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer gate.Release()
	_, err = gate.Exec(ctx, "SELECT pg_advisory_lock($1)", advisoryLockKey)
	require.NoError(t, err)
	defer gate.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", advisoryLockKey)

	type stopRunResult struct {
		response *StopRunResponse
		err      error
	}
	stopResult := make(chan stopRunResult, 1)
	go func() {
		response, stopErr := repo.StopRun(context.Background(), conversation.ID, stale.Run.ID, userID, time.Now().UTC())
		stopResult <- stopRunResult{response: response, err: stopErr}
	}()
	waitForAIChatRepositoryBlockedLocks(t, pool, 1)

	type prepareResult struct {
		prepared *PreparedMessageStream
		err      error
	}
	nextResult := make(chan prepareResult, 1)
	go func() {
		prepared, prepareErr := repo.PrepareMessageStream(context.Background(), conversation.ID, userID, "New prompt.", defaultModelName, "req-stop-stale-cleanup-new")
		nextResult <- prepareResult{prepared: prepared, err: prepareErr}
	}()
	waitForAIChatRepositoryBlockedLocks(t, pool, 2)

	_, err = gate.Exec(ctx, "SELECT pg_advisory_unlock($1)", advisoryLockKey)
	require.NoError(t, err)

	stopped := <-stopResult
	require.NoError(t, stopped.err)
	require.NotNil(t, stopped.response)
	assert.Equal(t, statusStopped, stopped.response.Status)

	next := <-nextResult
	require.NoError(t, next.err)
	require.NotNil(t, next.prepared)
	assert.Equal(t, "New prompt.", next.prepared.Prompt)

	var oldRunStatus, oldMessageStatus string
	err = pool.QueryRow(ctx, `
		SELECT run.status, message.status
		FROM ai_chat_run AS run
		JOIN ai_chat_message AS message ON message.id = run.assistant_message_id
		WHERE run.id = $1 AND run.user_id = $2
	`, stale.Run.ID, userID).Scan(&oldRunStatus, &oldMessageStatus)
	require.NoError(t, err)
	assert.Equal(t, statusStopped, oldRunStatus)
	assert.Equal(t, statusStopped, oldMessageStatus)
}

func TestRepositoryPrepareMessageStream_WaitsForStaleRunRecovery(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-recover-stale-race-user"
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	seedAIChatRepositoryTestUser(t, pool, userID)
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	stale, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Old prompt.", defaultModelName, "req-recover-stale-old")
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `UPDATE ai_chat_run SET updated_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes' WHERE id = $1`, stale.Run.ID)
	require.NoError(t, err)

	// Hold the reply so recovery stops between its run and conversation locks.
	gate, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer gate.Rollback(context.Background())
	_, err = gate.Exec(ctx, `SELECT 1 FROM ai_chat_message WHERE id = $1 FOR UPDATE`, stale.AssistantMessage.ID)
	require.NoError(t, err)

	recovered, prepared := make(chan error, 1), make(chan error, 1)
	go func() { recovered <- repo.InterruptRun(ctx, stale, interruptionReasonStalePartial, time.Now()) }()
	waitForAIChatRepositoryBlockedLocks(t, pool, 1)
	go func() {
		_, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "New prompt.", defaultModelName, "req-recover-stale-new")
		prepared <- err
	}()
	waitForAIChatRepositoryBlockedLocks(t, pool, 2)
	require.NoError(t, gate.Rollback(ctx))
	require.NoError(t, <-recovered)
	require.NoError(t, <-prepared)
}

func waitForAIChatRunRowLock(t *testing.T, pool *pgxpool.Pool, runID int32, userID string) {
	t.Helper()

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		tx, err := pool.Begin(context.Background())
		require.NoError(t, err)
		_, lockErr := tx.Exec(context.Background(), `
			SELECT 1
			FROM ai_chat_run
			WHERE id = $1 AND user_id = $2
			FOR UPDATE NOWAIT
		`, runID, userID)
		require.NoError(t, tx.Rollback(context.Background()))

		var pgErr *pgconn.PgError
		if errors.As(lockErr, &pgErr) && pgErr.Code == "55P03" {
			return
		}
		require.NoError(t, lockErr)
		time.Sleep(10 * time.Millisecond)
	}

	t.Fatal("timed out waiting for the AI chat run row to be locked")
}

func waitForAIChatRepositoryBlockedLocks(t *testing.T, pool *pgxpool.Pool, want int) {
	t.Helper()

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var count int
		err := pool.QueryRow(context.Background(), `
			SELECT COUNT(*)
			FROM pg_stat_activity
			WHERE datname = current_database()
			  AND pid <> pg_backend_pid()
			  AND wait_event_type = 'Lock'
		`).Scan(&count)
		require.NoError(t, err)
		if count >= want {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}

	t.Fatalf("timed out waiting for %d blocked PostgreSQL lock operations", want)
}

func TestRepositoryInterruptRun_RequiresLoadedGenerationSnapshot(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-interrupt-snapshot-user"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Keep generating while recovery races.", defaultModelName, "req-interrupt-snapshot")
	require.NoError(t, err)

	claimAt := time.Date(2026, 4, 22, 16, 0, 0, 0, time.UTC)
	owner := newRunOwner(runOwnerKindAPI, "stale-owner")
	err = repo.ClaimRunGeneration(ctx, prepared.Run, owner, claimAt)
	require.NoError(t, err)

	_, err = repo.AppendStreamChunk(ctx, prepared, "partial", "partial", claimAt.Add(time.Second))
	require.NoError(t, err)

	renewedLease := prepared.Run.LeaseExpiresAt.Add(generationLeaseDuration)
	heartbeatAt := claimAt.Add(5 * time.Second)
	_, err = pool.Exec(ctx, `
		UPDATE ai_chat_run
		SET generation_lease_expires_at = $1,
		    generation_heartbeat_at = $2,
		    updated_at = $2
		WHERE id = $3 AND user_id = $4
	`, renewedLease, heartbeatAt, prepared.Run.ID, userID)
	require.NoError(t, err)

	err = repo.InterruptRun(ctx, prepared, interruptionReasonStalePartial, claimAt.Add(10*time.Second))
	require.Error(t, err)
	assert.True(t, errors.Is(err, pgx.ErrNoRows), "expected stale interrupt to miss the renewed run, got %v", err)

	var runStatus, generationStatus string
	err = pool.QueryRow(ctx, `
		SELECT status, generation_status
		FROM ai_chat_run
		WHERE id = $1 AND user_id = $2
	`, prepared.Run.ID, userID).Scan(&runStatus, &generationStatus)
	require.NoError(t, err)
	assert.Equal(t, statusStreaming, runStatus)
	assert.Equal(t, generationStatusGenerating, generationStatus)

	var messageStatus, content string
	err = pool.QueryRow(ctx, `
		SELECT status, content
		FROM ai_chat_message
		WHERE id = $1 AND user_id = $2
	`, prepared.AssistantMessage.ID, userID).Scan(&messageStatus, &content)
	require.NoError(t, err)
	assert.Equal(t, statusStreaming, messageStatus)
	assert.Equal(t, "partial", content)
}

func TestRepositoryCompleteRun_PersistsWorkoutDraftWithNullByteText(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-complete-run-null-byte-draft-user"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Build me a structured workout draft for today.", defaultModelName, "req-complete-run-null-byte-draft")
	require.NoError(t, err)

	notes := "Move well\x00and stop with two reps in reserve."
	draft := &workout.CreateWorkoutRequest{
		Date:  "2026-04-22T12:00:00Z",
		Notes: &notes,
		Exercises: []workout.ExerciseInput{
			{
				Name: "Goblet Squat",
				Sets: []workout.SetInput{
					{Reps: 10, SetType: "working"},
				},
			},
		},
	}

	_, run, err := repo.CompleteRun(ctx, prepared, workoutDraftSummaryMessage, "", draft, time.Date(2026, 4, 22, 16, 0, 0, 0, time.UTC))
	require.NoError(t, err)
	require.NotNil(t, run)
	require.NotNil(t, run.WorkoutDraft)
	require.NotNil(t, run.WorkoutDraft.Notes)
	assert.NotContains(t, *run.WorkoutDraft.Notes, "\x00")
}

func TestRepositorySaveLatestWorkoutDraft_ConcurrentCallsCreateOneWorkout(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-save-draft-race-user"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	exerciseRepo := exercise.NewRepository(logger, queries)
	workoutSaver := workout.NewTxSaver(logger, exerciseRepo)
	repo := NewRepository(logger, queries, pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "Build me a structured workout draft for today.", defaultModelName, "req-save-draft-race")
	require.NoError(t, err)

	draft := &workout.CreateWorkoutRequest{
		Date: "2026-04-22T12:00:00Z",
		Exercises: []workout.ExerciseInput{
			{
				Name: "Goblet Squat",
				Sets: []workout.SetInput{
					{Reps: 10, SetType: "working"},
				},
			},
		},
	}

	_, _, err = repo.CompleteRun(ctx, prepared, workoutDraftSummaryMessage, "", draft, time.Date(2026, 4, 22, 16, 0, 0, 0, time.UTC))
	require.NoError(t, err)

	start := make(chan struct{})
	results := make(chan int32, 2)
	errs := make(chan error, 2)

	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			resp, saveErr := repo.SaveLatestWorkoutDraft(context.Background(), SaveLatestWorkoutDraftRequest{
				ConversationID: conversation.ID,
				UserID:         userID,
				SavedAt:        time.Now().UTC(),
				SaveWorkout:    workoutSaver.SaveWorkoutTx,
			})
			if saveErr != nil {
				errs <- saveErr
				return
			}
			results <- resp.WorkoutID
		}()
	}

	close(start)
	wg.Wait()
	close(results)
	close(errs)

	for saveErr := range errs {
		require.NoError(t, saveErr)
	}

	var savedWorkoutIDs []int32
	for workoutID := range results {
		savedWorkoutIDs = append(savedWorkoutIDs, workoutID)
	}
	require.Len(t, savedWorkoutIDs, 2)
	assert.Equal(t, savedWorkoutIDs[0], savedWorkoutIDs[1])

	var workoutCount int
	err = pool.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE user_id = $1", userID).Scan(&workoutCount)
	require.NoError(t, err)
	assert.Equal(t, 1, workoutCount)
}

func TestRepositoryListConversations_OrdersByRecentActivityAndScopesToUser(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-list-conversations-user"
	const otherUserID = "aichat-list-conversations-other-user"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestUser(t, pool, otherUserID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)
	now := time.Date(2026, 4, 22, 16, 0, 0, 0, time.UTC)

	newEmptyConversationID := insertAIChatRepositoryTestConversation(t, pool, userID, "Updated but no messages", now, now.Add(3*time.Hour), nil)
	olderActivityID := insertAIChatRepositoryTestConversation(t, pool, userID, "Older activity", now, now.Add(30*time.Minute), ptrTime(now.Add(30*time.Minute)))
	sameMessageOlderUpdateID := insertAIChatRepositoryTestConversation(t, pool, userID, "Same message, older update", now, now.Add(40*time.Minute), ptrTime(now.Add(45*time.Minute)))
	sameMessageNewerUpdateID := insertAIChatRepositoryTestConversation(t, pool, userID, "Same message, newer update", now, now.Add(50*time.Minute), ptrTime(now.Add(45*time.Minute)))
	newestActivityID := insertAIChatRepositoryTestConversation(t, pool, userID, "Newest activity", now, now.Add(time.Hour), ptrTime(now.Add(time.Hour)))
	insertAIChatRepositoryTestConversation(t, pool, otherUserID, "Other user's chat", now, now.Add(2*time.Hour), ptrTime(now.Add(2*time.Hour)))

	conversations, err := repo.ListConversations(ctx, userID, 50)

	require.NoError(t, err)
	require.Len(t, conversations, 5)
	assert.Equal(t, []int32{newEmptyConversationID, newestActivityID, sameMessageNewerUpdateID, sameMessageOlderUpdateID, olderActivityID}, []int32{
		conversations[0].ID,
		conversations[1].ID,
		conversations[2].ID,
		conversations[3].ID,
		conversations[4].ID,
	})
	assert.Nil(t, conversations[0].LastMessageAt)

	limited, err := repo.ListConversations(ctx, userID, 2)
	require.NoError(t, err)
	require.Len(t, limited, 2)
	assert.Equal(t, newEmptyConversationID, limited[0].ID)
	assert.Equal(t, newestActivityID, limited[1].ID)
}

func TestRepositoryDeleteConversation_CascadesAndRejectsActiveRun(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-delete-conversation-user"
	const otherUserID = "aichat-delete-conversation-other-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestUser(t, pool, otherUserID)
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "hello", defaultModelName, "req-delete")
	require.NoError(t, err)
	var sourceMessageID int32
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT id
		FROM ai_chat_message
		WHERE conversation_id = $1 AND user_id = $2
		ORDER BY id
		LIMIT 1
	`, conversation.ID, userID).Scan(&sourceMessageID))
	_, err = pool.Exec(ctx, `
		INSERT INTO user_training_profile (
			user_id,
			primary_goal,
			source_conversation_id,
			source_message_id
		) VALUES ($1, 'strength', $2, $3)
	`, userID, conversation.ID, sourceMessageID)
	require.NoError(t, err)

	assert.ErrorIs(t, repo.DeleteConversation(ctx, conversation.ID, userID), ErrConversationBusy)
	_, err = repo.GetConversation(ctx, conversation.ID, userID)
	require.NoError(t, err)

	require.NoError(t, repo.FailRun(ctx, prepared, "partial", errors.New("finished before delete"), time.Now().UTC()))
	assert.ErrorIs(t, repo.DeleteConversation(ctx, conversation.ID, otherUserID), pgx.ErrNoRows)
	require.NoError(t, repo.DeleteConversation(ctx, conversation.ID, userID))

	_, err = repo.GetConversation(ctx, conversation.ID, userID)
	assert.ErrorIs(t, err, pgx.ErrNoRows)
	for table, column := range map[string]string{
		"ai_chat_message": "conversation_id",
		"ai_chat_run":     "conversation_id",
	} {
		var count int
		require.NoError(t, pool.QueryRow(ctx, "SELECT COUNT(*) FROM "+table+" WHERE "+column+" = $1", conversation.ID).Scan(&count))
		assert.Zero(t, count, table)
	}
	var chunkCount int
	require.NoError(t, pool.QueryRow(ctx, "SELECT COUNT(*) FROM ai_chat_stream_chunk WHERE run_id = $1", prepared.Run.ID).Scan(&chunkCount))
	assert.Zero(t, chunkCount)

	var primaryGoal string
	var sourceConversationID *int32
	var remainingSourceMessageID *int32
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT primary_goal, source_conversation_id, source_message_id
		FROM user_training_profile
		WHERE user_id = $1
	`, userID).Scan(&primaryGoal, &sourceConversationID, &remainingSourceMessageID))
	assert.Equal(t, "strength", primaryGoal)
	assert.Nil(t, sourceConversationID)
	assert.Nil(t, remainingSourceMessageID)

}

func TestRepositoryPrepareMessageStream_TrialCapAllowsTwoStartsAndBlocksThird(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-trial-cap-user"
	const subscriptionID = "sub_aichat_trial_cap"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestTrialSubscription(t, pool, userID, subscriptionID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool, 2)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	first, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "first prompt", defaultModelName, "req-trial-cap-1")
	require.NoError(t, err)
	_, _, err = repo.CompleteRun(ctx, first, "first answer", "", nil, time.Now().UTC())
	require.NoError(t, err)

	second, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "second prompt", defaultModelName, "req-trial-cap-2")
	require.NoError(t, err)
	_, _, err = repo.CompleteRun(ctx, second, "second answer", "", nil, time.Now().UTC())
	require.NoError(t, err)

	third, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "third prompt", defaultModelName, "req-trial-cap-3")
	require.ErrorIs(t, err, billing.ErrTrialPromptLimitExceeded)
	assert.Nil(t, third)

	assertTrialPromptUsage(t, pool, userID, subscriptionID, 2)
	assertAIChatRunCount(t, pool, userID, conversation.ID, 2)
}

func TestGenerationPausePreservesHistoryAndTrialAllowance(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const userID, subscriptionID = "pause-user", "sub_pause"
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestTrialSubscription(t, pool, userID, subscriptionID)
	ctx := user.WithContext(context.Background(), userID)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := NewRepository(logger, db.New(pool), pool, 2)
	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	t.Setenv("OPENAI_API_KEY", "fixture")
	t.Setenv("GEMINI_API_KEY", "fixture")
	t.Setenv("GEMINI_MODEL", defaultModelName)
	t.Setenv("AI_CHAT_PRIMARY_MODEL", lunaModel)
	t.Setenv("AI_CHAT_FALLBACK", "gemini")
	t.Setenv("AI_CHAT_GENERATION_PAUSED", "true")
	access := new(mockFeatureAccessService)
	access.On("HasCurrentUserFeatureAccess", ctx, featureKeyAIChatbot).Return(true, nil)
	service := NewService(logger, access, NewGenkitRuntime(ctx, nil, config.LoadAIChat()), repo, nil)
	service.SetRecoveryDispatcher(new(mockRecoveryDispatcher))

	_, err = service.PrepareMessageStream(ctx, conversation.ID, "hello", "blocked")
	require.ErrorIs(t, err, ErrRuntimeUnavailable)
	assertNoTrialPromptUsage(t, pool, userID, subscriptionID)
	assertAIChatRunCount(t, pool, userID, conversation.ID, 0)

	// A previous instance left a queued run behind before the restart.
	old, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "earlier prompt", defaultModelName, "old")
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `UPDATE ai_chat_run SET updated_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes' WHERE id = $1`, old.Run.ID)
	require.NoError(t, err)
	_, err = service.RequestMessageRecovery(ctx, conversation.ID, "")
	require.ErrorIs(t, err, ErrRuntimeUnavailable)
	err = service.RecoverStreamingRun(ctx, RunRecoveryRequest{RunID: old.Run.ID, UserID: userID})
	require.ErrorIs(t, err, ErrRuntimeUnavailable)
	history, err := service.GetConversation(ctx, conversation.ID)
	require.NoError(t, err)
	require.NotEmpty(t, history.Messages)
	require.Equal(t, "earlier prompt", history.Messages[0].Content)
	_, err = service.PrepareResumeMessageStream(ctx, conversation.ID, old.Run.ID, 0)
	require.NoError(t, err)
	_, err = service.StopRun(ctx, conversation.ID, old.Run.ID)
	require.NoError(t, err)

	t.Setenv("AI_CHAT_GENERATION_PAUSED", "")
	resumed := NewService(logger, access, NewGenkitRuntime(ctx, nil, config.LoadAIChat()), repo, nil)
	_, err = resumed.PrepareMessageStream(ctx, conversation.ID, "hello", "after")
	require.NoError(t, err)
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 2)
}

func TestRepositoryPrepareMessageStream_DoesNotConsumeTrialPromptWhenStartFails(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()

	const userID = "aichat-trial-failed-start-user"
	const subscriptionID = "sub_aichat_trial_failed_start"

	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestTrialSubscription(t, pool, userID, subscriptionID)

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool, 2)

	missing, err := repo.PrepareMessageStream(ctx, 999999, userID, "missing conversation", defaultModelName, "req-missing")
	require.Error(t, err)
	assert.Nil(t, missing)
	assertNoTrialPromptUsage(t, pool, userID, subscriptionID)

	conversation, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)

	invalidModel, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "invalid model", "googleai/gemini-unprofiled", "req-invalid-model")
	require.ErrorIs(t, err, ErrRuntimeUnavailable)
	assert.Nil(t, invalidModel)
	assertNoTrialPromptUsage(t, pool, userID, subscriptionID)

	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "started prompt", defaultModelName, "req-started")
	require.NoError(t, err)
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 1)

	busy, err := repo.PrepareMessageStream(ctx, conversation.ID, userID, "busy prompt", defaultModelName, "req-busy")
	require.ErrorIs(t, err, ErrConversationBusy)
	assert.Nil(t, busy)
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 1)

	_, _, err = repo.CompleteRun(ctx, prepared, strings.Repeat("x", 256<<10), "", nil, time.Now().UTC())
	require.NoError(t, err)
	before, err := repo.ListMessages(ctx, conversation.ID, userID)
	require.NoError(t, err)
	_, err = repo.PrepareMessageStream(ctx, conversation.ID, userID, "short follow-up", defaultModelName, "req-over-budget")
	require.ErrorIs(t, err, errContextBudget)
	assertAIChatRunCount(t, pool, userID, conversation.ID, 1)
	after, err := repo.ListMessages(ctx, conversation.ID, userID)
	require.NoError(t, err)
	require.Equal(t, before, after)
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 1)

	fresh, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	next, err := repo.PrepareMessageStream(ctx, fresh.ID, userID, "short follow-up", defaultModelName, "req-fresh")
	require.NoError(t, err)
	err = repo.FailRun(ctx, next, "", errors.New("provider failed"), time.Now().UTC())
	require.NoError(t, err)
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 1)
}

func TestRunFailureTrialCharge(t *testing.T) {
	if testing.Short() {
		t.Skip("requires PostgreSQL")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	ctx := context.Background()
	repo := NewRepository(slog.Default(), db.New(pool), pool, 2)
	for _, scenario := range []string{"failed-start", "partial", "draft", "stopped", "budget", "max-turns", "paid", "grant", "interrupted"} {
		t.Run(scenario, func(t *testing.T) {
			userID, sub := "refund-"+scenario, "sub-refund-"+scenario
			defer pool.Exec(ctx, `DELETE FROM users WHERE user_id=$1`, userID)
			seedAIChatRepositoryTestUser(t, pool, userID)
			seedAIChatRepositoryTestTrialSubscription(t, pool, userID, sub)
			conv, err := repo.CreateConversation(ctx, userID)
			require.NoError(t, err)
			start := func() *PreparedMessageStream {
				p, err := repo.PrepareMessageStream(ctx, conv.ID, userID, "prompt", defaultModelName, "req")
				require.NoError(t, err)
				return p
			}
			now := time.Now().UTC()
			_, _, err = repo.CompleteRun(ctx, start(), "prior answer", "", nil, now)
			require.NoError(t, err)
			if scenario == "grant" {
				_, err = pool.Exec(ctx, `UPDATE stripe_subscriptions SET status='canceled' WHERE stripe_subscription_id=$1`, sub)
				require.NoError(t, err)
				_, err = pool.Exec(ctx, `INSERT INTO user_feature_access(user_id,feature_key,source) VALUES($1,'ai_chatbot','manual')`, userID)
				require.NoError(t, err)
			}
			if scenario == "paid" {
				_, err := pool.Exec(ctx, `UPDATE stripe_subscriptions SET status='active' WHERE stripe_subscription_id=$1`, sub)
				require.NoError(t, err)
			}
			p := start()
			want := 2
			switch scenario {
			case "failed-start":
				// A newer subscription must not become the destination of this refund.
				_, err = pool.Exec(ctx, `INSERT INTO stripe_subscriptions(stripe_subscription_id,user_id,stripe_customer_id,stripe_event_created_at,status)
					SELECT 'replacement',user_id,stripe_customer_id,NOW(),'active' FROM stripe_subscriptions WHERE stripe_subscription_id=$1`, sub)
				require.NoError(t, err)
				errs := make(chan error, 2)
				for i := 0; i < 2; i++ {
					go func() { errs <- repo.FailRunAfterStartError(ctx, p, newRunOwner(runOwnerKindAPI, "failed"), now) }()
				}
				a, b := <-errs, <-errs
				if a != nil {
					a, b = b, a
				}
				require.NoError(t, a)
				require.ErrorIs(t, b, pgx.ErrNoRows)
				want = 1
			case "partial":
				_, err = repo.AppendStreamChunk(ctx, p, "partial", "partial", now)
				require.NoError(t, err)
				err = repo.FailRun(ctx, p, "", errors.New("lost snapshot"), now)
			case "draft":
				draft := &workout.CreateWorkoutRequest{Date: "2026-04-22T12:00:00Z", Exercises: []workout.ExerciseInput{{Name: "Squat", Sets: []workout.SetInput{{Reps: 5, SetType: "working"}}}}}
				_, _, err = repo.CompleteRun(ctx, p, "", "", draft, now)
				require.NoError(t, err)
				require.ErrorIs(t, repo.FailRun(ctx, p, "", ErrGenerationTimeout, now), pgx.ErrNoRows)
				delivered, err := repo.LoadPreparedRunForResume(ctx, conv.ID, p.Run.ID, userID, 0)
				require.NoError(t, err)
				require.Equal(t, statusCompleted, delivered.Run.Status)
				require.Equal(t, draft, delivered.Run.WorkoutDraft)
				require.Equal(t, draft, delivered.Conversation.LatestWorkoutDraft)
			case "stopped":
				_, err = repo.StopRun(ctx, conv.ID, p.Run.ID, userID, now)
				require.NoError(t, err)
				require.ErrorIs(t, repo.FailRun(ctx, p, "", ErrGenerationTimeout, now), pgx.ErrNoRows)
			case "budget":
				err = repo.FailRun(ctx, p, "", errGenerationBudget, now)
			case "max-turns":
				g := genkit.Init(ctx)
				tool := genkit.DefineTool(g, "repeat", "Return a small result.", func(*ai.ToolContext, struct{}) (string, error) { return "ok", nil })
				genkit.DefineModelAction(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{Tools: true, Multiturn: true, SystemRole: true}}, func(context.Context, *ai.ModelRequest, any, ai.ModelStreamCallback) (*ai.ModelResponse, error) {
					return &ai.ModelResponse{Message: ai.NewModelMessage(ai.NewToolRequestPart(&ai.ToolRequest{Name: "repeat", Ref: "r", Input: map[string]any{}})), FinishReason: ai.FinishReasonStop}, nil
				})
				rt := &GenkitRuntime{available: true, g: g, modelName: defaultModelName, workoutDraftTool: tool}
				_, streamErr := NewService(slog.Default(), nil, rt, repo, nil).StreamMessage(ctx, p, nil)
				require.ErrorIs(t, streamErr, ai.ErrMaxTurnsExceeded)
				failed, err := repo.LoadPreparedRunForResume(ctx, conv.ID, p.Run.ID, userID, 0)
				require.NoError(t, err)
				require.Equal(t, statusFailed, failed.Run.Status)
				require.Empty(t, failed.AssistantMessage.Content)
				require.Nil(t, failed.Run.WorkoutDraft)
			case "paid", "grant":
				_, err = pool.Exec(ctx, `UPDATE stripe_subscriptions SET status='trialing' WHERE stripe_subscription_id=$1`, sub)
				require.NoError(t, err)
				err = repo.FailRun(ctx, p, "", ErrGenerationTimeout, now)
				want = 1
			case "interrupted":
				err = repo.InterruptRun(ctx, p, "lease expired", now)
				want = 1
			}
			require.NoError(t, err)
			assertTrialPromptUsage(t, pool, userID, sub, int32(want))
		})
	}
}

func setupAIChatRepositoryTestDatabase(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()

	dbURL := getAIChatRepositoryTestDatabaseURL()
	if dbURL == "" {
		t.Skip("Skipping database-backed AI chat repository test without DATABASE_URL")
	}

	pool, err := pgxpool.New(context.Background(), dbURL)
	require.NoError(t, err)

	if err := pool.Ping(context.Background()); err != nil {
		pool.Close()
		t.Skipf("Skipping database-backed AI chat repository test: %v", err)
	}

	tables := []string{
		"users",
		"stripe_customers",
		"stripe_subscriptions",
		"ai_chat_trial_prompt_usage",
		"ai_chat_conversation",
		"ai_chat_message",
		"ai_chat_run",
		"ai_chat_stream_chunk",
		"workout",
		"exercise",
		"set",
	}
	for _, table := range tables {
		_, err := pool.Exec(context.Background(), "ALTER TABLE "+table+" DISABLE ROW LEVEL SECURITY")
		require.NoError(t, err)
	}

	cleanupAIChatRepositoryTestUsers(t, pool)

	cleanup := func() {
		ctx := context.Background()
		cleanupAIChatRepositoryTestUsers(t, pool)

		for _, table := range tables {
			_, err := pool.Exec(ctx, "ALTER TABLE "+table+" ENABLE ROW LEVEL SECURITY")
			require.NoError(t, err)
		}

		pool.Close()
	}

	return pool, cleanup
}

func cleanupAIChatRepositoryTestUsers(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()

	testUserIDs := []string{
		"pause-user",
		"chat-local-day",
		"aichat-zone-recovery",
		"aichat-complete-run-user",
		"aichat-stop-completion-race-user",
		"aichat-stop-stale-cleanup-race-user",
		"aichat-complete-run-nil-draft-user",
		"aichat-complete-run-null-byte-draft-user",
		"aichat-interrupt-snapshot-user",
		"aichat-save-draft-race-user",
		"chat-edited-workout-owner",
		"chat-edited-workout-other",
		"aichat-list-conversations-user",
		"aichat-list-conversations-other-user",
		"aichat-list-conversations-limit-user",
		"aichat-delete-conversation-user",
		"aichat-delete-conversation-other-user",
		"aichat-trial-cap-user",
		"aichat-trial-failed-start-user",
		"aichat-failed-start-request-user",
		"aichat-failed-start-cleanup-user",
		"aichat-competing-start-user",
		"aichat-data-reader-user",
		"aichat-data-reader-other-user",
		"aichat-data-reader-limit-user",
		"aichat-legacy-numeric-user",
		"aichat-exercise-stats-user",
		"aichat-exercise-stats-other-user",
		"aichat-profile-user",
		"aichat-profile-update-user",
		"aichat-delete-all-owner",
		"aichat-delete-all-other",
		"aichat-delete-all-rollback",
		"aichat-delete-all-active-run-race",
		"aichat-delete-all-create-race",
	}
	for _, userID := range testUserIDs {
		_, err := pool.Exec(context.Background(), "DELETE FROM users WHERE user_id = $1", userID)
		require.NoError(t, err)
	}
}

func seedAIChatRepositoryTestUser(t *testing.T, pool *pgxpool.Pool, userID string) {
	t.Helper()

	_, err := pool.Exec(context.Background(), "INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", userID)
	require.NoError(t, err)
}

func insertAIChatRepositoryTestConversation(t *testing.T, pool *pgxpool.Pool, userID string, title string, createdAt time.Time, updatedAt time.Time, lastMessageAt *time.Time) int32 {
	t.Helper()

	var id int32
	err := pool.QueryRow(context.Background(), `
		INSERT INTO ai_chat_conversation (user_id, title, created_at, updated_at, last_message_at)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id
	`, userID, title, createdAt, updatedAt, lastMessageAt).Scan(&id)
	require.NoError(t, err)

	return id
}

func ptrTime(value time.Time) *time.Time {
	return &value
}

func seedAIChatRepositoryTestTrialSubscription(t *testing.T, pool *pgxpool.Pool, userID string, subscriptionID string) {
	t.Helper()

	now := time.Now().UTC()
	_, err := pool.Exec(context.Background(), `
		INSERT INTO stripe_customers (user_id, stripe_customer_id)
		VALUES ($1, $2)
		ON CONFLICT (user_id) DO UPDATE SET stripe_customer_id = EXCLUDED.stripe_customer_id
	`, userID, "cus_"+subscriptionID)
	require.NoError(t, err)

	_, err = pool.Exec(context.Background(), `
		INSERT INTO stripe_subscriptions (
			stripe_subscription_id,
			user_id,
			stripe_customer_id,
			stripe_price_id,
			stripe_event_created_at,
			status,
			cancel_at_period_end,
			current_period_start,
			current_period_end,
			trial_start,
			trial_end
		)
		VALUES ($1, $2, $3, $4, $5, 'trialing', false, $5, $6, $5, $6)
		ON CONFLICT (stripe_subscription_id) DO UPDATE
		SET status = 'trialing',
			stripe_event_created_at = EXCLUDED.stripe_event_created_at,
			current_period_end = EXCLUDED.current_period_end,
			trial_end = EXCLUDED.trial_end
	`, subscriptionID, userID, "cus_"+subscriptionID, "price_test", now, now.Add(24*time.Hour))
	require.NoError(t, err)
}

func assertTrialPromptUsage(t *testing.T, pool *pgxpool.Pool, userID string, subscriptionID string, want int32) {
	t.Helper()

	var got int32
	err := pool.QueryRow(context.Background(), `
		SELECT prompt_count
		FROM ai_chat_trial_prompt_usage
		WHERE user_id = $1 AND stripe_subscription_id = $2
	`, userID, subscriptionID).Scan(&got)
	require.NoError(t, err)
	assert.Equal(t, want, got)
}

func assertNoTrialPromptUsage(t *testing.T, pool *pgxpool.Pool, userID string, subscriptionID string) {
	t.Helper()

	var count int
	err := pool.QueryRow(context.Background(), `
		SELECT COUNT(*)
		FROM ai_chat_trial_prompt_usage
		WHERE user_id = $1 AND stripe_subscription_id = $2
	`, userID, subscriptionID).Scan(&count)
	require.NoError(t, err)
	assert.Zero(t, count)
}

func assertAIChatRunCount(t *testing.T, pool *pgxpool.Pool, userID string, conversationID int32, want int) {
	t.Helper()

	var got int
	err := pool.QueryRow(context.Background(), `
		SELECT COUNT(*)
		FROM ai_chat_run
		WHERE user_id = $1 AND conversation_id = $2
	`, userID, conversationID).Scan(&got)
	require.NoError(t, err)
	assert.Equal(t, want, got)
}

func getAIChatRepositoryTestDatabaseURL() string {
	if os.Getenv("DATABASE_URL") != "" {
		return os.Getenv("DATABASE_URL")
	}

	_ = godotenv.Load(".env", "../.env", "../../.env")
	if os.Getenv("DATABASE_URL") != "" {
		return os.Getenv("DATABASE_URL")
	}

	return "postgres://postgres:password@localhost:5432/fittrack_test?sslmode=disable"
}
