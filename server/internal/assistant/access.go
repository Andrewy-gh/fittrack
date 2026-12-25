// Package assistant exposes a small, explicitly authorized view of a FitTrack account.
package assistant

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/middleware"
	"github.com/Andrewy-gh/fittrack/server/internal/trainingprofile"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const historyScope = "workouts:read"
const profileScope = "profile:read"
const draftScope = "drafts:create"

type server struct {
	pool    *pgxpool.Pool
	profile *trainingprofile.Service
	origin  string
	clients map[string]string
	now     func() time.Time
}

func secureURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Hostname() != "" && u.User == nil && u.Fragment == "" && u.RawQuery == "" && !u.ForceQuery &&
		(u.Scheme == "https" || u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))
}

// Register binds account operations behind the normal Stack middleware and separately
// authenticates the remote MCP resource. Client IDs are trusted operator labels.
func Register(mux *http.ServeMux, pool *pgxpool.Pool, profile *trainingprofile.Service, origin, rawClients string, logger *slog.Logger, rpm int, trustFlyProxy bool) error {
	s := &server{pool: pool, profile: profile, origin: strings.TrimRight(origin, "/"), now: time.Now, clients: map[string]string{}}
	mux.HandleFunc("GET /api/exercise-targets", s.listTargets)
	mux.HandleFunc("PUT /api/exercise-targets/{id}", s.saveTarget)
	if rawClients != "" {
		if err := json.Unmarshal([]byte(rawClients), &s.clients); err != nil || len(s.clients) == 0 {
			return errors.New("invalid MCP_CLIENTS")
		}
		u, err := url.Parse(s.origin)
		if err != nil || !secureURL(s.origin) || u.Path != "" {
			return errors.New("MCP requires an HTTPS APP_BASE_URL origin or loopback")
		}
		seen := map[string]bool{}
		for id, uri := range s.clients {
			if !clientPattern.MatchString(id) || !secureURL(uri) || seen[uri] {
				return errors.New("invalid MCP client ID or duplicate/unsafe redirect URI")
			}
			seen[uri] = true
		}
	}
	mux.HandleFunc("GET /api/assistant-drafts", s.drafts)
	mux.HandleFunc("DELETE /api/assistant-drafts/{id}", s.removeDraft)
	mux.HandleFunc("GET /api/assistants", s.connections)
	mux.HandleFunc("PUT /api/assistants/{id}/permissions", s.updatePermissions)
	mux.HandleFunc("DELETE /api/assistants/{id}", s.disconnect)
	if len(s.clients) == 0 {
		return nil
	}
	mux.HandleFunc("POST /api/assistants/approve", s.approve)
	mux.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", s.resource)
	mux.HandleFunc("GET /.well-known/oauth-protected-resource", s.resource)
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", s.metadata)
	mux.HandleFunc("POST /oauth/register", s.register)
	// Installed workers already send /handler/ navigations to the network.
	// Both the OAuth request and the consent shell must bypass an old app shell.
	mux.HandleFunc("GET /handler/fittrack/authorize", s.authorize)
	mux.Handle("POST /oauth/token", middleware.RateLimitByPeer(logger, int64(rpm), trustFlyProxy)(http.HandlerFunc(s.token)))
	handler := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		g := r.Context().Value(grantKey{}).(grant)
		return s.tools(g, db.New(pool))
	}, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	// Method-qualified patterns coexist with the application's GET / SPA fallback.
	// Bound credential lookups per source before authentication, including shared
	// provider egress. After authentication, also apply the owner’s budget.
	byOwner := middleware.RateLimit(logger, int64(rpm))(handler)
	remote := middleware.RateLimitByPeer(logger, int64(rpm), trustFlyProxy)(s.bearer(byOwner))
	for _, method := range []string{"GET", "POST", "DELETE"} {
		mux.Handle(method+" /mcp", remote)
	}
	return nil
}

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) {
	send(w, status, map[string]string{"error": msg})
}
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "invalid_request")
		return false
	}
	return true
}
func (s *server) resource(w http.ResponseWriter, _ *http.Request) {
	send(w, 200, map[string]any{"resource": s.origin + "/mcp", "authorization_servers": []string{s.origin}, "scopes_supported": []string{historyScope, profileScope, draftScope}})
}
func (s *server) metadata(w http.ResponseWriter, _ *http.Request) {
	send(w, 200, map[string]any{"authorization_response_iss_parameter_supported": true, "issuer": s.origin, "authorization_endpoint": s.origin + "/handler/fittrack/authorize", "token_endpoint": s.origin + "/oauth/token", "registration_endpoint": s.origin + "/oauth/register", "response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code", "refresh_token"}, "code_challenge_methods_supported": []string{"S256"}, "token_endpoint_auth_methods_supported": []string{"none"}, "scopes_supported": []string{historyScope, profileScope, draftScope}})
}

// Dynamic discovery only returns a pre-approved public client for its exact callback.
// Never trust a name, URL or logo supplied in registration metadata.
func (s *server) register(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Redirects []string `json:"redirect_uris"`
	}
	if !decode(w, r, &req) {
		return
	}
	for id, uri := range s.clients {
		if len(req.Redirects) == 1 && req.Redirects[0] == uri {
			send(w, 201, map[string]any{"client_id": id, "redirect_uris": req.Redirects, "token_endpoint_auth_method": "none", "grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"}})
			return
		}
	}
	fail(w, 400, "invalid_redirect_uri")
}

var clientPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
var verifierPattern = regexp.MustCompile(`^[a-zA-Z0-9._~-]{43,128}$`)
var challengePattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{43}$`)

func secret() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
func digest(v string) string {
	h := sha256.Sum256([]byte(v))
	return base64.RawURLEncoding.EncodeToString(h[:])
}

// Bind each opaque credential to this resource even if a database is restored
// to a different deployment. PKCE hashes only the verifier.
func (s *server) credentialHash(token string) string { return digest(s.origin + "/mcp\x00" + token) }
func has(scope, permission string) bool              { return strings.Contains(" "+scope+" ", " "+permission+" ") }
func (s *server) validate(q url.Values) bool {
	for _, values := range q {
		if len(values) != 1 {
			return false
		}
	}
	uri, ok := s.clients[q.Get("client_id")]
	if !ok || q.Get("redirect_uri") != uri || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" || !challengePattern.MatchString(q.Get("code_challenge")) || len(q.Get("state")) > 1024 || q.Get("resource") != s.origin+"/mcp" {
		return false
	}
	if q.Get("scope") == "" {
		q.Set("scope", historyScope+" "+profileScope+" "+draftScope)
	}
	return validScope(q.Get("scope"), false)
}

func validScope(scope string, rejectDuplicates bool) bool {
	seen := make(map[string]bool)
	for _, v := range strings.Split(scope, " ") {
		if (rejectDuplicates && seen[v]) || (v != historyScope && v != profileScope && v != draftScope) {
			return false
		}
		seen[v] = true
	}
	return true
}
func (s *server) authorize(w http.ResponseWriter, r *http.Request) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(r.URL.RawQuery) > 4096 || !s.validate(q) {
		fail(w, 400, "invalid_request")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	// Only carry fields used by the approval flow into browser history.
	consent := url.Values{}
	for _, key := range []string{"response_type", "client_id", "redirect_uri", "code_challenge_method", "code_challenge", "resource", "state", "scope"} {
		if q.Has(key) {
			consent.Set(key, q.Get(key))
		}
	}
	http.Redirect(w, r, s.origin+"/handler/fittrack/consent?mcp="+url.QueryEscape(consent.Encode()), http.StatusFound)
}

type Approval struct {
	Request  string `json:"request"`
	History  bool   `json:"history"`
	Profile  bool   `json:"profile"`
	Drafts   bool   `json:"drafts"`
	Timezone string `json:"timezone"`
	Deny     bool   `json:"deny"`
}
type Redirect struct {
	URL string `json:"url"`
}

// @Summary Confirm or deny assistant permissions
// @Tags assistants
// @Security StackAuth
// @Accept json
// @Produce json
// @Param request body Approval true "Reviewed authorization request"
// @Success 200 {object} Redirect
// @Failure 400,401,500 {object} map[string]string
// @Router /assistants/approve [post]
func (s *server) approve(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	var a Approval
	if !decode(w, r, &a) {
		return
	}
	q, err := url.ParseQuery(a.Request)
	if err != nil || !s.validate(q) {
		fail(w, 400, "invalid_request")
		return
	}
	result := url.Values{"state": {q.Get("state")}, "iss": {s.origin}}
	if a.Deny {
		result.Set("error", "access_denied")
	} else {
		var scopes []string
		if a.History && has(q.Get("scope"), historyScope) {
			scopes = append(scopes, historyScope)
		}
		if a.Profile && has(q.Get("scope"), profileScope) {
			scopes = append(scopes, profileScope)
		}
		if a.Drafts && has(q.Get("scope"), draftScope) {
			scopes = append(scopes, draftScope)
		}
		if _, err = time.LoadLocation(a.Timezone); err != nil || a.Timezone == "" || a.Timezone == "Local" || len(scopes) == 0 {
			fail(w, 400, "invalid_request")
			return
		}
		code := secret()
		_, err = s.pool.Exec(r.Context(), `WITH expired AS (
      DELETE FROM assistant_grant WHERE user_id=$1 AND expires_at<=now()
    )
    INSERT INTO assistant_grant(user_id,client_id,redirect_uri,scope,timezone,challenge,code_hash,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '3 minutes')`, owner, q.Get("client_id"), q.Get("redirect_uri"), strings.Join(scopes, " "), a.Timezone, q.Get("code_challenge"), s.credentialHash(code))
		if err != nil {
			fail(w, 500, "server_error")
			return
		}
		result.Set("code", code)
	}
	send(w, 200, Redirect{q.Get("redirect_uri") + "?" + result.Encode()})
}

type grantKey struct{}
type grant struct {
	owner, id, client, scope, timezone string
	expiresIn                          int
}

// Pin the lookup to a single transaction. RLS initially permits only the
// credential match. Never use a caller-supplied user ID to set the owner.
func (s *server) credential(ctx context.Context, token string, exchange url.Values, access, refresh string) (grant, error) {
	var g grant
	if !challengePattern.MatchString(token) {
		return g, pgx.ErrNoRows
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return g, err
	}
	defer tx.Rollback(ctx)
	hash := s.credentialHash(token)
	if _, err = tx.Exec(ctx, "SELECT set_config('app.assistant_digest',$1,true)", hash); err != nil {
		return g, err
	}
	var callback string
	err = tx.QueryRow(ctx, `SELECT user_id,id::text,client_id,timezone,redirect_uri FROM assistant_grant
 WHERE (access_hash=$1 OR code_hash=$1 OR refresh_hash=$1 OR ($2 AND $1=ANY(spent_refresh))) AND expires_at>now()`, hash, exchange.Get("grant_type") == "refresh_token").Scan(&g.owner, &g.id, &g.client, &g.timezone, &callback)
	if err != nil {
		return g, err
	}
	if s.clients[g.client] != callback {
		return g, pgx.ErrNoRows
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('app.current_user_id',$1,true)", g.owner); err != nil {
		return g, err
	}
	if exchange == nil {
		// Read consent at the row update, including edits committed during lookup.
		err = tx.QueryRow(ctx, `UPDATE assistant_grant SET last_used=now() WHERE id=$1 AND access_hash=$2 AND access_until>now() RETURNING scope`, g.id, hash).Scan(&g.scope)
	} else {
		if g.client != exchange.Get("client_id") {
			return g, pgx.ErrNoRows
		}
		code := exchange.Get("grant_type") == "authorization_code"
		if code && (exchange.Get("redirect_uri") != callback || !verifierPattern.MatchString(exchange.Get("code_verifier"))) {
			return g, pgx.ErrNoRows
		}
		err = tx.QueryRow(ctx, `UPDATE assistant_grant SET code_hash=NULL,challenge=NULL,access_hash=$3,refresh_hash=$4,
     spent_refresh=CASE WHEN $5 THEN spent_refresh ELSE array_append(spent_refresh,$2) END,
     access_until=CASE WHEN $5 THEN now()+interval '1 hour' ELSE least(expires_at,now()+interval '1 hour') END,
     expires_at=CASE WHEN $5 THEN now()+interval '30 days' ELSE expires_at END
     WHERE id=$1 AND (($5 AND code_hash=$2 AND challenge=$6) OR (NOT $5 AND refresh_hash=$2 AND expires_at>=now()+interval '1 second'))
     RETURNING floor(extract(epoch FROM access_until-now()))::int,scope`,
			g.id, hash, s.credentialHash(access), s.credentialHash(refresh), code, digest(exchange.Get("code_verifier"))).Scan(&g.expiresIn, &g.scope)
		// A second presentation of a rotated refresh token revokes that grant.
		// The conditional DELETE also catches concurrent exchanges after row locking.
		if !code && errors.Is(err, pgx.ErrNoRows) {
			if _, e := tx.Exec(ctx, `DELETE FROM assistant_grant WHERE id=$1 AND $2=ANY(spent_refresh)`, g.id, hash); e != nil {
				return g, e
			}
			if e := tx.Commit(ctx); e != nil {
				return g, e
			}
		}
	}
	if err != nil {
		return g, err
	}
	return g, tx.Commit(ctx)
}
func (s *server) token(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16384)
	if r.ParseForm() != nil || r.PostForm.Get("resource") != s.origin+"/mcp" {
		fail(w, 400, "invalid_target")
		return
	}
	q := r.PostForm
	for _, values := range q {
		if len(values) != 1 {
			fail(w, 400, "invalid_request")
			return
		}
	}
	var token string
	switch q.Get("grant_type") {
	case "authorization_code":
		token = q.Get("code")
	case "refresh_token":
		token = q.Get("refresh_token")
	default:
		fail(w, 400, "unsupported_grant_type")
		return
	}
	access, refresh := secret(), secret()
	g, err := s.credential(r.Context(), token, q, access, refresh)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 400, "invalid_grant")
		return
	}
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	send(w, 200, map[string]any{"access_token": access, "refresh_token": refresh, "token_type": "Bearer", "scope": g.scope, "expires_in": g.expiresIn})
}
func (s *server) bearer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" && origin != s.origin {
			fail(w, 403, "invalid_origin")
			return
		}
		tok, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			tok = ""
		}
		g, err := s.credential(r.Context(), tok, nil, "", "")
		if errors.Is(err, pgx.ErrNoRows) {
			w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer resource_metadata="%s/.well-known/oauth-protected-resource/mcp"`, s.origin))
			fail(w, 401, "invalid_token")
			return
		}
		if err != nil {
			fail(w, 503, "temporarily_unavailable")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 65536)
		ctx := context.WithValue(user.WithContext(r.Context(), g.owner), grantKey{}, g)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
