// M2-R-12 nested subgraph fixtures shared by the browser render input and the
// expansion analysis.

import type { NodeDefinition, SoundGraph, TimelineEvent } from "../../../packages/contracts/src/index.ts";
import type { SubgraphDefinitionV2 } from "../../../packages/soundgraph/src/subgraph.ts";

const layer = [{ id: "main", name: "Main", locked: false }];
export const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const sourceNode = (id: string, atSeconds: number) => ({
  id, moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main", parameters: { atSeconds },
});
const sineNode = (id: string, frequency: number) => ({
  id, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency },
});
const gateNode = (id: string) => ({ id, moduleId: "anae.gate", moduleVersion: "0.1.0", layerId: "main", parameters: {} });
const gainNode = (id: string, gain = 0.5) => ({ id, moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain } });
const lfoNode = (id: string) => ({ id, moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate: 2, depth: 0.5 } });
const callNode = (id: string, definition: SubgraphDefinitionV2, parameters: Record<string, number> = {}, envelopes?: SoundGraph["nodes"][number]["envelopes"]) => ({
  id, moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters, ...(envelopes === undefined ? {} : { envelopes }),
});

export const lfoDefinition: NodeDefinition = {
  id: "anae.lfo", version: "0.1.0", description: "Low-frequency oscillator",
  inputs: [], outputs: [{ id: "controlOut", kind: "control" }],
  parameters: [
    { id: "rate", description: "Rate", unit: "Hz", minimum: 0.1, maximum: 20, default: 4, automatable: false },
    { id: "depth", description: "Depth", unit: "ratio", minimum: 0, maximum: 1, default: 0.5, automatable: false },
  ],
};

export const innerGate: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r12-inner-gate", version: "0.1.0",
  description: "Gate with audio and event ports",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "gate", portId: "audioIn" }] },
    { id: "openIn", kind: "event", targets: [{ nodeId: "gate", portId: "open" }] },
    { id: "closeIn", kind: "event", targets: [{ nodeId: "gate", portId: "close" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gate", portId: "audioOut" } }],
  parameters: [], nodes: [gateNode("gate")], connections: [],
};

export const innerGain: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r12-inner-gain", version: "0.1.0",
  description: "Gain with a public level parameter and a control input",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "gain", portId: "audioIn" }] },
    { id: "mod", kind: "control", targets: [{ nodeId: "gain", portId: "modulationIn" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
  parameters: [{
    id: "level", description: "Level", unit: "linear", minimum: 0, maximum: 2, default: 0.5, automatable: true,
    targets: [{ nodeId: "gain", parameterId: "gain", scale: 0.5, offset: 0 }],
  }],
  nodes: [gainNode("gain")], connections: [],
};

export const outerWrapGate: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r12-outer-gate", version: "0.1.0",
  description: "First level wrapping the inner gate",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "inner", portId: "audioIn" }] },
    { id: "openIn", kind: "event", targets: [{ nodeId: "inner", portId: "openIn" }] },
    { id: "closeIn", kind: "event", targets: [{ nodeId: "inner", portId: "closeIn" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
  parameters: [],
  nodes: [callNode("inner", innerGate)],
  connections: [],
};

export const outerWrapGain: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r12-outer-gain", version: "0.1.0",
  description: "First level wrapping the inner gain; composes scale and offset",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "inner", portId: "audioIn" }] },
    { id: "mod", kind: "control", targets: [{ nodeId: "inner", portId: "mod" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
  parameters: [{
    id: "outerLevel", description: "Outer level", unit: "linear", minimum: 0, maximum: 1, default: 0.2, automatable: true,
    targets: [{ nodeId: "inner", parameterId: "level", scale: 1, offset: 0.2 }],
  }],
  nodes: [callNode("inner", innerGain)],
  connections: [],
};

export const nestedCatalog = [innerGate, innerGain, outerWrapGate, outerWrapGain];

function graphOf(
  graphId: string, nodes: unknown[], connections: unknown[],
  output: { nodeId: string; portId: string }, timeline: TimelineEvent[] = [],
): SoundGraph {
  return {
    schemaVersion: "0.2.0", graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph["nodes"], connections: connections as SoundGraph["connections"],
    timeline, output,
  } as SoundGraph;
}

export function flatGate(): SoundGraph {
  return graphOf("m2r12-flat-gate", [
    sourceNode("open-source", 0.1), sourceNode("close-source", 0.7), sineNode("osc", 440), gateNode("gate"),
  ], [
    link("open", "open-source", "eventOut", "gate", "open"),
    link("close", "close-source", "eventOut", "gate", "close"),
    link("audio", "osc", "audioOut", "gate", "audioIn"),
  ], { nodeId: "gate", portId: "audioOut" });
}

export function wrappedGate(): SoundGraph {
  return graphOf("m2r12-wrapped-gate", [
    sourceNode("open-source", 0.1), sourceNode("close-source", 0.7), sineNode("osc", 440), callNode("outer", outerWrapGate),
  ], [
    link("open", "open-source", "eventOut", "outer", "openIn"),
    link("close", "close-source", "eventOut", "outer", "closeIn"),
    link("audio", "osc", "audioOut", "outer", "audioIn"),
  ], { nodeId: "outer", portId: "audioOut" });
}

export function flatGain(): SoundGraph {
  return graphOf("m2r12-flat-gain", [sineNode("osc", 440), gainNode("gain", 0.4)], [
    link("audio", "osc", "audioOut", "gain", "audioIn"),
  ], { nodeId: "gain", portId: "audioOut" });
}

export function wrappedGain(): SoundGraph {
  return graphOf("m2r12-wrapped-gain", [sineNode("osc", 440), callNode("outer", outerWrapGain, { outerLevel: 0.6 })], [
    link("audio", "osc", "audioOut", "outer", "audioIn"),
  ], { nodeId: "outer", portId: "audioOut" });
}

export function flatEnvelope(): SoundGraph {
  return graphOf("m2r12-flat-envelope", [
    sineNode("osc", 440),
    { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.1 }, envelopes: { gain: [{ timeSeconds: 0, value: 0.1 }, { timeSeconds: 0.8, value: 0.5 }] } },
  ], [link("audio", "osc", "audioOut", "gain", "audioIn")], { nodeId: "gain", portId: "audioOut" });
}

export function wrappedEnvelope(): SoundGraph {
  return graphOf("m2r12-wrapped-envelope", [
    sineNode("osc", 440),
    callNode("outer", outerWrapGain, {}, { outerLevel: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.8, value: 0.8 }] }),
  ], [link("audio", "osc", "audioOut", "outer", "audioIn")], { nodeId: "outer", portId: "audioOut" });
}

export function flatControl(): SoundGraph {
  return graphOf("m2r12-flat-control", [sineNode("osc", 440), lfoNode("lfo"), gainNode("gain", 0.5)], [
    link("audio", "osc", "audioOut", "gain", "audioIn"),
    link("mod", "lfo", "controlOut", "gain", "modulationIn"),
  ], { nodeId: "gain", portId: "audioOut" });
}

export function wrappedControl(): SoundGraph {
  return graphOf("m2r12-wrapped-control", [
    sineNode("osc", 440), lfoNode("lfo"), callNode("outer", outerWrapGain, { outerLevel: 0.8 }),
  ], [
    link("audio", "osc", "audioOut", "outer", "audioIn"),
    link("mod", "lfo", "controlOut", "outer", "mod"),
  ], { nodeId: "outer", portId: "audioOut" });
}

export function flatSiblings(): SoundGraph {
  return graphOf("m2r12-flat-siblings", [
    sineNode("osc1", 220), sineNode("osc2", 330), gainNode("gainA", 0.2), gainNode("gainB", 0.5),
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
  ], [
    link("a1", "osc1", "audioOut", "gainA", "audioIn"),
    link("a2", "osc2", "audioOut", "gainB", "audioIn"),
    link("m1", "gainA", "audioOut", "mix", "in1"),
    link("m2", "gainB", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" });
}

export function wrappedSiblings(): SoundGraph {
  return graphOf("m2r12-wrapped-siblings", [
    sineNode("osc1", 220), sineNode("osc2", 330),
    callNode("outerA", outerWrapGain, { outerLevel: 0.2 }),
    callNode("outerB", outerWrapGain, { outerLevel: 0.8 }),
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
  ], [
    link("a1", "osc1", "audioOut", "outerA", "audioIn"),
    link("a2", "osc2", "audioOut", "outerB", "audioIn"),
    link("m1", "outerA", "audioOut", "mix", "in1"),
    link("m2", "outerB", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" });
}

export const pairs = [
  { name: "nested-gate", flat: flatGate(), wrapped: wrappedGate() },
  { name: "nested-parameter", flat: flatGain(), wrapped: wrappedGain() },
  { name: "nested-envelope", flat: flatEnvelope(), wrapped: wrappedEnvelope() },
  { name: "nested-control", flat: flatControl(), wrapped: wrappedControl() },
  { name: "sibling-instances", flat: flatSiblings(), wrapped: wrappedSiblings() },
];