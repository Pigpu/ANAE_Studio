import type { AgentTaskSnapshot } from "../../agent-runtime/src/service.ts";

/**
 * The one terminal log line shared by the standalone entries and the local
 * Studio entry. Only public task metadata is allowed here: never prompts,
 * graph bodies, credentials, headers or raw model replies.
 */
export function taskTerminalLogLine(snapshot: AgentTaskSnapshot): Record<string, unknown> {
  return {
    event: "task.terminal",
    taskId: snapshot.taskId,
    source: snapshot.source,
    provider: snapshot.provider,
    mode: snapshot.mode,
    status: snapshot.status,
    latencyMs: snapshot.result?.latencyMs ?? null,
    model: snapshot.result?.model ?? null,
    errorCode: snapshot.error?.code ?? null,
  };
}

/** Keys the terminal line may contain, including the timestamp. */
export const taskTerminalLogKeys = [
  "at", "event", "taskId", "source", "provider", "mode", "status", "latencyMs", "model", "errorCode",
] as const;

/** Keys the created line may contain, including the timestamp. */
export const taskCreatedLogKeys = [
  "at", "event", "taskId", "source", "provider", "mode", "graphId", "revision",
] as const;