import type {
  AgentRunRequest, AgentRuntime, AudioEngine, ContractError, EngineCommand, ExecutionEvent,
  ExecutionEventSource, GraphOperation, Id, Result, SoundGraph,
} from "../../packages/contracts/src/index.ts";

/**
 * Local test double for one agent task. It speaks the public `AgentRuntime` and
 * `ExecutionEventSource` contract, keeps at most one terminal event per task,
 * and never reports a result that contradicts what the engine actually did.
 *
 * Commit boundary: a terminal event is emitted only while no commit is in
 * flight. Cancel or timeout before `beforeCommit` resolves ends the task and the
 * engine is never called. Once the commit starts, it is treated as
 * irreversible: cancel and timeout are recorded as deferred and the terminal
 * follows the real commit result, with `graph.committed` on success.
 */

export interface AgentClock {
  now(): number;
  schedule(callback: () => void, delayMs: number): () => void;
}

export const realClock: AgentClock = {
  now: () => Date.now(),
  schedule(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    return () => clearTimeout(handle);
  },
};

/** Deterministic clock so timeout tests do not wait in real time. */
export class ManualClock implements AgentClock {
  private time = 0;
  private timers: Array<{ at: number; callback: () => void; cancelled: boolean }> = [];

  now(): number {
    return this.time;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { at: this.time + delayMs, callback, cancelled: false };
    this.timers.push(timer);
    return () => { timer.cancelled = true; };
  }

  async advance(delayMs: number): Promise<void> {
    const target = this.time + delayMs;
    for (;;) {
      const due = this.timers
        .filter(timer => !timer.cancelled && timer.at <= target)
        .sort((left, right) => left.at - right.at)[0];
      if (due === undefined) break;
      this.timers = this.timers.filter(timer => timer !== due);
      this.time = due.at;
      due.callback();
      await flushMicrotasks();
    }
    this.time = target;
    await flushMicrotasks();
  }
}

export async function flushMicrotasks(): Promise<void> {
  await new Promise<void>(resolve => setImmediate(resolve));
}

export interface ModelReply {
  readonly summary?: string;
  /** Untrusted structure: validated before it can become operations. */
  readonly output: unknown;
}

export type ModelAdapter = (request: AgentRunRequest) => Promise<ModelReply>;

/** The structured reply the mock model is expected to produce. */
export interface AgentPatch {
  readonly operations: readonly [GraphOperation, ...GraphOperation[]];
}

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isEndpoint(value: unknown): boolean {
  return isRecord(value)
    && typeof value.nodeId === "string" && value.nodeId.length > 0
    && typeof value.portId === "string" && value.portId.length > 0;
}

function validateOperation(operation: unknown, index: number): string | null {
  const path = `operations[${index}]`;
  if (!isRecord(operation)) return `${path} is not an object`;
  const type = operation.type;
  if (typeof type !== "string") return `${path}.type is missing`;
  switch (type) {
    case "node.add": {
      const node = operation.node;
      if (!isRecord(node)) return `${path}.node is missing`;
      if (typeof node.id !== "string" || node.id.length === 0) return `${path}.node.id is missing`;
      if (typeof node.moduleId !== "string" || node.moduleId.length === 0) return `${path}.node.moduleId is missing`;
      if (typeof node.moduleVersion !== "string" || node.moduleVersion.length === 0) return `${path}.node.moduleVersion is missing`;
      if (node.layerId !== undefined && typeof node.layerId !== "string") return `${path}.node.layerId is invalid`;
      if (!isRecord(node.parameters)) return `${path}.node.parameters are missing`;
      for (const [key, value] of Object.entries(node.parameters)) {
        if (!isFiniteNumber(value)) return `${path}.node.parameters.${key} is not a finite number`;
      }
      if (node.locked !== undefined && typeof node.locked !== "boolean") return `${path}.node.locked is invalid`;
      return null;
    }
    case "node.remove":
    case "node.lock.set": {
      if (typeof operation.nodeId !== "string" || operation.nodeId.length === 0) return `${path}.nodeId is missing`;
      if (type === "node.lock.set" && typeof operation.locked !== "boolean") return `${path}.locked is missing`;
      return null;
    }
    case "connection.add": {
      const connection = operation.connection;
      if (!isRecord(connection)) return `${path}.connection is missing`;
      if (typeof connection.id !== "string" || connection.id.length === 0) return `${path}.connection.id is missing`;
      if (!isEndpoint(connection.from)) return `${path}.connection.from is invalid`;
      if (!isEndpoint(connection.to)) return `${path}.connection.to is invalid`;
      return null;
    }
    case "connection.remove":
    case "timeline.remove": {
      const key = type === "connection.remove" ? "connectionId" : "eventId";
      if (typeof operation[key] !== "string" || (operation[key] as string).length === 0) return `${path}.${key} is missing`;
      return null;
    }
    case "parameter.set": {
      if (typeof operation.nodeId !== "string" || operation.nodeId.length === 0) return `${path}.nodeId is missing`;
      if (typeof operation.parameterId !== "string" || operation.parameterId.length === 0) return `${path}.parameterId is missing`;
      if (!isFiniteNumber(operation.value)) return `${path}.value is not a finite number`;
      return null;
    }
    case "envelope.set": {
      if (typeof operation.nodeId !== "string" || operation.nodeId.length === 0) return `${path}.nodeId is missing`;
      if (typeof operation.parameterId !== "string" || operation.parameterId.length === 0) return `${path}.parameterId is missing`;
      if (operation.points === null) return null;
      if (!Array.isArray(operation.points) || operation.points.length === 0) return `${path}.points are missing`;
      for (const point of operation.points) {
        if (!isRecord(point) || !isFiniteNumber(point.timeSeconds) || !isFiniteNumber(point.value)) {
          return `${path}.points has an invalid point`;
        }
      }
      return null;
    }
    case "layer.add": {
      const layer = operation.layer;
      if (!isRecord(layer)) return `${path}.layer is missing`;
      if (typeof layer.id !== "string" || layer.id.length === 0) return `${path}.layer.id is missing`;
      if (typeof layer.name !== "string") return `${path}.layer.name is missing`;
      if (typeof layer.locked !== "boolean") return `${path}.layer.locked is missing`;
      return null;
    }
    case "layer.lock.set": {
      if (typeof operation.layerId !== "string" || operation.layerId.length === 0) return `${path}.layerId is missing`;
      if (typeof operation.locked !== "boolean") return `${path}.locked is missing`;
      return null;
    }
    case "timeline.add": {
      const timelineEvent = operation.event;
      if (!isRecord(timelineEvent)) return `${path}.event is missing`;
      if (typeof timelineEvent.id !== "string" || timelineEvent.id.length === 0) return `${path}.event.id is missing`;
      if (!isFiniteNumber(timelineEvent.timeSeconds) || timelineEvent.timeSeconds < 0) return `${path}.event.timeSeconds is invalid`;
      if (timelineEvent.type === "trigger") {
        if (!isEndpoint(timelineEvent.target)) return `${path}.event.target is invalid`;
        return null;
      }
      if (timelineEvent.type === "parameter.set") {
        if (typeof timelineEvent.nodeId !== "string" || typeof timelineEvent.parameterId !== "string" || !isFiniteNumber(timelineEvent.value)) {
          return `${path}.event parameter payload is invalid`;
        }
        return null;
      }
      return `${path}.event.type is unsupported`;
    }
    case "output.set":
      return operation.output === null || isEndpoint(operation.output) ? null : `${path}.output is invalid`;
    default:
      return `${path}.type is not a known graph operation`;
  }
}

/**
 * Contract gap: the public contract has no declared agent output. This local
 * shape is `{ operations: GraphOperation[] }`, validated field by field before
 * the engine sees it, so a malformed operation fails the task before any write.
 */
export function parseAgentOutput(value: unknown): Result<AgentPatch> {
  if (!isRecord(value)) {
    return failure("INVALID_SCHEMA", "Model output must be an object with an operations array.");
  }
  if (!Array.isArray(value.operations)) {
    return failure("INVALID_SCHEMA", "Model output is missing the operations array.");
  }
  if (value.operations.length === 0) {
    return failure("INVALID_SCHEMA", "Model output contains no operations.");
  }
  for (let index = 0; index < value.operations.length; index += 1) {
    const error = validateOperation(value.operations[index], index);
    if (error !== null) return failure("INVALID_SCHEMA", error);
  }
  return { ok: true, value: { operations: value.operations as unknown as AgentPatch["operations"] } };
}

export type DeferredReason = "cancel" | "timeout";

/** The mock only needs the public commit entry point. */
export type AgentEngine = Pick<AudioEngine, "apply">;

export interface MockAgentOptions {
  readonly engine: AgentEngine;
  readonly model: ModelAdapter;
  readonly timeoutMs?: number;
  readonly clock?: AgentClock;
  readonly planSummary?: (request: AgentRunRequest) => string;
  readonly createTaskId?: () => Id;
  /**
   * Test hook for the delayed-commit window: awaited after the patch validates
   * and before the irreversible `graph.apply`. Cancel or timeout while this is
   * pending keeps the graph untouched.
   */
  readonly beforeCommit?: (request: AgentRunRequest) => Promise<void> | void;
  /** Test hook: a cancel or timeout arrived while the commit was in flight. */
  readonly onDeferred?: (taskId: Id, reason: DeferredReason) => void;
}

type TaskPhase = "planning" | "committing" | "ended";

interface TaskState {
  readonly id: Id;
  readonly request: AgentRunRequest;
  readonly events: ExecutionEvent[];
  terminal: boolean;
  phase: TaskPhase;
  deferred?: DeferredReason;
  cancelTimer: (() => void) | undefined;
  waiters: Array<() => void>;
  /** Emits refused because the task already reached its terminal state. */
  lateEvents: number;
}

function event<T extends string, P>(taskId: Id, sequence: number, type: T, payload: P) {
  return { schemaVersion: "0.2.0" as const, taskId, sequence, type, payload };
}

export class MockAgentRuntime implements AgentRuntime, ExecutionEventSource {
  private readonly engine: AgentEngine;
  private readonly model: ModelAdapter;
  private readonly timeoutMs: number;
  private readonly clock: AgentClock;
  private readonly planSummary: (request: AgentRunRequest) => string;
  private readonly createTaskId: () => Id;
  private readonly beforeCommit: ((request: AgentRunRequest) => Promise<void> | void) | undefined;
  private readonly onDeferred: ((taskId: Id, reason: DeferredReason) => void) | undefined;
  private readonly tasks = new Map<Id, TaskState>();
  private counter = 0;

  constructor(options: MockAgentOptions) {
    this.engine = options.engine;
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.clock = options.clock ?? realClock;
    this.planSummary = options.planSummary ?? (request => `读取工程 ${request.graphId} 并按指令准备一步修改`);
    this.createTaskId = options.createTaskId ?? (() => `task-${++this.counter}`);
    this.beforeCommit = options.beforeCommit;
    this.onDeferred = options.onDeferred;
  }

  async start(request: AgentRunRequest): Promise<Result<{ taskId: Id }>> {
    const taskId = this.createTaskId();
    const state: TaskState = {
      id: taskId, request, events: [], terminal: false, phase: "planning", cancelTimer: undefined, waiters: [], lateEvents: 0,
    };
    this.tasks.set(taskId, state);
    this.append(state, event(taskId, state.events.length + 1, "agent.started", {
      graphId: request.graphId, revision: request.expectedRevision, mode: "mock" as const,
    }));
    this.append(state, event(taskId, state.events.length + 1, "agent.plan", { summary: this.planSummary(request) }));
    state.cancelTimer = this.clock.schedule(() => {
      if (state.terminal) return;
      if (state.phase === "committing") {
        this.defer(state, "timeout");
        return;
      }
      this.fail(state, { code: "INTERNAL", message: `timeout: task ${taskId} exceeded ${this.timeoutMs} ms` });
    }, this.timeoutMs);
    void this.run(state);
    return { ok: true, value: { taskId } };
  }

  async cancel(taskId: Id): Promise<Result<void>> {
    const state = this.tasks.get(taskId);
    if (state === undefined) return failure("NOT_FOUND", `Unknown task ${taskId}.`);
    if (state.terminal) return { ok: true, value: undefined };
    if (state.phase === "committing") {
      this.defer(state, "cancel");
      return { ok: true, value: undefined };
    }
    this.terminate(state, event(taskId, state.events.length + 1, "agent.cancelled", { reason: "cancelled by caller" }));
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

  /** Test hook: the number of events dropped because the task already ended. */
  lateEventCount(taskId: Id): number {
    return this.tasks.get(taskId)?.lateEvents ?? 0;
  }

  terminalCount(taskId: Id): number {
    const state = this.tasks.get(taskId);
    if (state === undefined) return 0;
    return state.events.filter(item => ["agent.succeeded", "agent.failed", "agent.cancelled"].includes(item.type)).length;
  }

  /** Test hook: a cancel or timeout that arrived during an in-flight commit. */
  deferredReason(taskId: Id): DeferredReason | undefined {
    return this.tasks.get(taskId)?.deferred;
  }

  phaseOf(taskId: Id): TaskPhase | undefined {
    return this.tasks.get(taskId)?.phase;
  }

  private async run(state: TaskState): Promise<void> {
    let reply: ModelReply;
    try {
      reply = await this.model(state.request);
    } catch (error) {
      this.fail(state, { code: "INTERNAL", message: `model failed: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    if (state.terminal) return;
    const parsed = parseAgentOutput(reply.output);
    if (!parsed.ok) {
      this.fail(state, parsed.error);
      return;
    }
    if (state.terminal) return;
    try {
      await this.beforeCommit?.(state.request);
    } catch (error) {
      this.fail(state, { code: "INTERNAL", message: `commit gate failed: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    // Cancel or timeout during the window: the write never starts.
    if (state.terminal) return;
    const command: EngineCommand = {
      schemaVersion: "0.2.0",
      type: "graph.apply",
      commandId: `agent-${state.id}`,
      graphId: state.request.graphId,
      expectedRevision: state.request.expectedRevision,
      operations: parsed.value.operations,
    };
    state.phase = "committing";
    let applied: Result<SoundGraph>;
    try {
      applied = await this.engine.apply(command);
    } catch (error) {
      state.phase = "ended";
      this.fail(state, { code: "INTERNAL", message: `commit failed: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    state.phase = "ended";
    // No terminal can be set while committing, so this result is authoritative.
    if (!applied.ok) {
      this.fail(state, applied.error);
      return;
    }
    this.append(state, event(state.id, state.events.length + 1, "graph.committed", {
      graphId: applied.value.graphId,
      revision: applied.value.revision,
      commandId: command.commandId,
      operations: command.operations,
    }));
    this.terminate(state, event(state.id, state.events.length + 1, "agent.succeeded", {
      graphId: applied.value.graphId,
      revision: applied.value.revision,
    }));
  }

  private defer(state: TaskState, reason: DeferredReason): void {
    if (state.deferred === undefined) {
      state.deferred = reason;
      this.onDeferred?.(state.id, reason);
    }
  }

  private fail(state: TaskState, error: ContractError): void {
    this.terminate(state, event(state.id, state.events.length + 1, "agent.failed", { error }));
  }

  private append(state: TaskState, item: ExecutionEvent): void {
    if (state.terminal) {
      state.lateEvents += 1;
      return;
    }
    state.events.push(item);
    this.wake(state);
  }

  private terminate(state: TaskState, item: ExecutionEvent): void {
    if (state.terminal) {
      state.lateEvents += 1;
      return;
    }
    state.terminal = true;
    state.phase = "ended";
    if (state.cancelTimer !== undefined) {
      state.cancelTimer();
      state.cancelTimer = undefined;
    }
    state.events.push(item);
    this.wake(state);
  }

  private wake(state: TaskState): void {
    const waiters = state.waiters.splice(0, state.waiters.length);
    for (const resolve of waiters) resolve();
  }
}