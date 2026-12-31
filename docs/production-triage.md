# Production Triage

Use this checklist when production behavior differs from the expected app behavior, especially when the question crosses deploy state, Fly health, Stripe billing, or user-specific access.

## Deploy State

Confirm the code is actually running before debugging product behavior:

```bash
gh run list --workflow fly-deploy.yml --branch main --limit 5 --json databaseId,displayTitle,headSha,status,conclusion,createdAt,updatedAt,url
flyctl status -a fittrack
flyctl releases -a fittrack --json
```

Match the GitHub workflow `headSha` to the Fly release timestamp and image. A successful GitHub deploy is useful evidence, but Fly status tells you what is currently serving traffic.

## Pause AI generation

If AI usage is unexpected, first confirm the running revision supports
`AI_CHAT_GENERATION_PAUSED`. With incident authorization, set it to `true` in
the Fly app's runtime environment and roll the change to every instance.
Editing a separate configuration store alone does not update running machines.
Verify each replacement is healthy and emitted `ai chat generation paused`
at startup. Check that `ai_chat_runs_started_total` stops increasing across
the fleet. Missing samples alone cannot confirm the pause.

New prompts return HTTP 503 before streaming or using a trial prompt. Both
providers, workout generation tools and recovery generation stay inactive.
Workout logging, chat history, replay, Stop, draft saving and billing remain
available under their existing access rules. Old instances can still generate
during rollout. Requests already sent can incur charges. This switch does
not control standalone provider tools or revoke provider keys.

To resume, remove the setting or set it to `false` and roll out again.
Confirm healthy replacements and watch normal admissions and completions.
Queued recovery events may retry after restart. If an old run still blocks
a conversation, use Stop before sending another prompt.

## Health And Slowness

Start with health, machine state, and warm request timing:

```bash
flyctl checks list -a fittrack
flyctl machine list -a fittrack
curl.exe -sS -o NUL -w "ready_code=%{http_code} ttfb=%{time_starttransfer} total=%{time_total}\n" https://fittrack.fly.dev/ready
```

If the first browser load is slow but warm checks are fast, inspect `fly.toml` for `min_machines_running` and `auto_stop_machines`. A stopped machine with a later fast `/ready` response usually points to cold start rather than slow handler work.

Use request logs to separate app latency from network or proxy latency:

```bash
flyctl logs -a fittrack --no-tail
```

Look for structured `request completed` logs with `route`, `status`, `duration_ms`, and `request_id`.

## Connected assistants

Start with the [account and permission checks](connected-assistants.md#missing-data). Compare only connections on the signed-in account. Never ask for tokens, authorization URLs or workout contents.

- `GET /.well-known/oauth-protected-resource/mcp` should identify the public MCP URL. `GET /.well-known/oauth-authorization-server` should advertise the matching issuer. An anonymous `POST /mcp` should return 401 and a bearer challenge.
- For a failed read, correlate the UTC observation time with method, route, HTTP status and request ID. A 401 can mean expiration or revocation. A 429 can reflect a shared proxy limit. Check the tool error and result as well as HTTP status. A 200 can contain a tool error or zero records.
- Successful bearer authentication updates last use before the tool runs. Logs do not tell you the account, selected tool or result count. Use a synthetic account for reproduction. Keep request bodies, query strings, credentials and raw records out of logs and tickets.
- For a missing tool, check **Create workout drafts** on the specific connection. Use [Manage permissions](connected-assistants.md#change-permissions-without-disconnecting) for missing access. FitTrack builds the list on each authenticated request. If the assistant still has an old list, refresh its tools and check client policy. A cached tool cannot bypass removed access.
- For a missing proposal, verify `drafts:create` and check **Workouts** on the approving account. Look for `awaiting_review` in the tool result. A proposal never appears in history until the owner saves a workout.
- For unwanted access, disconnect the grant from its owning account. Disabling a callback is temporary containment. Confirm that a later read fails and unrelated connections still work.

## User Billing State

For AI chat billing questions, Stripe is the source of truth, but the app reads FitTrack's stored Stripe snapshot from `stripe_subscriptions`. Compare both sides before concluding the UI is wrong.

Check these in order:

1. Stripe customer/subscription state.
2. FitTrack `stripe_customers` mapping.
3. Latest `stripe_subscriptions` row.
4. Active `user_feature_access` row for `feature_key = 'ai_chatbot'`.
5. Recent `stripe_webhook_events` rows when event timing matters.

If a scheduled cancellation exists in Stripe but not in FitTrack, check whether the Stripe event was processed before the deploy that added the stored field. Processed Stripe event IDs are intentionally idempotent, so replaying the same event may not update the row.

Use Doppler for production secrets:

```bash
doppler run --project fittrack --config prd -- <read-only command>
```

## Production Database Roles And RLS

Keep two database credentials separate:

- GitHub's migration `DATABASE_URL` uses the owning/admin role for Goose. A retrievable backup is stored as masked `MIGRATION_DATABASE_URL` in Doppler `fittrack/prd_ci`; GitHub Actions still reads its own repository secret, not Doppler. Keep both copies synchronized when rotating the admin credential.
- Doppler `prd` and Fly's `DATABASE_URL` use the separately provisioned restricted `fittrack_app` runtime role. Fly secrets are separate: changing Doppler alone does not update the running application.

For an admin operation, use `doppler run --project fittrack --config prd_ci -- <command>` and have the command read `MIGRATION_DATABASE_URL`, not the inherited runtime `DATABASE_URL`. Never print either URL.

The runtime URL must use Supabase's session pooler on port `5432`. Port `6543` is the transaction pooler and cannot safely preserve FitTrack's per-connection RLS user setting. With `ENVIRONMENT=production`, RLS enforcement is mandatory: startup rejects transaction pooling and any role that is a superuser, has `BYPASSRLS`, owns an RLS table, or can assume such a role. `fly.toml` explicitly declares the production environment. Confirm no runtime secret overrides it with a different environment before deploying.

`RLS_ENFORCEMENT_REQUIRED` may remain `true` or be omitted in production; an explicit false value is a configuration error. Only literal lowercase `true` and `false` are accepted; aliases, uppercase, and whitespace-padded values fail startup in every environment. Unset or empty values use the environment default. Development and staging retain the optional flag (default false). This does not restrict separate admin/migration connections.

### Recovery Precautions

Coordinate any runtime credential or enforcement-setting change in both Doppler and Fly, then verify readiness and user isolation. Keep row-level security enforced. Roll back only to a version that supports the restricted runtime role. The old admin password was rotated and cannot be used for recovery. Use `server/scripts/verify-runtime-role.sql` to validate a candidate restricted connection before changing runtime secrets.
