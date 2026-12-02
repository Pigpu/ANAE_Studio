import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { encodePcm16 } from '../../packages/renderer-webaudio/src/wav.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { analyzeGraphDuration } from '../../packages/renderer-webaudio/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.pan', version: '0.1.0', description: 'Stereo pan',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'pan', description: 'Pan', unit: 'ratio', minimum: -1, maximum: 1, default: 0, automatable: false }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'stereo-test';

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
class FakeOscillator extends FakeNode { readonly frequency = new Parameter(); }
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class FakePanner extends FakeNode { readonly pan = new Parameter(); }
class OfflineContext {
  readonly destination = new FakeNode();
  readonly channels: number;
  readonly sampleRate: number;
  readonly frames: number;
  readonly panners: FakePanner[] = [];
  constructor(channels: number, frames: number, sampleRate: number) { this.channels = channels; this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
  createGain() { return new FakeGain(); }
  createStereoPanner() { const node = new FakePanner(); this.panners.push(node); return node; }
  async startRendering() {
    const channels = Array.from({ length: this.channels }, () => new Float32Array(this.frames));
    return { sampleRate: this.sampleRate, numberOfChannels: this.channels, getChannelData: (index: number) => channels[index]! };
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
function harness() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  return createPreviewEngine(core, createWebAudioRenderer(() => 'wav'));
}
function panGraph(pan: number): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan } },
    ],
    connections: [{ id: 'osc-pan', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'pan', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'pan', portId: 'audioOut' },
  };
}

test('the pan module exposes its range and the core stores the value', async () => {
  const sdk = harness();
  const listed = valueOf(await sdk.listModules());
  const pan = listed.find(module => module.id === 'anae.pan');
  assert.ok(pan);
  assert.deepEqual(pan.parameters.map(parameter => [parameter.id, parameter.minimum, parameter.maximum, parameter.default]), [['pan', -1, 1, 0]]);
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    { type: 'node.add', node: { id: 'pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: -1 } } },
    { type: 'connection.add', connection: { id: 'osc-pan', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'pan', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'pan', portId: 'audioOut' } },
  ];
  const command: EngineCommand = { schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations };
  const saved = valueOf(await sdk.apply(command));
  assert.deepEqual(saved.nodes.find(node => node.id === 'pan')?.parameters, { pan: -1 });
  // Out of range values are refused.
  for (const value of [-1.5, 1.5]) {
    const rejected = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-${value}`, graphId,
      expectedRevision: saved.revision, operations: [{ type: 'parameter.set', nodeId: 'pan', parameterId: 'pan', value }],
    });
    assert.equal(rejected.ok, false);
  }
});

test('the renderer builds a stereo panner and asks for the requested channel count', async () => {
  const renderer = createWebAudioRenderer(() => 'wav');
  for (const channels of [1, 2] as const) {
    let context: OfflineContext | undefined;
    class Capture extends OfflineContext {
      constructor(count: number, frames: number, rate: number) { super(count, frames, rate); context = this; }
    }
    const original = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
    try {
      const result = await renderer.render({ graph: panGraph(-1), durationSeconds: 0.25, sampleRateHz: 48000, channels });
      assert.ok(result.ok);
      assert.equal(context!.channels, channels);
      assert.equal(context!.panners.length, 1);
      assert.deepEqual(context!.panners[0]!.pan.events, [{ kind: 'set', value: -1, time: 0 }]);
    } finally {
      globalThis.OfflineAudioContext = original;
    }
  }
  // Three channels are outside the supported surface.
  const invalid = await renderer.render({ graph: panGraph(0), durationSeconds: 0.25, sampleRateHz: 48000, channels: 3 as never });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.error.code, 'UNSUPPORTED_CAPABILITY');
});

test('WAV files carry the right channel count and interleaved order', async () => {
  // Mono keeps the old layout.
  const mono = encodePcm16([Float32Array.from([0.5, -0.5])], 48000);
  const monoView = new DataView(await mono.arrayBuffer());
  assert.equal(monoView.getUint16(22, true), 1, 'mono channel count');
  assert.equal(monoView.getUint16(32, true), 2, 'mono block align');
  assert.equal(monoView.getUint32(40, true), 4, 'mono data size');

  // Stereo interleaves left then right for every frame.
  const left = Float32Array.from([0.5, 0.25]);
  const right = Float32Array.from([-0.5, -0.25]);
  const stereo = encodePcm16([left, right], 48000);
  const view = new DataView(await stereo.arrayBuffer());
  assert.equal(view.getUint16(22, true), 2, 'stereo channel count');
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint16(32, true), 4, 'stereo block align');
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 8, 'two frames of two channels');
  const samples = [0, 1, 2, 3].map(index => view.getInt16(44 + index * 2, true));
  assert.deepEqual(samples, [16384, -16384, 8192, -8192]);
  // Mismatched channel lengths and unsupported counts are refused.
  assert.throws(() => encodePcm16([left, Float32Array.from([0])], 48000), /same frame count/);
  assert.throws(() => encodePcm16([], 48000), /mono and stereo/);
});

test('a pan node passes the timing through unchanged', () => {
  const gated = panGraph(0.5);
  assert.deepEqual(valueOf(analyzeGraphDuration(gated)), { kind: 'continuous' });
  const finite: SoundGraph = {
    ...gated,
    nodes: [
      ...gated.nodes,
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.3, value: 0 }] as never } },
    ],
    connections: [
      { id: 'osc-pan', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'pan', portId: 'audioIn' } },
      { id: 'pan-amp', from: { nodeId: 'pan', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    ],
    output: { nodeId: 'amp', portId: 'audioOut' },
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(finite)), { kind: 'finite', seconds: 0.3 });
});