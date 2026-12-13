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
	"github.com/stretchr/testify/require"
)

func TestFailedStartCleanupPreservesOtherOwnersAndNewRuns(t *testing.T) {
	if testing.Short() {
		t.Skip("requires an isolated test database")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	const userID = "aichat-failed-start-cleanup-user"
	seedAIChatRepositoryTestUser(t, pool, userID)
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	starter := newRunOwner(runOwnerKindAPI, "failed-starter")
	other := newRunOwner(runOwnerKindAPI, "other-starter")
	for _, scenario := range []string{"queued", "ambiguous-own-claim", "other-owner", "completed-with-new-run"} {
		t.Run(scenario, func(t *testing.T) {
			conv, err := repo.CreateConversation(ctx, userID)
			require.NoError(t, err)
			p, err := repo.PrepareMessageStream(ctx, conv.ID, userID, "first", defaultModelName, "first")
			require.NoError(t, err)
			now := time.Now().UTC()
			switch scenario {
			case "ambiguous-own-claim":
				require.NoError(t, repo.ClaimRunGeneration(ctx, p.Run, starter, now))
			case "other-owner", "completed-with-new-run":
				require.NoError(t, repo.ClaimRunGeneration(ctx, p.Run, other, now))
			}
			// Simulate the original caller's snapshot when the claim response was lost
			// or another worker won the claim.
			p.Run.GenerationOwner = nil
			if scenario == "completed-with-new-run" {
				owner := other.Value()
				p.Run.GenerationOwner = &owner
				_, _, err = repo.CompleteRun(ctx, p, "finished", "", nil, now)
				require.NoError(t, err)
				p.Run.GenerationOwner = nil
				_, err = repo.PrepareMessageStream(ctx, conv.ID, userID, "next", defaultModelName, "next")
				require.NoError(t, err)
			}
			err = repo.FailRunAfterStartError(ctx, p, starter, now)
			if scenario == "other-owner" || scenario == "completed-with-new-run" {
				require.True(t, errors.Is(err, pgx.ErrNoRows), "cleanup must not retire another or completed run: %v", err)
			} else {
				require.NoError(t, err)
			}
			active, err := repo.GetActiveRunForConversation(ctx, conv.ID, userID)
			if scenario == "queued" || scenario == "ambiguous-own-claim" {
				require.ErrorIs(t, err, pgx.ErrNoRows)
				_, err = repo.PrepareMessageStream(ctx, conv.ID, userID, "legitimate next", defaultModelName, "next")
				require.NoError(t, err)
			} else {
				require.NoError(t, err)
				if scenario == "other-owner" {
					require.Equal(t, p.Run.ID, active.ID)
				} else {
					require.NotEqual(t, p.Run.ID, active.ID)
				}
			}
			var messageStatus string
			require.NoError(t, pool.QueryRow(ctx, `SELECT status FROM ai_chat_message WHERE id = $1 AND user_id = $2`, p.AssistantMessage.ID, userID).Scan(&messageStatus))
			switch scenario {
			case "queued", "ambiguous-own-claim":
				require.Equal(t, statusFailed, messageStatus)
			case "other-owner":
				require.Equal(t, statusStreaming, messageStatus)
			case "completed-with-new-run":
				require.Equal(t, statusCompleted, messageStatus)
			}
		})
	}
}
