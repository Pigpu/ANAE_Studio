import { createProviderFromEnv } from "../../agent-runtime/src/provider.ts";
import { AgentTaskService } from "../../agent-runtime/src/service.ts";
import { startApiServer } from "./server.ts";
import { taskTerminalLogLine } from "./task-log.ts";

/**
 * Real entry: one provider configured from backend environment variables.
 * A missing or unusable configuration stops the process with a clear message.
 * Secrets are never printed.
 */

const log = (line: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...line }));

const provider = createProviderFromEnv(process.env);
if (!provider.ok) {
  console.error(`[anae-agent-api] ${provider.error.code}: ${provider.error.message}`);
  process.exit(1);
}

const port = Number(process.env.ANAE_API_PORT ?? "8787");
if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) {
  console.error("[anae-agent-api] INTERNAL: ANAE_API_PORT must be a valid port number.");
  process.exit(1);
}
const timeoutMs = Number(process.env.ANAE_AGENT_TIMEOUT_MS ?? "8000");
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error("[anae-agent-api] INTERNAL: ANAE_AGENT_TIMEOUT_MS must be a positive number.");
  process.exit(1);
}

const service = new AgentTaskService({
  provider: provider.value,
  timeoutMs,
  mode: "real",
  onTerminal: snapshot => log(taskTerminalLogLine(snapshot)),
});
const started = await startApiServer({
  service, providerId: provider.value.id, mode: "real", port, log,
});
log({
  event: "server.ready",
  port: started.port,
  provider: provider.value.id,
  mode: "real",
  source: "real",
  stage: "suggestions-only",
});