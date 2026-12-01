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
	if strings.TrimSpace(zone) != zone || strings.EqualFold(zone, "local") {
		return ctx, false
	}
	if _, err := time.LoadLocation(zone); err != nil {
		return ctx, false
	}
	return context.WithValue(ctx, timezoneKey{}, zone), true
}

func Timezone(ctx context.Context) string {
	zone, _ := ctx.Value(timezoneKey{}).(string)
	return zone
}
