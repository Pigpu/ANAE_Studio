import { createScriptedProvider } from "../../agent-runtime/src/scripted.ts";
import { AgentTaskService } from "../../agent-runtime/src/service.ts";
import { startApiServer } from "./server.ts";

/**
 * Explicit test entry. Nothing real is called: the provider is a scripted test
 * double, and every task is labelled `mock` in its events and in /healthz.
 */

const port = Number(process.env.ANAE_API_PORT ?? "8788");
const timeoutMs = Number(process.env.ANAE_AGENT_TIMEOUT_MS ?? "5000");
const delayMs = Number(process.env.ANAE_SCRIPT_DELAY_MS ?? "120");

const provider = createScriptedProvider({ delayMs });
const service = new AgentTaskService({ provider, timeoutMs, mode: "mock" });
const started = await startApiServer({ service, providerId: provider.id, mode: "mock", port });
console.log(`[anae-agent-api] SCRIPTED TEST DOUBLE on http://127.0.0.1:${started.port} stage=suggestions-only`);