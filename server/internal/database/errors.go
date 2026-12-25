package db

import (
	"errors"

	"github.com/jackc/pgx/v5/pgconn"
)

// IsUniqueConstraintError checks if an error is a unique constraint violation.
// PostgreSQL error code 23505: unique_violation
func IsUniqueConstraintError(err error) bool {
	if err == nil {
		return false
	}

	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		// PostgreSQL unique constraint violation (23505)
		return pgErr.Code == "23505"
	}

	return false
}

// IsRowLevelSecurityError checks if an error is related to row level security.
// When RLS blocks access, PostgreSQL typically returns empty result sets
// rather than explicit permission errors, so this function may need to be
// used in conjunction with application-level checks.
// PostgreSQL error code 42501: insufficient_privilege
func IsRowLevelSecurityError(err error) bool {
	if err == nil {
		return false
	}

	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		// PostgreSQL insufficient privilege error (42501)
		// This can indicate RLS policy violations
		return pgErr.Code == "42501"
	}

	return false
}
