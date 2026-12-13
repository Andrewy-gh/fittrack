// Package settiming describes measurements attached to one completed effort.
package settiming

// Timing records measured work separately from the countdown chosen for the next rest.
// RestSeconds is unknown until the following effort starts.
type Timing struct {
	Kind              string   `json:"kind" validate:"required,oneof=lift carry cardio"`
	Seconds           int      `json:"seconds" validate:"required,min=1,max=604800"`
	RestSeconds       *int     `json:"restSeconds,omitempty" validate:"omitempty,min=0,max=604800"`
	RestTargetSeconds int      `json:"restTargetSeconds" validate:"required,min=1,max=3600"`
	PoundsPerHand     *float64 `json:"poundsPerHand,omitempty" validate:"omitempty,gt=0,max=10000"`
	DistanceMeters    *float64 `json:"distanceMeters,omitempty" validate:"omitempty,gt=0,max=1000000"`
	SpeedMph          *float64 `json:"speedMph,omitempty" validate:"omitempty,gt=0,max=200"`
	GradePercent      *float64 `json:"gradePercent,omitempty" validate:"omitempty,min=-30,max=100"`
}

// Timed efforts never supply strength inputs, including a synthetic repetition.
func (t *Timing) Matches(setType string, reps int, weight *float64) bool {
	if t == nil {
		return setType != "timed"
	}
	switch t.Kind {
	case "lift":
		return setType != "timed" && reps > 0 && t.PoundsPerHand == nil && t.DistanceMeters == nil && t.SpeedMph == nil && t.GradePercent == nil
	case "carry":
		return setType == "timed" && reps == 0 && weight == nil && t.PoundsPerHand != nil && t.SpeedMph == nil && t.GradePercent == nil
	case "cardio":
		return setType == "timed" && reps == 0 && weight == nil && t.PoundsPerHand == nil
	}
	return false
}
