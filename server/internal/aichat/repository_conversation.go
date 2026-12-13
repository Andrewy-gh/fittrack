package aichat

import (
	"context"
	"errors"
	"fmt"
	"github.com/Andrewy-gh/fittrack/server/internal/workoutday"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *repository) CreateConversation(ctx context.Context, userID string) (*Conversation, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin ai chat conversation create transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	if err := qtx.LockAIChatUserMutation(ctx, userID); err != nil {
		return nil, fmt.Errorf("serialize ai chat conversation creation: %w", err)
	}
	row, err := qtx.CreateAIChatConversation(ctx, db.CreateAIChatConversationParams{
		UserID: userID,
		Title:  pgtype.Text{},
	})
	if err != nil {
		return nil, fmt.Errorf("create ai chat conversation: %w", err)
	}

	conversation, err := mapConversation(row)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit ai chat conversation create transaction: %w", err)
	}

	return conversation, nil
}

func (r *repository) ListConversations(ctx context.Context, userID string, limit int32) ([]ConversationSummary, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	rows, err := r.queries.ListAIChatConversationsByUser(ctx, db.ListAIChatConversationsByUserParams{
		UserID: userID,
		Limit:  limit,
	})
	if err != nil {
		return nil, fmt.Errorf("list ai chat conversations: %w", err)
	}

	conversations := make([]ConversationSummary, 0, len(rows))
	for _, row := range rows {
		conversation, err := mapConversationSummary(row)
		if err != nil {
			return nil, err
		}
		conversations = append(conversations, *conversation)
	}

	return conversations, nil
}

func (r *repository) GetConversation(ctx context.Context, conversationID int32, userID string) (*Conversation, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	row, err := r.queries.GetAIChatConversation(ctx, db.GetAIChatConversationParams{
		ID:     conversationID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return nil, fmt.Errorf("get ai chat conversation: %w", err)
	}

	conversation, err := mapConversation(row)
	if err != nil {
		return nil, err
	}

	return conversation, nil
}

func (r *repository) DeleteConversation(ctx context.Context, conversationID int32, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin ai chat conversation delete transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	if err := qtx.LockAIChatUserMutation(ctx, userID); err != nil {
		return fmt.Errorf("serialize ai chat conversation deletion: %w", err)
	}
	if _, err := qtx.GetAIChatConversationForUpdate(ctx, db.GetAIChatConversationForUpdateParams{
		ID: conversationID, UserID: userID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		return fmt.Errorf("lock ai chat conversation for delete: %w", err)
	}

	// Persisted streaming state is the deletion boundary. Recovery must move even
	// an abandoned run to a terminal state before its conversation can be deleted.
	if _, err := qtx.GetActiveAIChatRunForConversation(ctx, db.GetActiveAIChatRunForConversationParams{
		ConversationID: conversationID, UserID: userID,
	}); err == nil {
		return ErrConversationBusy
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("check active ai chat run before delete: %w", err)
	}

	if err := qtx.ClearUserTrainingProfileConversationSource(ctx, db.ClearUserTrainingProfileConversationSourceParams{
		UserID: userID, SourceConversationID: pgtype.Int4{Int32: conversationID, Valid: true},
	}); err != nil {
		return fmt.Errorf("clear training profile source before deleting ai chat conversation: %w", err)
	}

	rows, err := qtx.DeleteAIChatConversation(ctx, db.DeleteAIChatConversationParams{ID: conversationID, UserID: userID})
	if err != nil {
		return fmt.Errorf("delete ai chat conversation: %w", err)
	}
	if rows == 0 {
		return pgx.ErrNoRows
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit ai chat conversation delete transaction: %w", err)
	}
	return nil
}

func (r *repository) SaveLatestWorkoutDraft(ctx context.Context, request SaveLatestWorkoutDraftRequest) (*SavedLatestWorkoutDraft, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if request.SaveWorkout == nil {
		return nil, errors.New("save latest ai chat workout draft requires a workout saver")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin ai chat latest workout draft save transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := r.queries.WithTx(tx)
	row, err := qtx.GetAIChatConversationForUpdate(ctx, db.GetAIChatConversationForUpdateParams{
		ID:     request.ConversationID,
		UserID: request.UserID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return nil, fmt.Errorf("lock ai chat conversation for latest workout draft save: %w", err)
	}

	conversation, err := mapConversation(row)
	if err != nil {
		return nil, err
	}
	if conversation.LatestWorkoutDraft == nil {
		return nil, ErrLatestWorkoutDraftUnavailable
	}

	var sourceRunID *int32
	if conversation.LatestWorkoutDraftStatus != nil {
		sourceRunID = conversation.LatestWorkoutDraftStatus.SourceRunID
	}
	var currentRunID int32
	if sourceRunID != nil {
		currentRunID = *sourceRunID
	}
	if request.ExpectedRunID != nil && currentRunID != *request.ExpectedRunID {
		return nil, ErrLatestWorkoutDraftSuperseded
	}
	if request.Edited != nil && !sameDraftRun(sourceRunID, request.Edited.SourceRunID) {
		return nil, ErrLatestWorkoutDraftSuperseded
	}
	if status := conversation.LatestWorkoutDraftStatus; status != nil && status.IsSaved {
		// Deleting a workout clears the foreign key but not the saved timestamp.
		result := &SavedLatestWorkoutDraft{Conversation: conversation, AlreadyLogged: true}
		if status.SavedWorkoutID != nil {
			result.WorkoutID = *status.SavedWorkoutID
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, fmt.Errorf("commit ai chat latest workout draft save transaction: %w", err)
		}
		return result, nil
	}

	draft := *conversation.LatestWorkoutDraft
	if request.Edited != nil {
		draft = request.Edited.Workout.CreateWorkoutRequest
		draft.FormDateIntent = request.Edited.Workout.DateIntent
	} else if planned, err := time.Parse(time.RFC3339, draft.Date); err == nil {
		day := planned.Format(time.DateOnly)
		draft.FormDateIntent = &workoutday.Intent{Kind: "calendar", Date: &day}
	}
	workoutID, err := request.SaveWorkout(ctx, qtx, draft, request.UserID)
	if err != nil {
		return nil, fmt.Errorf("save ai chat latest workout draft workout: %w", err)
	}

	updatedRow, err := qtx.MarkAIChatConversationLatestWorkoutDraftSaved(ctx, db.MarkAIChatConversationLatestWorkoutDraftSavedParams{
		ID:                            request.ConversationID,
		UserID:                        request.UserID,
		LatestWorkoutDraftSourceRunID: int4PtrToPg(sourceRunID),
		LatestWorkoutDraftSavedWorkoutID: pgtype.Int4{
			Int32: workoutID,
			Valid: true,
		},
		LatestWorkoutDraftSavedAt: pgtype.Timestamptz{
			Time:  request.SavedAt.UTC(),
			Valid: true,
		},
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrLatestWorkoutDraftSuperseded
		}
		return nil, fmt.Errorf("mark latest ai chat workout draft saved: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit ai chat latest workout draft save transaction: %w", err)
	}

	updatedConversation, err := mapConversation(updatedRow)
	if err != nil {
		return nil, err
	}

	return &SavedLatestWorkoutDraft{
		Conversation: updatedConversation,
		WorkoutID:    workoutID,
	}, nil
}

func sameDraftRun(a, b *int32) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func (r *repository) ListMessages(ctx context.Context, conversationID int32, userID string) ([]ChatMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	rows, err := r.queries.ListAIChatMessagesByConversation(ctx, db.ListAIChatMessagesByConversationParams{
		ConversationID: conversationID,
		UserID:         userID,
	})
	if err != nil {
		return nil, fmt.Errorf("list ai chat messages: %w", err)
	}

	messages := make([]ChatMessage, 0, len(rows))
	for _, row := range rows {
		message, err := mapMessage(row)
		if err != nil {
			return nil, err
		}
		messages = append(messages, *message)
	}

	return messages, nil
}
