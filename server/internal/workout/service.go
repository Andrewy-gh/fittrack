package workout

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/Andrewy-gh/fittrack/server/internal/workoutday"
	"log/slog"
	"sort"
	"sync"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/exercisecatalog"
	"github.com/Andrewy-gh/fittrack/server/internal/recommendation"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

var ErrInvalidCatalog = errors.New("invalid or conflicting exercise catalog selection")
var ErrInvalidDateIntent = errors.New("invalid workout date intent")

// WorkoutRepository supports concurrent reads of focus templates and latest notes.
type WorkoutRepository interface {
	ListWorkouts(ctx context.Context, userID string) ([]db.Workout, error)
	ListWorkoutFocusTemplates(ctx context.Context, userID string) ([]db.ListWorkoutFocusTemplatesRow, error)
	GetLatestWorkoutNote(ctx context.Context, userID string) (db.GetLatestWorkoutNoteRow, error)
	GetWorkout(ctx context.Context, id int32, userID string) (db.Workout, error)
	GetWorkoutWithSets(ctx context.Context, id int32, userID string) ([]db.GetWorkoutWithSetsRow, error)
	ListWorkoutFocusValues(ctx context.Context, userID string) ([]string, error)
	GetContributionData(ctx context.Context, userID string) ([]db.GetContributionDataRow, error)
	SaveWorkout(ctx context.Context, reformatted *ReformattedRequest, userID string) error
	SaveWorkoutWithID(ctx context.Context, reformatted *ReformattedRequest, userID string) (int32, error)
	UpdateWorkout(ctx context.Context, id int32, reformatted *ReformattedRequest, userID string) error
	DeleteWorkout(ctx context.Context, id int32, userID string) error
}

type WorkoutService struct {
	logger *slog.Logger
	repo   WorkoutRepository
}

func NewService(logger *slog.Logger, repo WorkoutRepository) *WorkoutService {
	return &WorkoutService{
		logger: logger,
		repo:   repo,
	}
}

func (ws *WorkoutService) ListWorkouts(ctx context.Context) ([]db.Workout, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}
	workouts, err := ws.repo.ListWorkouts(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list workouts: %w", err)
	}
	return workouts, nil
}

func (ws *WorkoutService) GetNewWorkoutContext(ctx context.Context) (*NewWorkoutContextResponse, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}

	// These pool-backed reads share only the authenticated user, not results.
	// Bound fan-out to two and join before returning, including on errors.
	var templates []db.ListWorkoutFocusTemplatesRow
	var templateErr error
	var reads sync.WaitGroup
	reads.Add(1)
	go func() {
		defer reads.Done()
		templates, templateErr = ws.repo.ListWorkoutFocusTemplates(ctx, userID)
	}()
	latestNote, err := ws.repo.GetLatestWorkoutNote(ctx, userID)
	reads.Wait()
	// Preserve template-error precedence and the optional missing-note behavior.
	if templateErr != nil {
		return nil, fmt.Errorf("failed to list workout focus templates: %w", templateErr)
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("failed to get latest workout note: %w", err)
	}

	response := &NewWorkoutContextResponse{
		FocusTemplates: make([]FocusTemplateResponse, 0, len(templates)),
	}

	for _, template := range templates {
		if template.WorkoutFocus == "" {
			continue
		}

		response.FocusTemplates = append(response.FocusTemplates, FocusTemplateResponse{
			Focus:     template.WorkoutFocus,
			WorkoutID: template.WorkoutID,
			Date:      template.Date.Time,
		})
	}

	if err == nil && latestNote.Notes.Valid {
		response.LatestWorkoutNote = &LatestWorkoutNoteResponse{
			WorkoutID:  latestNote.WorkoutID,
			Date:       latestNote.Date.Time,
			Note:       latestNote.Notes.String,
			DateIntent: workoutday.FromStorage(latestNote.DateIntent, latestNote.CalendarDate),
		}
	}

	return response, nil
}

func (ws *WorkoutService) GetWorkoutWithSets(ctx context.Context, id int32) (*WorkoutDetailResponse, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}
	// One statement supplies both intent and the timestamp, notes and sets that
	// the editor sends back together. Separate statements can see different edits.
	rows, err := ws.repo.GetWorkoutWithSets(ctx, id, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get workout with sets: %w", err)
	}
	if len(rows) == 0 {
		return nil, &apperrors.NotFound{Resource: "workout", ID: fmt.Sprintf("%d", id)}
	}
	header := rows[0]
	detail := &WorkoutDetailResponse{
		DurationSeconds: header.DurationSeconds,
		DateIntent:      workoutday.FromStorage(header.DateIntent, header.CalendarDate),
		Sets:            []WorkoutWithSetsResponse{},
		Recommendations: []recommendation.Snapshot{},
	}
	if !header.HasSet {
		detail.Summary = &WorkoutHeader{ID: header.WorkoutID, Date: header.WorkoutDate.Time, Notes: header.WorkoutNotes.String, WorkoutFocus: header.WorkoutFocus.String}
		return detail, nil
	}
	detail.Sets, err = ws.convertWorkoutWithSetsRows(rows)
	if err != nil {
		return nil, fmt.Errorf("failed to convert workout with sets rows: %w", err)
	}
	var recommendations []recommendation.Snapshot
	if err := json.Unmarshal(header.RecommendationContext, &recommendations); err != nil {
		return nil, fmt.Errorf("failed to read workout recommendations: %w", err)
	}
	if recommendations != nil {
		detail.Recommendations = recommendations
	}
	return detail, nil
}

func (ws *WorkoutService) CreateWorkout(ctx context.Context, requestBody CreateWorkoutRequest) error {
	_, err := ws.CreateWorkoutWithID(ctx, requestBody)
	return err
}

func (ws *WorkoutService) CreateWorkoutWithID(ctx context.Context, requestBody CreateWorkoutRequest) (int32, error) {
	return ws.createWorkout(ctx, CreateWorkoutHTTPBody{CreateWorkoutRequest: requestBody})
}

func (ws *WorkoutService) createWorkout(ctx context.Context, req CreateWorkoutHTTPBody) (int32, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return 0, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}
	// Transform the request to our internal format
	reformatted, err := ws.transformCreateWithIntent(req.CreateWorkoutRequest, req.DateIntent)
	if err != nil {
		return 0, fmt.Errorf("failed to transform request: %w", err)
	}

	if req.AssistantDraftID != "" {
		payload, err := json.Marshal(req)
		if err != nil {
			return 0, err
		}
		hash := sha256.Sum256(payload)
		reformatted.AssistantDraftID = req.AssistantDraftID
		reformatted.AssistantSaveHash = hash[:]
	}
	// Use repository to save the workout
	workoutID, err := ws.repo.SaveWorkoutWithID(ctx, reformatted, userID)
	if err != nil {
		return 0, fmt.Errorf("failed to save workout: %w", err)
	}

	return workoutID, nil
}

// UpdateWorkout updates an existing workout (PUT endpoint)
// Returns 204 No Content on success
func (ws *WorkoutService) UpdateWorkout(ctx context.Context, id int32, req UpdateWorkoutRequest) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}

	// First, validate that the workout exists and belongs to the user
	// This helps provide better error messages (404 vs generic error)
	_, err := ws.repo.GetWorkout(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "workout", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return fmt.Errorf("failed to look up workout before update: %w", err)
	}

	// Transform the request to our internal format (same as CreateWorkout)
	reformatted, err := ws.transformUpdateRequest(req)
	if err != nil {
		return fmt.Errorf("failed to transform update request: %w", err)
	}

	// Perform the update
	if err := ws.repo.UpdateWorkout(ctx, id, reformatted, userID); err != nil {
		return fmt.Errorf("failed to update workout: %w", err)
	}

	return nil
}

// DeleteWorkout deletes an existing workout (DELETE endpoint)
// Returns 204 No Content on success
func (ws *WorkoutService) DeleteWorkout(ctx context.Context, id int32) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}

	// First, validate that the workout exists and belongs to the user
	// This helps provide better error messages (404 vs generic error)
	_, err := ws.repo.GetWorkout(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "workout", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return fmt.Errorf("failed to look up workout before delete: %w", err)
	}

	// Call repository to delete the workout
	if err := ws.repo.DeleteWorkout(ctx, id, userID); err != nil {
		return fmt.Errorf("failed to delete workout: %w", err)
	}

	return nil
}

// ListWorkoutFocusValues retrieves all distinct workout focus values for the authenticated user
func (ws *WorkoutService) ListWorkoutFocusValues(ctx context.Context) ([]string, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}
	focusValues, err := ws.repo.ListWorkoutFocusValues(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list workout focus values: %w", err)
	}

	// Ensure we always return an empty slice, not nil
	if focusValues == nil {
		focusValues = []string{}
	}

	return focusValues, nil
}

// GetContributionData retrieves complete contribution history for analytics.
func (ws *WorkoutService) GetContributionData(ctx context.Context) (*ContributionDataResponse, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "workout", UserID: ""}
	}

	rows, err := ws.repo.GetContributionData(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get contribution data: %w", err)
	}

	// Convert rows to ContributionDay slice and calculate levels
	days := ws.convertContributionRows(rows)

	return &ContributionDataResponse{Days: days}, nil
}

// convertContributionRows converts database rows to ContributionDay slice with calculated levels
func (ws *WorkoutService) convertContributionRows(rows []db.GetContributionDataRow) []ContributionDay {
	if len(rows) == 0 {
		return []ContributionDay{}
	}

	counts := make([]int, len(rows))
	for i, row := range rows {
		counts[i] = int(row.Count)
	}

	thresholds := ws.calculateLevelThresholds(counts)

	days := make([]ContributionDay, len(rows))
	for i, row := range rows {
		workouts := ws.parseWorkouts(row.Workouts)

		days[i] = ContributionDay{
			Date:     row.Date.Time.Format("2006-01-02"),
			Count:    int(row.Count),
			Level:    ws.calculateLevel(int(row.Count), thresholds),
			Workouts: workouts,
		}
	}

	return days
}

// calculateLevelThresholds returns thresholds for levels 1-4
// Uses percentiles (25th, 50th, 75th) when 10+ workout days, otherwise static thresholds
func (ws *WorkoutService) calculateLevelThresholds(counts []int) [4]int {
	// Filter out zero counts for threshold calculation
	nonZeroCounts := make([]int, 0, len(counts))
	for _, c := range counts {
		if c > 0 {
			nonZeroCounts = append(nonZeroCounts, c)
		}
	}

	// Use static thresholds if fewer than 30 workout days
	if len(nonZeroCounts) < 30 {
		return [4]int{1, 6, 11, 16} // 0, 1-5, 6-10, 11-15, 16+
	}

	// Sort for percentile calculation
	sorted := make([]int, len(nonZeroCounts))
	copy(sorted, nonZeroCounts)
	sort.Ints(sorted)

	// Calculate percentiles (25th, 50th, 75th)
	p25 := percentile(sorted, 25)
	p50 := percentile(sorted, 50)
	p75 := percentile(sorted, 75)

	// Ensure thresholds are strictly increasing and at least 1
	t1 := max(1, p25)
	t2 := max(t1+1, p50)
	t3 := max(t2+1, p75)
	t4 := t3 + 1

	return [4]int{t1, t2, t3, t4}
}

// percentile calculates the p-th percentile of a sorted slice
func percentile(sorted []int, p int) int {
	if len(sorted) == 0 {
		return 0
	}
	idx := (p * (len(sorted) - 1)) / 100
	return sorted[idx]
}

// calculateLevel returns the level (0-4) based on count and thresholds
func (ws *WorkoutService) calculateLevel(count int, thresholds [4]int) int {
	if count == 0 {
		return 0
	}
	if count < thresholds[1] {
		return 1
	}
	if count < thresholds[2] {
		return 2
	}
	if count < thresholds[3] {
		return 3
	}
	return 4
}

// parseWorkouts parses JSON workout data into []WorkoutSummary
func (ws *WorkoutService) parseWorkouts(workoutsJSON []byte) []WorkoutSummary {
	if workoutsJSON == nil || len(workoutsJSON) == 0 {
		return []WorkoutSummary{}
	}

	var workouts []WorkoutSummary
	if err := json.Unmarshal(workoutsJSON, &workouts); err != nil {
		ws.logger.Warn("failed to parse workouts JSON", "error", err)
		return []WorkoutSummary{}
	}

	return workouts
}

func newCreateWorkoutDraft(request CreateWorkoutRequest) workoutRequestDraft {
	return workoutRequestDraft{
		DurationSeconds: request.DurationSeconds,
		DateIntent:      request.FormDateIntent,
		Date:            request.Date,
		Notes:           request.Notes,
		WorkoutFocus:    request.WorkoutFocus,
		Exercises:       request.Exercises,
	}
}

func newUpdateWorkoutDraft(request UpdateWorkoutRequest) workoutRequestDraft {
	return workoutRequestDraft{
		DurationSeconds:   request.DurationSeconds,
		Date:              request.Date,
		DateIntent:        request.DateIntent,
		DateIntentPresent: request.DateIntentPresent,
		Notes:             request.Notes,
		WorkoutFocus:      request.WorkoutFocus,
		Exercises:         request.Exercises,
	}
}

var ErrInvalidTiming = errors.New("invalid combination of set timing, reps and load")

func transformWorkoutRequest(logger *slog.Logger, request workoutRequestDraft) (*ReformattedRequest, error) {
	if request.DateIntent != nil {
		switch request.DateIntent.Kind {
		case "instant":
			if request.DateIntent.Date != nil {
				return nil, ErrInvalidDateIntent
			}
		case "calendar":
			if request.DateIntent.Date == nil {
				return nil, ErrInvalidDateIntent
			}
			parsed, err := time.Parse("2006-01-02", *request.DateIntent.Date)
			if err != nil || parsed.Format("2006-01-02") != *request.DateIntent.Date {
				return nil, ErrInvalidDateIntent
			}
		default:
			return nil, ErrInvalidDateIntent
		}
	}
	// Parse date
	parsedDate, err := time.Parse("2006-01-02T15:04:05Z07:00", request.Date)
	if err != nil {
		logger.Error("failed to parse date", "error", err)
		return nil, fmt.Errorf("invalid date format: %w", err)
	}

	// Create workout data
	workout := WorkoutData{
		DurationSeconds:   request.DurationSeconds,
		Date:              parsedDate,
		DateIntent:        request.DateIntent,
		DateIntentPresent: request.DateIntentPresent,
		Notes:             request.Notes,
		WorkoutFocus:      request.WorkoutFocus,
	}

	// Process exercises and sets
	catalogLinks := make(map[string]string)
	var exercises []ExerciseData
	var sets []SetData

	for _, exercise := range request.Exercises {
		link := ""
		if exercise.CatalogID != nil {
			link = *exercise.CatalogID
			if exercisecatalog.Find(link) == nil {
				return nil, ErrInvalidCatalog
			}
		}
		previous, exists := catalogLinks[exercise.Name]
		if exists && previous != link {
			return nil, ErrInvalidCatalog
		}
		catalogLinks[exercise.Name] = link
		if !exists {
			exercises = append(exercises, ExerciseData{
				Name:      exercise.Name,
				CatalogID: exercise.CatalogID,
			})
		}

		for _, set := range exercise.Sets {
			if !set.Timing.Matches(set.SetType, set.Reps, set.Weight) {
				return nil, ErrInvalidTiming
			}
			sets = append(sets, SetData{
				Timing:       set.Timing,
				ExerciseName: exercise.Name,
				Weight:       set.Weight,
				Reps:         set.Reps,
				SetType:      set.SetType,
			})
		}
	}

	return &ReformattedRequest{
		Workout:   workout,
		Exercises: exercises,
		Sets:      sets,
	}, nil
}

func (ws *WorkoutService) transformRequest(request CreateWorkoutRequest) (*ReformattedRequest, error) {
	return ws.transformCreateWithIntent(request, nil)
}

func (ws *WorkoutService) transformCreateWithIntent(request CreateWorkoutRequest, intent *DateIntent) (*ReformattedRequest, error) {
	draft := newCreateWorkoutDraft(request)
	draft.DateIntent = intent
	reformatted, err := transformWorkoutRequest(ws.logger, draft)
	if err != nil {
		return nil, err
	}
	reformatted.Recommendations = request.Recommendations

	// Manual create has always inserted all sets for an exercise together,
	// in first-exercise order, even when the payload repeats an exercise later.
	exerciseOrder := make(map[string]int, len(reformatted.Exercises))
	for i, exercise := range reformatted.Exercises {
		exerciseOrder[exercise.Name] = i
	}
	sort.SliceStable(reformatted.Sets, func(i, j int) bool {
		return exerciseOrder[reformatted.Sets[i].ExerciseName] < exerciseOrder[reformatted.Sets[j].ExerciseName]
	})
	return reformatted, nil
}

func (ws *WorkoutService) transformUpdateRequest(request UpdateWorkoutRequest) (*ReformattedRequest, error) {
	return transformWorkoutRequest(ws.logger, newUpdateWorkoutDraft(request))
}

// convertWorkoutWithSetsRows converts database rows to response type, handling pgtype.Numeric to float64 conversion
func (ws *WorkoutService) convertWorkoutWithSetsRows(rows []db.GetWorkoutWithSetsRow) ([]WorkoutWithSetsResponse, error) {
	response := make([]WorkoutWithSetsResponse, len(rows))

	for i, row := range rows {
		var weight *float64
		if row.Weight.Valid {
			f64, err := row.Weight.Float64Value()
			if err != nil {
				return nil, fmt.Errorf("failed to convert weight: %w", err)
			}
			weight = &f64.Float64
		}

		var volume float64
		if row.Volume.Valid {
			f64, err := row.Volume.Float64Value()
			if err != nil {
				return nil, fmt.Errorf("failed to convert volume: %w", err)
			}
			volume = f64.Float64
		}

		var exerciseOrder *int32
		if row.ExerciseOrder != 0 {
			exerciseOrder = &row.ExerciseOrder
		}

		var setOrder *int32
		if row.SetOrder != 0 {
			setOrder = &row.SetOrder
		}

		var workoutNotes *string
		if row.WorkoutNotes.Valid {
			workoutNotes = &row.WorkoutNotes.String
		}

		var workoutFocus *string
		if row.WorkoutFocus.Valid {
			workoutFocus = &row.WorkoutFocus.String
		}

		response[i] = WorkoutWithSetsResponse{
			Timing:        row.Timing,
			WorkoutID:     row.WorkoutID,
			WorkoutDate:   row.WorkoutDate.Time,
			WorkoutNotes:  workoutNotes,
			WorkoutFocus:  workoutFocus,
			SetID:         row.SetID,
			Weight:        weight,
			Reps:          row.Reps,
			SetType:       row.SetType,
			ExerciseID:    row.ExerciseID,
			ExerciseName:  row.ExerciseName,
			ExerciseOrder: exerciseOrder,
			SetOrder:      setOrder,
			Volume:        volume,
		}
	}

	return response, nil
}
