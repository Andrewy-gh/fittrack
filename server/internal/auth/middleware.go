package auth

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/e2eauth"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/lestrrat-go/httprc/v3"
	"github.com/lestrrat-go/jwx/v3/jwk"
	"github.com/lestrrat-go/jwx/v3/jwt"
)

const (
	stackIssuerTemplate       = "https://api.stack-auth.com/api/v1/projects/%s"
	hexclaveIssuerTemplate    = "https://api.hexclave.com/api/v1/projects/%s"
	stackAccessTokenClockSkew = time.Minute
)

type JWKSProvider interface {
	GetUserIDFromToken(tokenString string) (string, error)
}

type UserServiceProvider interface {
	EnsureUser(ctx context.Context, userID string) (db.Users, error)
}

type Authenticator struct {
	logger      *slog.Logger
	jwkCache    JWKSProvider
	userService UserServiceProvider
	localE2E    *LocalE2EAuthConfig
}

type LocalE2EAuthConfig struct {
	Enabled bool
	UserID  string
}

func NewAuthenticator(logger *slog.Logger, jwkCache JWKSProvider, userService UserServiceProvider) *Authenticator {
	return &Authenticator{
		logger:      logger,
		jwkCache:    jwkCache,
		userService: userService,
	}
}

func (a *Authenticator) WithLocalE2EAuth(config LocalE2EAuthConfig) *Authenticator {
	a.localE2E = &LocalE2EAuthConfig{
		Enabled: config.Enabled,
		UserID:  strings.TrimSpace(config.UserID),
	}
	return a
}

func (a *Authenticator) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}

		if userID, ok, err := a.resolveLocalE2EUserID(r); err != nil {
			a.logger.Warn("invalid local e2e auth header", "route", r.Pattern, "request_id", request.GetRequestID(r.Context()))
			response.ErrorJSON(w, r, a.logger, http.StatusUnauthorized, "invalid local e2e auth header", err)
			return
		} else if ok {
			if !a.authenticateUser(w, r, next, userID) {
				return
			}
			return
		}

		accessToken := r.Header.Get("x-stack-access-token")
		if accessToken == "" {
			a.logger.Warn("missing access token", "route", r.Pattern, "method", r.Method, "request_id", request.GetRequestID(r.Context()))
			response.ErrorJSON(w, r, a.logger, http.StatusUnauthorized, "missing access token", nil)
			return
		}

		userID, err := a.jwkCache.GetUserIDFromToken(accessToken)
		if err != nil {
			a.logger.Error("invalid access token",
				"route", r.Pattern,
				"method", r.Method,
				"status", http.StatusUnauthorized,
				"request_id", request.GetRequestID(r.Context()),
				"error_category", "jwt",
				"error_present", true,
				"error_type", fmt.Sprintf("%T", err))
			response.InvalidAccessTokenJSON(w, r, a.logger, err)
			return
		}

		a.authenticateUser(w, r, next, userID)
	})
}

func (a *Authenticator) authenticateUser(w http.ResponseWriter, r *http.Request, next http.Handler, userID string) bool {
	// Put the authenticated identity on the context before the first database call.
	// The connection pool uses it to establish the RLS session for every acquired
	// connection, including the EnsureUser query below.
	authCtx := user.WithContext(r.Context(), userID)
	// Keep the verified identity visible to request-local completion observers,
	// including when provisioning fails. WithContext alone would leave observers
	// holding an unauthenticated request copy. No downstream handler runs yet.
	*r = *r.WithContext(authCtx)
	dbUser, err := a.userService.EnsureUser(authCtx, userID)
	if err != nil {
		a.logger.Error("failed to ensure user",
			"method", r.Method,
			"route", r.Pattern,
			"status", http.StatusInternalServerError,
			"request_id", request.GetRequestID(r.Context()),
			"error_category", "database",
			"error_present", true,
			"error_type", fmt.Sprintf("%T", err))
		response.ErrorJSON(w, r, a.logger, http.StatusInternalServerError, "failed to ensure user", err)
		return false
	}

	ctx := user.WithContext(authCtx, dbUser.UserID)
	*r = *r.WithContext(ctx)
	next.ServeHTTP(w, r)
	return true
}

func (a *Authenticator) resolveLocalE2EUserID(r *http.Request) (string, bool, error) {
	headerValue := strings.TrimSpace(r.Header.Get(e2eauth.DevAuthHeaderName))
	if headerValue == "" {
		return "", false, nil
	}
	if a.localE2E == nil || !a.localE2E.Enabled || a.localE2E.UserID == "" {
		return "", false, fmt.Errorf("local e2e auth is disabled")
	}
	if headerValue != a.localE2E.UserID {
		return "", false, fmt.Errorf("unexpected local e2e user")
	}
	return a.localE2E.UserID, true, nil
}

type JWKSCache struct {
	keySet    jwk.Set
	cache     *jwk.Cache
	jwksURL   string
	projectID string
}

func NewJWKSCache(ctx context.Context, projectID, localE2EJWKSURL string) (*JWKSCache, error) {
	jwksURL := fmt.Sprintf(stackIssuerTemplate, projectID) + "/.well-known/jwks.json"
	options := []jwk.RegisterOption{jwk.WithMinInterval(15 * time.Minute), jwk.WithMaxInterval(24 * time.Hour)}
	if localE2EJWKSURL != "" {
		// Config restricts this endpoint to loopback. A redirect must not escape it,
		// either at registration or during a later refresh.
		jwksURL = localE2EJWKSURL
		options = append(options, jwk.WithHTTPClient(&http.Client{
			Timeout:       5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}))
	}
	cache, err := jwk.NewCache(ctx, httprc.NewClient())
	if err != nil {
		return nil, fmt.Errorf("failed to create JWKS cache: %w", err)
	}

	if err := cache.Register(ctx, jwksURL, options...); err != nil {
		return nil, fmt.Errorf("failed to register JWKS URL: %w", err)
	}

	cachedSet, err := cache.CachedSet(jwksURL)
	if err != nil {
		return nil, fmt.Errorf("failed to get cached key set: %w", err)
	}

	return &JWKSCache{keySet: cachedSet, cache: cache, jwksURL: jwksURL, projectID: projectID}, nil
}

func (j *JWKSCache) GetUserIDFromToken(tokenString string) (string, error) {
	token, err := jwt.ParseString(
		tokenString,
		jwt.WithKeySet(j.keySet),
		jwt.WithValidate(true),
		jwt.WithAcceptableSkew(stackAccessTokenClockSkew),
		jwt.WithAudience(j.projectID),
	)
	if err != nil {
		return "", fmt.Errorf("failed to parse/validate token: %w", err)
	}

	// The provider uses the canonical issuer for whichever brand the SDK targets.
	issuer, _ := token.Issuer()
	switch issuer {
	case fmt.Sprintf(stackIssuerTemplate, j.projectID), fmt.Sprintf(hexclaveIssuerTemplate, j.projectID):
	default:
		return "", fmt.Errorf("token has missing or invalid 'iss' claim")
	}

	userID, ok := token.Subject()
	if !ok || userID == "" {
		return "", fmt.Errorf("token missing required 'sub' claim")
	}

	return userID, nil
}

var (
	_ JWKSProvider        = (*JWKSCache)(nil)
	_ UserServiceProvider = (*user.Service)(nil)
)
