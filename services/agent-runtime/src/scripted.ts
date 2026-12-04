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
      const output = input.graph.output;
      if (output === null) {
        return { ok: false, error: { code: "INVALID_GRAPH", message: "The graph has no output to insert a gain before." } };
      }
      if (/空间感|混响/.test(input.instruction)) {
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
          {
            tool: "add-node", nodeId: "space-makeup", moduleId: "anae.parametric-eq", moduleVersion: "0.1.0",
            parameters: { frequency: 330, q: 0.5, gain: 3.2 },
          },
          {
            tool: "connect", connectionId: "space-reverb-makeup",
            from: { nodeId: "space-reverb", portId: "audioOut" },
            to: { nodeId: "space-makeup", portId: "audioIn" },
          },
          { tool: "set-output", output: { nodeId: "space-makeup", portId: "audioOut" } },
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