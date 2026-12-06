// M2-R-07 evidence builder.
//
// Produces the deterministic reference graphs, the saved-and-reopened project,
// the failure samples and the render input for the Chrome WAV harness. Every
// WAV comparison is rendered from a plain graph produced by the same expansion
// code the editor uses; the "trial" renders exercise openTrialEngine with the
// definition catalog, which is the real execution preparation path.
//
//   node work/m2-r-07-09/tools/build-07-cases.mjs
//
// Outputs (all under work/m2-r-07-09):
//   cases/*.json                  separate subgraph catalogs and saved projects
//   inputs/m2r07-render.json      input for tools/render.mjs
//   results/failure-samples.json  actual diagnostics from the implementation
//   results/save-reopen.json      save, parse and re-expand equality records

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expandSubgraphs, subgraphCallDefinitions, subgraphNodeId, validateSoundGraph,
  type SubgraphDefinition, type SubgraphDefinitionV1, type SubgraphDefinitionV2,
} from "../../../packages/soundgraph/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import {
  parseCandidateProject, serializeCandidateProject,
} from "../../../apps/anae-editor/src/subgraph-project.ts";
import {
  parseFormalProject, serializeFormalProject, type FormalProject,
} from "../../../apps/anae-editor/src/formal-project.ts";
import { energyPulseDefinition, energyPulseDirectGraph, energyPulseDirectManualGraph } from "../../../tests/fixtures/plan-render/harness.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, ".."); // work/m2-r-07-09
const casesDir = join(root, "cases");
const inputsDir = join(root, "inputs");
const resultsDir = join(root, "results");
for (const dir of [casesDir, inputsDir, resultsDir]) mkdirSync(dir, { recursive: true });

const modules = baseNodeDefinitions();
const layer = [{ id: "main", name: "Main", locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const failure = (message: string) => {
  throw new Error(message);
};
const valueOf = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T => {
  if (!result.ok) failure(`${result.error.code}: ${result.error.message}`);
  return result.value;
};

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function graph(nodes: unknown[], connections: unknown[], output: { nodeId: string; portId: string } | null, id: string) {
  return {
    schemaVersion: "0.2.0", graphId: id, revision: 0, seed: 42, layers: layer,
    nodes, connections, timeline: [], output,
  };
}

// --- definitions -----------------------------------------------------------

const sourceDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-source",
  version: "0.1.0",
  description: "Zero-input source: sine through a fixed gain",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "amp", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 440 } },
    { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.4 } },
  ],
  connections: [link("osc-amp", "osc", "audioOut", "amp", "audioIn")],
};

const chainDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-chain",
  version: "0.1.0",
  description: "Deterministic effect chain: low-pass, hard clip, feedback delay",
  inputs: [{ id: "audioIn", kind: "audio", displayName: "Chain in", targets: [{ nodeId: "filter", portId: "audioIn" }] }],
  outputs: [{ id: "audioOut", kind: "audio", displayName: "Chain out", source: { nodeId: "echo", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "filter", moduleId: "anae.lowpass", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 900, resonance: 0 } },
    { id: "clip", moduleId: "anae.distortion", moduleVersion: "0.1.0", layerId: "local", parameters: { drive: 2 } },
    { id: "echo", moduleId: "anae.delay", moduleVersion: "0.1.0", layerId: "local", parameters: { timeMs: 120, feedback: 0.3, wet: 0.4 } },
  ],
  connections: [
    link("filter-clip", "filter", "audioOut", "clip", "audioIn"),
    link("clip-echo", "clip", "audioOut", "echo", "audioIn"),
  ],
};

const renamedChainDefinition: SubgraphDefinitionV2 = {
  ...chainDefinition,
  inputs: chainDefinition.inputs.map(port => ({ ...port, displayName: "Renamed input (metadata only)" })),
  outputs: chainDefinition.outputs.map(port => ({ ...port, displayName: "Renamed output (metadata only)" })),
};

const reverbDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-reverb",
  version: "0.1.0",
  description: "One reverb tail",
  inputs: [{ id: "audioIn", kind: "audio", targets: [{ nodeId: "rev", portId: "audioIn" }] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "rev", portId: "audioOut" } }],
  parameters: [],
  nodes: [{ id: "rev", moduleId: "anae.reverb", moduleVersion: "0.1.0", layerId: "local", parameters: { tailSeconds: 0.8, wet: 0.5 } }],
  connections: [],
};

const legacyDefinition: SubgraphDefinitionV1 = energyPulseDefinition;
const legacyCatalog: SubgraphDefinition[] = [legacyDefinition];

// M2-R-07a: one optional audio input lands in a mixer lane, which is the one
// verified internal port an unconnected source may feed (empty lane = silence).
const optionalLaneDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07a-optional-lane",
  version: "0.1.0",
  description: "Required input into a trim stage; optional input into the mixer's empty second lane",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "trim", portId: "audioIn" }] },
    { id: "extra", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in2" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "mix", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "local", parameters: { inputs: 2 } },
  ],
  connections: [link("trim-mix", "trim", "audioOut", "mix", "in1")],
};

// M2-R-07b: both external audio inputs are optional and reach the mixer lanes;
// execution preparation must reject the empty case, authoring/open must not.
const emptyOptionalMixerDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07b-empty-mixer",
  version: "0.1.0",
  description: "Both audio inputs are optional and reach mixer lanes",
  inputs: [
    { id: "audioIn", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in1" }] },
    { id: "extraIn", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in2" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "mix", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "local", parameters: { inputs: 2 } },
  ],
  connections: [],
};

// Fixed internal source keeps the same all-optional external surface executable.
const fixedSourceMixerDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07b-fixed-source-mixer",
  version: "0.1.0",
  description: "An internal sine occupies mixer lane 1; the external input is optional lane 2",
  inputs: [{ id: "audioIn", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in2" }] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "mix", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 440 } },
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "local", parameters: { inputs: 2 } },
  ],
  connections: [link("osc-mix", "osc", "audioOut", "mix", "in1")],
};

// --- graphs ----------------------------------------------------------------

const sourceFlat = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } },
  { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.4 } },
], [link("osc-amp", "osc", "audioOut", "amp", "audioIn")], { nodeId: "amp", portId: "audioOut" }, "m2r07-source-flat");

const sourceHost = graph([
  { id: "call", moduleId: sourceDefinition.id, moduleVersion: sourceDefinition.version, layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "audioOut" }, "m2r07-source-wrapped");

const chainFlat = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "filter", moduleId: "anae.lowpass", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 900, resonance: 0 } },
  { id: "clip", moduleId: "anae.distortion", moduleVersion: "0.1.0", layerId: "main", parameters: { drive: 2 } },
  { id: "echo", moduleId: "anae.delay", moduleVersion: "0.1.0", layerId: "main", parameters: { timeMs: 120, feedback: 0.3, wet: 0.4 } },
], [
  link("osc-filter", "osc", "audioOut", "filter", "audioIn"),
  link("filter-clip", "filter", "audioOut", "clip", "audioIn"),
  link("clip-echo", "clip", "audioOut", "echo", "audioIn"),
], { nodeId: "echo", portId: "audioOut" }, "m2r07-chain-flat");

const chainHost = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: chainDefinition.id, moduleVersion: chainDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r07-chain-wrapped");

const reverbNodeId = subgraphNodeId("call", "rev");
const reverbFlatSameId = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: reverbNodeId, moduleId: "anae.reverb", moduleVersion: "0.1.0", layerId: "main", parameters: { tailSeconds: 0.8, wet: 0.5 } },
], [link("osc-rev", "osc", "audioOut", reverbNodeId, "audioIn")], { nodeId: reverbNodeId, portId: "audioOut" }, "m2r07-reverb-flat-sameid");

const reverbFlatNatural = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "rev", moduleId: "anae.reverb", moduleVersion: "0.1.0", layerId: "main", parameters: { tailSeconds: 0.8, wet: 0.5 } },
], [link("osc-rev", "osc", "audioOut", "rev", "audioIn")], { nodeId: "rev", portId: "audioOut" }, "m2r07-reverb-flat-natural");

const reverbHost = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: reverbDefinition.id, moduleVersion: reverbDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r07-reverb-wrapped");

const chainTailDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-chain-tail",
  version: "0.1.0",
  description: "One-shot burst through a deterministic delay tail",
  inputs: [{ id: "audioIn", kind: "audio", targets: [{ nodeId: "trim", portId: "audioIn" }] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "echo", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "filter", moduleId: "anae.lowpass", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 900, resonance: 0 } },
    { id: "echo", moduleId: "anae.delay", moduleVersion: "0.1.0", layerId: "local", parameters: { timeMs: 120, feedback: 0.3, wet: 0.6 } },
  ],
  connections: [
    link("trim-filter", "trim", "audioOut", "filter", "audioIn"),
    link("filter-echo", "filter", "audioOut", "echo", "audioIn"),
  ],
};

const reverbChainDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-reverb-chain",
  version: "0.1.0",
  description: "One-shot burst through low-pass, hard clip and a reverb tail",
  inputs: [{ id: "audioIn", kind: "audio", targets: [{ nodeId: "trim", portId: "audioIn" }] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "rev", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.4 } },
    { id: "filter", moduleId: "anae.lowpass", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 900, resonance: 0 } },
    { id: "clip", moduleId: "anae.distortion", moduleVersion: "0.1.0", layerId: "local", parameters: { drive: 1.5 } },
    { id: "rev", moduleId: "anae.reverb", moduleVersion: "0.1.0", layerId: "local", parameters: { tailSeconds: 0.8, wet: 0.5 } },
  ],
  connections: [
    link("trim-filter", "trim", "audioOut", "filter", "audioIn"),
    link("filter-clip", "filter", "audioOut", "clip", "audioIn"),
    link("clip-rev", "clip", "audioOut", "rev", "audioIn"),
  ],
};

const dualDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07-dual",
  version: "0.1.0",
  description: "Two audio inputs routed to two independent gain lanes",
  inputs: [
    { id: "audioA", kind: "audio", targets: [{ nodeId: "gainA", portId: "audioIn" }] },
    { id: "audioB", kind: "audio", targets: [{ nodeId: "gainB", portId: "audioIn" }] },
  ],
  outputs: [
    { id: "outA", kind: "audio", source: { nodeId: "gainA", portId: "audioOut" } },
    { id: "outB", kind: "audio", source: { nodeId: "gainB", portId: "audioOut" } },
  ],
  parameters: [],
  nodes: [
    { id: "gainA", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "gainB", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
  ],
  connections: [],
};

function dualHost(connections: unknown[], output: { nodeId: string; portId: string }, graphId: string) {
  return graph([
    { id: "sine220", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
    { id: "sine660", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 660 } },
    { id: "call", moduleId: dualDefinition.id, moduleVersion: dualDefinition.version, layerId: "main", parameters: {} },
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
  ], connections, output, graphId);
}

const dualA = dualHost([
  link("a-in", "sine220", "audioOut", "call", "audioA"),
  link("b-in", "sine660", "audioOut", "call", "audioB"),
], { nodeId: "call", portId: "outA" }, "m2r07-dual-a");

const dualB = dualHost([
  link("a-in", "sine220", "audioOut", "call", "audioA"),
  link("b-in", "sine660", "audioOut", "call", "audioB"),
], { nodeId: "call", portId: "outB" }, "m2r07-dual-b");

const dualSwapped = dualHost([
  link("a-in", "sine660", "audioOut", "call", "audioA"),
  link("b-in", "sine220", "audioOut", "call", "audioB"),
], { nodeId: "call", portId: "outA" }, "m2r07-dual-swapped");

const dualMixed = dualHost([
  link("a-in", "sine220", "audioOut", "call", "audioA"),
  link("b-in", "sine660", "audioOut", "call", "audioB"),
  link("a-mix", "call", "outA", "mix", "in1"),
  link("b-mix", "call", "outB", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" }, "m2r07-dual-mixed");

const burstNode = { id: "burst", moduleId: "anae.noise-burst", moduleVersion: "0.1.0", layerId: "main", parameters: { duration: 0.018 } };

function tailFlat(graphId: string, ids: { trim: string; filter: string; clip?: string; tail: string }, tailDefinition: "delay" | "reverb") {
  const nodes: unknown[] = [
    burstNode,
    { id: ids.trim, moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: tailDefinition === "delay" ? 0.5 : 0.4 } },
    { id: ids.filter, moduleId: "anae.lowpass", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 900, resonance: 0 } },
  ];
  const connections: unknown[] = [link("burst-trim", "burst", "audioOut", ids.trim, "audioIn"), link("trim-filter", ids.trim, "audioOut", ids.filter, "audioIn")];
  if (tailDefinition === "delay") {
    nodes.push({ id: ids.tail, moduleId: "anae.delay", moduleVersion: "0.1.0", layerId: "main", parameters: { timeMs: 120, feedback: 0.3, wet: 0.6 } });
    connections.push(link("filter-tail", ids.filter, "audioOut", ids.tail, "audioIn"));
  } else {
    nodes.push({ id: ids.clip!, moduleId: "anae.distortion", moduleVersion: "0.1.0", layerId: "main", parameters: { drive: 1.5 } });
    nodes.push({ id: ids.tail, moduleId: "anae.reverb", moduleVersion: "0.1.0", layerId: "main", parameters: { tailSeconds: 0.8, wet: 0.5 } });
    connections.push(link("filter-clip", ids.filter, "audioOut", ids.clip!, "audioIn"));
    connections.push(link("clip-tail", ids.clip!, "audioOut", ids.tail, "audioIn"));
  }
  return graph(nodes, connections, { nodeId: ids.tail, portId: "audioOut" }, graphId);
}

function tailHost(definition: SubgraphDefinitionV2, graphId: string) {
  return graph([
    burstNode,
    { id: "call", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} },
  ], [link("burst-call", "burst", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, graphId);
}

const chainTailExpandedIds = { trim: subgraphNodeId("call", "trim"), filter: subgraphNodeId("call", "filter"), tail: subgraphNodeId("call", "echo") };
const chainTailFlat = tailFlat("m2r07-chain-tail-flat", chainTailExpandedIds, "delay");
const chainTailHost = tailHost(chainTailDefinition, "m2r07-chain-tail-wrapped");
const reverbChainFlatSameId = tailFlat("m2r07-reverb-chain-flat-sameid", {
  trim: subgraphNodeId("call", "trim"), filter: subgraphNodeId("call", "filter"),
  clip: subgraphNodeId("call", "clip"), tail: subgraphNodeId("call", "rev"),
}, "reverb");
const reverbChainFlatNatural = tailFlat("m2r07-reverb-chain-flat-natural", { trim: "trim", filter: "filter", clip: "clip", tail: "rev" }, "reverb");
const reverbChainHost = tailHost(reverbChainDefinition, "m2r07-reverb-chain-wrapped");

const requiredMissingHost = graph([
  { id: "call", moduleId: chainDefinition.id, moduleVersion: chainDefinition.version, layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "audioOut" }, "m2r07-required-missing");

const legacyHost = energyPulseDirectGraph({});

const optionalLaneHost = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: optionalLaneDefinition.id, moduleVersion: optionalLaneDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r07a-optional-lane-wrapped");
const optionalLaneFlat = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [
  link("osc-trim", "osc", "audioOut", "trim", "audioIn"),
  link("trim-mix", "trim", "audioOut", "mix", "in1"),
], { nodeId: "mix", portId: "audioOut" }, "m2r07a-optional-lane-flat");

const mixerEmptyHost = graph([
  { id: "call", moduleId: emptyOptionalMixerDefinition.id, moduleVersion: emptyOptionalMixerDefinition.version, layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "audioOut" }, "m2r07b-mixer-empty");
const mixerOneLaneHost = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: emptyOptionalMixerDefinition.id, moduleVersion: emptyOptionalMixerDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r07b-mixer-one-lane");
const mixerOneLaneFlat = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [link("osc-mix", "osc", "audioOut", "mix", "in1")], { nodeId: "mix", portId: "audioOut" }, "m2r07b-mixer-one-lane-flat");
const mixerFixedSourceHost = graph([
  { id: "call", moduleId: fixedSourceMixerDefinition.id, moduleVersion: fixedSourceMixerDefinition.version, layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "audioOut" }, "m2r07b-mixer-fixed-source");
const mixerFixedSourceFlat = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } },
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [link("osc-mix", "osc", "audioOut", "mix", "in1")], { nodeId: "mix", portId: "audioOut" }, "m2r07b-mixer-fixed-source-flat");



// --- saved projects --------------------------------------------------------

const chainProject: FormalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: chainHost as never,
  layout: { osc: { x: 0, y: 0 }, call: { x: 240, y: 0 } },
  nodeNames: { osc: "Source", call: "Chain" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [chainDefinition],
};
const chainProjectText = serializeFormalProject(chainProject);
writeJson(join(casesDir, "chain-project.json"), JSON.parse(chainProjectText));
const reopenedChain = valueOf(parseFormalProject(chainProjectText, modules));
const reopenedChainExpanded = valueOf(expandSubgraphs(reopenedChain.project.graph as never, reopenedChain.project.subgraphDefinitions as never, modules));
const originalChainExpanded = valueOf(expandSubgraphs(chainHost as never, [chainDefinition], modules));

const legacyProject: FormalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: legacyHost as never,
  layout: { "pulse-a": { x: 0, y: 0 } },
  nodeNames: { "pulse-a": "Legacy pulse" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [legacyDefinition],
};
const legacyProjectText = serializeFormalProject(legacyProject);
writeJson(join(casesDir, "legacy-project.json"), JSON.parse(legacyProjectText));
const reopenedLegacy = valueOf(parseFormalProject(legacyProjectText, modules));
const reopenedLegacyExpanded = valueOf(expandSubgraphs(reopenedLegacy.project.graph as never, reopenedLegacy.project.subgraphDefinitions as never, modules));
const originalLegacyExpanded = valueOf(expandSubgraphs(legacyHost as never, [legacyDefinition], modules));

// M2-R-07a: the optional-input definition survives a v4 save/reopen and expands
// to the same graph; the unconnected optional lane stays absent from the graph.
const optionalLaneProject: FormalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: optionalLaneHost as never,
  layout: { osc: { x: 0, y: 0 }, call: { x: 240, y: 0 } },
  nodeNames: { osc: "Source", call: "Optional lane" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [optionalLaneDefinition],
};
const optionalLaneProjectText = serializeFormalProject(optionalLaneProject);
writeJson(join(casesDir, "optional-lane-project.json"), JSON.parse(optionalLaneProjectText));
const reopenedOptionalLane = valueOf(parseFormalProject(optionalLaneProjectText, modules));
const reopenedOptionalLaneExpanded = valueOf(expandSubgraphs(
  reopenedOptionalLane.project.graph as never, reopenedOptionalLane.project.subgraphDefinitions as never, modules,
));
const originalOptionalLaneExpanded = valueOf(expandSubgraphs(optionalLaneHost as never, [optionalLaneDefinition], modules));

// M2-R-07b: the v4 project with the unconnected mixer opens (lenient read) but
// the strict execution preparation rejects it with the located diagnostic.
const emptyMixerProject: FormalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: mixerEmptyHost as never,
  layout: { call: { x: 240, y: 0 } },
  nodeNames: { call: "Empty mixer" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [emptyOptionalMixerDefinition],
};
const emptyMixerProjectText = serializeFormalProject(emptyMixerProject);
writeJson(join(casesDir, "empty-mixer-project.json"), JSON.parse(emptyMixerProjectText));
const reopenedEmptyMixer = valueOf(parseFormalProject(emptyMixerProjectText, modules));
const emptyMixerStrict = expandSubgraphs(
  reopenedEmptyMixer.project.graph as never, reopenedEmptyMixer.project.subgraphDefinitions as never, modules,
);
if (emptyMixerStrict.ok) failure("strict execution preparation must reject the all-empty mixer project");
writeJson(join(resultsDir, "mixer-open-vs-execute.json"), {
  project: "cases/empty-mixer-project.json",
  opened: true,
  reopenedCallNodeParameters: (reopenedEmptyMixer.project.graph.nodes.find(node => node.id === "call") as { parameters?: unknown } | undefined)?.parameters,
  authoringExpansion: expandSubgraphs(
    mixerEmptyHost as never, [emptyOptionalMixerDefinition], modules, { requireInputsConnected: false },
  ).ok,
  strictExpansion: {
    ok: emptyMixerStrict.ok,
    code: emptyMixerStrict.ok ? null : emptyMixerStrict.error.code,
    message: emptyMixerStrict.ok ? null : emptyMixerStrict.error.message,
  },
});

// Candidate v3 round-trip keeps the definition version unchanged.
const candidateSaved = valueOf(serializeCandidateProject(chainHost as never, {}, [chainDefinition]));
const candidateReopened = valueOf(parseCandidateProject(candidateSaved, modules));
writeJson(join(casesDir, "chain-candidate-project.json"), JSON.parse(candidateSaved));

// --- catalogs --------------------------------------------------------------

writeJson(join(casesDir, "source-v2.json"), [sourceDefinition]);
writeJson(join(casesDir, "chain-v2.json"), [chainDefinition]);
writeJson(join(casesDir, "chain-v2-renamed.json"), [renamedChainDefinition]);
writeJson(join(casesDir, "chain-tail-v2.json"), [chainTailDefinition]);
writeJson(join(casesDir, "reverb-v2.json"), [reverbDefinition]);
writeJson(join(casesDir, "reverb-chain-v2.json"), [reverbChainDefinition]);
writeJson(join(casesDir, "dual-v2.json"), [dualDefinition]);
writeJson(join(casesDir, "legacy-v1.json"), legacyCatalog);
writeJson(join(casesDir, "optional-lane-v2.json"), [optionalLaneDefinition]);
writeJson(join(casesDir, "empty-mixer-v2.json"), [emptyOptionalMixerDefinition]);
writeJson(join(casesDir, "fixed-source-mixer-v2.json"), [fixedSourceMixerDefinition]);

// --- failure samples -------------------------------------------------------

interface FailureSample {
  readonly id: string;
  readonly scenario: string;
  readonly expectedCode: string;
  readonly expectedMessage: string;
  readonly actual: { code: string; message: string } | { ok: true };
  readonly graph: unknown;
  readonly catalog: unknown;
}

function capture(id: string, scenario: string, expectedCode: string, expectedMessage: string, run: () => { ok: boolean; error?: { code: string; message: string } }): FailureSample {
  const result = run();
  return {
    id, scenario, expectedCode, expectedMessage,
    actual: result.ok ? { ok: true as const } : { code: result.error!.code, message: result.error!.message },
    graph: currentSampleGraph,
    catalog: currentSampleCatalog,
  };
}

let currentSampleGraph: unknown = null;
let currentSampleCatalog: unknown = null;

const failures: FailureSample[] = [];

currentSampleGraph = requiredMissingHost;
currentSampleCatalog = [chainDefinition];
failures.push(capture(
  "required-unconnected",
  "A required audio input has no host source.",
  "INVALID_GRAPH",
  "Subgraph call call input port audioIn (audio) is required but has no source.",
  () => expandSubgraphs(requiredMissingHost as never, [chainDefinition], modules),
));

// M2-R-07a: two external inputs bound to the same single-source internal target
// must be rejected by definition validation, naming both ports and the target.
const sharedTargetDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r07a-shared-target",
  version: "0.1.0",
  description: "Two control ports bound to the same modulation input",
  inputs: [
    { id: "modA", kind: "control", targets: [{ nodeId: "gain", portId: "modulationIn" }] },
    { id: "modB", kind: "control", targets: [{ nodeId: "gain", portId: "modulationIn" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
  parameters: [],
  nodes: [{ id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } }],
  connections: [],
};
currentSampleGraph = graph([
  { id: "lfo-a", moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate: 2, depth: 0.4 } },
  { id: "lfo-b", moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate: 2, depth: 0.6 } },
  { id: "call", moduleId: sharedTargetDefinition.id, moduleVersion: sharedTargetDefinition.version, layerId: "main", parameters: {} },
], [
  link("a", "lfo-a", "controlOut", "call", "modA"),
  link("b", "lfo-b", "controlOut", "call", "modB"),
], { nodeId: "call", portId: "audioOut" }, "m2r07a-shared-target-host");
currentSampleCatalog = [sharedTargetDefinition];
failures.push(capture(
  "shared-internal-target",
  "Two external inputs bind the same single-source internal modulation input.",
  "INVALID_GRAPH",
  "Subgraph ... input ports modA and modB both target gain.modulationIn, which accepts a single source.",
  () => expandSubgraphs(currentSampleGraph as never, [sharedTargetDefinition], modules),
));

// M2-R-07a: an optional audio input may only target a port with a verified
// unconnected behavior. A filter input needs a real source, so the declaration
// is rejected at definition validation with the external port in the message.
const optionalIntoFilterDefinition: SubgraphDefinitionV2 = {
  ...chainDefinition,
  id: "anae.subgraph.m2r07a-optional-filter",
  description: "Optional audio input straight into a filter that needs a source",
  inputs: chainDefinition.inputs.map(port => ({ ...port, required: false })),
};
currentSampleGraph = graph([
  { id: "call", moduleId: optionalIntoFilterDefinition.id, moduleVersion: optionalIntoFilterDefinition.version, layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "audioOut" }, "m2r07a-optional-filter-host");
currentSampleCatalog = [optionalIntoFilterDefinition];
failures.push(capture(
  "optional-input-requires-source",
  "An optional audio input targets a filter input that has no unconnected behavior.",
  "INVALID_GRAPH",
  "Subgraph ... input audioIn is optional but target filter.audioIn requires a source.",
  () => expandSubgraphs(currentSampleGraph as never, [optionalIntoFilterDefinition], modules),
));

// M2-R-07b: execution preparation must report the subgraph instance and the
// related external inputs when every mixer lane is unconnected. Opening the
// same project stays allowed because expansion is lenient on the read path.
currentSampleGraph = mixerEmptyHost;
currentSampleCatalog = [emptyOptionalMixerDefinition];
failures.push(capture(
  "mixer-no-source",
  "Every mixer lane belongs to an optional external input and none is connected.",
  "INVALID_GRAPH",
  "Subgraph call call internal mixer mix has no connected audio source; input port(s) audioIn, extraIn are unconnected and the definition has no fixed internal source.",
  () => expandSubgraphs(mixerEmptyHost as never, [emptyOptionalMixerDefinition], modules),
));


currentSampleGraph = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: chainDefinition.id, moduleVersion: chainDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], null, "m2r07-type-change-host");
currentSampleCatalog = [{
  ...chainDefinition,
  inputs: [{ id: "audioIn", kind: "control", targets: [{ nodeId: "filter", portId: "audioIn" }] }],
}];
{
  const changed = currentSampleCatalog as SubgraphDefinitionV2[];
  // The definition itself is inconsistent; this sample shows the located definition error.
  const result = expandSubgraphs(currentSampleGraph as never, changed, modules);
  failures.push({
    id: "port-kind-change",
    scenario: "An audio port is changed to control while its internal target still expects audio.",
    expectedCode: "INVALID_GRAPH",
    expectedMessage: "Subgraph ... input audioIn is control but target filter.audioIn is audio.",
    actual: result.ok ? { ok: true } : { code: result.error.code, message: result.error.message },
    graph: currentSampleGraph,
    catalog: changed,
  });
}

currentSampleGraph = dualHost([
  link("a-in", "sine220", "audioOut", "call", "audioA"),
  link("b-in", "sine660", "audioOut", "call", "audioB"),
  link("second-a", "sine660", "audioOut", "call", "audioA"),
], { nodeId: "call", portId: "outA" }, "m2r07-duplicate-source-host");
currentSampleCatalog = [dualDefinition];
failures.push(capture(
  "duplicate-source",
  "One subgraph input has two host sources.",
  "INVALID_GRAPH",
  "Input call.audioA already has a source.",
  () => expandSubgraphs(currentSampleGraph as never, [dualDefinition], modules),
));

currentSampleGraph = graph([
  { id: "call", moduleId: "anae.subgraph.m2r07-cycle", moduleVersion: "0.1.0", layerId: "main", parameters: {} },
], [], { nodeId: "call", portId: "outA" }, "m2r07-cycle-host");
const cycleDefinition: SubgraphDefinitionV2 = {
  ...dualDefinition,
  id: "anae.subgraph.m2r07-cycle",
  inputs: [],
  outputs: [{ id: "outA", kind: "audio", source: { nodeId: "gainA", portId: "audioOut" } }],
  connections: [
    link("a-b", "gainA", "audioOut", "gainB", "audioIn"),
    link("b-a", "gainB", "audioOut", "gainA", "audioIn"),
  ],
};
currentSampleCatalog = [cycleDefinition];
failures.push(capture(
  "internal-cycle",
  "The definition internal graph has a cycle.",
  "INVALID_GRAPH",
  "Subgraph anae.subgraph.m2r07-cycle@0.1.0 contains a cycle.",
  () => expandSubgraphs(currentSampleGraph as never, [cycleDefinition], modules),
));

currentSampleGraph = graph([
  { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
  { id: "call", moduleId: chainDefinition.id, moduleVersion: chainDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r07-event-host");
currentSampleCatalog = [chainDefinition];
{
  const eventHost = {
    ...currentSampleGraph as never as Record<string, unknown>,
    timeline: [{ id: "open-call", type: "trigger", timeSeconds: 0.1, target: { nodeId: "call", portId: "audioIn" } }],
  };
  const result = expandSubgraphs(eventHost as never, [chainDefinition], modules);
  failures.push({
    id: "timeline-targets-call",
    scenario: "A timeline event targets a subgraph call, which needs the M2-R-11 event boundary.",
    expectedCode: "UNSUPPORTED_CAPABILITY",
    expectedMessage: "Timeline event open-call targets subgraph call call; ... until M2-R-11.",
    actual: result.ok ? { ok: true } : { code: result.error.code, message: result.error.message },
    graph: eventHost,
    catalog: [chainDefinition],
  });
}

writeJson(join(resultsDir, "failure-samples.json"), {
  generatedAt: new Date().toISOString(),
  note: "Actual diagnostics from the M2-R-07 implementation. The WAV harness additionally renders required-missing to prove the failure is reported through the normal render entry.",
  failures,
});

// --- save/reopen record ----------------------------------------------------

writeJson(join(resultsDir, "save-reopen.json"), {
  generatedAt: new Date().toISOString(),
  formalProject: {
    file: "cases/chain-project.json",
    savedBytes: Buffer.byteLength(chainProjectText),
    reopenedNodes: reopenedChain.project.graph.nodes.length,
    reopenedDefinitions: reopenedChain.project.subgraphDefinitions.map(item => `${item.id}@${item.version}:${item.schemaVersion}`),
    expandedEqualsInMemory: JSON.stringify(reopenedChainExpanded) === JSON.stringify(originalChainExpanded),
    output: reopenedChainExpanded.output,
  },
  legacyProject: {
    file: "cases/legacy-project.json",
    reopenedDefinitions: reopenedLegacy.project.subgraphDefinitions.map(item => `${item.id}@${item.version}:${item.schemaVersion}`),
    expandedEqualsInMemory: JSON.stringify(reopenedLegacyExpanded) === JSON.stringify(originalLegacyExpanded),
    output: reopenedLegacyExpanded.output,
  },
  candidateProject: {
    file: "cases/chain-candidate-project.json",
    definitionSchemaVersions: candidateReopened.definitions.map(item => item.schemaVersion),
    expandedEqualsInMemory: JSON.stringify(candidateReopened.graph) === JSON.stringify(originalChainExpanded),
  },
  optionalLaneProject: {
    file: "cases/optional-lane-project.json",
    reopenedDefinitions: reopenedOptionalLane.project.subgraphDefinitions.map(item => `${item.id}@${item.version}:${item.schemaVersion}`),
    expandedEqualsInMemory: JSON.stringify(reopenedOptionalLaneExpanded) === JSON.stringify(originalOptionalLaneExpanded),
    unconnectedOptionalLaneConnections: reopenedOptionalLaneExpanded.connections.filter(connection => connection.to.portId === "in2").length,
    output: reopenedOptionalLaneExpanded.output,
  },
});

// --- render input ----------------------------------------------------------

const renderInput = {
  durationSeconds: 0.5,
  sampleRateHz: 48000,
  channels: 1,
  outputDir: "work/m2-r-07-09/results/m2r07-render",
  isolate: true,
  renders: [
    { name: "source-flat", mode: "preview", graph: sourceFlat },
    { name: "source-wrapped", mode: "trial", graph: sourceHost, catalogFile: "../cases/source-v2.json" },
    { name: "chain-flat", mode: "preview", graph: chainFlat, durationSeconds: 1.5 },
    { name: "chain-wrapped", mode: "trial", graph: chainHost, catalogFile: "../cases/chain-v2.json", durationSeconds: 1.5 },
    { name: "chain-renamed", mode: "trial", graph: chainHost, catalogFile: "../cases/chain-v2-renamed.json", durationSeconds: 1.5 },
    { name: "chain-saved", mode: "trial", graph: chainHost, catalogFile: "../cases/chain-project.json", durationSeconds: 1.5 },
    { name: "reverb-flat-sameid", mode: "preview", graph: reverbFlatSameId, durationSeconds: 1.5 },
    { name: "reverb-flat-natural", mode: "preview", graph: reverbFlatNatural, durationSeconds: 1.5 },
    { name: "reverb-wrapped", mode: "trial", graph: reverbHost, catalogFile: "../cases/reverb-v2.json", durationSeconds: 1.5 },
    { name: "chain-tail-flat", mode: "preview", graph: chainTailFlat, durationSeconds: 1.5 },
    { name: "chain-tail-wrapped", mode: "trial", graph: chainTailHost, catalogFile: "../cases/chain-tail-v2.json", durationSeconds: 1.5 },
    { name: "reverb-chain-flat-sameid", mode: "preview", graph: reverbChainFlatSameId, durationSeconds: 1.5 },
    { name: "reverb-chain-flat-natural", mode: "preview", graph: reverbChainFlatNatural, durationSeconds: 1.5 },
    { name: "reverb-chain-wrapped", mode: "trial", graph: reverbChainHost, catalogFile: "../cases/reverb-chain-v2.json", durationSeconds: 1.5 },
    { name: "dual-a", mode: "trial", graph: dualA, catalogFile: "../cases/dual-v2.json" },
    { name: "dual-b", mode: "trial", graph: dualB, catalogFile: "../cases/dual-v2.json" },
    { name: "dual-swapped", mode: "trial", graph: dualSwapped, catalogFile: "../cases/dual-v2.json" },
    { name: "dual-mixed", mode: "trial", graph: dualMixed, catalogFile: "../cases/dual-v2.json" },
    { name: "legacy-flat", mode: "preview", graph: energyPulseDirectManualGraph() },
    { name: "legacy-wrapped", mode: "trial", graph: legacyHost, catalogFile: "../cases/legacy-v1.json" },
    { name: "optional-lane-flat", mode: "preview", graph: optionalLaneFlat },
    { name: "optional-lane-wrapped", mode: "trial", graph: optionalLaneHost, catalogFile: "../cases/optional-lane-v2.json" },
    { name: "mixer-one-lane-flat", mode: "preview", graph: mixerOneLaneFlat },
    { name: "mixer-one-lane-wrapped", mode: "trial", graph: mixerOneLaneHost, catalogFile: "../cases/empty-mixer-v2.json" },
    { name: "mixer-fixed-source-flat", mode: "preview", graph: mixerFixedSourceFlat },
    { name: "mixer-fixed-source-wrapped", mode: "trial", graph: mixerFixedSourceHost, catalogFile: "../cases/fixed-source-mixer-v2.json" },
    { name: "mixer-all-empty", mode: "trial", graph: mixerEmptyHost, catalogFile: "../cases/empty-mixer-v2.json", durationSeconds: 0.2 },
    { name: "required-missing", mode: "trial", graph: requiredMissingHost, catalogFile: "../cases/chain-v2.json", durationSeconds: 0.2 },
  ],
};
writeJson(join(inputsDir, "m2r07-render.json"), renderInput);

// --- sanity ----------------------------------------------------------------

const expandedChecks = [
  ["source-wrapped", valueOf(expandSubgraphs(sourceHost as never, [sourceDefinition], modules))],
  ["chain-wrapped", valueOf(expandSubgraphs(chainHost as never, [chainDefinition], modules))],
  ["reverb-wrapped", valueOf(expandSubgraphs(reverbHost as never, [reverbDefinition], modules))],
  ["dual-a", valueOf(expandSubgraphs(dualA as never, [dualDefinition], modules))],
  ["dual-b", valueOf(expandSubgraphs(dualB as never, [dualDefinition], modules))],
  ["dual-swapped", valueOf(expandSubgraphs(dualSwapped as never, [dualDefinition], modules))],
  ["dual-mixed", valueOf(expandSubgraphs(dualMixed as never, [dualDefinition], modules))],
  ["chain-tail-wrapped", valueOf(expandSubgraphs(chainTailHost as never, [chainTailDefinition], modules))],
  ["reverb-chain-wrapped", valueOf(expandSubgraphs(reverbChainHost as never, [reverbChainDefinition], modules))],
  ["legacy-wrapped", valueOf(expandSubgraphs(legacyHost as never, [legacyDefinition], modules))],
  ["optional-lane-wrapped", valueOf(expandSubgraphs(optionalLaneHost as never, [optionalLaneDefinition], modules))],
  ["mixer-one-lane-wrapped", valueOf(expandSubgraphs(mixerOneLaneHost as never, [emptyOptionalMixerDefinition], modules))],
  ["mixer-fixed-source-wrapped", valueOf(expandSubgraphs(mixerFixedSourceHost as never, [fixedSourceMixerDefinition], modules))],
];
for (const [name, expanded] of expandedChecks) {
  const valid = validateSoundGraph(expanded as never, modules);
  if (!valid.ok) failure(`${name} expanded graph is invalid: ${valid.error.message}`);
}
writeJson(join(resultsDir, "build-summary.json"), {
  generatedAt: new Date().toISOString(),
  modules: modules.length,
  definitions: {
    source: defaultVersion(sourceDefinition),
    chain: defaultVersion(chainDefinition),
    reverb: defaultVersion(reverbDefinition),
    dual: defaultVersion(dualDefinition),
    legacy: defaultVersion(legacyDefinition),
    optionalLane: defaultVersion(optionalLaneDefinition),
  },
  expandedNodeCounts: Object.fromEntries(expandedChecks.map(([name, expanded]) => [name, (expanded as { nodes: unknown[] }).nodes.length])),
  subgraphCallDefinitions: subgraphCallDefinitions([sourceDefinition, chainDefinition, reverbDefinition, dualDefinition, optionalLaneDefinition]).map(call => `${call.id}@${call.version}`),
  optionalLaneUnconnectedTargets: (failures.find(item => item.id === "optional-input-requires-source")?.actual as { code?: string } | undefined)?.code ?? null,
  requiredMissingFailure: failures.find(item => item.id === "required-unconnected")?.actual,
  rerun: "node work/m2-r-07-09/tools/build-07-cases.mts",
});

function defaultVersion(definition: SubgraphDefinition): string {
  return `${definition.id}@${definition.version}:${definition.schemaVersion}`;
}

console.log("M2-R-07 cases built");
console.log(`catalogs: ${["source-v2", "chain-v2", "chain-v2-renamed", "reverb-v2", "dual-v2", "legacy-v1", "optional-lane-v2"].map(name => name).join(", ")}`);
console.log(`renders: ${renderInput.renders.length}`);
console.log(`failure samples: ${failures.map(item => item.id).join(", ")}`);
console.log(`saved projects: chain-project.json, legacy-project.json, chain-candidate-project.json, optional-lane-project.json, empty-mixer-project.json`);