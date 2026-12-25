package middleware

import (
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/ulule/limiter/v3"
	"github.com/ulule/limiter/v3/drivers/store/memory"
)

// RateLimit creates a rate limiting middleware that limits requests per user
func RateLimit(logger *slog.Logger, requestsPerMinute int64) func(http.Handler) http.Handler {
	return rateLimit(logger, requestsPerMinute, func(r *http.Request) (string, bool) { return user.Current(r.Context()) }, nil)
}

// RateLimitByPeer bounds credential lookups before a principal is available.
// It uses the socket peer unless trustFlyProxy enables Fly-Client-IP for
// public HTTP routed through Fly Proxy. IPv6 keys share a budget per /64.
func RateLimitByPeer(logger *slog.Logger, requestsPerMinute int64, trustFlyProxy bool) func(http.Handler) http.Handler {
	return rateLimit(logger, requestsPerMinute, peerHostKey(trustFlyProxy), nil)
}

// RateLimitByPeerQuiet behaves like RateLimitByPeer but responds 429 without
// emitting ERROR logs (for public best-effort endpoints such as RUM beacons).
func RateLimitByPeerQuiet(requestsPerMinute int64, trustFlyProxy bool, onExceeded func()) func(http.Handler) http.Handler {
	return rateLimit(nil, requestsPerMinute, peerHostKey(trustFlyProxy), onExceeded)
}

func peerHostKey(trustFlyProxy bool) func(*http.Request) (string, bool) {
	return func(r *http.Request) (string, bool) {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		peer, _ := netip.ParseAddr(host)
		ip := peer.Unmap()
		// Fly HTTP ingress uses IPv4 connections to the Machine. Direct
		// connections over Fly's private IPv6 network bypass the proxy.
		if trustFlyProxy && ip.Is4() && !ip.IsLoopback() {
			values := r.Header.Values("Fly-Client-IP")
			if len(values) == 1 {
				if client, err := netip.ParseAddr(values[0]); err == nil && client.Zone() == "" {
					ip = client.Unmap()
				}
			}
		}
		if ip.Is6() {
			return netip.PrefixFrom(ip, 64).Masked().String(), true
		}
		if ip.Is4() {
			return ip.String(), true
		}
		return host, true
	}
}

func rateLimit(logger *slog.Logger, requestsPerMinute int64, key func(*http.Request) (string, bool), onExceeded func()) func(http.Handler) http.Handler {
	// Create in-memory store
	store := memory.NewStore()

	// Create rate limiter with configured rate
	rate := limiter.Rate{
		Period: 1 * time.Minute,
		Limit:  requestsPerMinute,
	}

	instance := limiter.New(store, rate)

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id, ok := key(r)
			if !ok {
				next.ServeHTTP(w, r)
				return
			}

			context, err := instance.Get(r.Context(), id)
			if err != nil {
				if logger != nil {
					response.ErrorJSON(w, r, logger, http.StatusInternalServerError, "internal error", err)
				} else {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusInternalServerError)
					_, _ = w.Write([]byte(`{"message":"internal error"}`))
				}
				return
			}

			// Set rate limit headers
			w.Header().Set("X-RateLimit-Limit", strconv.FormatInt(context.Limit, 10))
			w.Header().Set("X-RateLimit-Remaining", strconv.FormatInt(context.Remaining, 10))
			w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(context.Reset, 10))

			// Check if rate limit exceeded
			if context.Reached {
				if onExceeded != nil {
					onExceeded()
				}
				// Calculate retry after duration in seconds
				retryAfter := time.Until(time.Unix(context.Reset, 0))
				retryAfterSeconds := int(retryAfter.Seconds())
				if retryAfterSeconds < 0 {
					retryAfterSeconds = 0
				}

				// Set Retry-After header before sending error response
				w.Header().Set("Retry-After", strconv.Itoa(retryAfterSeconds))

				if logger != nil {
					// Return standardized error response
					response.ErrorJSON(w, r, logger, http.StatusTooManyRequests,
						fmt.Sprintf("rate limit exceeded, retry after %d seconds", retryAfterSeconds), nil)
				} else {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusTooManyRequests)
					_, _ = fmt.Fprintf(w, `{"message":"rate limit exceeded, retry after %d seconds"}`, retryAfterSeconds)
				}
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
