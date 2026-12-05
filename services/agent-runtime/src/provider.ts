import type { Result } from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import { parseProposal } from "../../../packages/agent-tools/src/index.ts";
import type { SoundPlan } from "./plan.ts";

/**
 * Text provider adapter. The backend sends the API key in the request header
 * and keeps it out of errors, logs and task records.
 */

/** One module the model may reference, with the exact ports and ranges the SDK reports. */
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

export interface GraphSummary {
  readonly graphId: string;
  readonly revision: number;
  readonly nodeCount: number;
  /** Modules already used by the graph. Kept for existing clients. */
  readonly modules: readonly string[];
  /** Modules the model may add, queried from the public SDK before the request. */
  readonly catalog?: readonly ModuleCatalogEntry[];
  readonly output: { readonly nodeId: string; readonly portId: string } | null;
}

export interface ProviderInput {
  readonly instruction: string;
  readonly graph: GraphSummary;
  readonly signal: AbortSignal;
  /** M4-08e: the validated design plan for this task, when the host sends one. */
  readonly plan?: SoundPlan;
  /** M4-08e ablation: legacy prompt, or the features-first prompt. */
  readonly promptVersion?: "legacy" | "features";
  /** M4-20b: thinking effort for this call. Omitted keeps the provider default. */
  readonly reasoningEffort?: "none" | "low";
}

export interface ProviderReply {
  readonly tools: readonly AgentToolCall[];
  readonly model: string;
  readonly latencyMs: number;
  readonly rawText: string;
  /** Provider-reported usage, when the response carries it. */
  readonly usage?: TokenUsage;
}

export interface TextProvider {
  readonly id: string;
  complete(input: ProviderInput): Promise<Result<ProviderReply>>;
  /** Optional: one plain-text round-trip for the design-plan step. */
  completeText?(input: ProviderInput, systemPrompt: string): Promise<Result<{ content: string; model: string; latencyMs: number; usage?: TokenUsage }>>;
}

/** Catalog entries in the reserved recipe namespace. */
export function isRecipeEntry(entry: { readonly id: string }): boolean {
  return entry.id.startsWith("anae.recipe.");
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
  "Use only modules listed under graph.catalog, with the exact id and version given there.",
  "Every add-node MUST include moduleId and moduleVersion copied from graph.catalog. Never omit moduleVersion.",
  "Every connect MUST include connectionId, from and to. Every set-output MUST include output.",
  "For add-node, every parameter must be declared by that module and stay within its minimum and maximum.",
  "Connect only ports that the catalog lists for the two nodes (outputs for from, inputs for to).",
  "For a follow-up edit, keep the existing graph and change only what the instruction asks. Keep locked nodes and their parameters untouched.",
  "Example follow-up edit: {\"tools\":[{\"tool\":\"add-node\",\"nodeId\":\"space-reverb\",\"moduleId\":\"anae.reverb\",\"moduleVersion\":\"0.1.0\",\"parameters\":{\"wet\":0.25,\"tailSeconds\":0.8}},{\"tool\":\"connect\",\"connectionId\":\"amp-reverb\",\"from\":{\"nodeId\":\"gain-lower\",\"portId\":\"audioOut\"},\"to\":{\"nodeId\":\"space-reverb\",\"portId\":\"audioIn\"}},{\"tool\":\"set-output\",\"output\":{\"nodeId\":\"space-reverb\",\"portId\":\"audioOut\"}}]}",
  "graph.output is the current output endpoint, or null when the graph is empty. It is not a node: never use it as a nodeId.",
  "When asked to make a new sound, build a self-contained chain, use fresh node and connection IDs, and set-output to a newly added node. If several branches need mixing, add a new mixer with the required input count. Leave existing nodes and wires intact.",
  "The existing output and other existing nodes may have occupied inputs. The connect tool adds a wire and never replaces one. For a follow-up that adds an output effect, use the existing output as the source of a wire into a new effect.",
  "For a design with an activation and sustain, create two branches into a new mixer: a finite noise burst and resonator as the activation, and a quieter continuous oscillator (such as FM) through gain as the sustained layer. The activation should decay while the sustained layer remains audible. A fixed oscillator through an LFO on gain does not sweep pitch.",
  "For a single metallic strike, prefer anae.noise-burst (duration in seconds) into anae.modal-resonator when both are in the catalog. A short burst followed by a resonator creates the hit and its decaying ring. Sustained white noise excites the resonator for the entire preview, so do not substitute it for a single hit.",
  "Every audio input you connect must receive exactly one audio output from another node. Do not add an effect that has no source feeding it.",
  "Prefer the smallest graph that produces the requested sound. If the request cannot be expressed with these tools and modules, return an empty tools array.",
  "Never invent tools or fields.",
].join("\n");

function recipePrompt(recipes: readonly ModuleCatalogEntry[]): string {
  if (recipes.length === 0) return agentSystemPrompt;
  const recipeDescriptions: Record<string, string> = {
    "anae.recipe.forge": "blacksmith strike and metal ring",
    "anae.recipe.shield": "energy shield expansion and sustain",
    "anae.recipe.washer": "five second washing machine run with motor hum, tumbling, water and shell layers",
  };
  return [
    agentSystemPrompt,
    "This editor also offers the following sound recipes under graph.catalog.",
    ...recipes.map(entry => `${entry.id}: ${recipeDescriptions[entry.id] ?? "known sound recipe"}.`),
    'For a matching instruction, return {"tools":[{"tool":"add-node","nodeId":"recipe","moduleId":"<recipe id from the catalog>","moduleVersion":"<version from the catalog>","parameters":{}}]}.',
    "Use only the advertised recipes and their listed parameters. A recipe must be the only tool in the response.",
    "On an empty graph, create a matching recipe with the requested parameter values. Use ordinary tools for sounds outside the recipes.",
    "A recipe may also be added to a project that already has nodes. Keep the existing nodes and wires; the host appends the recipe and moves the output. Never remove or rewire them for a recipe request.",
    "On an existing recipe, include only the parameters the user wants to change. For a slower shield use expandSeconds around 0.9; for a longer metal ring use ringSeconds around 0.95.",
    "For the blacksmith strike, 余响, ring, tail or 回声 mean the metal ring, so change ringSeconds. Never add anae.reverb to make a struck metal sound ring longer.",
  ].join("\n");
}

function failure(code: "INTERNAL" | "INVALID_SCHEMA" | "UNSUPPORTED_CAPABILITY" | "CANCELLED", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

/**
 * M4-08e: the build prompt. The legacy prompt is the pre-plan text; the
 * features-first variant asks for each planned layer before trimming the graph;
 * the plan itself is appended only when the host sent a validated one.
 */
export function buildPrompt(recipes: readonly ModuleCatalogEntry[], input: Pick<ProviderInput, "plan" | "promptVersion">): string {
  const parts = [recipePrompt(recipes)];
  if (input.promptVersion === "legacy") return parts.join("\n");
  parts.push(
    "The host may send a validated sound design plan with the request.",
    "When a plan is present, first implement the audible features it asks for, then keep the graph as small as you can without dropping a planned layer.",
    "Give every planned layer its own audio path and name its nodes with the plan layer id as the prefix, for example motor-osc or shell-band.",
  );
  if (input.plan !== undefined) {
    parts.push(`Design plan (validated by the host): ${JSON.stringify(input.plan)}`);
    parts.push("Build the plan's layers in the order given. A layer you cannot express with the offered modules stays out; never merge two planned layers into one chain.");
    parts.push("When the plan says two layers share a rhythm, add one anae.lfo and connect its controlOut to the level gain modulationIn of both layers, so one control source drives them together.");
  }
  // M4-08e: the rules a proposal is checked against, stated where the model reads them.
  parts.push(
    "Tool rules (a proposal that breaks one is rejected before it touches the project):",
    "- add-node.parameters may only use the parameter ids listed for that module in graph.catalog, inside the listed minimum and maximum.",
    "- connect needs a declared output port on the from node and a declared input port on the to node; a control output goes to a control input only.",
    "- Every audio input accepts exactly one connection; an output may feed several inputs.",
    "- Refer only to node ids you added earlier in this same reply, or to graph.output.nodeId. Never name a node you only planned.",
  );
  return parts.join("\n");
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
  readonly qwenOmniText?: boolean;
  /** M4-20c: ask an OpenAI-compatible provider for a JSON object body. */
  readonly jsonMode?: boolean;
  /** DeepSeek-style thinking switch; Qwen uses `reasoning_effort` instead. */
  readonly thinkingParam?: boolean;
}

export const qwenOmniTextRequest = {
  modalities: ["text"], reasoning_effort: "none", stream: true, stream_options: { include_usage: true },
};

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export async function readQwenOmniText(response: Response): Promise<{ content: string; model: string | undefined; usage?: TokenUsage }> {
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new Error(`Expected a Qwen text stream (HTTP ${response.status}, ${response.headers.get("content-type") ?? "no content-type"}).`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let content = "";
  let model: string | undefined;
  let usage: TokenUsage | undefined;
  let bytes = 0;
  let finished = false;

  function readLine(line: string): boolean {
    if (!line.startsWith("data:")) return false;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return true;
    const chunk = JSON.parse(data) as {
      error?: unknown; model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      choices?: { delta?: { content?: string }; finish_reason?: string }[];
    };
    if (chunk.error) throw new Error("Qwen reported a stream error.");
    if (typeof chunk.model === "string") model = chunk.model;
    if (chunk.usage !== null && typeof chunk.usage === "object" && typeof chunk.usage.prompt_tokens === "number") {
      usage = {
        promptTokens: chunk.usage.prompt_tokens,
        completionTokens: chunk.usage.completion_tokens ?? 0,
        totalTokens: chunk.usage.total_tokens ?? 0,
      };
    }
    const choice = chunk.choices?.[0];
    if (typeof choice?.delta?.content === "string") content += choice.delta.content;
    if (choice?.finish_reason) finished = choice.finish_reason === "stop";
    return false;
  }

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        readLine(pending + decoder.decode());
        break;
      }
      bytes += value.byteLength;
      if (bytes > 256 * 1024) throw new Error("Qwen text stream exceeds the response limit.");
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (readLine(line)) {
          if (!finished) throw new Error("Qwen text stream did not finish successfully.");
          return { content, model, ...(usage === undefined ? {} : { usage }) };
        }
      }
    }
    if (!finished) throw new Error("Qwen text stream did not finish successfully.");
    return { content, model, ...(usage === undefined ? {} : { usage }) };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Resolve a missing model field using the request's exact SDK module catalog. */
function resolveOmittedModuleVersions(proposal: unknown, catalog: readonly ModuleCatalogEntry[]): unknown {
  if (!isRecord(proposal) || !Array.isArray(proposal.tools) || catalog.length === 0) return proposal;
  return {
    ...proposal,
    tools: proposal.tools.map((tool: unknown) => {
      if (!isRecord(tool) || tool.tool !== "add-node" || typeof tool.moduleId !== "string" || Object.hasOwn(tool, "moduleVersion")) return tool;
      const versions = new Set(catalog.filter(entry => entry.id === tool.moduleId).map(entry => entry.version));
      if (versions.size !== 1) return tool;
      return { ...tool, moduleVersion: versions.values().next().value };
    }),
  };
}

export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): TextProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;

  /** One chat round-trip, shared by the proposal path and the plan path. */
  async function postChat(
    messages: readonly { readonly role: "system" | "user"; readonly content: string }[], signalIn: AbortSignal,
    reasoningEffort?: "none" | "low",
  ): Promise<Result<{ content: string; model: string; latencyMs: number; usage?: TokenUsage }>> {
    const started = Date.now();
    const timeout = AbortSignal.timeout(options.timeoutMs);
    let signal: AbortSignal;
    try {
      signal = AbortSignal.any([signalIn, timeout]);
    } catch {
      signal = timeout;
    }
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        ...(options.qwenOmniText || options.jsonMode ? { redirect: "error" as const } : {}),
        headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify({
          model: options.model,
          temperature: 0,
          ...(options.qwenOmniText
            ? { ...qwenOmniTextRequest, ...(reasoningEffort === undefined ? {} : { reasoning_effort: reasoningEffort }) }
            : {}),
          ...(options.jsonMode === true ? { response_format: { type: "json_object" } } : {}),
          ...(options.thinkingParam === true ? {
            thinking: { type: reasoningEffort === "low" ? "enabled" : "disabled" },
            ...(reasoningEffort === "low" ? { reasoning_effort: "low" } : {}),
          } : {}),
          messages,
        }),
        signal,
      });
    } catch (error) {
      if (signalIn.aborted) return failure("CANCELLED", "The provider request was cancelled.");
      if (timeout.aborted) return failure("INTERNAL", `timeout: provider did not answer within ${options.timeoutMs} ms.`);
      return failure("INTERNAL", `Provider request failed: ${error instanceof Error ? error.name : "unknown error"}.`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403) {
        return failure("INTERNAL", `provider authentication failed (${response.status}).`);
      }
      return failure("INTERNAL", `Provider responded with HTTP ${response.status}.`);
    }
    let content: string | undefined;
    let model = options.model;
    let usage: TokenUsage | undefined;
    try {
      if (options.qwenOmniText) {
        const stream = await readQwenOmniText(response);
        content = stream.content;
        model = stream.model ?? model;
        usage = stream.usage;
      } else {
        const body = await response.json() as {
          model?: unknown;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        content = contentOf(body);
        if (typeof body?.model === "string") model = body.model;
        if (typeof body?.usage?.prompt_tokens === "number") {
          usage = {
            promptTokens: body.usage.prompt_tokens,
            completionTokens: body.usage.completion_tokens ?? 0,
            totalTokens: body.usage.total_tokens ?? 0,
          };
        }
      }
    } catch (error) {
      if (signalIn.aborted) return failure("CANCELLED", "The provider request was cancelled.");
      if (timeout.aborted) return failure("INTERNAL", `timeout: provider did not answer within ${options.timeoutMs} ms.`);
      const detail = error instanceof Error ? ` (${error.message})` : "";
      return failure("INVALID_SCHEMA", options.qwenOmniText
        ? `Provider text stream is invalid${detail}.`
        : `Provider reply is not JSON${detail}.`);
    }
    if (content === undefined) return failure("INVALID_SCHEMA", "Provider reply has no assistant content.");
    return { ok: true, value: { content, model, latencyMs: Date.now() - started, ...(usage === undefined ? {} : { usage }) } };
  }

  return {
    id: "openai-compatible",
    async completeText(input: ProviderInput, systemPrompt: string): Promise<Result<{ content: string; model: string; latencyMs: number; usage?: TokenUsage }>> {
      return postChat([
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify({ instruction: input.instruction, graph: input.graph }) },
      ], input.signal, input.reasoningEffort);
    },
    async complete(input: ProviderInput): Promise<Result<ProviderReply>> {
      const recipes = input.graph.catalog?.filter(entry => isRecipeEntry(entry)) ?? [];
      const reply = await postChat([
        { role: "system", content: buildPrompt(recipes, input) },
        { role: "user", content: JSON.stringify({ instruction: input.instruction, graph: input.graph }) },
      ], input.signal);
      if (!reply.ok) return reply;
      const { content, model, latencyMs, usage } = reply.value;
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return failure("INVALID_SCHEMA", "Assistant content is not a JSON proposal.");
      }
      // Some models return the tool array without its envelope. Validate the
      // very same tools after restoring the wrapper at the provider boundary.
      const wrapped = Array.isArray(parsed) ? { tools: parsed } : parsed;
      const proposal = parseProposal(resolveOmittedModuleVersions(wrapped, input.graph.catalog ?? []));
      if (!proposal.ok) return proposal;
      const unofferedRecipe = proposal.value.tools.some(tool => tool.tool === "add-node"
        && tool.moduleId.startsWith("anae.recipe.")
        && !recipes.some(entry => entry.id === tool.moduleId && entry.version === tool.moduleVersion));
      if (unofferedRecipe) return failure("UNSUPPORTED_CAPABILITY", "This client did not offer the requested sound recipe.");
      return {
        ok: true,
        value: { tools: proposal.value.tools, model, latencyMs, rawText: content, ...(usage === undefined ? {} : { usage }) },
      };
    },
  };
}
