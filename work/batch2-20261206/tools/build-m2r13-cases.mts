// M2-R-13 evidence fixtures:
//   node work/batch2-20261206/tools/build-m2r13-cases.mts
//
// Generates the v4/v3/v1/v2 fixtures and the browser render inputs used by
// work/m2-r-07-09/tools/render.mjs. All paths are relative to this file's
// work/batch2-20261206 directory. The generator is deterministic: re-running it
// rewrites identical bytes, so the recorded SHA-256 values stay meaningful.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13");
const inputs = join(evidence, "inputs");

const SAMPLE_RATE = 48000;
const SAMPLE_SECONDS = 0.25;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Deterministic mono 16-bit PCM WAV used as the shared immutable material. */
function makeWav(seconds: number, frequency: number, amplitude: number): Uint8Array {
  const frames = Math.round(seconds * SAMPLE_RATE);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(frames * 2, 40);
  for (let index = 0; index < frames; index += 1) {
    const envelope = Math.min(1, index / 480, (frames - index) / 480);
    buffer.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * index / SAMPLE_RATE) * amplitude * envelope), 44 + index * 2);
  }
  return new Uint8Array(buffer);
}

const wavBytes = makeWav(SAMPLE_SECONDS, 220, 9000);
const assetId = sha256(wavBytes);
const wavBase64 = Buffer.from(wavBytes).toString("base64");
const embeddedAsset = { assetId, name: "m2r13-hit.wav", mimeType: "audio/wav", bytes: wavBase64 };

const layer = [{ id: "main", name: "Main", locked: false }];

function graph(graphId: string, nodes: unknown[], connections: unknown[], output: unknown) {
  return { schemaVersion: "0.2.0", graphId, revision: 0, seed: 42, layers: layer, nodes, connections, timeline: [], output };
}

function link(id: string, from: string, fromPort: string, to: string, toPort: string) {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

/** 0.3.0 definition: internal sample -> gain, one public level parameter. */
function impactDefinition() {
  return {
    schemaVersion: "0.3.0",
    id: "anae.subgraph.m2r13-impact",
    version: "0.3.0",
    description: "Internal sample player feeding a gain, with one public level parameter",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
    parameters: [{
      id: "level", description: "Output level", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: "gain", parameterId: "gain" }],
    }],
    nodes: [
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "local", parameters: {} },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    ],
    connections: [link("hit-gain", "hit", "audioOut", "gain", "audioIn")],
    samples: [{ localNodeId: "hit", assetId, name: "m2r13-hit.wav" }],
  };
}

/** 0.2.0 definition beside the 0.3.0 one: plain gain wrapper. */
function passthroughDefinition() {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.m2r13-passthrough",
    version: "0.1.0",
    description: "Plain gain wrapper",
    inputs: [{ id: "audioIn", kind: "audio", targets: [{ nodeId: "gain", portId: "audioIn" }] }],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
    parameters: [{
      id: "level", description: "Level", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: "gain", parameterId: "gain" }],
    }],
    nodes: [{ id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } }],
    connections: [],
  };
}

function callNode(id: string, definition: { id: string; version: string }, parameters: Record<string, number>) {
  return { id, moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters };
}

function mixer(inputs: number) {
  return { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs } };
}

function formalProject(graphValue: ReturnType<typeof graph>, definitions: unknown[], extraAssets: unknown[] = []) {
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graphValue,
    layout: {},
    nodeNames: {},
    sampleBindings: {},
    assets: extraAssets,
    subgraphDefinitions: definitions,
  };
}

// ---- wrapped (definition-based) v4 projects --------------------------------

function wrappedMixed(): Record<string, unknown> {
  const def = impactDefinition();
  return formalProject(graph("m2r13-wrapped-mixed", [
    callNode("a", def, { level: 0.25 }),
    callNode("b", def, { level: 1 }),
    mixer(2),
  ], [
    link("a-mix", "a", "audioOut", "mix", "in1"),
    link("b-mix", "b", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" }), [def], [embeddedAsset]);
}

function wrappedSingle(callId: string, level: number): Record<string, unknown> {
  const def = impactDefinition();
  return formalProject(graph(`m2r13-wrapped-${callId}`, [
    callNode(callId, def, { level }),
  ], [], { nodeId: callId, portId: "audioOut" }), [def], [embeddedAsset]);
}

// ---- flat reference: the same two sample players placed directly ----------

function flatMixed(): Record<string, unknown> {
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graph("m2r13-flat-mixed", [
      { id: "hit-a", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 1 } },
      { id: "gain-a", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.25 } },
      { id: "hit-b", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 1 } },
      { id: "gain-b", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 1 } },
      mixer(2),
    ], [
      link("a-gain", "hit-a", "audioOut", "gain-a", "audioIn"),
      link("a-mix", "gain-a", "audioOut", "mix", "in1"),
      link("b-gain", "hit-b", "audioOut", "gain-b", "audioIn"),
      link("b-mix", "gain-b", "audioOut", "mix", "in2"),
    ], { nodeId: "mix", portId: "audioOut" }),
    layout: {},
    nodeNames: {},
    // Both flat nodes resolve to the same content identity; the session handle
    // is injected by the open path exactly as for definition slots.
    sampleBindings: {
      "hit-a": { assetId, name: "m2r13-hit.wav", sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: 1 },
      "hit-b": { assetId, name: "m2r13-hit.wav", sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: 1 },
    },
    assets: [embeddedAsset],
    subgraphDefinitions: [],
  };
}

function flatSingle(callId: string, level: number): Record<string, unknown> {
  const project = flatMixed() as Record<string, unknown>;
  const result = JSON.parse(JSON.stringify(project)) as {
    graph: { graphId: string; nodes: Array<{ id: string }>; connections: Array<{ id: string; to: { nodeId: string } }>; output: unknown };
    sampleBindings: Record<string, unknown>;
  };
  result.graph.graphId = `m2r13-flat-${callId}`;
  result.graph.nodes = result.graph.nodes.filter(node => node.id === `hit-${callId}` || node.id === `gain-${callId}`);
  result.graph.connections = [];
  for (const key of Object.keys(result.sampleBindings)) delete result.sampleBindings[key];
  result.sampleBindings[`hit-${callId}`] = { assetId, name: "m2r13-hit.wav", sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: 1 };
  const gain = (result.graph.nodes.find(node => node.id === `gain-${callId}`) as unknown as { parameters: { gain: number } });
  gain.parameters.gain = level;
  result.graph.output = { nodeId: `gain-${callId}`, portId: "audioOut" };
  return result;
}

// ---- old v4 top-level sample project (legacy audio regression) -------------

function legacyV4(): Record<string, unknown> {
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graph("m2r13-legacy-v4-top-level", [
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 1 } },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
    ], [link("hit-gain", "hit", "audioOut", "gain", "audioIn")], { nodeId: "gain", portId: "audioOut" }),
    layout: { hit: { x: 80, y: 120 }, gain: { x: 320, y: 120 } },
    nodeNames: { hit: "Hit" },
    sampleBindings: {
      hit: { assetId, name: "m2r13-hit.wav", sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: 1 },
    },
    assets: [embeddedAsset],
    subgraphDefinitions: [],
  };
}

// ---- mixed 0.2.0 + 0.3.0 definitions ---------------------------------------

function mixedDefinitions(): Record<string, unknown> {
  const plain = passthroughDefinition();
  const sample = impactDefinition();
  return formalProject(graph("m2r13-mixed-definitions", [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
    callNode("plain", plain, { level: 0.6 }),
    callNode("sample-call", sample, { level: 0.5 }),
    mixer(2),
  ], [
    link("osc-plain", "osc", "audioOut", "plain", "audioIn"),
    link("plain-mix", "plain", "audioOut", "mix", "in1"),
    link("sample-mix", "sample-call", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" }), [plain, sample], [embeddedAsset]);
}

// ---- expected-rejection / diagnostic projects -----------------------------

function missingAssetProject(): Record<string, unknown> {
  const project = wrappedMixed() as Record<string, unknown>;
  project.assets = [];
  return project;
}

function badAssetIdProject(): Record<string, unknown> {
  const project = wrappedMixed() as { subgraphDefinitions: Array<{ samples: Array<{ assetId?: string }> }> };
  project.subgraphDefinitions[0]!.samples[0]!.assetId = "not-a-content-id";
  return project;
}

function legacyVersionSampleDefinitionProject(): Record<string, unknown> {
  const project = wrappedMixed() as { subgraphDefinitions: Array<Record<string, unknown>> };
  const definition = project.subgraphDefinitions[0]!;
  definition.schemaVersion = "0.2.0";
  delete definition.samples;
  return project;
}

// ---- write everything ------------------------------------------------------

function writeJson(relativePath: string, value: unknown): void {
  const path = join(evidence, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

mkdirSync(inputs, { recursive: true });
writeFileSync(join(inputs, "m2r13-hit.wav"), wavBytes);

const cases: Record<string, Record<string, unknown>> = {
  "wrapped-v4.json": wrappedMixed(),
  "wrapped-a-v4.json": wrappedSingle("a", 0.25),
  "wrapped-b-v4.json": wrappedSingle("b", 1),
  "flat-v4.json": flatMixed(),
  "flat-a-v4.json": flatSingle("a", 0.25),
  "flat-b-v4.json": flatSingle("b", 1),
  "legacy-top-level-v4.json": legacyV4(),
  "mixed-definitions-v4.json": mixedDefinitions(),
  "expected-missing-asset-v4.json": missingAssetProject(),
  "expected-bad-asset-id-v4.json": badAssetIdProject(),
  "expected-legacy-version-sample-v4.json": legacyVersionSampleDefinitionProject(),
};
for (const [name, value] of Object.entries(cases)) writeJson(join("inputs", name), value);

// Migration fixtures: reuse the first-batch legacy v1/v2 and v3 trial files.
const firstBatch = join(here, "..", "..", "..", "work", "m2-r-05-subgraph", "fixtures");
writeJson("inputs/legacy-v1.json", JSON.parse(readFileSync(join(firstBatch, "legacy-v1.soundgraph"), "utf8")));
writeJson("inputs/legacy-v2.json", JSON.parse(readFileSync(join(firstBatch, "legacy-v2.soundgraph"), "utf8")));
const testsFixtures = join(here, "..", "..", "..", "tests", "fixtures", "plan-render");
writeJson("inputs/legacy-v3-trial.json", JSON.parse(readFileSync(join(testsFixtures, "subgraph-v3-trial.soundgraph.json"), "utf8")));
writeJson("inputs/legacy-v3-lossy.json", JSON.parse(readFileSync(join(testsFixtures, "subgraph-v3-lossy.soundgraph.json"), "utf8")));

const renderEntries = [
  { name: "wrapped-mixed", mode: "formal", projectFile: "inputs/wrapped-v4.json" },
  { name: "flat-mixed", mode: "formal", projectFile: "inputs/flat-v4.json" },
  { name: "wrapped-saved", mode: "formal", projectFile: "inputs/wrapped-v4-saved.json" },
  { name: "wrapped-a", mode: "formal", projectFile: "inputs/wrapped-a-v4.json" },
  { name: "wrapped-b", mode: "formal", projectFile: "inputs/wrapped-b-v4.json" },
  { name: "wrapped-mixed-repeat", mode: "formal", projectFile: "inputs/wrapped-v4.json" },
  { name: "legacy-top-level", mode: "formal", projectFile: "inputs/legacy-top-level-v4.json" },
  { name: "mixed-definitions", mode: "formal", projectFile: "inputs/mixed-definitions-v4.json" },
];

function renderInput(outputDir: string): Record<string, unknown> {
  return {
    durationSeconds: 0.25,
    sampleRateHz: 48000,
    channels: 1,
    outputDir,
    isolate: true,
    renders: renderEntries,
  };
}

writeJson("render-input.json", renderInput("work/batch2-20261206/evidence/m2r13/render/run1"));
writeJson("render-input-run2.json", renderInput("work/batch2-20261206/evidence/m2r13/render/run2"));

const manifest = {
  generatedBy: "work/batch2-20261206/tools/build-m2r13-cases.mts",
  sample: {
    file: "inputs/m2r13-hit.wav",
    assetId,
    bytes: wavBytes.byteLength,
    sampleRateHz: SAMPLE_RATE,
    durationSeconds: SAMPLE_SECONDS,
  },
  cases: Object.fromEntries(Object.entries(cases).map(([name, value]) => [name, sha256(JSON.stringify(value))])),
  renderInputs: {
    "render-input.json": sha256(readFileSync(join(evidence, "render-input.json"), "utf8")),
    "render-input-run2.json": sha256(readFileSync(join(evidence, "render-input-run2.json"), "utf8")),
  },
};
writeJson("inputs/manifest.json", manifest);
console.log(JSON.stringify(manifest, null, 2));