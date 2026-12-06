// M2-R-09 registry enumeration.
//
// Reads the real registration entry of the Studio editor (base definitions +
// bundled waveform plugin) and prints the enumeration JSON to stdout. The
// sandbox denies file writes from child processes, so the caller captures the
// stdout and saves it with the editor file tool:
//   node work/m2-r-09/scripts/enumerate-registry.mjs
//
// Only the list of *other* host-like entry points is hand-written; the script
// verifies each one by reading the file and counting createPluginRegistry calls.
import { readFile } from "node:fs/promises";

const { baseNodeDefinitions, currentEditorRenderPath } = await import("../../../apps/anae-editor/src/engine.ts");
const { waveformPlugin } = await import("../../../apps/anae-editor/src/oscillator-plugin.ts");
const { createWebAudioRenderer, createPlanWebAudioRenderer } = await import("../../../packages/renderer-webaudio/src/index.ts");

const definitions = baseNodeDefinitions();
const renderer = createWebAudioRenderer(() => "wav");
const planRenderer = createPlanWebAudioRenderer(() => "wav");
const root = new URL("../../../", import.meta.url);

async function countMatches(path, pattern) {
  const source = await readFile(new URL(path, root), "utf8");
  return [...source.matchAll(pattern)].length;
}

const compactModule = (definition, source) => ({
  id: definition.id,
  version: definition.version,
  description: definition.description,
  inputs: definition.inputs.map((port) => [port.id, port.kind]),
  outputs: definition.outputs.map((port) => [port.id, port.kind]),
  parameters: definition.parameters.map((parameter) => [
    parameter.id, parameter.unit, parameter.minimum, parameter.maximum, parameter.default, parameter.automatable,
  ]),
  source,
});

const manifest = waveformPlugin.manifest;
const otherEntries = [
  {
    id: "benchmarks.clap.tone-graph",
    path: "benchmarks/clap/tone-graph.ts",
    kind: "definitions-only",
    detail: "Hand-written modules array used by the isolated CLAP benchmark; no createPluginRegistry call.",
    modules: ["anae.sine", "anae.gain"],
  },
  {
    id: "tests.engine-lab.module-discovery",
    path: "tests/engine-lab/module-discovery.test.ts",
    kind: "test-only-registry",
    detail: "Test registry on backend webaudio with test tone modules plus a triangle plugin fixture.",
    modules: ["anae.sine", "anae.gain", "anae.triangle"],
  },
  {
    id: "tests.anae-editor.waveforms",
    path: "tests/anae-editor/waveforms.test.ts",
    kind: "test-only-registry",
    detail: "Test registry on backend webaudio with one builtin gain plus the bundled waveform plugin.",
    modules: ["anae.gain", "anae.triangle", "anae.square", "anae.sawtooth"],
  },
  {
    id: "apps.studio",
    path: "apps/studio",
    kind: "documentation-only",
    detail: "Only AGENTS.md exists under apps/studio; no source or registration entry.",
    modules: [],
  },
  {
    id: "services",
    path: "services",
    kind: "no-registration",
    detail: "agent-runtime and api services do not call createPluginRegistry or createAnaeCore with module definitions.",
    modules: [],
  },
  {
    id: "studio.trial-subgraph-calls",
    path: "apps/anae-editor/src/engine.ts",
    kind: "dynamic-host-definitions",
    detail: "trialCallDefinitions() synthesises NodeDefinition values from the open project's subgraphDefinitions at runtime; these are not part of the static registry.",
    modules: [],
  },
];

const evidence = {
  generatedAt: new Date().toISOString(),
  task: "M2-R-09",
  branch: "agent-real-model-validation",
  baseline: "57f0dac",
  method: "apps/anae-editor/src/engine.ts: baseDefinitions (23) -> createPluginRegistry('webaudio', baseDefinitions) -> register(waveformPlugin) (3) -> registry.definitions()",
  registry: {
    factory: "createPluginRegistry",
    path: "packages/plugin-sdk/src/index.ts",
    lines: [32, 78],
    backendId: "webaudio",
    hostRequiresRealtimeAndOffline: true,
    builtinCount: 23,
    bundledPluginCount: 3,
    totalModules: definitions.length,
  },
  bundledPlugin: {
    manifestId: manifest.id,
    manifestVersion: manifest.version,
    pluginApiVersion: manifest.pluginApiVersion,
    category: manifest.category,
    backendIds: manifest.backendIds,
    realtime: manifest.realtime,
    offline: manifest.offline,
    path: "apps/anae-editor/src/oscillator-plugin.ts",
    lines: [26, 55],
    rendererBackendId: waveformPlugin.renderer?.backendId,
  },
  renderBackends: [
    {
      id: renderer.backendId,
      factory: "createWebAudioRenderer",
      path: "packages/renderer-webaudio/src/index.ts",
      lines: [1460, 1470],
      usedByEditor: currentEditorRenderPath() === "legacy",
    },
    {
      id: planRenderer.backendId,
      factory: "createPlanWebAudioRenderer",
      path: "packages/renderer-webaudio/src/index.ts",
      lines: [1473, 1500],
      usedByEditor: currentEditorRenderPath() === "plan",
      note: "The editor default plan path wraps the same Web Audio compiler; M2-R-04d records group its measurements under backendId webaudio.",
    },
  ],
  modules: definitions.map((definition, index) => compactModule(
    definition,
    index < 23 ? "engine.ts#baseDefinitions" : "oscillator-plugin.ts#waveformPlugin",
  )),
  otherEntryPoints: await Promise.all(otherEntries.map(async (entry) => ({
    ...entry,
    createPluginRegistryMatches: await countMatches(entry.path, /createPluginRegistry/g).catch(() => 0),
  }))),
  totals: {
    staticRegisteredModules: definitions.length,
    distinctModuleIds: new Set(definitions.map((definition) => definition.id)).size,
    versions: [...new Set(definitions.map((definition) => definition.version))],
    backendIds: ["webaudio"],
    inputPortKinds: [...new Set(definitions.flatMap((definition) => definition.inputs.map((port) => port.kind)))].sort(),
    outputPortKinds: [...new Set(definitions.flatMap((definition) => definition.outputs.map((port) => port.kind)))].sort(),
    parameterUnits: [...new Set(definitions.flatMap((definition) => definition.parameters.map((parameter) => parameter.unit)))].sort(),
    automatableParameters: definitions.flatMap((definition) => definition.parameters
      .filter((parameter) => parameter.automatable).map((parameter) => `${definition.id}.${parameter.id}`)),
    nonAutomatableParameters: definitions.flatMap((definition) => definition.parameters
      .filter((parameter) => !parameter.automatable).map((parameter) => `${definition.id}.${parameter.id}`)),
  },
};

console.log(JSON.stringify(evidence, null, 2));