package aichat

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/billing"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *repository) GetActiveRunForConversation(ctx context.Context, conversationID int32, userID string) (*ChatRun, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	row, err := r.queries.GetActiveAIChatRunForConversation(ctx, db.GetActiveAIChatRunForConversationParams{
		ConversationID: conversationID,
		UserID:         userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return nil, fmt.Errorf("get active ai chat run: %w", err)
	}

	run, err := mapRun(row)
	if err != nil {
		return nil, err
	}

	return run, nil
}

func (r *repository) GetLatestStreamSequence(ctx context.Context, runID int32, userID string) (int32, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	sequence, err := r.queries.GetLatestAIChatStreamChunkSequence(ctx, db.GetLatestAIChatStreamChunkSequenceParams{
		RunID:  runID,
		UserID: userID,
	})
	if err != nil {
		return 0, fmt.Errorf("get latest ai chat stream sequence: %w", err)
	}

	return sequence, nil
}

func (r *repository) PrepareMessageStream(ctx context.Context, conversationID int32, userID string, prompt string, model string, requestID string) (*PreparedMessageStream, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Read optional inputs before the transaction: a failed input must not abort admission.
	admitted := runDate(ctx, time.Now())
	snapshot, profile := trainingContextForChat(user.WithContext(ctx, userID), r)
	systemPrompt := buildChatSystemPrompt(snapshot, profile, admitted, true)
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin ai chat stream transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	if err := qtx.LockAIChatUserMutation(ctx, userID); err != nil {
		return nil, fmt.Errorf("serialize ai chat stream start: %w", err)
	}

	// Recovery, completion and stop lock a run before its conversation. Lock a
	// stale run in that order too, or replacing it here can deadlock with them.
	now := time.Now().UTC()
	staleRun, err := qtx.GetActiveAIChatRunForConversation(ctx, db.GetActiveAIChatRunForConversationParams{
		ConversationID: conversationID,
		UserID:         userID,
	})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("find stale ai chat run: %w", err)
	}
	if err == nil && isStreamingRunStale(staleRun.UpdatedAt.Time, now) {
		if _, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
			ID:             staleRun.ID,
			ConversationID: conversationID,
			UserID:         userID,
		}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("lock stale ai chat run: %w", err)
		}
	}

	conversationRow, err := qtx.GetAIChatConversationForUpdate(ctx, db.GetAIChatConversationForUpdateParams{
		ID:     conversationID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return nil, fmt.Errorf("lock ai chat conversation for stream: %w", err)
	}

	conversation, err := mapConversation(conversationRow)
	if err != nil {
		return nil, err
	}

	replacedStaleRun := false
	activeRunRow, err := qtx.GetActiveAIChatRunForConversation(ctx, db.GetActiveAIChatRunForConversationParams{
		ConversationID: conversationID,
		UserID:         userID,
	})
	switch {
	case err == nil:
		activeRun, err := mapRun(activeRunRow)
		if err != nil {
			return nil, err
		}
		if !isStreamingRunStale(activeRun.UpdatedAt, now) {
			return nil, ErrConversationBusy
		}
		if replacedStaleRun, err = r.failStaleRun(ctx, qtx, conversation, activeRun); err != nil {
			return nil, err
		}
	case errors.Is(err, pgx.ErrNoRows):
	default:
		return nil, fmt.Errorf("get active ai chat run: %w", err)
	}

	historyRows, err := qtx.ListAIChatMessagesByConversation(ctx, db.ListAIChatMessagesByConversationParams{
		ConversationID: conversationID,
		UserID:         userID,
	})
	if err != nil {
		return nil, fmt.Errorf("list ai chat history: %w", err)
	}

	if err := checkAdmissionEnvelope(model, systemPrompt, prompt, historyRows); err != nil {
		return nil, err
	}

	completedAt := pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	userMessageRow, err := qtx.CreateAIChatMessage(ctx, db.CreateAIChatMessageParams{
		ConversationID: conversationID,
		UserID:         userID,
		Role:           roleUser,
		Content:        prompt,
		Status:         statusCompleted,
		ErrorMessage:   pgtype.Text{},
		CompletedAt:    completedAt,
	})
	if err != nil {
		return nil, fmt.Errorf("create ai chat user message: %w", err)
	}

	assistantMessageRow, err := qtx.CreateAIChatMessage(ctx, db.CreateAIChatMessageParams{
		ConversationID: conversationID,
		UserID:         userID,
		Role:           roleAssistant,
		Content:        "",
		Status:         statusStreaming,
		ErrorMessage:   pgtype.Text{},
		CompletedAt:    pgtype.Timestamptz{},
	})
	if err != nil {
		return nil, fmt.Errorf("create ai chat assistant message: %w", err)
	}

	charge, err := qtx.ConsumeAIChatTrialPromptForCurrentSubscription(ctx, db.ConsumeAIChatTrialPromptForCurrentSubscriptionParams{
		UserID:    userID,
		PromptCap: r.trialPromptCap,
	})
	if err != nil {
		return nil, fmt.Errorf("consume ai chat trial prompt: %w", err)
	}
	if !charge.Allowed.Valid || !charge.Allowed.Bool {
		return nil, billing.ErrTrialPromptLimitExceeded
	}

	runRow, err := qtx.CreateAIChatRun(ctx, db.CreateAIChatRunParams{
		ConversationID:            conversationID,
		UserID:                    userID,
		UserMessageID:             userMessageRow.ID,
		AssistantMessageID:        assistantMessageRow.ID,
		Model:                     model,
		TrialChargeSubscriptionID: db.TrimmedTextOrNull(charge.SubscriptionID),
		SystemPrompt:              systemPrompt,
		RequestTimezone:           admitted.Location().String(),
		StartedAt:                 timePtrToPg(&admitted),
		Status:                    statusStreaming,
		RequestID:                 db.TrimmedTextOrNull(requestID),
		ErrorMessage:              pgtype.Text{},
		CompletedAt:               pgtype.Timestamptz{},
	})
	if err != nil {
		if db.IsUniqueConstraintError(err) {
			return nil, ErrConversationBusy
		}
		return nil, fmt.Errorf("create ai chat run: %w", err)
	}

	now = time.Now().UTC()
	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{
		ID:            conversationID,
		UserID:        userID,
		LastMessageAt: pgtype.Timestamptz{Time: now, Valid: true},
	}); err != nil {
		return nil, fmt.Errorf("touch ai chat conversation: %w", err)
	}

	title := buildConversationTitle(prompt)
	if title != "" {
		if _, err := qtx.SetAIChatConversationTitleIfEmpty(ctx, db.SetAIChatConversationTitleIfEmptyParams{
			ID:     conversationID,
			UserID: userID,
			Title:  db.TrimmedTextOrNull(title),
		}); err != nil {
			return nil, fmt.Errorf("set ai chat conversation title: %w", err)
		}
		if conversation.Title == nil {
			conversation.Title = &title
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit ai chat stream transaction: %w", err)
	}
	aiChatRunsStartedTotal.Inc()
	if replacedStaleRun {
		aiChatRunsFinishedTotal.WithLabelValues(runOutcomeInterrupted).Inc()
	}

	history := make([]ChatMessage, 0, len(historyRows))
	for _, row := range historyRows {
		message, err := mapMessage(row)
		if err != nil {
			return nil, err
		}
		history = append(history, *message)
	}

	userMessage, err := mapMessage(userMessageRow)
	if err != nil {
		return nil, err
	}

	assistantMessage, err := mapMessage(assistantMessageRow)
	if err != nil {
		return nil, err
	}

	run, err := mapRun(runRow)
	if err != nil {
		return nil, err
	}

	return &PreparedMessageStream{
		Conversation:     conversation,
		History:          history,
		UserMessage:      userMessage,
		AssistantMessage: assistantMessage,
		Run:              run,
		Prompt:           prompt,
		systemPrompt:     systemPrompt,
		RequestTimezone:  runRow.RequestTimezone,
		LastSequence:     0,
	}, nil
}

func (r *repository) ClaimRunGeneration(ctx context.Context, run *ChatRun, owner runOwner, now time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	if !newChatRunLifecycle(run, now).CanClaimGeneration() {
		return pgx.ErrNoRows
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := r.queries.WithTx(tx)
	locked, err := q.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{ID: run.ID, UserID: run.UserID, ConversationID: run.ConversationID})
	if err != nil {
		return err
	}
	current, err := mapRun(locked)
	if err != nil {
		return err
	}
	if !newChatRunLifecycle(current, now).CanClaimGeneration() {
		return pgx.ErrNoRows
	}
	seq, err := q.GetLatestAIChatStreamChunkSequence(ctx, db.GetLatestAIChatStreamChunkSequenceParams{RunID: run.ID, UserID: run.UserID})
	if err != nil {
		return err
	}
	if seq > 0 {
		return errRunHasOutput
	}
	runRow, err := q.ClaimAIChatRunGeneration(ctx, db.ClaimAIChatRunGenerationParams{
		ID:     run.ID,
		UserID: run.UserID,
		GenerationOwner: pgtype.Text{
			String: owner.Value(),
			Valid:  true,
		},
		GenerationLeaseExpiresAt: pgtype.Timestamptz{
			Time:  owner.LeaseExpiresAt(now),
			Valid: true,
		},
		GenerationHeartbeatAt: pgtype.Timestamptz{
			Time:  now.UTC(),
			Valid: true,
		},
		GenerationAttempt: maxGenerationAttempts,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		return fmt.Errorf("claim ai chat run generation: %w", err)
	}

	claimedRun, err := mapRun(runRow)
	if err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	*run = *claimedRun

	return nil
}

func (r *repository) HeartbeatRunGeneration(ctx context.Context, run *ChatRun, owner runOwner, now time.Time) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	rows, err := r.queries.HeartbeatAIChatRunGeneration(ctx, db.HeartbeatAIChatRunGenerationParams{
		ID:     run.ID,
		UserID: run.UserID,
		GenerationLeaseExpiresAt: pgtype.Timestamptz{
			Time:  owner.LeaseExpiresAt(now),
			Valid: true,
		},
		GenerationHeartbeatAt: pgtype.Timestamptz{
			Time:  now.UTC(),
			Valid: true,
		},
		GenerationOwner: pgtype.Text{
			String: owner.Value(),
			Valid:  true,
		},
	})
	if err != nil {
		return false, fmt.Errorf("heartbeat ai chat run generation: %w", err)
	}

	return rows > 0, nil
}

func (r *repository) OwnsRunGeneration(ctx context.Context, run *ChatRun, owner runOwner) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	owned, err := r.queries.OwnsAIChatRunGeneration(ctx, db.OwnsAIChatRunGenerationParams{
		ID:              run.ID,
		UserID:          run.UserID,
		GenerationOwner: pgtype.Text{String: owner.Value(), Valid: true},
	})
	if err != nil {
		return false, fmt.Errorf("check ai chat run generation ownership: %w", err)
	}
	return owned, nil
}

func (r *repository) AppendStreamChunk(ctx context.Context, prepared *PreparedMessageStream, delta string, partialText string, updatedAt time.Time) (int32, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin ai chat streaming update transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	// Transactions that mutate both rows lock the run before the assistant
	// message so StopRun and stream persistence cannot deadlock each other.
	locked, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
		ID:             prepared.Run.ID,
		ConversationID: prepared.Conversation.ID,
		UserID:         prepared.Run.UserID,
	})
	if err != nil {
		return 0, fmt.Errorf("lock ai chat run before appending stream chunk: %w", err)
	}
	if locked.Status != statusStreaming || locked.GenerationOwner.String != textValue(prepared.Run.GenerationOwner) {
		return 0, pgx.ErrNoRows
	}
	nextSequence := prepared.LastSequence + 1
	if _, err := qtx.CreateAIChatStreamChunk(ctx, db.CreateAIChatStreamChunkParams{
		RunID:           prepared.Run.ID,
		UserID:          prepared.Run.UserID,
		Sequence:        nextSequence,
		DeltaText:       delta,
		GenerationOwner: textValue(prepared.Run.GenerationOwner),
	}); err != nil {
		return 0, fmt.Errorf("create ai chat stream chunk: %w", err)
	}

	if _, err := qtx.UpdateAIChatMessageStreaming(ctx, db.UpdateAIChatMessageStreamingParams{
		ID:      prepared.AssistantMessage.ID,
		UserID:  prepared.AssistantMessage.UserID,
		Content: partialText,
	}); err != nil {
		return 0, fmt.Errorf("update ai chat assistant streaming message: %w", err)
	}

	if err := qtx.TouchAIChatRun(ctx, db.TouchAIChatRunParams{
		ID:     prepared.Run.ID,
		UserID: prepared.Run.UserID,
	}); err != nil {
		return 0, fmt.Errorf("touch ai chat streaming run: %w", err)
	}

	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{ID: prepared.Conversation.ID, UserID: prepared.Run.UserID, LastMessageAt: pgtype.Timestamptz{Time: updatedAt.UTC(), Valid: true}}); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit ai chat streaming update transaction: %w", err)
	}

	prepared.AssistantMessage.Content = partialText
	prepared.AssistantMessage.UpdatedAt = updatedAt.UTC()
	prepared.Run.UpdatedAt = updatedAt.UTC()
	prepared.LastSequence = nextSequence

	return nextSequence, nil
}

func (r *repository) InterruptRun(ctx context.Context, prepared *PreparedMessageStream, reason string, completedAt time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin ai chat interruption transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	completedTS := pgtype.Timestamptz{Time: completedAt.UTC(), Valid: true}
	errorText := truncateWithEllipsis(streamInterruptedFailureMessage, 512)
	if _, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
		ID:             prepared.Run.ID,
		ConversationID: prepared.Conversation.ID,
		UserID:         prepared.Run.UserID,
	}); err != nil {
		return fmt.Errorf("lock ai chat run before interruption: %w", err)
	}
	// Recovery may have loaded its snapshot before the last fenced append.
	latest, err := qtx.GetAIChatMessage(ctx, db.GetAIChatMessageParams{ID: prepared.AssistantMessage.ID, UserID: prepared.Run.UserID})
	if err != nil {
		return err
	}
	partialText := latest.Content
	rows, err := qtx.PollAIChatStream(ctx, db.PollAIChatStreamParams{RunID: prepared.Run.ID, UserID: prepared.Run.UserID, ConversationID: prepared.Conversation.ID})
	if err != nil {
		return err
	}
	if len(rows) > 0 && rows[0].Sequence > 0 {
		var prefix strings.Builder
		for _, row := range rows {
			prefix.WriteString(row.Delta)
		}
		partialText = prefix.String()
	}
	if strings.TrimSpace(partialText) == "" {
		if err := qtx.RestoreUnusedTrialPrompt(ctx, prepared.Run.ID); err != nil {
			return fmt.Errorf("restore interrupted trial prompt: %w", err)
		}
	}

	if _, err := qtx.UpdateAIChatMessageFailed(ctx, db.UpdateAIChatMessageFailedParams{
		ID:           prepared.AssistantMessage.ID,
		UserID:       prepared.AssistantMessage.UserID,
		Content:      partialText,
		ErrorMessage: db.TrimmedTextOrNull(errorText),
		CompletedAt:  completedTS,
	}); err != nil {
		return fmt.Errorf("interrupt ai chat assistant message: %w", err)
	}

	if _, err := qtx.UpdateAIChatRunInterrupted(ctx, db.UpdateAIChatRunInterruptedParams{
		ID:                               prepared.Run.ID,
		UserID:                           prepared.Run.UserID,
		ErrorMessage:                     db.TrimmedTextOrNull(errorText),
		CompletedAt:                      completedTS,
		InterruptionReason:               db.TrimmedTextOrNull(reason),
		ExpectedGenerationStatus:         prepared.Run.GenerationStatus,
		ExpectedGenerationOwner:          textPtrToPg(prepared.Run.GenerationOwner),
		ExpectedGenerationLeaseExpiresAt: timePtrToPg(prepared.Run.LeaseExpiresAt),
		ExpectedGenerationAttempt:        prepared.Run.GenerationAttempt,
	}); err != nil {
		return fmt.Errorf("interrupt ai chat run: %w", err)
	}

	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{
		ID:            prepared.Conversation.ID,
		UserID:        prepared.Conversation.UserID,
		LastMessageAt: completedTS,
	}); err != nil {
		return fmt.Errorf("touch ai chat conversation after interruption: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit ai chat interruption transaction: %w", err)
	}
	aiChatRunsFinishedTotal.WithLabelValues(runOutcomeInterrupted).Inc()

	return nil
}

func (r *repository) SetRunModel(ctx context.Context, prepared *PreparedMessageStream, model string) error {
	rows, err := r.queries.SetAIChatRunModel(ctx, db.SetAIChatRunModelParams{ID: prepared.Run.ID, UserID: prepared.Run.UserID, Model: model, Column4: textValue(prepared.Run.GenerationOwner)})
	if err != nil {
		return err
	}
	if rows == 0 {
		return pgx.ErrNoRows
	}
	prepared.Run.Model = model
	return nil
}

// Called under the run lock. The database prefix, not the last acknowledged
// sequence, is authoritative when a commit response has been lost.
func terminalText(ctx context.Context, q *db.Queries, p *PreparedMessageStream, text string) (string, int32, error) {
	m, err := q.GetAIChatMessage(ctx, db.GetAIChatMessageParams{ID: p.AssistantMessage.ID, UserID: p.Run.UserID})
	if err != nil {
		return "", 0, err
	}
	seq, err := q.GetLatestAIChatStreamChunkSequence(ctx, db.GetLatestAIChatStreamChunkSequenceParams{RunID: p.Run.ID, UserID: p.Run.UserID})
	if err != nil {
		return "", 0, err
	}
	if strings.HasPrefix(m.Content, text) {
		return m.Content, seq, nil
	}
	tail, ok := strings.CutPrefix(text, m.Content)
	if !ok {
		return "", 0, fmt.Errorf("terminal text diverges from committed chat prefix")
	}
	_, err = q.CreateAIChatStreamChunk(ctx, db.CreateAIChatStreamChunkParams{RunID: p.Run.ID, UserID: p.Run.UserID, Sequence: seq + 1, DeltaText: tail, GenerationOwner: textValue(p.Run.GenerationOwner)})
	return text, seq + 1, err
}

// streamChunkRetention is far longer than a reader can take to reconnect.
const streamChunkRetention = 24 * time.Hour

func (r *repository) CompleteRun(ctx context.Context, prepared *PreparedMessageStream, assistantText, tail string, workoutDraft *workout.CreateWorkoutRequest, completedAt time.Time) (*ChatMessage, *ChatRun, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("begin ai chat completion transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	completedTS := pgtype.Timestamptz{Time: completedAt.UTC(), Valid: true}
	workoutDraftJSON, err := marshalWorkoutDraft(workoutDraft)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal ai chat workout draft: %w", err)
	}
	locked, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
		ID:             prepared.Run.ID,
		ConversationID: prepared.Conversation.ID,
		UserID:         prepared.Run.UserID,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("lock ai chat run before completion: %w", err)
	}
	if locked.Status != statusStreaming || locked.GenerationOwner.String != textValue(prepared.Run.GenerationOwner) {
		return nil, nil, pgx.ErrNoRows
	}

	seq := prepared.LastSequence
	if tail != "" {
		seq++
		_, err = qtx.CreateAIChatStreamChunk(ctx, db.CreateAIChatStreamChunkParams{
			RunID: prepared.Run.ID, UserID: prepared.Run.UserID, Sequence: seq,
			DeltaText: tail, GenerationOwner: textValue(prepared.Run.GenerationOwner),
		})
		if err != nil {
			return nil, nil, fmt.Errorf("append final ai chat stream chunk: %w", err)
		}
	}
	messageRow, err := qtx.UpdateAIChatMessageCompleted(ctx, db.UpdateAIChatMessageCompletedParams{
		ID:          prepared.AssistantMessage.ID,
		UserID:      prepared.AssistantMessage.UserID,
		Content:     assistantText,
		CompletedAt: completedTS,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("complete ai chat assistant message: %w", err)
	}

	runRow, err := qtx.UpdateAIChatRunCompleted(ctx, db.UpdateAIChatRunCompletedParams{
		ID:          prepared.Run.ID,
		UserID:      prepared.Run.UserID,
		CompletedAt: completedTS,
		Column4:     string(workoutDraftJSON),
		Column5:     textValue(prepared.Run.GenerationOwner),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("complete ai chat run: %w", err)
	}

	if len(workoutDraftJSON) > 0 {
		if err := qtx.SetAIChatConversationLatestWorkoutDraft(ctx, db.SetAIChatConversationLatestWorkoutDraftParams{
			ID:      prepared.Conversation.ID,
			UserID:  prepared.Conversation.UserID,
			Column3: string(workoutDraftJSON),
			LatestWorkoutDraftSourceRunID: pgtype.Int4{
				Int32: prepared.Run.ID,
				Valid: true,
			},
		}); err != nil {
			return nil, nil, fmt.Errorf("persist latest ai chat workout draft: %w", err)
		}
	}

	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{
		ID:            prepared.Conversation.ID,
		UserID:        prepared.Conversation.UserID,
		LastMessageAt: completedTS,
	}); err != nil {
		return nil, nil, fmt.Errorf("touch ai chat conversation after completion: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, nil, fmt.Errorf("commit ai chat completion transaction: %w", err)
	}
	aiChatRunsFinishedTotal.WithLabelValues(runOutcomeCompleted).Inc()

	// Best effort: the answer is saved, and the next one retries the cleanup.
	if err := r.queries.PruneAIChatStreamChunks(ctx, db.PruneAIChatStreamChunksParams{
		UserID:          prepared.Run.UserID,
		CompletedBefore: pgtype.Timestamptz{Time: completedAt.UTC().Add(-streamChunkRetention), Valid: true},
	}); err != nil {
		r.logger.Warn("failed to prune ai chat stream chunks", "error", err, "run_id", prepared.Run.ID)
	}

	prepared.LastSequence = seq
	message, err := mapMessage(messageRow)
	if err != nil {
		return nil, nil, err
	}

	run, err := mapRun(runRow)
	if err != nil {
		return nil, nil, err
	}

	return message, run, nil
}

func (r *repository) FailRun(ctx context.Context, prepared *PreparedMessageStream, partialText string, failure error, completedAt time.Time) error {
	return r.failRun(ctx, prepared, partialText, failure, completedAt, nil)
}

// FailRunAfterStartError only retires the untouched initial run or the claim
// made by this starter. A claim can commit even when its response is lost.
func (r *repository) FailRunAfterStartError(ctx context.Context, prepared *PreparedMessageStream, owner runOwner, completedAt time.Time) error {
	return r.failRun(ctx, prepared, "", ErrGenerationStartFailed, completedAt, &owner)
}

func (r *repository) failRun(ctx context.Context, prepared *PreparedMessageStream, partialText string, failure error, completedAt time.Time, startOwner *runOwner) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin ai chat failure transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	completedTS := pgtype.Timestamptz{Time: completedAt.UTC(), Valid: true}
	errorText := truncateWithEllipsis(failure.Error(), 512)
	lockedRow, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
		ID:             prepared.Run.ID,
		ConversationID: prepared.Conversation.ID,
		UserID:         prepared.Run.UserID,
	})
	if err != nil {
		return fmt.Errorf("lock ai chat run before failure: %w", err)
	}
	generationOwner := textValue(prepared.Run.GenerationOwner)
	if startOwner != nil {
		// Decide using current ownership under the row lock, not the snapshot
		// from before the failed claim.
		untouched := lockedRow.GenerationStatus == generationStatusQueued && !lockedRow.GenerationOwner.Valid && lockedRow.GenerationAttempt == 0
		ours := lockedRow.GenerationStatus == generationStatusGenerating && lockedRow.GenerationOwner.Valid && lockedRow.GenerationOwner.String == startOwner.Value() && lockedRow.GenerationAttempt == 1
		if lockedRow.Status != statusStreaming || (!untouched && !ours) {
			return pgx.ErrNoRows
		}
		generationOwner = lockedRow.GenerationOwner.String
	}
	if lockedRow.Status != statusStreaming || lockedRow.GenerationOwner.String != generationOwner {
		return pgx.ErrNoRows
	}
	partialText, seq, err := terminalText(ctx, qtx, prepared, partialText)
	if err != nil {
		return err
	}
	if strings.TrimSpace(partialText) == "" && !isGenerationBudgetFailure(failure) {
		if err := qtx.RestoreUnusedTrialPrompt(ctx, lockedRow.ID); err != nil {
			return fmt.Errorf("restore trial prompt: %w", err)
		}
	}

	if _, err := qtx.UpdateAIChatMessageFailed(ctx, db.UpdateAIChatMessageFailedParams{
		ID:           prepared.AssistantMessage.ID,
		UserID:       prepared.AssistantMessage.UserID,
		Content:      partialText,
		ErrorMessage: db.TrimmedTextOrNull(errorText),
		CompletedAt:  completedTS,
	}); err != nil {
		return fmt.Errorf("fail ai chat assistant message: %w", err)
	}

	if _, err := qtx.UpdateAIChatRunFailed(ctx, db.UpdateAIChatRunFailedParams{
		ID:           prepared.Run.ID,
		UserID:       prepared.Run.UserID,
		ErrorMessage: db.TrimmedTextOrNull(errorText),
		CompletedAt:  completedTS,
		Column5:      generationOwner,
	}); err != nil {
		return fmt.Errorf("fail ai chat run: %w", err)
	}

	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{
		ID:            prepared.Conversation.ID,
		UserID:        prepared.Conversation.UserID,
		LastMessageAt: completedTS,
	}); err != nil {
		return fmt.Errorf("touch ai chat conversation after failure: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit ai chat failure transaction: %w", err)
	}
	aiChatRunsFinishedTotal.WithLabelValues(runOutcomeFailed).Inc()
	prepared.LastSequence = seq
	prepared.AssistantMessage.Content = partialText

	return nil
}

// failStaleRun reports whether it ended the run in the caller's transaction.
func (r *repository) failStaleRun(ctx context.Context, qtx *db.Queries, conversation *Conversation, activeRun *ChatRun) (bool, error) {
	lockedRunRow, err := qtx.GetAIChatRunForUpdate(ctx, db.GetAIChatRunForUpdateParams{
		ID:             activeRun.ID,
		ConversationID: conversation.ID,
		UserID:         activeRun.UserID,
	})
	if err != nil {
		return false, fmt.Errorf("lock stale ai chat run before failure: %w", err)
	}
	lockedRun, err := mapRun(lockedRunRow)
	if err != nil {
		return false, err
	}
	switch newChatRunLifecycle(lockedRun, time.Now().UTC()).State() {
	case chatRunLifecycleTerminal:
		return false, nil
	case chatRunLifecycleRecoverableStaleRun:
		activeRun = lockedRun
	case chatRunLifecycleQueued, chatRunLifecycleOwnedGeneration:
		return false, ErrConversationBusy
	case chatRunLifecycleInvalid:
		return false, fmt.Errorf("stale ai chat run entered an invalid lifecycle state while waiting for its lock")
	}

	assistantRow, err := qtx.GetAIChatMessage(ctx, db.GetAIChatMessageParams{
		ID:     activeRun.AssistantMessageID,
		UserID: activeRun.UserID,
	})
	if err != nil {
		return false, fmt.Errorf("get stale ai chat assistant message: %w", err)
	}
	if err := qtx.RestoreUnusedTrialPrompt(ctx, lockedRunRow.ID); err != nil {
		return false, fmt.Errorf("restore stale trial prompt: %w", err)
	}

	completedTS := pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	errorText := truncateWithEllipsis(streamInterruptedFailureMessage, 512)
	if _, err := qtx.UpdateAIChatMessageFailed(ctx, db.UpdateAIChatMessageFailedParams{
		ID:           assistantRow.ID,
		UserID:       assistantRow.UserID,
		Content:      assistantRow.Content,
		ErrorMessage: db.TrimmedTextOrNull(errorText),
		CompletedAt:  completedTS,
	}); err != nil {
		return false, fmt.Errorf("fail stale ai chat assistant message: %w", err)
	}

	if _, err := qtx.UpdateAIChatRunFailed(ctx, db.UpdateAIChatRunFailedParams{
		ID:           activeRun.ID,
		UserID:       activeRun.UserID,
		ErrorMessage: db.TrimmedTextOrNull(errorText),
		CompletedAt:  completedTS,
	}); err != nil {
		return false, fmt.Errorf("fail stale ai chat run: %w", err)
	}

	if err := qtx.TouchAIChatConversation(ctx, db.TouchAIChatConversationParams{
		ID:            conversation.ID,
		UserID:        conversation.UserID,
		LastMessageAt: completedTS,
	}); err != nil {
		return false, fmt.Errorf("touch ai chat conversation after stale run recovery: %w", err)
	}

	r.logger.Warn("recovered stale ai chat run before starting a new stream",
		"conversation_id", conversation.ID,
		"run_id", activeRun.ID,
		"updated_at", activeRun.UpdatedAt,
	)

	return true, nil
}
