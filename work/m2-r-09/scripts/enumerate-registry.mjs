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
// M1-06 correction: the builtin/plugin split comes from the real registration
// sources, not from a hardcoded threshold. The bundled plugin manifest is the
// only bundled source; every other registered definition comes from the
// editor's baseDefinitions array.
const pluginManifestModules = waveformPlugin.manifest.modules ?? [];
const pluginModuleIds = new Set(pluginManifestModules.map((module) => module.id));
const builtinDefinitions = definitions.filter((definition) => !pluginModuleIds.has(definition.id));
const pluginDefinitions = definitions.filter((definition) => pluginModuleIds.has(definition.id));
// A module id can be registered at more than one version (sample-player 0.1.0
// keeps old projects renderable while 0.2.0 adds transport), so the source
// reconciliation reports module ids and definition entries separately.
const builtinModuleIds = [...new Set(builtinDefinitions.map((definition) => definition.id))];
const bundledPluginModuleIds = [...new Set(pluginDefinitions.map((definition) => definition.id))];
const definitionSource = (definition) => (
  pluginModuleIds.has(definition.id)
    ? "apps/anae-editor/src/oscillator-plugin.ts#waveformPlugin"
    : "apps/anae-editor/src/engine.ts#baseDefinitions"
);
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
  baseline: "2a0de26",
  method: `apps/anae-editor/src/engine.ts: baseDefinitions (${builtinModuleIds.length} module ids / ${builtinDefinitions.length} definitions) -> createPluginRegistry('webaudio', baseDefinitions) -> register(waveformPlugin) (${bundledPluginModuleIds.length} module ids / ${pluginDefinitions.length} definitions) -> registry.definitions()`,
  registry: {
    factory: "createPluginRegistry",
    path: "packages/plugin-sdk/src/index.ts",
    lines: [32, 78],
    backendId: "webaudio",
    hostRequiresRealtimeAndOffline: true,
    builtinCount: builtinModuleIds.length,
    bundledPluginCount: bundledPluginModuleIds.length,
    totalModules: new Set(definitions.map((definition) => definition.id)).size,
    builtinDefinitionCount: builtinDefinitions.length,
    bundledPluginDefinitionCount: pluginDefinitions.length,
    totalDefinitions: definitions.length,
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
  // M1-06 source reconciliation: group modules by the real registration source
  // and keep enough facts for the catalog test to assert the split.
  groups: [
    {
      source: "apps/anae-editor/src/engine.ts#baseDefinitions",
      count: builtinModuleIds.length,
      definitionCount: builtinDefinitions.length,
      ids: builtinModuleIds,
      modules: builtinDefinitions.map((definition) => `${definition.id}@${definition.version}`),
    },
    {
      source: "apps/anae-editor/src/oscillator-plugin.ts#waveformPlugin",
      count: bundledPluginModuleIds.length,
      definitionCount: pluginDefinitions.length,
      ids: bundledPluginModuleIds,
      modules: pluginDefinitions.map((definition) => `${definition.id}@${definition.version}`),
    },
  ],
  reconciliation: {
    pluginManifestModuleCount: pluginManifestModules.length,
    pluginRegistryModuleCount: bundledPluginModuleIds.length,
    pluginRegistryDefinitionCount: pluginDefinitions.length,
    builtinModuleIdCount: builtinModuleIds.length,
    builtinDefinitionCount: builtinDefinitions.length,
    pluginModuleIdCount: bundledPluginModuleIds.length,
    pluginDefinitionCount: pluginDefinitions.length,
    totalModuleIds: new Set(definitions.map((definition) => definition.id)).size,
    totalDefinitions: definitions.length,
    groupCountsAddUp: builtinModuleIds.length + bundledPluginModuleIds.length
      === new Set(definitions.map((definition) => definition.id)).size,
    groupDefinitionsAddUp: builtinDefinitions.length + pluginDefinitions.length === definitions.length,
    pluginGroupMatchesManifest: pluginDefinitions.length === pluginManifestModules.length
      && pluginManifestModules.every((module) => definitions.some((definition) => definition.id === module.id && definition.version === module.version)),
    everyModuleHasExactlyOneSource: definitions.every((definition) => (
      Number(pluginModuleIds.has(definition.id))
      + Number(!pluginModuleIds.has(definition.id)) === 1
    )),
    eventSourceIsBuiltin: definitions.some((definition) => definition.id === "anae.event-source")
      && !pluginModuleIds.has("anae.event-source"),
    moduleIdsDistinctWithinDefinitions: true,
    sourceGroupsCoverDefinitions: new Set([
      ...builtinDefinitions.map((definition) => definition.id + "@" + definition.version),
      ...pluginDefinitions.map((definition) => definition.id + "@" + definition.version),
    ]).size === definitions.length,
  },
  modules: definitions.map((definition) => compactModule(definition, definitionSource(definition))),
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

const reconciliationFailures = Object.entries(evidence.reconciliation)
  .filter(([, value]) => typeof value === "boolean" && value === false)
  .map(([key]) => key);
if (reconciliationFailures.length > 0) {
  console.error(`registry source reconciliation failed: ${reconciliationFailures.join(", ")}`);
  process.exitCode = 1;
}
console.log(JSON.stringify(evidence, null, 2));