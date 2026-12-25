package account

import (
	"context"
	"fmt"
	"log/slog"

	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

type Service struct {
	logger  *slog.Logger
	repo    Repository
	billing BillingCanceler
}

type BillingCanceler interface {
	WithBillingClosed(ctx context.Context, deleteLocal func(context.Context, pgx.Tx) error) error
}

func NewService(logger *slog.Logger, repo Repository, billing BillingCanceler) *Service {
	return &Service{
		logger:  logger,
		repo:    repo,
		billing: billing,
	}
}

func (s *Service) DeleteCurrentUser(ctx context.Context) error {
	userID, ok := user.Current(ctx)
	if !ok || userID == "" {
		return apperrors.NewUnauthorized("account", "")
	}

	if s.billing != nil {
		err := s.billing.WithBillingClosed(ctx, func(ctx context.Context, tx pgx.Tx) error {
			if err := s.repo.DeleteUser(ctx, userID, tx); err != nil {
				return fmt.Errorf("delete local account data after subscription cancellation: %w", err)
			}
			return nil
		})
		if err != nil {
			return fmt.Errorf("close billing and delete account: %w", err)
		}
	} else if err := s.repo.DeleteUser(ctx, userID, nil); err != nil {
		return fmt.Errorf("delete current user account: %w", err)
	}

	s.logger.Info("deleted fittrack user account data")
	return nil
}
