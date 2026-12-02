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
    id: 'anae.lowpass', version: '0.1.0', description: 'Low-pass filter',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Cutoff frequency', unit: 'Hz', minimum: 20, maximum: 20000, default: 1000, automatable: true },
      { id: 'resonance', description: 'Resonance', unit: 'dB', minimum: -40, maximum: 40, default: 0, automatable: true },
    ],
  },
  {
    id: 'anae.highpass', version: '0.1.0', description: 'High-pass filter',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Cutoff frequency', unit: 'Hz', minimum: 20, maximum: 20000, default: 1000, automatable: true },
      { id: 'resonance', description: 'Resonance', unit: 'dB', minimum: -40, maximum: 40, default: 0, automatable: true },
    ],
  },
  {
    id: 'anae.bandpass', version: '0.1.0', description: 'Band-pass filter',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Center frequency', unit: 'Hz', minimum: 20, maximum: 20000, default: 1000, automatable: true },
      { id: 'q', description: 'Q', unit: 'ratio', minimum: 0.1, maximum: 20, default: 1, automatable: true },
    ],
  },
  {
    id: 'anae.notch', version: '0.1.0', description: 'Notch filter',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Center frequency', unit: 'Hz', minimum: 20, maximum: 20000, default: 1000, automatable: true },
      { id: 'q', description: 'Q', unit: 'ratio', minimum: 0.1, maximum: 20, default: 1, automatable: true },
    ],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'filter-envelope-test';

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
  return { sdk: createPreviewEngine(core, renderer), renderer };
}

async function addChain(
  sdk: ReturnType<typeof harness>['sdk'], moduleId: string, parameters: Readonly<Record<string, number>>,
): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} } },
    { type: 'node.add', node: { id: 'filter', moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters } },
    { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } } },
    { type: 'connection.add', connection: { id: 'noise-filter', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'filter', portId: 'audioIn' } } },
    { type: 'connection.add', connection: { id: 'filter-amp', from: { nodeId: 'filter', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: `build-${moduleId.split('.')[1]}`, graphId, expectedRevision: 0, operations,
  };
  return valueOf(await sdk.apply(command));
}

async function setEnvelopes(
  sdk: ReturnType<typeof harness>['sdk'], graph: SoundGraph,
  envelopes: Readonly<Record<string, Envelope>>, commandId = 'set-filter-envelopes',
): Promise<SoundGraph> {
  const operations = Object.entries(envelopes).map(([parameterId, points]) => (
    { type: 'envelope.set' as const, nodeId: 'filter', parameterId, points }
  ));
  return valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId, graphId, expectedRevision: graph.revision,
    operations: operations as unknown as [GraphOperation, ...GraphOperation[]],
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

test('the SDK stores filter envelopes and rendering schedules frequency and resonance', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 'anae.lowpass', { frequency: 1000, resonance: 0 });
  const frequency: Envelope = [
    { timeSeconds: 0.1, value: 800 }, { timeSeconds: 0.2, value: 400 }, { timeSeconds: 0.4, value: 200 },
  ];
  const resonance: Envelope = [
    { timeSeconds: 0, value: 0 }, { timeSeconds: 0.2, value: 12 }, { timeSeconds: 0.4, value: 0 },
  ];
  const stored = await setEnvelopes(sdk, saved, { frequency, resonance });
  assert.deepEqual(stored.nodes.find(node => node.id === 'filter')?.envelopes, { frequency, resonance });

  const { result, filters } = await renderGraph(sdk, stored);
  assert.ok(result.ok);
  assert.equal(filters.length, 1);
  const filter = filters[0]!;
  assert.equal(filter.type, 'lowpass');
  assert.deepEqual(filter.frequency.events, [
    { kind: 'set', value: 1000, time: 0 },
    { kind: 'set', value: 800, time: 0.1 },
    { kind: 'ramp', value: 400, time: 0.2 },
    { kind: 'ramp', value: 200, time: 0.4 },
  ]);
  assert.deepEqual(filter.Q.events, [
    { kind: 'set', value: 0, time: 0 },
    { kind: 'set', value: 0, time: 0 },
    { kind: 'ramp', value: 12, time: 0.2 },
    { kind: 'ramp', value: 0, time: 0.4 },
  ]);
});

test('high-pass resonance stays in dB and band-pass and notch Q stay linear', async () => {
  const cases = [
    { moduleId: 'anae.highpass', parameters: { frequency: 1000, resonance: 0 }, parameterId: 'resonance', envelope: [{ timeSeconds: 0, value: -20 }, { timeSeconds: 0.2, value: 20 }, { timeSeconds: 0.4, value: -10 }] },
    { moduleId: 'anae.bandpass', parameters: { frequency: 1000, q: 1 }, parameterId: 'q', envelope: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.2, value: 5 }, { timeSeconds: 0.4, value: 2 }] },
    { moduleId: 'anae.notch', parameters: { frequency: 1000, q: 2 }, parameterId: 'q', envelope: [{ timeSeconds: 0.1, value: 2 }, { timeSeconds: 0.3, value: 10 }] },
  ] as const;
  for (const item of cases) {
    const { sdk } = harness();
    const saved = await addChain(sdk, item.moduleId, item.parameters);
    const stored = await setEnvelopes(sdk, saved, { [item.parameterId]: [...item.envelope] as unknown as Envelope });
    const { result, filters } = await renderGraph(sdk, stored);
    assert.ok(result.ok);
    assert.deepEqual(filters[0]!.Q.events, item.parameterId === 'resonance' ? [
      { kind: 'set', value: 0, time: 0 },
      { kind: 'set', value: -20, time: 0 },
      { kind: 'ramp', value: 20, time: 0.2 },
      { kind: 'ramp', value: -10, time: 0.4 },
    ] : item.parameterId === 'q' && item.moduleId === 'anae.bandpass' ? [
      { kind: 'set', value: 1, time: 0 },
      { kind: 'set', value: 0.5, time: 0 },
      { kind: 'ramp', value: 5, time: 0.2 },
      { kind: 'ramp', value: 2, time: 0.4 },
    ] : [
      { kind: 'set', value: 2, time: 0 },
      { kind: 'set', value: 2, time: 0.1 },
      { kind: 'ramp', value: 10, time: 0.3 },
    ]);
  }
});

test('a filter without an envelope schedules only its base values', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 'anae.bandpass', { frequency: 1500, q: 3 });
  const { result, filters } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.deepEqual(filters[0]!.frequency.events, [{ kind: 'set', value: 1500, time: 0 }]);
  assert.deepEqual(filters[0]!.Q.events, [{ kind: 'set', value: 3, time: 0 }]);
});

test('preview and offline rendering schedule the same filter envelope values', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, 'anae.lowpass', { frequency: 1000, resonance: 0 });
  const frequency: Envelope = [{ timeSeconds: 0.1, value: 800 }, { timeSeconds: 0.3, value: 200 }];
  const stored = await setEnvelopes(sdk, saved, { frequency });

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
    const preview = context!.filters[0]!;
    assert.deepEqual(preview.frequency.events.map(event => [event.kind, event.value]), [
      ['set', 1000], ['set', 800], ['ramp', 200],
    ]);
    assert.deepEqual(preview.frequency.events.map(event => event.time), offline.filters[0]!.frequency.events.map(event => event.time + 0.008));
    started.value.stop();
    for (const source of context!.sources) source.onended?.();
    await started.value.finished;
  } finally {
    globalThis.AudioContext = original;
  }
});

test('Core rejects filter envelopes outside the parameter range or out of order', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 'anae.lowpass', { frequency: 1000, resonance: 0 });
  const cases: Array<{ parameterId: string; points: Envelope }> = [
    { parameterId: 'frequency', points: [{ timeSeconds: 0, value: 25000 }] },
    { parameterId: 'frequency', points: [{ timeSeconds: 0.2, value: 500 }, { timeSeconds: 0.1, value: 200 }] },
    { parameterId: 'resonance', points: [{ timeSeconds: 0, value: 41 }] },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-envelope-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'envelope.set', nodeId: 'filter', parameterId: item.parameterId, points: item.points }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const bandpassCase = harness();
  const bandpass = await addChain(bandpassCase.sdk, 'anae.bandpass', { frequency: 1000, q: 1 });
  const tooMuchQ = await bandpassCase.sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'bad-q-envelope', graphId,
    expectedRevision: bandpass.revision,
    operations: [{ type: 'envelope.set', nodeId: 'filter', parameterId: 'q', points: [{ timeSeconds: 0, value: 50 }] }],
  });
  assert.equal(!tooMuchQ.ok && tooMuchQ.error.code, 'INVALID_GRAPH');

  const current = valueOf(await bandpassCase.sdk.readGraph(graphId));
  assert.equal(current.revision, bandpass.revision);
  assert.equal(current.nodes.find(node => node.id === 'filter')?.envelopes, undefined);
});