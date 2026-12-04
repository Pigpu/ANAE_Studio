import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import {
  analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer,
} from '../../packages/renderer-webaudio/src/index.ts';
import { planExportDuration } from '../../apps/anae-editor/src/export-duration.ts';
import type {
  EngineCommand, GraphOperation, NodeDefinition, NodeInstance, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.white-noise', version: '0.1.0', description: 'Seeded white noise',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.8, automatable: true }],
  },
  {
    id: 'anae.modal-resonator', version: '0.1.0', description: 'Modal resonator',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Fundamental resonance', unit: 'Hz', minimum: 40, maximum: 2000, default: 440, automatable: false },
      { id: 'decay', description: 'Decay T60', unit: 's', minimum: 0.05, maximum: 1.2, default: 0.6, automatable: false },
      { id: 'gain', description: 'Output gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.8, automatable: false },
    ],
  },
];

const graphId = 'modal-test';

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
  start() {}
  stop() {}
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
class FakeConvolver extends FakeNode {
  buffer: FakeBuffer | null = null;
  normalize = true;
}
class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly convolvers: FakeConvolver[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames;
    this.sampleRate = sampleRate;
  }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createConvolver() { const node = new FakeConvolver(); this.convolvers.push(node); return node; }
  createBufferSource() { return new FakeBufferSource(); }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    const buffer = new FakeBuffer(length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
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
function modalNode(parameters: NodeInstance['parameters']): NodeInstance {
  return { id: 'modal', moduleId: 'anae.modal-resonator', moduleVersion: '0.1.0', layerId: 'main', parameters };
}
function clickGraph(parameters: NodeInstance['parameters'], excitationSeconds = 0.02, level = 0.8): SoundGraph {
  return {
    ...emptyGraph(),
    nodes: [
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: level },
        envelopes: { gain: [{ timeSeconds: 0, value: level }, { timeSeconds: excitationSeconds, value: 0 }] },
      },
      modalNode(parameters),
    ],
    connections: [
      { id: 'noise-amp', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-modal', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'modal', portId: 'audioIn' } },
    ],
    output: { nodeId: 'modal', portId: 'audioOut' },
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
    const result = await renderer.render({ graph, durationSeconds: 1, sampleRateHz, channels: 1 });
    return { result, context: context!, blobs };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}
function magnitudeAt(data: Float32Array, sampleRate: number, frequency: number): number {
  let real = 0;
  let imaginary = 0;
  for (let index = 0; index < data.length; index += 1) {
    const phase = (2 * Math.PI * frequency * index) / sampleRate;
    real += data[index]! * Math.cos(phase);
    imaginary -= data[index]! * Math.sin(phase);
  }
  return Math.hypot(real, imaginary);
}
function segmentEnergy(data: Float32Array, start: number, end: number): number {
  let energy = 0;
  for (let index = start; index < end; index += 1) energy += data[index]! * data[index]!;
  return energy;
}

test('the SDK lists and describes the modal resonator parameters', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.modal-resonator' && module.version === '0.1.0'));
  const described = valueOf(await sdk.describeModule('anae.modal-resonator', '0.1.0'));
  assert.deepEqual(described.inputs, [{ id: 'audioIn', kind: 'audio' }]);
  assert.deepEqual(described.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  assert.deepEqual(described.parameters.map(parameter => parameter.id), ['frequency', 'decay', 'gain']);
  assert.deepEqual(described.parameters.map(parameter => parameter.unit), ['Hz', 's', 'linear']);
  assert.deepEqual(described.parameters.map(parameter => parameter.minimum), [40, 0.05, 0]);
  assert.deepEqual(described.parameters.map(parameter => parameter.maximum), [2000, 1.2, 1]);
});

test('a short excitation builds a finite modal impulse response that decays', async () => {
  const { result, context } = await renderGraph(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }));
  assert.ok(result.ok);
  assert.equal(context.convolvers.length, 1);
  const convolver = context.convolvers[0]!;
  assert.equal(convolver.normalize, false);
  assert.ok(convolver.buffer !== null);
  assert.equal(convolver.buffer.sampleRate, 48000);
  assert.equal(convolver.buffer.length, 43200);
  const data = convolver.buffer.data;
  assert.ok([...data].every(Number.isFinite));
  const peak = Math.max(...[...data].map(Math.abs));
  assert.ok(peak > 0.02 && peak < 0.08, String(peak));
  const energy = data.reduce((sum, sample) => sum + sample * sample, 0);
  assert.ok(Math.abs(energy - 1) < 1e-6, String(energy));
  const head = segmentEnergy(data, 0, Math.floor(data.length * 0.1));
  const tail = segmentEnergy(data, Math.floor(data.length * 0.9), data.length);
  assert.ok(tail < head / 100_000, `${head} vs ${tail}`);
});

test('a seeded noise burst excites a finite metallic ring without a gain envelope', async () => {
  const reference = clickGraph({ frequency: 850, decay: 0.4, gain: 0.8 });
  const [noise, , modal] = reference.nodes;
  const graph: SoundGraph = {
    ...reference,
    nodes: [{ ...noise!, moduleId: 'anae.noise-burst', parameters: { duration: 0.018 } }, modal!],
    connections: [{ id: 'burst-modal', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'modal', portId: 'audioIn' } }],
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 0.418 });
  assert.deepEqual(planExportDuration(analyzeExportDuration(graph, undefined, 48000)), { mode: 'auto', seconds: 0.418 });
  const first = await renderGraph(graph);
  const second = await renderGraph(graph);
  assert.ok(first.result.ok && second.result.ok);
  const burst = first.context.buffers.find(buffer => buffer.length === 864);
  assert.ok(burst);
  assert.equal(burst.data.at(-1), 0);
  assert.ok(segmentEnergy(burst.data, 0, 96) > 50 * segmentEnergy(burst.data, 768, 864));
  assert.deepEqual(burst.data, second.context.buffers.find(buffer => buffer.length === 864)?.data);
});

test('the impulse response peaks at the fundamental and inharmonic modes', async () => {
  const { result, context } = await renderGraph(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }));
  assert.ok(result.ok);
  const data = context.convolvers[0]!.buffer!.data;
  const fundamental = magnitudeAt(data, 48000, 440);
  const between = magnitudeAt(data, 48000, 528);
  const second = magnitudeAt(data, 48000, 440 * 2.756);
  const secondBetween = magnitudeAt(data, 48000, 1100);
  assert.ok(fundamental > between * 2, `${fundamental} vs ${between}`);
  assert.ok(second > secondBetween * 2, `${second} vs ${secondBetween}`);
});

test('two settings give different resonance frequencies and tail lengths', async () => {
  const first = await renderGraph(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }));
  const second = await renderGraph(clickGraph({ frequency: 660, decay: 0.35, gain: 0.8 }));
  assert.ok(first.result.ok && second.result.ok);
  const firstData = first.context.convolvers[0]!.buffer!.data;
  const secondData = second.context.convolvers[0]!.buffer!.data;
  assert.equal(firstData.length, 43200);
  assert.equal(secondData.length, 16800);
  assert.ok(magnitudeAt(firstData, 48000, 440) > magnitudeAt(firstData, 48000, 660) * 2);
  assert.ok(magnitudeAt(secondData, 48000, 660) > magnitudeAt(secondData, 48000, 440) * 2);
  assert.deepEqual(valueOf(analyzeGraphDuration(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }))), { kind: 'finite', seconds: 0.92 });
  assert.deepEqual(valueOf(analyzeGraphDuration(clickGraph({ frequency: 660, decay: 0.35, gain: 0.8 }))), { kind: 'finite', seconds: 0.37 });
});

test('automatic export duration includes the modal tail', () => {
  const graph = clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 });
  const plan = planExportDuration(analyzeExportDuration(graph, undefined, 48000), 48000);
  assert.deepEqual(plan, { mode: 'auto', seconds: 0.92 });
  const short = planExportDuration(analyzeExportDuration(clickGraph({ frequency: 660, decay: 0.35, gain: 0.8 }), undefined, 48000), 48000);
  assert.deepEqual(short, { mode: 'auto', seconds: 0.37 });
});

test('silent input and zero gain produce a silent finite graph', async () => {
  const silent = clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }, 0.02, 0);
  assert.deepEqual(valueOf(analyzeGraphDuration(silent)), { kind: 'finite', seconds: 0 });
  const muted = clickGraph({ frequency: 440, decay: 0.9, gain: 0 });
  assert.deepEqual(valueOf(analyzeGraphDuration(muted)), { kind: 'finite', seconds: 0 });
  const rendered = await renderGraph(silent);
  assert.ok(rendered.result.ok);
  assert.equal(rendered.context.convolvers.length, 1);
});

test('the renderer rejects missing or out-of-range modal values', async () => {
  const cases: Array<Record<string, number>> = [
    { decay: 0.9, gain: 0.8 },
    { frequency: 0, decay: 0.9, gain: 0.8 },
    { frequency: 2001, decay: 0.9, gain: 0.8 },
    { frequency: 440, decay: 0.01, gain: 0.8 },
    { frequency: 440, decay: 1.3, gain: 0.8 },
    { frequency: 440, decay: 0.9, gain: -0.1 },
    { frequency: 440, decay: 0.9, gain: 1.1 },
  ];
  for (const parameters of cases) {
    const { result } = await renderGraph(clickGraph(parameters));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_GRAPH');
  }
});

test('Core rejects modal edits outside the declared ranges', async () => {
  const { sdk } = harness();
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} } },
    { type: 'node.add', node: modalNode({ frequency: 440, decay: 0.9, gain: 0.8 }) },
    { type: 'connection.add', connection: { id: 'noise-modal', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'modal', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'modal', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'add-modal', graphId, expectedRevision: 0, operations,
  };
  const saved = valueOf(await sdk.apply(command));
  const bad: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'frequency', value: 39 },
    { parameterId: 'decay', value: 0 },
    { parameterId: 'gain', value: 2 },
  ];
  for (const [index, item] of bad.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-modal-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'modal', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_GRAPH');
  }
});

test('modal rendering follows the requested sample rate', async () => {
  for (const rate of [44100, 48000]) {
    const { result, context, blobs } = await renderGraph(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }), rate);
    assert.ok(result.ok);
    assert.equal(context.convolvers[0]!.buffer!.sampleRate, rate);
    assert.equal(context.convolvers[0]!.buffer!.length, Math.ceil(0.9 * rate));
    assert.equal(blobs[0]!.size, 44 + rate * 2);
    assert.deepEqual(valueOf(analyzeGraphDuration(clickGraph({ frequency: 440, decay: 0.9, gain: 0.8 }))), { kind: 'finite', seconds: 0.92 });
  }
});
