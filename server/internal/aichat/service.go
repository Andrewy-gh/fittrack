package aichat

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/workout"
)

type featureAccessService interface {
	HasCurrentUserFeatureAccess(ctx context.Context, featureKey string) (bool, error)
}

type runtime interface {
	ModelName() string
	Available() bool
	GenerationPaused() bool
	StreamChat(ctx context.Context, prompt string, history []RuntimeChatMessage, onChunk func(string) error) (*StreamDone, error)
}

type recoveryDispatcher interface {
	EnqueueRunRecovery(ctx context.Context, request RunRecoveryRequest) error
}

type Service struct {
	logger            *slog.Logger
	featureAccess     featureAccessService
	runtime           runtime
	repo              Repository
	recovery          recoveryDispatcher
	workoutDraftSaver workout.TxSaver
	cancelMu          sync.Mutex
	runCancels        map[int32]map[runOwner]context.CancelFunc
}

const (
	streamResumePollInterval     = 250 * time.Millisecond
	recoverStatusQueued          = "queued"
	recoverStatusNotNeeded       = "not_needed"
	recoverReasonStreamReconnect = "stream_reconnect"
)

func NewService(logger *slog.Logger, featureAccess featureAccessService, runtime runtime, repo Repository, workoutDraftSaver workout.TxSaver) *Service {
	return &Service{
		logger:            logger,
		featureAccess:     featureAccess,
		runtime:           runtime,
		repo:              repo,
		workoutDraftSaver: workoutDraftSaver,
		runCancels:        make(map[int32]map[runOwner]context.CancelFunc),
	}
}

func (s *Service) SetRecoveryDispatcher(dispatcher recoveryDispatcher) {
	s.recovery = dispatcher
}
