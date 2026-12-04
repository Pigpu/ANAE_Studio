import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.reverb', version: '0.1.0', description: 'Convolution reverb with generated impulse response',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'tailSeconds', description: 'Reverb tail', unit: 's', minimum: 0.2, maximum: 3, default: 1, automatable: false },
      { id: 'wet', description: 'Wet mix', unit: 'ratio', minimum: 0, maximum: 1, default: 0.3, automatable: false },
    ],
  },
  {
    id: 'anae.delay', version: '0.1.0', description: 'Delay with feedback and wet/dry mix',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'timeMs', description: 'Delay time (ms)', unit: 'unitless', minimum: 10, maximum: 1000, default: 200, automatable: false },
      { id: 'feedback', description: 'Feedback', unit: 'ratio', minimum: 0, maximum: 0.9, default: 0.3, automatable: false },
      { id: 'wet', description: 'Wet mix', unit: 'ratio', minimum: 0, maximum: 1, default: 0.3, automatable: false },
    ],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'reverb-test';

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
class OfflineContext {
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly convolvers: FakeConvolver[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createConvolver() { const node = new FakeConvolver(); this.convolvers.push(node); return node; }
  createBuffer(_channels: number, length: number, sampleRate: number) { return new FakeBuffer(length, sampleRate); }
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
function harness(seed = 42) {
  const core = valueOf(createAnaeCore({ ...emptyGraph(), seed }, definitions));
  const renderer = createWebAudioRenderer(() => 'wav');
  return { core, sdk: createPreviewEngine(core, renderer), renderer };
}
async function addChain(
  sdk: ReturnType<typeof harness>['sdk'],
  tailSeconds: number,
  wet: number,
): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    {
      type: 'node.add', node: {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.1, value: 0 }] as never },
      },
    },
    { type: 'node.add', node: { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds, wet } } },
    { type: 'connection.add', connection: { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'connection.add', connection: { id: 'amp-verb', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'verb', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build-reverb-chain', graphId, expectedRevision: 0, operations,
  };
  const saved = valueOf(await sdk.apply(command));
  return saved;
}
async function renderGraph(sdk: ReturnType<typeof harness>['sdk'], graph: SoundGraph) {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) { super(channels, frames, sampleRate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await sdk.render({ graph, durationSeconds: 2, sampleRateHz: 48000, channels: 1 });
    return { result, context: context! };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the SDK registers a reverb with a deterministic generated impulse response', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.reverb' && module.version === '0.1.0'));
  const saved = await addChain(sdk, 0.5, 0.4);
  const first = await renderGraph(sdk, saved);
  assert.ok(first.result.ok);
  assert.equal(first.context.convolvers.length, 1);
  const convolver = first.context.convolvers[0]!;
  assert.equal(convolver.normalize, false);
  assert.ok(convolver.buffer !== null);
  assert.equal(convolver.buffer.length, 24000);
  assert.equal(convolver.buffer.sampleRate, 48000);
  const energy = [...convolver.buffer.data].reduce((sum, value) => sum + value * value, 0);
  assert.ok(Math.abs(energy - 1) < 0.001);
  assert.ok([...convolver.buffer.data].every(Number.isFinite));

  const second = await renderGraph(sdk, saved);
  assert.ok(second.result.ok);
  assert.deepEqual([...second.context.convolvers[0]!.buffer!.data], [...convolver.buffer.data]);

  const otherHarness = harness(43);
  const other = await addChain(otherHarness.sdk, 0.5, 0.4);
  const third = await renderGraph(otherHarness.sdk, other);
  assert.ok(third.result.ok);
  assert.notDeepEqual([...third.context.convolvers[0]!.buffer!.data], [...convolver.buffer.data]);
});

test('reverb mixes wet and dry gains', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 0.5, 0.25);
  const { result, context } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  const convolver = context.convolvers[0]!;
  const wetGain = convolver.connections[0] as FakeGain;
  const sum = wetGain.connections[0]!;
  const dryGain = context.gains.find(node => node !== wetGain && node.connections[0] === sum)!;
  assert.deepEqual(wetGain.gain.events, [{ kind: 'set', value: 0.25, time: 0 }]);
  assert.deepEqual(dryGain.gain.events, [{ kind: 'set', value: 0.75, time: 0 }]);
});

test('reverb tail extends the natural end and zero wet keeps the input end', () => {
  const makeGraph = (tailSeconds: number, wet: number, withEnvelope = true): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        ...(withEnvelope ? { envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.1, value: 0 }] as never } } : {}),
      },
      { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds, wet } },
    ],
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-verb', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } },
    ],
    timeline: [],
    output: { nodeId: 'verb', portId: 'audioOut' },
  });
  assert.deepEqual(valueOf(analyzeGraphDuration(makeGraph(0.3, 0.5))), { kind: 'finite', seconds: 0.4 });
  assert.deepEqual(valueOf(analyzeGraphDuration(makeGraph(1.5, 0.5))), { kind: 'finite', seconds: 1.6 });
  assert.deepEqual(valueOf(analyzeGraphDuration(makeGraph(1.5, 0))), { kind: 'finite', seconds: 0.1 });
  assert.deepEqual(valueOf(analyzeGraphDuration(makeGraph(1.5, 0.5, false))), { kind: 'continuous' });
});

test('a silent input stays silent through a reverb', () => {
  const silentGraph = (tailSeconds: number, wet: number): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.1, value: 0 }] as never },
      },
      { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds, wet } },
    ],
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-verb', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } },
    ],
    timeline: [],
    output: { nodeId: 'verb', portId: 'audioOut' },
  });
  assert.deepEqual(valueOf(analyzeGraphDuration(silentGraph(0.3, 0.5))), { kind: 'finite', seconds: 0 });
  assert.deepEqual(valueOf(analyzeGraphDuration(silentGraph(1.5, 1))), { kind: 'finite', seconds: 0 });
});

test('delay and reverb in series add both tails', () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.1, value: 0 }] as never },
      },
      { id: 'delay', moduleId: 'anae.delay', moduleVersion: '0.1.0', layerId: 'main', parameters: { timeMs: 100, feedback: 0.3, wet: 0.5 } },
      { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds: 0.5, wet: 0.5 } },
    ],
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-delay', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'delay', portId: 'audioIn' } },
      { id: 'delay-verb', from: { nodeId: 'delay', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } },
    ],
    timeline: [],
    output: { nodeId: 'verb', portId: 'audioOut' },
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 1.2 });
});

test('Core rejects reverb tail and wet values outside their ranges', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, 1, 0.3);
  const cases: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'tailSeconds', value: 0.1 },
    { parameterId: 'tailSeconds', value: 3.1 },
    { parameterId: 'wet', value: -0.1 },
    { parameterId: 'wet', value: 1.1 },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-reverb-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'verb', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, saved.revision);
});

test('the renderer rejects a reverb without its parameters', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, 1, 0.3);
  const missing = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'verb' ? { ...node, parameters: {} } : node),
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
function shortBurstChain(withEq: boolean, continuous = false): SoundGraph {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 330 } },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.45 },
        ...(continuous ? {} : {
          envelopes: { gain: [{ timeSeconds: 0, value: 0.45 }, { timeSeconds: 0.12, value: 0.45 }, { timeSeconds: 0.16, value: 0 }] as never },
        }),
      },
      { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds: 1, wet: 0.3 } },
      ...(withEq
        ? [{ id: 'eq', moduleId: 'anae.parametric-eq', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 330, q: 0.5, gain: 3.2 } }]
        : []),
    ],
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-verb', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'verb', portId: 'audioIn' } },
      ...(withEq ? [{ id: 'verb-eq', from: { nodeId: 'verb', portId: 'audioOut' }, to: { nodeId: 'eq', portId: 'audioIn' } }] : []),
    ],
    timeline: [],
    output: withEq ? { nodeId: 'eq', portId: 'audioOut' } : { nodeId: 'verb', portId: 'audioOut' },
  };
  return graph;
}

test('a filter after a reverb keeps the finite tail instead of turning it continuous', () => {
  // M4-04b: the parametric EQ is a linear stage, so it must pass the end of its
  // input through. Listing filters with the oscillators made a short burst look
  // endless once an EQ took over the output.
  const plain = valueOf(analyzeExportDuration(shortBurstChain(false), undefined, 48000));
  const filtered = valueOf(analyzeExportDuration(shortBurstChain(true), undefined, 48000));
  assert.deepEqual(plain, { kind: 'finite', seconds: 1.16 });
  assert.deepEqual(filtered, plain);
  assert.deepEqual(valueOf(analyzeExportDuration(shortBurstChain(true), undefined, 44100)), { kind: 'finite', seconds: 1.16 });
});

test('a continuous source stays continuous through a filter', () => {
  assert.deepEqual(valueOf(analyzeExportDuration(shortBurstChain(true, true), undefined, 48000)), { kind: 'continuous' });
});
