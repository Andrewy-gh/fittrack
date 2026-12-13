# Connect an assistant to FitTrack

The remote server supports read-only Model Context Protocol (MCP) clients over Streamable HTTP. FitTrack remains the place to log workouts and change goals. Each connection has its own consent and expiry.

## Use the connection

1. Sign in to FitTrack and open **Account settings → Connected assistants → Manage access**. Copy the server URL. If connections are disabled, see the deployment section below.
2. Add the URL as a remote MCP server in the assistant. Use OAuth with automatic registration or the public client ID configured by the operator. No client secret or FitTrack session token is needed.
3. Review the assistant name, return URL and requested permissions. You can uncheck either category. Approve only requests you started. The browser's time zone at approval determines local dates for this connection. Reconnect to change it.
4. In a new chat, ask “Use FitTrack to show my current goals and last workout date.” Then try “Compare the last four completed weeks with the previous four. How many working days did I log?” or “How close did I get to my barbell bench target in the last 90 days? Link to the set.”

Open an exercise's **Simple Goals** card and choose **Edit → Save to account** to import an existing account-specific device goal. Review the units first. A weight and rep target applies to one working set. Frequency counts distinct local working days per week. New signed-in goals save to the account. Device-only and demo goals are never uploaded automatically. If another device changed the goal, reopen the editor and review the current version. Clearing every field saves an empty version that prevents older edits from resurrecting the goal. Earlier local entries stay on that device.

## Permissions and limits

| Permission | Data available |
| --- | --- |
| `profile:read` | Goal categories, synced targets including exercise names, usual duration and training location, equipment, experience and avoided exercises. |
| `workouts:read` | Last workout date, dates and source links, exercise names, logged weights and reps, set types, activity counts and trends. |

Both permissions are required to compare history to a synced target. Workout notes, movement limitations, chat history, billing and account identifiers are excluded. Exercise and equipment names are user-entered text and may themselves be sensitive. Treat them as data. Assistants should ask about current constraints before suggesting training. Different assistants can give different advice. Their conversations aren't synchronized.

Disconnect an assistant in **Manage access** to stop new reads and token refreshes. A pending approval can also be disconnected before the assistant exchanges its code. Unused approvals expire in three minutes. This cannot erase data an external assistant has already received. Connections expire after 30 days. Access tokens last up to one hour. Refresh tokens rotate on use and replay revokes that connection.

| Tool | Behavior |
| --- | --- |
| `get_training_context` | Available with either grant. Returns only permitted fields, time zone and observation time. The saved primary goal may come from the first selected goal. Ask about priorities before assuming the full list is ranked. A missing permission is distinct from an empty log. |
| `get_training_summary` | Pass `month` as YYYY-MM to compare adjacent calendar months or compare two consecutive periods of 1–8 weeks each. Defaults to four completed Monday–Sunday weeks versus the preceding four. Set `startDate` for the newer period. Partial periods are marked. Volume is the sum of positive logged pounds multiplied by working reps. Unclassified sets remain visible. |
| `get_exercise_progress` | Supply `exerciseId` or `name`. Partial matches can return choices. Includes up to eight recent sessions. Best working set and estimated max use the whole selected range. The weight gap uses a single qualifying set and converts lb to kg for kg goals. Estimates do not satisfy actual targets. |
| `get_workouts` | Defaults to five sessions. Use `limit` up to 20 and continue with `offset` from `nextOffset`. An exact `workoutId` searches across dates. An `exerciseId` narrows the returned sets. |

History and progress use inclusive `startDate` and `endDate` in YYYY-MM-DD format, defaulting to 90 days ending today. Maximum range is ten years. If a result exceeds the set budget, shorten the date range or reduce the page size. Re-fetch after changing a goal. A missing log does not establish inactivity.

## Deployment

Apply Goose migration `00044_assistant_access.sql` before starting this release. The signed-in target API works independently. The production Fly configuration supplies the approved callbacks through `PRODUCTION_MCP_CLIENTS`. An explicit `MCP_CLIENTS` overrides this, including an empty value to disable remote access. Other environments ignore the production list. Remote access requires both an accurate `APP_BASE_URL` and a nonempty `MCP_CLIENTS` JSON object mapping public client IDs to unique, exact redirect URLs. Use a single public HTTPS origin for the app, OAuth endpoints and MCP resource. Loopback HTTP is accepted for development. Do not include a path in the origin, use wildcard callbacks, or use the Fly internal address.

Example for a deployment at `https://fittrack.fly.dev`, subject to checking the actual callbacks shown by each client:

```dotenv
APP_BASE_URL=https://fittrack.fly.dev
MCP_CLIENTS={"Claude":"https://claude.ai/api/mcp/auth_callback","ChatGPT":"https://chatgpt.com/connector_platform_oauth_redirect"}
```

Use the exact callback in [OpenAI's connection settings](https://developers.openai.com/plugins/build/auth?site_locale=en). Some connections use a callback-specific path. In [Claude's custom connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), use automatic registration or the registered public client ID. The server accepts a single registered redirect per request. It does not fetch client metadata documents. A cloud assistant needs to reach the configured origin. The local tests do not establish hosted provider compatibility.

The MCP endpoint is `/mcp`. Its discovery document is `/.well-known/oauth-protected-resource/mcp`. The authorization server publishes `/.well-known/oauth-authorization-server`. Use authorization code with PKCE S256 and `resource=<APP_BASE_URL>/mcp` on authorization and token requests. Resource-bound opaque credentials are stored as digests. Stack authentication is used for account settings and approval only. Never paste a Stack access token into an assistant. Avoid logging bodies, authorization headers and callback query strings.

## Verification

Run `go test -short ./internal/assistant` from the server directory for the fast tests. For the integration test use a dedicated migrated database on `127.0.0.1` and set `FITTRACK_MCP_TEST_URL` to its runtime role URL. Run `go test -count=1 -v ./internal/assistant` and confirm `TestRemoteAssistant` runs. It creates synthetic accounts, exercises OAuth and two Go SDK client sessions, then removes the fixtures. Use a non-owner role to exercise row-level security. Follow [worktree isolation](worktrees.md) for concurrent development.

Before public rollout, connect each intended hosted client, check that the last workout links to the correct account and local date, then disconnect one assistant. Confirm it can no longer fetch new data and the other connection still works.
