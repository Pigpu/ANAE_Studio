import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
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

const graphId = 'delay-test';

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
class FakeDelay extends FakeNode {
  readonly delayTime = new Parameter();
  readonly maxDelay: number;
  constructor(maxDelay: number) { super(); this.maxDelay = maxDelay; }
}
class OfflineContext {
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly delays: FakeDelay[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createDelay(maxDelay: number) { const node = new FakeDelay(maxDelay); this.delays.push(node); return node; }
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
  delay: { timeMs: number; feedback: number; wet: number },
): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    {
      type: 'node.add', node: {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }] as never },
      },
    },
    { type: 'node.add', node: { id: 'delay', moduleId: 'anae.delay', moduleVersion: '0.1.0', layerId: 'main', parameters: delay } },
    { type: 'connection.add', connection: { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'connection.add', connection: { id: 'amp-delay', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'delay', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'delay', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build-delay-chain', graphId, expectedRevision: 0, operations,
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
    const result = await sdk.render({ graph, durationSeconds: 2, sampleRateHz: 48000, channels: 1 });
    return { result, context: context! };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}
function delayGraph(delay: { timeMs: number; feedback: number; wet: number }, withEnvelope = true): SoundGraph {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
      ...(withEnvelope ? { envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }] as never } } : {}),
    },
    { id: 'delay', moduleId: 'anae.delay', moduleVersion: '0.1.0', layerId: 'main', parameters: delay },
  ];
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes,
    connections: [
      { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
      { id: 'amp-delay', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'delay', portId: 'audioIn' } },
    ],
    timeline: [],
    output: { nodeId: 'delay', portId: 'audioOut' },
  };
}

test('the SDK registers a delay and schedules time, feedback and wet/dry gains', async () => {
  const { sdk } = harness();
  const listed = valueOf(await sdk.listModules());
  assert.ok(listed.some(module => module.id === 'anae.delay' && module.version === '0.1.0'));
  const saved = await addChain(sdk, { timeMs: 100, feedback: 0.5, wet: 0.5 });
  const { result, context } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(context.delays.length, 1);
  const delay = context.delays[0]!;
  assert.equal(delay.maxDelay, 2);
  assert.deepEqual(delay.delayTime.events, [{ kind: 'set', value: 0.1 - 128 / 48000, time: 0 }]);

  const wetGain = delay.connections.find(target => target !== delay && target.connections.length === 1)!;
  const feedbackGain = delay.connections.find(target => target !== delay && target !== wetGain)!;
  assert.ok(wetGain !== undefined);
  assert.ok(feedbackGain !== undefined);
  assert.deepEqual(feedbackGain.connections, [delay]);
  const sum = wetGain.connections[0]!;
  const dryGain = context.gains.find(node => node !== wetGain && node !== sum && node.connections[0] === sum)!;
  assert.ok(dryGain !== undefined);
  assert.deepEqual((wetGain as FakeGain).gain.events, [{ kind: 'set', value: 0.5, time: 0 }]);
  assert.deepEqual(dryGain.gain.events, [{ kind: 'set', value: 0.5, time: 0 }]);
});

test('zero feedback leaves one echo and no internal loop', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, { timeMs: 200, feedback: 0, wet: 0.5 });
  const { result, context } = await renderGraph(sdk, saved);
  assert.ok(result.ok);
  assert.equal(context.delays.length, 1);
  assert.equal(context.delays[0]!.connections.length, 1);
  assert.equal(context.gains.length, 5);
});

test('the render quantum is only subtracted when a feedback loop exists', async () => {
  const openHarness = harness();
  const saved = await addChain(openHarness.sdk, { timeMs: 100, feedback: 0, wet: 0.5 });
  const { context } = await renderGraph(openHarness.sdk, saved);
  // Without a loop the DelayNode holds exactly the requested time, so the echo
  // lands 100 ms after the dry sound at any sample rate.
  assert.deepEqual(context.delays[0]!.delayTime.events, [{ kind: 'set', value: 0.1, time: 0 }]);

  const loopHarness = harness();
  const looped = await addChain(loopHarness.sdk, { timeMs: 100, feedback: 0.3, wet: 0.5 });
  const loopContext = (await renderGraph(loopHarness.sdk, looped)).context;
  // A loop costs one render quantum, which the schedule takes back out.
  assert.deepEqual(loopContext.delays[0]!.delayTime.events, [{ kind: 'set', value: 0.1 - 128 / 48000, time: 0 }]);
});

test('delay tail ends after the last echo above minus sixty decibels', () => {
  assert.deepEqual(valueOf(analyzeGraphDuration(delayGraph({ timeMs: 100, feedback: 0.5, wet: 0.5 }))), { kind: 'finite', seconds: 1.25 });
  assert.deepEqual(valueOf(analyzeGraphDuration(delayGraph({ timeMs: 100, feedback: 0, wet: 0.5 }))), { kind: 'finite', seconds: 0.35 });
  assert.deepEqual(valueOf(analyzeGraphDuration(delayGraph({ timeMs: 100, feedback: 0.5, wet: 0 }))), { kind: 'finite', seconds: 0.25 });
  assert.deepEqual(valueOf(analyzeGraphDuration(delayGraph({ timeMs: 200, feedback: 0.4, wet: 0.3 }))), { kind: 'finite', seconds: 1.85 });
  assert.deepEqual(valueOf(analyzeGraphDuration(delayGraph({ timeMs: 100, feedback: 0.5, wet: 0.5 }, false))), { kind: 'continuous' });
});

test('a silent input stays silent through a delay', () => {
  const silent = delayGraph({ timeMs: 100, feedback: 0.5, wet: 0.5 });
  const silentNodes = silent.nodes.map(node => node.id === 'amp'
    ? { ...node, parameters: { gain: 0 }, envelopes: { gain: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.25, value: 0 }] as never } }
    : node);
  assert.deepEqual(valueOf(analyzeGraphDuration({ ...silent, nodes: silentNodes })), { kind: 'finite', seconds: 0 });
  // A wet-only delay of a silent input is silent too.
  const wetOnly = delayGraph({ timeMs: 100, feedback: 0.5, wet: 1 });
  const wetSilent = wetOnly.nodes.map(node => node.id === 'amp'
    ? { ...node, parameters: { gain: 0 }, envelopes: { gain: [{ timeSeconds: 0, value: 0 }] as never } }
    : node);
  assert.deepEqual(valueOf(analyzeGraphDuration({ ...wetOnly, nodes: wetSilent })), { kind: 'finite', seconds: 0 });
});

test('Core rejects delay parameters outside their ranges', async () => {
  const { sdk } = harness();
  const saved = await addChain(sdk, { timeMs: 200, feedback: 0.3, wet: 0.3 });
  const cases: Array<{ parameterId: string; value: number }> = [
    { parameterId: 'timeMs', value: 5 },
    { parameterId: 'timeMs', value: 1001 },
    { parameterId: 'feedback', value: 1 },
    { parameterId: 'feedback', value: -0.1 },
    { parameterId: 'wet', value: 1.1 },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-delay-${index}`, graphId,
      expectedRevision: saved.revision,
      operations: [{ type: 'parameter.set', nodeId: 'delay', parameterId: item.parameterId, value: item.value }],
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, saved.revision);
  assert.deepEqual(current.nodes.find(node => node.id === 'delay')?.parameters, { timeMs: 200, feedback: 0.3, wet: 0.3 });
});

test('the renderer rejects a delay without its parameters', async () => {
  const { sdk, renderer } = harness();
  const saved = await addChain(sdk, { timeMs: 200, feedback: 0.3, wet: 0.3 });
  const missing = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'delay' ? { ...node, parameters: {} } : node),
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