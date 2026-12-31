// Package workouttimer delivers optional, device-local workout reminders.
// A reminder never completes a set or writes a workout measurement.
package workouttimer

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/user"
	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	pool   *pgxpool.Pool
	wake   chan struct{}
	logger *slog.Logger
	push   webpush.Options
}

func New(pool *pgxpool.Pool, logger *slog.Logger, origin, secret string) (*Service, error) {
	s := &Service{pool: pool, logger: logger, wake: make(chan struct{}, 1)}
	if secret == "" {
		return s, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(secret)
	if err != nil {
		return nil, errors.New("invalid WEB_PUSH_PRIVATE_KEY")
	}
	key, err := ecdh.P256().NewPrivateKey(raw)
	if err != nil {
		return nil, errors.New("invalid WEB_PUSH_PRIVATE_KEY")
	}
	s.push = webpush.Options{
		Subscriber: origin, VAPIDPrivateKey: secret, VAPIDPublicKey: base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		TTL: 10, Urgency: webpush.UrgencyHigh,
		HTTPClient: &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}
	return s, nil
}

func (s *Service) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workout-timer", s.key)
	mux.HandleFunc("PUT /api/workout-timer", s.update)
}

type Key struct {
	PublicKey string `json:"publicKey" validate:"required"`
}

// @Summary Get the public Web Push key for workout reminders
// @Tags workouts
// @Security StackAuth
// @Produce json
// @Success 200 {object} Key
// @Failure 401,503 {object} map[string]string
// @Router /workout-timer [get]
func (s *Service) key(w http.ResponseWriter, r *http.Request) {
	if owner, _ := user.Current(r.Context()); owner == "" {
		fail(w, 401)
		return
	}
	if s.push.VAPIDPublicKey == "" {
		fail(w, 503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(Key{s.push.VAPIDPublicKey})
}

type Command struct {
	DeviceID string `json:"deviceId" validate:"required"`
	Revision int64  `json:"revision" validate:"required"`
	Action   string `json:"action" validate:"required" enums:"schedule,cancel,hold"`
	DueAt    int64  `json:"dueAt,omitempty"`
	Kind     string `json:"kind,omitempty" enums:"carry,rest"`
	Endpoint string `json:"endpoint,omitempty"`
	Auth     string `json:"auth,omitempty"`
	P256dh   string `json:"p256dh,omitempty"`
}

type delivery struct {
	Kind         string
	Subscription webpush.Subscription
}

func (d delivery) valid() bool {
	sub := d.Subscription
	u, err := url.Parse(sub.Endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || len(sub.Endpoint) > 2048 || u.RawPath != "" || strings.Contains(u.Path, "..") {
		return false
	}
	// The browser supplies the destination. Never allow arbitrary hosts or redirects.
	switch u.Host {
	case "web.push.apple.com":
		if len(u.Path) < 10 || strings.Contains(u.Path[1:], "/") {
			return false
		}
	case "fcm.googleapis.com":
		if !strings.HasPrefix(u.Path, "/fcm/send/") && !strings.HasPrefix(u.Path, "/wp/") {
			return false
		}
	case "updates.push.services.mozilla.com":
		if !strings.HasPrefix(u.Path, "/wpush/") {
			return false
		}
	default:
		return false
	}
	auth, err := base64.RawURLEncoding.DecodeString(sub.Keys.Auth)
	if err != nil || len(auth) != 16 {
		return false
	}
	key, err := base64.RawURLEncoding.DecodeString(sub.Keys.P256dh)
	if err != nil {
		return false
	}
	_, err = ecdh.P256().NewPublicKey(key)
	return err == nil && (d.Kind == "rest" || d.Kind == "carry")
}

func fail(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": "workout reminder unavailable"})
}

// @Summary Replace, cancel or briefly hold a device's workout reminder
// @Tags workouts
// @Security StackAuth
// @Accept json
// @Param body body Command true "Timer change"
// @Success 204
// @Failure 400,401,409,500,503 {object} map[string]string
// @Router /workout-timer [put]
func (s *Service) update(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	owner, _ := user.Current(ctx)
	if owner == "" {
		fail(w, 401)
		return
	}
	var c Command
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if err != nil || json.Unmarshal(body, &c) != nil || uuid.Validate(c.DeviceID) != nil || c.Revision <= 0 {
		fail(w, 400)
		return
	}
	// A foreground handoff must atomically beat the dispatcher's claim.
	// Unlike an ordinary cancellation, a cleared row is never success.
	if c.Action == "cancel" && c.DueAt > 0 {
		tag, err := s.pool.Exec(ctx, `UPDATE workout_timer SET due_at=NULL, delivery=NULL
		WHERE user_id=$1 AND device_id=$2 AND revision=$3 AND due_at>now()
         AND due_at=$4::timestamptz + CASE WHEN delivery ? 'held' THEN interval '1 second' ELSE interval '0 seconds' END`, owner, c.DeviceID, c.Revision, time.UnixMilli(c.DueAt))
		if err != nil {
			fail(w, 500)
			return
		}
		if tag.RowsAffected() != 1 {
			fail(w, 409)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var changed int64
	switch c.Action {
	case "hold":
		// A foreground client can request one extra second to confirm playback.
		// Losing the foreground never disarms the backup.
		tag, e := s.pool.Exec(ctx, `UPDATE workout_timer SET due_at=due_at+interval '1 second',
    delivery=delivery || '{"held":true}'::jsonb
    WHERE user_id=$1 AND device_id=$2 AND revision=$3 AND due_at>now()
      AND due_at<=now()+interval '4 seconds' AND NOT (delivery ? 'held')`, owner, c.DeviceID, c.Revision)
		changed, err = tag.RowsAffected(), e
	case "schedule", "cancel":
		var when *time.Time
		var payload any
		if c.Action == "schedule" {
			if s.push.VAPIDPublicKey == "" {
				fail(w, 503)
				return
			}
			d := delivery{Kind: c.Kind, Subscription: webpush.Subscription{Endpoint: c.Endpoint, Keys: webpush.Keys{Auth: c.Auth, P256dh: c.P256dh}}}
			due := time.UnixMilli(c.DueAt)
			if left := time.Until(due); left <= 0 || left > 61*time.Minute || !d.valid() {
				fail(w, 400)
				return
			}
			when = &due
			raw, _ := json.Marshal(d)
			payload = string(raw)
		}
		// Keep the revision after cancellation or dispatch. A delayed request
		// must not resurrect the previous countdown, even if it arrived first.
		tag, e := s.pool.Exec(ctx, `INSERT INTO workout_timer(user_id,device_id,revision,due_at,delivery)
    VALUES ($1,$2,$3,$4,$5::jsonb)
    ON CONFLICT (user_id,device_id) DO UPDATE SET revision=excluded.revision,
    due_at=excluded.due_at,delivery=excluded.delivery
    WHERE workout_timer.revision < excluded.revision
       OR (workout_timer.revision = excluded.revision
           AND workout_timer.due_at IS NOT DISTINCT FROM excluded.due_at
           AND workout_timer.delivery IS NOT DISTINCT FROM excluded.delivery)`, owner, c.DeviceID, c.Revision, when, payload)
		changed, err = tag.RowsAffected(), e
	default:
		fail(w, 400)
		return
	}
	if err != nil {
		s.logger.Error("cannot save workout reminder")
		fail(w, 500)
		return
	}
	if changed == 0 {
		fail(w, 409)
		return
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
	w.WriteHeader(204)
}

const peerRescan = 4 * time.Second

// Run restores the earliest pending deadline on startup. Updates wake the
// scheduler immediately. An occasional rescan covers other processes exiting.
func (s *Service) Run(ctx context.Context) {
	if s.push.VAPIDPublicKey == "" {
		return
	}
	// Reserve capacity before claiming so no claimed delivery waits in a queue.
	slots := make(chan struct{}, 8)
	var sending sync.WaitGroup
	defer sending.Wait()
	for ctx.Err() == nil {
		select {
		case slots <- struct{}{}:
		case <-ctx.Done():
			return
		}
		wait, d, err := s.next(ctx)
		if d != nil {
			sending.Go(func() {
				defer func() { <-slots }()
				// A graceful shutdown stops claims but drains sends already claimed.
				drain, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
				defer cancel()
				s.deliver(drain, d)
			})
			continue
		}
		<-slots
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			s.logger.Warn("workout reminder scheduler unavailable")
			wait = time.Second
		}
		if wait <= 0 {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-time.After(min(wait, peerRescan)):
		}
	}
}

func (s *Service) next(ctx context.Context) (time.Duration, *delivery, error) {
	var due *time.Time
	var now time.Time
	if err := s.pool.QueryRow(ctx, "SELECT public.next_workout_timer(), now()").Scan(&due, &now); err != nil {
		return 0, nil, err
	}
	if due == nil {
		return peerRescan, nil, nil
	}
	if wait := due.Sub(now); wait > 0 {
		return wait, nil, nil
	}
	var raw []byte
	if err := s.pool.QueryRow(ctx, "SELECT public.take_workout_timer()").Scan(&raw); err != nil {
		return 0, nil, err
	}
	var d delivery
	if len(raw) == 0 {
		// A concurrent edit or dispatcher can lock the earliest due row.
		// SKIP LOCKED must not turn a miss into a tight database loop.
		return 100 * time.Millisecond, nil, nil
	}
	if json.Unmarshal(raw, &d) != nil || !d.valid() {
		return 0, nil, nil
	}
	return 0, &d, nil
}

func (s *Service) deliver(ctx context.Context, d *delivery) {
	// Claim before posting. Retrying an ambiguous provider response could
	// ring twice. Never log the subscription URL, keys or provider body.
	msg, _ := json.Marshal(map[string]string{"kind": d.Kind})
	res, err := webpush.SendNotificationWithContext(ctx, msg, &d.Subscription, &s.push)
	if err != nil {
		s.logger.Warn("workout push failed")
		return
	}
	res.Body.Close()
	if res.StatusCode/100 != 2 {
		s.logger.Warn("workout push declined", "status", res.StatusCode)
	}
}
