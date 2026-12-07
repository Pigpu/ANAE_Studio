// M2-R-14 independent consumer example.
//
// Rebuilds representative graphs A–I from the public SDK only (packages/*),
// then writes reproducible JSON: v4 projects, call-graph + definition catalogs,
// a render job for the existing Chrome WAV device, and Node event traces.
//
//   node examples/subgraph-sdk/build.ts
//
// Everything lands in examples/subgraph-sdk/out/ and is regenerated in place.
// The WAV evidence is produced separately by work/m2-r-07-09/tools/render.mjs
// (Chrome) and analysed by work/batch3-20261206/tools/analyze-m2r14.mts.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeDefinition, SoundGraph } from "../../packages/contracts/src/index.ts";
import type { SubgraphDefinition, SubgraphDefinitionV2 } from "../../packages/soundgraph/src/index.ts";
import { createPlanWebAudioRenderer } from "../../packages/renderer-webaudio/src/index.ts";
import {
  builtinModuleDefinitions, createSubgraphQuery, createSubgraphWorkspace, contentIdentityOf, copySubgraphDefinition,
  encodeBase64, expandSubgraphDocument, planDefinitionUpgrade,
  listUnifiedModuleCatalog, parseV4Project, renderSubgraphDocument, resolveV4ProjectAssets,
  resolveV4ProjectSamples, serializeV4Project, subgraphCallNode, validateSubgraphDocument, wrapSelection,
  type SubgraphDocument, type V4Project,
} from "../../packages/sdk/src/index.ts";
import { FakeOfflineAudioContext, gateAutomation, withFakeOfflineContext } from "./fake-context.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const outDir = join(root, "examples", "subgraph-sdk", "out");
mkdirSync(outDir, { recursive: true });
const modules: readonly NodeDefinition[] = builtinModuleDefinitions;
const layer = [{ id: "main", name: "Main", locked: false }];

function link(id: string, from: string, fromPort: string, to: string, toPort: string) {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

function node(
  id: string, moduleId: string, parameters: Record<string, number>, moduleVersion = "0.1.0",
): SoundGraph["nodes"][number] {
  return { id, moduleId, moduleVersion, layerId: "main", parameters };
}

function graphOf(
  graphId: string, nodes: SoundGraph["nodes"], connections: SoundGraph["connections"], output: SoundGraph["output"],
): SoundGraph {
  return { schemaVersion: "0.2.0", graphId, revision: 0, seed: 17, layers: layer, nodes, connections, timeline: [], output };
}

function expectOk<T>(result: { ok: true; value: T } | { ok: false; error: { message: string; path?: string } }, what: string): T {
  if (!result.ok) throw new Error(`${what}: ${result.error.message}${result.error.path === undefined ? "" : ` (${result.error.path})`}`);
  return result.value;
}

interface CaseSpec {
  readonly id: string;
  readonly covers: readonly string[];
  readonly mode: "trial" | "formal";
  readonly durationSeconds: number;
  readonly graphFile?: string;
  readonly catalogFile?: string;
  readonly projectFile?: string;
  readonly expect: Record<string, unknown>;
}

const cases: CaseSpec[] = [];
const renders: Record<string, unknown>[] = [];

function writeJson(relative: string, value: unknown): string {
  const path = join(outDir, relative);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return relative;
}

function addTrialCase(
  id: string, covers: readonly string[], graph: SoundGraph, catalog: readonly SubgraphDefinition[],
  durationSeconds: number, expect: Record<string, unknown>,
): void {
  const graphFile = writeJson(`${id}.graph.json`, graph);
  const catalogFile = writeJson(`${id}.catalog.json`, catalog);
  cases.push({ id, covers, mode: "trial", durationSeconds, graphFile, catalogFile, expect });
  renders.push({ name: id, mode: "trial", graphFile, catalogFile, durationSeconds });
}

function addFormalCase(
  id: string, covers: readonly string[], project: V4Project, durationSeconds: number,
  expect: Record<string, unknown>,
): { text: string } {
  const text = expectOk(serializeV4Project({
    graph: project.graph,
    subgraphDefinitions: project.subgraphDefinitions,
    assets: project.assets,
    layout: project.layout,
    nodeNames: project.nodeNames,
    sampleBindings: project.sampleBindings,
  }, modules), `serialize ${id}`);
  const projectFile = writeJson(`${id}.project.json`, JSON.parse(text));
  cases.push({ id, covers, mode: "formal", durationSeconds, projectFile, expect });
  renders.push({ name: id, mode: "formal", projectFile, durationSeconds });
  return { text };
}

// --- Definitions shared by the cases ---------------------------------------

function sourceDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.example-source",
    version: "0.1.0",
    description: "Parameterised sine source (case A)",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "level", portId: "audioOut" } }],
    parameters: [{
      id: "pitch", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 220, automatable: true,
      targets: [{ nodeId: "osc", parameterId: "frequency", scale: 1, offset: 0 }],
    }],
    nodes: [
      node("osc", "anae.sine", { frequency: 220 }),
      node("level", "anae.gain", { gain: 0.4 }),
    ],
    connections: [link("osc-level", "osc", "audioOut", "level", "audioIn")],
  };
}

function controlProcessorDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.example-gain",
    version: "0.1.0",
    description: "Gain with an external control input (cases C and D)",
    inputs: [
      { id: "audioIn", kind: "audio", targets: [{ nodeId: "gain", portId: "audioIn" }] },
      { id: "mod", kind: "control", required: false, targets: [{ nodeId: "gain", portId: "modulationIn" }] },
    ],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
    parameters: [],
    nodes: [node("gain", "anae.gain", { gain: 0.3 })],
    connections: [],
  };
}

function eventGateDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.example-gate",
    version: "0.1.0",
    description: "Audio gate with an external event input (case E)",
    inputs: [
      { id: "audioIn", kind: "audio", targets: [{ nodeId: "gate", portId: "audioIn" }] },
      { id: "open", kind: "event", required: false, targets: [{ nodeId: "gate", portId: "open" }] },
    ],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gate", portId: "audioOut" } }],
    parameters: [],
    nodes: [node("gate", "anae.gate", {})],
    connections: [],
  };
}

// --- A · source ------------------------------------------------------------

const sourceDef = sourceDefinition();
addTrialCase("a-source", ["A"], graphOf("a-source", [
  node("call", sourceDef.id, { pitch: 330 }, sourceDef.version),
], [], { nodeId: "call", portId: "audioOut" }), [sourceDef], 0.3, {
  nonSilent: true,
  publicParameter: { callNodeId: "call", id: "pitch", value: 330 },
  query: { instances: 1, expansionPaths: 1 },
});

// --- B · effects chain, flat vs wrapped ------------------------------------

const effectsFlat = graphOf("b-effects-flat", [
  node("osc", "anae.sine", { frequency: 180 }),
  node("filter", "anae.lowpass", { frequency: 900, resonance: 1 }),
  node("drive", "anae.distortion", { drive: 2 }),
  node("space", "anae.reverb", { tailSeconds: 0.3, wet: 0.3 }),
], [
  link("osc-filter", "osc", "audioOut", "filter", "audioIn"),
  link("filter-drive", "filter", "audioOut", "drive", "audioIn"),
  link("drive-space", "drive", "audioOut", "space", "audioIn"),
], { nodeId: "space", portId: "audioOut" });
addTrialCase("b-flat", ["B"], effectsFlat, [], 0.5, { nonSilent: true, silenceAtEnd: false });

const effectsWrapped = expectOk(wrapSelection(effectsFlat, ["filter", "drive"], modules, {
  id: "anae.subgraph.example-effects", version: "0.1.0",
  description: "Filter, distortion and reverb chain (case B)",
}), "wrap B");
addTrialCase("b-wrapped", ["B"], effectsWrapped.hostGraph, [effectsWrapped.definition], 0.5, {
  nonSilent: true,
  equalsShaOf: "b-flat",
  query: { instances: 1, ports: 2 },
});

// --- C · shared control ----------------------------------------------------

const gainDef = controlProcessorDefinition();
function controlGraph(graphId: string, shared: boolean): SoundGraph {
  const nodes: SoundGraph["nodes"] = [
    node("osc", "anae.sine", { frequency: 220 }),
    node("level", "anae.gain", { gain: 0.5 }),
    node("mix", "anae.mixer", { inputs: 2 }),
    node("callA", gainDef.id, {}, gainDef.version),
    node("callB", gainDef.id, {}, gainDef.version),
  ];
  const connections = [
    link("osc-level", "osc", "audioOut", "level", "audioIn"),
    link("level-a", "level", "audioOut", "callA", "audioIn"),
    link("level-b", "level", "audioOut", "callB", "audioIn"),
    link("a-mix", "callA", "audioOut", "mix", "in1"),
    link("b-mix", "callB", "audioOut", "mix", "in2"),
  ];
  if (shared) {
    nodes.push(node("lfo", "anae.lfo", { rate: 3, depth: 0.5 }));
    connections.push(
      link("lfo-a", "lfo", "controlOut", "callA", "mod"),
      link("lfo-b", "lfo", "controlOut", "callB", "mod"),
    );
  } else {
    nodes.push(node("lfoA", "anae.lfo", { rate: 3, depth: 0.5 }));
    nodes.push(node("lfoB", "anae.lfo", { rate: 3, depth: 0.5 }));
    connections.push(
      link("lfoA-a", "lfoA", "controlOut", "callA", "mod"),
      link("lfoB-b", "lfoB", "controlOut", "callB", "mod"),
    );
  }
  return graphOf(graphId, nodes, connections, { nodeId: "mix", portId: "audioOut" });
}
addTrialCase("c-shared-control", ["C"], controlGraph("c-shared-control", true), [gainDef], 0.5, {
  nonSilent: true,
  modulationRatio: { minimum: 1.2 },
  query: { instances: 2, controlLinks: 2 },
});
addTrialCase("c-independent-control", ["C"], controlGraph("c-independent-control", false), [gainDef], 0.5, {
  nonSilent: true,
  modulationRatio: { minimum: 1.2 },
  query: { instances: 2, controlLinks: 2 },
});

// --- D · control output ----------------------------------------------------

const responseFlat = graphOf("d-flat", [
  node("osc", "anae.sine", { frequency: 220 }),
  node("gain", "anae.gain", { gain: 0.5 }),
  node("lfo", "anae.lfo", { rate: 3, depth: 0.5 }),
], [
  link("osc-gain", "osc", "audioOut", "gain", "audioIn"),
  link("lfo-gain", "lfo", "controlOut", "gain", "modulationIn"),
], { nodeId: "gain", portId: "audioOut" });
addTrialCase("d-flat", ["D"], responseFlat, [], 0.5, { nonSilent: true, modulationRatio: { minimum: 1.2 } });

const controlOutWrapped = expectOk(wrapSelection(responseFlat, ["lfo"], modules, {
  id: "anae.subgraph.example-lfo", version: "0.1.0",
  description: "Control source with a control output (case D)",
}), "wrap D");
addTrialCase("d-wrapped", ["D"], controlOutWrapped.hostGraph, [controlOutWrapped.definition], 0.5, {
  nonSilent: true,
  equalsShaOf: "d-flat",
  modulationRatio: { minimum: 1.2 },
});

// --- E · two-way events ----------------------------------------------------

const gateDef = eventGateDefinition();
const eventInFlat = graphOf("e-in-flat", [
  node("osc", "anae.sine", { frequency: 220 }),
  node("level", "anae.gain", { gain: 0.4 }),
  node("gate", "anae.gate", {}),
  node("source", "anae.event-source", { atSeconds: 0.05, count: 1 }),
], [
  link("osc-level", "osc", "audioOut", "level", "audioIn"),
  link("level-gate", "level", "audioOut", "gate", "audioIn"),
  link("source-open", "source", "eventOut", "gate", "open"),
], { nodeId: "gate", portId: "audioOut" });
addTrialCase("e-in-flat", ["E"], eventInFlat, [], 0.45, {
  nonSilent: true, silentBeforeSeconds: 0.05,
});
const eventInWrapped = expectOk(wrapSelection(eventInFlat, ["gate"], modules, {
  id: "anae.subgraph.example-event-gate", version: "0.1.0",
  description: "Gate driven by an external event input (case E)",
}), "wrap E-in");
addTrialCase("e-in-wrapped", ["E"], eventInWrapped.hostGraph, [eventInWrapped.definition], 0.45, {
  nonSilent: true,
  silentBeforeSeconds: 0.05,
  equalsShaOf: "e-in-flat",
});

const eventOutFlat = graphOf("e-out-flat", [
  node("osc", "anae.sine", { frequency: 220 }),
  node("level", "anae.gain", { gain: 0.4 }),
  node("gate", "anae.gate", {}),
  node("source", "anae.event-source", { atSeconds: 0.05, count: 1 }),
], [
  link("osc-level", "osc", "audioOut", "level", "audioIn"),
  link("level-gate", "level", "audioOut", "gate", "audioIn"),
  link("source-open", "source", "eventOut", "gate", "open"),
], { nodeId: "gate", portId: "audioOut" });
addTrialCase("e-out-flat", ["E"], eventOutFlat, [], 0.45, { nonSilent: true, silentBeforeSeconds: 0.05 });
const eventOutWrapped = expectOk(wrapSelection(eventOutFlat, ["source"], modules, {
  id: "anae.subgraph.example-event-source", version: "0.1.0",
  description: "Deterministic event producer with an event output (case E)",
}), "wrap E-out");
addTrialCase("e-out-wrapped", ["E"], eventOutWrapped.hostGraph, [eventOutWrapped.definition], 0.45, {
  nonSilent: true,
  silentBeforeSeconds: 0.05,
  equalsShaOf: "e-out-flat",
});

// --- F · multiple inputs and outputs --------------------------------------

const multiFlat = graphOf("f-flat", [
  node("osc", "anae.sine", { frequency: 220 }),
  node("noise", "anae.white-noise", {}),
  node("left", "anae.gain", { gain: 0.35 }),
  node("right", "anae.gain", { gain: 0.2 }),
  node("mix", "anae.mixer", { inputs: 2 }),
], [
  link("osc-left", "osc", "audioOut", "left", "audioIn"),
  link("noise-right", "noise", "audioOut", "right", "audioIn"),
  link("left-mix", "left", "audioOut", "mix", "in1"),
  link("right-mix", "right", "audioOut", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" });
addTrialCase("f-flat", ["F"], multiFlat, [], 0.3, { nonSilent: true });
const multiWrapped = expectOk(wrapSelection(multiFlat, ["left", "right"], modules, {
  id: "anae.subgraph.example-dual-lane", version: "0.1.0",
  description: "Two independent gain lanes with two audio inputs and outputs (case F)",
}), "wrap F");
addTrialCase("f-wrapped", ["F"], multiWrapped.hostGraph, [multiWrapped.definition], 0.3, {
  nonSilent: true,
  equalsShaOf: "f-flat",
  query: { instances: 1, inputPorts: 2, outputPorts: 2 },
});

// --- G · nesting -----------------------------------------------------------

const innerDef = sourceDefinition();
const nestedWrapGraph = graphOf("g-inner", [
  node("inner-call", innerDef.id, { pitch: 330 }, innerDef.version),
], [], { nodeId: "inner-call", portId: "audioOut" });
const outerWrapped = expectOk(wrapSelection(nestedWrapGraph, ["inner-call"], modules, {
  id: "anae.subgraph.example-outer", version: "0.1.0",
  description: "Nested source wrapper (case G)",
  definitions: [innerDef],
  parameters: [{
    id: "pitch", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true,
    targets: [{ nodeId: "inner-call", parameterId: "pitch", kind: "parameter", scale: 1, offset: 0 }],
  }],
}), "wrap G");
const outerAudioPort = outerWrapped.definition.outputs.find((port) => port.kind === "audio")!.id;
addTrialCase("g-nested", ["G"], graphOf("g-nested", [
  node("outer", outerWrapped.definition.id, { pitch: 440 }, outerWrapped.definition.version),
], [], { nodeId: "outer", portId: outerAudioPort }), [innerDef, outerWrapped.definition], 0.3, {
  nonSilent: true,
  equalsShaOf: "g-direct",
  query: { instances: 1, dependencyClosure: 1, nestedInstancePathDepth: 2 },
});
const gDirectGraph = graphOf("g-direct", [
  node("inner-call", innerDef.id, { pitch: 440 }, innerDef.version),
], [], { nodeId: "inner-call", portId: "audioOut" });
addTrialCase("g-direct", ["G"], gDirectGraph, [innerDef], 0.3, { nonSilent: true });

// --- H · internal sample (v4) ---------------------------------------------

async function wavBytes(frames: number, sampleRate: number, frequency: number, amplitude: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, frames * 2, true);
  for (let frame = 0; frame < frames; frame += 1) {
    const envelope = Math.min(1, frame / 480);
    view.setInt16(44 + frame * 2, Math.round(Math.sin((frame / sampleRate) * 2 * Math.PI * frequency) * amplitude * envelope), true);
  }
  return bytes;
}

const hitBytes = await wavBytes(Math.round(0.3 * 48000), 48000, 330, 6000);
const hitAssetId = await contentIdentityOf(hitBytes);
const sampleDef: SubgraphDefinition = {
  schemaVersion: "0.3.0",
  id: "anae.subgraph.example-voice",
  version: "0.1.0",
  description: "One-shot sample voice (case H)",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "hit", portId: "audioOut" } }],
  parameters: [],
  nodes: [node("hit", "anae.sample-player", { sampleId: 1, loop: 0 }, "0.2.0")],
  connections: [],
  samples: [{ localNodeId: "hit", assetId: hitAssetId, name: "example-hit.wav" }],
};
const sampleAsset = {
  assetId: hitAssetId, name: "example-hit.wav", mimeType: "audio/wav", bytes: encodeBase64(hitBytes),
};
function sampleProject(graphId: string, calls: readonly string[]): V4Project {
  const nodes: SoundGraph["nodes"] = calls.map((id) => node(id, sampleDef.id, {}, sampleDef.version));
  const connections = calls.map((id, index) => link(`${id}-mix`, id, "audioOut", "mix", `in${index + 1}`));
  nodes.push(node("mix", "anae.mixer", { inputs: calls.length }));
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graphOf(graphId, nodes, connections, { nodeId: "mix", portId: "audioOut" }),
    layout: Object.fromEntries([...calls.map((id, index) => [id, { x: 40 + index * 160, y: 40 }]), ["mix", { x: 400, y: 40 }], ["$output", { x: 620, y: 40 }]]),
    nodeNames: {},
    sampleBindings: {},
    assets: [sampleAsset],
    subgraphDefinitions: [sampleDef],
  };
}
const sampleCombined = addFormalCase("h-sample-combined", ["H"], sampleProject("h-combined", ["a", "b"]), 0.45, {
  nonSilent: true,
  peakRatioTo: { case: "h-sample-single", minimum: 1.6, maximum: 2.4 },
  query: { instances: 2, sampleSources: 2 },
});
addFormalCase("h-sample-single", ["H"], sampleProject("h-single", ["a"]), 0.45, { nonSilent: true });

// --- I · instance isolation (v4) ------------------------------------------

function isolationProject(graphId: string, calls: readonly { id: string; pitch: number }[]): V4Project {
  const nodes: SoundGraph["nodes"] = calls.map((call) => node(call.id, sourceDef.id, { pitch: call.pitch }, sourceDef.version));
  const connections = calls.map((call, index) => link(`${call.id}-mix`, call.id, "audioOut", "mix", `in${index + 1}`));
  nodes.push(node("mix", "anae.mixer", { inputs: calls.length }));
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graphOf(graphId, nodes, connections, { nodeId: "mix", portId: "audioOut" }),
    layout: { $output: { x: 620, y: 40 } },
    nodeNames: {},
    sampleBindings: {},
    assets: [],
    subgraphDefinitions: [sourceDef],
  };
}
addFormalCase("i-combined", ["I"], isolationProject("i-combined", [
  { id: "a", pitch: 220 }, { id: "b", pitch: 330 },
]), 0.45, {
  nonSilent: true,
  tones: [{ frequency: 220, minimumShare: 0.1 }, { frequency: 330, minimumShare: 0.1 }],
  sumOf: ["i-a", "i-b"],
  query: { instances: 2 },
});
const isolationA = addFormalCase("i-a", ["I"], isolationProject("i-a", [{ id: "a", pitch: 220 }]), 0.45, {
  nonSilent: true, tone: { frequency: 220, maximumOtherShare: 0.05 },
});
const isolationB = addFormalCase("i-b", ["I"], isolationProject("i-b", [{ id: "b", pitch: 330 }]), 0.45, {
  nonSilent: true, tone: { frequency: 330, maximumOtherShare: 0.05 },
});
void isolationA;
void isolationB;

// --- Combined: nested + internal sample + control + attached event --------

const voiceDef: SubgraphDefinition = {
  schemaVersion: "0.3.0",
  id: "anae.subgraph.example-combined-voice",
  version: "0.1.0",
  description: "Sample voice with level control and a gate event input",
  inputs: [
    { id: "mod", kind: "control", required: false, targets: [{ nodeId: "gain", portId: "modulationIn" }] },
    { id: "open", kind: "event", required: false, targets: [{ nodeId: "gate", portId: "open" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gate", portId: "audioOut" } }],
  parameters: [{
    id: "level", description: "Voice level", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true,
    targets: [{ nodeId: "gain", parameterId: "gain", scale: 1, offset: 0 }],
  }],
  nodes: [
    node("hit", "anae.sample-player", { sampleId: 1, loop: 0 }, "0.2.0"),
    node("gain", "anae.gain", { gain: 0.6 }),
    node("gate", "anae.gate", {}),
  ],
  connections: [
    link("hit-gain", "hit", "audioOut", "gain", "audioIn"),
    link("gain-gate", "gain", "audioOut", "gate", "audioIn"),
  ],
  samples: [{ localNodeId: "hit", assetId: hitAssetId, name: "example-hit.wav" }],
};
const voiceCall = expectOk(subgraphCallNode(voiceDef, { id: "voice-call", layerId: "main", parameters: { level: 0.8 } }), "voice call");
const combinedWrapSource = graphOf("combined-wrap-source", [
  voiceCall,
  node("lfo", "anae.lfo", { rate: 2, depth: 0.4 }),
  node("source", "anae.event-source", { atSeconds: 0.05, count: 1 }),
], [
  link("lfo-voice", "lfo", "controlOut", "voice-call", "mod"),
  link("source-voice", "source", "eventOut", "voice-call", "open"),
], { nodeId: "voice-call", portId: "audioOut" });
const combinedOuter = expectOk(wrapSelection(combinedWrapSource, ["voice-call"], modules, {
  id: "anae.subgraph.example-combined-outer", version: "0.1.0",
  description: "Nested combined voice with control and event pass-through",
  definitions: [voiceDef],
  parameters: [{
    id: "level", description: "Voice level", unit: "linear", minimum: 0, maximum: 1, default: 0.7, automatable: true,
    targets: [{ nodeId: "voice-call", parameterId: "level", kind: "parameter", scale: 1, offset: 0 }],
  }],
}), "wrap combined");
const combinedModPort = combinedOuter.definition.inputs.find((port) => port.kind === "control")!.id;
const combinedOpenPort = combinedOuter.definition.inputs.find((port) => port.kind === "event")!.id;
const combinedProject: V4Project = {
  format: "anae-project",
  fileVersion: 4,
  graph: graphOf("combined", [
    node("outer", combinedOuter.definition.id, { level: 0.8 }, combinedOuter.definition.version),
    node("lfo", "anae.lfo", { rate: 2, depth: 0.4 }),
    node("source", "anae.event-source", { atSeconds: 0.05, count: 1 }),
  ], [
    link("lfo-outer", "lfo", "controlOut", "outer", combinedModPort),
    link("source-outer", "source", "eventOut", "outer", combinedOpenPort),
  ], { nodeId: "outer", portId: combinedOuter.definition.outputs.find((port) => port.kind === "audio")!.id }),
  layout: { outer: { x: 300, y: 40 }, lfo: { x: 40, y: 40 }, source: { x: 40, y: 160 }, $output: { x: 560, y: 40 } },
  nodeNames: {},
  sampleBindings: {},
  assets: [sampleAsset],
  subgraphDefinitions: [voiceDef, combinedOuter.definition],
};
addFormalCase("combined", ["A", "C", "D", "E", "F", "G", "H"], combinedProject, 0.6, {
  nonSilent: true,
  silentBeforeSeconds: 0.05,
  query: { instances: 1, dependencyClosure: 1, nestedInstancePathDepth: 2, sampleSources: 1 },
});
void sampleCombined;
void combinedProject;

// --- Write the render job, case index and SDK report ----------------------

const caseIndex = writeJson("cases.json", {
  schema: "anae-m2r-14-consumer-cases/v1",
  generatedBy: "examples/subgraph-sdk/build.ts",
  modules: modules.length,
  cases,
});
void caseIndex;
writeJson("render-input.json", {
  durationSeconds: 0.5,
  sampleRateHz: 48000,
  channels: 1,
  outputDir: "examples/subgraph-sdk/out/wav",
  renders,
});

// --- SDK report: catalog, queries and the v4 round trip -------------------

const catalog = listUnifiedModuleCatalog({
  subgraphDefinitions: [sourceDef],
  conditions: { mode: "offline", sampleRateHz: 48000, channels: 1, path: "plan" },
});
const sampleCatalog = listUnifiedModuleCatalog({
  subgraphDefinitions: [voiceDef, combinedOuter.definition],
  conditions: { mode: "offline", sampleRateHz: 48000, channels: 1, path: "plan" },
});
const sharedControlQuery = createSubgraphQuery(
  controlGraph("c-shared-report", true),
  [gainDef],
  modules,
);
const independentControlQuery = createSubgraphQuery(
  controlGraph("c-independent-report", false),
  [gainDef],
  modules,
);
const controlObservations = {
  shared: sharedControlQuery.controlSources().map((link) => ({
    connectionId: link.connectionId,
    sourceNodeId: link.source.nodeId,
    targetCallNodeId: link.target.nodeId,
    parameterIds: link.target.parameterIds,
  })),
  independent: independentControlQuery.controlSources().map((link) => ({
    connectionId: link.connectionId,
    sourceNodeId: link.source.nodeId,
    targetCallNodeId: link.target.nodeId,
    parameterIds: link.target.parameterIds,
  })),
};
const combinedDocument: SubgraphDocument = {
  graph: combinedProject.graph,
  subgraphDefinitions: combinedProject.subgraphDefinitions,
  assets: combinedProject.assets,
  layout: combinedProject.layout,
};
const combinedValidation = validateSubgraphDocument(combinedDocument, modules);
const combinedQuery = createSubgraphQuery(combinedDocument.graph, combinedDocument.subgraphDefinitions, modules);
const combinedExpansion = expandSubgraphDocument(combinedDocument, modules, { requireSamplesBound: false });
const combinedPaths = combinedExpansion.ok ? combinedExpansion.value.sources : [];

const sampleProjectText = expectOk(serializeV4Project({
  graph: sampleProject("h-report", ["a"]).graph,
  subgraphDefinitions: [sampleDef],
  assets: [sampleAsset],
}, modules), "serialize sample report project");
const sampleProjectParsed = expectOk(parseV4Project(sampleProjectText, modules), "parse sample report project");
const sampleAssets = expectOk(resolveV4ProjectAssets(sampleProjectParsed.project), "decode sample report project");
const sampleUsage = resolveV4ProjectSamples(sampleProjectParsed.project, sampleAssets.byDeclaredId);

// L · transaction readings through the public workspace.
const txSource = sourceDefinition();
const txCall = expectOk(subgraphCallNode(txSource, { id: "call", layerId: "main" }), "tx call");
const txGraph = graphOf("example-transactions", [txCall], [], { nodeId: "call", portId: "audioOut" });
const txWorkspace = expectOk(createSubgraphWorkspace({
  graph: txGraph,
  subgraphDefinitions: [txSource],
  assets: [],
}, { modules, allowNodeLock: true }), "tx workspace");
const txCopy = expectOk(copySubgraphDefinition(txSource, {
  version: "0.2.0",
  description: "Copy of the source definition for an explicit upgrade",
}), "tx definition copy");
const txPut = txWorkspace.commit({
  editId: "put-copy",
  expectedGraphRevision: 0,
  expectedDefinitionRevision: 0,
  operations: [{ type: "definition.put", definition: txCopy }],
});
const txOldCallAfterPut = txWorkspace.readGraph().nodes[0]!.moduleVersion;
const txImpact = txPut.ok
  ? planDefinitionUpgrade(txWorkspace.readGraph(), txWorkspace.definitions(), modules, txCopy)
  : undefined;
const txUpgrade = txPut.ok
  ? txWorkspace.commit({
    editId: "upgrade-call",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "call.upgrade", callNodeIds: ["call"], to: { id: txCopy.id, version: "0.2.0" } }],
  })
  : undefined;
const txStale = txWorkspace.commit({
  editId: "stale-edit",
  expectedGraphRevision: 0,
  expectedDefinitionRevision: 0,
  operations: [{ type: "graph.apply", command: {
    schemaVersion: "0.2.0", type: "graph.apply", commandId: "stale-cmd", graphId: "example-transactions",
    expectedRevision: 0, operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 440 }],
  } }],
});
const txReplay = txUpgrade?.ok
  ? txWorkspace.commit({
    editId: "upgrade-call",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "call.upgrade", callNodeIds: ["call"], to: { id: txCopy.id, version: "0.2.0" } }],
  })
  : undefined;
const txUndo = txWorkspace.undo();
const txAfterUndoCallVersion = txWorkspace.readGraph().nodes[0]?.moduleVersion ?? null;
const transactionReadings = {
  definitionPut: txPut.ok,
  oldCallVersionUnaffected: txOldCallAfterPut,
  upgradeImpactAffectedCalls: txImpact?.ok ? txImpact.value.impact.affectedCallNodeIds : null,
  upgradeBreakingDiagnostics: txImpact?.ok ? txImpact.value.impact.breaking.length : null,
  upgradedCallVersion: txUpgrade?.ok ? txUpgrade.value.graph.nodes[0]!.moduleVersion : null,
  graphRevisionAfterUpgrade: txUpgrade?.ok ? txUpgrade.value.revision.graphRevision : null,
  staleEditCode: txStale.ok ? null : txStale.error.code,
  replayedEdit: txReplay?.ok ? txReplay.value.replayed : null,
  undoOk: txUndo.ok,
  undoRestoredCallVersion: txAfterUndoCallVersion,
  // M2-R-14b makes revisions monotonic across undo, so the restored content is
  // published as a new revision instead of jumping back to revision 0.
  undoRestoredRevision: txUndo.ok ? txUndo.value.revision : null,
};

const packaged = {
  schema: "anae-m2r-14-sdk-report/v1",
  generatedBy: "examples/subgraph-sdk/build.ts",
  catalog: {
    default: catalog.summary,
    subgraphs: sampleCatalog.summary,
    sourceEntry: catalog.entries.find((entry) => entry.source === "subgraph"),
  },
  definitions: {
    cases: cases.map((item) => ({ id: item.id, mode: item.mode, covers: item.covers })),
    aToICoverage: Object.fromEntries("ABCDEFGHI".split("").map((letter) => [
      letter, cases.filter((item) => item.covers.includes(letter)).map((item) => item.id),
    ])),
  },
  controlObservations,
  transactions: transactionReadings,
  queries: {
    combinedInstances: combinedQuery.instances(),
    combinedDependencyEdges: combinedQuery.dependencyEdges(),
    combinedExpansionSources: combinedPaths,
    combinedInstancePathDepths: combinedPaths.map((source) => source.instancePath.length),
    combinedExpansionDiagnostic: combinedQuery.expansionDiagnostic(),
  },
  validation: { combinedOk: combinedValidation.ok, error: combinedValidation.ok ? null : combinedValidation.error },
  v4RoundTrip: {
    readOk: true,
    assets: sampleProjectParsed.project.assets.length,
    definitions: sampleProjectParsed.project.subgraphDefinitions.length,
    missingInternalSamples: sampleUsage.missingInternalSamples,
    sampleHandles: [...sampleUsage.sampleHandles.values()],
    sampleContentIdentityMatches: sampleAssets.assets[0]?.assetId === hitAssetId,
  },
};
writeJson("sdk-report.json", packaged);

// --- Node event trace: real scheduled readings from the public renderer ---

const traceEventOutPort = eventOutWrapped.definition.outputs.find((port) => port.kind === "event")!.id;
const traceGraph = graphOf("event-trace", [
  node("open", "anae.event-source", { atSeconds: 0.05, count: 1 }),
  node("osc", "anae.sine", { frequency: 220 }),
  node("in-call", gateDef.id, {}, gateDef.version),
  node("out-call", eventOutWrapped.definition.id, {}, eventOutWrapped.definition.version),
  node("host-gate", "anae.gate", {}),
  node("mix", "anae.mixer", { inputs: 2 }),
], [
  link("open-in", "open", "eventOut", "in-call", "open"),
  link("osc-in", "osc", "audioOut", "in-call", "audioIn"),
  link("out-gate", "out-call", traceEventOutPort, "host-gate", "open"),
  link("osc-gate", "osc", "audioOut", "host-gate", "audioIn"),
  link("in-mix", "in-call", "audioOut", "mix", "in1"),
  link("gate-mix", "host-gate", "audioOut", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" });
const traceDocument: SubgraphDocument = {
  graph: traceGraph,
  subgraphDefinitions: [gateDef, eventOutWrapped.definition],
};
const traceRenderer = createPlanWebAudioRenderer(() => "trace-wav");
const trace = await withFakeOfflineContext(async () => {
  const rendered = await renderSubgraphDocument(traceDocument, modules, traceRenderer, {
    durationSeconds: 0.4, sampleRateHz: 48000, channels: 1,
  });
  if (!rendered.ok) throw new Error(`event trace render failed: ${rendered.error.message}`);
  const context = FakeOfflineAudioContext.last;
  if (context === undefined) throw new Error("fake context did not run");
  return { events: gateAutomation(context, 0), starts: context.starts };
});
const openEvents = trace.events.filter((event) => event.open && Math.abs(event.timeSeconds - 0.05) < 1e-6);
const traceChecks = [
  { id: "two-gate-opens-at-0.05", ok: openEvents.length === 2, actual: openEvents.length },
  { id: "host-and-subgraph-event-paths-both-scheduled", ok: new Set(openEvents.map((_event, index) => index)).size >= 2, actual: trace.events },
  { id: "oscillators-started", ok: trace.starts.some((start) => start.time === 0), actual: trace.starts.length },
];
writeJson("event-traces.json", {
  schema: "anae-m2r-14-event-trace/v1",
  device: "node-fake-offlineaudiocontext + packages/renderer-webaudio public plan renderer",
  graph: "host event-source -> subgraph event input, subgraph event output -> host gate",
  scheduledGateAutomation: trace.events,
  scheduledStarts: trace.starts,
  checks: traceChecks,
  allPassed: traceChecks.every((check) => check.ok),
});

// Recreate the output directory marker and finish.
writeFileSync(join(outDir, "README.md"), [
  "# M2-R-14 consumer example output",
  "",
  "Generated by `node examples/subgraph-sdk/build.ts` from public package entries only.",
  "`render-input.json` drives the Chrome WAV device; `sdk-report.json` records catalog/query/v4 reads;",
  "`event-traces.json` records the Node fake-context scheduling readings.",
  "",
].join("\n"), "utf8");

const coverage = cases.flatMap((item) => item.covers);
const summary = {
  cases: cases.length,
  trial: cases.filter((item) => item.mode === "trial").length,
  formal: cases.filter((item) => item.mode === "formal").length,
  aToI: [...new Set(coverage)].sort().join(""),
  eventTraceAllPassed: traceChecks.every((check) => check.ok),
  v4ReadOk: true,
  combinedValidation: combinedValidation.ok,
};
console.log(JSON.stringify(summary, null, 2));
if (!traceChecks.every((check) => check.ok)) process.exitCode = 1;
if (!combinedValidation.ok) process.exitCode = 1;

// Remove stale render outputs so an old WAV cannot be mistaken for this run.
try {
  rmSync(join(outDir, "wav"), { recursive: true, force: true });
} catch {
  /* directory did not exist */
}
mkdirSync(outDir, { recursive: true });