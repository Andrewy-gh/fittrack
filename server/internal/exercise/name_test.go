package exercise

import (
	"strings"
	"testing"
)

func TestMatchName(t *testing.T) {
	for _, tt := range []struct {
		name, query string
		names       []string
		want        string
	}{
		{"exact beats an earlier variant", "squat", []string{"Squat", "squat"}, "squat"},
		{"case and outer spaces are ignored", " squat ", []string{"Front Squat", "Squat"}, "Squat"},
		{"sole partial match", "front", []string{"Front Squat"}, "Front Squat"},
		{"several partial matches", "squat", []string{"Front Squat", "Goblet Squat"}, ""},
		{"nothing to match", "squat", nil, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := ""
			if i, ok := MatchName(tt.query, tt.names); ok {
				got = tt.names[i]
			}
			if got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func FuzzMatchName(f *testing.F) {
	f.Add("squat", "Front Squat\nSquat\nsquat")
	f.Add(" ", "")
	f.Add("%", "Row\n%")
	f.Fuzz(func(t *testing.T, query, joined string) {
		names := strings.Split(joined, "\n")
		same := func(name string) bool {
			return strings.EqualFold(strings.TrimSpace(name), strings.TrimSpace(query))
		}
		i, ok := MatchName(query, names)
		if ok && (i < 0 || i >= len(names)) {
			t.Fatalf("index %d is outside %q", i, names)
		}
		for _, name := range names {
			if name == query && (!ok || names[i] != query) {
				t.Fatalf("%q did not select its exact name from %q", query, names)
			}
			if same(name) && (!ok || !same(names[i])) {
				t.Fatalf("%q did not select a same-name exercise from %q", query, names)
			}
		}
		if ok && len(names) > 1 && !same(names[i]) {
			t.Fatalf("%q guessed %q from %q", query, names[i], names)
		}
	})
}
