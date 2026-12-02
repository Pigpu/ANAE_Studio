import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type {
  EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.distortion', version: '0.1.0', description: 'Hard-clip distortion',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'drive', description: 'Drive', unit: 'ratio', minimum: 1, maximum: 10, default: 2, automatable: false }],
  },
  {
    id: 'anae.saturation', version: '0.1.0', description: 'Soft saturation (tanh)',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'drive', description: 'Drive', unit: 'ratio', minimum: 1, maximum: 10, default: 2, automatable: false }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'drive-test';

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
class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly shapers: FakeShaper[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
  createGain() { return new FakeGain(); }
  createWaveShaper() { const node = new FakeShaper(); this.shapers.push(node); return node; }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
class PreviewContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  readonly destination = new FakeNode();
  readonly shapers: FakeShaper[] = [];
  readonly sources: FakeNode[] = [];
  createOscillator() { const node = new FakeOscillator(); this.sources.push(node); return node; }
  createGain() { return new FakeGain(); }
  createWaveShaper() { const node = new FakeShaper(); this.shapers.push(node); return node; }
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
  sdk: ReturnType<typeof harness>['sdk'],
  effects: ReadonlyArray<{ id: string; moduleId: string; drive: number }>,
): Promise<SoundGraph> {
  const operations: GraphOperation[] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } } },
  ];
  let previous = 'osc';
  for (const effect of effects) {
    operations.push({ type: 'node.add', node: { id: effect.id, moduleId: effect.moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters: { drive: effect.drive } } });
    operations.push({ type: 'connection.add', connection: { id: `${previous}-${effect.id}`, from: { nodeId: previous, portId: 'audioOut' }, to: { nodeId: effect.id, portId: 'audioIn' } } });
    previous = effect.id;
  }
  operations.push({ type: 'connection.add', connection: { id: `${previous}-amp`, from: { nodeId: previous, portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } });
  operations.push({ type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } });
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build-drive-chain', graphId, expectedRevision: 0,
    operations: operations as [GraphOperation, ...GraphOperation[]],
  };
  return valueOf(await sdk.apply(command));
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
    return { result, shapers: context!.shapers };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}
function maxAbs(curve: Float32Array): number {
  let maximum = 0;
  for (const value of curve) maximum = Math.max(maximum, Math.abs(value));
  return maximum;
}

test('the SDK lists distortion and saturation and renders a bounded drive curve', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.distortion'));
  assert.ok(listed.some(module => module.id === 'anae.saturation'));
  const saved = await addChain(sdk, [{ id: 'fx', moduleId: 'anae.distortion', drive: 2 }]);
  const { result, shapers } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(shapers.length, 1);
  const curve = shapers[0]!.curve;
  assert.ok(curve !== null);
  assert.equal(curve.length, 4096);
  assert.equal(shapers[0]!.oversample, '4x');
  assert.ok(maxAbs(curve) <= 0.5 + 1e-6);
  assert.ok([...curve].every(Number.isFinite));
});

test('minimum and maximum drive stay finite and bounded for both effects', async () => {
  for (const moduleId of ['anae.distortion', 'anae.saturation']) {
    for (const drive of [1, 10]) {
      const curve = await addCurve(moduleId, drive);
      assert.equal(curve.length, 4096);
      assert.ok([...curve].every(Number.isFinite));
      assert.ok(maxAbs(curve) <= 0.5 + 1e-6);
    }
  }
});

test('higher drive clips more of the distortion curve than lower drive', async () => {
  const soft = await addCurve('anae.distortion', 2);
  const hard = await addCurve('anae.distortion', 8);
  const clipped = (curve: Float32Array) => [...curve].filter(value => Math.abs(Math.abs(value) - 0.5) < 1e-9).length;
  assert.ok(clipped(hard) > clipped(soft));
  assert.ok(clipped(soft) > 1000);
  assert.notDeepEqual([...hard], [...soft]);
});

test('saturation uses a smooth tanh curve and differs from hard clipping', async () => {
  const distortion = await addCurve('anae.distortion', 8);
  const saturation = await addCurve('anae.saturation', 8);
  assert.ok(maxAbs(saturation) <= 0.5 + 1e-6);
  const clipped = [...saturation].filter(value => Math.abs(Math.abs(value) - 0.5) < 1e-9).length;
  assert.ok(clipped < 50);
  const rising = [...saturation].every((value, index, values) => index === 0 || value >= values[index - 1]!);
  assert.equal(rising, true);
  assert.notDeepEqual([...distortion].slice(0, 512), [...saturation].slice(0, 512));
});

test('two drive instances keep independent curves', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, [
    { id: 'dist', moduleId: 'anae.distortion', drive: 2 },
    { id: 'sat', moduleId: 'anae.saturation', drive: 8 },
  ]);
  const { result, shapers } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(shapers.length, 2);
  assert.notDeepEqual([...shapers[0]!.curve!], [...shapers[1]!.curve!]);
  assert.ok(maxAbs(shapers[0]!.curve!) <= 0.5 + 1e-6);
  assert.ok(maxAbs(shapers[1]!.curve!) <= 0.5 + 1e-6);
});

test('preview and offline rendering use the same drive curve', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, [{ id: 'fx', moduleId: 'anae.saturation', drive: 5 }]);
  const offline = await renderGraph(sdk, saved);
  assert.ok(offline.result.ok);

  let context: PreviewContext | undefined;
  class Capture extends PreviewContext {
    constructor() { super(); context = this; }
  }
  const original = globalThis.AudioContext;
  globalThis.AudioContext = Capture as unknown as typeof AudioContext;
  try {
    const started = await renderer.startPreview({ render: { graph: saved, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }, gain: 1 });
    assert.ok(started.ok);
    assert.deepEqual([...context!.shapers[0]!.curve!], [...offline.shapers[0]!.curve!]);
    started.value.stop();
    for (const source of context!.sources) source.onended?.();
    await started.value.finished;
  } finally {
    globalThis.AudioContext = original;
  }
});

test('Core rejects drive outside one through ten', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, [{ id: 'fx', moduleId: 'anae.distortion', drive: 2 }]);
  for (const [index, value] of [0.5, 11].entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-drive-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'fx', parameterId: 'drive', value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, saved.revision);
  assert.equal(current.nodes.find(node => node.id === 'fx')?.parameters.drive, 2);
});

test('the renderer rejects a drive node without its drive parameter', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, [{ id: 'fx', moduleId: 'anae.distortion', drive: 2 }]);
  const missing = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'fx' ? { ...node, parameters: {} } : node),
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

test('duration analysis looks through drive nodes to the gain envelope', () => {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    { id: 'fx', moduleId: 'anae.distortion', moduleVersion: '0.1.0', layerId: 'main', parameters: { drive: 2 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }] as never },
    },
  ];
  const connections = [
    { id: 'osc-fx', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'fx', portId: 'audioIn' } },
    { id: 'fx-amp', from: { nodeId: 'fx', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
  ];
  const graph = (output: SoundGraph['output']): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [], output,
  });
  assert.deepEqual(valueOf(analyzeGraphDuration(graph({ nodeId: 'amp', portId: 'audioOut' }))), { kind: 'finite', seconds: 0.25 });
  assert.deepEqual(valueOf(analyzeGraphDuration(graph({ nodeId: 'fx', portId: 'audioOut' }))), { kind: 'continuous' });
});

async function addCurve(moduleId: string, drive: number): Promise<Float32Array> {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) {
      super(channels, frames, sampleRate);
      context = this;
    }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const graph: SoundGraph = {
      schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
      layers: [{ id: 'main', name: 'Main', locked: false }],
      nodes: [
        { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
        { id: 'fx', moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters: { drive } },
        { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      ],
      connections: [
        { id: 'osc-fx', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'fx', portId: 'audioIn' } },
        { id: 'fx-amp', from: { nodeId: 'fx', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      ],
      timeline: [],
      output: { nodeId: 'amp', portId: 'audioOut' },
    };
    const result = await renderer.render({ graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.ok(result.ok);
    return context!.shapers[0]!.curve!;
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}