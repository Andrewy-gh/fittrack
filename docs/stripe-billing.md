# Stripe Billing

Stripe subscriptions unlock AI chat (feature key `ai_chatbot`). Stripe is the source
of truth. FitTrack stores a snapshot, updated by webhooks, and checks access against it.
The rules are in [`internal/billing`](../server/internal/billing).

## Setup

1. Create a recurring price in Stripe.
2. Configure Stripe's Billing Portal and enable subscription cancellation there.
3. Send these events to `POST /stripe/webhook`: `checkout.session.completed` and
   `customer.subscription.created`, `.updated` and `.deleted`.
4. Set the server's `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PREMIUM_PRICE_ID`
   and `APP_BASE_URL`, the browser-facing origin.

A restricted Stripe key must be able to create customers, create, list and expire Checkout
Sessions, create portal sessions, and list and cancel subscriptions.

## Local testing

Use test-mode values. Forward webhooks and copy the printed secret into
`STRIPE_WEBHOOK_SECRET` before starting the API:

```bash
stripe listen --forward-to localhost:8080/stripe/webhook
```

After a test checkout, `GET /api/billing/status` shows the resulting access.

## When changing billing

- Processed event IDs are never handled twice, so replaying an old webhook does not
  fill in a newly stored field. Decide whether existing subscriptions need a one-time backfill,
  and check its scope with a dry run before writing to production.
- Checkout and account deletion share a per-user lock. Keep both inside it, or a new
  subscription can outlive its account.

To investigate one user's access, see [production triage](production-triage.md#user-billing-state).
