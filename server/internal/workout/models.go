package workout

import (
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/recommendation"
	"github.com/Andrewy-gh/fittrack/server/internal/settiming"
	"github.com/Andrewy-gh/fittrack/server/internal/workoutday"
	"github.com/jackc/pgx/v5/pgtype"
)

// Request/Response types
type DateIntent = workoutday.Intent

type CreateWorkoutRequest struct {
	DurationSeconds *int32 `json:"durationSeconds,omitempty" validate:"omitempty,min=1,max=604800"`
	// FormDateIntent is populated only when logging an edited Luna form, never from stored chat JSON.
	FormDateIntent  *DateIntent               `json:"-"`
	Recommendations []recommendation.Snapshot `json:"recommendations,omitempty" validate:"max=100"`
	Date            string                    `json:"date" validate:"required,datetime=2006-01-02T15:04:05Z07:00"`
	Notes           *string                   `json:"notes,omitempty" validate:"omitempty,max=256" extensions:"x-nullable"`
	WorkoutFocus    *string                   `json:"workoutFocus,omitempty" validate:"omitempty,max=256" extensions:"x-nullable"`
	Exercises       []ExerciseInput           `json:"exercises" validate:"required,min=1,dive"`
}

// CreateWorkoutHTTPBody extends direct workout writes only; stored chat draft
// payloads still use CreateWorkoutRequest without date intent.
type CreateWorkoutHTTPBody struct {
	AssistantDraftID string `json:"assistantDraftId,omitempty" validate:"omitempty,uuid"`
	CreateWorkoutRequest
	DateIntent *DateIntent `json:"dateIntent,omitempty" extensions:"x-nullable"`
}

type ExerciseInput struct {
	CatalogID *string    `json:"catalog_id,omitempty"`
	Name      string     `json:"name" validate:"required,min=1,max=256"`
	Sets      []SetInput `json:"sets" validate:"required,min=1,dive"`
}

type SetInput struct {
	Timing  *settiming.Timing `json:"timing,omitempty"`
	Weight  *float64          `json:"weight,omitempty" validate:"omitempty,gte=0,lte=999999999.9" extensions:"x-nullable"`
	Reps    int               `json:"reps" binding:"required" validate:"required_unless=SetType timed,gte=0"`
	SetType string            `json:"setType" validate:"required,oneof=warmup working timed"`
}

// POST and PUT have distinct top-level presence semantics but share the same
// exercise and set contract.
type workoutRequestDraft struct {
	DurationSeconds   *int32
	Date              string
	DateIntent        *DateIntent
	DateIntentPresent bool
	Notes             *string
	WorkoutFocus      *string
	Exercises         []ExerciseInput
}

// PostgreSQL-specific types

type PGWorkoutData struct {
	DurationSeconds *int32
	Date            pgtype.Timestamptz
	DateIntent      pgtype.Text
	CalendarDate    pgtype.Date
	Notes           pgtype.Text
	WorkoutFocus    pgtype.Text
}

type PGSetData struct {
	Timing        *settiming.Timing
	ExerciseName  string
	Weight        pgtype.Numeric
	Reps          int32
	SetType       string
	ExerciseOrder int32
	SetOrder      int32
}

type PGReformattedRequest struct {
	Workout   PGWorkoutData
	Exercises []ExerciseData
	Sets      []PGSetData
}

// Internal data structures

type WorkoutData struct {
	DurationSeconds   *int32
	Date              time.Time
	DateIntent        *DateIntent
	DateIntentPresent bool
	Notes             *string
	WorkoutFocus      *string
}

type ExerciseData struct {
	CatalogID *string
	Name      string
}

type SetData struct {
	Timing       *settiming.Timing
	ExerciseName string
	Weight       *float64
	Reps         int
	SetType      string
}
type ReformattedRequest struct {
	SaveKey           string
	SaveHash          []byte
	ExpectedVersion   *int32
	EditHash          []byte
	AssistantDraftID  string
	AssistantSaveHash []byte
	Recommendations   []recommendation.Snapshot
	Workout           WorkoutData
	Exercises         []ExerciseData
	Sets              []SetData
}

// UPDATE endpoint types for PUT /api/workouts/{id}
// Returns 204 No Content on success
type UpdateWorkoutRequest struct {
	// ExpectedVersion is the version the editor loaded. Omit it to replace unconditionally.
	ExpectedVersion   *int32          `json:"expectedVersion,omitempty" validate:"omitempty,min=1"`
	DurationSeconds   *int32          `json:"durationSeconds,omitempty" validate:"omitempty,min=1,max=604800"`
	Date              string          `json:"date" validate:"required,datetime=2006-01-02T15:04:05Z07:00"`
	DateIntent        *DateIntent     `json:"dateIntent,omitempty" extensions:"x-nullable"`
	DateIntentPresent bool            `json:"-"`
	Notes             *string         `json:"notes,omitempty" validate:"omitempty,max=256" extensions:"x-nullable"`
	WorkoutFocus      *string         `json:"workoutFocus,omitempty" validate:"omitempty,max=256" extensions:"x-nullable"`
	Exercises         []ExerciseInput `json:"exercises" validate:"required,min=1,dive"`
}

// Contribution Graph types for GET /api/workouts/contribution-data
type WorkoutSummary struct {
	ID   int32  `json:"id"`
	Time string `json:"time"`
	// Calendar intent means only a day was chosen, so Time is not a real clock time.
	DateIntent *DateIntent `json:"dateIntent,omitempty" extensions:"x-nullable"`
	Focus      *string     `json:"focus"`
	Volume     float64     `json:"volume"`
}

type ContributionDay struct {
	Date     string           `json:"date"`
	Count    int              `json:"count"`
	Level    int              `json:"level"`
	Workouts []WorkoutSummary `json:"workouts"`
}

type ContributionDataResponse struct {
	Days []ContributionDay `json:"days"`
}

type LatestWorkoutNoteResponse struct {
	DateIntent *DateIntent `json:"dateIntent,omitempty"`
	WorkoutID  int32       `json:"workoutId" validate:"required" example:"1"`
	Date       time.Time   `json:"date" validate:"required" example:"2023-01-01T15:04:05Z"`
	Note       string      `json:"note" validate:"required" example:"Great workout today"`
}

type NewWorkoutContextResponse struct {
	LatestWorkoutNote *LatestWorkoutNoteResponse `json:"latestWorkoutNote,omitempty"`
}
