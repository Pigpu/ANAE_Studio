import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { createWebAudioPreview, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type {
  EngineCommand, GraphOperation, NodeDefinition, NodeInstance, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.fm', version: '0.1.0', description: 'Two-operator FM',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Carrier frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true },
      { id: 'ratio', description: 'Modulator-to-carrier ratio', unit: 'ratio', minimum: 0.25, maximum: 12, default: 2, automatable: false },
      { id: 'depth', description: 'FM depth as modulation index', unit: 'ratio', minimum: 0, maximum: 10, default: 2, automatable: false },
    ],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'fm-test';

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  readonly connections: Array<FakeNode | Parameter> = [];
  onended: (() => void) | null = null;
  starts = 0;
  stops = 0;
  connect(other: FakeNode | Parameter) { this.connections.push(other); return other; }
  disconnect() {}
  start() { this.starts += 1; }
  stop() { this.stops += 1; }
}
class FakeOscillator extends FakeNode {
  type: OscillatorType = 'sine';
  readonly frequency = new Parameter();
}
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class FakeBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly data: Float32Array;
  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }
  getChannelData() { return this.data; }
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames;
    this.sampleRate = sampleRate;
  }
  createOscillator() { const node = new FakeOscillator(); this.oscillators.push(node); return node; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    const buffer = new FakeBuffer(length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
class PreviewContext {
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly sampleRate = 48000;
  state = 'running';
  currentTime = 0;
  async resume() {}
  createOscillator() { const node = new FakeOscillator(); this.oscillators.push(node); return node; }
  createGain() { return new FakeGain(); }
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
function fmNode(parameters: NodeInstance['parameters'], envelopes?: NodeInstance['envelopes']): NodeInstance {
  return {
    id: 'fm', moduleId: 'anae.fm', moduleVersion: '0.1.0', layerId: 'main',
    parameters, ...(envelopes === undefined ? {} : { envelopes }),
  };
}
function fmGraph(parameters: NodeInstance['parameters'], envelopes?: NodeInstance['envelopes']): SoundGraph {
  return {
    ...emptyGraph(),
    nodes: [fmNode(parameters, envelopes)],
    output: { nodeId: 'fm', portId: 'audioOut' },
  };
}
function harness() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  const blobs: Blob[] = [];
  const renderer = createWebAudioRenderer(blob => { blobs.push(blob); return 'wav'; });
  return { core, sdk: createPreviewEngine(core, renderer), renderer, blobs };
}

async function renderGraph(graph: SoundGraph, sampleRateHz = 48000) {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, rate: number) { super(channels, frames, rate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const blobs: Blob[] = [];
    const renderer = createWebAudioRenderer(blob => { blobs.push(blob); return 'wav'; });
    const result = await renderer.render({ graph, durationSeconds: 0.5, sampleRateHz, channels: 1 });
    return { result, context: context!, blobs };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

function deviationGain(context: OfflineContext, carrier: FakeOscillator): FakeGain {
  const gain = context.gains.find(candidate => candidate.connections.includes(carrier.frequency));
  assert.ok(gain);
  return gain;
}

test('the SDK lists and describes the FM module with its three parameters', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.fm' && module.version === '0.1.0'));
  const described = valueOf(await sdk.describeModule('anae.fm', '0.1.0'));
  assert.deepEqual(described.inputs, []);
  assert.deepEqual(described.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  assert.deepEqual(described.parameters.map(parameter => parameter.id), ['frequency', 'ratio', 'depth']);
  assert.deepEqual(described.parameters.map(parameter => parameter.unit), ['Hz', 'ratio', 'ratio']);
  assert.deepEqual(described.parameters.map(parameter => parameter.minimum), [20, 0.25, 0]);
  assert.deepEqual(described.parameters.map(parameter => parameter.maximum), [8000, 12, 10]);
});

test('depth zero builds only the plain sine carrier', async () => {
  const { result, context } = await renderGraph(fmGraph({ frequency: 440, ratio: 2, depth: 0 }));
  assert.ok(result.ok);
  assert.equal(context.oscillators.length, 1);
  const carrier = context.oscillators[0]!;
  assert.equal(carrier.type, 'sine');
  assert.deepEqual(carrier.frequency.events, [{ kind: 'set', value: 440, time: 0 }]);
  assert.equal(context.gains.some(gain => gain.connections.includes(carrier.frequency)), false);
});

test('positive depth scales deviation by index, ratio and carrier frequency', async () => {
  const { result, context } = await renderGraph(fmGraph({ frequency: 440, ratio: 2, depth: 2 }));
  assert.ok(result.ok);
  const modGain = deviationGain(context, context.oscillators[0]!);
  assert.deepEqual(modGain.gain.events, [{ kind: 'set', value: 1760, time: 0 }]);
  const modulator = context.oscillators[1]!;
  assert.deepEqual(modulator.frequency.events, [{ kind: 'set', value: 880, time: 0 }]);
});

test('a carrier envelope scales the modulator frequency and deviation together', async () => {
  const { result, context } = await renderGraph(fmGraph(
    { frequency: 440, ratio: 3, depth: 1.5 },
    { frequency: [{ timeSeconds: 0, value: 440 }, { timeSeconds: 0.5, value: 880 }] },
  ));
  assert.ok(result.ok);
  const carrier = context.oscillators[0]!;
  const modulator = context.oscillators[1]!;
  const modGain = deviationGain(context, carrier);
  assert.deepEqual(carrier.frequency.events, [
    { kind: 'set', value: 440, time: 0 },
    { kind: 'set', value: 440, time: 0 },
    { kind: 'ramp', value: 880, time: 0.5 },
  ]);
  assert.deepEqual(modulator.frequency.events, [
    { kind: 'set', value: 1320, time: 0 },
    { kind: 'set', value: 1320, time: 0 },
    { kind: 'ramp', value: 2640, time: 0.5 },
  ]);
  assert.deepEqual(modGain.gain.events, [
    { kind: 'set', value: 1980, time: 0 },
    { kind: 'set', value: 1980, time: 0 },
    { kind: 'ramp', value: 3960, time: 0.5 },
  ]);
});

test('the renderer rejects missing or out-of-range FM values', async () => {
  const cases: Array<Record<string, number>> = [
    { ratio: 2, depth: 2 },
    { frequency: 9000, ratio: 2, depth: 2 },
    { frequency: 440, ratio: 0, depth: 2 },
    { frequency: 440, ratio: 13, depth: 2 },
    { frequency: 440, ratio: 2, depth: -0.1 },
    { frequency: 440, ratio: 2, depth: 10.1 },
  ];
  for (const parameters of cases) {
    const { result } = await renderGraph(fmGraph(parameters));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_GRAPH');
  }
});

test('Core rejects FM edits outside the declared ranges', async () => {
  const { sdk } = harness();
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: fmNode({ frequency: 440, ratio: 2, depth: 2 }) },
    { type: 'output.set', output: { nodeId: 'fm', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'add-fm', graphId, expectedRevision: 0, operations,
  };
  const saved = valueOf(await sdk.apply(command));
  const bad: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'frequency', value: 9000 },
    { parameterId: 'ratio', value: 0.1 },
    { parameterId: 'depth', value: 11 },
  ];
  for (const [index, item] of bad.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-fm-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'fm', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, saved.revision);
  assert.deepEqual(current.nodes.find(node => node.id === 'fm')?.parameters, { frequency: 440, ratio: 2, depth: 2 });
});

test('FM renders at both supported sample rates', async () => {
  for (const rate of [44100, 48000]) {
    const { result, blobs, context } = await renderGraph(fmGraph({ frequency: 440, ratio: 2, depth: 2 }), rate);
    assert.ok(result.ok);
    assert.equal(context.sampleRate, rate);
    assert.equal(context.oscillators.length, 2);
    assert.equal(blobs.length, 1);
    assert.equal(blobs[0]!.size, 44 + Math.round(0.5 * rate) * 2);
  }
});

test('stopping a preview stops both FM oscillators', async () => {
  const original = globalThis.AudioContext;
  const contexts: PreviewContext[] = [];
  class Capture extends PreviewContext {
    constructor() { super(); contexts.push(this); }
  }
  globalThis.AudioContext = Capture as unknown as typeof AudioContext;
  try {
    const preview = createWebAudioPreview();
    const started = await preview.startPreview({
      render: { graph: fmGraph({ frequency: 440, ratio: 2, depth: 2 }), durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 },
      gain: 1,
    });
    assert.ok(started.ok);
    const context = contexts[0]!;
    assert.equal(context.oscillators.length, 2);
    started.value.stop();
    assert.ok(context.oscillators.every(oscillator => oscillator.stops > 0));
  } finally {
    globalThis.AudioContext = original;
  }
});