package aichat

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat/streamevent"
	"github.com/jackc/pgx/v5"
)

func (s *Service) PrepareMessageStream(ctx context.Context, conversationID int32, prompt string, requestID string) (*PreparedMessageStream, error) {
	if err := s.ensureAllowed(ctx); err != nil {
		return nil, err
	}

	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}

	prompt = strings.TrimSpace(prompt)
	if err := validateChatPrompt(prompt); err != nil {
		return nil, err
	}

	prepared, err := s.repo.PrepareMessageStream(ctx, conversationID, userID, prompt, s.runtime.ModelName(), requestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, newConversationNotFound(conversationID)
		}
		return nil, err
	}

	return prepared, nil
}

func (s *Service) StreamMessage(ctx context.Context, prepared *PreparedMessageStream, onChunk func(StreamChunk) error) (*StreamDone, error) {
	return s.executePreparedRun(ctx, prepared, onChunk)
}

func (s *Service) StartMessageGeneration(ctx context.Context, prepared *PreparedMessageStream) error {
	owner := newAPIRunOwner()
	now := time.Now().UTC()
	claimCtx, claimCancel := s.registerRunCancellation(context.WithoutCancel(ctx), prepared.Run.ID, owner)
	if err := s.repo.ClaimRunGeneration(claimCtx, prepared.Run, owner, now); err != nil {
		s.unregisterRunCancellation(prepared.Run.ID, owner)
		claimCancel()
		s.retireFailedStart(ctx, prepared, owner)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConversationBusy
		}
		return err
	}
	generationCtx, timeoutCancel := context.WithTimeout(claimCtx, chatGenerationTimeout)
	cancel := func() {
		timeoutCancel()
		claimCancel()
	}

	go s.runOwnedGeneration(generationCtx, prepared, owner, cancel)
	return nil
}

func (s *Service) retireFailedStart(ctx context.Context, prepared *PreparedMessageStream, owner runOwner) {
	const maxAttempts = 3
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	failedAt := time.Now().UTC()

	// A database error can leave the outcome ambiguous. The repository checks
	// the same run and owner under lock on every attempt, even after a commit.
	for attempt := 1; attempt <= maxAttempts && ctx.Err() == nil; attempt++ {
		err := s.repo.FailRunAfterStartError(ctx, prepared, owner, failedAt)
		if err == nil || errors.Is(err, pgx.ErrNoRows) {
			return
		}
		if attempt < maxAttempts {
			select {
			case <-ctx.Done():
			case <-time.After(50 * time.Millisecond << (attempt - 1)):
			}
		}
	}
	s.logger.Error("failed to clean up ai chat generation start", "conversation_id", prepared.Conversation.ID, "run_id", prepared.Run.ID, "error_present", true)
}

func (s *Service) PrepareResumeMessageStream(ctx context.Context, conversationID int32, runID int32, afterSequence int32) (*PreparedResumeStream, error) {
	if err := s.ensureFeatureAccess(ctx); err != nil {
		return nil, err
	}

	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}

	prepared, err := s.repo.PrepareResume(ctx, conversationID, runID, userID, afterSequence)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, newConversationNotFound(conversationID)
		}
		return nil, err
	}

	return prepared, nil
}

func (s *Service) ResumeMessageStream(ctx context.Context, prepared *PreparedResumeStream, onChunk func(StreamChunk) error) (*StreamDone, error) {
	currentSequence := prepared.AfterSequence
	delay := streamResumePollInterval

	for {
		state, chunks, err := s.repo.PollStream(ctx, prepared.Conversation.ID, prepared.Run.ID, prepared.Run.UserID, currentSequence)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, newConversationNotFound(prepared.Conversation.ID)
		}
		if err != nil {
			return nil, err
		}
		for _, chunk := range chunks {
			currentSequence = chunk.Sequence
			if onChunk == nil {
				continue
			}
			if err := onChunk(chunk); err != nil {
				return nil, normalizeStreamChunkError(ctx, err)
			}
		}

		if state.Status != statusStreaming {
			refreshed, err := s.repo.LoadPreparedRunForResume(ctx, prepared.Conversation.ID, prepared.Run.ID, prepared.Run.UserID, currentSequence)
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return nil, newConversationNotFound(prepared.Conversation.ID)
				}
				return nil, err
			}
			prepared = refreshed

			if status, ok := streamevent.ParseDoneStatus(prepared.Run.Status); ok {
				return &StreamDone{
					ConversationID: prepared.Conversation.ID,
					RunID:          prepared.Run.ID,
					MessageID:      prepared.AssistantMessage.ID,
					Model:          prepared.Run.Model,
					Text:           prepared.AssistantMessage.Content,
					Sequence:       prepared.LastSequence,
					WorkoutDraft:   prepared.Run.WorkoutDraft,
					Status:         status,
				}, nil
			}

			failureMessage := "failed to resume ai chat response"
			if prepared.AssistantMessage.ErrorMessage != nil {
				failureMessage = *prepared.AssistantMessage.ErrorMessage
			} else if prepared.Run.ErrorMessage != nil {
				failureMessage = *prepared.Run.ErrorMessage
			}
			return nil, errors.New(failureMessage)
		}

		if len(chunks) > 0 {
			delay = streamResumePollInterval
		}
		if newChatRunLifecycle(state, time.Now().UTC()).IsRecoverableStaleRun() {
			// Flushing deltas can outlast this snapshot's lease. Confirm
			// recovery from the advanced cursor before closing the stream.
			if len(chunks) > 0 {
				continue
			}
			return nil, ErrStreamAwaitingRecovery
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
			if len(chunks) == 0 {
				delay = min(2*delay, time.Second)
			}
		}
	}
}

func (s *Service) runOwnedGeneration(ctx context.Context, prepared *PreparedMessageStream, owner runOwner, cancel context.CancelFunc) {
	if _, err := s.executeOwnedRun(ctx, prepared, owner, cancel); err != nil {
		if errors.Is(err, context.Canceled) {
			s.logger.Info("ai chat generation canceled", "conversation_id", prepared.Conversation.ID, "run_id", prepared.Run.ID, "owner", owner.Value())
			return
		}
		s.logger.Error("failed to complete owned ai chat generation",
			"error", err,
			"conversation_id", prepared.Conversation.ID,
			"run_id", prepared.Run.ID,
			"owner", owner.Value(),
		)
	}
}

func (s *Service) executeOwnedRun(generationCtx context.Context, prepared *PreparedMessageStream, owner runOwner, cancel context.CancelFunc) (*StreamDone, error) {
	defer cancel()
	defer s.unregisterRunCancellation(prepared.Run.ID, owner)

	heartbeatDone := make(chan struct{})
	// The callback below runs only after a fenced append commits. Multiple
	// commits before the monitor wakes need only one timer reset.
	activity := make(chan struct{}, 1)
	run := *prepared.Run
	go s.heartbeatRunGeneration(generationCtx, cancel, &run, owner, activity, heartbeatDone)

	done, err := s.executePreparedRun(generationCtx, prepared, func(StreamChunk) error {
		select {
		case activity <- struct{}{}:
		default:
		}
		return nil
	})
	cancel()
	<-heartbeatDone
	return done, err
}

func (s *Service) registerRunCancellation(ctx context.Context, runID int32, owner runOwner) (context.Context, context.CancelFunc) {
	generationCtx, cancel := context.WithCancel(ctx)
	s.cancelMu.Lock()
	// Multiple attempts may register before the database decides ownership.
	if s.runCancels[runID] == nil {
		s.runCancels[runID] = make(map[runOwner]context.CancelFunc)
	}
	s.runCancels[runID][owner] = cancel
	s.cancelMu.Unlock()
	return generationCtx, cancel
}

func (s *Service) unregisterRunCancellation(runID int32, owner runOwner) {
	s.cancelMu.Lock()
	defer s.cancelMu.Unlock()
	delete(s.runCancels[runID], owner)
	if len(s.runCancels[runID]) == 0 {
		delete(s.runCancels, runID)
	}
}

// WaitForGenerations returns once no answer is being generated here. Call it
// after new requests stop. A run left over at the deadline is recovered later,
// but it may keep only part of its answer.
func (s *Service) WaitForGenerations(ctx context.Context) error {
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		s.cancelMu.Lock()
		running := len(s.runCancels)
		s.cancelMu.Unlock()
		if running == 0 {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%d ai chat generations still running: %w", running, ctx.Err())
		case <-ticker.C:
		}
	}
}

func (s *Service) cancelRegisteredRuns(runIDs ...int32) {
	s.cancelMu.Lock()
	defer s.cancelMu.Unlock()
	for _, runID := range runIDs {
		for _, cancel := range s.runCancels[runID] {
			cancel()
		}
	}
}

func (s *Service) heartbeatRunGeneration(ctx context.Context, cancel context.CancelFunc, run *ChatRun, owner runOwner, activity <-chan struct{}, done chan<- struct{}) {
	defer close(done)

	silence := time.NewTimer(generationStopPollInterval)
	defer silence.Stop()
	heartbeatTicker := time.NewTicker(generationHeartbeatInterval)
	defer heartbeatTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-activity:
			silence.Reset(generationStopPollInterval)
		case <-silence.C:
			select {
			case <-activity:
				silence.Reset(generationStopPollInterval)
				continue
			default:
			}
			silence.Reset(generationStopPollInterval)
			owned, err := s.repo.OwnsRunGeneration(context.WithoutCancel(ctx), run, owner)
			if err != nil {
				s.logger.Error("failed to check ai chat generation ownership",
					"error", err,
					"conversation_id", run.ConversationID,
					"run_id", run.ID,
					"owner", owner.Value(),
				)
				continue
			}
			if !owned {
				s.logger.Warn("ai chat generation lost ownership",
					"conversation_id", run.ConversationID,
					"run_id", run.ID,
					"owner", owner.Value(),
				)
				cancel()
				return
			}
		case now := <-heartbeatTicker.C:
			ok, err := s.repo.HeartbeatRunGeneration(context.WithoutCancel(ctx), run, owner, now.UTC())
			if err != nil {
				s.logger.Error("failed to heartbeat ai chat generation",
					"error", err,
					"conversation_id", run.ConversationID,
					"run_id", run.ID,
					"owner", owner.Value(),
				)
				continue
			}
			if !ok {
				s.logger.Warn("ai chat generation lost ownership lease",
					"conversation_id", run.ConversationID,
					"run_id", run.ID,
					"owner", owner.Value(),
				)
				cancel()
				return
			}
			silence.Reset(generationStopPollInterval)
		}
	}
}

type admittedSystemPromptKey struct{}

func (s *Service) executePreparedRun(ctx context.Context, prepared *PreparedMessageStream, onChunk func(StreamChunk) error) (*StreamDone, error) {
	traceStartedAt := time.Now()
	history := toRuntimeHistory(prepared.History)
	var partial strings.Builder
	var committed string
	persistCtx := context.WithoutCancel(ctx)

	// Trace marker: measures the whole service layer around model streaming and persistence.
	logAIChatTrace(s.logger, "service_stream_started",
		"conversation_id", prepared.Conversation.ID,
		"run_id", prepared.Run.ID,
		"message_id", prepared.AssistantMessage.ID,
		"history_messages", len(history),
	)
	firstChunkPersisted := false
	ctx, cancelProvider := context.WithCancel(ctx)
	defer cancelProvider()
	runtimeCtx := contextWithTrainingProfileSource(ctx, prepared.Conversation.ID, prepared.Run.UserMessageID)
	runtimeCtx, err := withRunDate(runtimeCtx, prepared.RequestTimezone, prepared.Run.StartedAt)
	if err != nil {
		return nil, err
	}
	runtimeCtx = context.WithValue(runtimeCtx, admittedSystemPromptKey{}, prepared.systemPrompt)
	runtimeCtx = context.WithValue(runtimeCtx, providerSelectedKey{}, func(ctx context.Context, model string) error {
		if prepared.Run.Model == model {
			return nil
		}
		return s.repo.SetRunModel(ctx, prepared, model)
	})
	batch := chunkBatch{cancel: cancelProvider, flush: func(delta string) error {
		partial.WriteString(delta)
		partialText := partial.String()
		sequence, err := s.repo.AppendStreamChunk(persistCtx, prepared, delta, partialText, time.Now().UTC())
		if prepared.Run.GenerationOwner != nil && errors.Is(err, pgx.ErrNoRows) {
			cancelProvider()
			return context.Canceled
		}
		if err != nil {
			return err
		}
		committed = partialText
		if !firstChunkPersisted {
			firstChunkPersisted = true
			// Trace marker: shows when the first model delta was persisted before SSE delivery.
			logAIChatTrace(s.logger, "first_chunk_persisted",
				"elapsed_ms", time.Since(traceStartedAt).Milliseconds(),
				"conversation_id", prepared.Conversation.ID,
				"run_id", prepared.Run.ID,
				"message_id", prepared.AssistantMessage.ID,
				"sequence", sequence,
			)
		}
		if onChunk == nil {
			return nil
		}
		if err := onChunk(StreamChunk{Delta: delta, Sequence: sequence}); err != nil {
			return normalizeStreamChunkError(ctx, err)
		}
		return nil
	}}
	done, err := s.runtime.StreamChat(runtimeCtx, prepared.Prompt, history, batch.append)
	tail, flushErr := batch.finish()
	if flushErr != nil {
		err = flushErr
	}
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return nil, context.Canceled
		}
		if failErr := s.failPreparedRun(persistCtx, prepared, committed+tail, err); failErr != nil {
			s.logger.Error("failed to persist ai chat run failure", "error", failErr, "conversation_id", prepared.Conversation.ID, "run_id", prepared.Run.ID)
		}
		return nil, err
	}
	// Trace marker: captures total runtime latency before final DB completion.
	logAIChatTrace(s.logger, "runtime_stream_finished",
		"elapsed_ms", time.Since(traceStartedAt).Milliseconds(),
		"conversation_id", prepared.Conversation.ID,
		"run_id", prepared.Run.ID,
		"message_id", prepared.AssistantMessage.ID,
		"has_workout_draft", done.WorkoutDraft != nil,
	)

	rawText := committed + tail
	text := done.Text
	switch {
	case text == "":
		text = rawText
	case text == strings.TrimSpace(rawText):
		// The message is normalized, but chunk replay preserves provider bytes.
	default:
		// A tool result can extend the stream or replace it entirely.
		suffix, extends := strings.CutPrefix(text, committed)
		tail = ""
		if extends {
			tail = suffix
		}
	}

	completeStartedAt := time.Now()
	message, run, err := s.repo.CompleteRun(persistCtx, prepared, text, tail, done.WorkoutDraft, time.Now().UTC())
	if err != nil {
		if prepared.Run.GenerationOwner != nil && errors.Is(err, pgx.ErrNoRows) {
			return nil, context.Canceled
		}
		persistErr := err
		if failErr := s.failPreparedRun(persistCtx, prepared, rawText, err); failErr != nil {
			s.logger.Error("failed to mark ai chat run failed after completion error", "error", failErr, "conversation_id", prepared.Conversation.ID, "run_id", prepared.Run.ID)
		}
		return nil, persistErr
	}
	// Trace marker: separates model latency from final persistence latency.
	logAIChatTrace(s.logger, "complete_run_finished",
		"elapsed_ms", time.Since(traceStartedAt).Milliseconds(),
		"duration_ms", time.Since(completeStartedAt).Milliseconds(),
		"conversation_id", prepared.Conversation.ID,
		"run_id", run.ID,
		"message_id", message.ID,
		"has_workout_draft", done.WorkoutDraft != nil,
	)
	prepared.AssistantMessage = message
	prepared.Run = run
	if onChunk != nil && tail != "" {
		if err := onChunk(StreamChunk{Delta: tail, Sequence: prepared.LastSequence}); err != nil {
			return nil, normalizeStreamChunkError(ctx, err)
		}
	}

	return &StreamDone{
		ConversationID: prepared.Conversation.ID,
		RunID:          run.ID,
		MessageID:      message.ID,
		Model:          run.Model,
		Text:           text,
		Sequence:       prepared.LastSequence,
		WorkoutDraft:   done.WorkoutDraft,
		ToolCalls:      done.ToolCalls,
	}, nil
}

func (s *Service) AbortPreparedMessageStream(ctx context.Context, prepared *PreparedMessageStream, failure error) error {
	if prepared == nil {
		return nil
	}
	return s.failPreparedRun(context.WithoutCancel(ctx), prepared, prepared.AssistantMessage.Content, failure)
}

func (s *Service) failPreparedRun(ctx context.Context, prepared *PreparedMessageStream, partialText string, failure error) error {
	completedAt := time.Now().UTC()
	if err := s.repo.FailRun(ctx, prepared, partialText, failure, completedAt); err != nil {
		return err
	}
	failureMessage := failure.Error()

	prepared.AssistantMessage.Status = statusFailed
	prepared.AssistantMessage.ErrorMessage = &failureMessage
	prepared.AssistantMessage.CompletedAt = &completedAt
	prepared.AssistantMessage.UpdatedAt = completedAt
	prepared.Run.Status = statusFailed
	prepared.Run.ErrorMessage = &failureMessage
	prepared.Run.CompletedAt = &completedAt
	prepared.Run.UpdatedAt = completedAt

	return nil
}

func normalizeStreamChunkError(ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return ErrStreamDisconnected
	}

	lower := strings.ToLower(err.Error())
	switch {
	case strings.Contains(lower, "broken pipe"),
		strings.Contains(lower, "connection reset"),
		strings.Contains(lower, "context canceled"),
		strings.Contains(lower, "client disconnected"),
		strings.Contains(lower, "transport is closing"),
		strings.Contains(lower, "eof"):
		return ErrStreamDisconnected
	default:
		return err
	}
}

func toRuntimeHistory(history []ChatMessage) []RuntimeChatMessage {
	messages := make([]RuntimeChatMessage, 0, len(history))
	for _, message := range history {
		isVisibleStoppedAssistant := message.Role == roleAssistant &&
			message.Status == statusStopped
		if message.Status != statusCompleted && !isVisibleStoppedAssistant {
			continue
		}
		if message.Role != roleUser && message.Role != roleAssistant {
			continue
		}
		text := strings.TrimSpace(message.Content)
		if text == "" {
			continue
		}
		messages = append(messages, RuntimeChatMessage{
			Role: message.Role,
			Text: text,
		})
	}

	return messages
}
