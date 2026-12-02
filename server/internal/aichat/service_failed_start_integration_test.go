package aichat

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

// Inject the claim error; all run creation and cleanup use PostgreSQL.
type failedClaimRepository struct{ Repository }

func (failedClaimRepository) ClaimRunGeneration(context.Context, *ChatRun, runOwner, time.Time) error {
	return errors.New("synthetic claim failure with private detail")
}

func TestFailedGenerationStartAllowsNextRequest(t *testing.T) {
	if testing.Short() {
		t.Skip("requires an isolated test database")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()
	const userID = "aichat-failed-start-request-user"
	const subscriptionID = "sub_aichat_generation_start_failure"
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestTrialSubscription(t, pool, userID, subscriptionID)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := NewRepository(logger, db.New(pool), pool, 2)
	ctx := user.WithContext(context.Background(), userID)
	conv, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	feature := new(mockFeatureAccessService)
	feature.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil)
	rt := new(mockRuntime)
	rt.On("Available").Return(true)
	rt.On("ModelName").Return(defaultModelName)
	svc := NewService(logger, feature, rt, failedClaimRepository{repo}, nil)
	handler := NewHandler(logger, svc)
	req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/messages/stream", strings.NewReader(`{"prompt":"first"}`)).WithContext(ctx)
	req.SetPathValue("id", strconv.FormatInt(int64(conv.ID), 10))
	rr := newStreamResponseRecorder()
	handler.StreamMessage(rr, req)
	require.Contains(t, rr.Body.String(), "event: error")
	require.NotContains(t, rr.Body.String(), "private detail")
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 0)
	_, err = svc.PrepareMessageStream(ctx, conv.ID, "next", "")
	require.NoError(t, err, "a failed start must release the conversation")
	assertTrialPromptUsage(t, pool, userID, subscriptionID, 1)
}

// Simulate a delayed ownership poll so only explicit StopRun cancellation can
// wake the provider. Claims, failed-start cleanup and StopRun still use PG.
type delayedOwnershipPollRepository struct{ Repository }

func (delayedOwnershipPollRepository) OwnsRunGeneration(context.Context, *ChatRun, runOwner) (bool, error) {
	return true, nil
}

func TestLosingGenerationStartPreservesActiveOwner(t *testing.T) {
	if testing.Short() {
		t.Skip("requires an isolated test database")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()
	const userID = "aichat-competing-start-user"
	seedAIChatRepositoryTestUser(t, pool, userID)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := NewRepository(logger, db.New(pool), pool)
	ctx, cancel := context.WithTimeout(user.WithContext(context.Background(), userID), 5*time.Second)
	defer cancel()
	conv, err := repo.CreateConversation(ctx, userID)
	require.NoError(t, err)
	first, err := repo.PrepareMessageStream(ctx, conv.ID, userID, "first", defaultModelName, "first")
	require.NoError(t, err)
	second := *first
	runSnapshot := *first.Run
	second.Run = &runSnapshot

	feature := new(mockFeatureAccessService)
	feature.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil)
	rt := new(mockRuntime)
	started := make(chan context.Context, 1)
	rt.On("StreamChat", mock.Anything, "first", mock.Anything, mock.Anything).Run(func(args mock.Arguments) {
		generationCtx := args.Get(0).(context.Context)
		started <- generationCtx
		select {
		case <-generationCtx.Done():
		case <-ctx.Done():
		}
	}).Return(nil, context.Canceled).Once()
	svc := NewService(logger, feature, rt, delayedOwnershipPollRepository{repo}, nil)
	require.NoError(t, svc.StartMessageGeneration(ctx, first))
	var winnerCtx context.Context
	select {
	case winnerCtx = <-started:
	case <-ctx.Done():
		t.Fatal("winning generation never started")
	}
	require.ErrorIs(t, svc.StartMessageGeneration(ctx, &second), ErrConversationBusy)
	require.NoError(t, winnerCtx.Err(), "losing starter canceled the winner")
	active, err := repo.GetActiveRunForConversation(ctx, conv.ID, userID)
	require.NoError(t, err, "losing starter retired the winner")
	require.Equal(t, first.Run.GenerationOwner, active.GenerationOwner)
	stopped, err := svc.StopRun(ctx, conv.ID, first.Run.ID)
	require.NoError(t, err)
	require.Equal(t, statusStopped, stopped.Status)
	require.ErrorIs(t, winnerCtx.Err(), context.Canceled, "losing starter removed the winner's cancellation registration")
}
