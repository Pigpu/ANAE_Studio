import type {
  ContractError, ExecutionEvent, NodeDefinition, PortDefinition, Result, SoundGraph,
} from "../../contracts/src/index.ts";
import { parseToolCalls, type AgentToolCall } from "../../agent-tools/src/index.ts";

/**
 * Studio-ready Agent task client. It speaks the existing HTTP task API, labels
 * every task by source, reads events by sequence cursor, and never decides a
 * terminal state on its own: the backend snapshot is authoritative.
 *
 * Reuse from Studio: construct one client per backend endpoint, call
 * `createTask` / `snapshot` / `events` / `cancel` / `waitForTerminal`, and use
 * `mergeEvents` to keep a de-duplicated cursor.
 */

export type AgentSource = "real" | "scripted" | "mock";
export type AgentTaskStatus = "running" | "succeeded" | "failed" | "cancelled";

export const AGENT_INSTRUCTION = "在输出前加一个增益，把音量调低";

/** Modules the editor offers in addition to the ones already on the graph. */
export const AGENT_CANDIDATE_MODULES = [
  "anae.gain", "anae.reverb", "anae.lowpass", "anae.highpass", "anae.delay", "anae.pan",
  "anae.white-noise", "anae.noise-burst", "anae.fm", "anae.lfo", "anae.modal-resonator", "anae.mixer",
] as const;

export const TERMINAL_EVENT_TYPES = ["agent.succeeded", "agent.failed", "agent.cancelled"] as const;

export interface ModuleCatalogEntry {
  readonly id: string;
  readonly version: string;
  readonly inputs: readonly { readonly id: string; readonly kind: string }[];
  readonly outputs: readonly { readonly id: string; readonly kind: string }[];
  readonly parameters: readonly {
    readonly id: string;
    readonly minimum: number;
    readonly maximum: number;
    readonly default: number;
    readonly unit: string;
  }[];
}

export interface AgentGraphSummary {
  readonly graphId: string;
  readonly revision: number;
  readonly nodeCount: number;
  readonly modules: readonly string[];
  readonly catalog: readonly ModuleCatalogEntry[];
  readonly output: { readonly nodeId: string; readonly portId: string } | null;
}

export interface ReplyCheckpoint {
  readonly generation: number;
  readonly projectSession: number;
  readonly graphId: string;
  readonly revision: number;
}

export interface EndpointInfo {
  readonly source: AgentSource;
  readonly provider: string;
  readonly mode: "mock" | "real";
}

export interface TaskSnapshot {
  readonly taskId: string;
  readonly status: AgentTaskStatus;
  readonly terminal: boolean;
  readonly mode: "mock" | "real";
  readonly provider: string;
  readonly source: AgentSource;
  readonly events: readonly ExecutionEvent[];
  readonly result?: {
    readonly tools: unknown;
    readonly model: string;
    readonly latencyMs: number;
    /** M4-20b: provider-reported usage, when the provider returns it. */
    readonly usage?: { readonly promptTokens: number; readonly completionTokens: number; readonly totalTokens: number };
  };
  readonly error?: ContractError;
}

export interface TaskAccepted {
  readonly taskId: string;
}

export interface TerminalWaitOptions {
  readonly signal?: AbortSignal;
  readonly pollMs?: number;
  readonly timeoutMs?: number;
}

export interface MergedEvents {
  /** Newly delivered events: contiguous and ordered. */
  readonly events: ExecutionEvent[];
  /** Last contiguous sequence; never jumps over a gap and never moves back. */
  readonly cursor: number;
  /** True while a later event is held back by a missing sequence. */
  readonly gap: boolean;
  readonly duplicates: number;
  /** Events held until the missing sequences arrive; pass back as `buffered`. */
  readonly pending: ExecutionEvent[];
}

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

export function sourceLabel(source: AgentSource): string {
  if (source === "real") return "真实模型";
  if (source === "scripted") return "脚本化 HTTP 测试服务";
  return "内置模拟";
}

/** Read `mode`/`provider` from a /healthz body; unknown shapes stay `mock`. */
export function sourceFromHealth(value: unknown): AgentSource {
  if (value === null || typeof value !== "object") return "mock";
  const record = value as Record<string, unknown>;
  if (record.mode === "real") return "real";
  if (record.provider === "scripted") return "scripted";
  return "mock";
}

function portList(ports: readonly PortDefinition[]): Array<{ id: string; kind: string }> {
  return ports.map(port => ({ id: port.id, kind: port.kind }));
}

function usableCandidate(id: string): boolean {
  return !id.startsWith("anae.subgraph.") && id !== "anae.sample-player" && id !== "anae.gate";
}

/**
 * Summary sent with the request. `modules` keeps the old "modules already used"
 * meaning; `catalog` lists every module the model may reference, including the
 * gain module that is not on the graph yet, with the SDK's exact version,
 * ports and parameter ranges.
 */
export function buildGraphSummary(
  graph: SoundGraph, modules: readonly NodeDefinition[], candidates: readonly string[] = AGENT_CANDIDATE_MODULES,
): AgentGraphSummary {
  const used = new Set(graph.nodes.map(node => `${node.moduleId}@${node.moduleVersion}`));
  const catalog: ModuleCatalogEntry[] = [];
  for (const definition of modules) {
    const key = `${definition.id}@${definition.version}`;
    const allowed = used.has(key) || candidates.includes(definition.id);
    if (!allowed || !usableCandidate(definition.id)) continue;
    catalog.push({
      id: definition.id,
      version: definition.version,
      inputs: portList(definition.inputs),
      outputs: portList(definition.outputs),
      parameters: definition.parameters.map(parameter => ({
        id: parameter.id,
        minimum: parameter.minimum,
        maximum: parameter.maximum,
        default: parameter.default,
        unit: parameter.unit,
      })),
    });
  }
  catalog.sort((left, right) => (left.id === right.id ? left.version.localeCompare(right.version) : left.id.localeCompare(right.id)));
  return {
    graphId: graph.graphId,
    revision: graph.revision,
    nodeCount: graph.nodes.length,
    modules: [...new Set(graph.nodes.map(node => `${node.moduleId}@${node.moduleVersion}`))].sort(),
    catalog,
    output: graph.output === null ? null : { nodeId: graph.output.nodeId, portId: graph.output.portId },
  };
}

/** A reply may be shown only while every guard still matches the request. */
export function canAcceptReply(current: ReplyCheckpoint, expected: ReplyCheckpoint): boolean {
  return current.generation === expected.generation
    && current.projectSession === expected.projectSession
    && current.graphId === expected.graphId
    && current.revision === expected.revision;
}

export function isTerminalEvent(event: ExecutionEvent): boolean {
  return (TERMINAL_EVENT_TYPES as readonly string[]).includes(event.type);
}

/** Number of terminal events in a stream; a healthy task has exactly one. */
export function terminalEventCount(events: readonly ExecutionEvent[]): number {
  return events.filter(isTerminalEvent).length;
}

/**
 * Merge one page of events into the caller's cursor. Only contiguous events
 * after `afterSequence` are delivered; an out-of-order event is held in
 * `pending` until the missing sequence arrives. The cursor never moves
 * backwards and never jumps over a gap.
 */
export function mergeEvents(
  known: readonly ExecutionEvent[], incoming: readonly ExecutionEvent[], afterSequence: number,
  buffered: readonly ExecutionEvent[] = [],
): MergedEvents {
  const base = Math.max(0, Math.trunc(afterSequence));
  const pool = new Map<number, ExecutionEvent>();
  const bufferedSequences = new Set<number>();
  for (const event of buffered) {
    if (event.sequence <= base) continue;
    pool.set(event.sequence, event);
    bufferedSequences.add(event.sequence);
  }
  const knownSequences = new Set(known.map(event => event.sequence));
  let duplicates = 0;
  for (const event of incoming) {
    if (event.sequence <= base || knownSequences.has(event.sequence) || bufferedSequences.has(event.sequence)) {
      duplicates += 1;
      continue;
    }
    if (pool.has(event.sequence)) {
      // The same page can repeat a sequence; count it without delivering again.
      duplicates += 1;
      continue;
    }
    pool.set(event.sequence, event);
  }
  const events: ExecutionEvent[] = [];
  let cursor = base;
  for (;;) {
    const next = pool.get(cursor + 1);
    if (next === undefined) break;
    pool.delete(cursor + 1);
    events.push(next);
    cursor += 1;
  }
  const pending = [...pool.values()].sort((left, right) => left.sequence - right.sequence);
  return { events, cursor, gap: pending.length > 0, duplicates, pending };
}

export interface AgentTaskClientOptions {
  readonly endpoint: string;
  readonly fetchImpl?: typeof fetch;
  readonly pollMs?: number;
  readonly timeoutMs?: number;
}

export interface CreateTaskInput {
  readonly instruction: string;
  readonly summary: AgentGraphSummary;
  /**
   * M4-08e: a plan the host already validated in this task. It travels as an
   * optional field; a backend that does not know it ignores it, and only the
   * local Studio entry accepts it for now.
   */
  readonly plan?: AgentSoundPlan;
  /** M4-08e ablation: legacy prompt, features-first prompt, or plan-driven. */
  readonly promptVersion?: "legacy" | "features";
}

export interface AgentSoundPlanLayer {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly motion: string;
  readonly sharesRhythmWith?: string;
  readonly modules: readonly string[];
}

export interface AgentSoundPlan {
  readonly durationSeconds: number;
  readonly summary: string;
  readonly layers: readonly AgentSoundPlanLayer[];
}

export interface Suggestion {
  readonly taskId: string;
  readonly source: AgentSource;
  readonly provider: string;
  readonly model: string;
  readonly tools: readonly AgentToolCall[];
  readonly latencyMs: number;
}

function trimEndpoint(endpoint: string): string {
  return endpoint.replace(/\/+$/, "");
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("aborted")); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }, { once: true });
  });
}

function normalizeSnapshot(taskId: string, value: unknown): Result<TaskSnapshot> {
  if (value === null || typeof value !== "object") return failure("INVALID_SCHEMA", "Task snapshot is not an object.");
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status !== "running" && status !== "succeeded" && status !== "failed" && status !== "cancelled") {
    return failure("INVALID_SCHEMA", `Task ${taskId} has an unknown status.`);
  }
  const events = Array.isArray(record.events) ? record.events : [];
  const source: AgentSource = record.source === "real" || record.source === "scripted" || record.source === "mock"
    ? record.source
    : sourceFromHealth(record);
  const result = record.result;
  return {
    ok: true,
    value: {
      taskId,
      status,
      terminal: record.terminal === true,
      mode: record.mode === "real" ? "real" : "mock",
      provider: typeof record.provider === "string" ? record.provider : "unknown",
      source,
      events: events as ExecutionEvent[],
      ...(result === null || typeof result !== "object"
        ? {}
        : {
          result: {
            tools: (result as Record<string, unknown>).tools,
            model: typeof (result as Record<string, unknown>).model === "string" ? (result as { model: string }).model : "unknown",
            latencyMs: typeof (result as Record<string, unknown>).latencyMs === "number" ? (result as { latencyMs: number }).latencyMs : 0,
            ...(typeof (result as Record<string, unknown>).usage === "object" && (result as Record<string, unknown>).usage !== null
              ? { usage: (result as { usage: { promptTokens: number; completionTokens: number; totalTokens: number } }).usage }
              : {}),
          },
        }),
      ...(record.error === undefined ? {} : { error: record.error as ContractError }),
    },
  };
}

export class AgentTaskClient {
  readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pollMs: number;
  private readonly timeoutMs: number;
  private cachedHealth: EndpointInfo | undefined;

  constructor(options: AgentTaskClientOptions) {
    this.endpoint = trimEndpoint(options.endpoint);
    // Browsers reject `fetch` when it is called with a non-window receiver, so
    // wrap the implementation in a closure instead of storing it as a method.
    const impl = options.fetchImpl ?? fetch;
    this.fetchImpl = (input, init) => impl(input, init);
    this.pollMs = options.pollMs ?? 120;
    this.timeoutMs = options.timeoutMs ?? 20000;
  }

  async health(force = false): Promise<Result<EndpointInfo>> {
    if (!force && this.cachedHealth !== undefined) return { ok: true, value: this.cachedHealth };
    try {
      const response = await this.fetchImpl(`${this.endpoint}/healthz`);
      if (!response.ok) return failure("INTERNAL", `Agent backend health check returned HTTP ${response.status}.`);
      const body = await response.json() as { provider?: unknown; mode?: unknown };
      const info: EndpointInfo = {
        source: sourceFromHealth(body),
        provider: typeof body.provider === "string" ? body.provider : "unknown",
        mode: body.mode === "real" ? "real" : "mock",
      };
      this.cachedHealth = info;
      return { ok: true, value: info };
    } catch {
      return failure("INTERNAL", "Agent backend is unreachable.");
    }
  }

  async createTask(input: CreateTaskInput, signal?: AbortSignal): Promise<Result<TaskAccepted>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/agent/tasks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          graphId: input.summary.graphId,
          expectedRevision: input.summary.revision,
          instruction: input.instruction,
          graph: input.summary,
          ...(input.plan === undefined ? {} : { plan: input.plan }),
          ...(input.promptVersion === undefined ? {} : { promptVersion: input.promptVersion }),
        }),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch {
      if (signal?.aborted) return failure("CANCELLED", "The suggestion request was cancelled.");
      return failure("INTERNAL", "Agent backend did not accept the request.");
    }
    if (response.status !== 202) {
      let detail = `HTTP ${response.status}`;
      try {
        const body = await response.json() as { error?: { code?: string; message?: string } };
        if (typeof body.error?.message === "string") detail = `${body.error.code ?? "ERROR"} · ${body.error.message}`;
      } catch { /* keep the status */ }
      return failure("INTERNAL", `Agent backend rejected the task: ${detail}`);
    }
    try {
      const accepted = await response.json() as { taskId?: unknown };
      if (typeof accepted.taskId !== "string" || accepted.taskId.length === 0) {
        return failure("INVALID_SCHEMA", "Agent backend did not return a task ID.");
      }
      return { ok: true, value: { taskId: accepted.taskId } };
    } catch {
      return failure("INVALID_SCHEMA", "Agent backend returned a malformed task response.");
    }
  }

  async snapshot(taskId: string): Promise<Result<TaskSnapshot>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/agent/tasks/${encodeURIComponent(taskId)}`);
    } catch {
      return failure("INTERNAL", `Agent task ${taskId} could not be read.`);
    }
    if (response.status === 404) return failure("NOT_FOUND", `Agent task ${taskId} does not exist.`);
    if (!response.ok) return failure("INTERNAL", `Agent task ${taskId} could not be read (HTTP ${response.status}).`);
    try {
      return normalizeSnapshot(taskId, await response.json());
    } catch {
      return failure("INVALID_SCHEMA", `Agent task ${taskId} returned a malformed snapshot.`);
    }
  }

  /** Read events after a cursor; duplicates are dropped and a jump is reported. */
  async events(taskId: string, afterSequence: number): Promise<Result<MergedEvents>> {
    const after = Math.max(0, Math.trunc(afterSequence));
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/agent/tasks/${encodeURIComponent(taskId)}/events?after=${after}`);
    } catch {
      return failure("INTERNAL", `Agent events for ${taskId} could not be read.`);
    }
    if (response.status === 404) return failure("NOT_FOUND", `Agent task ${taskId} does not exist.`);
    if (!response.ok) return failure("INTERNAL", `Agent events for ${taskId} could not be read (HTTP ${response.status}).`);
    try {
      const body = await response.json() as { events?: unknown };
      if (!Array.isArray(body.events)) return failure("INVALID_SCHEMA", "Agent events response is malformed.");
      return { ok: true, value: mergeEvents([], body.events as ExecutionEvent[], after) };
    } catch {
      return failure("INVALID_SCHEMA", "Agent events response is malformed.");
    }
  }

  /**
   * Ask the backend to cancel. A finished task is reported as already finished
   * rather than as a confirmed cancel.
   */
  async cancel(taskId: string): Promise<Result<{ readonly accepted: boolean; readonly terminal?: AgentTaskStatus }>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}/agent/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
    } catch {
      return failure("INTERNAL", `Cancel for ${taskId} could not be delivered.`);
    }
    if (response.status === 404) {
      const snapshot = await this.snapshot(taskId);
      if (snapshot.ok) return { ok: true, value: { accepted: false, terminal: snapshot.value.status } };
      return failure("NOT_FOUND", `Agent task ${taskId} does not exist.`);
    }
    if (!response.ok) return failure("INTERNAL", `Cancel for ${taskId} returned HTTP ${response.status}.`);
    return { ok: true, value: { accepted: true } };
  }

  async waitForTerminal(taskId: string, options: TerminalWaitOptions = {}): Promise<Result<TaskSnapshot>> {
    const deadline = Date.now() + (options.timeoutMs ?? this.timeoutMs);
    const pollMs = options.pollMs ?? this.pollMs;
    while (Date.now() < deadline) {
      if (options.signal?.aborted) return failure("CANCELLED", "The suggestion request was cancelled.");
      const snapshot = await this.snapshot(taskId);
      if (!snapshot.ok) return snapshot;
      if (snapshot.value.terminal) return snapshot;
      try {
        await wait(pollMs, options.signal);
      } catch {
        return failure("CANCELLED", "The suggestion request was cancelled.");
      }
    }
    return failure("INTERNAL", `Agent task ${taskId} did not finish in time.`);
  }

  /** Convenience path: health, create, wait, parse. Source comes from the task. */
  async suggest(input: CreateTaskInput, options: TerminalWaitOptions & { readonly onTaskId?: (taskId: string) => void } = {}): Promise<Result<Suggestion>> {
    const health = await this.health();
    if (!health.ok) return health;
    const created = await this.createTask(input, options.signal);
    if (!created.ok) return created;
    options.onTaskId?.(created.value.taskId);
    const snapshot = await this.waitForTerminal(created.value.taskId, options);
    if (!snapshot.ok) return snapshot;
    const terminal = snapshot.value;
    if (terminal.status !== "succeeded") {
      return failure(terminal.error?.code ?? "INTERNAL", `${sourceLabel(terminal.source)} 的任务失败：${terminal.error?.message ?? "did not succeed"}`);
    }
    const tools = parseToolCalls(terminal.result?.tools);
    if (!tools.ok) return tools;
    return {
      ok: true,
      value: {
        taskId: created.value.taskId,
        source: terminal.source,
        provider: terminal.provider,
        model: terminal.result?.model ?? "unknown",
        tools: tools.value,
        latencyMs: terminal.result?.latencyMs ?? 0,
      },
    };
  }
}

export interface SuggestionOptions {
  readonly endpoint: string;
  readonly instruction: string;
  readonly summary: AgentGraphSummary;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly pollMs?: number;
  readonly timeoutMs?: number;
  readonly onTaskId?: (taskId: string) => void;
}

/** Back-compat convenience wrapper used by the isolated pilot page. */
export async function fetchSuggestion(options: SuggestionOptions): Promise<Result<Suggestion>> {
  const client = new AgentTaskClient({
    endpoint: options.endpoint,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return client.suggest(
    { instruction: options.instruction, summary: options.summary },
    {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onTaskId === undefined ? {} : { onTaskId: options.onTaskId }),
    },
  );
}

export async function describeEndpoint(
  endpoint: string, fetchImpl: typeof fetch = fetch,
): Promise<Result<EndpointInfo>> {
  return new AgentTaskClient({ endpoint, fetchImpl }).health();
}

export async function cancelTask(
  endpoint: string, taskId: string, fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await new AgentTaskClient({ endpoint, fetchImpl }).cancel(taskId);
}
