package middleware

import (
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

var (
	// httpRequestsTotal tracks the total number of HTTP requests
	httpRequestsTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name: "http_requests_total",
			Help: "Total number of HTTP requests processed",
		},
		[]string{"method", "path", "status"},
	)

	// httpRequestDuration tracks the duration of HTTP requests in seconds
	httpRequestDuration = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "http_request_duration_seconds",
			Help:    "Duration of HTTP requests in seconds",
			Buckets: prometheus.DefBuckets, // Default buckets: 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10
		},
		[]string{"method", "path", "status"},
	)

	dbConnectionsActive = prometheus.NewDesc("db_connections_active", "Number of active database connections in use", nil, nil)
	dbConnectionsIdle   = prometheus.NewDesc("db_connections_idle", "Number of idle database connections in the pool", nil, nil)
	dbConnectionsMax    = prometheus.NewDesc("db_connections_max", "Maximum number of connections in the pool", nil, nil)
	dbAcquiresCanceled  = prometheus.NewDesc("db_acquires_canceled_total", "Pool acquires canceled by their context", nil, nil)
	dbEmptyAcquireWait  = prometheus.NewDesc("db_empty_acquire_wait_seconds_total", "Seconds successful pool acquires waited for a connection to be released or created", nil, nil)
)

// Metrics creates a middleware that tracks HTTP request metrics for Prometheus.
// It records request count, duration, method, path, and status code.
func Metrics() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()

			// Wrap the response writer to capture status code
			rw := newResponseWriter(w)

			// Process the request
			next.ServeHTTP(rw, r)

			// Record metrics after the request completes
			duration := time.Since(start).Seconds()
			status := strconv.Itoa(rw.statusCode)
			route := routeLabel(r)

			httpRequestsTotal.WithLabelValues(r.Method, route, status).Inc()
			httpRequestDuration.WithLabelValues(r.Method, route, status).Observe(duration)
		})
	}
}

// DatabaseMetrics collects one snapshot of the handler's pool per scrape.
type DatabaseMetrics struct {
	Pool *pgxpool.Pool
}

func (m DatabaseMetrics) Describe(ch chan<- *prometheus.Desc) {
	prometheus.DescribeByCollect(m, ch)
}

func (m DatabaseMetrics) Collect(ch chan<- prometheus.Metric) {
	if m.Pool == nil {
		ch <- prometheus.MustNewConstMetric(dbConnectionsActive, prometheus.GaugeValue, 0)
		ch <- prometheus.MustNewConstMetric(dbConnectionsIdle, prometheus.GaugeValue, 0)
		return
	}

	stats := m.Pool.Stat()
	ch <- prometheus.MustNewConstMetric(dbConnectionsActive, prometheus.GaugeValue, float64(stats.AcquiredConns()))
	ch <- prometheus.MustNewConstMetric(dbConnectionsIdle, prometheus.GaugeValue, float64(stats.IdleConns()))
	ch <- prometheus.MustNewConstMetric(dbConnectionsMax, prometheus.GaugeValue, float64(stats.MaxConns()))
	ch <- prometheus.MustNewConstMetric(dbAcquiresCanceled, prometheus.CounterValue, float64(stats.CanceledAcquireCount()))
	ch <- prometheus.MustNewConstMetric(dbEmptyAcquireWait, prometheus.CounterValue, stats.EmptyAcquireWaitTime().Seconds())
}
