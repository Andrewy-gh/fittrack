package config

import (
	"os"
	"testing"
)

func TestMCPProductionClients(t *testing.T) {
	t.Setenv("RLS_ENFORCEMENT_REQUIRED", "")
	t.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	t.Setenv("PROJECT_ID", "test-project")
	t.Setenv("PRODUCTION_MCP_CLIENTS", "fly-callbacks")
	t.Setenv("MCP_CLIENTS", "")
	if err := os.Unsetenv("MCP_CLIENTS"); err != nil {
		t.Fatal(err)
	}
	for _, environment := range []string{"development", "staging", "production"} {
		t.Setenv("ENVIRONMENT", environment)
		cfg, err := Load()
		if err != nil {
			t.Fatal(err)
		}
		want := ""
		if environment == "production" {
			want = "fly-callbacks"
		}
		if cfg.MCPClients != want {
			t.Fatalf("unexpected callback selection for %s", environment)
		}
	}
	t.Setenv("MCP_CLIENTS", "")
	cfg, err := Load()
	if err != nil || cfg.MCPClients != "" {
		t.Fatal("explicit disable must override production defaults")
	}
}

func TestLoad_RLSEnforcementDefaults(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	t.Setenv("PROJECT_ID", "test-project")
	t.Setenv("E2E_LOCAL_JWKS_URL", "")

	for _, tt := range []struct {
		environment string
		want        bool
	}{
		{environment: "development", want: false},
		{environment: "staging", want: false},
		{environment: "production", want: true},
	} {
		t.Run(tt.environment, func(t *testing.T) {
			t.Setenv("ENVIRONMENT", tt.environment)
			for _, state := range []string{"unset", "empty"} {
				t.Run(state, func(t *testing.T) {
					t.Setenv("RLS_ENFORCEMENT_REQUIRED", "")
					if state == "unset" {
						if err := os.Unsetenv("RLS_ENFORCEMENT_REQUIRED"); err != nil {
							t.Fatal(err)
						}
					}
					cfg, err := Load()
					if err != nil {
						t.Fatal(err)
					}
					if cfg.RLSEnforcementRequired != tt.want {
						t.Fatalf("RLSEnforcementRequired = %t, want %t", cfg.RLSEnforcementRequired, tt.want)
					}
				})
			}
		})
	}
}

func TestLoad_RLSEnforcementExplicitValues(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	t.Setenv("PROJECT_ID", "test-project")
	t.Setenv("E2E_LOCAL_JWKS_URL", "")

	for _, tt := range []struct {
		environment string
		flag        string
		want        bool
		wantError   string
	}{
		{environment: "development", flag: "true", want: true},
		{environment: "development", flag: "false", want: false},
		{environment: "staging", flag: "true", want: true},
		{environment: "staging", flag: "false", want: false},
		{environment: "production", flag: "true", want: true},
		{environment: "production", flag: "false", wantError: "RLS_ENFORCEMENT_REQUIRED cannot be disabled in production"},
	} {
		t.Run(tt.environment+"/"+tt.flag, func(t *testing.T) {
			t.Setenv("ENVIRONMENT", tt.environment)
			t.Setenv("RLS_ENFORCEMENT_REQUIRED", tt.flag)
			cfg, err := Load()
			if tt.wantError != "" {
				if err == nil || err.Error() != tt.wantError {
					t.Fatalf("expected %q, got %v", tt.wantError, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if cfg.RLSEnforcementRequired != tt.want {
				t.Fatalf("RLSEnforcementRequired = %t, want %t", cfg.RLSEnforcementRequired, tt.want)
			}
		})
	}
}

func TestLoad_RLSEnforcementRejectsInvalidValues(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	t.Setenv("PROJECT_ID", "test-project")
	t.Setenv("E2E_LOCAL_JWKS_URL", "")

	for _, environment := range []string{"development", "staging", "production"} {
		t.Run(environment, func(t *testing.T) {
			t.Setenv("ENVIRONMENT", environment)
			for _, flag := range []string{" ", "TRUE", "1"} {
				t.Run(flag, func(t *testing.T) {
					t.Setenv("RLS_ENFORCEMENT_REQUIRED", flag)
					_, err := Load()
					if err == nil || err.Error() != "RLS_ENFORCEMENT_REQUIRED must be 'true' or 'false'" {
						t.Fatalf("expected strict boolean parsing error, got %v", err)
					}
				})
			}
		})
	}
}

func TestLoad_MissingDatabaseURL(t *testing.T) {
	// Only set PROJECT_ID, leave DATABASE_URL empty
	os.Setenv("PROJECT_ID", "test-project-123")
	os.Unsetenv("DATABASE_URL")
	defer cleanupEnv()

	_, err := Load()
	if err == nil {
		t.Fatal("expected error when DATABASE_URL is missing, got nil")
	}
}

func TestLoad_MissingProjectID(t *testing.T) {
	// Only set DATABASE_URL, leave PROJECT_ID empty
	os.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	os.Unsetenv("PROJECT_ID")
	defer cleanupEnv()

	_, err := Load()
	if err == nil {
		t.Fatal("expected error when PROJECT_ID is missing, got nil")
	}
}

func TestLoad_InvalidDatabaseURL(t *testing.T) {
	// Set invalid URL format
	os.Setenv("DATABASE_URL", "not-a-valid-url")
	os.Setenv("PROJECT_ID", "test-project-123")
	defer cleanupEnv()

	_, err := Load()
	if err == nil {
		t.Fatal("expected error when DATABASE_URL is invalid, got nil")
	}
}

func TestLoad_InvalidEnvironment(t *testing.T) {
	os.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/testdb")
	os.Setenv("PROJECT_ID", "test-project-123")
	os.Setenv("ENVIRONMENT", "invalid-env")
	defer cleanupEnv()

	_, err := Load()
	if err == nil {
		t.Fatal("expected error when ENVIRONMENT is invalid, got nil")
	}
}

func TestLoad_LocalE2EJWKSURL(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgresql://localhost/test")
	t.Setenv("PROJECT_ID", "test-project")
	t.Setenv("RLS_ENFORCEMENT_REQUIRED", "")
	const local = "http://127.0.0.1:25100/.well-known/jwks.json"
	for _, tc := range []struct {
		environment, enabled, endpoint string
		allowed                        bool
	}{
		{"production", "true", local, false},
		{"staging", "true", local, false},
		{"development", "false", local, false},
		{"development", "true", "http://localhost.example.test:25100/keys", false},
		{"development", "true", "http://user@localhost:25100/keys", false},
		{"development", "true", "https://localhost:25100/keys", false},
		{"development", "true", "http://localhost/keys", false},
		{"development", "true", "http://localhost:65536/keys", false},
		{"development", "true", local + "?query", false},
		{"development", "true", local + "#fragment", false},
		{"development", "true", local, true},
		{"development", "true", "http://localhost:1234/keys", false},
	} {
		t.Run(tc.environment+"/"+tc.enabled+"/"+tc.endpoint, func(t *testing.T) {
			t.Setenv("ENVIRONMENT", tc.environment)
			t.Setenv("E2E_LOCAL_AUTH_ENABLED", tc.enabled)
			t.Setenv("E2E_LOCAL_JWKS_URL", tc.endpoint)
			_, err := Load()
			if (err == nil) != tc.allowed {
				t.Fatalf("allowed = %t, Load error = %v", tc.allowed, err)
			}
		})
	}
}

func TestConfigLocalE2EAuthConfigured(t *testing.T) {
	t.Run("requires development environment and explicit flag", func(t *testing.T) {
		cfg := &Config{
			Environment:             "production",
			LocalE2EAuthEnabled:     true,
			LocalE2EAuthUserID:      "local-e2e-user",
			LocalE2EAuthEmail:       "local-e2e-user@example.test",
			LocalE2EAuthDisplayName: "Local E2E User",
		}

		if cfg.LocalE2EAuthConfigured() {
			t.Fatal("expected local e2e auth to stay disabled outside development")
		}
	})

	t.Run("returns true when local e2e auth is fully configured", func(t *testing.T) {
		cfg := &Config{
			Environment:             "development",
			LocalE2EAuthEnabled:     true,
			LocalE2EAuthUserID:      "local-e2e-user",
			LocalE2EAuthEmail:       "local-e2e-user@example.test",
			LocalE2EAuthDisplayName: "Local E2E User",
		}

		if !cfg.LocalE2EAuthConfigured() {
			t.Fatal("expected local e2e auth to be enabled when configured in development")
		}
	})
}

func TestGetAllowedOrigins_WithWhitespace(t *testing.T) {
	cfg := &Config{AllowedOrigins: "https://example.com , https://app.example.com  ,  http://localhost:3000"}
	origins := cfg.GetAllowedOrigins()

	if len(origins) != 3 {
		t.Fatalf("expected 3 origins, got: %d", len(origins))
	}

	// All whitespace should be trimmed
	expected := []string{"https://example.com", "https://app.example.com", "http://localhost:3000"}
	for i, exp := range expected {
		if origins[i] != exp {
			t.Errorf("expected origins[%d] to be '%s', got: %s", i, exp, origins[i])
		}
	}
}

func TestGetAllowedOrigins_WithEmptyValues(t *testing.T) {
	cfg := &Config{AllowedOrigins: "https://example.com,,https://app.example.com"}
	origins := cfg.GetAllowedOrigins()

	// Empty values should be filtered out
	if len(origins) != 2 {
		t.Fatalf("expected 2 origins, got: %d", len(origins))
	}

	expected := []string{"https://example.com", "https://app.example.com"}
	for i, exp := range expected {
		if origins[i] != exp {
			t.Errorf("expected origins[%d] to be '%s', got: %s", i, exp, origins[i])
		}
	}
}

// Test that invalid integer values are logged and default is used
// Test that Load() with invalid integer env vars still succeeds (uses defaults)
// cleanupEnv removes all test environment variables
func cleanupEnv() {
	os.Unsetenv("DATABASE_URL")
	os.Unsetenv("PROJECT_ID")
	os.Unsetenv("PORT")
	os.Unsetenv("METRICS_PORT")
	os.Unsetenv("LOG_LEVEL")
	os.Unsetenv("ENVIRONMENT")
	os.Unsetenv("RATE_LIMIT_RPM")
	os.Unsetenv("ALLOWED_ORIGINS")
	os.Unsetenv("DB_MAX_CONNS")
	os.Unsetenv("DB_MIN_CONNS")
	os.Unsetenv("DB_MAX_CONN_IDLE")
	os.Unsetenv("DB_MAX_CONN_LIFE")
	os.Unsetenv("DB_HEALTHCHECK")
	os.Unsetenv("RLS_ENFORCEMENT_REQUIRED")
	os.Unsetenv("METRICS_USERNAME")
	os.Unsetenv("METRICS_PASSWORD")
	os.Unsetenv("INNGEST_EVENT_KEY")
	os.Unsetenv("INNGEST_SIGNING_KEY")
	os.Unsetenv("E2E_LOCAL_JWKS_URL")
	os.Unsetenv("E2E_LOCAL_AUTH_ENABLED")
	os.Unsetenv("E2E_LOCAL_AUTH_USER_ID")
	os.Unsetenv("E2E_LOCAL_AUTH_EMAIL")
	os.Unsetenv("E2E_LOCAL_AUTH_DISPLAY_NAME")
}
