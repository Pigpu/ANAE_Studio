import type { ExecutionEvent } from "../../contracts/src/index.ts";
import { isTerminalEvent, mergeEvents } from "./index.ts";

/**
 * User-facing task progress. It only consumes validated, contiguous events and
 * never lets a second task or a replayed page create duplicate steps.
 */
export type AgentStepStatus = "running" | "done" | "failed" | "cancelled";

export interface AgentStep {
  readonly sequence: number;
  readonly kind: "started" | "plan" | "tool" | "succeeded" | "failed" | "cancelled";
  readonly title: string;
  readonly detail: string;
  readonly status: AgentStepStatus;
}

export interface AgentProgress {
  readonly taskId: string;
  readonly cursor: number;
  readonly steps: readonly AgentStep[];
  readonly terminal: boolean;
  readonly pending: readonly ExecutionEvent[];
}

export function emptyProgress(taskId: string): AgentProgress {
  return { taskId, cursor: 0, steps: [], terminal: false, pending: [] };
}

function payloadOf(event: ExecutionEvent): Record<string, unknown> {
  const payload = event.payload;
  return payload !== null && typeof payload === "object" ? payload as Record<string, unknown> : {};
}

function stepFor(event: ExecutionEvent): AgentStep {
  const payload = payloadOf(event);
  if (event.type === "agent.started") {
    const graphId = typeof payload.graphId === "string" ? payload.graphId : "";
    return { sequence: event.sequence, kind: "started", title: "开始处理", detail: graphId === "" ? "" : `工程 ${graphId}`, status: "done" };
  }
  if (event.type === "agent.plan") {
    return { sequence: event.sequence, kind: "plan", title: "制定计划", detail: typeof payload.summary === "string" ? payload.summary : "", status: "done" };
  }
  if (event.type === "agent.tool.started") {
    return { sequence: event.sequence, kind: "tool", title: "请求模型建议", detail: typeof payload.summary === "string" ? payload.summary : "", status: "running" };
  }
  if (event.type === "agent.tool.finished") {
    const outcome = payload.outcome !== null && typeof payload.outcome === "object" ? payload.outcome as Record<string, unknown> : {};
    const failed = outcome.status === "failed";
    return {
      sequence: event.sequence, kind: "tool", title: failed ? "模型建议失败" : "模型建议完成",
      detail: typeof outcome.summary === "string" ? outcome.summary : "", status: failed ? "failed" : "done",
    };
  }
  if (event.type === "agent.succeeded") {
    return { sequence: event.sequence, kind: "succeeded", title: "任务完成", detail: "", status: "done" };
  }
  if (event.type === "agent.failed") {
    const error = payload.error !== null && typeof payload.error === "object" ? payload.error as Record<string, unknown> : {};
    return {
      sequence: event.sequence, kind: "failed", title: "任务失败",
      detail: typeof error.message === "string" ? error.message : "", status: "failed",
    };
  }
  return { sequence: event.sequence, kind: "cancelled", title: "任务已取消", detail: "", status: "cancelled" };
}

/** Merge a page for this task; events of another task are ignored. */
export function reduceProgress(state: AgentProgress, incoming: readonly ExecutionEvent[]): AgentProgress {
  if (state.terminal) return state;
  const own = incoming.filter(event => event.taskId === state.taskId);
  const merged = mergeEvents([], own, state.cursor, state.pending);
  if (merged.events.length === 0) {
    return { ...state, pending: merged.pending };
  }
  const steps = [...state.steps];
  for (const event of merged.events) {
    // A finished tool or a terminal event ends any step still shown as running.
    if (event.type === "agent.tool.finished" || isTerminalEvent(event)) {
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index]!.status === "running") steps[index] = { ...steps[index]!, status: "done" };
      }
    }
    steps.push(stepFor(event));
  }
  return {
    ...state,
    cursor: merged.cursor,
    steps,
    pending: merged.pending,
    terminal: merged.events.some(isTerminalEvent),
  };
}

/** Short plan lines in draft operation order, for the chat and the replay. */
export function planLines(operations: readonly { type: string }[]): string[] {
  const names: Record<string, string> = {
    "node.add": "添加模块",
    "connection.add": "连接端口",
    "connection.remove": "断开连接",
    "parameter.set": "调整参数",
    "envelope.set": "设置包络",
    "output.set": "设置输出",
  };
  return operations.map((operation, index) => `${index + 1}. ${names[operation.type] ?? operation.type}`);
}

export interface ReplayStep {
  readonly index: number;
  readonly kind: "node" | "connection" | "parameter" | "envelope" | "output";
  readonly label: string;
  readonly nodeId?: string;
  readonly connectionId?: string;
}

/** One canvas highlight per validated draft operation, in operation order. */
export function replaySteps(operations: readonly Record<string, unknown>[]): ReplayStep[] {
  const steps: ReplayStep[] = [];
  operations.forEach((operation, index) => {
    const type = String(operation.type ?? "");
    if (type === "node.add") {
      const node = operation.node as { id?: unknown } | undefined;
      const nodeId = typeof node?.id === "string" ? node.id : undefined;
      steps.push({ index, kind: "node", label: `添加 ${nodeId ?? "节点"}`, ...(nodeId === undefined ? {} : { nodeId }) });
      return;
    }
    if (type === "connection.add" || type === "connection.remove") {
      const connection = operation.connection as { id?: unknown; to?: { nodeId?: unknown } } | undefined;
      const connectionId = typeof connection?.id === "string" ? connection.id : undefined;
      const nodeId = typeof connection?.to?.nodeId === "string" ? connection.to.nodeId : undefined;
      steps.push({
        index, kind: "connection",
        label: `${type === "connection.add" ? "连接" : "断开"} ${connectionId ?? "连线"}`,
        ...(connectionId === undefined ? {} : { connectionId }),
        ...(nodeId === undefined ? {} : { nodeId }),
      });
      return;
    }
    if (type === "parameter.set" || type === "envelope.set") {
      const nodeId = typeof operation.nodeId === "string" ? operation.nodeId : undefined;
      const parameterId = typeof operation.parameterId === "string" ? operation.parameterId : "";
      steps.push({
        index, kind: type === "envelope.set" ? "envelope" : "parameter",
        label: `${type === "envelope.set" ? "包络" : "参数"} ${nodeId ?? ""}.${parameterId}`,
        ...(nodeId === undefined ? {} : { nodeId }),
      });
      return;
    }
    if (type === "output.set") {
      const output = operation.output as { nodeId?: unknown } | null | undefined;
      const nodeId = typeof output?.nodeId === "string" ? output.nodeId : undefined;
      steps.push({ index, kind: "output", label: `输出 ${nodeId ?? "空"}`, ...(nodeId === undefined ? {} : { nodeId }) });
    }
  });
  return steps;
}