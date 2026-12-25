package main

import (
	"strings"
	"testing"
)

func TestFormatResponseTruncatesOnCharacterBoundary(t *testing.T) {
	text := strings.Repeat("a", 156) + "é" + strings.Repeat("b", 20)

	if got, want := formatResponse(text), strings.Repeat("a", 156)+"..."; got != want {
		t.Fatalf("formatResponse() = %q, want %q", got, want)
	}
}
