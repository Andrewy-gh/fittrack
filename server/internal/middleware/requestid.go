package middleware

import (
	"net/http"
	"regexp"

	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/google/uuid"
)

var correlationID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func RequestID() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Keep caller-supplied log fields short and free of query strings or headers.
			requestID := r.Header.Get("X-Request-ID")

			if !correlationID.MatchString(requestID) {
				requestID = uuid.New().String()
			}

			w.Header().Set("X-Request-ID", requestID)

			ctx := request.WithRequestID(r.Context(), requestID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}
