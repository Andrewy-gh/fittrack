# Stripe Billing

FitTrack uses Stripe subscriptions to grant premium access to the AI chat feature. Stripe is the billing source of truth; FitTrack stores the Stripe customer and latest subscription snapshot so the app can answer access checks quickly.

## Product Behavior

- The paid feature key is `ai_chatbot`.
- The first subscription gets a 7-day trial. Prior subscription history on the FitTrack account or its Stripe customer (including canceled subscriptions) makes subsequent checkouts paid immediately.
- Retrying checkout reuses the open FitTrack session for both trials and paid subscriptions. An abandoned session does not consume trial eligibility.
- Only `canceled` and `incomplete_expired` subscriptions allow a new paid checkout. An `incomplete` subscription can still receive payment, so checkout returns its open Checkout page if there is one. A `paused` subscription can resume. Both block a second subscription, as do scheduled cancellations until they take effect.
- `trialing` and `active` subscriptions grant access when the subscription is for `STRIPE_PREMIUM_PRICE_ID` and the current billing period has not ended.
- Scheduled cancellation keeps access until the subscription's `cancel_at` or current period end timestamp.
- The trial consumes AI chat prompts against `AI_CHAT_TRIAL_PROMPT_CAP`. Failed starts and definitive failures before any useful output restore one prompt to the subscription that was charged. Partial replies, delivered drafts, user stops, and post-admission tool-budget failures retain the charge. Paid resubscriptions do not receive a new trial allowance.
- `past_due`, `unpaid`, `canceled`, `paused`, `incomplete`, and `incomplete_expired` subscriptions do not grant access.
- Checkout redirects users back to `/chat?checkout=success` or `/chat?checkout=cancelled`.
- The chat UI gates composer access on the same active `ai_chatbot` feature grant that the AI chat backend enforces.
- After Checkout success, the chat UI polls access briefly because Stripe redirects can arrive before subscription webhooks finish.
- Users with `trialing` or `active` subscriptions can manage the plan or start a Stripe-hosted cancellation flow from the chat billing card.
- Users with `past_due`, `unpaid` or `paused` subscriptions can open Stripe's billing portal to review their plan. Users with an `incomplete` subscription return to checkout to finish paying, or to the portal if that page has expired.
- Deleting a FitTrack account checks every Stripe customer ID in the account's current mapping and subscription history. For each customer, FitTrack expires all open Checkout Sessions, then immediately cancels every subscription except `canceled` and `incomplete_expired`. If a Stripe list request returns `resource_missing` for `customer`, deletion can skip that customer only when no local subscription under that ID could still bill. Other Stripe errors stop local deletion. Retrying reads Stripe again and skips work already completed. Accounts without a Stripe customer need no Stripe configuration to delete.

## Required Stripe Setup

Create a recurring Stripe price for FitTrack premium AI chat and configure these server variables:

```env
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PREMIUM_PRICE_ID=price_...
APP_BASE_URL=http://localhost:5173
AI_CHAT_TRIAL_PROMPT_CAP=30
```

`APP_BASE_URL` must be the browser-facing app origin because Stripe uses it for checkout redirects.

## Backend Endpoints

- `POST /api/billing/checkout-session`: authenticated endpoint that creates or reuses the current user's Stripe customer, then returns a hosted checkout URL. A non-terminal subscription returns `409` even when the webhook is pending, except an `incomplete` one whose Checkout page is still open. On conflict, chat refreshes access and opens the billing portal.
- `POST /api/billing/customer-portal-session`: authenticated endpoint that creates a Stripe billing portal session for the current customer, then returns a hosted billing management URL.
- `POST /api/billing/subscription-cancel-portal-session`: authenticated endpoint that creates a Stripe billing portal deep link for canceling the current AI chat subscription, then redirects back to `/chat?billing=cancelled` after the Stripe flow completes.
- `GET /api/billing/status`: authenticated endpoint that returns the current user's AI chat billing access, subscription details, and trial prompt usage when applicable.
- `POST /stripe/webhook`: unauthenticated Stripe webhook endpoint. Signature verification uses `STRIPE_WEBHOOK_SECRET`.

If checkout variables are missing, checkout returns `503 billing is not configured`. If only webhook configuration is missing, webhook processing returns the same configuration error.
Stripe billing portal sessions require a Stripe Billing Portal configuration in the Stripe account. The subscription cancellation flow requires subscription cancellation to be enabled in that portal configuration.

## Webhook Events

FitTrack handles these Stripe events:

- `checkout.session.completed`: records the mapping between the FitTrack user and Stripe customer.
- `customer.subscription.created`: stores the subscription snapshot and grants feature access when eligible.
- `customer.subscription.updated`: refreshes subscription status, period dates, cancellation state, and feature access.
- `customer.subscription.deleted`: records cancellation and revokes Stripe-backed feature access.

Unsupported Stripe events are ignored after signature verification.

Webhook processing is idempotent. Processed Stripe event IDs are stored in `stripe_webhook_events`, so Stripe retries should not duplicate access changes. The restricted runtime role reaches that log only through its narrow database functions; `PUBLIC` and Supabase Data API roles have neither direct table access nor permission to execute those functions.

## Stored Data

Billing state is stored in these tables:

- `stripe_customers`: maps FitTrack user IDs to Stripe customer IDs.
- `stripe_subscriptions`: stores the latest subscription snapshot from Stripe.
- `stripe_webhook_events`: records processed webhook events for idempotency.
- `ai_chat_trial_prompt_usage`: tracks trial prompt consumption per user and subscription.

The Stripe-backed feature grant is written through the existing feature access table with source reference set to the Stripe subscription ID.

## Local Webhook Testing

Use the Stripe CLI to forward events to the local API:

```bash
stripe listen --forward-to localhost:8080/stripe/webhook
```

Copy the printed webhook signing secret into `STRIPE_WEBHOOK_SECRET`, then run the backend normally:

```bash
cd server
make dev
```

Trigger or complete a test checkout, then verify the user's status:

```bash
curl -H "x-stack-access-token: $STACK_ACCESS_TOKEN" \
  http://localhost:8080/api/billing/status
```

## Operational Notes

- Checkout checks the latest local subscription, then lists the customer's Checkout Sessions and all Stripe subscription statuses before issuing any URL. A failed lookup stops checkout. Restricted Stripe keys need permission to list and expire Checkout Sessions and to list and cancel subscriptions.
- Trial and paid retries each use a stable Stripe idempotency key until the latest matching session changes. Paid sessions carry `checkout_type=paid` metadata. Before returning a URL, checkout expires older matching open sessions and replaces unmarked sessions that might grant an ineligible trial.
- Checkout and account deletion share a per-user database advisory lock with a 30-second timeout. Deletion holds it through the local delete and commit so no new checkout can start between Stripe cleanup and removal of the customer mapping.
- If a legacy URL starts a repeat Stripe trial, the subscription webhook records its prompt allowance as exhausted in the same transaction as the subscription snapshot. When local history is inconclusive, the webhook checks Stripe for any other subscription on the customer before opening the write transaction. A Stripe lookup failure returns a retryable error without claiming the event.
- Webhook subscription payloads must include `fittrack_user_id` metadata, or FitTrack must already know the Stripe customer from checkout.
- Subscription events older than the stored `stripe_event_created_at` are ignored so stale Stripe retries cannot roll back newer access state.
- Access is only granted for the configured premium price ID; subscriptions for another price are stored but do not unlock AI chat.
- If support needs to inspect a user's state, check the Stripe customer mapping first, then the latest `stripe_subscriptions` row and feature access source reference.
- When a change adds a stored Stripe snapshot field, decide whether existing subscriptions need a one-time backfill. Replaying an already-processed webhook event may be skipped by idempotency; see [Production Triage](production-triage.md#stripe-backfills) for the safe dry-run-first workflow.
