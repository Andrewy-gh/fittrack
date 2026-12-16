package webvitals

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestHandler_RecordsValidBatchAndNormalizesUnknownRoute(t *testing.T) {
	webVitalsRatingTotal.Reset()
	webVitalsLCPSeconds.Reset()
	webVitalsINPSeconds.Reset()
	webVitalsCLS.Reset()
	webVitalsFCPSeconds.Reset()
	webVitalsTTFBSeconds.Reset()

	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)))
	body := `{"metrics":[
		{"name":"LCP","value":2100,"rating":"good","route":"/workouts/$workoutId","navigationType":"navigate"},
		{"name":"INP","value":180,"rating":"good","route":"/chat","navigationType":"soft-navigation"},
		{"name":"CLS","value":0,"rating":"good","route":"/workouts/999999/secret"},
		{"name":"FCP","value":1200,"rating":"good","route":"/"},
		{"name":"TTFB","value":250,"rating":"good","route":"/analytics"}
	]}`

	req := httptest.NewRequest(http.MethodPost, "/telemetry/web-vitals", strings.NewReader(body))
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusAccepted {
		t.Fatalf("status = %d, want %d; body=%s", rr.Code, http.StatusAccepted, rr.Body.String())
	}

	if got := testutil.ToFloat64(webVitalsRatingTotal.WithLabelValues("LCP", "good", "/workouts/$workoutId")); got != 1 {
		t.Fatalf("LCP rating counter = %v, want 1", got)
	}
	if got := testutil.ToFloat64(webVitalsRatingTotal.WithLabelValues("INP", "good", "/chat")); got != 1 {
		t.Fatalf("INP soft-navigation counter = %v, want 1", got)
	}
	if got := testutil.ToFloat64(webVitalsRatingTotal.WithLabelValues("CLS", "good", "/other")); got != 1 {
		t.Fatalf("unknown route should collapse to /other, got %v", got)
	}
	if got := testutil.ToFloat64(webVitalsRatingTotal.WithLabelValues("CLS", "good", "/workouts/999999/secret")); got != 0 {
		t.Fatalf("raw route label must not be recorded, got %v", got)
	}
}

func TestHandler_RejectsInvalidPayloadsWithoutEchoingOrErrorLogging(t *testing.T) {
	webVitalsRatingTotal.Reset()
	webVitalsRejectedTotal.Reset()

	var logBuf bytes.Buffer
	handler := NewHandler(slog.New(slog.NewJSONHandler(&logBuf, nil)))

	cases := []struct {
		name   string
		body   string
		status int
	}{
		{name: "empty batch", body: `{"metrics":[]}`, status: http.StatusBadRequest},
		{name: "unknown metric", body: `{"metrics":[{"name":"attacker-metric-payload","value":50,"rating":"good","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "unknown rating", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"attacker-rating-payload","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "unknown nav type", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"good","route":"/","navigationType":"attacker-nav-payload"}]}`, status: http.StatusBadRequest},
		{name: "omitted value", body: `{"metrics":[{"name":"CLS","rating":"good","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "null value", body: `{"metrics":[{"name":"CLS","value":null,"rating":"good","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "negative value", body: `{"metrics":[{"name":"LCP","value":-1,"rating":"good","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "out of bounds ms", body: `{"metrics":[{"name":"LCP","value":999999,"rating":"poor","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "out of bounds cls", body: `{"metrics":[{"name":"CLS","value":150,"rating":"poor","route":"/"}]}`, status: http.StatusBadRequest},
		{name: "unknown field", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"good","route":"/","userId":"leak"}]}`, status: http.StatusBadRequest},
		{name: "trailing json", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"good","route":"/"}]}{}`, status: http.StatusBadRequest},
		{name: "oversized trailing whitespace", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"good","route":"/"}]}` + strings.Repeat(" ", maxBodyBytes), status: http.StatusRequestEntityTooLarge},
		{name: "oversized payload", body: `{"metrics":[{"name":"LCP","value":1000,"rating":"good","route":"` + strings.Repeat("a", maxBodyBytes) + `"}]}`, status: http.StatusRequestEntityTooLarge},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/telemetry/web-vitals", strings.NewReader(tc.body))
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)
			if rr.Code != tc.status {
				t.Fatalf("status = %d, want %d; body=%s", rr.Code, tc.status, rr.Body.String())
			}
			for _, token := range []string{"attacker-metric-payload", "attacker-rating-payload", "attacker-nav-payload"} {
				if strings.Contains(rr.Body.String(), token) {
					t.Fatalf("response echoed untrusted input %q: %s", token, rr.Body.String())
				}
			}
		})
	}

	if logBuf.Len() != 0 {
		t.Fatalf("expected no error logs for invalid public beacons, got: %s", logBuf.String())
	}
	if got := testutil.CollectAndCount(webVitalsRatingTotal); got != 0 {
		t.Fatalf("expected 0 recorded samples after invalid payloads, got %d", got)
	}
	if got := testutil.ToFloat64(webVitalsRejectedTotal.WithLabelValues("invalid_sample")); got != 8 {
		t.Fatalf("expected 8 invalid_sample rejections, got %v", got)
	}
}
