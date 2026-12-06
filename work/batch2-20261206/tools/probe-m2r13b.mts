// M2-R-13b Node probe: sample-player@0.2.0 start/stop/loop/replay event traces.
//
//   node work/batch2-20261206/tools/probe-m2r13b.mts
//
// The probe opens the same v4 project fixtures the Chrome render uses through
// the same editor engine entry (`openTrialEngine` -> plan path -> renderer), while
// `OfflineAudioContext` is replaced by a recording fake. It writes the concrete
// schedule every instance received (one AudioBufferSourceNode per voice, its
// start/stop times and loop flag) and asserts the transport rules from the
// proposal. Output: work/batch2-20261206/evidence/m2r13b/event-traces.json.
//
// The fake context does not produce audio; WAV evidence lives in render/run1
// and render/run2 and is checked by analyze-m2r13b.mts.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { NodeDefinition, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import {
  expandSubgraphsWithSources, subgraphSampleHandleKey, validateSubgraphDefinition,
  type SubgraphDefinition,
} from "../../../packages/soundgraph/src/index.ts";
import {
  analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer,
  type DecodedSample,
} from "../../../packages/renderer-webaudio/src/index.ts";
import {
  analyzeDuration, baseNodeDefinitions, currentEditorRenderPath, openTrialEngine,
} from "../../../apps/anae-editor/src/engine.ts";
import type { SampleAsset } from "../../../apps/anae-editor/src/samples.ts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13b");
const inputs = join(evidence, "inputs");
const outputFile = join(evidence, "event-traces.json");

const SAMPLE_RATE = 48000;

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

// ---------------------------------------------------------------------------
// Deterministic asset loading (the same PCM bytes the Chrome render embeds).
// ---------------------------------------------------------------------------

interface WavPcm { sampleRate: number; channels: Float32Array[]; durationSeconds: number; bytes: ArrayBuffer }

function decodeWav(path: string): WavPcm {
  const bytes = readFileSync(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channelCount = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const dataBytes = view.getUint32(40, true);
  const frames = dataBytes / 2 / channelCount;
  const channels = Array.from({ length: channelCount }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const offset = 44 + (frame * channelCount + channel) * 2;
      channels[channel]![frame] = view.getInt16(offset, true) / 32768;
    }
  }
  return {
    sampleRate,
    channels,
    durationSeconds: frames / sampleRate,
    bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

let nextHandle = 1;
function assetFromWav(path: string, name: string): SampleAsset {
  const pcm = decodeWav(path);
  return {
    handle: nextHandle++,
    assetId: sha256(new Uint8Array(pcm.bytes)),
    name,
    mimeType: "audio/wav",
    bytes: pcm.bytes,
    sampleRate: pcm.sampleRate,
    durationSeconds: pcm.durationSeconds,
    channels: pcm.channels,
  };
}

const primaryAsset = assetFromWav(join(inputs, "m2r13b-hit.wav"), "m2r13b-hit.wav");
const legacyAsset = assetFromWav(join(inputs, "m2r13-hit-13a.wav"), "m2r13-hit.wav");
const assetsById = new Map([[primaryAsset.assetId, primaryAsset], [legacyAsset.assetId, legacyAsset]]);

function resolveSample(handle: number): DecodedSample | undefined {
  for (const asset of [primaryAsset, legacyAsset]) {
    if (asset.handle === handle) {
      return { sampleRate: asset.sampleRate, channels: asset.channels, durationSeconds: asset.durationSeconds };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Recording fake OfflineAudioContext.
// ---------------------------------------------------------------------------

class FakeParam {
  readonly events: Array<{ kind: "set" | "ramp"; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: "set", value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: "ramp", value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() { this.connections.length = 0; }
}
class FakeGain extends FakeNode { readonly gain = new FakeParam(); }
class FakeBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly channels: Float32Array[];
  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  copyToChannel(data: Float32Array, index: number) { this.channels[index]!.set(data.subarray(0, this.length)); }
  getChannelData(index: number) { return this.channels[index]!; }
}
class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  readonly startedAt: number[] = [];
  readonly stoppedAt: number[] = [];
  start(time = 0) { this.startedAt.push(time); }
  stop(time = 0) { this.stoppedAt.push(time); }
}
class FakeOfflineContext {
  static created: FakeOfflineContext[] = [];
  static last(): FakeOfflineContext | undefined { return FakeOfflineContext.created.at(-1); }
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  readonly channelCount: number;
  constructor(channels: number, frames: number, sampleRate: number) {
    this.channelCount = channels;
    this.frames = frames;
    this.sampleRate = sampleRate;
    FakeOfflineContext.created.push(this);
  }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createBufferSource() { const node = new FakeSource(); this.sources.push(node); return node; }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  async startRendering() { return new FakeBuffer(this.channelCount, this.frames, this.sampleRate); }
}

async function withFakeAudio<T>(body: () => Promise<T>): Promise<T> {
  const original = globalThis.OfflineAudioContext;
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = FakeOfflineContext as unknown;
  FakeOfflineContext.created = [];
  try {
    return await body();
  } finally {
    (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = original;
    FakeOfflineContext.created = [];
  }
}

function valueOf<T>(result: Result<T>): T {
  if (result.ok !== true) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

// ---------------------------------------------------------------------------
// Trace capture.
// ---------------------------------------------------------------------------

interface VoiceTrace { startAt: number; stopAt: number; loop: boolean }
interface InstanceTrace {
  order: number;
  nodeLabel: string;
  bufferFrames: number;
  bufferChannels: number;
  loop: boolean;
  voices: VoiceTrace[];
}

const round = (value: number) => Math.round(value * 1e9) / 1e9;

/** Group scheduled sources by buffer identity: one node copies one buffer. */
function captureInstances(labels: readonly string[]): InstanceTrace[] {
  const context = FakeOfflineContext.last();
  if (context === undefined) throw new Error("render created no fake offline context");
  const groups = new Map<FakeBuffer, InstanceTrace>();
  for (const source of context.sources) {
    const buffer = source.buffer;
    if (buffer === null) throw new Error("a scheduled source has no buffer");
    let trace = groups.get(buffer);
    if (trace === undefined) {
      trace = {
        order: groups.size, nodeLabel: labels[groups.size] ?? `instance-${groups.size}`,
        bufferFrames: buffer.length, bufferChannels: buffer.numberOfChannels,
        loop: source.loop, voices: [],
      };
      groups.set(buffer, trace);
    }
    trace.voices.push({
      startAt: round(source.startedAt.at(-1) ?? Number.NaN),
      stopAt: round(source.stoppedAt.at(-1) ?? Number.NaN),
      loop: source.loop,
    });
  }
  return [...groups.values()];
}

const checks: Array<{ name: string; ok: boolean; expected: unknown; actual: unknown }> = [];
function check(name: string, ok: boolean, expected: unknown, actual: unknown) {
  checks.push({ name, ok, expected, actual });
}
const traces: Record<string, unknown> = {};

function projectFile(name: string): Record<string, unknown> {
  return readJson(join(inputs, name));
}

function bindingsFor(project: { graph: SoundGraph; sampleBindings?: Record<string, { assetId: string }> }): Map<string, SampleAsset> {
  const bindings = new Map<string, SampleAsset>();
  const table = project.sampleBindings ?? {};
  const nodes = (project.graph.nodes as readonly { id: string; moduleId: string; parameters: Record<string, number> }[])
    .map(node => ({ ...node, parameters: { ...node.parameters } }));
  for (const node of nodes) {
    if (node.moduleId !== "anae.sample-player") continue;
    const entry = table[node.id];
    if (entry === undefined) continue;
    const asset = assetsById.get(entry.assetId);
    if (asset === undefined) throw new Error(`missing asset ${entry.assetId} for node ${node.id}`);
    bindings.set(node.id, asset);
  }
  return bindings;
}

/** Open a formal v4 project like the editor does for execution and render it. */
async function renderProject(
  caseName: string, project: Record<string, unknown>, labels: readonly string[], durationSeconds: number,
): Promise<InstanceTrace[]> {
  return withFakeAudio(async () => {
    const graph = project.graph as SoundGraph;
    const definitions = (project.subgraphDefinitions ?? []) as readonly SubgraphDefinition[];
    let opened;
    if (definitions.length === 0) {
      opened = valueOf(openTrialEngine(graph, [], bindingsFor(project as never)));
    } else {
      const sampleAssets = new Map<string, SampleAsset>();
      for (const definition of definitions) {
        for (const slot of (definition as { samples?: readonly { localNodeId: string; assetId?: string }[] }).samples ?? []) {
          if (slot.assetId === undefined) continue;
          const asset = assetsById.get(slot.assetId);
          if (asset !== undefined) sampleAssets.set(asset.assetId, asset);
        }
      }
      opened = valueOf(openTrialEngine(graph, definitions, new Map(), sampleAssets));
    }
    const rendered = await opened.render({ graph, durationSeconds, sampleRateHz: SAMPLE_RATE, channels: 1 });
    if (rendered.ok !== true) throw new Error(`${caseName}: ${rendered.error.code}: ${rendered.error.message}`);
    const instances = captureInstances(labels);
    traces[caseName] = {
      graphId: graph.graphId, renderPath: currentEditorRenderPath(), durationSeconds,
      instances,
    };
    return instances;
  });
}

// ---------------------------------------------------------------------------
// Registry / definition checks.
// ---------------------------------------------------------------------------

const definitions = baseNodeDefinitions();
const samplePlayers = definitions.filter(definition => definition.id === "anae.sample-player");
check(
  "registry keeps 0.1.0 and adds 0.2.0",
  JSON.stringify(samplePlayers.map(definition => definition.version)) === JSON.stringify(["0.1.0", "0.2.0"]),
  ["0.1.0", "0.2.0"],
  samplePlayers.map(definition => definition.version),
);
const transportDefinition = samplePlayers.find(definition => definition.version === "0.2.0")!;
check(
  "0.2.0 declares start/stop event inputs and the loop parameter",
  JSON.stringify(transportDefinition.inputs.map(port => `${port.id}:${port.kind}`)) === JSON.stringify(["start:event", "stop:event"])
    && JSON.stringify(transportDefinition.parameters.map(parameter => parameter.id)) === JSON.stringify(["sampleId", "loop"]),
  { inputs: ["start:event", "stop:event"], parameters: ["sampleId", "loop"] },
  { inputs: transportDefinition.inputs.map(port => `${port.id}:${port.kind}`), parameters: transportDefinition.parameters.map(parameter => parameter.id) },
);
const legacyDefinition = samplePlayers.find(definition => definition.version === "0.1.0")!;
check(
  "0.1.0 definition is untouched",
  legacyDefinition.inputs.length === 0 && JSON.stringify(legacyDefinition.parameters.map(parameter => parameter.id)) === JSON.stringify(["sampleId"]),
  { inputs: [], parameters: ["sampleId"] },
  { inputs: legacyDefinition.inputs, parameters: legacyDefinition.parameters.map(parameter => parameter.id) },
);

const wrappedProject = projectFile("wrapped-independent-v4.json");
const wrappedDefinitions = wrappedProject.subgraphDefinitions as readonly SubgraphDefinition[];
check(
  "the 0.3.0 wrapped definition validates against the real registry",
  validateSubgraphDefinition(wrappedDefinitions[0]!, definitions as readonly NodeDefinition[]).ok === true,
  true,
  validateSubgraphDefinition(wrappedDefinitions[0]!, definitions as readonly NodeDefinition[]),
);

// Expansion: two call instances resolve the same immutable asset handle but get
// distinct expanded node ids and instance paths.
{
  const host = wrappedProject.graph as SoundGraph;
  const definition = wrappedDefinitions[0]!;
  const expansion = valueOf(expandSubgraphsWithSources(host, wrappedDefinitions, definitions as readonly NodeDefinition[], {
    sampleHandles: new Map([[subgraphSampleHandleKey(definition.id, definition.version, "hit"), primaryAsset.handle]]),
    requireInputsConnected: false,
  }));
  const sampleSources = expansion.sources.filter(source => source.sample !== undefined);
  check(
    "two call instances inject the same asset handle into distinct expanded sample nodes",
    sampleSources.length === 2
      && sampleSources.every(source => source.sample?.assetId === primaryAsset.assetId && source.sample?.handle === primaryAsset.handle)
      && new Set(sampleSources.map(source => source.expandedNodeId)).size === 2
      && JSON.stringify(sampleSources.map(source => source.instancePath)) === JSON.stringify([["a"], ["b"]]),
    { count: 2, handle: primaryAsset.handle, paths: [["a"], ["b"]] },
    sampleSources.map(source => ({ id: source.expandedNodeId, path: source.instancePath, sample: source.sample })),
  );
}

// ---------------------------------------------------------------------------
// Transport traces for the rendered projects.
// ---------------------------------------------------------------------------

const flatIndependentProject = projectFile("flat-independent-v4.json");
const independent = await renderProject("flat-independent", flatIndependentProject, ["a", "b"], 0.5);
check(
  "flat-independent: A loops then stops at 0.22 s, B keeps looping",
  independent[0]?.loop === true && independent[0]?.voices.length === 1
    && independent[0]?.voices[0]?.startAt === 0.02 && independent[0]?.voices[0]?.stopAt === 0.22
    && independent[1]?.loop === true && independent[1]?.voices.length === 1
    && independent[1]?.voices[0]?.startAt === 0.02 && independent[1]?.voices[0]?.stopAt === 0.5,
  { a: [{ startAt: 0.02, stopAt: 0.22, loop: true }], b: [{ startAt: 0.02, stopAt: 0.5, loop: true }] },
  independent,
);
check(
  "flat-independent: the two instances own separate buffers of the same PCM",
  independent.length === 2
    && independent[0]!.bufferFrames === primaryAsset.channels[0]!.length
    && independent[1]!.bufferFrames === primaryAsset.channels[0]!.length
    && independent[0]!.bufferFrames > 0,
  { instances: 2, frames: primaryAsset.channels[0]!.length },
  independent.map(instance => ({ order: instance.order, frames: instance.bufferFrames, channels: instance.bufferChannels })),
);

await renderProject("flat-independent-a", projectFile("flat-independent-a-v4.json"), ["a"], 0.5);
await renderProject("flat-independent-b", projectFile("flat-independent-b-v4.json"), ["b"], 0.5);
await renderProject("flat-loop", projectFile("flat-loop-v4.json"), ["hit"], 0.5);
await renderProject("flat-replay", projectFile("flat-replay-v4.json"), ["hit"], 0.5);
await renderProject("same-instant", projectFile("same-instant-v4.json"), ["hit"], 0.5);
const autoplay = await renderProject("autoplay-020", projectFile("autoplay-020-v4.json"), ["hit"], 0.25);
const legacy = await renderProject(
  "legacy-010", readJson(join(here, "..", "evidence", "m2r13", "inputs", "legacy-top-level-v4.json")), ["hit"], 0.25,
);

check(
  "flat-loop: one looping voice covers the programmed start/stop window",
  JSON.stringify((traces["flat-loop"] as { instances: InstanceTrace[] }).instances[0]!.voices)
    === JSON.stringify([{ startAt: 0.05, stopAt: 0.45, loop: true }]),
  [{ startAt: 0.05, stopAt: 0.45, loop: true }],
  (traces["flat-loop"] as { instances: InstanceTrace[] }).instances[0]!.voices,
);
check(
  "flat-replay: a replay start creates a second voice from the same instance buffer",
  JSON.stringify((traces["flat-replay"] as { instances: InstanceTrace[] }).instances[0]!.voices)
    === JSON.stringify([{ startAt: 0.05, stopAt: 0.15, loop: false }, { startAt: 0.35, stopAt: 0.45, loop: false }]),
  [{ startAt: 0.05, stopAt: 0.15, loop: false }, { startAt: 0.35, stopAt: 0.45, loop: false }],
  (traces["flat-replay"] as { instances: InstanceTrace[] }).instances[0]!.voices,
);
check(
  "same-instant: timeline start then connection stop at 0.2 s makes a zero-length voice",
  JSON.stringify((traces["same-instant"] as { instances: InstanceTrace[] }).instances[0]!.voices)
    === JSON.stringify([{ startAt: 0.2, stopAt: 0.2, loop: false }]),
  [{ startAt: 0.2, stopAt: 0.2, loop: false }],
  (traces["same-instant"] as { instances: InstanceTrace[] }).instances[0]!.voices,
);
check(
  "autoplay-020: no start source falls back to the 0.1.0 window-start behaviour",
  autoplay[0]?.voices.length === 1 && JSON.stringify(autoplay[0]?.voices[0])
    === JSON.stringify({ startAt: 0, stopAt: 0.25, loop: false }),
  [{ startAt: 0, stopAt: 0.25, loop: false }],
  autoplay[0]?.voices,
);
check(
  "legacy-010: the untouched 0.1.0 render-window schedule",
  legacy[0]?.voices.length === 1 && JSON.stringify(legacy[0]?.voices[0])
    === JSON.stringify({ startAt: 0, stopAt: 0.25, loop: false }),
  [{ startAt: 0, stopAt: 0.25, loop: false }],
  legacy[0]?.voices,
);

const wrapped = await renderProject("wrapped-independent", wrappedProject, ["a", "b"], 0.5);
check(
  "wrapped-independent: 0.3.0 event/parameter mapping gives both calls the flat transport schedule",
  JSON.stringify(wrapped.map(instance => ({ loop: instance.loop, voices: instance.voices })))
    === JSON.stringify(independent.map(instance => ({ loop: instance.loop, voices: instance.voices }))),
  independent.map(instance => ({ loop: instance.loop, voices: instance.voices })),
  wrapped.map(instance => ({ loop: instance.loop, voices: instance.voices })),
);
check(
  "wrapped-independent: the public loop parameter reaches each internal instance independently",
  wrapped[0]?.loop === true && wrapped[1]?.loop === true
    && JSON.stringify(wrapped[0]?.voices) === JSON.stringify([{ startAt: 0.02, stopAt: 0.22, loop: true }])
    && JSON.stringify(wrapped[1]?.voices) === JSON.stringify([{ startAt: 0.02, stopAt: 0.5, loop: true }]),
  { a: [{ startAt: 0.02, stopAt: 0.22, loop: true }], b: [{ startAt: 0.02, stopAt: 0.5, loop: true }] },
  wrapped,
);

// ---------------------------------------------------------------------------
// Duration semantics through the editor engine entries.
// ---------------------------------------------------------------------------

async function durationOf(project: Record<string, unknown>): Promise<{ kind: string; seconds?: number }> {
  const graph = project.graph as SoundGraph;
  const definitions = (project.subgraphDefinitions ?? []) as readonly SubgraphDefinition[];
  return withFakeAudio(async () => {
    if (definitions.length === 0) valueOf(openTrialEngine(graph, [], bindingsFor(project as never)));
    else {
      const sampleAssets = new Map<string, SampleAsset>([[primaryAsset.assetId, primaryAsset]]);
      valueOf(openTrialEngine(graph, definitions, new Map(), sampleAssets));
    }
    return valueOf(analyzeDuration(graph)) as { kind: string; seconds?: number };
  });
}

const durations: Record<string, unknown> = {};
for (const [name, project, expected] of [
  // Instance B keeps looping to the (only hypothetical) render end, so the graph
  // duration itself is continuous; the browser render is clipped at 0.5 s.
  ["flat-independent", flatIndependentProject, "continuous"],
  ["flat-loop", projectFile("flat-loop-v4.json"), 0.45],
  ["flat-replay", projectFile("flat-replay-v4.json"), 0.45],
  ["same-instant", projectFile("same-instant-v4.json"), 0.2],
  ["autoplay-020", projectFile("autoplay-020-v4.json"), 0.25],
  ["wrapped-independent", wrappedProject, "continuous"],
  ["legacy-010", readJson(join(here, "..", "evidence", "m2r13", "inputs", "legacy-top-level-v4.json")), 0.25],
] as const) {
  const duration = await durationOf(project as Record<string, unknown>);
  durations[name] = duration;
  const matches = expected === "continuous"
    ? duration.kind === "continuous"
    : duration.kind === "finite" && Math.abs((duration.seconds ?? -1) - expected) < 1e-6;
  check(
    `duration ${name} follows the transport events`,
    matches,
    expected === "continuous" ? { kind: "continuous" } : { kind: "finite", seconds: expected },
    duration,
  );
}

// Loop without a stop is continuous; an export analysis agrees.
{
  const graph = {
    schemaVersion: "0.2.0", graphId: "m2r13b-probe-continuous", revision: 0, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [
      { id: "start-source", moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main", parameters: { atSeconds: 0.1 } },
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.2.0", layerId: "main", parameters: { sampleId: primaryAsset.handle, loop: 1 } },
    ],
    connections: [{ id: "start-link", from: { nodeId: "start-source", portId: "eventOut" }, to: { nodeId: "hit", portId: "start" } }],
    timeline: [], output: { nodeId: "hit", portId: "audioOut" },
  } as SoundGraph;
  const duration = valueOf(analyzeGraphDuration(graph, undefined, resolveSample));
  const exported = valueOf(analyzeExportDuration(graph, undefined, SAMPLE_RATE, resolveSample));
  check(
    "loop without stop is continuous in both duration analyses",
    duration.kind === "continuous" && exported.kind === "continuous",
    { graph: "continuous", export: "continuous" },
    { graph: duration, export: exported },
  );
}

// ---------------------------------------------------------------------------
// Negative cases: the renderer must locate, not guess.
// ---------------------------------------------------------------------------

function failureOf<T>(result: Result<T>): { code: string; message: string } {
  if (result.ok === true) throw new Error("expected a failure result");
  return result.error;
}

{
  const graphWith = (hitParameters: Record<string, number>, nodeVersion = "0.2.0"): SoundGraph => ({
    schemaVersion: "0.2.0", graphId: "m2r13b-probe-negative", revision: 0, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [{ id: "hit", moduleId: "anae.sample-player", moduleVersion: nodeVersion, layerId: "main", parameters: hitParameters }],
    connections: [], timeline: [], output: { nodeId: "hit", portId: "audioOut" },
  } as SoundGraph);
  const badLoop = failureOf(analyzeGraphDuration(graphWith({ sampleId: primaryAsset.handle, loop: 0.5 }), undefined, resolveSample));
  check("loop must be exactly 0 or 1", badLoop.code === "INVALID_GRAPH" && /loop must be 0 or 1/.test(badLoop.message), "INVALID_GRAPH", badLoop);
  const missing = failureOf(analyzeGraphDuration(graphWith({ sampleId: 999, loop: 0 }), undefined, resolveSample));
  check("a missing sample is reported", missing.code === "UNSUPPORTED_CAPABILITY" && /Sample 999 is missing/.test(missing.message), "UNSUPPORTED_CAPABILITY", missing);
  const nonEvent = {
    schemaVersion: "0.2.0", graphId: "m2r13b-probe-non-event", revision: 0, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } },
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.2.0", layerId: "main", parameters: { sampleId: primaryAsset.handle, loop: 0 } },
    ],
    connections: [{ id: "osc-start", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "hit", portId: "start" } }],
    timeline: [], output: { nodeId: "hit", portId: "audioOut" },
  } as SoundGraph;
  const wrongProducer = failureOf(analyzeGraphDuration(nonEvent, undefined, resolveSample));
  check("a non-event start producer is located", wrongProducer.code === "UNSUPPORTED_CAPABILITY" && /not an event producer/.test(wrongProducer.message), "UNSUPPORTED_CAPABILITY", wrongProducer);

  const badPort = graphWith({ sampleId: primaryAsset.handle, loop: 0 });
  (badPort.timeline as unknown as unknown[]).push({
    id: "odd", type: "trigger", timeSeconds: 0.1, target: { nodeId: "hit", portId: "open" },
  });
  const unknownPort = failureOf(analyzeGraphDuration(badPort, undefined, resolveSample));
  check("an unknown sample-player timeline port is located", unknownPort.code === "UNSUPPORTED_CAPABILITY" && /unknown sample-player input open/.test(unknownPort.message), "UNSUPPORTED_CAPABILITY", unknownPort);
}

// A direct 0.2.0 render through the legacy renderer keeps the same trace path.
{
  const graph = projectFile("flat-loop-v4.json").graph as SoundGraph;
  const bindings = bindingsFor(projectFile("flat-loop-v4.json") as never);
  const nodes = (graph.nodes as readonly { id: string; moduleId: string; parameters: Record<string, number> }[]).map(node => (
    node.moduleId === "anae.sample-player" && bindings.get(node.id) !== undefined
      ? { ...node, parameters: { ...node.parameters, sampleId: bindings.get(node.id)!.handle } }
      : node
  ));
  const legacyTrace = await withFakeAudio(async () => {
    const renderer = createWebAudioRenderer(() => "wav", undefined, resolveSample);
    const rendered = await renderer.render({
      graph: { ...graph, nodes } as SoundGraph, durationSeconds: 0.5, sampleRateHz: SAMPLE_RATE, channels: 1,
    });
    if (rendered.ok !== true) throw new Error(rendered.error.message);
    return captureInstances(["hit"]);
  });
  check(
    "legacy renderer schedules the same transport voices as the plan path",
    JSON.stringify(legacyTrace[0]!.voices) === JSON.stringify((traces["flat-loop"] as { instances: InstanceTrace[] }).instances[0]!.voices),
    (traces["flat-loop"] as { instances: InstanceTrace[] }).instances[0]!.voices,
    legacyTrace[0]!.voices,
  );
}

// ---------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------

const allPassed = checks.every(checkItem => checkItem.ok);
const document = {
  schemaVersion: "anae-m2r13b-event-traces/v1",
  generatedAt: new Date().toISOString(),
  allPassed,
  checks,
  failed: checks.filter(checkItem => !checkItem.ok).map(checkItem => checkItem.name),
  assets: {
    primary: { assetId: primaryAsset.assetId, handle: primaryAsset.handle, frames: primaryAsset.channels[0]!.length, seconds: primaryAsset.durationSeconds },
    legacy: { assetId: legacyAsset.assetId, handle: legacyAsset.handle, frames: legacyAsset.channels[0]!.length, seconds: legacyAsset.durationSeconds },
  },
  durations,
  traces,
  notes: [
    "The fake OfflineAudioContext records scheduling only; audio is verified by analyze-m2r13b.mts on the Chrome WAV renders.",
    "Instance order is buffer-creation order, which follows the mixer input order of the fixture projects.",
  ],
};
mkdirSync(evidence, { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  allPassed, checks: checks.length, failed: document.failed, output: outputFile,
}, null, 2));
if (!allPassed) process.exitCode = 1;