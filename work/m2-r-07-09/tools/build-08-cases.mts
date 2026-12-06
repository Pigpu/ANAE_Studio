// M2-R-08 evidence builder.
//
// Builds deterministic flat-reference and wrapped-subgraph graphs for control
// routing, shared controllers, public parameters and automation, then writes
// the Chrome WAV harness input and the save/reopen project.
//
//   node work/m2-r-07-09/tools/build-08-cases.mts
//
// Outputs: cases/08/*.json (catalogs + v4 project), inputs/m2r08-render.json,
// results/m2r08-build.json.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expandSubgraphs, subgraphCallDefinitions, subgraphNodeId, validateSoundGraph,
  type SubgraphDefinitionV2,
} from "../../../packages/soundgraph/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import {
  parseFormalProject, serializeFormalProject, type FormalProject,
} from "../../../apps/anae-editor/src/formal-project.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const casesDir = join(root, "cases/08");
const inputsDir = join(root, "inputs");
const resultsDir = join(root, "results");
for (const dir of [casesDir, inputsDir, resultsDir]) mkdirSync(dir, { recursive: true });

const modules = baseNodeDefinitions();
const layer = [{ id: "main", name: "Main", locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const fail = (message: string) => { throw new Error(message); };
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
function graph(nodes: unknown[], connections: unknown[], output: { nodeId: string; portId: string } | null, graphId: string) {
  return { schemaVersion: "0.2.0", graphId, revision: 0, seed: 42, layers: layer, nodes, connections, timeline: [], output };
}
const lfoNode = (id: string, rate: number, depth: number) => ({
  id, moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate, depth },
});
const oscillator = (id: string, frequency: number) => ({
  id, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency },
});
const gainNode = (id: string, gain: number, extra: Record<string, unknown> = {}) => ({
  id, moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain }, ...extra,
});

// --- definitions -----------------------------------------------------------

const sourceControlDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r08-source-control",
  version: "0.1.0",
  description: "Sine source with an internal LFO exposed as a control output",
  inputs: [],
  outputs: [
    { id: "audioOut", kind: "audio", source: { nodeId: "amp", portId: "audioOut" } },
    { id: "modOut", kind: "control", source: { nodeId: "lfo", portId: "controlOut" } },
  ],
  parameters: [],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 220 } },
    { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "lfo", moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "local", parameters: { rate: 1, depth: 0.5 } },
  ],
  connections: [link("osc-amp", "osc", "audioOut", "amp", "audioIn")],
};

const controlProcessorDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r08-control-processor",
  version: "0.1.0",
  description: "Audio gain modulated by a control input",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "amp", portId: "audioIn" }] },
    { id: "mod", kind: "control", targets: [{ nodeId: "amp", portId: "modulationIn" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "amp", portId: "audioOut" } }],
  parameters: [],
  nodes: [{ id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } }],
  connections: [],
};

const sharedControlDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r08-shared-control",
  version: "0.1.0",
  description: "Two internal gain targets driven by one control input",
  inputs: [{ id: "mod", kind: "control", targets: [
    { nodeId: "gainA", portId: "modulationIn" },
    { nodeId: "gainB", portId: "modulationIn" },
  ] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "mix", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "oscA", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 220 } },
    { id: "gainA", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "oscB", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 330 } },
    { id: "gainB", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "local", parameters: { inputs: 2 } },
  ],
  connections: [
    link("a-in", "oscA", "audioOut", "gainA", "audioIn"),
    link("b-in", "oscB", "audioOut", "gainB", "audioIn"),
    link("a-mix", "gainA", "audioOut", "mix", "in1"),
    link("b-mix", "gainB", "audioOut", "mix", "in2"),
  ],
};

const modulatedSourceDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r08-modulated-source",
  version: "0.1.0",
  description: "Sine source whose gain is modulated by one control input",
  inputs: [{ id: "mod", kind: "control", targets: [{ nodeId: "amp", portId: "modulationIn" }] }],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "amp", portId: "audioOut" } }],
  parameters: [],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 220 } },
    { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
  ],
  connections: [link("osc-amp", "osc", "audioOut", "amp", "audioIn")],
};

const publicParameterDefinition: SubgraphDefinitionV2 = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r08-public-params",
  version: "0.1.0",
  description: "Public level on a trim stage and public intensity on a modulated envelope stage",
  inputs: [
    { id: "audioIn", kind: "audio", targets: [{ nodeId: "trim", portId: "audioIn" }] },
    { id: "mod", kind: "control", targets: [{ nodeId: "amp", portId: "modulationIn" }] },
  ],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "amp", portId: "audioOut" } }],
  parameters: [
    {
      id: "level", description: "Trim level", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: "trim", parameterId: "gain", scale: 0.5, offset: 0.1 }],
    },
    {
      id: "intensity", description: "Envelope intensity", unit: "ratio", minimum: 0, maximum: 1, default: 0.8, automatable: true,
      targets: [
        { nodeId: "amp", parameterId: "gain", kind: "parameter" },
        { nodeId: "amp", parameterId: "gain", kind: "envelope-start" },
      ],
    },
  ],
  nodes: [
    { id: "trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.2 } },
    {
      id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.8 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
    },
  ],
  connections: [link("trim-amp", "trim", "audioOut", "amp", "audioIn")],
};

// --- graphs ----------------------------------------------------------------

// A. control output drives an external ordinary node and another subgraph.
const controlOutHost = graph([
  { id: "source", moduleId: sourceControlDefinition.id, moduleVersion: sourceControlDefinition.version, layerId: "main", parameters: {} },
  { id: "processor", moduleId: controlProcessorDefinition.id, moduleVersion: controlProcessorDefinition.version, layerId: "main", parameters: {} },
], [
  link("audio", "source", "audioOut", "processor", "audioIn"),
  link("control", "source", "modOut", "processor", "mod"),
], { nodeId: "processor", portId: "audioOut" }, "m2r08-control-out-wrapped");
const controlOutFlat = graph([
  oscillator("osc", 220),
  gainNode("ampA", 0.5),
  gainNode("ampB", 0.5),
  lfoNode("lfo", 1, 0.5),
], [
  link("osc-ampA", "osc", "audioOut", "ampA", "audioIn"),
  link("ampA-ampB", "ampA", "audioOut", "ampB", "audioIn"),
  link("lfo-ampB", "lfo", "controlOut", "ampB", "modulationIn"),
], { nodeId: "ampB", portId: "audioOut" }, "m2r08-control-out-flat");

// B. one control input fans out to several internal targets of one instance.
const sharedHost = graph([
  lfoNode("lfo", 2, 0.6),
  { id: "call", moduleId: sharedControlDefinition.id, moduleVersion: sharedControlDefinition.version, layerId: "main", parameters: {} },
], [link("lfo-call", "lfo", "controlOut", "call", "mod")], { nodeId: "call", portId: "audioOut" }, "m2r08-shared-targets-wrapped");
const sharedFlat = graph([
  oscillator("oscA", 220),
  oscillator("oscB", 330),
  gainNode("gainA", 0.5),
  gainNode("gainB", 0.5),
  lfoNode("lfo", 2, 0.6),
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [
  link("a-in", "oscA", "audioOut", "gainA", "audioIn"),
  link("b-in", "oscB", "audioOut", "gainB", "audioIn"),
  link("a-mix", "gainA", "audioOut", "mix", "in1"),
  link("b-mix", "gainB", "audioOut", "mix", "in2"),
  link("lfo-a", "lfo", "controlOut", "gainA", "modulationIn"),
  link("lfo-b", "lfo", "controlOut", "gainB", "modulationIn"),
], { nodeId: "mix", portId: "audioOut" }, "m2r08-shared-targets-flat");

// C. one shared external controller drives two subgraph instances.
const twoInstancesHost = graph([
  lfoNode("lfo", 2, 0.6),
  { id: "call-a", moduleId: modulatedSourceDefinition.id, moduleVersion: modulatedSourceDefinition.version, layerId: "main", parameters: {} },
  { id: "call-b", moduleId: modulatedSourceDefinition.id, moduleVersion: modulatedSourceDefinition.version, layerId: "main", parameters: {} },
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [
  link("lfo-a", "lfo", "controlOut", "call-a", "mod"),
  link("lfo-b", "lfo", "controlOut", "call-b", "mod"),
  link("a-mix", "call-a", "audioOut", "mix", "in1"),
  link("b-mix", "call-b", "audioOut", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" }, "m2r08-two-instances-wrapped");
function twoInstanceFlat(graphId: string) {
  return graph([
    oscillator("oscA", 220),
    oscillator("oscB", 220),
    gainNode("ampA", 0.5),
    gainNode("ampB", 0.5),
    lfoNode("lfoA", 2, 0.6),
    lfoNode("lfoB", 2, 0.6),
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
  ], [
    link("a-in", "oscA", "audioOut", "ampA", "audioIn"),
    link("b-in", "oscB", "audioOut", "ampB", "audioIn"),
    link("lfo-a", "lfoA", "controlOut", "ampA", "modulationIn"),
    link("lfo-b", "lfoB", "controlOut", "ampB", "modulationIn"),
    link("a-mix", "ampA", "audioOut", "mix", "in1"),
    link("b-mix", "ampB", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" }, graphId);
}

// D. two same-rate but independent controllers with different depths.
const twoControllerHost = graph([
  lfoNode("lfo-a", 2, 0.2),
  lfoNode("lfo-b", 2, 0.9),
  { id: "call-a", moduleId: modulatedSourceDefinition.id, moduleVersion: modulatedSourceDefinition.version, layerId: "main", parameters: {} },
  { id: "call-b", moduleId: modulatedSourceDefinition.id, moduleVersion: modulatedSourceDefinition.version, layerId: "main", parameters: {} },
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [
  link("a-control", "lfo-a", "controlOut", "call-a", "mod"),
  link("b-control", "lfo-b", "controlOut", "call-b", "mod"),
  link("a-mix", "call-a", "audioOut", "mix", "in1"),
  link("b-mix", "call-b", "audioOut", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" }, "m2r08-two-controllers-wrapped");
const twoControllerFlat = graph([
  oscillator("oscA", 220),
  oscillator("oscB", 220),
  gainNode("ampA", 0.5),
  gainNode("ampB", 0.5),
  lfoNode("lfoA", 2, 0.2),
  lfoNode("lfoB", 2, 0.9),
  { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
], [
  link("a-in", "oscA", "audioOut", "ampA", "audioIn"),
  link("b-in", "oscB", "audioOut", "ampB", "audioIn"),
  link("lfo-a", "lfoA", "controlOut", "ampA", "modulationIn"),
  link("lfo-b", "lfoB", "controlOut", "ampB", "modulationIn"),
  link("a-mix", "ampA", "audioOut", "mix", "in1"),
  link("b-mix", "ampB", "audioOut", "mix", "in2"),
], { nodeId: "mix", portId: "audioOut" }, "m2r08-two-controllers-flat");

const twoControllerFlatA = { ...twoControllerFlat, graphId: "m2r08-two-controllers-flat-a", output: { nodeId: "ampA", portId: "audioOut" } };
const twoControllerFlatB = { ...twoControllerFlat, graphId: "m2r08-two-controllers-flat-b", output: { nodeId: "ampB", portId: "audioOut" } };
const twoControllerHostA = { ...twoControllerHost, graphId: "m2r08-two-controllers-wrapped-a", output: { nodeId: "call-a", portId: "audioOut" } };
const twoControllerHostB = { ...twoControllerHost, graphId: "m2r08-two-controllers-wrapped-b", output: { nodeId: "call-b", portId: "audioOut" } };
// E. public parameters: direct/linear mapping plus host automation.
const publicParamsHost = graph([
  oscillator("osc", 220),
  lfoNode("lfo", 2, 0.4),
  {
    id: "call", moduleId: publicParameterDefinition.id, moduleVersion: publicParameterDefinition.version, layerId: "main",
    parameters: { level: 0.6, intensity: 0.8 },
    envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] },
  },
], [
  link("osc-call", "osc", "audioOut", "call", "audioIn"),
  link("lfo-call", "lfo", "controlOut", "call", "mod"),
], { nodeId: "call", portId: "audioOut" }, "m2r08-public-params-wrapped");
const publicParamsFlat = graph([
  oscillator("osc", 220),
  lfoNode("lfo", 2, 0.4),
  gainNode("trim", 0.1 + 0.5 * 0.6, { envelopes: { gain: [{ timeSeconds: 0, value: 0.1 + 0.5 * 0.2 }, { timeSeconds: 0.4, value: 0.1 + 0.5 * 0.9 }] } }),
  gainNode("amp", 0.8, { envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] } }),
], [
  link("osc-trim", "osc", "audioOut", "trim", "audioIn"),
  link("trim-amp", "trim", "audioOut", "amp", "audioIn"),
  link("lfo-amp", "lfo", "controlOut", "amp", "modulationIn"),
], { nodeId: "amp", portId: "audioOut" }, "m2r08-public-params-flat");

// F. defaults only (no instance values, no automation).
const publicDefaultsHost = graph([
  oscillator("osc", 220),
  { id: "call", moduleId: publicParameterDefinition.id, moduleVersion: publicParameterDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r08-public-defaults-wrapped");
const publicDefaultsFlat = graph([
  oscillator("osc", 220),
  gainNode("trim", 0.1 + 0.5 * 0.5),
  gainNode("amp", 0.8, { envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] } }),
], [
  link("osc-trim", "osc", "audioOut", "trim", "audioIn"),
  link("trim-amp", "trim", "audioOut", "amp", "audioIn"),
], { nodeId: "amp", portId: "audioOut" }, "m2r08-public-defaults-flat");

// G. optional control input left unconnected.
const noControlHost = graph([
  oscillator("osc", 220),
  { id: "call", moduleId: controlProcessorDefinition.id, moduleVersion: controlProcessorDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r08-no-control-wrapped");
const noControlFlat = graph([
  oscillator("osc", 220),
  gainNode("amp", 0.5),
], [link("osc-amp", "osc", "audioOut", "amp", "audioIn")], { nodeId: "amp", portId: "audioOut" }, "m2r08-no-control-flat");

// H. required control input missing (expected render failure).
const requiredControlDefinition: SubgraphDefinitionV2 = {
  ...controlProcessorDefinition,
  inputs: controlProcessorDefinition.inputs.map(port => port.id === "mod" ? { ...port, required: true } : port),
};
const requiredControlHost = graph([
  oscillator("osc", 220),
  { id: "call", moduleId: requiredControlDefinition.id, moduleVersion: requiredControlDefinition.version, layerId: "main", parameters: {} },
], [link("osc-call", "osc", "audioOut", "call", "audioIn")], { nodeId: "call", portId: "audioOut" }, "m2r08-required-control");

// I. saved v4 project for the public-parameter case.
const publicProject: FormalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: publicParamsHost as never,
  layout: { osc: { x: 0, y: 0 }, lfo: { x: 0, y: 120 }, call: { x: 260, y: 0 } },
  nodeNames: { osc: "Source", lfo: "Controller", call: "Processor" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [publicParameterDefinition],
};
const publicProjectText = serializeFormalProject(publicProject);
writeJson(join(casesDir, "public-params-project.json"), JSON.parse(publicProjectText));
const reopened = parseFormalProject(publicProjectText, modules);
if (!reopened.ok) fail(`project did not reopen: ${reopened.error.message}`);

// --- catalogs --------------------------------------------------------------

writeJson(join(casesDir, "source-control-v2.json"), [sourceControlDefinition]);
writeJson(join(casesDir, "control-out-v2.json"), [sourceControlDefinition, controlProcessorDefinition]);
writeJson(join(casesDir, "control-processor-v2.json"), [controlProcessorDefinition]);
writeJson(join(casesDir, "shared-control-v2.json"), [sharedControlDefinition]);
writeJson(join(casesDir, "modulated-source-v2.json"), [modulatedSourceDefinition]);
writeJson(join(casesDir, "public-params-v2.json"), [publicParameterDefinition]);
writeJson(join(casesDir, "required-control-v2.json"), [requiredControlDefinition]);

// --- validation and diagnostics -------------------------------------------

const expandedChecks = [
  ["control-out-wrapped", expandSubgraphs(controlOutHost as never, [sourceControlDefinition, controlProcessorDefinition], modules)],
  ["shared-targets-wrapped", expandSubgraphs(sharedHost as never, [sharedControlDefinition], modules)],
  ["two-instances-wrapped", expandSubgraphs(twoInstancesHost as never, [modulatedSourceDefinition], modules)],
  ["two-controllers-wrapped", expandSubgraphs(twoControllerHost as never, [modulatedSourceDefinition], modules)],
  ["public-params-wrapped", expandSubgraphs(publicParamsHost as never, [publicParameterDefinition], modules)],
  ["public-defaults-wrapped", expandSubgraphs(publicDefaultsHost as never, [publicParameterDefinition], modules)],
  ["no-control-wrapped", expandSubgraphs(noControlHost as never, [controlProcessorDefinition], modules)],
] as const;
for (const [name, result] of expandedChecks) {
  if (!result.ok) fail(`${name} failed to expand: ${result.error.code}: ${result.error.message}`);
  const valid = validateSoundGraph(result.value, modules);
  if (!valid.ok) fail(`${name} expanded graph is invalid: ${valid.error.message}`);
}
const requiredResult = expandSubgraphs(requiredControlHost as never, [requiredControlDefinition], modules);
if (requiredResult.ok) fail("the required control input should have been rejected");
const requiredDiagnostic = requiredResult.error;

const reopenedExpanded = expandSubgraphs(reopened.value.project.graph, reopened.value.project.subgraphDefinitions, modules);
const inMemoryExpanded = expandSubgraphs(publicParamsHost as never, [publicParameterDefinition], modules);
if (!reopenedExpanded.ok) fail(`reopened project did not expand: ${reopenedExpanded.error.message}`);
if (JSON.stringify(reopenedExpanded.value) !== JSON.stringify(inMemoryExpanded.ok ? inMemoryExpanded.value : null)) {
  fail("saved and in-memory public-parameter graphs expand differently");
}

writeJson(join(resultsDir, "m2r08-build.json"), {
  generatedAt: new Date().toISOString(),
  modules: modules.length,
  catalogs: ["source-control-v2", "control-processor-v2", "shared-control-v2", "modulated-source-v2", "public-params-v2", "required-control-v2"],
  callDefinitions: subgraphCallDefinitions([sourceControlDefinition, controlProcessorDefinition, sharedControlDefinition, modulatedSourceDefinition, publicParameterDefinition]).map(call => `${call.id}@${call.version}`),
  expandedOutputs: Object.fromEntries(expandedChecks.map(([name, result]) => [name, result.ok ? result.value.output : null])),
  requiredControlDiagnostic: requiredDiagnostic,
  saveReopen: {
    file: "cases/08/public-params-project.json",
    reopenedDefinitions: reopened.value.project.subgraphDefinitions.map(item => `${item.id}@${item.version}:${item.schemaVersion}`),
    expandedEqualsInMemory: true,
    callNodeParameters: (reopened.value.project.graph.nodes.find(node => node.id === "call") as { parameters?: unknown } | undefined)?.parameters,
    callNodeEnvelopes: (reopened.value.project.graph.nodes.find(node => node.id === "call") as { envelopes?: unknown } | undefined)?.envelopes,
  },
});

// --- render input ----------------------------------------------------------

const renderInput = {
  durationSeconds: 1,
  sampleRateHz: 48000,
  channels: 1,
  outputDir: "work/m2-r-07-09/results/m2r08-render",
  isolate: true,
  renders: [
    { name: "control-out-flat", mode: "preview", graph: controlOutFlat },
    { name: "control-out-wrapped", mode: "trial", graph: controlOutHost, catalogFile: "../cases/08/control-out-v2.json" },
    { name: "shared-targets-flat", mode: "preview", graph: sharedFlat },
    { name: "shared-targets-wrapped", mode: "trial", graph: sharedHost, catalogFile: "../cases/08/shared-control-v2.json" },
    { name: "two-instances-flat", mode: "preview", graph: twoInstanceFlat("m2r08-two-instances-flat") },
    { name: "two-instances-wrapped", mode: "trial", graph: twoInstancesHost, catalogFile: "../cases/08/modulated-source-v2.json" },
    { name: "two-controllers-flat", mode: "preview", graph: twoControllerFlat },
    { name: "two-controllers-wrapped", mode: "trial", graph: twoControllerHost, catalogFile: "../cases/08/modulated-source-v2.json" },
    { name: "two-controllers-flat-a", mode: "preview", graph: twoControllerFlatA },
    { name: "two-controllers-flat-b", mode: "preview", graph: twoControllerFlatB },
    { name: "two-controllers-wrapped-a", mode: "trial", graph: twoControllerHostA, catalogFile: "../cases/08/modulated-source-v2.json" },
    { name: "two-controllers-wrapped-b", mode: "trial", graph: twoControllerHostB, catalogFile: "../cases/08/modulated-source-v2.json" },
    { name: "public-params-flat", mode: "preview", graph: publicParamsFlat },
    { name: "public-params-wrapped", mode: "trial", graph: publicParamsHost, catalogFile: "../cases/08/public-params-v2.json" },
    { name: "public-params-saved", mode: "trial", graph: reopened.value.project.graph, catalogFile: "../cases/08/public-params-project.json" },
    { name: "public-defaults-flat", mode: "preview", graph: publicDefaultsFlat },
    { name: "public-defaults-wrapped", mode: "trial", graph: publicDefaultsHost, catalogFile: "../cases/08/public-params-v2.json" },
    { name: "no-control-flat", mode: "preview", graph: noControlFlat },
    { name: "no-control-wrapped", mode: "trial", graph: noControlHost, catalogFile: "../cases/08/control-processor-v2.json" },
    { name: "required-control", mode: "trial", graph: requiredControlHost, catalogFile: "../cases/08/required-control-v2.json", durationSeconds: 0.2 },
  ],
};
writeJson(join(inputsDir, "m2r08-render.json"), renderInput);

console.log("M2-R-08 cases built");
console.log(`renders: ${renderInput.renders.length}`);
console.log(`required control diagnostic: ${requiredDiagnostic.code}: ${requiredDiagnostic.message}`);
console.log("saved project: cases/08/public-params-project.json");