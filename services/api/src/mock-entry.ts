import { createScriptedProvider } from "../../agent-runtime/src/scripted.ts";
import { AgentTaskService } from "../../agent-runtime/src/service.ts";
import { startApiServer } from "./server.ts";

/**
 * Explicit test entry. Nothing real is called: the provider is a scripted test
 * double, and every task is labelled `scripted` (mode `mock`) in its snapshot,
 * events and /healthz so it can never be mistaken for a real model.
 */

const log = (line: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...line }));

const port = Number(process.env.ANAE_API_PORT ?? "8788");
const timeoutMs = Number(process.env.ANAE_AGENT_TIMEOUT_MS ?? "5000");
const delayMs = Number(process.env.ANAE_SCRIPT_DELAY_MS ?? "120");

const provider = createScriptedProvider({ delayMs });
const service = new AgentTaskService({
  provider,
  timeoutMs,
  mode: "mock",
  onTerminal: snapshot => log({
    event: "task.terminal",
    taskId: snapshot.taskId,
    source: snapshot.source,
    provider: snapshot.provider,
    mode: snapshot.mode,
    status: snapshot.status,
    latencyMs: snapshot.result?.latencyMs ?? null,
    model: snapshot.result?.model ?? null,
    errorCode: snapshot.error?.code ?? null,
  }),
});
const started = await startApiServer({
  service, providerId: provider.id, mode: "mock", port, log,
});
log({
  event: "server.ready",
  port: started.port,
  provider: provider.id,
  mode: "mock",
  source: "scripted",
  stage: "suggestions-only",
});