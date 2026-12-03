import type { Result } from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import { parseProposal } from "../../../packages/agent-tools/src/index.ts";

/**
 * Text provider adapter. Configuration comes from backend environment
 * variables; the API key is only ever sent in the request header and never
 * appears in errors, logs or the task record.
 */

export interface GraphSummary {
  readonly graphId: string;
  readonly revision: number;
  readonly nodeCount: number;
  readonly modules: readonly string[];
  readonly output: { readonly nodeId: string; readonly portId: string } | null;
}

export interface ProviderInput {
  readonly instruction: string;
  readonly graph: GraphSummary;
  readonly signal: AbortSignal;
}

export interface ProviderReply {
  readonly tools: readonly AgentToolCall[];
  readonly model: string;
  readonly latencyMs: number;
  readonly rawText: string;
}

export interface TextProvider {
  readonly id: string;
  complete(input: ProviderInput): Promise<Result<ProviderReply>>;
}

export interface ProviderEnv {
  readonly ANAE_AGENT_PROVIDER?: string;
  readonly ANAE_AGENT_BASE_URL?: string;
  readonly ANAE_AGENT_MODEL?: string;
  readonly ANAE_AGENT_API_KEY?: string;
  readonly ANAE_AGENT_TIMEOUT_MS?: string;
}

export const agentSystemPrompt = [
  "You are a constrained audio-graph editor.",
  "Reply with JSON only: {\"tools\": [...]} and nothing else.",
  "Approved tools:",
  "- {\"tool\":\"add-node\",\"nodeId\":\"...\",\"moduleId\":\"...\",\"moduleVersion\":\"...\",\"parameters\":{\"...\":number}}",
  "- {\"tool\":\"connect\",\"connectionId\":\"...\",\"from\":{\"nodeId\":\"...\",\"portId\":\"...\"},\"to\":{\"nodeId\":\"...\",\"portId\":\"...\"}}",
  "- {\"tool\":\"set-output\",\"output\":{\"nodeId\":\"...\",\"portId\":\"...\"}}",
  "Use only modules from the supplied graph summary. Never invent tools.",
].join("\n");

function failure(code: "INTERNAL" | "INVALID_SCHEMA" | "UNSUPPORTED_CAPABILITY" | "CANCELLED", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

/**
 * Build the provider from environment variables. Missing configuration is a
 * clear error, not a silent fallback. The scripted test double is created by
 * its own entry point and is never selected through this environment switch.
 */
export function createProviderFromEnv(env: ProviderEnv): Result<TextProvider> {
  const provider = env.ANAE_AGENT_PROVIDER?.trim();
  if (provider === undefined || provider.length === 0) {
    return failure("INTERNAL", "Agent provider is not configured: set ANAE_AGENT_PROVIDER=openai-compatible.");
  }
  if (provider !== "openai-compatible") {
    return failure("INTERNAL", `Agent provider ${provider} is not supported; use openai-compatible or the explicit test entry.`);
  }
  const missing: string[] = [];
  const baseUrl = env.ANAE_AGENT_BASE_URL?.trim();
  const model = env.ANAE_AGENT_MODEL?.trim();
  const apiKey = env.ANAE_AGENT_API_KEY?.trim();
  if (baseUrl === undefined || baseUrl.length === 0) missing.push("ANAE_AGENT_BASE_URL");
  if (model === undefined || model.length === 0) missing.push("ANAE_AGENT_MODEL");
  if (apiKey === undefined || apiKey.length === 0) missing.push("ANAE_AGENT_API_KEY");
  if (missing.length > 0) {
    return failure("INTERNAL", `Agent provider is missing configuration: ${missing.join(", ")}.`);
  }
  const timeoutMs = Number(env.ANAE_AGENT_TIMEOUT_MS ?? "8000");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return failure("INTERNAL", "ANAE_AGENT_TIMEOUT_MS must be a positive number.");
  }
  return { ok: true, value: createOpenAiCompatibleProvider({ baseUrl: baseUrl!, model: model!, apiKey: apiKey!, timeoutMs }) };
}

export interface OpenAiCompatibleOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

function contentOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const message = (choices[0] as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) return undefined;
  const content = (message as { content?: unknown }).content;
  return typeof content === "string" ? content : undefined;
}

export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): TextProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    id: "openai-compatible",
    async complete(input: ProviderInput): Promise<Result<ProviderReply>> {
      const started = Date.now();
      const timeout = AbortSignal.timeout(options.timeoutMs);
      let signal: AbortSignal;
      try {
        signal = AbortSignal.any([input.signal, timeout]);
      } catch {
        signal = timeout;
      }
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({
            model: options.model,
            temperature: 0,
            messages: [
              { role: "system", content: agentSystemPrompt },
              { role: "user", content: JSON.stringify({ instruction: input.instruction, graph: input.graph }) },
            ],
          }),
          signal,
        });
      } catch (error) {
        if (input.signal.aborted) return failure("CANCELLED", "The provider request was cancelled.");
        if (timeout.aborted) return failure("INTERNAL", `timeout: provider did not answer within ${options.timeoutMs} ms.`);
        return failure("INTERNAL", `Provider request failed: ${error instanceof Error ? error.name : "unknown error"}.`);
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return failure("INTERNAL", `provider authentication failed (${response.status}).`);
        }
        return failure("INTERNAL", `Provider responded with HTTP ${response.status}.`);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return failure("INVALID_SCHEMA", "Provider reply is not JSON.");
      }
      const content = contentOf(body);
      if (content === undefined) return failure("INVALID_SCHEMA", "Provider reply has no assistant content.");
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return failure("INVALID_SCHEMA", "Assistant content is not a JSON proposal.");
      }
      const proposal = parseProposal(parsed);
      if (!proposal.ok) return proposal;
      const model = typeof (body as { model?: unknown }).model === "string"
        ? (body as { model: string }).model
        : options.model;
      return {
        ok: true,
        value: { tools: proposal.value.tools, model, latencyMs: Date.now() - started, rawText: content },
      };
    },
  };
}