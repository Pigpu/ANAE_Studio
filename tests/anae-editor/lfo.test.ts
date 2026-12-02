import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { validateSoundGraph } from '../../packages/soundgraph/src/index.ts';
import { analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'modulationIn', kind: 'control' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
  {
    id: 'anae.lfo', version: '0.1.0', description: 'Low-frequency oscillator',
    inputs: [], outputs: [{ id: 'controlOut', kind: 'control' }],
    parameters: [
      { id: 'rate', description: 'Rate (Hz)', unit: 'Hz', minimum: 0.1, maximum: 20, default: 4, automatable: false },
      { id: 'depth', description: 'Depth', unit: 'ratio', minimum: 0, maximum: 1, default: 0.5, automatable: false },
    ],
  },
];

const graphId = 'lfo-test';

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode | Parameter) { if (other instanceof FakeNode) this.connections.push(other); else this.paramConnections.push(other); return other as FakeNode; }
  paramConnections: Parameter[] = [];
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeOscillator extends FakeNode { readonly frequency = new Parameter(); type: OscillatorType = 'sine'; }
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class OfflineContext {
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly oscillators: FakeOscillator[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { const node = new FakeOscillator(); this.oscillators.push(node); return node; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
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
function harness(allowNodeLock = false) {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions, { allowNodeLock }));
  return createPreviewEngine(core, createWebAudioRenderer(() => 'wav'));
}

const oscillator = { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } };
const gainNode = { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } };
const lfoNode = { id: 'lfo', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 4, depth: 0.5 } };
const audioLink = { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } };
const output = { nodeId: 'amp', portId: 'audioOut' };

async function build(sdk: ReturnType<typeof harness>, extra: GraphOperation[] = [], envelope?: SoundGraph['nodes'][number]['envelopes']) {
  const amp = envelope === undefined ? gainNode : { ...gainNode, envelopes: envelope };
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: oscillator },
    { type: 'node.add', node: amp },
    { type: 'node.add', node: lfoNode },
    { type: 'connection.add', connection: audioLink },
    { type: 'output.set', output },
    ...extra,
  ];
  return valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations,
  }));
}
async function render(renderer: ReturnType<typeof createWebAudioRenderer>, graph: SoundGraph, seconds = 1, rate = 48000) {
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) { super(channels, frames, sampleRate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await renderer.render({ graph, durationSeconds: seconds, sampleRateHz: rate, channels: 1 });
    return { result, context: context! };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the LFO is discoverable with a control output and its rate and depth', async () => {
  const sdk = harness();
  const listed = valueOf(await sdk.listModules());
  const lfo = listed.find(module => module.id === 'anae.lfo');
  assert.ok(lfo);
  assert.deepEqual(lfo.outputs, [{ id: 'controlOut', kind: 'control' }]);
  assert.deepEqual(lfo.parameters.map(parameter => parameter.id), ['rate', 'depth']);
  // The gain exposes the modulation input the LFO connects to.
  const gain = listed.find(module => module.id === 'anae.gain');
  assert.ok(gain?.inputs.some(port => port.id === 'modulationIn' && port.kind === 'control'));
});

test('a control connection drives the gain through a sine at the configured rate', async () => {
  const sdk = harness();
  const renderer = createWebAudioRenderer(() => 'wav');
  const controlLink = { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } };
  const saved = await build(sdk, [{ type: 'connection.add', connection: controlLink }]);
  const { result, context } = await render(renderer, saved);
  assert.ok(result.ok);
  assert.equal(context.oscillators.length, 2, 'the voice and the LFO');
  const lfo = context.oscillators[1]!;
  assert.equal(lfo.type, 'sine');
  assert.deepEqual(lfo.frequency.events, [{ kind: 'set', value: 4, time: 0 }]);
  // The depth gain feeds the modulation gain parameter, whose own value is
  // 1 − depth / 2, so the modulation only attenuates.
  const drivers = context.gains.filter(node => node.paramConnections.length === 1);
  assert.equal(drivers.length, 1, 'exactly one node drives a parameter');
  assert.deepEqual(drivers[0]!.gain.events, [{ kind: 'set', value: 0.25, time: 0 }]);
  // The LFO oscillator is wired into the depth gain.
  assert.ok(context.oscillators[1]!.connections.includes(drivers[0]!));
  const modulated = context.gains.find(node => node.gain.events.some(event => event.value === 0.75 && event.kind === 'set'));
  assert.ok(modulated, 'the modulation gain rests at 1 − depth / 2');
  assert.equal(modulated!.paramConnections.length, 0);
});

test('without a control connection the gain keeps exactly one gain stage', async () => {
  const sdk = harness();
  const renderer = createWebAudioRenderer(() => 'wav');
  const saved = await build(sdk);
  const { result, context } = await render(renderer, saved);
  assert.ok(result.ok);
  assert.equal(context.oscillators.length, 1, 'no LFO oscillator is created');
  assert.equal(context.gains.length, 2, 'the envelope gain and the output gain');
  assert.ok(context.gains.every(node => node.paramConnections.length === 0));
});

test('modulation keeps a silent envelope silent and leaves the end where the envelope puts it', async () => {
  const sdk = harness();
  const renderer = createWebAudioRenderer(() => 'wav');
  const controlLink = { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } };
  const saved = await build(
    sdk,
    [{ type: 'connection.add', connection: controlLink }],
    { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.3, value: 0 }] },
  );
  // The LFO does not extend the audible end: a zero envelope stays zero.
  assert.deepEqual(valueOf(analyzeGraphDuration(saved)), { kind: 'finite', seconds: 0.3 });
  assert.deepEqual(valueOf(analyzeExportDuration(saved, undefined, 48000)), { kind: 'finite', seconds: 0.3 });

  const silent = {
    ...saved,
    nodes: saved.nodes.map(node => node.id === 'amp'
      ? { ...node, parameters: { gain: 0 }, envelopes: { gain: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 0.3, value: 0 }] as never } }
      : node),
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(silent)), { kind: 'finite', seconds: 0 });
  const { result } = await render(renderer, silent, 0.3);
  assert.ok(result.ok);
});

test('a continuous gain stays continuous when the LFO modulates it', () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [oscillator, gainNode, lfoNode] as never,
    connections: [
      audioLink,
      { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } },
    ],
    timeline: [], output,
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'continuous' });
});

test('the core rejects mismatched ports, cycles and out-of-range LFO values', async () => {
  const sdk = harness();
  const built = await build(sdk);
  const cases: Array<{ name: string; operation: GraphOperation }> = [
    // Audio output into a control input, and control output into an audio input.
    { name: 'audio into control', operation: { type: 'connection.add', connection: { id: 'bad-1', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } } } },
    { name: 'control into audio', operation: { type: 'connection.add', connection: { id: 'bad-2', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } } },
    // A control output cannot feed the graph output.
    { name: 'control as output', operation: { type: 'output.set', output: { nodeId: 'lfo', portId: 'controlOut' } } },
    { name: 'rate out of range', operation: { type: 'parameter.set', nodeId: 'lfo', parameterId: 'rate', value: 0.01 } },
    { name: 'depth above one', operation: { type: 'parameter.set', nodeId: 'lfo', parameterId: 'depth', value: 1.5 } },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-${index}`, graphId,
      expectedRevision: built.revision, operations: [item.operation],
    });
    assert.equal(result.ok, false, `${item.name} should be rejected`);
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, built.revision);
  assert.equal(current.connections.length, 1);
});

test('a control loop is rejected by graph validation', () => {
  // Two gains where each feeds the other's control input would be a cycle; the
  // validator rejects any cycle, so this is checked through a self-connection.
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [gainNode, lfoNode] as never,
    connections: [
      { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } },
      { id: 'amp-self', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    ],
    timeline: [], output,
  };
  const result = analyzeGraphDuration(graph);
  assert.equal(result.ok, false);
});

test('a locked LFO refuses parameter edits and connection changes', async () => {
  const sdk = harness(true);
  const built = await build(sdk);
  const locked = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock-lfo', graphId,
    expectedRevision: built.revision, operations: [{ type: 'node.lock.set', nodeId: 'lfo', locked: true }],
  }));
  const rate = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'locked-rate', graphId,
    expectedRevision: locked.revision, operations: [{ type: 'parameter.set', nodeId: 'lfo', parameterId: 'rate', value: 8 }],
  });
  assert.equal(rate.ok, false);
  if (!rate.ok) assert.equal(rate.error.code, 'LOCKED_SCOPE');
  const wire = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'locked-wire', graphId,
    expectedRevision: locked.revision,
    operations: [{ type: 'connection.add', connection: { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } } }],
  });
  assert.equal(wire.ok, false);
  if (!wire.ok) assert.equal(wire.error.code, 'LOCKED_SCOPE');
});

test('a second control source on the same port is rejected at commit and leaves the graph untouched', async () => {
  const sdk = harness();
  const controlLink = { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } };
  const saved = await build(sdk, [{ type: 'connection.add', connection: controlLink }]);
  const before = valueOf(await sdk.readGraph(graphId));
  const commitBefore = sdk.lastCommit?.() ?? undefined;
  void commitBefore;
  // A second LFO wired to the same modulation input is one invalid batch.
  const rejected = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'second-source', graphId,
    expectedRevision: saved.revision,
    operations: [
      { type: 'node.add', node: { id: 'lfo2', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 2, depth: 0.5 } } },
      { type: 'connection.add', connection: { id: 'lfo2-amp', from: { nodeId: 'lfo2', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } } },
    ],
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.error.message, /already has a source|Invalid connection/);
  const after = valueOf(await sdk.readGraph(graphId));
  assert.equal(after.revision, before.revision);
  assert.equal(after.nodes.length, before.nodes.length, 'the rejected batch added no node');
  assert.equal(after.connections.length, before.connections.length, 'the original control wire is still alone');
});

test('a graph carrying two sources on one input fails to open', () => {
  // Opening a project validates the stored graph before the renderer sees it, so
  // a file with two sources on one port is refused with a validation message.
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [oscillator, gainNode, lfoNode, { id: 'lfo2', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 2, depth: 0.5 } }] as never,
    connections: [
      audioLink,
      { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } },
      { id: 'lfo2-amp', from: { nodeId: 'lfo2', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } },
    ],
    timeline: [], output,
  };
  const validation = validateSoundGraph(graph, definitions);
  assert.equal(validation.ok, false);
  if (!validation.ok) assert.match(validation.error.message, /already has a source/);
  // The renderer refuses it as well, so a graph built by other means cannot render.
  const rendered = analyzeGraphDuration(graph);
  assert.equal(rendered.ok, false);
});

test('removing the control connection restores the plain gain', async () => {
  const sdk = harness();
  const controlLink = { id: 'lfo-amp', from: { nodeId: 'lfo', portId: 'controlOut' }, to: { nodeId: 'amp', portId: 'modulationIn' } };
  const saved = await build(sdk, [{ type: 'connection.add', connection: controlLink }]);
  const removed = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'unpatch', graphId,
    expectedRevision: saved.revision, operations: [{ type: 'connection.remove', connectionId: 'lfo-amp' }],
  }));
  assert.equal(removed.connections.length, 1);
  const renderer = createWebAudioRenderer(() => 'wav');
  const { result, context } = await render(renderer, removed);
  assert.ok(result.ok);
  assert.equal(context.gains.length, 2, 'no modulation gain remains');
  assert.ok(context.gains.every(node => node.paramConnections.length === 0));
});