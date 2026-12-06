import type { Result } from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import type { ProviderInput, ProviderReply, TextProvider } from "./provider.ts";

/**
 * Explicit scripted provider for local tests and browser fixtures. It is only
 * constructed by its own entry point; the environment switch never selects it.
 */

export interface ScriptedProviderOptions {
  readonly delayMs?: number;
  readonly model?: string;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }, { once: true });
  });
}

export function createScriptedProvider(options: ScriptedProviderOptions = {}): TextProvider {
  const delayMs = options.delayMs ?? 120;
  const model = options.model ?? "scripted-test-double";
  return {
    id: "scripted",
    async complete(input: ProviderInput): Promise<Result<ProviderReply>> {
      const started = Date.now();
      try {
        await sleep(delayMs, input.signal);
      } catch {
        return { ok: false, error: { code: "CANCELLED", message: "The scripted provider was cancelled." } };
      }
      // Known recipes first: they work on an empty canvas, where there is no
      // output yet. The reply is one sentinel add-node; the host validates the
      // numbers and builds the graph.
      const recipeReply = (moduleId: string, parameters: Record<string, number>) => {
        const tools: AgentToolCall[] = [
          { tool: "add-node", nodeId: "recipe", moduleId, moduleVersion: "0.1.0", parameters },
        ];
        return {
          ok: true as const,
          value: { tools, model, latencyMs: Date.now() - started, rawText: JSON.stringify({ tools }) },
        };
      };
      const allowsRecipe = (id: string) => input.graph.catalog?.some(entry => entry.id === id && entry.version === "0.1.0") === true;
      if (allowsRecipe("anae.recipe.forge") && /打铁|铁砧|anvil|forge/i.test(input.instruction)) {
        const longer = /长|慢|大/.test(input.instruction);
        return recipeReply("anae.recipe.forge", { ringSeconds: longer ? 1.0 : 0.7 });
      }
      if (allowsRecipe("anae.recipe.shield") && /护盾|shield/i.test(input.instruction)) {
        const slower = /慢|长|久/.test(input.instruction);
        return recipeReply("anae.recipe.shield", { expandSeconds: slower ? 0.9 : 0.45 });
      }
      const output = input.graph.output;
      if (output === null) {
        return { ok: false, error: { code: "INVALID_GRAPH", message: "The graph has no output to insert a gain before." } };
      }
      if (/空间感|混响/.test(input.instruction)) {
        // A model only proposes the reverb. Keeping the original level is the
        // editor's job (M4-06d), so the double must not pre-compensate: the
        // client is what has to notice the dry-path loss and measure it.
        const tools: AgentToolCall[] = [
          {
            tool: "add-node", nodeId: "space-reverb", moduleId: "anae.reverb", moduleVersion: "0.1.0",
            parameters: { wet: 0.3, tailSeconds: 1 },
          },
          {
            tool: "connect", connectionId: `${output.nodeId}-space-reverb`,
            from: { nodeId: output.nodeId, portId: output.portId },
            to: { nodeId: "space-reverb", portId: "audioIn" },
          },
          { tool: "set-output", output: { nodeId: "space-reverb", portId: "audioOut" } },
        ];
        return {
          ok: true,
          value: { tools, model, latencyMs: Date.now() - started, rawText: JSON.stringify({ tools }) },
        };
      }
      const tools: AgentToolCall[] = [
        {
          tool: "add-node", nodeId: "agent-gain", moduleId: "anae.gain", moduleVersion: "0.1.0",
          parameters: { gain: 0.25 },
        },
        {
          tool: "connect", connectionId: `${output.nodeId}-agent-gain`,
          from: { nodeId: output.nodeId, portId: output.portId },
          to: { nodeId: "agent-gain", portId: "audioIn" },
        },
        { tool: "set-output", output: { nodeId: "agent-gain", portId: "audioOut" } },
      ];
      return {
        ok: true,
        value: { tools, model, latencyMs: Date.now() - started, rawText: JSON.stringify({ tools }) },
      };
    },
  };
}
