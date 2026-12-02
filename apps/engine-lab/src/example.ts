import type { NodeDefinition, SoundGraph } from "../../../packages/contracts/src/index.ts";

export const modules: readonly NodeDefinition[] = [
  {
    id: "anae.sine", version: "0.1.0", description: "A sine wave with adjustable pitch.",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
    ],
  },
  {
    id: "anae.gain", version: "0.1.0", description: "An amplitude multiplier.",
    inputs: [{ id: "audioIn", kind: "audio" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "gain", description: "Amplitude", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true },
    ],
  },
];

export const toneGraph: SoundGraph = {
  schemaVersion: "0.1.0",
  graphId: "engine-lab-tone",
  revision: 0,
  seed: 42,
  layers: [{ id: "tone", name: "Tone", locked: false }],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "tone", parameters: { frequency: 440 } },
    { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "tone", parameters: { gain: 0.6 } },
  ],
  connections: [{ id: "sine-to-gain", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } }],
  timeline: [],
  output: { nodeId: "amp", portId: "audioOut" },
};

export const triangleGraph: SoundGraph = {
  ...toneGraph,
  graphId: "engine-lab-triangle",
  nodes: toneGraph.nodes.map((node) => node.id === "osc" ? { ...node, moduleId: "lab.triangle" } : node),
};
