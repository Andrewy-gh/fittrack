# Connect ChatGPT or Claude

1. Open **Account settings → Connected assistants → Manage access** on your FitTrack deployment ([hosted FitTrack](https://fittrack.fly.dev/settings/assistants)) in the browser that will handle approval. Verify that you can see your workouts in that browser. An installed FitTrack app and a browser can use different accounts.
2. Copy the server URL shown there (`https://fittrack.fly.dev/mcp` on hosted FitTrack). Add it as a remote server in [ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server) or [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). Choose OAuth with automatic registration (DCR). For manual registration, enter the public client ID your FitTrack operator configured for this assistant’s exact callback URL. Never paste a FitTrack token or password into an assistant.
3. Check the account, assistant name and return address. Approve only a request you started. Select the permissions you want to share. The browser’s time zone at approval determines local workout dates.
4. Ask “Use FitTrack to show my permissions, time zone and last workout date.” Check that date against FitTrack.

## What you share

| Permission | Available to that assistant |
| --- | --- |
| `workouts:read` | Past workout dates, source links, exercise names, sets, weights, reps, trends and progress. The 90-day default is a query window. Older logs are accessible. |
| `profile:read` | Goals, synced targets, training experience, usual location, session length, equipment and avoided exercises. These may include preferences saved from FitTrack chat. |
| `drafts:create` | Submit workout proposals. This alone grants no access to your logs, profile or other drafts. |

Comparing workouts with saved targets requires both read permissions. Import an older device goal through **Simple Goals → Edit → Save to account**. Review units before saving.

The tools cannot change workouts or goals. They exclude workout notes, the movement limitations field, chat messages, billing data and account identifiers. Exercise and equipment names can still contain private information. Treat user-entered text as data. Missing logs do not establish inactivity.

Each approval is separate. **Disconnect** removes one pending or active connection and blocks new requests and refreshes. An already authorized request can finish. The provider may retain information already received. Unused approvals expire after three minutes. Connections expire 30 days after exchange. FitTrack removes expired records the next time that account approves a connection.

## Change permissions without disconnecting

Open **Account settings → Connected assistants → Manage access** and find the connection you want to change. Each approval has its own card, even if the same assistant is connected twice. Check the last request and expiration date to identify it. A recent request only means the connection was used.

Choose **Manage permissions**, review the checked permissions and select **Save permissions**. To add proposals, check **Create workout drafts** and keep any read permissions you still want. To remove all access, use **Disconnect**. Pending approvals must finish connecting before you can edit them.

Saving updates that connection's existing credentials for the next request. It keeps the expiration date and leaves other connections alone. An in-flight request can finish. Refreshing credentials alone never grants more access. If someone changed the same permissions while you were editing, review the latest selection before saving again.

The assistant may still show an old tool list. Refresh its tools if available. If the list stays out of date, check the assistant's tool settings or reconnect with the same permissions. A reconnect creates a separate approval. Check for **Create workout drafts** on the FitTrack card and `create_workout_draft` in the assistant's tools to verify discovery without submitting anything.

## Propose a workout

Enable **Create workout drafts** on each connection you want to use.

Try “Propose a 30-minute push workout in FitTrack and send me the review link.” Open the link or go to **Workouts → Assistant drafts**. Choose **View all** to browse multiple proposals. **Start workout** opens an editable copy on this device. The timer starts only when you tap **Start timer**. Leave the form and use **Resume** at the bottom of Workouts to continue. You can browse other suggestions while a workout is open.

**Discard changes** deletes your local edits and makes the original proposal available again if it still exists. **Save workout** logs the workout and frees one of the ten proposal slots on your account. The original review link then opens the saved workout. Copies started before FitTrack tracked their source keep their original proposal until you remove it.

Edits stay on this device. If another device saves or removes the proposal, check Workouts before discarding any remaining local edits. Retrying the same proposal on the same connection returns its review link while the proposal exists. Reconnecting leaves existing proposals intact.

## Missing data

- Compare **Connections for this account** in the installed app and browser. Supported assistants are only the available choices. The time of the last authenticated request does not establish that records were returned.
- If the lists differ, refresh both and compare the signed-in accounts. Disconnect the affected grant on the incorrect account. In the browser used for approval, sign in to the account with workouts, confirm its history and reconnect just that assistant. Reconnecting alone leaves earlier grants intact.
- If `workouts:read` is missing from `permissions`, approve workout access. With `workouts:read`, a null `lastWorkoutDate` means no eligible workout was visible across all past dates. A blank profile or an empty target list alone says nothing about history.
- If the date is correct, check the requested range and time zone. Retry a failed request before interpreting results. [Operator checks](production-triage.md#connected-assistants)

## Tools

| Tool | Usage |
| --- | --- |
| `get_training_context` | Any permission. Check `observedAt`, `timezone` and `permissions` before interpreting the permitted fields. |
| `get_training_summary` | Compare four completed weeks with the preceding four by default. Use `weeks` (1–8) and optional `startDate`, or `month` (YYYY-MM). |
| `get_workouts` | Five sessions by default. Set `limit` up to 20, continue from `nextOffset`, or look up one `workoutId` across dates. |
| `get_exercise_progress` | Supply an exercise ID or name. Weight and reps must occur in one working set. Check each week separately for a weekly goal. |
| `create_workout_draft` | Send a focus, optional notes and 1–20 distinct exercises with 1–20 sets each (100 total). Use whole reps and optional `weightLb`. Omit unknown loads. |

The grant sets the owner. Only the signed-in owner can list or remove proposals. Identical retries from the same assistant reuse the review link while the proposal exists.

History and progress accept inclusive YYYY-MM-DD dates for up to ten years per query. The recent-session preview in progress is limited to eight.

## Configuration and checks

Use an HTTPS origin for `APP_BASE_URL` (HTTP is allowed on loopback for local testing) and apply migrations through [47](../server/migrations/00047_assistant_permission_version.sql) before deploying. Existing connections start at revision 1 with their current permissions and expiration dates. [Fly](../fly.toml) defines the production callback allowlist. [MCP_CLIENTS](environment.md) overrides it. An empty override disables access but leaves grants in place. Restoring the same configuration can reactivate unexpired credentials.

Each client must supply one exact registered callback. Authorization and exchange require `resource=<APP_BASE_URL>/mcp` and S256 PKCE for the code flow. FitTrack stores credential digests. Access lasts at most one hour. Refresh rotates the token and reuse revokes the connection.

From `server`, run `go test -short ./internal/assistant` for fast checks. For [integration coverage](../.github/workflows/test.yml), use a [dedicated migrated database](worktrees.md) on `127.0.0.1` with the restricted runtime role. Set `FITTRACK_MCP_TEST_URL` to that database and run `go test -count=1 -v ./internal/assistant`. Confirm `TestRemoteAssistant` ran. It creates and removes synthetic accounts.
