/**
 * M2-R-13b: `anae.sample-player@0.2.0` start/stop/loop/replay transport.
 *
 * The tests drive the real renderer when `OfflineAudioContext` is replaced with
 * a recording fake, so they assert the concrete Web Audio scheduling an offline
 * render or preview would execute: one AudioBufferSourceNode per voice, its
 * start/stop times, its loop flag, and the immutable decoded buffer it plays.
 * No audio is produced or measured here; Chrome WAV evidence lives under
 * work/batch2-20261206/evidence/m2r13b/.
 *
 * Covered:
 *   1. registry: 0.1.0 untouched, 0.2.0 adds start/stop event inputs + loop;
 *   2. normal graph: two instances of the same PCM start/stop independently,
 *      one keeps playing after the other stops, loop and replay;
 *   3. same-instant ordering (M1-06: timeline before connections, project order);
 *   4. no start source: 0.1.0-compatible playback from the window start;
 *   5. 0.1.0 compatibility: unchanged one-shot render-window schedule;
 *   6. subgraph: a 0.3.0 definition holds sample-player@0.2.0; host event
 *      connections and timeline triggers cross the boundary and control two
 *      call instances independently;
 *   7. diagnostics and duration semantics.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { validateSubgraphDefinition, type SubgraphDefinitionV3 } from '../../packages/soundgraph/src/index.ts';
import {
  analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer, type DecodedSample,
} from '../../packages/renderer-webaudio/src/index.ts';
import {
  analyzeDuration, baseNodeDefinitions, currentTrialSampleAssets, openTrialEngine,
} from '../../apps/anae-editor/src/engine.ts';
import type { SampleAsset } from '../../apps/anae-editor/src/samples.ts';

// ---------------------------------------------------------------------------
// Deterministic fixture: 0.2 s of mono 48 kHz PCM shared by every instance.
// ---------------------------------------------------------------------------

const SAMPLE_RATE = 48000;
const SAMPLE_SECONDS = 0.2;
const SAMPLE_FRAMES = Math.round(SAMPLE_SECONDS * SAMPLE_RATE);
const ASSET_ID = 'a'.repeat(64);

function decodedSample(): DecodedSample {
  const channel = new Float32Array(SAMPLE_FRAMES);
  for (let index = 0; index < channel.length; index += 1) {
    // A ramp keeps the buffer identifiable in the fake context without relying
    // on any browser audio behaviour.
    channel[index] = (index % 480) / 480 * 0.25;
  }
  return { sampleRate: SAMPLE_RATE, durationSeconds: SAMPLE_SECONDS, channels: [channel] };
}

function sampleAsset(handle = 1): SampleAsset {
  const sample = decodedSample();
  return {
    handle,
    assetId: ASSET_ID,
    name: 'm2r13b-hit.wav',
    mimeType: 'audio/wav',
    bytes: new ArrayBuffer(8),
    sampleRate: sample.sampleRate,
    durationSeconds: sample.durationSeconds,
    channels: sample.channels.map(channel => new Float32Array(channel)),
  };
}

const sample = decodedSample();
const resolveSample = (handle: number): DecodedSample | undefined => (handle === 1 ? sample : undefined);

// ---------------------------------------------------------------------------
// Recording fake Web Audio context.
// ---------------------------------------------------------------------------

class FakeParam {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}

class FakeNode {
  readonly connections: FakeNode[] = [];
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
  get duration() { return this.length / this.sampleRate; }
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
  get startTime(): number { return this.startedAt[this.startedAt.length - 1] ?? Number.NaN; }
  get stopTime(): number { return this.stoppedAt[this.stoppedAt.length - 1] ?? Number.NaN; }
}

class FakeOfflineContext {
  static created: FakeOfflineContext[] = [];
  static last(): FakeOfflineContext | undefined { return FakeOfflineContext.created[FakeOfflineContext.created.length - 1]; }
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
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function failureOf<T>(result: Result<T>): { code: string; message: string } {
  if (result.ok) assert.fail('expected a failure result');
  return result.error;
}

interface VoiceTrace { start: number; stop: number; loop: boolean }

/**
 * Group the scheduled buffer sources by the AudioBuffer they play: one node
 * copies its decoded PCM into one buffer, so buffer identity is node identity,
 * in mixer-input (and therefore instance) order.
 */
function instanceVoices(context: FakeOfflineContext): VoiceTrace[][] {
  // Audio clock additions such as 0.1 + 0.2 are not exact; round to a nanosecond
  // so expectations stay readable while still proving sample-level scheduling.
  const round = (value: number) => Math.round(value * 1e9) / 1e9;
  const byBuffer = new Map<FakeBuffer, VoiceTrace[]>();
  for (const source of context.sources) {
    const buffer = source.buffer;
    assert.ok(buffer !== null, 'every context buffer source carries its PCM buffer');
    const voices = byBuffer.get(buffer!) ?? [];
    voices.push({ start: round(source.startTime), stop: round(source.stopTime), loop: source.loop });
    byBuffer.set(buffer!, voices);
  }
  return [...byBuffer.values()];
}

function singleInstance(context: FakeOfflineContext): VoiceTrace[] {
  const groups = instanceVoices(context);
  assert.equal(groups.length, 1, 'exactly one sample instance rendered');
  return groups[0]!;
}

// ---------------------------------------------------------------------------
// Graph builders.
// ---------------------------------------------------------------------------

const layer = [{ id: 'main', name: 'Main', locked: false }];

function eventSource(id: string, atSeconds: number, extra: Record<string, number> = {}): unknown {
  return {
    id, moduleId: 'anae.event-source', moduleVersion: '0.1.0', layerId: 'main',
    parameters: { atSeconds, ...extra },
  };
}

function samplePlayer(id: string, options: { loop?: number; version?: '0.1.0' | '0.2.0'; sampleId?: number } = {}): unknown {
  const version = options.version ?? '0.2.0';
  const parameters: Record<string, number> = { sampleId: options.sampleId ?? 1 };
  if (version === '0.2.0') parameters.loop = options.loop ?? 0;
  return { id, moduleId: 'anae.sample-player', moduleVersion: version, layerId: 'main', parameters };
}

function mixer(inputs: number): unknown {
  return { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs } };
}

function link(id: string, from: string, fromPort: string, to: string, toPort: string): unknown {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

function graphOf(
  graphId: string, nodes: unknown[], connections: unknown[],
  output: { nodeId: string; portId: string } | null,
  timeline: unknown[] = [],
): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph['nodes'], connections: connections as SoundGraph['connections'],
    timeline: timeline as SoundGraph['timeline'], output,
  } as SoundGraph;
}

async function renderGraph(
  graph: SoundGraph, durationSeconds = 0.5,
): Promise<{ context: FakeOfflineContext; result: Result<unknown> }> {
  return withFakeAudio(async () => {
    const renderer = createWebAudioRenderer(() => 'wav', undefined, resolveSample);
    const rendered = await renderer.render({ graph, durationSeconds, sampleRateHz: 48000, channels: 1 });
    return { context: FakeOfflineContext.last()!, result: rendered };
  });
}

function durationOf(graph: SoundGraph): number | 'continuous' {
  const duration = valueOf(analyzeGraphDuration(graph, undefined, resolveSample));
  return duration.kind === 'continuous' ? 'continuous' : duration.seconds;
}

// ---------------------------------------------------------------------------
// 1. Registry and module definition.
// ---------------------------------------------------------------------------

test('the registry keeps sample-player 0.1.0 and adds 0.2.0 with start/stop and loop', () => {
  const definitions = baseNodeDefinitions().filter(definition => definition.id === 'anae.sample-player');
  assert.deepEqual(definitions.map(definition => definition.version), ['0.1.0', '0.2.0']);

  const legacy = definitions.find(definition => definition.version === '0.1.0')!;
  assert.deepEqual(legacy.inputs, []);
  assert.deepEqual(legacy.parameters.map(parameter => parameter.id), ['sampleId']);

  const transport = definitions.find(definition => definition.version === '0.2.0')!;
  assert.deepEqual(transport.inputs.map(port => `${port.id}:${port.kind}`), ['start:event', 'stop:event']);
  assert.deepEqual(transport.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  assert.deepEqual(transport.parameters.map(parameter => parameter.id), ['sampleId', 'loop']);
  const loop = transport.parameters.find(parameter => parameter.id === 'loop')!;
  assert.deepEqual(
    { unit: loop.unit, minimum: loop.minimum, maximum: loop.maximum, default: loop.default, automatable: loop.automatable },
    { unit: 'unitless', minimum: 0, maximum: 1, default: 0, automatable: false },
  );
});

// ---------------------------------------------------------------------------
// 2. Two instances of the same PCM: independent start/stop/loop/replay.
// ---------------------------------------------------------------------------

function independentGraph(): SoundGraph {
  return graphOf('m2r13b-independent', [
    eventSource('a-start', 0.1),
    eventSource('a-stop', 0.3),
    // One producer for two starts: the second start is a replay after the stop.
    eventSource('b-start', 0.05, { intervalSeconds: 0.25, count: 2 }),
    eventSource('b-stop', 0.1),
    samplePlayer('hit-a', { loop: 1 }),
    samplePlayer('hit-b', { loop: 0 }),
    mixer(2),
  ], [
    link('a-start-link', 'a-start', 'eventOut', 'hit-a', 'start'),
    link('a-stop-link', 'a-stop', 'eventOut', 'hit-a', 'stop'),
    link('b-start-link', 'b-start', 'eventOut', 'hit-b', 'start'),
    link('b-stop-link', 'b-stop', 'eventOut', 'hit-b', 'stop'),
    link('hit-a-mix', 'hit-a', 'audioOut', 'mix', 'in1'),
    link('hit-b-mix', 'hit-b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' });
}

test('two instances of one PCM start/stop independently and one keeps playing', async () => {
  const { context, result } = await renderGraph(independentGraph());
  assert.equal(result.ok, true, result.ok ? '' : result.error.message);
  const [a, b] = instanceVoices(context);
  assert.ok(a !== undefined && b !== undefined, 'both instances scheduled their own sources');

  // A: loop until its stop at 0.3 s.
  assert.deepEqual(a, [{ start: 0.1, stop: 0.3, loop: true }]);
  // B: one-shot; first burst stopped at 0.1 s, second start at 0.3 s plays its
  // natural 0.2 s to the render window end at 0.5 s. B is still sounding after A
  // stopped, which is the "one instance stops, the other continues" rule.
  assert.deepEqual(b, [
    { start: 0.05, stop: 0.1, loop: false },
    { start: 0.3, stop: 0.5, loop: false },
  ]);
  assert.ok(b.at(-1)!.stop > a[0]!.stop, 'instance B outlasts the stop of instance A');

  // The two instances never share their PCM buffer object.
  const buffers = [...new Set(context.sources.map(source => source.buffer))];
  assert.equal(buffers.length, 2, 'each instance copies the immutable PCM into its own buffer');
  assert.deepEqual(buffers[0]!.length, SAMPLE_FRAMES);
  assert.deepEqual(buffers[1]!.length, SAMPLE_FRAMES);

  // Duration: A ends at 0.3 s, B at 0.5 s; the graph ends with the later one.
  assert.equal(durationOf(independentGraph()), 0.5);
  const exported = valueOf(analyzeExportDuration(independentGraph(), undefined, SAMPLE_RATE, resolveSample));
  assert.equal(exported.kind === 'finite' ? exported.seconds : undefined, 0.5);
});

test('each instance stops with its own stop event and a replay start is a fresh voice', async () => {
  // Only A is rendered: its loop must stop at 0.3 s, not at the window end.
  const graph = graphOf('m2r13b-a-only', [
    eventSource('a-start', 0.1),
    eventSource('a-stop', 0.3),
    samplePlayer('hit-a', { loop: 1 }),
  ], [
    link('a-start-link', 'a-start', 'eventOut', 'hit-a', 'start'),
    link('a-stop-link', 'a-stop', 'eventOut', 'hit-a', 'stop'),
  ], { nodeId: 'hit-a', portId: 'audioOut' });
  const { context } = await renderGraph(graph);
  assert.deepEqual(singleInstance(context), [{ start: 0.1, stop: 0.3, loop: true }]);
  assert.equal(durationOf(graph), 0.3);

  // B alone: replay after the stop creates a second source from the same buffer.
  const replay = graphOf('m2r13b-replay', [
    eventSource('b-start', 0.05, { intervalSeconds: 0.25, count: 2 }),
    eventSource('b-stop', 0.1),
    samplePlayer('hit-b', { loop: 0 }),
  ], [
    link('b-start-link', 'b-start', 'eventOut', 'hit-b', 'start'),
    link('b-stop-link', 'b-stop', 'eventOut', 'hit-b', 'stop'),
  ], { nodeId: 'hit-b', portId: 'audioOut' });
  const replayContext = (await renderGraph(replay)).context;
  const voices = singleInstance(replayContext);
  assert.deepEqual(voices, [
    { start: 0.05, stop: 0.1, loop: false },
    { start: 0.3, stop: 0.5, loop: false },
  ]);
  assert.equal(replayContext.buffers.length, 1, 'the replay voices share the instance buffer');
});

// ---------------------------------------------------------------------------
// 3. Same-instant ordering (M1-06 rule).
// ---------------------------------------------------------------------------

test('same-instant timeline events run before connection events', async () => {
  // Timeline start at 0.2 s plus a connection stop at 0.2 s: start, then stop.
  const startsThenStops = graphOf('m2r13b-same-instant-a', [
    eventSource('stop-source', 0.2),
    samplePlayer('hit', { loop: 0 }),
  ], [
    link('stop-link', 'stop-source', 'eventOut', 'hit', 'stop'),
  ], { nodeId: 'hit', portId: 'audioOut' }, [
    { id: 'timeline-start', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'hit', portId: 'start' } },
  ]);
  assert.deepEqual(singleInstance((await renderGraph(startsThenStops)).context), [
    { start: 0.2, stop: 0.2, loop: false },
  ]);
  assert.equal(durationOf(startsThenStops), 0.2);

  // Timeline stop first (no active voice yet), then the connection start plays.
  const stopsThenStarts = graphOf('m2r13b-same-instant-b', [
    eventSource('start-source', 0.2),
    samplePlayer('hit', { loop: 0 }),
  ], [
    link('start-link', 'start-source', 'eventOut', 'hit', 'start'),
  ], { nodeId: 'hit', portId: 'audioOut' }, [
    { id: 'timeline-stop', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'hit', portId: 'stop' } },
  ]);
  assert.deepEqual(singleInstance((await renderGraph(stopsThenStarts)).context), [
    { start: 0.2, stop: 0.4, loop: false },
  ]);
  assert.equal(durationOf(stopsThenStarts), 0.4);
});

test('connection events at one instant keep project connection order', async () => {
  // Graph order: stop connection first, start connection second. Both fire at
  // 0.15 s, so the stop is a no-op and the start plays a full one-shot.
  const graph = graphOf('m2r13b-connection-order', [
    eventSource('stop-source', 0.15),
    eventSource('start-source', 0.15),
    samplePlayer('hit', { loop: 0 }),
  ], [
    link('stop-link', 'stop-source', 'eventOut', 'hit', 'stop'),
    link('start-link', 'start-source', 'eventOut', 'hit', 'start'),
  ], { nodeId: 'hit', portId: 'audioOut' });
  assert.deepEqual(singleInstance((await renderGraph(graph, 0.4)).context), [
    { start: 0.15, stop: 0.35, loop: false },
  ]);
});

// ---------------------------------------------------------------------------
// 4. No start source: 0.1.0-compatible default.
// ---------------------------------------------------------------------------

test('an unconnected start keeps the 0.1.0 behaviour, and loop still applies', async () => {
  const oneShot = graphOf('m2r13b-default-once', [samplePlayer('hit', { loop: 0 })], [],
    { nodeId: 'hit', portId: 'audioOut' });
  assert.deepEqual(singleInstance((await renderGraph(oneShot)).context), [
    { start: 0, stop: SAMPLE_SECONDS, loop: false },
  ]);
  assert.equal(durationOf(oneShot), SAMPLE_SECONDS);

  const looped = graphOf('m2r13b-default-loop', [samplePlayer('hit', { loop: 1 })], [],
    { nodeId: 'hit', portId: 'audioOut' });
  assert.deepEqual(singleInstance((await renderGraph(looped, 0.3)).context), [
    { start: 0, stop: 0.3, loop: true },
  ]);
  assert.equal(durationOf(looped), 'continuous');
  assert.equal(valueOf(analyzeGraphDuration(looped, undefined, resolveSample)).kind, 'continuous');

  // A stop-only wiring starts at the window start and stops at the event.
  const stopOnly = graphOf('m2r13b-default-stop', [
    eventSource('stop-source', 0.1),
    samplePlayer('hit', { loop: 0 }),
  ], [
    link('stop-link', 'stop-source', 'eventOut', 'hit', 'stop'),
  ], { nodeId: 'hit', portId: 'audioOut' });
  assert.deepEqual(singleInstance((await renderGraph(stopOnly)).context), [
    { start: 0, stop: 0.1, loop: false },
  ]);
  assert.equal(durationOf(stopOnly), 0.1);
});

// ---------------------------------------------------------------------------
// 5. 0.1.0 compatibility.
// ---------------------------------------------------------------------------

test('sample-player 0.1.0 keeps its one-shot render-window schedule', async () => {
  const graph = graphOf('m2r13b-legacy', [
    samplePlayer('hit', { version: '0.1.0' }),
  ], [], { nodeId: 'hit', portId: 'audioOut' });
  const { context } = await renderGraph(graph);
  assert.deepEqual(singleInstance(context), [{ start: 0, stop: 0.5, loop: false }]);
  assert.equal(durationOf(graph), SAMPLE_SECONDS);
  assert.deepEqual(
    valueOf(analyzeExportDuration(graph, undefined, SAMPLE_RATE, resolveSample)),
    { kind: 'finite', seconds: SAMPLE_SECONDS },
  );
});

// ---------------------------------------------------------------------------
// 6. Subgraph: 0.3.0 definition with an internal sample-player@0.2.0.
// ---------------------------------------------------------------------------

const transportDefinition: SubgraphDefinitionV3 = {
  schemaVersion: '0.3.0',
  id: 'anae.subgraph.m2r13b-transport',
  version: '0.1.0',
  description: 'Internal sample player with start/stop transport inputs and a loop parameter',
  inputs: [
    { id: 'start', kind: 'event', targets: [{ nodeId: 'hit', portId: 'start' }] },
    { id: 'stop', kind: 'event', targets: [{ nodeId: 'hit', portId: 'stop' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'hit', portId: 'audioOut' } }],
  parameters: [{
    id: 'loop', description: 'Loop until stop', unit: 'unitless', minimum: 0, maximum: 1, default: 0, automatable: false,
    targets: [{ nodeId: 'hit', parameterId: 'loop' }],
  }],
  nodes: [{
    id: 'hit', moduleId: 'anae.sample-player', moduleVersion: '0.2.0', layerId: 'local',
    parameters: { loop: 0 },
  }],
  connections: [],
  samples: [{ localNodeId: 'hit', assetId: ASSET_ID, name: 'm2r13b-hit.wav' }],
};

function callNode(id: string, loop: number): unknown {
  return { id, moduleId: transportDefinition.id, moduleVersion: transportDefinition.version, layerId: 'main', parameters: { loop } };
}

function subgraphHostGraph(): SoundGraph {
  return graphOf('m2r13b-subgraph-host', [
    eventSource('a-start', 0.05),
    eventSource('b-start', 0.1),
    callNode('a', 1),
    callNode('b', 0),
    mixer(2),
  ], [
    link('a-start-link', 'a-start', 'eventOut', 'a', 'start'),
    link('b-start-link', 'b-start', 'eventOut', 'b', 'start'),
    link('a-mix', 'a', 'audioOut', 'mix', 'in1'),
    link('b-mix', 'b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' }, [
    // The stop crosses the boundary as a timeline trigger on the call itself.
    { id: 'a-stop', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'a', portId: 'stop' } },
  ]);
}

function flatEquivalentGraph(): SoundGraph {
  return graphOf('m2r13b-subgraph-flat', [
    eventSource('a-start', 0.05),
    eventSource('b-start', 0.1),
    samplePlayer('hit-a', { loop: 1 }),
    samplePlayer('hit-b', { loop: 0 }),
    mixer(2),
  ], [
    link('a-start-link', 'a-start', 'eventOut', 'hit-a', 'start'),
    link('b-start-link', 'b-start', 'eventOut', 'hit-b', 'start'),
    link('hit-a-mix', 'hit-a', 'audioOut', 'mix', 'in1'),
    link('hit-b-mix', 'hit-b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' }, [
    { id: 'a-stop', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'hit-a', portId: 'stop' } },
  ]);
}

test('a 0.3.0 definition can hold sample-player@0.2.0 with start/stop event inputs', () => {
  const definitions = baseNodeDefinitions();
  assert.equal(validateSubgraphDefinition(transportDefinition, definitions).ok, true);
  const sampleEntry = transportDefinition.samples?.[0];
  assert.equal(sampleEntry?.localNodeId, 'hit');
  assert.equal(sampleEntry?.assetId, ASSET_ID);
});

test('subgraph event inputs start/stop two call instances independently', async () => {
  await withFakeAudio(async () => {
    const asset = sampleAsset();
    const opened = valueOf(openTrialEngine(
      subgraphHostGraph(), [transportDefinition], new Map(), new Map([[ASSET_ID, asset]]),
    ));
    assert.equal(currentTrialSampleAssets().size, 1);
    const rendered = await opened.render({
      graph: subgraphHostGraph(), durationSeconds: 0.5, sampleRateHz: 48000, channels: 1,
    });
    assert.equal(rendered.ok, true, rendered.ok ? '' : rendered.error.message);
    const context = FakeOfflineContext.last()!;
    const [a, b] = instanceVoices(context);
    assert.ok(a !== undefined && b !== undefined, 'both subgraph calls scheduled their own source');
    // Call A: loop=1 (public loop parameter reached the internal node), stopped
    // by the host timeline trigger at 0.2 s.
    assert.deepEqual(a, [{ start: 0.05, stop: 0.2, loop: true }]);
    // Call B: loop=0, one-shot from 0.1 s to its natural 0.3 s end.
    assert.deepEqual(b, [{ start: 0.1, stop: 0.3, loop: false }]);
    // Two instances never share their buffer object.
    assert.equal(new Set(context.sources.map(source => source.buffer)).size, 2);

    // The same graph placed flat carries the same transport schedule, so the
    // subgraph boundary mapping does not change timing or parameters.
    const flat = await renderGraph(flatEquivalentGraph());
    assert.deepEqual(instanceVoices(flat.context), instanceVoices(context));

    // Duration analysis crosses the same boundary: A ends 0.2 s, B ends 0.3 s.
    assert.equal(valueOf(analyzeDuration(subgraphHostGraph())).kind, 'finite');
    assert.deepEqual(valueOf(analyzeDuration(subgraphHostGraph())), { kind: 'finite', seconds: 0.3 });
  });
});

// ---------------------------------------------------------------------------
// 7. Diagnostics and duration semantics.
// ---------------------------------------------------------------------------

test('an out-of-range loop value is refused instead of being guessed', () => {
  const graph = graphOf('m2r13b-bad-loop', [samplePlayer('hit', { loop: 0.5 })], [],
    { nodeId: 'hit', portId: 'audioOut' });
  const error = failureOf(analyzeGraphDuration(graph, undefined, resolveSample));
  assert.equal(error.code, 'INVALID_GRAPH');
  assert.match(error.message, /loop must be 0 or 1/);
});

test('a missing or non-positive sample handle is located', () => {
  const missing = failureOf(analyzeGraphDuration(
    graphOf('m2r13b-missing', [samplePlayer('hit', { sampleId: 9 })], [], { nodeId: 'hit', portId: 'audioOut' }),
    undefined, resolveSample,
  ));
  assert.equal(missing.code, 'UNSUPPORTED_CAPABILITY');
  assert.match(missing.message, /Sample 9 is missing/);

  const zero = failureOf(analyzeGraphDuration(
    graphOf('m2r13b-zero', [samplePlayer('hit', { sampleId: 0 })], [], { nodeId: 'hit', portId: 'audioOut' }),
    undefined, resolveSample,
  ));
  assert.equal(zero.code, 'INVALID_GRAPH');
  assert.match(zero.message, /positive sample handle/);
});

test('a non-event start producer and an unknown timeline port are located', async () => {
  const notAProducer = graphOf('m2r13b-wrong-producer', [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    samplePlayer('hit', { loop: 0 }),
  ], [
    link('osc-link', 'osc', 'audioOut', 'hit', 'start'),
  ], { nodeId: 'hit', portId: 'audioOut' });
  const { result } = await renderGraph(notAProducer);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(result.error.message, /not an event producer/);
  }

  const unknownPort = graphOf('m2r13b-unknown-port', [samplePlayer('hit', { loop: 0 })], [],
    { nodeId: 'hit', portId: 'audioOut' }, [
      { id: 'odd', type: 'trigger', timeSeconds: 0.1, target: { nodeId: 'hit', portId: 'open' } },
    ]);
  const odd = await renderGraph(unknownPort);
  assert.equal(odd.result.ok, false);
  if (!odd.result.ok) {
    assert.equal(odd.result.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(odd.result.error.message, /unknown sample-player input open/);
  }
});

test('looping without a stop makes the duration continuous and export analysis agrees', () => {
  const looped = graphOf('m2r13b-continuous', [
    eventSource('start-source', 0.1),
    samplePlayer('hit', { loop: 1 }),
  ], [
    link('start-link', 'start-source', 'eventOut', 'hit', 'start'),
  ], { nodeId: 'hit', portId: 'audioOut' });
  assert.equal(durationOf(looped), 'continuous');
  assert.deepEqual(
    valueOf(analyzeExportDuration(looped, undefined, SAMPLE_RATE, resolveSample)),
    { kind: 'continuous' },
  );

  // A stop ends the continuous loop and settles the duration at the stop.
  const stopped = structuredClone(looped);
  (stopped.nodes as unknown as unknown[]).push({
    id: 'stop-source', moduleId: 'anae.event-source', moduleVersion: '0.1.0', layerId: 'main', parameters: { atSeconds: 0.4 },
  });
  (stopped.connections as unknown as unknown[]).push(link('stop-link', 'stop-source', 'eventOut', 'hit', 'stop'));
  assert.equal(durationOf(stopped), 0.4);
});

// Keep the definitions type import used in this file's registry section honest
// for consumers that copy the fixture list.
const _definitions: readonly NodeDefinition[] = baseNodeDefinitions();
void _definitions;