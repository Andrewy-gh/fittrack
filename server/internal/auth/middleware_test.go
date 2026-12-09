package auth

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/lestrrat-go/jwx/v3/jwa"
	"github.com/lestrrat-go/jwx/v3/jwk"
	"github.com/lestrrat-go/jwx/v3/jws"
	"github.com/lestrrat-go/jwx/v3/jwt"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

type MockJWKSCache struct {
	mock.Mock
}

func (m *MockJWKSCache) GetUserIDFromToken(tokenString string) (string, error) {
	args := m.Called(tokenString)
	return args.String(0), args.Error(1)
}

type MockUserService struct {
	mock.Mock
}

func (m *MockUserService) EnsureUser(ctx context.Context, userID string) (db.Users, error) {
	args := m.Called(ctx, userID)
	return args.Get(0).(db.Users), args.Error(1)
}

func TestAuthenticator_Middleware(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	tests := []struct {
		name           string
		path           string
		headers        map[string]string
		localE2E       *LocalE2EAuthConfig
		setupMocks     func(*MockJWKSCache, *MockUserService)
		expectedStatus int
		expectContext  bool
		expectedUserID string
	}{
		{
			name: "bypass non-API paths",
			path: "/health",
			headers: map[string]string{
				"x-stack-access-token": "valid-token",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				// No mocks needed as middleware should bypass
			},
			expectedStatus: http.StatusOK,
			expectContext:  false,
		},
		{
			name: "successful local e2e authentication",
			path: "/api/test",
			headers: map[string]string{
				"x-fittrack-dev-e2e-user": "local-e2e-user",
			},
			localE2E: &LocalE2EAuthConfig{
				Enabled: true,
				UserID:  "local-e2e-user",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				userService.On("EnsureUser", mock.Anything, "local-e2e-user").Return(db.Users{UserID: "local-e2e-user"}, nil)
			},
			expectedStatus: http.StatusOK,
			expectContext:  true,
			expectedUserID: "local-e2e-user",
		},
		{
			name: "rejects local e2e header when disabled",
			path: "/api/test",
			headers: map[string]string{
				"x-fittrack-dev-e2e-user": "local-e2e-user",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				// No mocks needed because the middleware should fail early.
			},
			expectedStatus: http.StatusUnauthorized,
			expectContext:  false,
		},
		{
			name:    "missing access token",
			path:    "/api/test",
			headers: map[string]string{},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				// No mocks needed as middleware should return early
			},
			expectedStatus: http.StatusUnauthorized,
			expectContext:  false,
		},
		{
			name: "invalid access token",
			path: "/api/test",
			headers: map[string]string{
				"x-stack-access-token": "invalid-token",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				jwkCache.On("GetUserIDFromToken", "invalid-token").Return("", assert.AnError)
			},
			expectedStatus: http.StatusUnauthorized,
			expectContext:  false,
		},
		{
			name: "user service failure",
			path: "/api/test",
			headers: map[string]string{
				"x-stack-access-token": "valid-token",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				jwkCache.On("GetUserIDFromToken", "valid-token").Return("user-123", nil)
				userService.On("EnsureUser", mock.Anything, "user-123").Return(db.Users{}, assert.AnError)
			},
			expectedStatus: http.StatusInternalServerError,
			expectContext:  false,
		},
		{
			name: "successful authentication with existing user",
			path: "/api/test",
			headers: map[string]string{
				"x-stack-access-token": "valid-token",
			},
			setupMocks: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				jwkCache.On("GetUserIDFromToken", "valid-token").Return("user-123", nil)
				userService.On("EnsureUser", mock.Anything, "user-123").Return(db.Users{UserID: "user-123"}, nil)
			},
			expectedStatus: http.StatusOK,
			expectContext:  true,
			expectedUserID: "user-123",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			mockJWKSCache := &MockJWKSCache{}
			mockUserService := &MockUserService{}
			tt.setupMocks(mockJWKSCache, mockUserService)

			auth := &Authenticator{
				logger:      logger,
				jwkCache:    mockJWKSCache,
				userService: mockUserService,
			}
			if tt.localE2E != nil {
				auth.WithLocalE2EAuth(*tt.localE2E)
			}

			var capturedContext context.Context
			nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				capturedContext = r.Context()
				w.WriteHeader(http.StatusOK)
			})

			req := httptest.NewRequest("GET", tt.path, nil)
			for key, value := range tt.headers {
				req.Header.Set(key, value)
			}

			w := httptest.NewRecorder()

			auth.Middleware(nextHandler).ServeHTTP(w, req)

			assert.Equal(t, tt.expectedStatus, w.Code)

			if tt.expectContext {
				userID, ok := user.Current(capturedContext)
				assert.True(t, ok, "Expected user ID in context")
				assert.Equal(t, tt.expectedUserID, userID)
			}

			mockJWKSCache.AssertExpectations(t)
			mockUserService.AssertExpectations(t)
		})
	}
}

func TestAuthenticator_Middleware_ProvidesUserContextBeforeEnsureUser(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	mockJWKSCache := &MockJWKSCache{}
	mockUserService := &MockUserService{}

	mockJWKSCache.On("GetUserIDFromToken", "valid-token").Return("user-123", nil)
	contextHasUser := mock.MatchedBy(func(ctx context.Context) bool {
		userID, ok := user.Current(ctx)
		return ok && userID == "user-123"
	})
	mockUserService.On("EnsureUser", contextHasUser, "user-123").Return(db.Users{UserID: "user-123"}, nil)

	auth := &Authenticator{logger: logger, jwkCache: mockJWKSCache, userService: mockUserService}
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Header.Set("x-stack-access-token", "valid-token")
	w := httptest.NewRecorder()

	auth.Middleware(nextHandler).ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)
	mockJWKSCache.AssertExpectations(t)
	mockUserService.AssertExpectations(t)
}

func TestAuthenticator_Middleware_LogsSafeErrorSummaries(t *testing.T) {
	tests := []struct {
		name         string
		setup        func(*MockJWKSCache, *MockUserService)
		wantStatus   int
		wantBody     string
		wantCategory string
		forbidden    []string
	}{
		{
			name: "invalid access token",
			setup: func(jwkCache *MockJWKSCache, _ *MockUserService) {
				jwkCache.On("GetUserIDFromToken", "invalid-token").Return("", fmt.Errorf("failed to parse token for project secret-project-id: SQLSTATE 42501"))
			},
			wantStatus:   http.StatusUnauthorized,
			wantBody:     `{"message":"unauthorized"}`,
			wantCategory: "jwt",
			forbidden: []string{
				"secret-project-id",
				"SQLSTATE",
				"42501",
				"failed to parse token for project",
			},
		},
		{
			name: "ensure user database error",
			setup: func(jwkCache *MockJWKSCache, userService *MockUserService) {
				jwkCache.On("GetUserIDFromToken", "valid-token").Return("user-123", nil)
				userService.On("EnsureUser", mock.Anything, "user-123").Return(db.Users{}, &pgconn.PgError{Code: "23505", Message: "duplicate key", ConstraintName: "users_email_key", Detail: "andy@example.com"})
			},
			wantStatus:   http.StatusInternalServerError,
			wantBody:     `{"message":"internal error"}`,
			wantCategory: "database",
			forbidden: []string{
				"pq:",
				"users_email_key",
				"andy@example.com",
				"SQLSTATE",
				"23505",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var logs bytes.Buffer
			logger := slog.New(slog.NewJSONHandler(&logs, nil))
			mockJWKSCache := &MockJWKSCache{}
			mockUserService := &MockUserService{}
			tt.setup(mockJWKSCache, mockUserService)

			auth := &Authenticator{
				logger:      logger,
				jwkCache:    mockJWKSCache,
				userService: mockUserService,
			}

			nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(http.StatusOK)
			})
			req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
			req.Header.Set("x-stack-access-token", "valid-token")
			if tt.name == "invalid access token" {
				req.Header.Set("x-stack-access-token", "invalid-token")
			}
			w := httptest.NewRecorder()

			auth.Middleware(nextHandler).ServeHTTP(w, req)

			assert.Equal(t, tt.wantStatus, w.Code)
			assert.JSONEq(t, tt.wantBody, w.Body.String())
			logOutput := logs.String()
			var responseLogs int
			for _, line := range strings.Split(strings.TrimSpace(logOutput), "\n") {
				var entry map[string]any
				require.NoError(t, json.Unmarshal([]byte(line), &entry))
				if entry["msg"] != "error response" {
					continue
				}
				responseLogs++
				assert.Equal(t, tt.wantCategory, entry["error_category"])
				assert.Equal(t, float64(tt.wantStatus), entry["status"])
				assert.Equal(t, true, entry["error_present"])
				assert.NotEmpty(t, entry["error_type"])
			}
			require.Equal(t, 1, responseLogs)
			for _, forbidden := range tt.forbidden {
				if strings.Contains(logOutput, forbidden) {
					t.Fatalf("auth log contains sensitive raw error detail %q: %s", forbidden, logOutput)
				}
			}

			mockJWKSCache.AssertExpectations(t)
			mockUserService.AssertExpectations(t)
		})
	}
}

func TestLocalJWKSCacheRejectsRedirect(t *testing.T) {
	requested := make(chan struct{}, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			requested <- struct{}{}
			http.Redirect(w, r, "/keys", http.StatusFound)
			return
		}
		t.Error("local JWKS client followed redirect")
	}))
	defer server.Close()
	// Registration waits for a successful fetch until its context expires.
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	_, err := NewJWKSCache(ctx, "test-project", server.URL+"/redirect")
	require.Error(t, err)
	select {
	case <-requested:
	default:
		t.Fatal("JWKS endpoint never received the initial request")
	}
}

func TestJWKSCache_GetUserIDFromToken_AllowsSmallIssuedAtClockSkew(t *testing.T) {
	cache, signedToken := newTestJWKSCacheAndToken(t, time.Now().Add(30*time.Second))

	userID, err := cache.GetUserIDFromToken(signedToken)

	assert.NoError(t, err)
	assert.Equal(t, "user-123", userID)
}

func TestJWKSCache_GetUserIDFromToken_RejectsIssuedAtBeyondClockSkew(t *testing.T) {
	cache, signedToken := newTestJWKSCacheAndToken(t, time.Now().Add(2*time.Minute))

	_, err := cache.GetUserIDFromToken(signedToken)

	assert.Error(t, err)
}

func TestJWKSCache_GetUserIDFromToken_ErrorCases(t *testing.T) {
	// This is a simplified test - in a real scenario, you'd want to mock the jwk library
	// or use test vectors with known good/bad tokens

	// Test with malformed token
	t.Run("malformed token", func(t *testing.T) {
		cache := &JWKSCache{}
		_, err := cache.GetUserIDFromToken("malformed.token.here")
		assert.Error(t, err, "Expected error for malformed token")
	})

	// Test with empty token
	t.Run("empty token", func(t *testing.T) {
		cache := &JWKSCache{}
		_, err := cache.GetUserIDFromToken("")
		assert.Error(t, err, "Expected error for empty token")
	})
}

func newTestJWKSCacheAndToken(t *testing.T, issuedAt time.Time) (*JWKSCache, string) {
	t.Helper()

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	assert.NoError(t, err)

	const keyID = "test-key"
	alg := jwa.RS256()

	publicKey, err := jwk.Import(&key.PublicKey)
	assert.NoError(t, err)
	assert.NoError(t, publicKey.Set(jwk.KeyIDKey, keyID))
	assert.NoError(t, publicKey.Set(jwk.AlgorithmKey, alg))

	keySet := jwk.NewSet()
	assert.NoError(t, keySet.AddKey(publicKey))

	token, err := jwt.NewBuilder().
		Issuer("https://api.stack-auth.com/api/v1/projects/test-project").
		Audience([]string{"test-project"}).
		Subject("user-123").
		IssuedAt(issuedAt).
		Expiration(time.Now().Add(5 * time.Minute)).
		Build()
	assert.NoError(t, err)

	headers := jws.NewHeaders()
	assert.NoError(t, headers.Set(jws.KeyIDKey, keyID))

	signedToken, err := jwt.Sign(token, jwt.WithKey(alg, key, jws.WithProtectedHeaders(headers)))
	assert.NoError(t, err)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(keySet)
	}))
	t.Cleanup(server.Close)
	cache, err := NewJWKSCache(t.Context(), "test-project", server.URL+"/jwks.json")
	require.NoError(t, err)
	return cache, string(signedToken)
}
