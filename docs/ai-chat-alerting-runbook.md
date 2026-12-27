# AI Chat Alerting Runbook

This runbook makes the AI chat client-outcome alerts loadable into Grafana Cloud Metrics, which uses Mimir for Prometheus-compatible rule evaluation.

The canonical rule file is `ops/prometheus/ai-chat-alerts.yml`. The repo-owned Mimir file, `ops/grafana-cloud/ai-chat-alerts.mimir.yml`, is generated from it with the `ai_chat_rollout` namespace. Both keep the same paging semantics:

- page on true server stream failures, recovery timeouts, conversation load failures, and recovery success regression
- page when the server starts more runs than it finishes
- do not page on user-driven stream aborts, stale load aborts, recovery aborts, or successful-recovery toast suppression

## Edit And Check Rules Locally

Edit `ops/prometheus/ai-chat-alerts.yml`, not the generated Mimir file. From the repository root, regenerate and check it with Node.js:

```sh
node scripts/generate-ai-chat-mimir.mjs
node scripts/generate-ai-chat-mimir.mjs --check
```

Commit the source and generated file together. The check exits nonzero if the generated file is missing or differs; it does not rewrite it. These commands are local and do not load or change remote rules. Continue with the validation and loading steps below only when authorized.

## Required Access

Keep credentials out of the repo. Set them only in the shell used to verify or load rules:

```sh
export MIMIR_ADDRESS="https://prometheus-<region>.grafana.net"
export MIMIR_API_USER="<grafana-cloud-instance-id>"
export MIMIR_API_KEY="<grafana-cloud-access-policy-token>"
export MIMIR_QUERY_URL="${MIMIR_ADDRESS}/prometheus/api/v1/query"
```

The token needs enough Grafana Cloud Metrics permissions to query metrics and manage rules.

## Confirm Fly Is Scraping The Metric

Confirm Fly still has the internal metrics scrape configured:

```sh
flyctl config show -a fittrack --toml
```

Expected config:

```toml
[metrics]
  port = 9091
  path = "/metrics"
```

After using AI chat, query Grafana Cloud Metrics for the counter from Grafana Explore or the Prometheus-compatible query endpoint:

```sh
curl -u "${MIMIR_API_USER}:${MIMIR_API_KEY}" \
  --get "${MIMIR_QUERY_URL}" \
  --data-urlencode 'query=ai_chat_client_outcomes_total'
```

The result should include `category`, `outcome`, `stage`, and `cohort` labels. `cohort="beta"` means the user has AI chat access, not that they are in a beta. The client-outcome alerts count only those users.

## Load And Verify Rules

Validate the rule file before loading:

```sh
mimirtool rules lint ops/grafana-cloud/ai-chat-alerts.mimir.yml
```

Preview the remote change:

```sh
mimirtool rules diff ops/grafana-cloud/ai-chat-alerts.mimir.yml \
  --address="${MIMIR_ADDRESS}" \
  --id="${MIMIR_API_USER}" \
  --key="${MIMIR_API_KEY}"
```

Load the rules:

```sh
mimirtool rules load ops/grafana-cloud/ai-chat-alerts.mimir.yml \
  --address="${MIMIR_ADDRESS}" \
  --id="${MIMIR_API_USER}" \
  --key="${MIMIR_API_KEY}"
```

Confirm the namespace and group are present:

```sh
mimirtool rules list \
  --address="${MIMIR_ADDRESS}" \
  --id="${MIMIR_API_USER}" \
  --key="${MIMIR_API_KEY}"
```

Expected entry:

```text
ai_chat_rollout | ai-chat-rollout
```

Confirm Mimir is evaluating the loaded alerts:

```sh
mimirtool rules print \
  --address="${MIMIR_ADDRESS}" \
  --id="${MIMIR_API_USER}" \
  --key="${MIMIR_API_KEY}"
```

In Grafana Cloud, open Alerting, then Alert rules, and confirm the `ai_chat_rollout` namespace shows the five AI chat rollout alerts.

## Import Dashboard

The repo-owned dashboard file is `ops/grafana-cloud/ai-chat-observability-dashboard.json`. It uses a Grafana datasource variable named `DS_PROMETHEUS`, so the exported JSON does not contain stack IDs, URLs, tokens, or other Grafana Cloud secrets.

To import it:

1. In Grafana Cloud, open Dashboards, then New, then Import.
2. Upload `ops/grafana-cloud/ai-chat-observability-dashboard.json` or paste its JSON.
3. When Grafana asks for `DS_PROMETHEUS`, choose the Grafana Cloud Metrics datasource for the FitTrack stack.
4. Open the imported `AI Chat Observability` dashboard.
5. In Explore, query `ai_chat_client_outcomes_total` and confirm the result includes `category`, `outcome`, `stage`, and `cohort` labels.
6. Compare the dashboard's beta panels with the Explore result over the same time range. Empty panels are normal without recent AI chat traffic. Query errors or missing labels mean the datasource or scrape path needs investigation.

## Notification Routing

These rules label page-worthy alerts with `severity="page"`. Configure notification routing in Grafana Cloud Alerting so that this label reaches the intended on-call contact point.

Before enabling a production page route, confirm:

- the `severity="page"` matcher routes to the expected contact point
- the contact point is owned by the current FitTrack operator
- no broad catch-all route sends these alerts to an unintended audience

Do not commit contact point secrets, webhook URLs, phone numbers, or API keys.
