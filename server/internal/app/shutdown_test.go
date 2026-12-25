package app

import (
	"os"
	"regexp"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// Fly kills the process at kill_timeout, whatever the server is still finishing.
func TestFlyWaitsForShutdownDrain(t *testing.T) {
	config, err := os.ReadFile("../../../fly.toml")
	require.NoError(t, err)
	match := regexp.MustCompile(`(?m)^kill_timeout = '([^']+)'$`).FindSubmatch(config)
	require.NotNil(t, match, "fly.toml must set kill_timeout; Fly's default is 5s")
	killTimeout, err := time.ParseDuration(string(match[1]))
	require.NoError(t, err)
	require.Greater(t, killTimeout, shutdownDrain)
}
