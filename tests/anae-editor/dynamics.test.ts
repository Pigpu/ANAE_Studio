import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, NodeInstance, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.compressor', version: '0.1.0', description: 'Downward compressor',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'threshold', description: 'Threshold (dBFS)', unit: 'dB', minimum: -60, maximum: 0, default: -24, automatable: false },
      { id: 'ratio', description: 'Ratio', unit: 'ratio', minimum: 1, maximum: 20, default: 4, automatable: false },
    ],
  },
  {
    id: 'anae.limiter', version: '0.1.0', description: 'Brickwall sample limiter',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'ceiling', description: 'Peak ceiling (dBFS)', unit: 'dB', minimum: -24, maximum: 0, default: -1, automatable: false }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'dynamics-test';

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
class FakeCompressor extends FakeNode {
  readonly threshold = new Parameter();
  readonly ratio = new Parameter();
  readonly knee = new Parameter();
  readonly attack = new Parameter();
  readonly release = new Parameter();
}
class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly compressors: FakeCompressor[] = [];
  readonly shapers: FakeShaper[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
  createGain() { return new FakeGain(); }
  createDynamicsCompressor() { const node = new FakeCompressor(); this.compressors.push(node); return node; }
  createWaveShaper() { const node = new FakeShaper(); this.shapers.push(node); return node; }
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
function harness() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  const renderer = createWebAudioRenderer(() => 'wav');
  return { sdk: createPreviewEngine(core, renderer), renderer };
}
async function addChain(
  sdk: ReturnType<typeof harness>['sdk'],
  moduleId: string,
  parameters: Readonly<Record<string, number>>,
): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    {
      type: 'node.add', node: {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }] as never },
      },
    },
    { type: 'node.add', node: { id: 'fx', moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters } },
    { type: 'connection.add', connection: { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'connection.add', connection: { id: 'amp-fx', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'fx', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'fx', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: `build-${moduleId}`, graphId, expectedRevision: 0, operations,
  };
  return valueOf(await sdk.apply(command));
}
async function renderGraph(sdk: ReturnType<typeof harness>['sdk'], graph: SoundGraph, durationSeconds = 1, sampleRateHz = 48000) {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) { super(channels, frames, sampleRate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await sdk.render({ graph, durationSeconds, sampleRateHz, channels: 1 });
    return { result, context: context! };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the compressor schedules threshold, ratio and fixed timing parameters', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.compressor'));
  const saved = await addChain(sdk, 'anae.compressor', { threshold: -24, ratio: 4 });
  const { result, context } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(context.compressors.length, 1);
  const compressor = context.compressors[0]!;
  assert.deepEqual(compressor.threshold.events, [{ kind: 'set', value: -24, time: 0 }]);
  assert.deepEqual(compressor.ratio.events, [{ kind: 'set', value: 4, time: 0 }]);
  assert.deepEqual(compressor.knee.events, [{ kind: 'set', value: 0, time: 0 }]);
  assert.deepEqual(compressor.attack.events, [{ kind: 'set', value: 0.003, time: 0 }]);
  assert.deepEqual(compressor.release.events, [{ kind: 'set', value: 0.1, time: 0 }]);
});

test('the limiter adds a hard sample ceiling after the compressor', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 'anae.limiter', { ceiling: -6 });
  const { result, context } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(context.compressors.length, 1);
  assert.equal(context.shapers.length, 1);
  const compressor = context.compressors[0]!;
  assert.deepEqual(compressor.threshold.events, [{ kind: 'set', value: -6, time: 0 }]);
  assert.deepEqual(compressor.ratio.events, [{ kind: 'set', value: 20, time: 0 }]);
  assert.deepEqual(compressor.attack.events, [{ kind: 'set', value: 0.001, time: 0 }]);
  assert.deepEqual(compressor.release.events, [{ kind: 'set', value: 0.05, time: 0 }]);
  const shaper = context.shapers[0]!;
  assert.equal(shaper.curve?.length, 4096);
  assert.equal(shaper.oversample, 'none');
  const ceiling = 10 ** (-6 / 20);
  const maximum = Math.max(...[...shaper.curve!].map(Math.abs));
  assert.ok(Math.abs(maximum - ceiling) < 1e-6);
  const clipped = [...shaper.curve!].filter(value => Math.abs(Math.abs(value) - ceiling) < 1e-6).length;
  assert.ok(clipped > 1000);
});

test('compressor and limiter add their 6 ms pre-delay to the audible end', () => {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }] as never },
    },
    { id: 'comp', moduleId: 'anae.compressor', moduleVersion: '0.1.0', layerId: 'main', parameters: { threshold: -24, ratio: 4 } },
    { id: 'limit', moduleId: 'anae.limiter', moduleVersion: '0.1.0', layerId: 'main', parameters: { ceiling: -1 } },
  ];
  const connections = [
    { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    { id: 'amp-comp', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'comp', portId: 'audioIn' } },
    { id: 'comp-limit', from: { nodeId: 'comp', portId: 'audioOut' }, to: { nodeId: 'limit', portId: 'audioIn' } },
  ];
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [],
    output: { nodeId: 'limit', portId: 'audioOut' },
  };
  // Two dynamics stages at 6 ms each: the audible end moves from 0.25 to 0.262 s.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 0.262 });
  const compressorOnly: SoundGraph = { ...graph, output: { nodeId: 'comp', portId: 'audioOut' } };
  assert.deepEqual(valueOf(analyzeGraphDuration(compressorOnly)), { kind: 'finite', seconds: 0.256 });
  const bypass: SoundGraph = { ...graph, output: { nodeId: 'amp', portId: 'audioOut' } };
  assert.deepEqual(valueOf(analyzeGraphDuration(bypass)), { kind: 'finite', seconds: 0.25 });
  const continuous = {
    ...graph,
    nodes: nodes.map(node => {
      if (node.id !== 'amp') return node;
      const copy: NodeInstance = { ...node };
      delete copy.envelopes;
      return copy;
    }),
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(continuous)), { kind: 'continuous' });
});

test('silence stays at 0 s through a dynamics stage', () => {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.25, value: 0 }] as never },
    },
    { id: 'comp', moduleId: 'anae.compressor', moduleVersion: '0.1.0', layerId: 'main', parameters: { threshold: -24, ratio: 4 } },
  ];
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes,
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-comp', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'comp', portId: 'audioIn' } },
    ], timeline: [], output: { nodeId: 'comp', portId: 'audioOut' },
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 0 });
});

test('the export duration adds the pre-delay and one fade length', () => {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
      envelopes: { gain: [{ timeSeconds: 0.247, value: 0 }, { timeSeconds: 0.249, value: 0.25 }, { timeSeconds: 0.251, value: 0 }] as never },
    },
    { id: 'comp', moduleId: 'anae.compressor', moduleVersion: '0.1.0', layerId: 'main', parameters: { threshold: -24, ratio: 4 } },
    { id: 'limit', moduleId: 'anae.limiter', moduleVersion: '0.1.0', layerId: 'main', parameters: { ceiling: -6 } },
  ];
  const connections = [
    { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    { id: 'amp-comp', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'comp', portId: 'audioIn' } },
    { id: 'comp-limit', from: { nodeId: 'comp', portId: 'audioOut' }, to: { nodeId: 'limit', portId: 'audioIn' } },
  ];
  const graph = (output: SoundGraph['output']): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [], output,
  });
  // Audible end 0.257 s (0.251 + 6 ms), plus one 8 ms fade length = 0.265 s.
  const single = graph({ nodeId: 'comp', portId: 'audioOut' });
  assert.deepEqual(valueOf(analyzeGraphDuration(single)), { kind: 'finite', seconds: 0.257 });
  assert.deepEqual(valueOf(analyzeExportDuration(single, undefined, 48000)), { kind: 'finite', seconds: 0.265 });
  const at48 = valueOf(analyzeExportDuration(single, undefined, 48000));
  assert.equal(Math.round((at48.kind === 'finite' ? at48.seconds : 0) * 48000), 12720);
  // 0.265 s is not a whole number of 44.1 kHz frames, so the value rounds up;
  // the renderer recovers the frame count with Math.round.
  const at44 = valueOf(analyzeExportDuration(single, undefined, 44100));
  assert.ok(at44.kind === 'finite' && at44.seconds >= 0.265);
  assert.equal(Math.round((at44.kind === 'finite' ? at44.seconds : 0) * 44100), 11687);
  // Two stages: 0.251 + 12 ms = 0.263 audible, 0.271 export.
  const series = graph({ nodeId: 'limit', portId: 'audioOut' });
  assert.deepEqual(valueOf(analyzeGraphDuration(series)), { kind: 'finite', seconds: 0.263 });
  assert.deepEqual(valueOf(analyzeExportDuration(series, undefined, 48000)), { kind: 'finite', seconds: 0.271 });
  // Without a dynamics stage no fade room is added.
  const bypass = graph({ nodeId: 'amp', portId: 'audioOut' });
  assert.deepEqual(valueOf(analyzeExportDuration(bypass, undefined, 48000)), { kind: 'finite', seconds: 0.251 });
  // A silent graph stays at zero and a continuous graph keeps asking for a manual length.
  const silent: SoundGraph = {
    ...single,
    nodes: nodes.map(node => node.id === 'amp'
      ? { ...node, parameters: { gain: 0 }, envelopes: { gain: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.25, value: 0 }] as never } }
      : node),
  };
  assert.deepEqual(valueOf(analyzeExportDuration(silent, undefined, 48000)), { kind: 'finite', seconds: 0 });
  const continuous: SoundGraph = {
    ...single,
    nodes: nodes.map(node => {
      if (node.id !== 'amp') return node;
      const copy: NodeInstance = { ...node };
      delete copy.envelopes;
      return copy;
    }),
  };
  assert.deepEqual(valueOf(analyzeExportDuration(continuous, undefined, 48000)), { kind: 'continuous' });
  // A non-positive sample rate is refused rather than guessed.
  assert.equal(analyzeExportDuration(single, undefined, 0).ok, false);
});

test('the renderer renders exactly the requested length', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 'anae.compressor', { threshold: -24, ratio: 4 });
  // A direct SDK request of 0.08 s at 48 kHz is 3,840 frames, whatever the graph holds.
  const short = await renderGraph(sdk, saved, 0.08);
  assert.ok(short.result.ok);
  assert.equal(short.context.frames, 3840);
  // The same graph given the planned export length renders the planned frames.
  const planned = valueOf(analyzeExportDuration(saved, undefined, 48000));
  assert.ok(planned.kind === 'finite');
  const exact = await renderGraph(sdk, saved, planned.seconds);
  assert.ok(exact.result.ok);
  assert.equal(exact.context.frames, Math.round(planned.seconds * 48000));
  // A longer request is honored as well.
  const longer = await renderGraph(sdk, saved, 0.5);
  assert.ok(longer.result.ok);
  assert.equal(longer.context.frames, 24000);
});

test('Core rejects compressor and limiter parameters outside their ranges', async () => {
  const { sdk } = harness();
  const compressor = await addChain(sdk, 'anae.compressor', { threshold: -24, ratio: 4 });
  const compressorCases: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'threshold', value: -61 },
    { parameterId: 'threshold', value: 1 },
    { parameterId: 'ratio', value: 0.5 },
    { parameterId: 'ratio', value: 21 },
  ];
  for (const [index, item] of compressorCases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-comp-${index}`, graphId,
      expectedRevision: compressor.revision,
      operations: [{ type: 'parameter.set', nodeId: 'fx', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const limiterHarness = harness();
  const limiter = await addChain(limiterHarness.sdk, 'anae.limiter', { ceiling: -1 });
  for (const [index, value] of [-25, 1].entries()) {
    const result = await limiterHarness.sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-limit-${index}`, graphId,
      expectedRevision: limiter.revision,
      operations: [{ type: 'parameter.set', nodeId: 'fx', parameterId: 'ceiling', value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
});

test('the renderer rejects dynamics nodes without their parameters', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, 'anae.limiter', { ceiling: -1 });
  const missing = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'fx' ? { ...node, parameters: {} } : node),
  };
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const result = await renderer.render({ graph: missing, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});