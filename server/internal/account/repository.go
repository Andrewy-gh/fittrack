package account

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
)

type Repository interface {
	DeleteUser(ctx context.Context, userID string, tx pgx.Tx) error
}

var ErrUserNotDeleted = errors.New("user account was not deleted")

type repository struct {
	logger  *slog.Logger
	queries *db.Queries
}

func NewRepository(logger *slog.Logger, queries *db.Queries) Repository {
	return &repository{
		logger:  logger,
		queries: queries,
	}
}

func (r *repository) DeleteUser(ctx context.Context, userID string, tx pgx.Tx) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	queries := r.queries
	if tx != nil {
		queries = queries.WithTx(tx)
	}
	rowsAffected, err := queries.DeleteUser(ctx, userID)
	if err != nil {
		r.logger.Error("database error deleting user", "error_type", fmt.Sprintf("%T", err))
		return fmt.Errorf("delete user: %w", err)
	}
	if rowsAffected == 0 {
		r.logger.Error("database delete affected zero users")
		return ErrUserNotDeleted
	}
	return nil
}

var _ Repository = (*repository)(nil)
