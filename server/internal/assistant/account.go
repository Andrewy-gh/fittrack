package assistant

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

type Connection struct {
	ID                string     `json:"id"`
	Client            string     `json:"client"`
	Pending           bool       `json:"pending"`
	CanManage         bool       `json:"canManage"`
	PermissionVersion int        `json:"permissionVersion" validate:"required"`
	Scope             string     `json:"scope"`
	LastUsed          *time.Time `json:"lastUsed"`
	Expires           time.Time  `json:"expires"`
}
type Connections struct {
	Endpoint    string            `json:"endpoint"`
	Clients     map[string]string `json:"clients"`
	Connections []Connection      `json:"connections"`
}

// @Summary List connected assistants and approved callbacks
// @Tags assistants
// @Security StackAuth
// @Produce json
// @Success 200 {object} Connections
// @Failure 401,500 {object} map[string]string
// @Router /assistants [get]
func (s *server) connections(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	out := Connections{Clients: s.clients, Connections: []Connection{}}
	if len(s.clients) > 0 {
		out.Endpoint = s.origin + "/mcp"
	}
	rows, err := s.pool.Query(r.Context(), `SELECT id::text,client_id,scope,last_used,expires_at,code_hash IS NOT NULL,permission_version,
 CASE WHEN refresh_hash IS NOT NULL THEN redirect_uri ELSE '' END FROM assistant_grant
 WHERE user_id=$1 AND expires_at>now() ORDER BY expires_at DESC`, owner)
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	defer rows.Close()
	for rows.Next() {
		var c Connection
		var callback string
		if rows.Scan(&c.ID, &c.Client, &c.Scope, &c.LastUsed, &c.Expires, &c.Pending, &c.PermissionVersion, &callback) != nil {
			fail(w, 500, "server_error")
			return
		}
		c.CanManage = !c.Pending && callback != "" && s.clients[c.Client] == callback
		out.Connections = append(out.Connections, c)
	}
	if rows.Err() != nil {
		fail(w, 500, "server_error")
		return
	}
	send(w, 200, out)
}

type PermissionChange struct {
	Client          string `json:"client" validate:"required"`
	ExpectedVersion int    `json:"expectedVersion" validate:"required,min=1"`
	Scope           string `json:"scope" validate:"required"`
}

// @Summary Replace permissions for one active assistant connection
// @Tags assistants
// @Security StackAuth
// @Accept json
// @Produce json
// @Param id path string true "Connection ID"
// @Param change body PermissionChange true "Current and newly approved permissions"
// @Success 204
// @Failure 400,401,409,500 {object} map[string]string
// @Router /assistants/{id}/permissions [put]
func (s *server) updatePermissions(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	var change PermissionChange
	if !decode(w, r, &change) {
		return
	}
	if !validScope(change.Scope, true) || change.ExpectedVersion < 1 || change.Client == "" {
		fail(w, 400, "invalid_permissions")
		return
	}
	callback, registered := s.clients[change.Client]
	if !registered {
		fail(w, 409, "connection_changed")
		return
	}
	// Only the signed-in owner can change consent. Check the reviewed connection
	// and revision atomically even if two edits restored the original scope.
	result, err := s.pool.Exec(r.Context(), `UPDATE assistant_grant SET scope=$6, permission_version=permission_version+1
 WHERE user_id=$1 AND id::text=$2 AND client_id=$3 AND redirect_uri=$4
 AND permission_version=$5 AND code_hash IS NULL AND expires_at>now() AND refresh_hash IS NOT NULL`,
		owner, r.PathValue("id"), change.Client, callback, change.ExpectedVersion, change.Scope)
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	if result.RowsAffected() != 1 {
		fail(w, 409, "connection_changed")
		return
	}
	w.WriteHeader(204)
}

// @Summary Revoke one assistant connection
// @Tags assistants
// @Security StackAuth
// @Param id path string true "Connection ID"
// @Success 204
// @Failure 401,500 {object} map[string]string
// @Router /assistants/{id} [delete]
func (s *server) disconnect(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	_, err := s.pool.Exec(r.Context(), `DELETE FROM assistant_grant WHERE user_id=$1 AND id::text=$2`, owner, r.PathValue("id"))
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	w.WriteHeader(204)
}

type Target struct {
	ExerciseID int32     `json:"exerciseId"`
	Name       string    `json:"name"`
	Weight     *float64  `json:"weight,omitempty"`
	Unit       string    `json:"unit"`
	Reps       *int32    `json:"reps,omitempty"`
	Frequency  *int32    `json:"frequency,omitempty"`
	Version    int32     `json:"version"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

func (t Target) active() bool { return t.Weight != nil || t.Reps != nil || t.Frequency != nil }
func (s *server) targets(ctx context.Context, activeOnly bool) ([]Target, error) {
	owner, _ := user.Current(ctx)
	rows, err := s.pool.Query(ctx, `SELECT t.exercise_id,e.name,t.weight,t.unit,t.reps,t.frequency,t.version,t.updated_at
 FROM exercise_target t JOIN exercise e ON e.id=t.exercise_id AND e.user_id=t.user_id
 WHERE t.user_id=$1 ORDER BY t.exercise_id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Target{}
	for rows.Next() {
		var t Target
		if err := rows.Scan(&t.ExerciseID, &t.Name, &t.Weight, &t.Unit, &t.Reps, &t.Frequency, &t.Version, &t.UpdatedAt); err != nil {
			return nil, err
		}
		if !activeOnly || t.active() {
			result = append(result, t)
		}
	}
	return result, rows.Err()
}

// @Summary Read account exercise targets including cleared versions
// @Tags exercises
// @Security StackAuth
// @Produce json
// @Success 200 {array} Target
// @Failure 401,500 {object} map[string]string
// @Router /exercise-targets [get]
func (s *server) listTargets(w http.ResponseWriter, r *http.Request) {
	if owner, _ := user.Current(r.Context()); owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	data, err := s.targets(r.Context(), false)
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	send(w, 200, data)
}

// @Summary Save an exercise target if its version still matches
// @Tags exercises
// @Security StackAuth
// @Accept json
// @Produce json
// @Param id path int true "Exercise ID"
// @Param target body Target true "Version 0 creates. Clear by omitting weight, reps and frequency."
// @Success 200 {object} Target
// @Failure 400,401,409,500 {object} map[string]string
// @Router /exercise-targets/{id} [put]
func (s *server) saveTarget(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	var t Target
	if !decode(w, r, &t) {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 32)
	if err != nil || id <= 0 || t.Version < 0 || (t.Unit != "kg" && t.Unit != "lb") || t.Weight != nil && (*t.Weight < 0 || *t.Weight > 1e6) || t.Reps != nil && (*t.Reps < 0 || *t.Reps > 1e6) || t.Frequency != nil && (*t.Frequency < 0 || *t.Frequency > 1e6) {
		fail(w, 400, "invalid_target")
		return
	}
	t.ExerciseID = int32(id)
	// A cleared row retains its version so an offline editor cannot revive it.
	err = s.pool.QueryRow(r.Context(), `WITH owned AS (SELECT id,name FROM exercise WHERE id=$2 AND user_id=$1),
 saved AS (INSERT INTO exercise_target(user_id,exercise_id,weight,unit,reps,frequency)
 SELECT $1,id,$3,$4,$5,$6 FROM owned WHERE $7::int=0 OR EXISTS (
 SELECT 1 FROM exercise_target WHERE user_id=$1 AND exercise_id=$2 AND version=$7)
 ON CONFLICT(user_id,exercise_id) DO UPDATE SET weight=$3,unit=$4,reps=$5,frequency=$6,
 version=exercise_target.version+1,updated_at=now() WHERE exercise_target.version=$7 RETURNING version,updated_at)
 SELECT owned.name,saved.version,saved.updated_at FROM owned CROSS JOIN saved`, owner, t.ExerciseID, t.Weight, t.Unit, t.Reps, t.Frequency, t.Version).Scan(&t.Name, &t.Version, &t.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 409, "target_changed")
		return
	}
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	send(w, 200, t)
}
