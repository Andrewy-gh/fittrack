# Performance Observability

Where to look when something is slow:

- **Browser:** Core Web Vitals, including INP, are sent by
  [`web-vitals.ts`](../client/src/lib/web-vitals.ts) and recorded as `web_vitals_*` metrics by
  [`internal/webvitals`](../server/internal/webvitals).
- **One request:** the `Server-Timing` response header, visible in browser DevTools, splits
  total time from database time. The `request completed` log has the same numbers and a request ID.
- **Database:** `db_query_duration_seconds` is labeled by query name. Queries over
  `DB_SLOW_QUERY_THRESHOLD_MS` also log `slow database query`.

Database time is measured by the client. It includes network time, and overlapping
queries can add up to more than the request took.

## Dashboard

Import [`performance-observability-dashboard.json`](../ops/grafana-cloud/performance-observability-dashboard.json)
in Grafana Cloud under **Dashboards → New → Import**, then choose the FitTrack metrics
source for `DS_PROMETHEUS`. Its panels contain the queries. A quiet route can look
empty until it has had more than one sample.
