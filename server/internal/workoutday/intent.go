package workoutday

import "github.com/jackc/pgx/v5/pgtype"

type Intent struct {
	Kind string `json:"kind" binding:"required" enums:"calendar,instant"`
	// Date is required for calendar intent (YYYY-MM-DD) and omitted for instant intent.
	Date *string `json:"date,omitempty" format:"date"`
} // @name workout.DateIntent

// FromStorage projects internal date provenance without exposing storage columns.
func FromStorage(kind pgtype.Text, day pgtype.Date) *Intent {
	if !kind.Valid {
		return nil
	}
	intent := &Intent{Kind: kind.String}
	if day.Valid {
		value := day.Time.Format("2006-01-02")
		intent.Date = &value
	}
	return intent
}
