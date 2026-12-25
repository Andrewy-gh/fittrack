# Performance Observability

FitTrack instruments end-to-end performance across three layers: browser Real User Monitoring (Core Web Vitals), HTTP request timing (`Server-Timing` headers and structured request logs), and PostgreSQL query/pool telemetry.

Fly scrapes Prometheus metrics from the internal metrics listener on `METRICS_PORT` (default `9091`). The public `GET /metrics` endpoint requires `METRICS_USERNAME` and `METRICS_PASSWORD` Basic Auth (returning `404` if either is unset).

## Core Web Vitals RUM

### Ingestion Endpoint (`POST /telemetry/web-vitals`)

The client batches `web-vitals` observations (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) in `client/src/lib/web-vitals.ts` and flushes up to 5 samples at a time via `fetch` with `keepalive: true`, `credentials: "omit"` and `referrerPolicy: "no-referrer"` on batch fill, `visibilitychange` (`hidden`), or `pagehide`. Late samples received together while hidden are flushed in a microtask, without waiting for another lifecycle event. A pending observation replaces an earlier one with the same metric ID; after sending, that ID is not counted again. Out-of-range values are dropped before batching.

`POST /telemetry/web-vitals` is unauthenticated and rate-limited to 120 requests per minute per client IPv4 address or IPv6 /64. For requests through Fly's public HTTP ingress, the limiter uses the IP in `Fly-Client-IP` set by Fly Proxy. A missing or invalid header falls back to the socket peer. Direct connections over Fly's private IPv6 network, loopback connections, and deployments outside Fly use the socket peer, so clients behind an untrusted proxy share that proxy's budget.

Throttled requests return `429` and increment `web_vitals_rejected_total{reason="rate_limited"}`. The endpoint enforces a `4096`-byte body limit with strict JSON decoding, accepts 1–10 items per batch, and responds `202 Accepted`. Invalid requests return `400`/`413` with fixed messages and increment `web_vitals_rejected_total{reason}`. Throttled and invalid requests do not emit `ERROR` logs.

Payload shape:

```json
{
  "metrics": [
    {
      "name": "LCP",
      "value": 1820.4,
      "rating": "good",
      "route": "/workouts/$workoutId",
      "navigationType": "navigate"
    }
  ]
}
```

Timing values (`LCP`, `INP`, `FCP`, `TTFB`) are submitted in milliseconds (bounded to `0..300000`) and recorded in Prometheus in seconds. `CLS` is submitted and recorded as a unitless score (bounded to `0..100`).

### Bounded Route Normalization

The browser maps concrete paths to route templates before sending. The server accepts only the exact templates below; it records any other route (including an unnormalized path) as `/other`. Neither query strings nor entity IDs are used as Prometheus labels:

- `/`, `/privacy`
- `/workouts`, `/workouts/new`, `/workouts/$workoutId`, `/workouts/$workoutId/edit`
- `/exercises`, `/exercises/$exerciseId`
- `/analytics`, `/chat`
- `/settings`, `/settings/assistants`, `/settings/training-profile`
- `/handler/$`
- `/other` (fallback for any unrecognized path)

### Prometheus Metrics

| Metric | Type | Labels | Notes |
| --- | --- | --- | --- |
| `web_vitals_rating_total` | Counter | `metric`, `rating`, `route` | `metric` in `LCP\|INP\|CLS\|FCP\|TTFB`; `rating` in `good\|needs-improvement\|poor` |
| `web_vitals_rejected_total` | Counter | `reason` | Rejected beacons by low-cardinality reason (`invalid_json`, `payload_too_large`, `trailing_data`, `invalid_batch_size`, `invalid_sample`, `rate_limited`) |
| `web_vitals_lcp_seconds` | Histogram | `route` | Buckets: `0.5, 1, 1.5, 2, 2.5, 3, 4, 6, 10` |
| `web_vitals_inp_seconds` | Histogram | `route` | Buckets: `0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 2` |
| `web_vitals_cls` | Histogram | `route` | Buckets: `0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1` |
| `web_vitals_fcp_seconds` | Histogram | `route` | Buckets: `0.3, 0.6, 1, 1.4, 1.8, 2.5, 3, 4.5, 8` |
| `web_vitals_ttfb_seconds` | Histogram | `route` | Buckets: `0.1, 0.2, 0.4, 0.6, 0.8, 1.2, 1.8, 3, 6` |

## Server-Timing, Request Logs, and Database Tracing

### `Server-Timing` Response Header

`middleware.ServerTiming()` attaches per-request timing state to the request context and writes a W3C `Server-Timing` header when response headers are committed:

- Requests without database queries: `Server-Timing: app;dur=4.2`
- Requests with database queries: `Server-Timing: app;dur=28.6, db;dur=11.4;desc="3 queries"` (singular `1 query` when count is 1)

For allowed CORS origins, `middleware.CORS()` sets `Access-Control-Expose-Headers: Server-Timing` and `Timing-Allow-Origin: <origin>` so timings appear in browser DevTools Network Timing tabs and the Resource Timing API.

### Structured `request completed` Logs

`middleware.RequestLog()` emits one JSON log entry (`"request completed"`) per HTTP request with `method`, `route`, `status`, `duration_ms`, `request_id`, and `user_present`. When the request executed at least one PostgreSQL query, it also includes:

- `db_queries`: total `pgx` queries executed in the request context
- `db_duration_ms`: sum of client-observed `pgx` query durations in milliseconds. This includes network time and may include application time consuming rows until they close. Overlapping queries can sum to more than wall time.

### PostgreSQL Query Metrics and Slow Query Warnings

`middleware.NewDBQueryTracer()` instruments every `pgx` query:

- Records `db_query_duration_seconds{query,status}` (`status` is `ok` or `error`; buckets `0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5`). Note: on Grafana Cloud's 10k active-series free tier, keep an eye on active series across `db_query_duration_seconds` and `web_vitals_*` (~3.5k combined worst-case across all routes and queries).
- Derives a low-cardinality, PII-free `query` label from the sqlc `-- name: <QueryName>` header, `rls_set_config` for `set_config('app.current_user_id', ...)`, or the leading SQL verb (`select`, `insert`, `update`, `delete`, `with`, `begin`, `commit`, `rollback`, `empty`, `other`).
- Emits a sanitized `WARN` log (`"slow database query"`) with `query`, `duration_ms`, `request_id`, and `error_present` whenever a query meets or exceeds `DB_SLOW_QUERY_THRESHOLD_MS` (default `200`; set `0` to disable slow query warnings).

HTTP and connection pool metrics from `middleware.Metrics()` and `middleware.UpdateDatabaseMetrics()`:

- `http_request_duration_seconds{method,path,status}` (default Prometheus buckets `0.005..10` seconds)
- `http_requests_total{method,path,status}`
- `db_connections_active` (currently acquired `pgxpool` connections)
- `db_connections_idle` (idle `pgxpool` connections)

## Importing the Grafana Cloud Dashboard

The repo-owned dashboard file is `ops/grafana-cloud/performance-observability-dashboard.json`. It uses the `$DS_PROMETHEUS` datasource variable and contains no stack IDs, URLs, or credentials.

1. In Grafana Cloud, open **Dashboards -> New -> Import**.
2. Upload `ops/grafana-cloud/performance-observability-dashboard.json` or paste its JSON.
3. After import, select the Grafana Cloud Metrics (Prometheus) datasource for the FitTrack stack from the `DS_PROMETHEUS` dashboard variable at the top of the page.
4. Open **FitTrack Performance Observability** and verify panels populate as traffic arrives. The Web Vitals panels use `rate()` over 15 minutes. A series is created on its first observation, so the first scrape can already include that sample. Until another observation increases the counter after a baseline scrape, low-traffic routes can appear empty and the good share may not reflect those first observations. Persistent query errors or missing labels indicate a scrape or datasource mismatch.

## Key PromQL Queries for Triage

Core Web Vitals "Good" share by metric:

```promql
(
  sum by (metric) (rate(web_vitals_rating_total{rating="good"}[15m]))
  or (0 * sum by (metric) (rate(web_vitals_rating_total[15m])))
)
/
(sum by (metric) (rate(web_vitals_rating_total[15m])) > 0)
```

Core Web Vitals p75 by route (replace `web_vitals_lcp_seconds_bucket` with `web_vitals_inp_seconds_bucket`, `web_vitals_cls_bucket`, `web_vitals_fcp_seconds_bucket`, or `web_vitals_ttfb_seconds_bucket`):

```promql
histogram_quantile(0.75, sum by (le, route) (rate(web_vitals_lcp_seconds_bucket[15m])))
```

Standard Core Web Vitals thresholds:

| Metric | Good | Needs Improvement | Poor |
| --- | --- | --- | --- |
| LCP | `<= 2.5s` | `<= 4.0s` | `> 4.0s` |
| INP | `<= 0.2s` | `<= 0.5s` | `> 0.5s` |
| CLS | `<= 0.1` | `<= 0.25` | `> 0.25` |
| FCP | `<= 1.8s` | `<= 3.0s` | `> 3.0s` |
| TTFB | `<= 0.8s` | `<= 1.8s` | `> 1.8s` |

HTTP API p95 latency by route:

```promql
histogram_quantile(0.95, sum by (le, method, path) (rate(http_request_duration_seconds_bucket{path=~"/api/.*"}[5m])))
```

HTTP API 5xx error rate by route:

```promql
sum by (method, path) (rate(http_requests_total{path=~"/api/.*",status=~"5.."}[5m]))
```

PostgreSQL p95 latency by query name (top slowest queries):

```promql
topk(10, histogram_quantile(0.95, sum by (le, query) (rate(db_query_duration_seconds_bucket[5m]))))
```

PostgreSQL query error rate by query name:

```promql
sum by (query) (rate(db_query_duration_seconds_count{status="error"}[5m]))
```

Database pool utilization ratio (active vs total pooled connections):

```promql
db_connections_active / clamp_min(db_connections_active + db_connections_idle, 1)
```
