/**
 * Pure state model for the M3-01 agent chat.
 *
 * The Studio panel renders whatever this module produces; keeping the event
 * reduction here (instead of inside Vue) makes the streaming rules testable in
 * Node without a browser and gives every entry point the same answer:
 *
 * - one run owns one increasing `sequence`; duplicates and out-of-order frames
 *   are dropped;
 * - an event from another run can never touch this state;
 * - a terminal event ends the run exactly once;
 * - partial text survives cancellation and failure so the user keeps what
 *   arrived before they stopped.
 */

import type {
  AgentAttachmentRef,
  AgentConversationMessage,
  AgentEvent,
  AgentTokenUsage,
} from "../../../../../packages/anae-api-client/src/index.ts";

/** Where the current run is. `idle` means no run is displayed. */
export type AgentPhase =
  | "idle"
  | "starting"
  | "requesting"
  | "streaming"
  | "completed"
  | "cancelled"
  | "failed";

export interface AgentContextInfo {
  readonly messages: number | undefined;
  readonly characters: number | undefined;
  readonly trimmedMessages: number | undefined;
}

export interface AgentMessageError {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly detail?: string;
}

export interface AgentRunView {
  readonly runId: string | null;
  readonly phase: AgentPhase;
  readonly text: string;
  /** Provider-supplied reasoning, shown in a separate collapsible block. */
  readonly reasoning: string;
  readonly lastSequence: number;
  readonly model: string | null;
  readonly provider: string | null;
  readonly usage: AgentTokenUsage | null;
  readonly context: AgentContextInfo | null;
  readonly firstTokenMs: number | null;
  readonly latencyMs: number | null;
  readonly finishReason: string | null;
  readonly error: AgentMessageError | null;
  readonly startedAt: number;
  readonly firstDeltaAt: number | null;
  readonly finishedAt: number | null;
}

export function createAgentRunView(): AgentRunView {
  return {
    runId: null,
    phase: "idle",
    text: "",
    reasoning: "",
    lastSequence: 0,
    model: null,
    provider: null,
    usage: null,
    context: null,
    firstTokenMs: null,
    latencyMs: null,
    finishReason: null,
    error: null,
    startedAt: 0,
    firstDeltaAt: null,
    finishedAt: null,
  };
}

export function isWorking(phase: AgentPhase): boolean {
  return phase === "starting" || phase === "requesting" || phase === "streaming";
}

export function isTerminal(phase: AgentPhase): boolean {
  return phase === "completed" || phase === "cancelled" || phase === "failed";
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function usageValue(value: unknown): AgentTokenUsage | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record["reported"] !== "boolean") return null;
  const numeric = (key: string): number | null =>
    typeof record[key] === "number" ? record[key] as number : null;
  return {
    input_tokens: numeric("input_tokens"),
    output_tokens: numeric("output_tokens"),
    total_tokens: numeric("total_tokens"),
    reported: record["reported"],
    synthetic: record["synthetic"] === true,
  };
}

function errorValue(value: unknown): AgentMessageError | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record["code"] !== "string" || typeof record["message"] !== "string") return null;
  return {
    code: record["code"],
    message: record["message"],
    ...(typeof record["retryable"] === "boolean" ? { retryable: record["retryable"] } : {}),
    ...(typeof record["detail"] === "string" ? { detail: record["detail"] } : {}),
  };
}

/**
 * Apply one SSE event. Returns the same object when the event must be ignored,
 * so Vue does not re-render for duplicates or late frames.
 */
export function reduceAgentEvent(view: AgentRunView, event: AgentEvent, now = Date.now()): AgentRunView {
  if (view.runId !== null && event.runId !== view.runId) return view;
  if (event.sequence <= view.lastSequence) return view;
  if (isTerminal(view.phase)) return view;
  const payload = event.payload;
  const next: AgentRunView = { ...view, runId: event.runId, lastSequence: event.sequence };
  switch (event.type) {
    case "agent.started":
      return {
        ...next,
        phase: "starting",
        model: stringValue(payload["model"]) ?? next.model,
        provider: stringValue(payload["providerId"]) ?? next.provider,
        startedAt: next.startedAt === 0 ? now : next.startedAt,
      };
    case "model.requested": {
      const context = payload["context"];
      return {
        ...next,
        phase: "requesting",
        model: stringValue(payload["model"]) ?? next.model,
        provider: stringValue(payload["providerId"]) ?? next.provider,
        context: typeof context === "object" && context !== null
          ? {
              messages: numberValue((context as Record<string, unknown>)["messages"]) ?? undefined,
              characters: numberValue((context as Record<string, unknown>)["characters"]) ?? undefined,
              trimmedMessages: numberValue((context as Record<string, unknown>)["trimmedMessages"]) ?? undefined,
            }
          : next.context,      };
    }
    case "model.delta": {
      const text = stringValue(payload["text"]) ?? "";
      return {
        ...next,
        phase: "streaming",
        text: next.text + text,
        firstDeltaAt: next.firstDeltaAt ?? now,
      };
    }
    case "model.reasoning": {
      const text = stringValue(payload["text"]) ?? "";
      if (text === "") return view;
      return { ...next, reasoning: next.reasoning + text };
    }
    case "model.usage":
      return { ...next, usage: usageValue(payload) ?? next.usage };
    case "model.completed":
      return {
        ...next,
        latencyMs: numberValue(payload["latencyMs"]) ?? next.latencyMs,
        firstTokenMs: numberValue(payload["firstTokenMs"]) ?? next.firstTokenMs,
        finishReason: stringValue(payload["finishReason"]) ?? next.finishReason,
        usage: usageValue(payload["usage"]) ?? next.usage,
      };
    case "agent.completed":
      return {
        ...next,
        phase: "completed",
        usage: usageValue(payload["usage"]) ?? next.usage,
        latencyMs: numberValue(payload["latencyMs"]) ?? next.latencyMs,
        finishReason: stringValue(payload["finishReason"]) ?? next.finishReason,
        finishedAt: now,
      };
    case "agent.cancelled":
      return { ...next, phase: "cancelled", finishedAt: now };
    case "agent.failed":
      return { ...next, phase: "failed", error: errorValue(payload["error"]), finishedAt: now };
    default:
      return view;
  }
}

/** Elapsed whole seconds for the running indicator; never negative. */
export function elapsedSeconds(view: AgentRunView, now = Date.now()): number {
  if (view.startedAt === 0) return 0;
  const end = view.finishedAt ?? now;
  return Math.max(0, (end - view.startedAt) / 1000);
}

export interface AgentTurn {
  readonly id: string;
  readonly prompt: string;
  readonly attachments: readonly AgentAttachmentRef[];
  readonly reply: string;
  readonly reasoning: string;
  readonly status: "pending" | "completed" | "cancelled" | "failed";
  readonly error: AgentMessageError | null;
  readonly usage: AgentTokenUsage | null;
  readonly model: string | null;
  readonly provider: string | null;
}

/**
 * Group conversation messages into user/assistant turns. A later assistant
 * message replaces the reply of the same turn (one run produces one answer).
 */
export function groupTurns(messages: readonly AgentConversationMessage[]): AgentTurn[] {
  const turns: AgentTurn[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      turns.push({
        id: message.id,
        prompt: message.text,
        attachments: message.attachments,
        reply: "",
        reasoning: "",
        status: "pending",
        error: null,
        usage: null,
        model: null,
        provider: null,
      });
      continue;
    }
    const last = turns[turns.length - 1];
    if (last === undefined) continue;
    const status = message.status === "completed" || message.status === "cancelled"
      || message.status === "failed" ? message.status : "completed";
    turns[turns.length - 1] = {
      ...last,
      reply: message.text,
      reasoning: message.reasoning ?? "",
      status,
      error: message.error ?? null,
      usage: message.usage ?? null,
      model: message.model ?? null,
      provider: message.provider ?? null,
    };
  }
  return turns;
}

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly threshold?: number;
}

/**
 * Auto-scroll only when the reader is already near the bottom. Scrolling up to
 * read an earlier answer must not be yanked back by an incoming delta.
 */
export function shouldAutoScroll({ scrollTop, clientHeight, scrollHeight, threshold = 48 }: ScrollMetrics): boolean {
  const distance = scrollHeight - (scrollTop + clientHeight);
  return distance <= threshold;
}

/** The only local preference M3-01 keeps: which work mode the panel shows. */
export type AgentWorkMode = "manual" | "agent" | "advanced";

export function parseWorkMode(value: unknown): AgentWorkMode | null {
  return value === "manual" || value === "agent" || value === "advanced" ? value : null;
}

/**
 * Read the pre-M3 storage key once and return only its mode. The legacy key
 * could contain a plaintext API key (the retired prototype); the caller must
 * delete it, never rewrite it.
 */
export function legacyModeFromSettings(raw: string | null): AgentWorkMode | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parseWorkMode(parsed["mode"]);
  } catch {
    return null;
  }
}

export function formatUsage(usage: AgentTokenUsage | null): string | null {
  if (usage === null || !usage.reported || usage.total_tokens === null) return null;
  const parts = [`${usage.total_tokens}`];
  if (usage.input_tokens !== null) parts.push(`in ${usage.input_tokens}`);
  if (usage.output_tokens !== null) parts.push(`out ${usage.output_tokens}`);
  return parts.join(" · ");
}
