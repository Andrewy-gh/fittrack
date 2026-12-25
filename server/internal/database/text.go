package db

import (
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
)

// TrimmedTextOrNull trims a string and maps an empty result to SQL NULL.
func TrimmedTextOrNull(value string) pgtype.Text {
	value = strings.TrimSpace(value)
	if value == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: value, Valid: true}
}

// TrimmedText returns trimmed text, or an empty string for SQL NULL.
func TrimmedText(value pgtype.Text) string {
	if !value.Valid {
		return ""
	}
	return strings.TrimSpace(value.String)
}

// TextPtr preserves the raw text of non-NULL values, including empty strings.
func TextPtr(txt pgtype.Text) *string {
	if !txt.Valid {
		return nil
	}
	value := txt.String
	return &value
}
