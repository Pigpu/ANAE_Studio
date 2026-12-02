import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type {
  EngineCommand, Envelope, GraphOperation, NodeDefinition, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.white-noise', version: '0.1.0', description: 'Seeded white noise',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
  },
  {
    id: 'anae.parametric-eq', version: '0.1.0', description: 'Parametric EQ (peaking)',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Center frequency', unit: 'Hz', minimum: 20, maximum: 20000, default: 1000, automatable: true },
      { id: 'q', description: 'Q', unit: 'ratio', minimum: 0.1, maximum: 20, default: 1, automatable: true },
      { id: 'gain', description: 'Band gain', unit: 'dB', minimum: -24, maximum: 24, default: 0, automatable: true },
    ],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'parametric-eq-test';

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeFilter extends FakeNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new Parameter();
  readonly Q = new Parameter();
  readonly gain = new Parameter();
}
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class FakeBuffer {
  readonly length: number;
  readonly sampleRate: number;
  constructor(length: number, sampleRate: number) { this.length = length; this.sampleRate = sampleRate; }
  getChannelData() { return new Float32Array(this.length); }
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly filters: FakeFilter[] = [];
  readonly channels: number;
  readonly frames: number;
  readonly sampleRate: number;
  constructor(channels: number, frames: number, sampleRate: number) {
    this.channels = channels;
    this.frames = frames;
    this.sampleRate = sampleRate;
  }
  createBiquadFilter() { const node = new FakeFilter(); this.filters.push(node); return node; }
  createGain() { return new FakeGain(); }
  createBuffer(_channels: number, length: number, rate: number) { return new FakeBuffer(length, rate); }
  createBufferSource() { return new FakeNode(); }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
class PreviewContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  readonly destination = new FakeNode();
  readonly filters: FakeFilter[] = [];
  readonly sources: FakeNode[] = [];
  createBiquadFilter() { const node = new FakeFilter(); this.filters.push(node); return node; }
  createGain() { return new FakeGain(); }
  createBuffer(_channels: number, length: number, rate: number) { return new FakeBuffer(length, rate); }
  createBufferSource() { const node = new FakeNode(); this.sources.push(node); return node; }
  async resume() {}
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function emptyGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [], connections: [], timeline: [], output: null,
  };
}
function harness() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  const renderer = createWebAudioRenderer(() => 'wav');
  return { core, sdk: createPreviewEngine(core, renderer), renderer };
}
async function addChain(sdk: ReturnType<typeof harness>['sdk']): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} } },
    { type: 'node.add', node: { id: 'eq', moduleId: 'anae.parametric-eq', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 1000, q: 1, gain: 0 } } },
    { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } } },
    { type: 'connection.add', connection: { id: 'noise-eq', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'eq', portId: 'audioIn' } } },
    { type: 'connection.add', connection: { id: 'eq-amp', from: { nodeId: 'eq', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build-eq-chain', graphId, expectedRevision: 0, operations,
  };
  return valueOf(await sdk.apply(command));
}
async function setEnvelopes(
  sdk: ReturnType<typeof harness>['sdk'], graph: SoundGraph, envelopes: Readonly<Record<string, Envelope>>,
): Promise<SoundGraph> {
  const operations = Object.entries(envelopes).map(([parameterId, points]) => (
    { type: 'envelope.set' as const, nodeId: 'eq', parameterId, points }
  ));
  return valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'eq-envelopes', graphId,
    expectedRevision: graph.revision, operations: operations as unknown as [GraphOperation, ...GraphOperation[]],
  }));
}
async function renderGraph(sdk: ReturnType<typeof harness>['sdk'], graph: SoundGraph) {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) { super(channels, frames, sampleRate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await sdk.render({ graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    return { result, filters: context!.filters };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the SDK registers a peaking EQ and rendering schedules frequency, Q and gain', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.parametric-eq' && module.version === '0.1.0'));
  const saved = await addChain(sdk);
  const { result, filters } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(filters.length, 1);
  const filter = filters[0]!;
  assert.equal(filter.type, 'peaking');
  assert.deepEqual(filter.frequency.events, [{ kind: 'set', value: 1000, time: 0 }]);
  assert.deepEqual(filter.Q.events, [{ kind: 'set', value: 1, time: 0 }]);
  assert.deepEqual(filter.gain.events, [{ kind: 'set', value: 0, time: 0 }]);
});

test('EQ gain, Q and frequency envelopes are scheduled together', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk);
  const frequency: Envelope = [{ timeSeconds: 0.1, value: 500 }, { timeSeconds: 0.3, value: 2000 }];
  const q: Envelope = [{ timeSeconds: 0, value: 1 }, { timeSeconds: 0.2, value: 4 }];
  const gain: Envelope = [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.2, value: 12 }, { timeSeconds: 0.4, value: -12 }];
  const stored = await setEnvelopes(sdk, saved, { frequency, q, gain });
  const { result, filters } = await renderGraph(sdk, stored);
  assert.ok(result.ok);
  assert.deepEqual(filters[0]!.frequency.events, [
    { kind: 'set', value: 1000, time: 0 }, { kind: 'set', value: 500, time: 0.1 }, { kind: 'ramp', value: 2000, time: 0.3 },
  ]);
  assert.deepEqual(filters[0]!.Q.events, [
    { kind: 'set', value: 1, time: 0 }, { kind: 'set', value: 1, time: 0 }, { kind: 'ramp', value: 4, time: 0.2 },
  ]);
  assert.deepEqual(filters[0]!.gain.events, [
    { kind: 'set', value: 0, time: 0 }, { kind: 'set', value: 0, time: 0 },
    { kind: 'ramp', value: 12, time: 0.2 }, { kind: 'ramp', value: -12, time: 0.4 },
  ]);
});

test('preview and offline rendering share the EQ gain schedule', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk);
  const gain: Envelope = [{ timeSeconds: 0.1, value: 6 }, { timeSeconds: 0.3, value: -6 }];
  const stored = await setEnvelopes(sdk, saved, { gain });
  const offline = await renderGraph(sdk, stored);
  assert.ok(offline.result.ok);

  let context: PreviewContext | undefined;
  class Capture extends PreviewContext {
    constructor() { super(); context = this; }
  }
  const original = globalThis.AudioContext;
  globalThis.AudioContext = Capture as unknown as typeof AudioContext;
  try {
    const started = await renderer.startPreview({ render: { graph: stored, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }, gain: 1 });
    assert.ok(started.ok);
    assert.deepEqual(context!.filters[0]!.gain.events.map(event => [event.kind, event.value]), [
      ['set', 0], ['set', 6], ['ramp', -6],
    ]);
    started.value.stop();
    for (const source of context!.sources) source.onended?.();
    await started.value.finished;
  } finally {
    globalThis.AudioContext = original;
  }
});

test('Core rejects EQ frequency, Q and gain outside their ranges', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk);
  const cases: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'frequency', value: 25000 },
    { parameterId: 'frequency', value: 10 },
    { parameterId: 'q', value: 0 },
    { parameterId: 'q', value: 40 },
    { parameterId: 'gain', value: 30 },
    { parameterId: 'gain', value: -30 },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-eq-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'eq', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, saved.revision);
  assert.deepEqual(current.nodes.find(node => node.id === 'eq')?.parameters, { frequency: 1000, q: 1, gain: 0 });
});

test('the renderer rejects an EQ node without a gain parameter', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk);
  const missing = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'eq' ? { ...node, parameters: { frequency: 1000, q: 1 } } : node),
  };
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const result = await renderer.render({ graph: missing, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});