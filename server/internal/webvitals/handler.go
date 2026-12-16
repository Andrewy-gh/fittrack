package webvitals

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math"
	"net/http"
	"strings"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

const (
	maxBodyBytes   = 4096
	maxBatchLength = 10
	maxMSValue     = 300_000.0
	maxCLSValue    = 100.0
)

var (
	webVitalsRatingTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name: "web_vitals_rating_total",
			Help: "Total client-reported Web Vitals samples by metric, rating, and normalized route.",
		},
		[]string{"metric", "rating", "route"},
	)

	webVitalsRejectedTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name: "web_vitals_rejected_total",
			Help: "Total rejected Web Vitals telemetry requests by low-cardinality reason.",
		},
		[]string{"reason"},
	)

	webVitalsLCPSeconds = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "web_vitals_lcp_seconds",
			Help:    "Client-reported Largest Contentful Paint (LCP) in seconds.",
			Buckets: []float64{0.5, 1, 1.5, 2, 2.5, 3, 4, 6, 10},
		},
		[]string{"route"},
	)

	webVitalsINPSeconds = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "web_vitals_inp_seconds",
			Help:    "Client-reported Interaction to Next Paint (INP) in seconds.",
			Buckets: []float64{0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 2},
		},
		[]string{"route"},
	)

	webVitalsCLS = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "web_vitals_cls",
			Help:    "Client-reported Cumulative Layout Shift (CLS) score.",
			Buckets: []float64{0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1},
		},
		[]string{"route"},
	)

	webVitalsFCPSeconds = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "web_vitals_fcp_seconds",
			Help:    "Client-reported First Contentful Paint (FCP) in seconds.",
			Buckets: []float64{0.3, 0.6, 1, 1.4, 1.8, 2.5, 3, 4.5, 8},
		},
		[]string{"route"},
	)

	webVitalsTTFBSeconds = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "web_vitals_ttfb_seconds",
			Help:    "Client-reported Time to First Byte (TTFB) in seconds.",
			Buckets: []float64{0.1, 0.2, 0.4, 0.6, 0.8, 1.2, 1.8, 3, 6},
		},
		[]string{"route"},
	)

	validMetrics = map[string]struct{}{
		"LCP":  {},
		"INP":  {},
		"CLS":  {},
		"FCP":  {},
		"TTFB": {},
	}

	validRatings = map[string]struct{}{
		"good":              {},
		"needs-improvement": {},
		"poor":              {},
	}

	validNavigationTypes = map[string]struct{}{
		"":                   {},
		"navigate":           {},
		"reload":             {},
		"back-forward":       {},
		"back-forward-cache": {},
		"prerender":          {},
		"restore":            {},
		"soft-navigation":    {},
	}

	// Keep in sync with normalizeWebVitalsRoute in client/src/lib/web-vitals.ts.
	allowedRoutes = map[string]struct{}{
		"/":                          {},
		"/privacy":                   {},
		"/workouts":                  {},
		"/workouts/new":              {},
		"/workouts/$workoutId":       {},
		"/workouts/$workoutId/edit":  {},
		"/exercises":                 {},
		"/exercises/$exerciseId":     {},
		"/analytics":                 {},
		"/chat":                      {},
		"/settings":                  {},
		"/settings/assistants":       {},
		"/settings/training-profile": {},
		"/handler/$":                 {},
		"/other":                     {},
	}

	errUnsupportedMetric         = errors.New("unsupported web vital metric")
	errUnsupportedRating         = errors.New("unsupported web vital rating")
	errUnsupportedNavigationType = errors.New("unsupported navigationType")
	errInvalidMetricValue        = errors.New("metric value must be a finite non-negative number")
	errCLSOutOfBounds            = errors.New("CLS value out of bounds")
	errTimingOutOfBounds         = errors.New("timing metric value out of bounds")
)

// Sample represents one browser-reported Core Web Vital observation.
type Sample struct {
	Name           string   `json:"name"`
	Value          *float64 `json:"value"`
	Rating         string   `json:"rating"`
	Route          string   `json:"route"`
	NavigationType string   `json:"navigationType,omitempty"`
}

// RecordRateLimited increments the low-cardinality rejection counter when the
// endpoint's peer rate limiter drops a beacon request.
func RecordRateLimited() {
	webVitalsRejectedTotal.WithLabelValues("rate_limited").Inc()
}

type batchPayload struct {
	Metrics []Sample `json:"metrics"`
}

// Handler ingests bounded, anonymous Core Web Vitals beacons into Prometheus.
type Handler struct {
	logger *slog.Logger
}

// NewHandler creates a Web Vitals ingestion handler.
func NewHandler(logger *slog.Logger) *Handler {
	return &Handler{logger: logger}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Check the entire bounded body, including whitespace after the JSON value.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeRejected(w, http.StatusRequestEntityTooLarge, "payload_too_large", "telemetry payload too large")
			return
		}
		writeRejected(w, http.StatusBadRequest, "invalid_json", "invalid web vitals payload")
		return
	}

	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	var payload batchPayload
	if err := dec.Decode(&payload); err != nil {
		writeRejected(w, http.StatusBadRequest, "invalid_json", "invalid web vitals payload")
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		writeRejected(w, http.StatusBadRequest, "trailing_data", "unexpected trailing data in web vitals payload")
		return
	}

	if len(payload.Metrics) == 0 || len(payload.Metrics) > maxBatchLength {
		writeRejected(w, http.StatusBadRequest, "invalid_batch_size", "metrics batch must contain between 1 and 10 items")
		return
	}

	normalized := make([]Sample, len(payload.Metrics))
	for i, sample := range payload.Metrics {
		clean, err := validateSample(sample)
		if err != nil {
			writeRejected(w, http.StatusBadRequest, "invalid_sample", err.Error())
			return
		}
		normalized[i] = clean
	}

	for _, sample := range normalized {
		recordSample(sample)
	}

	w.WriteHeader(http.StatusAccepted)
}

// writeRejected responds with a fixed-message JSON error and increments a
// low-cardinality rejection counter without emitting ERROR logs from
// unauthenticated client input.
func writeRejected(w http.ResponseWriter, status int, reason, message string) {
	webVitalsRejectedTotal.WithLabelValues(reason).Inc()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": message})
}

func validateSample(sample Sample) (Sample, error) {
	sample.Name = strings.TrimSpace(sample.Name)
	sample.Rating = strings.TrimSpace(sample.Rating)
	sample.Route = strings.TrimSpace(sample.Route)
	sample.NavigationType = strings.TrimSpace(sample.NavigationType)

	if _, ok := validMetrics[sample.Name]; !ok {
		return Sample{}, errUnsupportedMetric
	}
	if _, ok := validRatings[sample.Rating]; !ok {
		return Sample{}, errUnsupportedRating
	}
	if _, ok := validNavigationTypes[sample.NavigationType]; !ok {
		return Sample{}, errUnsupportedNavigationType
	}
	if sample.Value == nil || math.IsNaN(*sample.Value) || math.IsInf(*sample.Value, 0) || *sample.Value < 0 {
		return Sample{}, errInvalidMetricValue
	}
	if sample.Name == "CLS" {
		if *sample.Value > maxCLSValue {
			return Sample{}, errCLSOutOfBounds
		}
	} else if *sample.Value > maxMSValue {
		return Sample{}, errTimingOutOfBounds
	}

	if _, ok := allowedRoutes[sample.Route]; !ok {
		sample.Route = "/other"
	}

	return sample, nil
}

func recordSample(sample Sample) {
	webVitalsRatingTotal.WithLabelValues(sample.Name, sample.Rating, sample.Route).Inc()
	value := *sample.Value

	switch sample.Name {
	case "LCP":
		webVitalsLCPSeconds.WithLabelValues(sample.Route).Observe(value / 1000.0)
	case "INP":
		webVitalsINPSeconds.WithLabelValues(sample.Route).Observe(value / 1000.0)
	case "CLS":
		webVitalsCLS.WithLabelValues(sample.Route).Observe(value)
	case "FCP":
		webVitalsFCPSeconds.WithLabelValues(sample.Route).Observe(value / 1000.0)
	case "TTFB":
		webVitalsTTFBSeconds.WithLabelValues(sample.Route).Observe(value / 1000.0)
	}
}
