import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer, type DecodedSample } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sample-player', version: '0.1.0', description: 'Sample player',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'sampleId', description: 'Sample handle', unit: 'unitless', minimum: 1, maximum: 2147483647, default: 1, automatable: false }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
  {
    id: 'anae.reverb', version: '0.1.0', description: 'Reverb',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'tailSeconds', description: 'Tail', unit: 's', minimum: 0.2, maximum: 3, default: 1, automatable: false },
      { id: 'wet', description: 'Wet', unit: 'ratio', minimum: 0, maximum: 1, default: 0.3, automatable: false },
    ],
  },
];

const graphId = 'sample-test';
const sample: DecodedSample = {
  sampleRate: 44100,
  durationSeconds: 0.5,
  channels: [new Float32Array(22050).fill(0.25), new Float32Array(22050).fill(-0.25)],
};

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
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class FakeBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly channels: Float32Array[];
  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels; this.length = length; this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  copyToChannel(data: Float32Array, index: number) { this.channels[index]!.set(data.subarray(0, this.length)); }
}
class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly sources: FakeSource[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createBufferSource() { const node = new FakeSource(); this.sources.push(node); return node; }
  createBuffer(channels: number, length: number, sampleRate: number) { const buffer = new FakeBuffer(channels, length, sampleRate); this.buffers.push(buffer); return buffer; }
  createConvolver() { return { normalize: true, buffer: null as unknown, connect: () => undefined, disconnect: () => undefined }; }
  async startRendering() { return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) }; }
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
function harness(available: Map<number, DecodedSample>) {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  const renderer = createWebAudioRenderer(() => 'wav', undefined, handle => available.get(handle));
  return { sdk: createPreviewEngine(core, renderer), renderer };
}
const player = (handle: number) => ({ id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: handle } });

test('a sample player plays the decoded asset through the gain chain', async () => {
  const available = new Map<number, DecodedSample>([[7, sample]]);
  const { sdk } = harness(available);
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: player(7) },
    { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } } },
    { type: 'connection.add', connection: { id: 'a', from: { nodeId: 'sample', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } },
  ];
  const command: EngineCommand = { schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations };
  const saved = valueOf(await sdk.apply(command));
  // The sample's own duration ends the file.
  assert.deepEqual(valueOf(analyzeGraphDuration(saved, undefined, handle => available.get(handle))), { kind: 'finite', seconds: 0.5 });
  assert.deepEqual(valueOf(analyzeExportDuration(saved, undefined, 48000, handle => available.get(handle))), { kind: 'finite', seconds: 0.5 });

  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, rate: number) { super(channels, frames, rate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await (createWebAudioRenderer(() => 'wav', undefined, handle => available.get(handle))).render({
      graph: saved, durationSeconds: 0.5, sampleRateHz: 48000, channels: 2,
    });
    assert.ok(result.ok);
    assert.equal(context!.sources.length, 1);
    const buffer = context!.sources[0]!.buffer!;
    assert.equal(buffer.numberOfChannels, 2, 'both decoded channels reach the context');
    assert.equal(buffer.length, 22050);
    assert.equal(buffer.sampleRate, 44100);
    // The channel data is copied, not referenced.
    assert.equal(buffer.channels[0]![0], 0.25);
    assert.equal(buffer.channels[1]![0], -0.25);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('a missing sample is reported instead of rendering silence', async () => {
  const available = new Map<number, DecodedSample>();
  const { sdk, renderer } = harness(available);
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: player(9) },
    { type: 'output.set', output: { nodeId: 'sample', portId: 'audioOut' } },
  ];
  const command: EngineCommand = { schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations };
  const saved = valueOf(await sdk.apply(command));
  const analysis = analyzeGraphDuration(saved, undefined, handle => available.get(handle));
  assert.equal(analysis.ok, false);
  if (!analysis.ok) assert.match(analysis.error.message, /Sample 9 is missing/);
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const rendered = await renderer.render({ graph: saved, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, false);
    if (!rendered.ok) assert.match(rendered.error.message, /missing/);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('the sample player refuses a missing or non-integer handle', async () => {
  const available = new Map<number, DecodedSample>([[1, sample]]);
  const { sdk } = harness(available);
  // The Core stores any value in range; the renderer is the one that insists on
  // a positive integer handle.
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: player(1) },
    { type: 'output.set', output: { nodeId: 'sample', portId: 'audioOut' } },
  ];
  const command: EngineCommand = { schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations };
  const saved = valueOf(await sdk.apply(command));
  for (const handle of [0, 2.5]) {
    const broken: SoundGraph = {
      ...saved,
      nodes: saved.nodes.map(node => node.id === 'sample' ? { ...node, parameters: { sampleId: handle } } : node),
    };
    const result = analyzeGraphDuration(broken, undefined, value => available.get(value));
    assert.equal(result.ok, false, `handle ${handle} should be refused`);
  }
  // Out-of-range values are refused by the Core before they reach the renderer.
  const rejected = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'bad', graphId,
    expectedRevision: saved.revision, operations: [{ type: 'parameter.set', nodeId: 'sample', parameterId: 'sampleId', value: 0 }],
  });
  assert.equal(rejected.ok, false);
});

test('a sample through a reverb keeps the tail in the export length', () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      player(3),
      { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds: 0.5, wet: 0.5 } },
    ],
    connections: [{ id: 'a', from: { nodeId: 'sample', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'verb', portId: 'audioOut' },
  };
  const available = new Map<number, DecodedSample>([[3, sample]]);
  assert.deepEqual(valueOf(analyzeGraphDuration(graph, undefined, handle => available.get(handle))), { kind: 'finite', seconds: 1 });
});