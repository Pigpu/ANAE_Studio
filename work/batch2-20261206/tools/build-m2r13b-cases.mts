// M2-R-13b evidence fixtures:
//   node work/batch2-20261206/tools/build-m2r13b-cases.mts
//
// Generates the deterministic material, v4 projects and browser render inputs
// used by work/m2-r-07-09/tools/render.mjs for the sample-player@0.2.0
// start/stop/loop/replay evidence. Re-running rewrites identical bytes, so the
// SHA-256 values recorded in inputs/manifest.json stay meaningful.
//
// Cases (all 48 kHz, render window 0.5 s unless noted):
//   flat-independent     two 0.2.0 instances of one asset; A loops then stops,
//                        B keeps looping to the window end (one stops, one goes on)
//   flat-independent-a   A alone (for the window-wise PCM comparison)
//   flat-independent-b   B alone
//   flat-loop            one looped instance, stop after four 0.1 s repeats
//   flat-replay          start/stop then a second start: two identical bursts
//   wrapped-independent  the same two instances expanded from a 0.3.0
//                        definition whose start/stop/loop are public inputs;
//                        must render byte-identically to flat-independent
//   autoplay-020         a 0.2.0 instance with no start event source; must render
//                        byte-identically to the untouched 0.1.0 legacy project
//   legacy-010           the 13a old v4 top-level sample project (hash compare)
//   same-instant         timeline start + connection stop at 0.2 s -> silence
//   stereo-loop          flat-loop rendered to two output channels

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13b");
const inputs = join(evidence, "inputs");
const m2r13Inputs = join(here, "..", "evidence", "m2r13", "inputs");

const SAMPLE_RATE = 48000;
const SAMPLE_SECONDS = 0.1;
const RENDER_SECONDS = 0.5;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Deterministic mono 16-bit PCM WAV; short fades keep loop seams clickless. */
function makeWav(seconds: number, frequency: number, amplitude: number, fadeFrames: number): Uint8Array {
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
    const envelope = Math.min(1, index / fadeFrames, (frames - index) / fadeFrames);
    buffer.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * index / SAMPLE_RATE) * amplitude * envelope), 44 + index * 2);
  }
  return new Uint8Array(buffer);
}

const wavBytes = makeWav(SAMPLE_SECONDS, 300, 9000, 240);
const assetId = sha256(wavBytes);
const wavBase64 = Buffer.from(wavBytes).toString("base64");
const embeddedAsset = { assetId, name: "m2r13b-hit.wav", mimeType: "audio/wav", bytes: wavBase64 };

// The 13a material is reused unchanged for the 0.1.0 compatibility hash compare.
const legacyWavBytes = readFileSync(join(m2r13Inputs, "m2r13-hit.wav"));
const legacyAssetId = sha256(legacyWavBytes);
const legacyAsset = {
  assetId: legacyAssetId, name: "m2r13-hit.wav", mimeType: "audio/wav",
  bytes: legacyWavBytes.toString("base64"),
};

const layer = [{ id: "main", name: "Main", locked: false }];

function graph(graphId: string, nodes: unknown[], connections: unknown[], output: unknown, timeline: unknown[] = []) {
  return { schemaVersion: "0.2.0", graphId, revision: 0, seed: 42, layers: layer, nodes, connections, timeline, output };
}

function link(id: string, from: string, fromPort: string, to: string, toPort: string) {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

function eventSource(id: string, atSeconds: number, extra: Record<string, number> = {}) {
  return {
    id, moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main",
    parameters: { atSeconds, ...extra },
  };
}

function samplePlayer(id: string, version: "0.1.0" | "0.2.0", loop: number | undefined, sampleId = 1) {
  const parameters: Record<string, number> = { sampleId };
  if (version === "0.2.0" && loop !== undefined) parameters.loop = loop;
  return { id, moduleId: "anae.sample-player", moduleVersion: version, layerId: "main", parameters };
}

function gain(id: string, value: number) {
  return { id, moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: value } };
}

function mixer(inputsCount: number) {
  return { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: inputsCount } };
}

function binding() {
  return { assetId, name: "m2r13b-hit.wav", sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: 1 };
}

function formalProject(
  graphValue: ReturnType<typeof graph>, assets: unknown[], definitions: unknown[] = [],
  sampleBindings: Record<string, unknown> = {},
) {
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: graphValue,
    layout: {},
    nodeNames: {},
    sampleBindings,
    assets,
    subgraphDefinitions: definitions,
  };
}

// ---- ordinary (flat) projects with two 0.2.0 instances ----------------------

function flatIndependent(): Record<string, unknown> {
  return formalProject(graph("m2r13b-flat-independent", [
    eventSource("a-start", 0.02),
    eventSource("a-stop", 0.22),
    eventSource("b-start", 0.02),
    samplePlayer("hit-a", "0.2.0", 1),
    gain("gain-a", 0.25),
    samplePlayer("hit-b", "0.2.0", 1),
    gain("gain-b", 1),
    mixer(2),
  ], [
    link("a-start-link", "a-start", "eventOut", "hit-a", "start"),
    link("a-stop-link", "a-stop", "eventOut", "hit-a", "stop"),
    link("b-start-link", "b-start", "eventOut", "hit-b", "start"),
    link("a-gain", "hit-a", "audioOut", "gain-a", "audioIn"),
    link("b-gain", "hit-b", "audioOut", "gain-b", "audioIn"),
    link("a-mix", "gain-a", "audioOut", "mix", "in1"),
    link("b-mix", "gain-b", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" }), [embeddedAsset], [], {
    "hit-a": binding(),
    "hit-b": binding(),
  });
}

function flatIndependentSingle(callId: "a" | "b"): Record<string, unknown> {
  const project = flatIndependent() as {
    graph: { graphId: string; nodes: Array<{ id: string }>; connections: unknown[]; output: unknown };
    sampleBindings: Record<string, unknown>;
  };
  const clone = JSON.parse(JSON.stringify(project)) as typeof project;
  const keep = new Set([`hit-${callId}`, `gain-${callId}`, `${callId}-start`, ...(callId === "a" ? ["a-stop"] : [])]);
  clone.graph.graphId = `m2r13b-flat-independent-${callId}`;
  clone.graph.nodes = clone.graph.nodes.filter(node => keep.has(node.id));
  for (const key of Object.keys(clone.sampleBindings)) delete clone.sampleBindings[key];
  clone.sampleBindings[`hit-${callId}`] = binding();
  clone.graph.connections = [
    link(`${callId}-start-link`, `${callId}-start`, "eventOut", `hit-${callId}`, "start"),
    ...(callId === "a" ? [link("a-stop-link", "a-stop", "eventOut", "hit-a", "stop")] : []),
    link(`${callId}-gain`, `hit-${callId}`, "audioOut", `gain-${callId}`, "audioIn"),
  ];
  clone.graph.output = { nodeId: `gain-${callId}`, portId: "audioOut" };
  return clone as unknown as Record<string, unknown>;
}

function flatLoop(): Record<string, unknown> {
  return formalProject(graph("m2r13b-flat-loop", [
    eventSource("loop-start", 0.05),
    eventSource("loop-stop", 0.45),
    samplePlayer("hit", "0.2.0", 1),
  ], [
    link("loop-start-link", "loop-start", "eventOut", "hit", "start"),
    link("loop-stop-link", "loop-stop", "eventOut", "hit", "stop"),
  ], { nodeId: "hit", portId: "audioOut" }), [embeddedAsset], [], { hit: binding() });
}

function flatReplay(): Record<string, unknown> {
  return formalProject(graph("m2r13b-flat-replay", [
    // Two start events at 0.05 s and 0.35 s, one stop at 0.15 s: the second
    // burst is a replay after a stop, so both bursts must be identical PCM.
    eventSource("start-source", 0.05, { intervalSeconds: 0.3, count: 2 }),
    eventSource("stop-source", 0.15),
    samplePlayer("hit", "0.2.0", 0),
  ], [
    link("start-link", "start-source", "eventOut", "hit", "start"),
    link("stop-link", "stop-source", "eventOut", "hit", "stop"),
  ], { nodeId: "hit", portId: "audioOut" }), [embeddedAsset], [], { hit: binding() });
}

function sameInstantProject(): Record<string, unknown> {
  return formalProject(graph("m2r13b-same-instant", [
    eventSource("stop-source", 0.2),
    samplePlayer("hit", "0.2.0", 0),
  ], [
    link("stop-link", "stop-source", "eventOut", "hit", "stop"),
  ], { nodeId: "hit", portId: "audioOut" }, [
    { id: "timeline-start", type: "trigger", timeSeconds: 0.2, target: { nodeId: "hit", portId: "start" } },
  ]), [embeddedAsset], [], { hit: binding() });
}

// ---- 0.1.0 compatibility: an unconnected 0.2.0 instance ---------------------

function autoplay020(): Record<string, unknown> {
  return formalProject(graph("m2r13b-autoplay-020", [
    samplePlayer("hit", "0.2.0", 0),
    gain("gain", 0.5),
  ], [
    link("hit-gain", "hit", "audioOut", "gain", "audioIn"),
  ], { nodeId: "gain", portId: "audioOut" }), [legacyAsset], [], {
    hit: {
      assetId: legacyAssetId, name: "m2r13-hit.wav", sampleRate: SAMPLE_RATE,
      durationSeconds: 0.25, channels: 1,
    },
  });
}

// ---- 0.3.0 definition with an internal 0.2.0 transport ---------------------

const transportDefinitionId = "anae.subgraph.m2r13b-transport";

function transportDefinition(): Record<string, unknown> {
  return {
    schemaVersion: "0.3.0",
    id: transportDefinitionId,
    version: "0.1.0",
    description: "Internal sample player with public start/stop event inputs and loop/level parameters",
    inputs: [
      { id: "start", kind: "event", targets: [{ nodeId: "hit", portId: "start" }] },
      { id: "stop", kind: "event", targets: [{ nodeId: "hit", portId: "stop" }] },
    ],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
    parameters: [
      {
        id: "loop", description: "Loop until stop", unit: "unitless", minimum: 0, maximum: 1, default: 0,
        automatable: false, targets: [{ nodeId: "hit", parameterId: "loop" }],
      },
      {
        id: "level", description: "Output level", unit: "linear", minimum: 0, maximum: 1, default: 0.5,
        automatable: true, targets: [{ nodeId: "gain", parameterId: "gain" }],
      },
    ],
    nodes: [
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.2.0", layerId: "local", parameters: { loop: 0 } },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
    ],
    connections: [{ id: "hit-gain", from: { nodeId: "hit", portId: "audioOut" }, to: { nodeId: "gain", portId: "audioIn" } }],
    samples: [{ localNodeId: "hit", assetId, name: "m2r13b-hit.wav" }],
  };
}

function callNode(id: string, parameters: Record<string, number>) {
  return { id, moduleId: transportDefinitionId, moduleVersion: "0.1.0", layerId: "main", parameters };
}

function wrappedIndependent(): Record<string, unknown> {
  const definition = transportDefinition();
  return formalProject(graph("m2r13b-wrapped-independent", [
    eventSource("a-start", 0.02),
    eventSource("a-stop", 0.22),
    eventSource("b-start", 0.02),
    callNode("a", { loop: 1, level: 0.25 }),
    callNode("b", { loop: 1, level: 1 }),
    mixer(2),
  ], [
    link("a-start-link", "a-start", "eventOut", "a", "start"),
    link("a-stop-link", "a-stop", "eventOut", "a", "stop"),
    link("b-start-link", "b-start", "eventOut", "b", "start"),
    link("a-mix", "a", "audioOut", "mix", "in1"),
    link("b-mix", "b", "audioOut", "mix", "in2"),
  ], { nodeId: "mix", portId: "audioOut" }), [embeddedAsset], [definition], {});
}

// ---- write everything ------------------------------------------------------

function writeJson(relativePath: string, value: unknown): void {
  const path = join(evidence, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

mkdirSync(inputs, { recursive: true });
writeFileSync(join(inputs, "m2r13b-hit.wav"), wavBytes);
writeFileSync(join(inputs, "m2r13-hit-13a.wav"), legacyWavBytes);

const cases: Record<string, Record<string, unknown>> = {
  "flat-independent-v4.json": flatIndependent(),
  "flat-independent-a-v4.json": flatIndependentSingle("a"),
  "flat-independent-b-v4.json": flatIndependentSingle("b"),
  "flat-loop-v4.json": flatLoop(),
  "flat-replay-v4.json": flatReplay(),
  "wrapped-independent-v4.json": wrappedIndependent(),
  "autoplay-020-v4.json": autoplay020(),
  "same-instant-v4.json": sameInstantProject(),
};
for (const [name, value] of Object.entries(cases)) writeJson(join("inputs", name), value);

const renderEntries = [
  { name: "flat-independent", mode: "formal", projectFile: "inputs/flat-independent-v4.json", durationSeconds: RENDER_SECONDS },
  { name: "flat-independent-a", mode: "formal", projectFile: "inputs/flat-independent-a-v4.json", durationSeconds: RENDER_SECONDS },
  { name: "flat-independent-b", mode: "formal", projectFile: "inputs/flat-independent-b-v4.json", durationSeconds: RENDER_SECONDS },
  { name: "flat-loop", mode: "formal", projectFile: "inputs/flat-loop-v4.json", durationSeconds: RENDER_SECONDS },
  { name: "flat-replay", mode: "formal", projectFile: "inputs/flat-replay-v4.json", durationSeconds: RENDER_SECONDS },
  { name: "wrapped-independent", mode: "formal", projectFile: "inputs/wrapped-independent-v4.json", durationSeconds: RENDER_SECONDS },
  {
    name: "same-instant", mode: "formal", projectFile: "inputs/same-instant-v4.json",
    durationSeconds: RENDER_SECONDS,
  },
  {
    name: "autoplay-020", mode: "formal", projectFile: "inputs/autoplay-020-v4.json",
    durationSeconds: 0.25,
  },
  {
    // 13a's old v4 top-level 0.1.0 project: the render must keep its recorded hash.
    name: "legacy-010", mode: "formal",
    projectFile: "../m2r13/inputs/legacy-top-level-v4.json", durationSeconds: 0.25,
  },
  {
    name: "stereo-loop", mode: "formal", projectFile: "inputs/flat-loop-v4.json",
    durationSeconds: RENDER_SECONDS, channels: 2,
  },
];

function renderInput(outputDir: string): Record<string, unknown> {
  return {
    durationSeconds: RENDER_SECONDS,
    sampleRateHz: SAMPLE_RATE,
    channels: 1,
    outputDir,
    isolate: true,
    renders: renderEntries,
  };
}

writeJson("render-input.json", renderInput("work/batch2-20261206/evidence/m2r13b/render/run1"));
writeJson("render-input-run2.json", renderInput("work/batch2-20261206/evidence/m2r13b/render/run2"));

const manifest = {
  generatedBy: "work/batch2-20261206/tools/build-m2r13b-cases.mts",
  sample: {
    file: "inputs/m2r13b-hit.wav",
    assetId,
    bytes: wavBytes.byteLength,
    sampleRateHz: SAMPLE_RATE,
    durationSeconds: SAMPLE_SECONDS,
  },
  legacySample: {
    file: "inputs/m2r13-hit-13a.wav",
    assetId: legacyAssetId,
    bytes: legacyWavBytes.byteLength,
    source: "work/batch2-20261206/evidence/m2r13/inputs/m2r13-hit.wav",
  },
  cases: Object.fromEntries(Object.entries(cases).map(([name, value]) => [name, sha256(JSON.stringify(value))])),
  inputs: Object.fromEntries([
    "m2r13b-hit.wav", "m2r13-hit-13a.wav", ...Object.keys(cases),
  ].map(name => [name, sha256(readFileSync(join(inputs, name)))])),
  renderInputs: {
    "render-input.json": sha256(readFileSync(join(evidence, "render-input.json"), "utf8")),
    "render-input-run2.json": sha256(readFileSync(join(evidence, "render-input-run2.json"), "utf8")),
  },
};
writeJson("inputs/manifest.json", manifest);
console.log(JSON.stringify(manifest, null, 2));