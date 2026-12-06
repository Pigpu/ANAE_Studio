import type {
  ContractError, ExecutionEvent, ExecutionEventSource, Id, Result,
} from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import type { GraphSummary, ProviderReply, TextProvider } from "./provider.ts";
import type { SoundPlan } from "./plan.ts";

/**
 * Suggestion-only agent service: it talks to one text provider and publishes
 * the same task/event contract as the local test double. This stage never
 * writes a graph, so the terminal event is decided by the provider call alone.
 */

export interface ServiceClock {
  now(): number;
  schedule(callback: () => void, delayMs: number): () => void;
}

export const realServiceClock: ServiceClock = {
  now: () => Date.now(),
  schedule(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    return () => clearTimeout(handle);
  },
};

export interface AgentTaskRequest {
  readonly graphId: Id;
  readonly expectedRevision: number;
  readonly instruction: string;
  readonly graph: GraphSummary;
  /** M4-08e: the plan validated earlier in this task, when the host has one. */
  readonly plan?: SoundPlan;
  /** M4-08e ablation: which build prompt the provider should use. */
  readonly promptVersion?: "legacy" | "features";
}

export interface AgentTaskResult {
  readonly tools: readonly AgentToolCall[];
  readonly model: string;
  readonly latencyMs: number;
  readonly rawText: string;
  readonly source: "provider";
  /** Provider-reported token usage, when the provider returns it. */
  readonly usage?: { readonly promptTokens: number; readonly completionTokens: number; readonly totalTokens: number };
}

export type AgentTaskStatus = "running" | "succeeded" | "failed" | "cancelled";

/**
 * Where a task's suggestion came from. `real` means the configured provider
 * answered; `scripted` is the explicit HTTP test double; `mock` is anything
 * else that is not a real provider. The label is attached to every snapshot so
 * the UI and logs can tell them apart, including failed tasks.
 */
export type AgentSource = "real" | "scripted" | "mock";

export function sourceOf(mode: "mock" | "real", providerId: string): AgentSource {
  if (mode === "real") return "real";
  return providerId === "scripted" ? "scripted" : "mock";
}

export interface AgentTaskSnapshot {
  readonly taskId: Id;
  readonly status: AgentTaskStatus;
  readonly terminal: boolean;
  readonly mode: "mock" | "real";
  readonly provider: string;
  readonly source: AgentSource;
  readonly events: readonly ExecutionEvent[];
  readonly result?: AgentTaskResult;
  readonly error?: ContractError;
}

interface TaskState {
  readonly id: Id;
  readonly request: AgentTaskRequest;
  readonly events: ExecutionEvent[];
  readonly controller: AbortController;
  terminal: boolean;
  status: AgentTaskStatus;
  result?: AgentTaskResult;
  error?: ContractError;
  cancelTimer: (() => void) | undefined;
  waiters: Array<() => void>;
  lateEvents: number;
}

export interface AgentTaskServiceOptions {
  readonly provider: TextProvider;
  readonly timeoutMs?: number;
  readonly clock?: ServiceClock;
  readonly mode?: "mock" | "real";
  /** Optional observer for logs; receives no request bodies or secrets. */
  readonly onTerminal?: (snapshot: AgentTaskSnapshot) => void;
}

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function event<T extends string, P>(taskId: Id, sequence: number, type: T, payload: P) {
  return { schemaVersion: "0.2.0" as const, taskId, sequence, type, payload };
}

export class AgentTaskService implements ExecutionEventSource {
  private readonly provider: TextProvider;
  private readonly timeoutMs: number;
  private readonly clock: ServiceClock;
  private readonly mode: "mock" | "real";
  private readonly onTerminal: ((snapshot: AgentTaskSnapshot) => void) | undefined;
  private readonly tasks = new Map<Id, TaskState>();
  private counter = 0;

  constructor(options: AgentTaskServiceOptions) {
    this.provider = options.provider;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.clock = options.clock ?? realServiceClock;
    this.mode = options.mode ?? "real";
    this.onTerminal = options.onTerminal;
  }

  async start(request: AgentTaskRequest): Promise<Result<{ taskId: Id }>> {
    if (typeof request.graphId !== "string" || request.graphId.length === 0) {
      return failure("INVALID_SCHEMA", "graphId is required.");
    }
    if (typeof request.instruction !== "string" || request.instruction.trim().length === 0) {
      return failure("INVALID_SCHEMA", "instruction is required.");
    }
    if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) {
      return failure("INVALID_SCHEMA", "expectedRevision must be a non-negative integer.");
    }
    const taskId = `task-${++this.counter}`;
    const state: TaskState = {
      id: taskId,
      request,
      events: [],
      controller: new AbortController(),
      terminal: false,
      status: "running",
      cancelTimer: undefined,
      waiters: [],
      lateEvents: 0,
    };
    this.tasks.set(taskId, state);
    this.append(state, event(taskId, state.events.length + 1, "agent.started", {
      graphId: request.graphId, revision: request.expectedRevision, mode: this.mode,
    }));
    this.append(state, event(taskId, state.events.length + 1, "agent.plan", {
      summary: `向 ${this.provider.id} 请求结构化修改建议（只返回建议）`,
    }));
    this.append(state, event(taskId, state.events.length + 1, "agent.tool.started", {
      callId: taskId, tool: this.provider.id, summary: "model.complete",
    }));
    state.cancelTimer = this.clock.schedule(() => {
      if (state.terminal) return;
      state.controller.abort();
      this.fail(state, { code: "INTERNAL", message: `timeout: task ${taskId} exceeded ${this.timeoutMs} ms` });
    }, this.timeoutMs);
    void this.run(state);
    return { ok: true, value: { taskId } };
  }

  async cancel(taskId: Id): Promise<Result<void>> {
    const state = this.tasks.get(taskId);
    if (state === undefined) return failure("NOT_FOUND", `Unknown task ${taskId}.`);
    if (state.terminal) return { ok: true, value: undefined };
    state.controller.abort();
    this.append(state, event(taskId, state.events.length + 1, "agent.tool.finished", {
      callId: taskId,
      outcome: { status: "failed", error: { code: "CANCELLED", message: "The task was cancelled." } } as const,
    }));
    this.terminate(state, "cancelled", event(taskId, state.events.length + 1, "agent.cancelled", { reason: "cancelled by caller" }));
    return { ok: true, value: undefined };
  }

  events(taskId: Id, afterSequence: number, signal?: AbortSignal): AsyncIterable<ExecutionEvent> {
    const state = this.tasks.get(taskId);
    return {
      async *[Symbol.asyncIterator]() {
        if (state === undefined) return;
        let cursor = Math.max(0, Math.trunc(afterSequence));
        for (;;) {
          while (cursor < state.events.length) {
            const next = state.events[cursor]!;
            cursor += 1;
            yield next;
          }
          if (state.terminal) return;
          if (signal?.aborted) return;
          await new Promise<void>((resolve) => {
            state.waiters.push(resolve);
            signal?.addEventListener("abort", () => resolve(), { once: true });
          });
          if (signal?.aborted) return;
        }
      },
    };
  }

  snapshot(taskId: Id): Result<AgentTaskSnapshot> {
    const state = this.tasks.get(taskId);
    if (state === undefined) return failure("NOT_FOUND", `Unknown task ${taskId}.`);
    return {
      ok: true,
      value: {
        taskId: state.id,
        status: state.status,
        terminal: state.terminal,
        mode: this.mode,
        provider: this.provider.id,
        source: sourceOf(this.mode, this.provider.id),
        events: state.events,
        ...(state.result === undefined ? {} : { result: state.result }),
        ...(state.error === undefined ? {} : { error: state.error }),
      },
    };
  }

  lateEventCount(taskId: Id): number {
    return this.tasks.get(taskId)?.lateEvents ?? 0;
  }

  private async run(state: TaskState): Promise<void> {
    let reply: Result<ProviderReply>;
    try {
      reply = await this.provider.complete({
        instruction: state.request.instruction,
        graph: state.request.graph,
        ...(state.request.plan === undefined ? {} : { plan: state.request.plan }),
        ...(state.request.promptVersion === undefined ? {} : { promptVersion: state.request.promptVersion }),
        signal: state.controller.signal,
      });
    } catch (error) {
      if (state.terminal) return;
      this.fail(state, {
        code: "INTERNAL",
        message: `provider call failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    if (state.terminal) return;
    if (!reply.ok) {
      this.fail(state, reply.error);
      return;
    }
    state.result = {
      tools: reply.value.tools,
      model: reply.value.model,
      latencyMs: reply.value.latencyMs,
      rawText: reply.value.rawText,
      source: "provider",
      ...(reply.value.usage === undefined ? {} : { usage: reply.value.usage }),
    };
    this.append(state, event(state.id, state.events.length + 1, "agent.tool.finished", {
      callId: state.id,
      outcome: { status: "succeeded", summary: `${reply.value.tools.length} 个工具建议，模型 ${reply.value.model}，耗时 ${reply.value.latencyMs} ms` } as const,
    }));
    this.terminate(state, "succeeded", event(state.id, state.events.length + 1, "agent.succeeded", {
      graphId: state.request.graphId, revision: state.request.expectedRevision,
    }));
  }

  private fail(state: TaskState, error: ContractError): void {
    state.error = error;
    this.append(state, event(state.id, state.events.length + 1, "agent.tool.finished", {
      callId: state.id,
      outcome: { status: "failed", error } as const,
    }));
    this.terminate(state, "failed", event(state.id, state.events.length + 1, "agent.failed", { error }));
  }

  private terminate(state: TaskState, status: AgentTaskStatus, item: ExecutionEvent): void {
    if (state.terminal) {
      state.lateEvents += 1;
      return;
    }
    state.terminal = true;
    state.status = status;
    if (state.cancelTimer !== undefined) {
      state.cancelTimer();
      state.cancelTimer = undefined;
    }
    state.events.push(item);
    this.wake(state);
    const snapshot = this.snapshot(state.id);
    if (snapshot.ok) this.onTerminal?.(snapshot.value);
  }

  private append(state: TaskState, item: ExecutionEvent): void {
    if (state.terminal) {
      state.lateEvents += 1;
      return;
    }
    state.events.push(item);
    this.wake(state);
  }

  private wake(state: TaskState): void {
    const waiters = state.waiters.splice(0, state.waiters.length);
    for (const resolve of waiters) resolve();
  }
}