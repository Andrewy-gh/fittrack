package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/trainingprofile"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestSameSet(t *testing.T) {
	a, b, c := 185., 180., 220.
	n := int32(5)
	out := data{}
	describeProgress(out, []session{{Sets: []loggedSet{{Weight: &a, Reps: 3, Type: "working"}, {Weight: &b, Reps: 5, Type: "working"}, {Weight: &c, Reps: 6, Type: "warmup"}}}}, Target{Weight: &a, Unit: "lb", Reps: &n})
	require.Equal(t, 5., out["weightGap"].(data)["remaining"])
}
func TestAccessBoundary(t *testing.T) {
	for _, bad := range []string{`{"app":"http://outside.invalid"}`, `{"app":"https://example.org/#fragment"}`, `{"app":"https://example.org/?redirect="}`} {
		require.Error(t, Register(http.NewServeMux(), nil, nil, "https://fit.test", bad, slog.Default(), 100))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	require.NoError(t, Register(mux, nil, nil, "https://fit.test", `{"app":"https://trusted.test/callback"}`, slog.Default(), 100))
	for _, test := range []struct {
		method, path, body string
		want               int
	}{
		{"GET", "/mcp", "", 401}, {"POST", "/mcp", "{}", 401}, {"GET", "/.well-known/oauth-protected-resource/mcp", "", 200}, {"GET", "/.well-known/oauth-authorization-server", "", 200},
		{"POST", "/oauth/register", `{"redirect_uris":["https://other.test/"]}`, 400},
		{"POST", "/oauth/register", `{"redirect_uris":["https://trusted.test/callback"]}`, 201},
		{"GET", "/oauth/authorize?client_id=app", "", 400},
		{"POST", "/api/assistants/approve", "{}", 401},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(test.method, test.path, strings.NewReader(test.body)))
		require.Equal(t, test.want, w.Code, test.path)
	}
}
func TestRemoteAssistant(t *testing.T) {
	dsn := os.Getenv("FITTRACK_MCP_TEST_URL")
	if testing.Short() || dsn == "" {
		t.Skip("requires a dedicated, migrated loopback database")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	require.NoError(t, err)
	require.Equal(t, "127.0.0.1", cfg.ConnConfig.Host)
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	cfg.PrepareConn = func(ctx context.Context, c *pgx.Conn) (bool, error) {
		owner, _ := user.Current(ctx)
		_, err := c.Exec(ctx, "SELECT set_config('app.current_user_id',$1,false)", owner)
		return true, err
	}
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	defer pool.Close()
	owner := "mcp-" + secret()
	other := "mcp-" + secret()
	ctx := user.WithContext(t.Context(), owner)
	var exercise int
	for _, id := range []string{owner, other} {
		c := user.WithContext(t.Context(), id)
		_, err = pool.Exec(c, `INSERT INTO users(user_id) VALUES($1)`, id)
		require.NoError(t, err)
		defer func() { _, err := pool.Exec(c, "DELETE FROM users WHERE user_id=$1", id); require.NoError(t, err) }()
		var eid int
		err = pool.QueryRow(c, `INSERT INTO exercise(name,user_id) VALUES('Barbell Bench',$1) RETURNING id`, id).Scan(&eid)
		require.NoError(t, err)
		if id == owner {
			exercise = eid
		}
		_, err = pool.Exec(c, `INSERT INTO exercise(name,user_id) VALUES('Dumbbell Bench',$1);
    INSERT INTO user_training_profile(user_id,goals,movement_limitations) VALUES($1,ARRAY['strength'],'["private limitation"]');
    WITH logs AS (INSERT INTO workout(user_id,date,notes) SELECT $1,now()-interval '1 day','private note' FROM generate_series(1,24) RETURNING id)
    INSERT INTO "set"(user_id,workout_id,exercise_id,weight,reps,set_type,exercise_order,set_order)
    SELECT $1,id,$2,180,5,'working',1,1 FROM logs`, id, eid)
		require.NoError(t, err)
	}
	mux := http.NewServeMux()
	profile := trainingprofile.NewService(slog.Default(), trainingprofile.NewRepository(slog.Default(), db.New(pool), pool))
	require.NoError(t, Register(mux, pool, profile, "https://fit.test", `{"alpha":"https://alpha.test/cb","beta":"https://beta.test/cb"}`, slog.Default(), 100))
	call := func(method, path, body, token string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		if path == "/oauth/token" {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		if strings.HasPrefix(path, "/api/") {
			req = req.WithContext(ctx)
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		require.Equal(t, status, w.Code, w.Body.String())
		return w
	}
	targetPath := fmt.Sprintf("/api/exercise-targets/%d", exercise)
	target := `{"unit":"lb","weight":185,"reps":5}`
	call("PUT", targetPath, target, "", 200)
	call("PUT", targetPath, target, "", 409)
	ctx = user.WithContext(t.Context(), other)
	call("PUT", targetPath, target, "", 409)
	require.JSONEq(t, "[]", call("GET", "/api/exercise-targets", "", "", 200).Body.String())
	ctx = user.WithContext(t.Context(), owner)
	connect := func(client string, history, shared bool) map[string]string {
		verifier := secret()
		callback := "https://" + client + ".test/cb"
		q := url.Values{"response_type": {"code"}, "client_id": {client}, "redirect_uri": {callback}, "code_challenge_method": {"S256"}, "code_challenge": {digest(verifier)}, "resource": {"https://fit.test/mcp"}, "state": {"state"}}
		redirect := call("GET", "/oauth/authorize?"+q.Encode(), "", "", 302).Header().Get("Location")
		u, err := url.Parse(redirect)
		require.NoError(t, err)
		a, _ := json.Marshal(Approval{Request: u.Query().Get("mcp"), Timezone: "America/New_York", Profile: shared, History: history})
		var reply Redirect
		require.NoError(t, json.Unmarshal(call("POST", "/api/assistants/approve", string(a), "", 200).Body.Bytes(), &reply))
		u, err = url.Parse(reply.URL)
		require.NoError(t, err)
		require.Equal(t, "state", u.Query().Get("state"))
		form := url.Values{"grant_type": {"authorization_code"}, "client_id": {client}, "redirect_uri": {callback}, "code_verifier": {secret()}, "code": {u.Query().Get("code")}, "resource": {"https://fit.test/mcp"}}
		call("POST", "/oauth/token", form.Encode(), "", 400)
		form.Set("code_verifier", verifier)
		var tok struct {
			Access  string `json:"access_token"`
			Refresh string `json:"refresh_token"`
		}
		require.NoError(t, json.Unmarshal(call("POST", "/oauth/token", form.Encode(), "", 200).Body.Bytes(), &tok))
		call("POST", "/oauth/token", form.Encode(), "", 400)
		return map[string]string{"access": tok.Access, "refresh": tok.Refresh}
	}
	alpha := connect("alpha", true, true)
	beta := connect("beta", false, true)
	// Exercise initialization, discovery and calls over real HTTP, independently
	// from the raw JSON-RPC fixtures below.
	host := httptest.NewServer(mux)
	defer host.Close()
	for _, scenario := range []struct {
		token string
		tools int
	}{{alpha["access"], 4}, {beta["access"], 1}} {
		client := mcp.NewClient(&mcp.Implementation{Name: "fittrack-smoke", Version: "1"}, nil)
		transport := &mcp.StreamableClientTransport{Endpoint: host.URL + "/mcp", MaxRetries: -1, HTTPClient: oauth2.NewClient(t.Context(), oauth2.StaticTokenSource(&oauth2.Token{AccessToken: scenario.token}))}
		session, err := client.Connect(t.Context(), transport, nil)
		require.NoError(t, err)
		list, err := session.ListTools(t.Context(), nil)
		require.NoError(t, err)
		require.Len(t, list.Tools, scenario.tools)
		for _, tool := range list.Tools {
			require.True(t, tool.Annotations.ReadOnlyHint)
		}
		res, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_training_context", Arguments: data{}})
		require.NoError(t, err)
		require.False(t, res.IsError)
		require.NotNil(t, res.StructuredContent)
		require.NoError(t, session.Close())
	}
	rpc := func(token, name, args string) string {
		t.Helper()
		body := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`
		if name != "" {
			body = fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, name, args)
		}
		result := call("POST", "/mcp", body, token, 200).Body.String()
		require.NotContains(t, result, "private")
		require.NotContains(t, result, owner)
		require.NotContains(t, result, `"isError":true`)
		return result
	}
	require.Contains(t, rpc(alpha["access"], "", ""), "get_workouts")
	require.NotContains(t, rpc(beta["access"], "", ""), "get_workouts")
	require.Contains(t, rpc(alpha["access"], "get_training_context", "{}"), "strength")
	require.NotContains(t, rpc(beta["access"], "get_training_context", "{}"), "lastWorkoutDate")
	require.Contains(t, rpc(alpha["access"], "get_workouts", `{"limit":20}`), `"nextOffset":20`)
	require.Contains(t, rpc(alpha["access"], "get_workouts", `{"offset":20}`), `"complete":true`)
	require.Contains(t, rpc(alpha["access"], "get_exercise_progress", `{"name":"Bench"}`), "choices")
	require.Contains(t, rpc(alpha["access"], "get_exercise_progress", `{"name":"Barbell Bench"}`), `"remaining":5`)
	start := time.Now().UTC().AddDate(0, 0, -4).Format(time.DateOnly)
	summary := rpc(alpha["access"], "get_training_summary", fmt.Sprintf(`{"weeks":1,"startDate":%q}`, start))
	require.Contains(t, summary, `"workouts":24`)
	require.Contains(t, summary, `"loadedVolumeLbReps":21600`)
	month := rpc(alpha["access"], "get_training_summary", `{"month":"2024-02"}`)
	require.Contains(t, month, `"endExclusive":"2024-03-01"`)
	require.Contains(t, month, `"start":"2024-01-01"`)
	call("PUT", targetPath, `{"version":1,"weight":190,"reps":5,"unit":"lb"}`, "", 200)
	require.Contains(t, rpc(beta["access"], "get_training_context", "{}"), `"weight":190`)
	require.Contains(t, rpc(alpha["access"], "get_exercise_progress", `{"name":"Barbell Bench"}`), `"remaining":10`)
	call("PUT", targetPath, `{"version":2,"unit":"lb"}`, "", 200)
	require.Contains(t, rpc(beta["access"], "get_training_context", "{}"), `"targets":[]`)
	call("PUT", targetPath, target, "", 409)
	form := url.Values{"grant_type": {"refresh_token"}, "client_id": {"alpha"}, "resource": {"https://fit.test/mcp"}, "refresh_token": {alpha["refresh"]}}
	var fresh data
	require.NoError(t, json.Unmarshal(call("POST", "/oauth/token", form.Encode(), "", 200).Body.Bytes(), &fresh))
	call("POST", "/mcp", "{}", alpha["access"], 401)
	require.Contains(t, rpc(fresh["access_token"].(string), "get_training_context", "{}"), "strength")
	call("POST", "/oauth/token", form.Encode(), "", 400)
	call("POST", "/mcp", "{}", fresh["access_token"].(string), 401)
	historyOnly := connect("alpha", true, false)
	require.NotContains(t, rpc(historyOnly["access"], "get_training_context", "{}"), "strength")
	var list Connections
	require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &list))
	require.Len(t, list.Connections, 2)
	for _, c := range list.Connections {
		if c.Client == "alpha" {
			call("DELETE", "/api/assistants/"+c.ID, "", "", 204)
		}
	}
	call("POST", "/mcp", "{}", historyOnly["access"], 401)
	require.Contains(t, rpc(beta["access"], "get_training_context", "{}"), "strength")
}
