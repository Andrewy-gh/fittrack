package guardrails

import (
	"os/exec"
	"strings"
	"testing"
)

const modulePath = "github.com/Andrewy-gh/fittrack/server"

func TestProductionAPIDependencies(t *testing.T) {
	if got := testOnlyDependencies(t, "./cmd/api"); len(got) != 0 {
		t.Fatalf("production API depends on test-only packages: %v", got)
	}
}

func TestProductionDependencyGuardControls(t *testing.T) {
	// List actual production-mode package graphs, not fabricated go list output.
	if got := testOnlyDependencies(t, "./internal/guardrails/testdata/clean"); len(got) != 0 {
		t.Errorf("stdlib and SDK dependencies should pass, got %v", got)
	}
	want := modulePath + "/internal/testutils"
	if got := testOnlyDependencies(t, "./internal/guardrails/testdata/forbidden"); len(got) != 1 || got[0] != want {
		t.Errorf("synthetic testutils import should be rejected, got %v, want [%s]", got, want)
	}
}

func testOnlyDependencies(t *testing.T, target string) []string {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "go", "list", "-deps", target)
	cmd.Dir = "../.."
	output, err := cmd.Output()
	if err != nil {
		if exit, ok := err.(*exec.ExitError); ok {
			t.Fatalf("go list -deps %s: %v\n%s", target, err, exit.Stderr)
		}
		t.Fatalf("go list -deps %s: %v", target, err)
	}
	var forbidden []string
	for _, dependency := range strings.Fields(string(output)) {
		for _, helper := range []string{"testutils", "testhelpers"} {
			prefix := modulePath + "/internal/" + helper
			if dependency == prefix || strings.HasPrefix(dependency, prefix+"/") {
				forbidden = append(forbidden, dependency)
			}
		}
	}
	return forbidden
}
