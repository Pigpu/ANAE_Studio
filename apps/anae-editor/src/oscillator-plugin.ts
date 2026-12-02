import type { ContractError, NodeDefinition, Plugin, Result } from "../../../packages/contracts/src/index.ts";

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function waveformModule(id: string, description: string): NodeDefinition {
  return {
    id,
    version: "0.1.0",
    description,
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" as const }],
    parameters: [{
      id: "frequency",
      description: "Pitch",
      unit: "Hz" as const,
      minimum: 20,
      maximum: 8000,
      default: 440,
      automatable: true,
    }],
  };
}

export const waveformPlugin: Plugin<BaseAudioContext, OscillatorNode> = {
  manifest: {
    schemaVersion: "0.1.0",
    id: "anae.waveform-plugin",
    version: "0.1.0",
    pluginApiVersion: "0.1.0",
    category: "generator",
    description: "Triangle, square and sawtooth oscillators for the ANAE editor.",
    backendIds: ["webaudio"],
    realtime: true,
    offline: true,
    modules: [
      waveformModule("anae.triangle", "Triangle oscillator with a soft, odd-harmonic tone."),
      waveformModule("anae.square", "Square oscillator with a bright, hollow odd-harmonic tone."),
      waveformModule("anae.sawtooth", "Sawtooth oscillator with a bright, full harmonic series."),
    ],
  },
  renderer: {
    backendId: "webaudio",
    createNode(instance, context) {
      const waveform = instance.moduleId === "anae.triangle" ? "triangle"
        : instance.moduleId === "anae.square" ? "square"
          : instance.moduleId === "anae.sawtooth" ? "sawtooth"
            : undefined;
      if (waveform === undefined) return failure("UNKNOWN_MODULE", `No waveform for ${instance.moduleId}.`);
      const oscillator = context.createOscillator();
      oscillator.type = waveform;
      return { ok: true, value: oscillator };
    },
  },
};