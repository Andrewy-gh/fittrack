package aichat

import (
	"context"
	"errors"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/request"
)

type runDateKey struct{}

// Pin tools and repaired drafts to the civil day used for admission, even on replay.
func withRunDate(ctx context.Context, zone string, started time.Time) (context.Context, error) {
	loc, ok := request.ParseTimezone(zone)
	if !ok {
		return nil, errors.New("timezone must be an explicit IANA timezone")
	}
	if started.IsZero() {
		started = time.Now()
	}
	return context.WithValue(ctx, runDateKey{}, started.In(loc)), nil
}

func runDate(ctx context.Context, fallback time.Time) time.Time {
	if day, ok := ctx.Value(runDateKey{}).(time.Time); ok {
		return day
	}
	return fallback.UTC()
}
