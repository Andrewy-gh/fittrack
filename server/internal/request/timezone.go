package request

import (
	"context"
	"regexp"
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

// LoadLocation also accepts some filesystem paths; accept only zone identifiers.
var zoneIdentifier = regexp.MustCompile(`^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$`)

// ParseTimezone resolves an explicit IANA location. Legacy empty values mean UTC.
func ParseTimezone(zone string) (*time.Location, bool) {
	if zone == "" {
		return time.UTC, true
	}
	if !zoneIdentifier.MatchString(zone) || strings.HasPrefix(zone, "posix/") || strings.HasPrefix(zone, "right/") {
		return nil, false
	}
	switch strings.ToLower(zone) {
	case "local", "localtime", "posixrules":
		return nil, false
	}
	loc, err := time.LoadLocation(zone)
	return loc, err == nil
}

func Timezone(ctx context.Context) string {
	zone, _ := ctx.Value(timezoneKey{}).(string)
	return zone
}
