package trainingprofile

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type Repository struct {
	queries *db.Queries
}

func NewRepository(queries *db.Queries) *Repository {
	return &Repository{
		queries: queries,
	}
}

func (r *Repository) Get(ctx context.Context, userID string) (*ProfileResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	row, err := r.queries.GetUserTrainingProfile(ctx, userID)
	if err != nil {
		if err == pgx.ErrNoRows {
			return emptyProfileResponse(), nil
		}
		return nil, fmt.Errorf("get user training profile: %w", err)
	}

	return profileResponseFromRow(row)
}

func (r *Repository) Upsert(ctx context.Context, userID string, req UpdateProfileRequest) (*ProfileResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	row, err := r.queries.UpsertUserTrainingProfileForSettings(ctx, db.UpsertUserTrainingProfileForSettingsParams{
		UserID:                          userID,
		Goals:                           req.Goals,
		PrimaryGoal:                     optionalText(req.PrimaryGoal),
		ExperienceLevel:                 optionalText(req.ExperienceLevel),
		PreferredSessionDurationMinutes: optionalInt(req.PreferredSessionDurationMinutes),
		UsualTrainingLocation:           optionalText(req.UsualTrainingLocation),
		AvailableEquipment:              encodeStringArray(req.AvailableEquipment),
		AvoidedExercises:                encodeStringArray(req.AvoidedExercises),
		MovementLimitations:             encodeOptionalStringArray(req.MovementLimitations),
	})
	if err != nil {
		return nil, fmt.Errorf("upsert user training profile: %w", err)
	}

	return profileResponseFromRow(row)
}

func optionalText(value *string) pgtype.Text {
	if value == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: *value, Valid: true}
}

func optionalInt(value *int32) pgtype.Int4 {
	if value == nil {
		return pgtype.Int4{}
	}
	return pgtype.Int4{Int32: *value, Valid: true}
}

func encodeStringArray(values []string) string {
	if values == nil {
		values = []string{}
	}
	encoded, _ := json.Marshal(values)
	return string(encoded)
}

func encodeOptionalStringArray(values *[]string) pgtype.Text {
	if values == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: encodeStringArray(*values), Valid: true}
}
