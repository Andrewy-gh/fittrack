package middleware

import (
	"net/http"
	"strings"
)

// Production serves public HTTPS through Fly's TLS-terminating proxy (with
// force_https enabled). Use startup configuration, never client-supplied
// Forwarded/X-Forwarded-Proto headers, to retain HSTS on its HTTP backend hop.
func SecurityHeaders(environment string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")

			// Consent URLs carry OAuth state and the PKCE challenge.
			switch r.URL.Path {
			case "/handler/fittrack/authorize", "/handler/fittrack/consent", "/settings/assistants":
				w.Header().Set("Referrer-Policy", "no-referrer")
			}

			if strings.HasPrefix(r.URL.Path, "/swagger/") {
				w.Header().Set("X-Frame-Options", "SAMEORIGIN")
			} else {
				w.Header().Set("X-Frame-Options", "DENY")
			}

			w.Header().Set("X-XSS-Protection", "1; mode=block")

			// Direct TLS retains HSTS in every environment; development HTTP does not.
			if environment == "production" || r.TLS != nil {
				w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
			}

			next.ServeHTTP(w, r)
		})
	}
}
