package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestMetrics_UsesNormalizedRouteLabels(t *testing.T) {
	httpRequestsTotal.Reset()
	httpRequestDuration.Reset()

	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	handler := Metrics()(nextHandler)
	req := httptest.NewRequest(http.MethodGet, "/api/workouts/123", nil)
	req.Pattern = "GET /api/workouts/{id}"
	rr := httptest.NewRecorder()

	handler.ServeHTTP(rr, req)

	if got := testutil.ToFloat64(
		httpRequestsTotal.WithLabelValues(http.MethodGet, "/api/workouts/{id}", "200"),
	); got != 1 {
		t.Fatalf("expected normalized route label counter to be 1, got %v", got)
	}

	if got := testutil.ToFloat64(
		httpRequestsTotal.WithLabelValues(http.MethodGet, "/api/workouts/123", "200"),
	); got != 0 {
		t.Fatalf("expected raw path label counter to remain 0, got %v", got)
	}
}

func TestResponseWriter_MultipleWriteHeaderCalls(t *testing.T) {
	// Test that multiple WriteHeader calls only use the first status code
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.WriteHeader(http.StatusInternalServerError) // Should be ignored
		w.Write([]byte("response"))
	})

	handler := Metrics()(nextHandler)

	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	rr := httptest.NewRecorder()

	handler.ServeHTTP(rr, req)

	// Should record the first status code (200), not the second (500)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected status code 200, got %d", rr.Code)
	}
}

func TestMetrics_PreservesFlusher(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := w.(http.Flusher); !ok {
			t.Fatal("expected wrapped response writer to preserve http.Flusher")
		}

		_, _ = w.Write([]byte("data: hello\n\n"))
		w.(http.Flusher).Flush()
	})

	handler := Metrics()(nextHandler)
	req := httptest.NewRequest(http.MethodGet, "/api/ai/chat/validate/stream", nil)
	rr := httptest.NewRecorder()

	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}
	if !rr.Flushed {
		t.Fatal("expected response recorder to be flushed")
	}
}
