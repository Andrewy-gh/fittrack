package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/google/uuid"
)

func TestRequestID(t *testing.T) {
	tests := []struct {
		name              string
		clientProvidedID  string
		expectClientID    bool
		expectGeneratedID bool
	}{
		{
			name:              "no client-provided request ID - should generate",
			clientProvidedID:  "",
			expectClientID:    false,
			expectGeneratedID: true,
		},
		{
			name:              "client-provided request ID - should use it",
			clientProvidedID:  "client-request-123",
			expectClientID:    true,
			expectGeneratedID: false,
		},
		{name: "discard oversized ID", clientProvidedID: strings.Repeat("a", 65), expectGeneratedID: true},
		{name: "discard callback query", clientProvidedID: "callback?state=sensitive", expectGeneratedID: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var capturedRequestID string

			// Create a test handler that captures the request ID from context
			nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				capturedRequestID = request.GetRequestID(r.Context())
				w.WriteHeader(http.StatusOK)
			})

			// Wrap with RequestID middleware
			handler := RequestID()(nextHandler)

			// Create request
			req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
			if tt.clientProvidedID != "" {
				req.Header.Set("X-Request-ID", tt.clientProvidedID)
			}

			// Record response
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			responseID := rr.Header().Get("X-Request-ID")

			// Check if client-provided ID was used
			if tt.expectClientID {
				if responseID != tt.clientProvidedID {
					t.Errorf("X-Request-ID = %v, want %v", responseID, tt.clientProvidedID)
				}
			}

			// Check if a new UUID was generated
			if tt.expectGeneratedID {
				if _, err := uuid.Parse(responseID); err != nil {
					t.Errorf("Expected valid UUID, got %v (error: %v)", responseID, err)
				}
			}

			// Verify response header matches context value
			if responseID != capturedRequestID {
				t.Errorf("Response header ID (%v) does not match context ID (%v)", responseID, capturedRequestID)
			}
		})
	}
}
