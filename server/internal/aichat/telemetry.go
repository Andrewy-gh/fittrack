package aichat

import (
	"fmt"
	"strings"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

const (
	telemetryCategoryStream   = "stream"
	telemetryCategoryRecovery = "recovery"
	telemetryCategoryLoad     = "load"
	telemetryCategoryUX       = "ux"

	telemetryOutcomeCompleted                 = "completed"
	telemetryOutcomeServerError               = "server_error"
	telemetryOutcomeTransportEndedPreTerminal = "transport_ended_pre_terminal"
	telemetryOutcomeClientAborted             = "client_aborted"
	telemetryOutcomeRecoveredCompleted        = "recovered_completed"
	telemetryOutcomeRecoveredFailed           = "recovered_failed"
	telemetryOutcomeRecoveryTimeout           = "recovery_timeout"
	telemetryOutcomeRecoveryAborted           = "recovery_aborted"
	telemetryOutcomeLoadCompleted             = "load_completed"
	telemetryOutcomeLoadFailed                = "load_failed"
	telemetryOutcomeLoadAbortedStale          = "load_aborted_stale"
	telemetryOutcomeFailureToastShown         = "failure_toast_shown"
	telemetryOutcomeFailureToastSuppressed    = "failure_toast_suppressed_due_to_successful_recovery"
	telemetryStreamStagePreStart              = "pre_start"
	telemetryStreamStagePostStart             = "post_start"
	telemetryStreamStageTerminal              = "terminal"
	telemetryStageNotApplicable               = "n/a"
	telemetryCohortBeta                       = "beta"
	telemetryCohortNonBeta                    = "non_beta"
)

var (
	aiChatClientOutcomesTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name: "ai_chat_client_outcomes_total",
			Help: "Client-observed AI chat outcomes for stream, recovery, load, and UX flows.",
		},
		[]string{"category", "outcome", "stage", "cohort"},
	)

	// Count a run only after the transaction that starts or ends it commits.
	// Every started run must finish, so the two totals diverge when runs are lost.
	aiChatRunsStartedTotal = promauto.NewCounter(prometheus.CounterOpts{
		Name: "ai_chat_runs_started_total",
		Help: "AI chat runs admitted by the server.",
	})
	aiChatRunsFinishedTotal = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_chat_runs_finished_total",
		Help: "AI chat runs ended by the server, by outcome.",
	}, []string{"outcome"})

	aiChatModelAttemptsTotal = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_chat_model_attempts_total",
		Help: "Genkit model calls admitted by the AI chat request budget.",
	}, []string{"model"})
	aiChatModelAttemptsWithUsageTotal = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_chat_model_attempts_with_usage_total",
		Help: "AI chat model attempts with a positive reported token total.",
	}, []string{"model"})
	aiChatModelReportedTokensTotal = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_chat_model_reported_tokens_total",
		Help: "Tokens reported across AI chat model attempts with positive totals.",
	}, []string{"model"})

	validTelemetryOutcomes = map[string]map[string]struct{}{
		telemetryCategoryStream: {
			telemetryOutcomeCompleted:                 {},
			telemetryOutcomeServerError:               {},
			telemetryOutcomeTransportEndedPreTerminal: {},
			telemetryOutcomeClientAborted:             {},
		},
		telemetryCategoryRecovery: {
			telemetryOutcomeRecoveredCompleted: {},
			telemetryOutcomeRecoveredFailed:    {},
			telemetryOutcomeRecoveryTimeout:    {},
			telemetryOutcomeRecoveryAborted:    {},
		},
		telemetryCategoryLoad: {
			telemetryOutcomeLoadCompleted:    {},
			telemetryOutcomeLoadFailed:       {},
			telemetryOutcomeLoadAbortedStale: {},
		},
		telemetryCategoryUX: {
			telemetryOutcomeFailureToastShown:      {},
			telemetryOutcomeFailureToastSuppressed: {},
		},
	}

	validStreamStages = map[string]struct{}{
		telemetryStreamStagePreStart:  {},
		telemetryStreamStagePostStart: {},
		telemetryStreamStageTerminal:  {},
	}
)

const (
	runOutcomeCompleted = "completed"
	runOutcomeFailed    = "failed"
	runOutcomeStopped   = "stopped"
	// Interrupted runs lost their generator, usually to a restart.
	runOutcomeInterrupted = "interrupted"
)

func init() {
	// Export zeros, or increase() misses the first run after a restart.
	for _, outcome := range []string{runOutcomeCompleted, runOutcomeFailed, runOutcomeStopped, runOutcomeInterrupted} {
		aiChatRunsFinishedTotal.WithLabelValues(outcome)
	}
	for _, model := range []string{defaultModelName, lunaModel} {
		aiChatModelAttemptsTotal.WithLabelValues(model)
		aiChatModelAttemptsWithUsageTotal.WithLabelValues(model)
		aiChatModelReportedTokensTotal.WithLabelValues(model)
	}
}

func recordModelUsage(model string, tokens int64) {
	// Genkit also allocates Usage for responses without token metadata.
	if tokens <= 0 {
		return
	}
	aiChatModelAttemptsWithUsageTotal.WithLabelValues(model).Inc()
	aiChatModelReportedTokensTotal.WithLabelValues(model).Add(float64(tokens))
}

type ClientTelemetryEvent struct {
	Category string `json:"category"`
	Outcome  string `json:"outcome"`
	Stage    string `json:"stage,omitempty"`
}

func normalizeClientTelemetryEvent(event ClientTelemetryEvent) ClientTelemetryEvent {
	event.Category = strings.TrimSpace(event.Category)
	event.Outcome = strings.TrimSpace(event.Outcome)
	event.Stage = strings.TrimSpace(event.Stage)
	return event
}

func validateClientTelemetryEvent(event ClientTelemetryEvent) error {
	outcomes, ok := validTelemetryOutcomes[event.Category]
	if !ok {
		return fmt.Errorf("unsupported telemetry category %q", event.Category)
	}

	if _, ok := outcomes[event.Outcome]; !ok {
		return fmt.Errorf("unsupported telemetry outcome %q for category %q", event.Outcome, event.Category)
	}

	if event.Category == telemetryCategoryStream {
		if _, ok := validStreamStages[event.Stage]; !ok {
			return fmt.Errorf("unsupported stream telemetry stage %q", event.Stage)
		}
		return nil
	}

	if event.Stage != "" {
		return fmt.Errorf("telemetry stage is only supported for stream outcomes")
	}

	return nil
}

func recordClientTelemetry(hasFeatureAccess bool, event ClientTelemetryEvent) {
	stage := event.Stage
	if stage == "" {
		stage = telemetryStageNotApplicable
	}

	aiChatClientOutcomesTotal.WithLabelValues(
		event.Category,
		event.Outcome,
		stage,
		resolveTelemetryCohort(hasFeatureAccess),
	).Inc()
}

func resolveTelemetryCohort(hasFeatureAccess bool) string {
	if hasFeatureAccess {
		return telemetryCohortBeta
	}
	return telemetryCohortNonBeta
}
