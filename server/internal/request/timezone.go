package request

import (
	"context"
	"strings"
	"time"
)

type timezoneKey struct{}

// WithTimezone accepts an explicit IANA zone or an omitted zone.
func WithTimezone(ctx context.Context, zone string) (context.Context, bool) {
	if zone == "" {
		return ctx, true
	}
	if _, ok := ParseTimezone(zone); !ok {
		return ctx, false
	}
	return context.WithValue(ctx, timezoneKey{}, zone), true
}

// ParseTimezone resolves an explicit IANA location. Legacy empty values mean UTC.
func ParseTimezone(zone string) (*time.Location, bool) {
	if strings.TrimSpace(zone) != zone || strings.EqualFold(zone, "local") {
		return nil, false
	}
	loc, err := time.LoadLocation(zone)
	return loc, err == nil
}

func Timezone(ctx context.Context) string {
	zone, _ := ctx.Value(timezoneKey{}).(string)
	return zone
}
