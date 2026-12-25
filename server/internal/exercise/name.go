package exercise

import (
	"errors"
	"strings"
)

var errNameTaken = errors.New("another exercise already has this name")

// MatchName picks the exercise a person or assistant means from the names that
// contain query. An exact name wins, then one that differs only in case or outer
// spaces, then a sole candidate. Otherwise the caller must offer the choices.
func MatchName(query string, names []string) (int, bool) {
	for i, name := range names {
		if name == query {
			return i, true
		}
	}
	query = strings.TrimSpace(query)
	for i, name := range names {
		if strings.EqualFold(strings.TrimSpace(name), query) {
			return i, true
		}
	}
	return 0, len(names) == 1
}
