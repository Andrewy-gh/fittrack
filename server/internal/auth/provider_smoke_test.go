//go:build providersmoke

package auth

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// Explicit opt-in: exercise the production endpoint and the same cache/parser
// used by API startup, without signing in or requiring server credentials.
func TestLiveStackJWKS(t *testing.T) {
	const publicProjectID = "5d9ec16c-1975-40fe-85be-6c75d11b64d6"
	cache, err := NewJWKSCache(t.Context(), publicProjectID, "")
	require.NoError(t, err)
	require.Positive(t, cache.keySet.Len(), "provider published no keys")
}
