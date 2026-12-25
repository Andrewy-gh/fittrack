package db

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// TrainingWrite runs fn in its own transaction while holding LockTrainingWrites.
func (q *Queries) TrainingWrite(ctx context.Context, userID string, fn func(*Queries) error) error {
	conn, ok := q.db.(interface {
		Begin(context.Context) (pgx.Tx, error)
	})
	if !ok {
		return fmt.Errorf("training write needs a connection that can begin a transaction, got %T", q.db)
	}
	return pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		qtx := q.WithTx(tx)
		if err := qtx.LockTrainingWrites(ctx, userID); err != nil {
			return fmt.Errorf("lock training writes: %w", err)
		}
		return fn(qtx)
	})
}
