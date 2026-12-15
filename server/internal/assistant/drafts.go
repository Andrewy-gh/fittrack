package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type Proposal struct {
	Focus     string             `json:"focus" validate:"required" jsonschema:"Short workout title or focus (1-256 characters)"`
	Notes     string             `json:"notes,omitempty" jsonschema:"Optional workout cues only (up to 256 characters). Omit personal context."`
	Exercises []ProposedExercise `json:"exercises" validate:"required" jsonschema:"1-20 distinct exercises in order. At most 100 total sets."`
}

type ProposedExercise struct {
	Name string        `json:"name" validate:"required" jsonschema:"Exercise name. Reuse the exact logged name when available."`
	Sets []ProposedSet `json:"sets" validate:"required" jsonschema:"1-20 sets in order. Include each set individually."`
}

type ProposedSet struct {
	Reps     int      `json:"reps" validate:"required" jsonschema:"Positive whole number of reps up to 1000"`
	WeightLb *float64 `json:"weightLb,omitempty" jsonschema:"Weight in pounds. Omit for unknown load. Never invent a weight."`
	SetType  string   `json:"setType,omitempty" enums:"warmup,working" jsonschema:"warmup or working (default working)"`
}

type Draft struct {
	ID        string    `json:"id" validate:"required"`
	Client    string    `json:"client" validate:"required"`
	CreatedAt time.Time `json:"createdAt" validate:"required"`
	Proposal  Proposal  `json:"proposal" validate:"required"`
}

func (p *Proposal) normalize() error {
	p.Focus, p.Notes = strings.TrimSpace(p.Focus), strings.TrimSpace(p.Notes)
	validText := func(s string) bool { return utf8.RuneCountInString(s) <= 256 && !strings.ContainsRune(s, 0) }
	if p.Focus == "" || !validText(p.Focus) || !validText(p.Notes) {
		return errors.New("provide a focus and limit each text field to 256 characters")
	}
	if len(p.Exercises) < 1 || len(p.Exercises) > 20 {
		return errors.New("provide 1 to 20 exercises")
	}
	names := map[string]bool{}
	total := 0
	for i := range p.Exercises {
		e := &p.Exercises[i]
		e.Name = strings.TrimSpace(e.Name)
		key := strings.ToLower(e.Name)
		if key == "" || !validText(e.Name) || names[key] {
			return errors.New("provide distinct nonempty exercise names up to 256 characters. Combine sets for repeated exercises")
		}
		names[key] = true
		total += len(e.Sets)
		if len(e.Sets) < 1 || len(e.Sets) > 20 || total > 100 {
			return errors.New("provide 1 to 20 sets per exercise and no more than 100 total")
		}
		for j := range e.Sets {
			set := &e.Sets[j]
			if set.SetType == "" {
				set.SetType = "working"
			}
			if set.SetType != "warmup" && set.SetType != "working" {
				return errors.New("setType must be warmup or working")
			}
			if set.Reps < 1 || set.Reps > 1000 {
				return errors.New("reps must be between 1 and 1000")
			}
			if w := set.WeightLb; w != nil && (math.IsNaN(*w) || *w < 0 || *w > 999999999.9) {
				return errors.New("weightLb must be nonnegative and within the workout weight limit")
			}
		}
	}
	return nil
}

func (r reader) addDraftTool(m *mcp.Server) {
	no := false
	mcp.AddTool(m, &mcp.Tool{Name: "create_workout_draft", Description: "Only when the user asks to propose or draft a workout. Put one editable proposal in FitTrack Workouts for review. Never logs a workout or overwrites an existing draft. Return the review link.", Annotations: &mcp.ToolAnnotations{DestructiveHint: &no, OpenWorldHint: &no, IdempotentHint: true}},
		func(ctx context.Context, _ *mcp.CallToolRequest, p Proposal) (*mcp.CallToolResult, any, error) {
			ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			if err := p.normalize(); err != nil {
				return nil, nil, err
			}
			id, err := r.createProposal(ctx, p)
			if err != nil {
				return nil, nil, err
			}
			return nil, data{"draftId": id, "status": "awaiting_review", "reviewUrl": r.origin + "/workouts?draft=" + id, "message": "Draft available in FitTrack. Nothing has been logged."}, nil
		})
}

var draftUnavailable = errors.New("Could not confirm the workout draft. Check FitTrack Workouts before retrying.")

func (r reader) createProposal(ctx context.Context, p Proposal) (string, error) {
	body, err := json.Marshal(p)
	if err != nil {
		return "", draftUnavailable
	}
	// Retries share a grant even after token refresh. A new grant starts fresh.
	hash := digest(r.grant.id + ":" + string(body))
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return "", draftUnavailable
	}
	defer tx.Rollback(ctx)
	// Serialize the per-account limit and retries across different assistants.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('assistant_draft:' || $1::text,0))", r.owner); err != nil {
		return "", draftUnavailable
	}
	var count int
	var id string
	err = tx.QueryRow(ctx, `SELECT count(*), coalesce(max(id::text) FILTER (WHERE client_id=$2 AND fingerprint=$3),'')
 FROM assistant_draft WHERE user_id=$1`, r.owner, r.client, hash).Scan(&count, &id)
	if err != nil {
		return "", draftUnavailable
	}
	if id != "" {
		return id, nil
	}
	if count >= 10 {
		return "", errors.New("FitTrack already has 10 proposals. Ask the user to save a proposed workout or remove an unused draft in Workouts first")
	}
	err = tx.QueryRow(ctx, `INSERT INTO assistant_draft(user_id,client_id,fingerprint,proposal)
 VALUES($1,$2,$3,$4::jsonb) RETURNING id::text`, r.owner, r.client, hash, string(body)).Scan(&id)
	if err != nil || tx.Commit(ctx) != nil {
		return "", draftUnavailable
	}
	return id, nil
}

// @Summary List workout proposals for the signed-in account
// @Tags assistants
// @Security StackAuth
// @Produce json
// @Success 200 {array} Draft
// @Failure 401,500 {object} map[string]string
// @Router /assistant-drafts [get]
func (s *server) drafts(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	rows, err := s.pool.Query(r.Context(), `SELECT id::text, client_id, created_at, proposal FROM assistant_draft
 WHERE user_id=$1 ORDER BY created_at DESC, id`, owner)
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	drafts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Draft])
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	if drafts == nil {
		drafts = []Draft{}
	}
	send(w, 200, drafts)
}

// @Summary Remove a workout proposal without changing workout history
// @Tags assistants
// @Security StackAuth
// @Param id path string true "Proposal ID"
// @Success 204
// @Failure 401,500 {object} map[string]string
// @Router /assistant-drafts/{id} [delete]
func (s *server) removeDraft(w http.ResponseWriter, r *http.Request) {
	owner, _ := user.Current(r.Context())
	if owner == "" {
		fail(w, 401, "unauthorized")
		return
	}
	_, err := s.pool.Exec(r.Context(), `DELETE FROM assistant_draft WHERE user_id=$1 AND id::text=$2`, owner, r.PathValue("id"))
	if err != nil {
		fail(w, 500, "server_error")
		return
	}
	w.WriteHeader(204)
}
