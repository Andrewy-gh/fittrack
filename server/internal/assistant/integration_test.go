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
	"slices"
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
		require.Error(t, Register(http.NewServeMux(), nil, nil, "https://fit.test", bad, slog.Default(), 100, false))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	require.NoError(t, Register(mux, nil, nil, "https://fit.test", `{"app":"https://trusted.test/callback"}`, slog.Default(), 100, false))
	for _, test := range []struct {
		method, path, body string
		want               int
	}{
		{"GET", "/mcp", "", 401}, {"POST", "/mcp", "{}", 401}, {"GET", "/.well-known/oauth-protected-resource/mcp", "", 200}, {"GET", "/.well-known/oauth-authorization-server", "", 200},
		{"POST", "/oauth/register", `{"redirect_uris":["https://other.test/"]}`, 400},
		{"POST", "/oauth/register", `{"redirect_uris":["https://trusted.test/callback"]}`, 201},
		{"GET", "/handler/fittrack/authorize?client_id=app", "", 400},
		{"GET", "/handler/fittrack/authorize?client_id=app&redirect_uri=https://trusted.test/callback&response_type=code&code_challenge_method=S256&code_challenge=" + digest("test") + "&resource=https://fit.test/mcp&scope=workouts:read+workouts:read", "", 302},
		{"POST", "/api/assistants/approve", "{}", 401},
		{"PUT", "/api/assistants/not-a-grant/permissions", "{}", 401},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(test.method, test.path, strings.NewReader(test.body)))
		require.Equal(t, test.want, w.Code, test.path)
		if test.path == "/.well-known/oauth-authorization-server" {
			require.Contains(t, w.Body.String(), `"authorization_endpoint":"https://fit.test/handler/fittrack/authorize"`)
		}
	}
}
func TestCredentialLookupBudget(t *testing.T) {
	mux := http.NewServeMux()
	require.NoError(t, Register(mux, nil, nil, "https://fit.test", `{"app":"https://trusted.test/callback"}`, slog.Default(), 1, false))
	check := func(address string, status int) {
		t.Helper()
		req := httptest.NewRequest("POST", "/mcp", nil)
		req.RemoteAddr = address
		req.Header.Set("Authorization", "Bearer malformed")
		req.Header.Set("X-Forwarded-For", address)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		require.Equal(t, status, w.Code)
		if status == 429 {
			require.NotEmpty(t, w.Header().Get("Retry-After"))
		}
	}
	check("192.0.2.1:1001", 401)
	check("192.0.2.1:1002", 429)
	check("192.0.2.2:1001", 401)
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
    INSERT INTO user_training_profile(user_id,primary_goal,goals,movement_limitations) VALUES($1,'strength',ARRAY['strength','mobility'],'["private limitation"]');
    WITH logs AS (INSERT INTO workout(user_id,date,notes) SELECT $1,now()-interval '1 day','private note' FROM generate_series(1,24) RETURNING id)
    INSERT INTO "set"(user_id,workout_id,exercise_id,weight,reps,set_type,exercise_order,set_order)
    SELECT $1,id,$2,180,5,'working',1,1 FROM logs`, id, eid)
		require.NoError(t, err)
	}
	mux := http.NewServeMux()
	profile := trainingprofile.NewService(trainingprofile.NewRepository(db.New(pool)))
	require.NoError(t, Register(mux, pool, profile, "https://fit.test", `{"alpha":"https://alpha.test/cb","beta":"https://beta.test/cb"}`, slog.Default(), 100, false))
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
	approve := func(client string, scopes ...string) url.Values {
		verifier := secret()
		callback := "https://" + client + ".test/cb"
		q := url.Values{"response_type": {"code"}, "client_id": {client}, "redirect_uri": {callback}, "code_challenge_method": {"S256"}, "code_challenge": {digest(verifier)}, "resource": {"https://fit.test/mcp"}, "state": {"state"}}
		q.Set("provider_extension", "do-not-forward")
		redirect := call("GET", "/handler/fittrack/authorize?"+q.Encode(), "", "", 302).Header().Get("Location")
		if strings.Contains(redirect, "do-not-forward") {
			t.Error("unexpected OAuth parameter forwarded to consent")
		}
		u, err := url.Parse(redirect)
		require.NoError(t, err)
		require.Equal(t, "/handler/fittrack/consent", u.Path)
		a, _ := json.Marshal(Approval{Request: u.Query().Get("mcp"), Timezone: "America/New_York", Profile: slices.Contains(scopes, profileScope), History: slices.Contains(scopes, historyScope), Drafts: slices.Contains(scopes, draftScope)})
		var reply Redirect
		require.NoError(t, json.Unmarshal(call("POST", "/api/assistants/approve", string(a), "", 200).Body.Bytes(), &reply))
		u, err = url.Parse(reply.URL)
		require.NoError(t, err)
		require.Equal(t, "state", u.Query().Get("state"))
		form := url.Values{"grant_type": {"authorization_code"}, "client_id": {client}, "redirect_uri": {callback}, "code_verifier": {secret()}, "code": {u.Query().Get("code")}, "resource": {"https://fit.test/mcp"}}
		call("POST", "/oauth/token", form.Encode(), "", 400)
		form.Set("code_verifier", verifier)
		return form
	}
	t.Run("revoke before token exchange", func(t *testing.T) {
		_, err := pool.Exec(ctx, `INSERT INTO assistant_grant(user_id,client_id,redirect_uri,scope,timezone,expires_at)
            VALUES($1,'alpha','https://alpha.test/cb','profile:read','UTC',now()-interval '1 day')`, owner)
		require.NoError(t, err)
		form := approve("alpha", historyScope, profileScope)
		var expired int
		require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM assistant_grant WHERE user_id=$1 AND expires_at<=now()", owner).Scan(&expired))
		require.Zero(t, expired)
		var list Connections
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &list))
		require.Len(t, list.Connections, 1)
		require.True(t, list.Connections[0].Pending)
		require.False(t, list.Connections[0].CanManage)
		call("PUT", "/api/assistants/"+list.Connections[0].ID+"/permissions", `{"client":"alpha","expectedVersion":1,"scope":"drafts:create"}`, "", 409)
		call("DELETE", "/api/assistants/"+list.Connections[0].ID, "", "", 204)
		call("POST", "/oauth/token", form.Encode(), "", 400)
	})
	connect := func(client string, scopes ...string) map[string]string {
		form := approve(client, scopes...)
		var tok struct {
			Access  string `json:"access_token"`
			Refresh string `json:"refresh_token"`
			Expires int    `json:"expires_in"`
		}
		require.NoError(t, json.Unmarshal(call("POST", "/oauth/token", form.Encode(), "", 200).Body.Bytes(), &tok))
		call("POST", "/oauth/token", form.Encode(), "", 400)
		require.Equal(t, 3600, tok.Expires)
		return map[string]string{"access": tok.Access, "refresh": tok.Refresh}
	}
	for _, tc := range []struct{ zone, instant, day string }{
		{"America/Santiago", "2024-09-08T04:30:00Z", "2024-09-08"},
		{"CET", "2024-06-30T22:30:00Z", "2024-07-01"},
		{"Asia/Amman", "2021-10-28T21:30:00Z", "2021-10-29"},
		{"America/St_Johns", "2009-11-01T03:00:00Z", "2009-10-31"},
	} {
		t.Run(tc.zone, func(t *testing.T) {
			logged, err := time.Parse(time.RFC3339, tc.instant)
			require.NoError(t, err)
			// Use a separate owner so these rows never change the paginated fixture.
			testCtx := user.WithContext(t.Context(), other)
			_, err = pool.Exec(testCtx, `WITH log AS (
              INSERT INTO workout(user_id,date,date_intent) VALUES($1,$2,'instant') RETURNING id)
              INSERT INTO "set"(user_id,workout_id,exercise_id,weight,reps,set_type,exercise_order,set_order)
              SELECT $1,log.id,e.id,100,3,'working',1,1 FROM log,exercise e WHERE e.user_id=$1 AND e.name='Barbell Bench'`, other, logged)
			require.NoError(t, err)
			svc := server{pool: pool, now: func() time.Time { return logged.Add(time.Hour) }}
			m := svc.tools(grant{owner: other, scope: historyScope, timezone: tc.zone}, db.New(pool))
			handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return m }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
			read := func(name, args string) string {
				body := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, name, args)
				req := httptest.NewRequestWithContext(testCtx, "POST", "/mcp", strings.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Accept", "application/json, text/event-stream")
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, req)
				require.Equal(t, 200, w.Code)
				return w.Body.String()
			}
			require.Contains(t, read("get_training_context", "{}"), `"lastWorkoutDate":"`+tc.day+`"`)
			require.Contains(t, read("get_workouts", fmt.Sprintf(`{"startDate":%q,"endDate":%q}`, tc.day, tc.day)), `"date":"`+tc.day+`"`)
			type totals struct {
				Workouts, WorkingDays, WorkingSets int
				LoadedVolumeLbReps                 float64
			}
			check := func(args string, previous, current totals) {
				t.Helper()
				var decoded struct {
					Result struct {
						Structured struct {
							Previous, Current *totals
						} `json:"structuredContent"`
					}
				}
				require.NoError(t, json.Unmarshal([]byte(read("get_training_summary", args)), &decoded))
				require.Equal(t, &previous, decoded.Result.Structured.Previous)
				require.Equal(t, &current, decoded.Result.Structured.Current)
			}
			loggedTotals := totals{Workouts: 1, WorkingDays: 1, WorkingSets: 1, LoadedVolumeLbReps: 300}
			check(fmt.Sprintf(`{"weeks":1,"startDate":%q}`, tc.day), totals{}, loggedTotals)
			if tc.zone == "America/St_Johns" {
				// The clock ticked into November for one minute, then returned to October.
				// The workout must appear only in October in both comparisons.
				check(`{"weeks":1,"startDate":"2009-11-01"}`, loggedTotals, totals{})
				check(`{"month":"2009-11"}`, loggedTotals, totals{})
			}
		})
	}
	alpha := connect("alpha", historyScope, profileScope)
	beta := connect("beta", profileScope)
	// Exercise initialization, discovery and calls over real HTTP, independently
	// from the raw JSON-RPC fixtures below.
	host := httptest.NewServer(mux)
	defer host.Close()
	openSession := func(t *testing.T, token string) *mcp.ClientSession {
		t.Helper()
		client := mcp.NewClient(&mcp.Implementation{Name: "fittrack-smoke", Version: "1"}, nil)
		transport := &mcp.StreamableClientTransport{Endpoint: host.URL + "/mcp", MaxRetries: -1, HTTPClient: oauth2.NewClient(t.Context(), oauth2.StaticTokenSource(&oauth2.Token{AccessToken: token}))}
		session, err := client.Connect(t.Context(), transport, nil)
		require.NoError(t, err)
		return session
	}
	for _, scenario := range []struct {
		token string
		tools int
	}{{alpha["access"], 4}, {beta["access"], 1}} {
		session := openSession(t, scenario.token)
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
	t.Run("owner changes one active connection without reconnecting", func(t *testing.T) {
		token := connect("beta", historyScope)
		lookup := func() Connection {
			var list Connections
			require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &list))
			for _, c := range list.Connections {
				if c.Client == "beta" && c.Scope != profileScope {
					return c
				}
			}
			t.Fatal("missing connection")
			return Connection{}
		}
		before := lookup()
		require.True(t, before.CanManage)
		require.Equal(t, 1, before.PermissionVersion)
		path := "/api/assistants/" + before.ID + "/permissions"
		const add = `{"client":"beta","expectedVersion":1,"scope":"workouts:read drafts:create"}`
		const tool = "create_workout_draft"
		// Keep the same MCP client and access credential through both edits.
		session := openSession(t, token["access"])
		defer session.Close()
		checkTools := func(drafts bool) {
			t.Helper()
			list, err := session.ListTools(t.Context(), nil)
			require.NoError(t, err)
			var names []string
			for _, item := range list.Tools {
				names = append(names, item.Name)
			}
			want := []string{"get_training_context", "get_training_summary", "get_workouts", "get_exercise_progress"}
			if drafts {
				want = append(want, tool)
			}
			require.ElementsMatch(t, want, names)
		}
		checkTools(false)
		original := ctx
		ctx = user.WithContext(t.Context(), other)
		call("PUT", path, add, "", 409)
		ctx = original
		call("PUT", path, strings.Replace(add, "beta", "alpha", 1), "", 409)
		for _, bad := range []string{"", "workouts:write", "drafts:create drafts:create"} {
			call("PUT", path, strings.Replace(add, "workouts:read drafts:create", bad, 1), "", 400)
		}
		call("PUT", path, add, "", 204)
		call("PUT", path, add, "", 409)
		after := lookup()
		require.Equal(t, before.ID, after.ID)
		require.Equal(t, 2, after.PermissionVersion)
		require.Equal(t, before.Expires, after.Expires)
		require.Equal(t, "workouts:read drafts:create", after.Scope)
		checkTools(true)
		require.Contains(t, rpc(token["access"], "get_training_context", "{}"), after.Scope)
		require.NotContains(t, rpc(beta["access"], "", ""), tool)
		require.NotContains(t, rpc(alpha["access"], "", ""), tool)
		call("PUT", path, `{"client":"beta","expectedVersion":2,"scope":"workouts:read"}`, "", 204)
		require.Equal(t, 3, lookup().PermissionVersion)
		// Both edits happened before the original editor refreshed its list.
		// Matching scope text must not allow that editor to restore draft access.
		call("PUT", path, add, "", 409)
		checkTools(false)
		denied := call("POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_workout_draft","arguments":{"focus":"Test","exercises":[{"name":"Press","sets":[{"reps":5}]}]}}}`, token["access"], 200)
		require.Contains(t, denied.Body.String(), `"error"`)
		require.JSONEq(t, "[]", call("GET", "/api/assistant-drafts", "", "", 200).Body.String())
		form := url.Values{"grant_type": {"refresh_token"}, "client_id": {"beta"}, "resource": {"https://fit.test/mcp"}, "refresh_token": {token["refresh"]}, "scope": {draftScope}}
		var fresh data
		require.NoError(t, json.Unmarshal(call("POST", "/oauth/token", form.Encode(), "", 200).Body.Bytes(), &fresh))
		require.Equal(t, historyScope, fresh["scope"])
		require.NotContains(t, rpc(fresh["access_token"].(string), "", ""), tool)
		_, err := pool.Exec(ctx, "UPDATE assistant_grant SET expires_at=now()-interval '1 day' WHERE id::text=$1", before.ID)
		require.NoError(t, err)
		current := strings.Replace(add, `"expectedVersion":1`, `"expectedVersion":3`, 1)
		call("PUT", path, current, "", 409)
		call("DELETE", "/api/assistants/"+before.ID, "", "", 204)
		call("PUT", path, current, "", 409)
	})
	t.Run("private proposals never log a workout", func(t *testing.T) {
		const path = "/api/assistant-drafts"
		const tool = "create_workout_draft"
		const input = `{"focus":"Push","notes":"Pause at the bottom","exercises":[{"name":"Bench","sets":[{"reps":5,"weightLb":135,"setType":"warmup"},{"reps":8}]}]}`
		const submit = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_workout_draft","arguments":` + input + `}}`
		list := func() []Draft {
			var drafts []Draft
			require.NoError(t, json.Unmarshal(call("GET", path, "", "", 200).Body.Bytes(), &drafts))
			return drafts
		}
		require.NotContains(t, rpc(alpha["access"], "", ""), tool)
		call("POST", "/mcp", submit, alpha["access"], 200)
		require.Empty(t, list())
		writer := connect("alpha", draftScope)
		visible := rpc(writer["access"], "", "")
		require.Contains(t, visible, tool)
		require.NotContains(t, visible, "get_workouts")
		require.NotContains(t, rpc(writer["access"], "get_training_context", "{}"), "strength")
		rejected := call("POST", "/mcp", strings.Replace(submit, `"reps":5`, `"reps":0`, 1), writer["access"], 200)
		require.Contains(t, rejected.Body.String(), `"isError":true`)
		require.Empty(t, list())
		result := rpc(writer["access"], tool, input)
		require.Contains(t, result, "awaiting_review")
		rpc(writer["access"], tool, input)
		drafts := list()
		require.Len(t, drafts, 1)
		d := drafts[0]
		require.Contains(t, result, "https://fit.test/workouts?draft="+d.ID)
		require.Equal(t, "alpha", d.Client)
		require.Equal(t, "working", d.Proposal.Exercises[0].Sets[1].SetType)
		require.Nil(t, d.Proposal.Exercises[0].Sets[1].WeightLb)
		require.Equal(t, 135., *d.Proposal.Exercises[0].Sets[0].WeightLb)
		var workouts int
		require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM workout WHERE user_id=$1", owner).Scan(&workouts))
		require.Equal(t, 24, workouts)
		original := ctx
		defer func() { ctx = original }()
		ctx = user.WithContext(t.Context(), other)
		require.Empty(t, list())
		call("DELETE", path+"/"+d.ID, "", "", 204)
		ctx = original
		require.Len(t, list(), 1)
		for i := 1; i < 10; i++ {
			rpc(writer["access"], tool, strings.Replace(input, "Push", fmt.Sprintf("Push %d", i), 1))
		}
		require.Contains(t, call("POST", "/mcp", strings.Replace(submit, "Push", "Full", 1), writer["access"], 200).Body.String(), "already has 10")
		require.Contains(t, rpc(writer["access"], tool, input), d.ID)
		var grants Connections
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &grants))
		for _, g := range grants.Connections {
			if g.Scope == draftScope {
				call("DELETE", "/api/assistants/"+g.ID, "", "", 204)
			}
		}
		call("POST", "/mcp", submit, writer["access"], 401)
		require.Len(t, list(), 10)
		reconnected := connect("alpha", draftScope)
		require.Contains(t, call("POST", "/mcp", submit, reconnected["access"], 200).Body.String(), "already has 10")
		for _, item := range list() {
			if item.ID != d.ID {
				call("DELETE", path+"/"+item.ID, "", "", 204)
				break
			}
		}
		retry := rpc(reconnected["access"], tool, input)
		require.NotContains(t, retry, d.ID)
		require.JSONEq(t, retry, rpc(reconnected["access"], tool, input))
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &grants))
		for _, g := range grants.Connections {
			if g.Scope == draftScope {
				call("DELETE", "/api/assistants/"+g.ID, "", "", 204)
			}
		}
		require.Len(t, list(), 10)
		for _, item := range list() {
			call("DELETE", path+"/"+item.ID, "", "", 204)
		}
		require.Empty(t, list())
	})
	t.Run("connections follow the approving account", func(t *testing.T) {
		var workoutID int
		require.NoError(t, pool.QueryRow(ctx, "SELECT id FROM workout WHERE user_id=$1 LIMIT 1", owner).Scan(&workoutID))
		lookup := fmt.Sprintf(`{"workoutId":%d}`, workoutID)
		second := connect("beta", historyScope, profileScope)
		for _, access := range []string{alpha["access"], second["access"]} {
			require.Contains(t, rpc(access, "get_workouts", lookup), `"workoutId":`)
		}
		var grants Connections
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &grants))
		for _, connection := range grants.Connections {
			if connection.Client == "beta" && has(connection.Scope, historyScope) {
				call("DELETE", "/api/assistants/"+connection.ID, "", "", 204)
			}
		}
		call("POST", "/mcp", "{}", second["access"], 401)

		original := ctx
		ctx = user.WithContext(t.Context(), "mcp-"+secret())
		defer func() { ctx = original }()
		emptyOwner, _ := user.Current(ctx)
		_, err := pool.Exec(ctx, "INSERT INTO users(user_id) VALUES($1)", emptyOwner)
		require.NoError(t, err)
		defer func() {
			_, err := pool.Exec(ctx, "DELETE FROM users WHERE user_id=$1", emptyOwner)
			require.NoError(t, err)
		}()
		empty := connect("alpha", historyScope, profileScope, draftScope)
		var own Connections
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &own))
		require.Len(t, own.Connections, 1)
		contextResult := rpc(empty["access"], "get_training_context", "{}")
		require.Contains(t, contextResult, `"lastWorkoutDate":null`)
		require.Contains(t, contextResult, `"targets":[]`)
		require.NotContains(t, contextResult, "strength")
		require.Contains(t, rpc(empty["access"], "get_workouts", lookup), `"workouts":[]`)
		require.Contains(t, rpc(empty["access"], "get_exercise_progress", fmt.Sprintf(`{"exerciseId":%d}`, exercise)), "No matching exercise")
		for _, connection := range grants.Connections {
			if connection.Client == "alpha" {
				call("DELETE", "/api/assistants/"+connection.ID, "", "", 204)
			}
		}
		require.Contains(t, rpc(empty["access"], "create_workout_draft", `{"focus":"Push","exercises":[{"name":"Press","sets":[{"reps":5}]}]}`), "awaiting_review")
		require.Contains(t, call("GET", "/api/assistant-drafts", "", "", 200).Body.String(), "Push")
		_, err = pool.Exec(ctx, "DELETE FROM users WHERE user_id=$1", emptyOwner)
		require.NoError(t, err)
		call("POST", "/mcp", "{}", empty["access"], 401)
		_, err = pool.Exec(ctx, "INSERT INTO users(user_id) VALUES($1)", emptyOwner)
		require.NoError(t, err)
		require.JSONEq(t, "[]", call("GET", "/api/assistant-drafts", "", "", 200).Body.String())
		require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &own))
		require.Empty(t, own.Connections)
		require.Contains(t, rpc(alpha["access"], "get_workouts", lookup), `"workoutId":`)
	})
	require.Contains(t, rpc(alpha["access"], "", ""), "get_workouts")
	require.NotContains(t, rpc(beta["access"], "", ""), "get_workouts")
	t.Run("saved primary goal", func(t *testing.T) {
		require.Contains(t, rpc(alpha["access"], "get_training_context", "{}"), `"primaryGoal":"strength"`)
	})
	require.NotContains(t, rpc(beta["access"], "get_training_context", "{}"), "lastWorkoutDate")
	require.Contains(t, rpc(alpha["access"], "get_workouts", `{"limit":20}`), `"nextOffset":20`)
	require.Contains(t, rpc(alpha["access"], "get_workouts", `{"offset":20}`), `"complete":true`)
	require.Contains(t, rpc(alpha["access"], "get_exercise_progress", `{"name":"Bench"}`), "choices")
	for _, name := range []string{"Barbell Bench", " barbell bench "} {
		require.Contains(t, rpc(alpha["access"], "get_exercise_progress", fmt.Sprintf(`{"name":%q}`, name)), `"remaining":5`)
	}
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
	_, err = pool.Exec(ctx, `UPDATE assistant_grant SET expires_at=now()+interval '5 minutes' WHERE user_id=$1 AND client_id='alpha'`, owner)
	require.NoError(t, err)
	var fresh data
	require.NoError(t, json.Unmarshal(call("POST", "/oauth/token", form.Encode(), "", 200).Body.Bytes(), &fresh))
	t.Run("refresh never outlives consent", func(t *testing.T) {
		require.Positive(t, fresh["expires_in"])
		require.LessOrEqual(t, fresh["expires_in"].(float64), 300.)
	})
	call("POST", "/mcp", "{}", alpha["access"], 401)
	require.NotContains(t, rpc(fresh["access_token"].(string), "", ""), "create_workout_draft")
	require.Contains(t, rpc(fresh["access_token"].(string), "get_training_context", "{}"), "strength")
	call("POST", "/oauth/token", form.Encode(), "", 400)
	call("POST", "/mcp", "{}", fresh["access_token"].(string), 401)
	historyOnly := connect("alpha", historyScope)
	require.NotContains(t, rpc(historyOnly["access"], "get_training_context", "{}"), "strength")
	var list Connections
	require.NoError(t, json.Unmarshal(call("GET", "/api/assistants", "", "", 200).Body.Bytes(), &list))
	require.Len(t, list.Connections, 2)
	for _, c := range list.Connections {
		require.False(t, c.Pending)
		if c.Client == "alpha" {
			call("DELETE", "/api/assistants/"+c.ID, "", "", 204)
		}
	}
	call("POST", "/mcp", "{}", historyOnly["access"], 401)
	require.Contains(t, rpc(beta["access"], "get_training_context", "{}"), "strength")
	// Do not issue a refresh that would advertise a zero-second lifetime.
	_, err = pool.Exec(ctx, `UPDATE assistant_grant SET expires_at=now()+interval '500 milliseconds' WHERE user_id=$1 AND client_id='beta'`, owner)
	require.NoError(t, err)
	form.Set("client_id", "beta")
	form.Set("refresh_token", beta["refresh"])
	call("POST", "/oauth/token", form.Encode(), "", 400)
}
