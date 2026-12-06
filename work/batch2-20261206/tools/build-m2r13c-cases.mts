// Build M2-R-13c fixtures: nested definitions with internal samples, a flat
// reference, stereo + multi-asset projects, and the formal render inputs.
//
//   node work/batch2-20261206/tools/build-m2r13c-cases.mts
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input.json
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input-stereo.json
//   node work/batch2-20261206/tools/analyze-m2r13c.mts

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r13c");
const inputs = join(evidence, "inputs");
mkdirSync(inputs, { recursive: true });

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function readWavMeta(bytes: Uint8Array) {
  if (bytes.length < 44 || String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF") throw new Error("not a WAV");
  let offset = 12;
  let sampleRate = 48000;
  let channels = 1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.slice(offset, offset + 4));
    const size = new DataView(bytes.buffer, bytes.byteOffset + offset + 4, 4).getUint32(0, true);
    if (id === "fmt ") {
      channels = new DataView(bytes.buffer, bytes.byteOffset + offset + 10, 2).getUint16(0, true);
      sampleRate = new DataView(bytes.buffer, bytes.byteOffset + offset + 12, 4).getUint32(0, true);
    } else if (id === "data") {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const frames = dataSize / (channels * 2);
  return { sampleRate, channels, frames, durationSeconds: frames / sampleRate };
}

function pcm16Wav(channelData: Float32Array[], sampleRate = 48000) {
  const channels = channelData.length;
  const frames = channelData[0]!.length;
  const dataSize = frames * channels * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const value = Math.max(-1, Math.min(1, channelData[channel]![frame]!));
      buffer.writeInt16LE(Math.round(value * 32767), 44 + (frame * channels + channel) * 2);
    }
  }
  return buffer;
}

const hitBytes = readFileSync(join(here, "../evidence/m2r13/inputs/m2r13-hit.wav"));
const hitMeta = readWavMeta(hitBytes);
const hitId = sha256(hitBytes);
const hitAsset = { assetId: hitId, name: "m2r13-hit.wav", mimeType: "audio/wav", bytes: hitBytes.toString("base64") };

// A genuinely stereo asset: left 220 Hz, right 330 Hz.
const sampleRate = 48000;
const frames = Math.round(sampleRate * 0.25);
const left = new Float32Array(frames);
const right = new Float32Array(frames);
for (let frame = 0; frame < frames; frame += 1) {
  left[frame] = 0.4 * Math.sin((2 * Math.PI * 220 * frame) / sampleRate);
  right[frame] = 0.4 * Math.sin((2 * Math.PI * 330 * frame) / sampleRate);
}
const stereoBytes = pcm16Wav([left, right], sampleRate);
const stereoMeta = readWavMeta(stereoBytes);
const stereoId = sha256(stereoBytes);
const stereoAsset = { assetId: stereoId, name: "m2r13c-stereo.wav", mimeType: "audio/wav", bytes: stereoBytes.toString("base64") };

const binding = (assetId: string, name: string, meta: { sampleRate: number; durationSeconds: number; channels: number }) => ({
  assetId, name, sampleRate: meta.sampleRate, durationSeconds: meta.durationSeconds, channels: meta.channels,
});

const innerDefinition = {
  schemaVersion: "0.3.0", id: "anae.subgraph.m2r13c-inner", version: "0.1.0",
  description: "Inner definition with one internal sample slot",
  inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "hit", portId: "audioOut" } }],
  parameters: [], samples: [{ localNodeId: "hit", assetId: hitId }],
  nodes: [{ id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "local", parameters: { sampleId: 1 } }],
  connections: [],
};
const outerDefinition = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r13c-outer", version: "0.1.0",
  description: "Outer definition wrapping the inner sample definition",
  inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
  parameters: [], nodes: [{ id: "inner", moduleId: innerDefinition.id, moduleVersion: innerDefinition.version, layerId: "local", parameters: {} }],
  connections: [],
};
const baseProject = (graph, assets, definitions, sampleBindings) => ({
  format: "anae-project", fileVersion: 4, graph, layout: {}, nodeNames: {},
  sampleBindings, assets, subgraphDefinitions: definitions,
});
const soundGraph = (graphId, nodes, output) => ({
  schemaVersion: "0.2.0", graphId, revision: 0, seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes, connections: [], timeline: [], output,
});

const nestedProject = baseProject(
  soundGraph("m2r13c-nested", [
    { id: "call", moduleId: outerDefinition.id, moduleVersion: outerDefinition.version, layerId: "main", parameters: {} },
  ], { nodeId: "call", portId: "audioOut" }),
  [hitAsset], [innerDefinition, outerDefinition], {},
);
const nestedText = `${JSON.stringify(nestedProject, null, 2)}\n`;
const nestedSavedText = nestedText; // serialize(parse(text)) preserves the wrapper
const flatProject = baseProject(
  soundGraph("m2r13c-flat", [
    { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 1 } },
  ], { nodeId: "hit", portId: "audioOut" }),
  [hitAsset], [], { hit: binding(hitId, hitAsset.name, hitMeta) },
);
const stereoProject = baseProject(
  soundGraph("m2r13c-stereo-multi", [
    { id: "stereoHit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 1 } },
    { id: "monoHit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 2 } },
    { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
  ], { nodeId: "mix", portId: "audioOut" }),
  [stereoAsset, hitAsset], [], {
    stereoHit: binding(stereoId, stereoAsset.name, stereoMeta),
    monoHit: binding(hitId, hitAsset.name, hitMeta),
  },
);
stereoProject.graph.connections = [
  { id: "stereo-mix", from: { nodeId: "stereoHit", portId: "audioOut" }, to: { nodeId: "mix", portId: "in1" } },
  { id: "mono-mix", from: { nodeId: "monoHit", portId: "audioOut" }, to: { nodeId: "mix", portId: "in2" } },
];
const stereoText = `${JSON.stringify(stereoProject, null, 2)}\n`;

const writeJson = (name, value) => writeFileSync(join(inputs, name), `${JSON.stringify(value, null, 2)}\n`, "utf8");
writeFileSync(join(inputs, "nested-multilayer-v4.json"), nestedText, "utf8");
writeFileSync(join(inputs, "nested-multilayer-v4-saved.json"), nestedSavedText, "utf8");
writeFileSync(join(inputs, "nested-multilayer-v4-transferred.json"), nestedText, "utf8");
writeFileSync(join(inputs, "flat-multilayer-v4.json"), `${JSON.stringify(flatProject, null, 2)}\n`, "utf8");
writeFileSync(join(inputs, "stereo-multi-v4.json"), stereoText, "utf8");
writeFileSync(join(inputs, "stereo-multi-v4-saved.json"), stereoText, "utf8");

const monoRenders = [
  { name: "nested-multilayer", mode: "formal", projectFile: "inputs/nested-multilayer-v4.json" },
  { name: "flat-nested", mode: "formal", projectFile: "inputs/flat-multilayer-v4.json" },
  { name: "nested-reopened", mode: "formal", projectFile: "inputs/nested-multilayer-v4-saved.json" },
  { name: "nested-transferred", mode: "formal", projectFile: "inputs/nested-multilayer-v4-transferred.json" },
];
const stereoRenders = [
  { name: "stereo-multi", mode: "formal", projectFile: "inputs/stereo-multi-v4.json" },
  { name: "stereo-multi-reopened", mode: "formal", projectFile: "inputs/stereo-multi-v4-saved.json" },
];
writeFileSync(join(evidence, "render-input.json"), `${JSON.stringify({
  durationSeconds: 0.25, sampleRateHz: 48000, channels: 1,
  outputDir: "work/batch2-20261206/evidence/m2r13c/render/mono", isolate: true, renders: monoRenders,
}, null, 2)}\n`, "utf8");
writeFileSync(join(evidence, "render-input-stereo.json"), `${JSON.stringify({
  durationSeconds: 0.25, sampleRateHz: 48000, channels: 2,
  outputDir: "work/batch2-20261206/evidence/m2r13c/render/stereo", isolate: true, renders: stereoRenders,
}, null, 2)}\n`, "utf8");

const manifest = {
  generatedAt: new Date().toISOString(),
  assets: {
    hit: { assetId: hitId, bytes: hitBytes.length, ...hitMeta },
    stereo: { assetId: stereoId, bytes: stereoBytes.length, ...stereoMeta },
  },
  projects: {
    "nested-multilayer-v4.json": sha256(Buffer.from(nestedText, "utf8")),
    "flat-multilayer-v4.json": sha256(Buffer.from(JSON.stringify(flatProject, null, 2) + "\n", "utf8")),
    "stereo-multi-v4.json": sha256(Buffer.from(stereoText, "utf8")),
  },
  expected: {
    nestedAssets: 1,
    stereoAssets: 2,
    nestedDefinitions: 2,
    flatBindings: 1,
    stereoBindings: 2,
  },
};
writeJson("manifest.json", manifest);
console.log(JSON.stringify(manifest, null, 2));