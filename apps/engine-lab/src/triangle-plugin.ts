import type { Plugin } from "../../../packages/contracts/src/index.ts";

export const trianglePlugin: Plugin<BaseAudioContext, OscillatorNode> = {
  manifest: {
    schemaVersion: "0.1.0",
    id: "lab.triangle-plugin",
    version: "0.1.0",
    pluginApiVersion: "0.1.0",
    category: "generator",
    description: "A triangle-wave source for the Engine Lab.",
    backendIds: ["webaudio"],
    realtime: true,
    offline: true,
    modules: [{
      id: "lab.triangle",
      version: "0.1.0",
      description: "A triangle oscillator with adjustable pitch and a brighter sound than a sine wave.",
      inputs: [],
      outputs: [{ id: "audioOut", kind: "audio" }],
      parameters: [{
        id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440,
        automatable: true,
      }],
    }],
  },
  renderer: {
    backendId: "webaudio",
    createNode(_, context) {
      const oscillator = context.createOscillator();
      oscillator.type = "triangle";
      return { ok: true, value: oscillator };
    },
  },
};
