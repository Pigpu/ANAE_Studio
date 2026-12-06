// M2-R-11 subgraph event boundary fixtures shared by the browser render input
// and the event-trace analysis.

import type { SoundGraph, TimelineEvent } from "../../../packages/contracts/src/index.ts";
import type { SubgraphDefinitionV2 } from "../../../packages/soundgraph/src/subgraph.ts";

const layer = [{ id: "main", name: "Main", locked: false }];
export const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
export const sourceNode = (id: string, atSeconds: number) => ({
  id, moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main", parameters: { atSeconds },
});
export const sineNode = (id: string, frequency: number) => ({
  id, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency },
});
export const gateNode = (id: string) => ({ id, moduleId: "anae.gate", moduleVersion: "0.1.0", layerId: "main", parameters: {} });
const trigger = (id: string, timeSeconds: number, nodeId: string, portId: string): TimelineEvent => ({
  id, type: "trigger", timeSeconds, target: { nodeId, portId },
});

export const gateSubgraph: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r11-gate", version: "0.1.0",
  description: "Gate with external event and audio ports",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "gate", portId: "audioIn" }] },
    { id: "openIn", kind: "event", targets: [{ nodeId: "gate", portId: "open" }] },
    { id: "closeIn", kind: "event", targets: [{ nodeId: "gate", portId: "close" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gate", portId: "audioOut" } }],
  parameters: [], nodes: [gateNode("gate")], connections: [],
};

export const emitterSubgraph: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r11-emitter", version: "0.1.0",
  description: "Internal deterministic event producer exposed through event output ports",
  inputs: [], outputs: [
    { id: "openEvent", kind: "event", source: { nodeId: "open-source", portId: "eventOut" } },
    { id: "closeEvent", kind: "event", source: { nodeId: "close-source", portId: "eventOut" } },
  ],
  parameters: [],
  nodes: [sourceNode("open-source", 0.1), sourceNode("close-source", 0.7)],
  connections: [],
};

export const m211Catalog = [gateSubgraph, emitterSubgraph];

function graphOf(
  graphId: string, nodes: unknown[], connections: unknown[], timeline: TimelineEvent[],
  output: { nodeId: string; portId: string },
): SoundGraph {
  return {
    schemaVersion: "0.2.0", graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph["nodes"], connections: connections as SoundGraph["connections"],
    timeline, output,
  } as SoundGraph;
}

export function flatExternal(): SoundGraph {
  return graphOf("m2r11-flat-external", [
    sourceNode("open-source", 0.1), sourceNode("close-source", 0.7), sineNode("osc", 440), gateNode("gate"),
  ], [
    link("open", "open-source", "eventOut", "gate", "open"),
    link("close", "close-source", "eventOut", "gate", "close"),
    link("audio", "osc", "audioOut", "gate", "audioIn"),
  ], [], { nodeId: "gate", portId: "audioOut" });
}

export function wrappedExternal(): SoundGraph {
  return graphOf("m2r11-wrapped-external", [
    sourceNode("open-source", 0.1), sourceNode("close-source", 0.7), sineNode("osc", 440),
    { id: "call", moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: "main", parameters: {} },
  ], [
    link("open", "open-source", "eventOut", "call", "openIn"),
    link("close", "close-source", "eventOut", "call", "closeIn"),
    link("audio", "osc", "audioOut", "call", "audioIn"),
  ], [], { nodeId: "call", portId: "audioOut" });
}

export function flatInternal(): SoundGraph {
  return graphOf("m2r11-flat-internal", [
    sourceNode("open-source", 0.1), sourceNode("close-source", 0.7), sineNode("osc", 440), gateNode("gate"),
  ], [
    link("open", "open-source", "eventOut", "gate", "open"),
    link("close", "close-source", "eventOut", "gate", "close"),
    link("audio", "osc", "audioOut", "gate", "audioIn"),
  ], [], { nodeId: "gate", portId: "audioOut" });
}

export function wrappedInternal(): SoundGraph {
  return graphOf("m2r11-wrapped-internal", [
    { id: "emitter", moduleId: emitterSubgraph.id, moduleVersion: emitterSubgraph.version, layerId: "main", parameters: {} },
    sineNode("osc", 440), gateNode("gate"),
  ], [
    link("open", "emitter", "openEvent", "gate", "open"),
    link("close", "emitter", "closeEvent", "gate", "close"),
    link("audio", "osc", "audioOut", "gate", "audioIn"),
  ], [], { nodeId: "gate", portId: "audioOut" });
}

export function flatChain(): SoundGraph {
  return flatInternal();
}

export function wrappedChain(): SoundGraph {
  return graphOf("m2r11-wrapped-chain", [
    { id: "emitter", moduleId: emitterSubgraph.id, moduleVersion: emitterSubgraph.version, layerId: "main", parameters: {} },
    { id: "consumer", moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: "main", parameters: {} },
    sineNode("osc", 440),
  ], [
    link("open", "emitter", "openEvent", "consumer", "openIn"),
    link("close", "emitter", "closeEvent", "consumer", "closeIn"),
    link("audio", "osc", "audioOut", "consumer", "audioIn"),
  ], [], { nodeId: "consumer", portId: "audioOut" });
}

export function flatTimeline(): SoundGraph {
  return graphOf("m2r11-flat-timeline", [sineNode("osc", 440), gateNode("gate")], [
    link("audio", "osc", "audioOut", "gate", "audioIn"),
  ], [trigger("open", 0.1, "gate", "open"), trigger("close", 0.7, "gate", "close")], { nodeId: "gate", portId: "audioOut" });
}

export function wrappedTimeline(): SoundGraph {
  return graphOf("m2r11-wrapped-timeline", [
    sineNode("osc", 440),
    { id: "call", moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: "main", parameters: {} },
  ], [link("audio", "osc", "audioOut", "call", "audioIn")], [
    trigger("open", 0.1, "call", "openIn"),
    trigger("close", 0.7, "call", "closeIn"),
  ], { nodeId: "call", portId: "audioOut" });
}

export interface Pair {
  name: string;
  flatName: string;
  wrappedName: string;
  flat: SoundGraph;
  wrapped: SoundGraph;
  catalogFile: string;
}

export const pairs: Pair[] = [
  { name: "external-to-internal", flatName: "flat-external", wrappedName: "wrapped-external", flat: flatExternal(), wrapped: wrappedExternal(), catalogFile: "gate-v2.json" },
  { name: "internal-to-external", flatName: "flat-internal", wrappedName: "wrapped-internal", flat: flatInternal(), wrapped: wrappedInternal(), catalogFile: "emitter-v2.json" },
  { name: "subgraph-to-subgraph", flatName: "flat-chain", wrappedName: "wrapped-chain", flat: flatChain(), wrapped: wrappedChain(), catalogFile: "both-v2.json" },
  { name: "timeline-across-boundary", flatName: "flat-timeline", wrappedName: "wrapped-timeline", flat: flatTimeline(), wrapped: wrappedTimeline(), catalogFile: "gate-v2.json" },
];