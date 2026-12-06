import {
  deleteAiConversations,
  deleteAiConversationsById,
  getAiConversations,
  getAiConversationsById,
  postAiChatTelemetry,
  postAiChatTelemetryBatch,
  postAiConversations,
  postAiConversationsByIdLatestWorkoutDraftSave,
  postAiConversationsByIdMessagesRecover,
} from "@/client";
import type { ApiError } from "@/lib/errors";
import type {
  RecommendationSnapshot,
  WorkoutExerciseInput,
  WorkoutSetInput,
} from "@/client";
import * as v from "valibot";
import { recommendationSnapshotSchema } from "@/features/workouts/utils/recommendation-context";
import { applyLocalDevAuthHeader } from "@/lib/local-dev-auth";
import { stackClientApp } from "@/stack";
import {
  chatRequestPrincipal,
  handleChatSessionExpiry,
  type ChatRequestPrincipal,
} from "@/lib/api/chat-session-expiry";

const BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

export type AIChatConversation = {
  id: number;
  title?: string;
  latest_workout_draft?: AIWorkoutDraft;
  latest_workout_draft_status?: AIWorkoutDraftStatus;
  created_at: string;
  updated_at: string;
  last_message_at?: string;
};

export type AIChatConversationSummary = Pick<
  AIChatConversation,
  "id" | "title" | "created_at" | "updated_at" | "last_message_at"
>;

export type AIWorkoutDraftStatus = {
  source_run_id?: number;
  is_saved: boolean;
  saved_workout_id?: number;
  saved_at?: string;
};

export type AIChatMessage = {
  id: number;
  conversation_id: number;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "completed" | "failed" | "stopped";
  error_message?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
};

export type AIChatActiveRun = {
  id: number;
  assistant_message_id: number;
  status: "streaming" | "completed" | "failed" | "stopped";
  latest_sequence: number;
};

export type AIChatConversationDetail = {
  conversation: AIChatConversation;
  messages: AIChatMessage[];
  active_run?: AIChatActiveRun;
};

/** Persisted activity observed in a detail response, which is not an atomic snapshot. */
export type ChatConversationActivity =
  | {
      readonly kind: "message";
      readonly conversationId: number;
      readonly assistantMessageId: number;
    }
  | {
      readonly kind: "run";
      readonly conversationId: number;
      readonly runId: number;
      readonly assistantMessageId: number | null;
    }
  | { readonly kind: "settled" };

/** A run takes precedence over orphan messages; both must be absent to observe settlement. */
export function classifyChatConversation(
  detail: AIChatConversationDetail,
): ChatConversationActivity {
  const conversationId = detail.conversation.id;
  if (detail.active_run) {
    return {
      kind: "run",
      conversationId,
      runId: detail.active_run.id,
      assistantMessageId: detail.active_run.assistant_message_id,
    };
  }
  const message = detail.messages.find(
    (candidate) => candidate.status === "streaming",
  );
  return message
    ? { kind: "message", conversationId, assistantMessageId: message.id }
    : { kind: "settled" };
}

export type AIChatRecoveryResponse = {
  conversation_id: number;
  run_id?: number;
  status: "queued" | "not_needed";
};

export type AIChatStopResponse = {
  conversation_id: number;
  run_id: number;
  message_id: number;
  status: "stopped" | "completed" | "failed";
  text: string;
  sequence: number;
};

export async function stopAIChatRun(
  conversationId: number,
  runId: number,
): Promise<AIChatStopResponse> {
  const auth = await getChatRequestAuth();
  const response = await fetch(
    `${BASE_URL}/ai/conversations/${conversationId}/runs/${runId}/stop`,
    { method: "POST", headers: auth.headers },
  );
  if (!response.ok) throw await readApiError(response, auth.principal);
  const body: unknown = await response.json();
  return parseAIChatStopResponse(body);
}

export type AISaveLatestWorkoutDraftResponse = {
  conversation: AIChatConversation;
  workout_id?: number;
};

// Parsed chat drafts share the workout request shape. The chat parser narrows
// the generated nullable weight and open string set type at the wire boundary.
export type AIWorkoutSetInput = Omit<WorkoutSetInput, "setType" | "weight"> & {
  setType: "warmup" | "working";
  weight?: NonNullable<WorkoutSetInput["weight"]>;
};

type AIWorkoutExerciseInput = Omit<WorkoutExerciseInput, "sets"> & {
  sets: AIWorkoutSetInput[];
};

export type AIWorkoutDraft = {
  recommendations?: RecommendationSnapshot[];
  unsupportedRecommendations?: true;
  date: string;
  notes?: string;
  workoutFocus?: string;
  exercises: AIWorkoutExerciseInput[];
};

type AIChatStreamEventContext = {
  request_id?: string;
  conversation_id?: number;
  run_id?: number;
  message_id?: number;
  model?: string;
  sequence?: number;
};

export type AIChatStreamStartEvent = {
  type: "start";
} & AIChatStreamEventContext;

export type AIChatStreamDeltaEvent = {
  type: "delta";
  delta: string;
} & AIChatStreamEventContext;

export type AIChatStreamDoneEvent = {
  type: "done";
  text: string;
  status?: "completed" | "stopped";
  workout_draft?: AIWorkoutDraft;
} & AIChatStreamEventContext;

export type AIChatStreamErrorEvent = {
  type: "error";
  message: string;
} & AIChatStreamEventContext;

export type AIChatStreamEvent =
  | AIChatStreamStartEvent
  | AIChatStreamDeltaEvent
  | AIChatStreamDoneEvent
  | AIChatStreamErrorEvent;

export type AIChatStreamResult = {
  doneEvent?: AIChatStreamDoneEvent | AIChatStreamErrorEvent;
  endedWithError: boolean;
};

export type AIChatTelemetryCategory = "stream" | "recovery" | "load" | "ux";

export type AIChatTelemetryStage = "pre_start" | "post_start" | "terminal";

export type AIChatTelemetryEvent = {
  category: AIChatTelemetryCategory;
  outcome:
    | "completed"
    | "server_error"
    | "transport_ended_pre_terminal"
    | "client_aborted"
    | "recovered_completed"
    | "recovered_failed"
    | "recovery_timeout"
    | "recovery_aborted"
    | "load_completed"
    | "load_failed"
    | "load_aborted_stale"
    | "failure_toast_shown"
    | "failure_toast_suppressed_due_to_successful_recovery";
  stage?: AIChatTelemetryStage;
};

type ParsedSSEChunk = {
  event: AIChatStreamEvent;
  id?: string;
};

type UnknownRecord = Record<string, unknown>;

type StreamHandlers = {
  onStart?: (event: AIChatStreamStartEvent) => void;
  onDelta?: (event: AIChatStreamDeltaEvent) => void;
  onDone?: (event: AIChatStreamDoneEvent) => void;
  onErrorEvent?: (event: AIChatStreamErrorEvent) => void;
  signal?: AbortSignal;
};

type ConversationPollOptions = {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  onStreaming?: (detail: AIChatConversationDetail) => Promise<void> | void;
};

type ConversationRequestOptions = {
  signal?: AbortSignal;
};

type ConversationRecoveryOptions = {
  signal?: AbortSignal;
};

const defaultConversationPollIntervalMs = 1000;
// Allow a stale queued run (90s) to be recovered and generated (75s),
// with a little headroom for polling and persistence. Queue delays can exceed it.
const defaultConversationPollTimeoutMs = 180000;

async function getChatRequestAuth(): Promise<{
  headers: Headers;
  principal: ChatRequestPrincipal | null;
}> {
  const headers = new Headers();
  const user = await stackClientApp?.getUser();
  if (user) {
    const { accessToken } = await user.getAuthJson();
    if (accessToken) {
      headers.set("x-stack-access-token", accessToken);
      return { headers, principal: chatRequestPrincipal(user) };
    }
  }
  return { headers: applyLocalDevAuthHeader(headers), principal: null };
}

async function readApiError(
  response: Response,
  principal: ChatRequestPrincipal | null,
): Promise<ApiError> {
  const fallbackMessage = `${response.status} ${response.statusText}`;

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { message: fallbackMessage };
  }

  if (response.status === 401) handleChatSessionExpiry(principal);
  return parseApiError(body, fallbackMessage);
}

export async function createAIChatConversation(): Promise<AIChatConversation> {
  const response = await postAiConversations({
    throwOnError: true,
  });

  return parseAIChatConversation(response.data);
}

export async function listAIChatConversations(
  options: ConversationRequestOptions = {},
): Promise<AIChatConversationSummary[]> {
  const response = await getAiConversations({
    signal: options.signal,
    throwOnError: true,
  });

  return parseAIChatConversationList(response.data);
}

export type AIChatDeleteError = ApiError & { status: number };

export async function deleteAIChatConversation(
  conversationId: number,
): Promise<void> {
  const response = await deleteAiConversationsById({
    path: { id: conversationId },
  });

  if (response.error) {
    throw createAIChatDeleteError(
      response.error,
      response.response?.status ?? 0,
    );
  }
}

export async function deleteAllAIChatHistory(): Promise<void> {
  const response = await deleteAiConversations();

  if (response.error) {
    throw createAIChatDeleteError(
      response.error,
      response.response?.status ?? 0,
    );
  }
}

export async function reportAIChatTelemetry(
  event: AIChatTelemetryEvent,
  related?: AIChatTelemetryEvent,
): Promise<void> {
  if (related) {
    await postAiChatTelemetryBatch({
      body: [event, related],
      keepalive: true,
      throwOnError: true,
    });
    return;
  }
  await postAiChatTelemetry({
    body: event,
    keepalive: true,
    throwOnError: true,
  });
}

export async function getAIChatConversation(
  conversationId: number,
  options: ConversationRequestOptions = {},
): Promise<AIChatConversationDetail> {
  const response = await getAiConversationsById({
    path: { id: conversationId },
    signal: options.signal,
    throwOnError: true,
  });

  return parseAIChatConversationDetail(response.data);
}

export async function requestAIChatMessageRecovery(
  conversationId: number,
  options: ConversationRecoveryOptions = {},
): Promise<AIChatRecoveryResponse> {
  const response = await postAiConversationsByIdMessagesRecover({
    path: { id: conversationId },
    signal: options.signal,
    throwOnError: true,
  });

  return parseAIChatRecoveryResponse(response.data);
}

export async function saveAIChatLatestWorkoutDraft(
  conversationId: number,
  options: ConversationRequestOptions & { sourceRunId?: number } = {},
): Promise<AIChatConversation> {
  const response = await postAiConversationsByIdLatestWorkoutDraftSave({
    path: { id: conversationId },
    query: { sourceRunId: options.sourceRunId },
    signal: options.signal,
    throwOnError: true,
  });

  return parseAISaveLatestWorkoutDraftResponse(response.data).conversation;
}

export async function streamAIChatMessage(
  conversationId: number,
  prompt: string,
  handlers: StreamHandlers = {},
): Promise<AIChatStreamResult> {
  const auth = await getChatRequestAuth();
  auth.headers.set("Content-Type", "application/json");
  const response = await fetch(
    `${BASE_URL}/ai/conversations/${conversationId}/messages/stream`,
    {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        prompt,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      }),
      signal: handlers.signal,
    },
  );

  if (!response.ok) {
    throw await readApiError(response, auth.principal);
  }

  return readAIChatStreamResponse(response, handlers);
}

export async function resumeAIChatMessageStream(
  conversationId: number,
  runId: number,
  afterSequence: number,
  handlers: StreamHandlers = {},
): Promise<AIChatStreamResult> {
  const query = new URLSearchParams({
    runId: String(runId),
    afterSequence: String(afterSequence),
  });
  const auth = await getChatRequestAuth();
  const response = await fetch(
    `${BASE_URL}/ai/conversations/${conversationId}/messages/stream/resume?${query.toString()}`,
    {
      method: "GET",
      headers: auth.headers,
      signal: handlers.signal,
    },
  );

  if (!response.ok) {
    throw await readApiError(response, auth.principal);
  }

  return readAIChatStreamResponse(response, handlers);
}

async function readAIChatStreamResponse(
  response: Response,
  handlers: StreamHandlers,
): Promise<AIChatStreamResult> {
  if (!response.body) {
    throw new Error("No body in SSE response");
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let lastEventId = "";
  let sawTerminalEvent = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      buffer += value;
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";

      for (const chunk of chunks) {
        const parsed = parseSSEChunk(chunk);
        if (!parsed) {
          continue;
        }
        if (parsed.id && parsed.id === lastEventId) {
          continue;
        }
        lastEventId = parsed.id ?? lastEventId;

        const event = parsed.event;

        switch (event.type) {
          case "start":
            handlers.onStart?.(event);
            break;
          case "delta":
            handlers.onDelta?.(event);
            break;
          case "done":
            sawTerminalEvent = true;
            handlers.onDone?.(event);
            return { doneEvent: event, endedWithError: false };
          case "error":
            sawTerminalEvent = true;
            handlers.onErrorEvent?.(event);
            return { doneEvent: event, endedWithError: true };
          default:
            return casesHandled(event);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!sawTerminalEvent) {
    throw new Error("AI chat stream ended before a terminal event");
  }

  return { endedWithError: false };
}

export async function pollAIChatConversationUntilSettled(
  conversationId: number,
  options: ConversationPollOptions = {},
): Promise<AIChatConversationDetail> {
  const intervalMs = options.intervalMs ?? defaultConversationPollIntervalMs;
  const timeoutMs = options.timeoutMs ?? defaultConversationPollTimeoutMs;
  const deadline = Date.now() + timeoutMs;

  while (true) {
    throwIfAborted(options.signal);
    const detail = await getAIChatConversation(conversationId, {
      signal: options.signal,
    });
    throwIfAborted(options.signal);
    if (classifyChatConversation(detail).kind === "settled") {
      return detail;
    }
    await options.onStreaming?.(detail);
    throwIfAborted(options.signal);
    if (Date.now() >= deadline) {
      throw new Error(
        "AI chat recovery timed out while waiting for persisted conversation state",
      );
    }
    await delay(intervalMs, options.signal);
  }
}

function parseApiError(value: unknown, fallbackMessage: string): ApiError {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("message" in value) ||
    typeof value.message !== "string"
  ) {
    return { message: fallbackMessage };
  }

  if ("request_id" in value && typeof value.request_id === "string") {
    return {
      message: value.message,
      request_id: value.request_id,
    };
  }

  return { message: value.message };
}

function createAIChatDeleteError(
  error: unknown,
  status: number,
): AIChatDeleteError {
  return {
    ...parseApiError(error, `AI chat deletion failed with status ${status}`),
    status,
  };
}

function parseAIChatStopResponse(value: unknown): AIChatStopResponse {
  const response = parseRecord(value, "AI chat stop response");
  const status = parseRequiredString(response, "status");
  if (status !== "stopped" && status !== "completed" && status !== "failed") {
    throw new Error("AI chat stop response status is invalid");
  }

  return {
    conversation_id: parseRequiredNumber(response, "conversation_id"),
    run_id: parseRequiredNumber(response, "run_id"),
    message_id: parseRequiredNumber(response, "message_id"),
    status,
    text: parseRequiredString(response, "text"),
    sequence: parseRequiredNumber(response, "sequence"),
  };
}

function parseAIChatConversation(value: unknown): AIChatConversation {
  const conversation = parseRecord(value, "AI chat conversation");
  const workoutDraft = parseOptionalWorkoutDraft(
    conversation.latest_workout_draft,
  );
  const workoutDraftStatus = parseOptionalWorkoutDraftStatus(
    conversation.latest_workout_draft_status,
  );

  const parsed: AIChatConversation = {
    id: parseRequiredNumber(conversation, "id"),
    ...parseOptionalStringProperty(conversation, "title"),
    created_at: parseRequiredString(conversation, "created_at"),
    updated_at: parseRequiredString(conversation, "updated_at"),
    ...parseOptionalStringProperty(conversation, "last_message_at"),
  };
  if (workoutDraft !== undefined) {
    parsed.latest_workout_draft = workoutDraft;
  }
  if (workoutDraftStatus !== undefined) {
    parsed.latest_workout_draft_status = workoutDraftStatus;
  }

  return parsed;
}

function parseOptionalWorkoutDraftStatus(
  value: unknown,
): AIWorkoutDraftStatus | undefined {
  if (value === undefined) {
    return undefined;
  }

  const status = parseRecord(value, "AI chat workout draft status");
  return {
    ...parseOptionalNumberProperty(status, "source_run_id"),
    is_saved: parseRequiredBoolean(status, "is_saved"),
    ...parseOptionalNumberProperty(status, "saved_workout_id"),
    ...parseOptionalStringProperty(status, "saved_at"),
  };
}

function parseAIChatConversationList(
  value: unknown,
): AIChatConversationSummary[] {
  if (!Array.isArray(value)) {
    throw new Error("AI chat conversation list must be an array");
  }

  return value.map((conversation) => parseAIChatConversation(conversation));
}

function parseAIChatConversationDetail(
  value: unknown,
): AIChatConversationDetail {
  const detail = parseRecord(value, "AI chat conversation detail");
  if (!Array.isArray(detail.messages)) {
    throw new Error("AI chat conversation detail messages must be an array");
  }

  const activeRun =
    detail.active_run === undefined
      ? undefined
      : parseAIChatActiveRun(detail.active_run);

  const parsed: AIChatConversationDetail = {
    conversation: parseAIChatConversation(detail.conversation),
    messages: detail.messages.map((message) => parseAIChatMessage(message)),
  };
  if (activeRun !== undefined) {
    parsed.active_run = activeRun;
  }

  return parsed;
}

function parseAIChatActiveRun(value: unknown): AIChatActiveRun {
  const activeRun = parseRecord(value, "AI chat active run");
  const status = parseRequiredString(activeRun, "status");
  if (
    status !== "streaming" &&
    status !== "completed" &&
    status !== "failed" &&
    status !== "stopped"
  ) {
    throw new Error("AI chat active run status is invalid");
  }

  return {
    id: parseRequiredNumber(activeRun, "id"),
    assistant_message_id: parseRequiredNumber(
      activeRun,
      "assistant_message_id",
    ),
    status,
    latest_sequence: parseRequiredNumber(activeRun, "latest_sequence"),
  };
}

function parseAIChatMessage(value: unknown): AIChatMessage {
  const message = parseRecord(value, "AI chat message");
  const role = parseRequiredString(message, "role");
  if (role !== "user" && role !== "assistant") {
    throw new Error("AI chat message role is invalid");
  }
  const status = parseRequiredString(message, "status");
  if (
    status !== "streaming" &&
    status !== "completed" &&
    status !== "failed" &&
    status !== "stopped"
  ) {
    throw new Error("AI chat message status is invalid");
  }

  return {
    id: parseRequiredNumber(message, "id"),
    conversation_id: parseRequiredNumber(message, "conversation_id"),
    role,
    content: parseRequiredString(message, "content"),
    status,
    ...parseOptionalStringProperty(message, "error_message"),
    created_at: parseRequiredString(message, "created_at"),
    updated_at: parseRequiredString(message, "updated_at"),
    ...parseOptionalStringProperty(message, "completed_at"),
  };
}

function parseAIChatRecoveryResponse(value: unknown): AIChatRecoveryResponse {
  const response = parseRecord(value, "AI chat recovery response");
  const status = parseRequiredString(response, "status");
  if (status !== "queued" && status !== "not_needed") {
    throw new Error("AI chat recovery response status is invalid");
  }

  return {
    conversation_id: parseRequiredNumber(response, "conversation_id"),
    ...parseOptionalNumberProperty(response, "run_id"),
    status,
  };
}

function parseAISaveLatestWorkoutDraftResponse(
  value: unknown,
): AISaveLatestWorkoutDraftResponse {
  const response = parseRecord(value, "AI chat saved workout draft response");
  return {
    conversation: parseAIChatConversation(response.conversation),
    ...(response.already_logged === true
      ? parseOptionalNumberProperty(response, "workout_id")
      : { workout_id: parseRequiredNumber(response, "workout_id") }),
  };
}

function parseSSEChunk(chunk: string): ParsedSSEChunk | null {
  const lines = chunk.split("\n");
  const dataLines: string[] = [];
  let id = "";

  for (const line of lines) {
    if (line.startsWith("id:")) {
      id = line.replace(/^id:\s*/, "").trim();
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.replace(/^data:\s*/, ""));
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event: parseAIChatStreamEvent(dataLines.join("\n")),
    id,
  };
}

function parseAIChatStreamEvent(rawEventJson: string): AIChatStreamEvent {
  let rawEvent: unknown;
  try {
    rawEvent = JSON.parse(rawEventJson);
  } catch {
    throw new Error("Invalid AI chat stream event JSON");
  }

  const event = parseRecord(rawEvent, "AI chat stream event");
  const type = parseRequiredString(event, "type");
  switch (type) {
    case "start":
      return { type, ...parseStreamEventContext(event) };
    case "delta":
      return {
        type,
        delta: parseRequiredString(event, "delta"),
        ...parseStreamEventSequence(event),
      };
    case "done": {
      const doneEvent: AIChatStreamDoneEvent = {
        type,
        text: parseOptionalStringValue(event, "text") ?? "",
        ...parseDoneEventContext(event),
      };
      const status = parseOptionalStringValue(event, "status");
      if (status === "completed" || status === "stopped") {
        doneEvent.status = status;
      }

      const workoutDraft = parseOptionalWorkoutDraft(event.workout_draft);
      if (workoutDraft !== undefined) {
        doneEvent.workout_draft = workoutDraft;
      }
      return doneEvent;
    }
    case "error":
      return {
        type,
        message: parseRequiredString(event, "message"),
        ...parseErrorEventContext(event),
      };
    default:
      throw new Error(`Unknown AI chat stream event type: ${type}`);
  }
}

function parseStreamEventContext(
  event: UnknownRecord,
): AIChatStreamEventContext {
  return {
    ...parseStreamEventIdentity(event),
    ...parseOptionalStringProperty(event, "request_id"),
    ...parseOptionalStringProperty(event, "model"),
    ...parseStreamEventSequence(event),
  };
}

function parseDoneEventContext(
  event: UnknownRecord,
): Omit<AIChatStreamEventContext, "request_id"> {
  return {
    ...parseStreamEventIdentity(event),
    ...parseOptionalStringProperty(event, "model"),
    ...parseStreamEventSequence(event),
  };
}

function parseErrorEventContext(
  event: UnknownRecord,
): Omit<AIChatStreamEventContext, "request_id" | "model" | "sequence"> {
  return parseStreamEventIdentity(event);
}

function parseStreamEventIdentity(
  event: UnknownRecord,
): Pick<AIChatStreamEventContext, "conversation_id" | "run_id" | "message_id"> {
  return {
    ...parseOptionalNumberProperty(event, "conversation_id"),
    ...parseOptionalNumberProperty(event, "run_id"),
    ...parseOptionalNumberProperty(event, "message_id"),
  };
}

function parseStreamEventSequence(
  event: UnknownRecord,
): Pick<AIChatStreamEventContext, "sequence"> {
  return parseOptionalNumberProperty(event, "sequence");
}

function parseOptionalWorkoutDraft(
  rawDraft: unknown,
): AIWorkoutDraft | undefined {
  if (rawDraft === undefined) {
    return undefined;
  }

  const draft = parseRecord(rawDraft, "workout_draft");
  const notes = parseOptionalStringProperty(draft, "notes");
  const workoutFocus = parseOptionalStringProperty(draft, "workoutFocus");
  const context =
    draft.recommendations === undefined
      ? undefined
      : v.safeParse(
          v.array(recommendationSnapshotSchema),
          draft.recommendations,
        );

  return {
    ...(context &&
      (context.success
        ? { recommendations: context.output }
        : { unsupportedRecommendations: true as const })),
    date: parseRequiredString(draft, "date"),
    ...notes,
    ...workoutFocus,
    exercises: parseWorkoutExercises(draft.exercises),
  };
}

function parseWorkoutExercises(
  rawExercises: unknown,
): AIWorkoutExerciseInput[] {
  if (!Array.isArray(rawExercises)) {
    throw new Error("AI chat workout draft exercises must be an array");
  }

  return rawExercises.map((rawExercise, exerciseIndex) => {
    const exercise = parseRecord(
      rawExercise,
      `workout_draft.exercises[${exerciseIndex}]`,
    );
    return {
      ...parseOptionalStringProperty(exercise, "catalog_id"),
      name: parseRequiredString(exercise, "name"),
      sets: parseWorkoutSets(exercise.sets, exerciseIndex),
    };
  });
}

function parseWorkoutSets(
  rawSets: unknown,
  exerciseIndex: number,
): AIWorkoutSetInput[] {
  if (!Array.isArray(rawSets)) {
    throw new Error(
      `AI chat workout draft exercise ${exerciseIndex + 1} sets must be an array`,
    );
  }

  return rawSets.map((rawSet, setIndex) => {
    const set = parseRecord(
      rawSet,
      `workout_draft.exercises[${exerciseIndex}].sets[${setIndex}]`,
    );
    const setType = parseRequiredString(set, "setType");
    if (setType !== "warmup" && setType !== "working") {
      throw new Error("AI chat workout draft setType is invalid");
    }

    return {
      ...parseOptionalNumberProperty(set, "weight"),
      reps: parseRequiredNumber(set, "reps"),
      setType,
    };
  });
}

function parseRecord(value: unknown, label: string): UnknownRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }

  // SAFETY: The runtime object/null/array checks above establish the record shape
  // needed for concrete field parsing in this boundary adapter.
  return value as UnknownRecord;
}

function parseRequiredString(record: UnknownRecord, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`AI chat stream event ${key} must be a string`);
  }

  return value;
}

function parseRequiredNumber(record: UnknownRecord, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`AI chat stream event ${key} must be a number`);
  }

  return value;
}

function parseRequiredBoolean(record: UnknownRecord, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error(`AI chat response ${key} must be a boolean`);
  }

  return value;
}

function parseOptionalStringProperty<K extends string>(
  record: UnknownRecord,
  key: K,
): Partial<Record<K, string>> {
  const value = parseOptionalStringValue(record, key);
  if (value === undefined) {
    return {};
  }

  // SAFETY: The computed key is the exact key argument, and the value was checked
  // as a string before constructing the single-property record.
  return { [key]: value } as Record<K, string>;
}

function parseOptionalStringValue(
  record: UnknownRecord,
  key: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`AI chat stream event ${key} must be a string`);
  }

  return value;
}

function parseOptionalNumberProperty<K extends string>(
  record: UnknownRecord,
  key: K,
): Partial<Record<K, number>> {
  const value = record[key];
  if (value === undefined) {
    return {};
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`AI chat stream event ${key} must be a number`);
  }

  // SAFETY: The computed key is the exact key argument, and the value was checked
  // as a finite number before constructing the single-property record.
  return { [key]: value } as Record<K, number>;
}

function casesHandled(value: never): never {
  return value;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("Aborted", "AbortError");
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      cleanup();
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("Aborted", "AbortError"),
      );
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
