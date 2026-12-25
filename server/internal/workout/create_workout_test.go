package workout

import "context"

// CreateWorkout and CreateWorkoutWithID save the way the HTTP handler does,
// without a draft key. Only tests need them.
func (ws *WorkoutService) CreateWorkout(ctx context.Context, request CreateWorkoutRequest) error {
	_, err := ws.CreateWorkoutWithID(ctx, request)
	return err
}

func (ws *WorkoutService) CreateWorkoutWithID(ctx context.Context, request CreateWorkoutRequest) (int32, error) {
	return ws.createWorkout(ctx, CreateWorkoutHTTPBody{CreateWorkoutRequest: request}, "")
}
