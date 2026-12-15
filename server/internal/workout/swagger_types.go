package workout

import (
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/recommendation"
	"github.com/Andrewy-gh/fittrack/server/internal/settiming"
	"github.com/jackc/pgx/v5/pgtype"
)

// WorkoutResponse represents a workout response for swagger documentation
// @Description Workout response model
type WorkoutResponse struct {
	AssistantDraftID string      `json:"assistantDraftId,omitempty"`
	DurationSeconds  *int32      `json:"durationSeconds,omitempty" validate:"omitempty,min=1,max=604800"`
	DateIntent       *DateIntent `json:"dateIntent" extensions:"x-nullable"`
	ID               int32       `json:"id" validate:"required" example:"1"`
	Date             time.Time   `json:"date" validate:"required" example:"2023-01-01T15:04:05Z"`
	Notes            *string     `json:"notes,omitempty" example:"Great workout today"`
	WorkoutFocus     *string     `json:"workout_focus,omitempty" example:"Upper Body"`
	CreatedAt        time.Time   `json:"created_at" validate:"required" example:"2023-01-01T15:04:05Z"`
	UpdatedAt        time.Time   `json:"updated_at" validate:"required" example:"2023-01-01T15:04:05Z"`
	UserID           string      `json:"user_id" validate:"required" example:"user-123"`
}

// workoutListItem keeps storage-only date columns out of the HTTP contract.
type workoutListItem struct {
	AssistantDraftID      string             `json:"assistantDraftId,omitempty"`
	DurationSeconds       *int32             `json:"durationSeconds,omitempty" validate:"omitempty,min=1,max=604800"`
	ID                    int32              `json:"id"`
	Date                  pgtype.Timestamptz `json:"date"`
	Notes                 pgtype.Text        `json:"notes"`
	WorkoutFocus          pgtype.Text        `json:"workout_focus"`
	RecommendationContext []byte             `json:"recommendation_context"`
	CreatedAt             pgtype.Timestamptz `json:"created_at"`
	UpdatedAt             pgtype.Timestamptz `json:"updated_at"`
	UserID                string             `json:"user_id"`
	DateIntent            *DateIntent        `json:"dateIntent"`
}

// SetResponse represents a set response for swagger documentation
type SetResponse struct {
	ID            int32     `json:"id" example:"1"`
	ExerciseID    int32     `json:"exercise_id" example:"1"`
	WorkoutID     int32     `json:"workout_id" example:"1"`
	Weight        *float64  `json:"weight,omitempty" example:"225.5"`
	Reps          int32     `json:"reps" example:"10"`
	SetType       string    `json:"set_type" example:"working"`
	ExerciseOrder *int32    `json:"exercise_order,omitempty" example:"0"`
	SetOrder      *int32    `json:"set_order,omitempty" example:"1"`
	CreatedAt     time.Time `json:"created_at" example:"2023-01-01T15:04:05Z"`
	UpdatedAt     time.Time `json:"updated_at" example:"2023-01-01T15:04:05Z"`
}

// ExerciseResponse represents an exercise response for swagger documentation
type ExerciseResponse struct {
	ID        int32     `json:"id" validate:"required" example:"1"`
	Name      string    `json:"name" validate:"required" example:"Bench Press"`
	CreatedAt time.Time `json:"created_at" validate:"required" example:"2023-01-01T15:04:05Z"`
	UpdatedAt time.Time `json:"updated_at" validate:"required" example:"2023-01-01T15:04:05Z"`
	UserID    string    `json:"user_id" validate:"required" example:"user-123"`
}

// WorkoutWithSetsResponse represents a workout with sets response for swagger documentation
type WorkoutWithSetsResponse struct {
	Timing        *settiming.Timing `json:"timing,omitempty"`
	WorkoutID     int32             `json:"workout_id" validate:"required" example:"1"`
	WorkoutDate   time.Time         `json:"workout_date" validate:"required" example:"2023-01-01T15:04:05Z"`
	WorkoutNotes  *string           `json:"workout_notes,omitempty" example:"Great workout today"`
	WorkoutFocus  *string           `json:"workout_focus,omitempty" example:"Upper Body"`
	SetID         int32             `json:"set_id" validate:"required" example:"1"`
	Weight        *float64          `json:"weight,omitempty" example:"225.5"`
	Reps          int32             `json:"reps" validate:"required" example:"10"`
	SetType       string            `json:"set_type" validate:"required" example:"working"`
	ExerciseID    int32             `json:"exercise_id" validate:"required" example:"1"`
	ExerciseName  string            `json:"exercise_name" validate:"required" example:"Bench Press"`
	ExerciseOrder *int32            `json:"exercise_order,omitempty" example:"0"`
	SetOrder      *int32            `json:"set_order,omitempty" example:"1"`
	Volume        float64           `json:"volume" validate:"required" example:"2250.5"`
}

// WorkoutHeader identifies an owned workout even when it has no sets.
type WorkoutHeader struct {
	ID           int32     `json:"id" validate:"required"`
	Date         time.Time `json:"date" validate:"required"`
	Notes        string    `json:"notes,omitempty"`
	WorkoutFocus string    `json:"workout_focus,omitempty"`
}

// WorkoutDetailResponse returns logged sets and the suggestions saved with the workout.
type WorkoutDetailResponse struct {
	DurationSeconds *int32                    `json:"durationSeconds,omitempty" validate:"omitempty,min=1,max=604800"`
	Summary         *WorkoutHeader            `json:"summary,omitempty"`
	DateIntent      *DateIntent               `json:"dateIntent" extensions:"x-nullable"`
	Sets            []WorkoutWithSetsResponse `json:"sets" validate:"required"`
	Recommendations []recommendation.Snapshot `json:"recommendations" validate:"required"`
}
