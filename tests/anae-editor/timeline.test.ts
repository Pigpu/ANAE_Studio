import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { validateSoundGraph } from '../../packages/soundgraph/src/index.ts';
import { analyzeExportDuration, analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { diffGraphs } from '../../apps/anae-editor/src/history.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph, TimelineEvent } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gate', version: '0.1.0', description: 'Gate',
    inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'open', kind: 'event' }, { id: 'close', kind: 'event' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const graphId = 'timeline-test';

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
class OfflineContext {
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) { this.frames = frames; this.sampleRate = sampleRate; }
  createOscillator() { return new FakeOscillator(); }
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

const trigger = (id: string, seconds: number, portId: string): TimelineEvent => ({
  id, type: 'trigger', timeSeconds: seconds, target: { nodeId: 'gate', portId },
});

async function build(sdk: ReturnType<typeof harness>, events: TimelineEvent[] = []) {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    { type: 'node.add', node: { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} } },
    { type: 'connection.add', connection: { id: 'osc-gate', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'gate', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'gate', portId: 'audioOut' } },
    ...events.map(event => ({ type: 'timeline.add' as const, event })),
  ];
  return valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations,
  }));
}

test('a gate module exposes event inputs and the core stores trigger events', async () => {
  const sdk = harness();
  const listed = valueOf(await sdk.listModules());
  const gate = listed.find(module => module.id === 'anae.gate');
  assert.ok(gate);
  assert.deepEqual(gate.inputs.map(port => `${port.id}:${port.kind}`), ['audioIn:audio', 'open:event', 'close:event']);
  const saved = await build(sdk, [trigger('e1', 0.2, 'open'), trigger('e2', 0.5, 'close')]);
  assert.equal(saved.timeline.length, 2);
  assert.deepEqual(saved.timeline.map(event => event.id), ['e1', 'e2']);
});

test('a gated continuous source ends at the last close and keeps its tail', () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
    ],
    connections: [
      { id: 'osc-gate', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'gate', portId: 'audioIn' } },
      { id: 'gate-amp', from: { nodeId: 'gate', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    ],
    timeline: [
      { id: 'e1', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'gate', portId: 'open' } },
      { id: 'e2', type: 'trigger', timeSeconds: 0.3, target: { nodeId: 'gate', portId: 'close' } },
      { id: 'e3', type: 'trigger', timeSeconds: 0.8, target: { nodeId: 'gate', portId: 'open' } },
      { id: 'e4', type: 'trigger', timeSeconds: 1.1, target: { nodeId: 'gate', portId: 'close' } },
    ],
    output: { nodeId: 'amp', portId: 'audioOut' },
  };
  // The last close decides the end of a continuous source.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 1.1 });
  // A gate alone keeps the same end.
  assert.deepEqual(valueOf(analyzeGraphDuration({ ...graph, output: { nodeId: 'gate', portId: 'audioOut' } })), { kind: 'finite', seconds: 1.1 });
  // Without a close the gate stays continuous.
  assert.deepEqual(valueOf(analyzeGraphDuration({ ...graph, timeline: graph.timeline.slice(0, 1) })), { kind: 'continuous' });
  // A downstream envelope still caps the end.
  const withEnvelope: SoundGraph = {
    ...graph,
    nodes: graph.nodes.map(node => node.id === 'amp'
      ? { ...node, envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.9, value: 0 }] as never } }
      : node),
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(withEnvelope)), { kind: 'finite', seconds: 0.9 });
  assert.deepEqual(valueOf(analyzeExportDuration(withEnvelope, undefined, 48000)), { kind: 'finite', seconds: 0.9 });
});

test('the gate schedules opens and closes in project time, later same-time events winning', async () => {
  const sdk = harness();
  const renderer = createWebAudioRenderer(() => 'wav');
  const saved = await build(sdk, [
    trigger('e1', 0.2, 'open'),
    // Two events at the same instant keep their project order: close wins.
    trigger('e2', 0.3, 'open'),
    trigger('e3', 0.3, 'close'),
  ]);
  let context: OfflineContext | undefined;
  class Capture extends OfflineContext {
    constructor(channels: number, frames: number, sampleRate: number) { super(channels, frames, sampleRate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    const result = await renderer.render({ graph: saved, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.ok(result.ok);
    // The first gain in the context is the output stage; the gate is the one whose
    // parameter is scheduled entirely with set events.
    const gate = context!.gains.find(node => node.gain.events.length === 4 && node.gain.events.every(event => event.kind === 'set'));
    assert.ok(gate, 'the gate gain is scheduled from the timeline');
    assert.deepEqual(gate!.gain.events, [
      { kind: 'set', value: 0, time: 0 },
      { kind: 'set', value: 1, time: 0.2 },
      { kind: 'set', value: 1, time: 0.3 },
      { kind: 'set', value: 0, time: 0.3 },
    ]);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('timeline events are validated for time, type and target', () => {
  const base: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    ],
    connections: [
      { id: 'osc-gate', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'gate', portId: 'audioIn' } },
    ],
    timeline: [], output: { nodeId: 'gate', portId: 'audioOut' },
  };
  const cases: Array<{ name: string; event: TimelineEvent }> = [
    { name: 'negative time', event: trigger('bad-1', -0.1, 'open') },
    { name: 'not finite', event: { id: 'bad-2', type: 'trigger', timeSeconds: Number.NaN, target: { nodeId: 'gate', portId: 'open' } } },
    { name: 'unknown node', event: { id: 'bad-3', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'missing', portId: 'open' } } },
    { name: 'audio port as target', event: { id: 'bad-4', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'gate', portId: 'audioIn' } } },
    { name: 'unknown port', event: { id: 'bad-5', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'gate', portId: 'nope' } } },
  ];
  for (const item of cases) {
    const result = validateSoundGraph({ ...base, timeline: [item.event] }, definitions);
    assert.equal(result.ok, false, `${item.name} should be rejected`);
  }
  // Duplicate event ids are rejected, and a valid event passes.
  assert.equal(validateSoundGraph({ ...base, timeline: [trigger('dup', 0.1, 'open'), trigger('dup', 0.2, 'close')] }, definitions).ok, false);
  assert.equal(validateSoundGraph({ ...base, timeline: [trigger('ok', 0.1, 'open')] }, definitions).ok, true);
  // A parameter event is rejected as unsupported in this engine slice.
  const parameterEvent: TimelineEvent = { id: 'p1', type: 'parameter.set', timeSeconds: 0.1, nodeId: 'osc', parameterId: 'frequency', value: 880 };
  const unsupported = validateSoundGraph({ ...base, timeline: [parameterEvent] }, definitions);
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) assert.equal(unsupported.error.code, 'UNSUPPORTED_CAPABILITY');
});

test('a rejected timeline commit leaves the graph and revision unchanged', async () => {
  const sdk = harness();
  const built = await build(sdk, [trigger('e1', 0.2, 'open')]);
  const cases: TimelineEvent[] = [
    trigger('bad-1', -1, 'close'),
    { id: 'bad-2', type: 'trigger', timeSeconds: 0.3, target: { nodeId: 'gate', portId: 'audioIn' } },
  ];
  for (const [index, event] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-${index}`, graphId,
      expectedRevision: built.revision, operations: [{ type: 'timeline.add', event }],
    });
    assert.equal(result.ok, false);
  }
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, built.revision);
  assert.equal(current.timeline.length, 1);
});

test('a locked gate refuses timeline edits and removing the node drops its events', async () => {
  const sdk = harness(true);
  const built = await build(sdk, [trigger('e1', 0.2, 'open')]);
  const locked = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock', graphId,
    expectedRevision: built.revision, operations: [{ type: 'node.lock.set', nodeId: 'gate', locked: true }],
  }));
  const rejected = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'locked-event', graphId,
    expectedRevision: locked.revision, operations: [{ type: 'timeline.add', event: trigger('e2', 0.4, 'close') }],
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.error.code, 'LOCKED_SCOPE');

  const unlocked = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'unlock', graphId,
    expectedRevision: locked.revision, operations: [{ type: 'node.lock.set', nodeId: 'gate', locked: false }],
  }));
  const removed = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'remove-gate', graphId,
    expectedRevision: unlocked.revision, operations: [{ type: 'node.remove', nodeId: 'gate' }],
  }));
  assert.equal(removed.timeline.length, 0, 'events targeting the removed gate are gone');
  assert.equal(removed.nodes.length, 1);
});

test('the automatic end follows the sounding intervals, not the last close', () => {
  const nodes: SoundGraph['nodes'] = [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
  ];
  const graph = (events: TimelineEvent[]): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes,
    connections: [{ id: 'osc-gate', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'gate', portId: 'audioIn' } }],
    timeline: events, output: { nodeId: 'gate', portId: 'audioOut' },
  });
  // Only a close: the gate never opened, so nothing sounds.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([trigger('c1', 0.4, 'close')]))), { kind: 'finite', seconds: 0 });
  // Open and close at the same instant with no duration in between: still silent.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([
    trigger('s1', 0.8, 'open'), trigger('s2', 0.8, 'close'),
  ]))), { kind: 'finite', seconds: 0 });
  // Overlap: an inner close ends the sound at 0.7 s, so the file stops there.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([
    trigger('o1', 0.2, 'open'), trigger('o2', 1.2, 'close'),
    trigger('o3', 0.5, 'open'), trigger('o4', 0.7, 'close'),
  ]))), { kind: 'finite', seconds: 0.7 });
  // Same instant later on: 0.8 s opens and closes, so the end stays at 0.6 s.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([
    trigger('t1', 0.2, 'open'), trigger('t2', 0.6, 'close'),
    trigger('t3', 0.8, 'open'), trigger('t4', 0.8, 'close'),
  ]))), { kind: 'finite', seconds: 0.6 });
  // Repeated closes do not lengthen the file.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([
    trigger('r1', 0.2, 'open'), trigger('r2', 0.5, 'close'),
    trigger('r3', 0.9, 'close'), trigger('r4', 1.3, 'close'),
  ]))), { kind: 'finite', seconds: 0.5 });
  // Still open at the end of the project: the source stays continuous.
  assert.deepEqual(valueOf(analyzeGraphDuration(graph([
    trigger('k1', 0.2, 'open'), trigger('k2', 0.5, 'close'), trigger('k3', 0.9, 'open'),
  ]))), { kind: 'continuous' });
});

test('undoing a timeline delete restores the project order of same-time events', async () => {
  const sdk = harness();
  const built = await build(sdk, [
    trigger('s1', 0.2, 'open'),
    trigger('s2', 0.6, 'close'),
    // Same instant, open first then close: the close wins while both exist.
    trigger('s3', 0.8, 'open'),
    trigger('s4', 0.8, 'close'),
  ]);
  const deleted = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'delete-open', graphId,
    expectedRevision: built.revision, operations: [{ type: 'timeline.remove', eventId: 's3' }],
  }));
  assert.deepEqual(deleted.timeline.map(event => event.id), ['s1', 's2', 's4']);
  // Restoring means putting s3 back before s4, not after it. The editor rewrites
  // the whole timeline so the stored order matches the history snapshot.
  const restored = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'restore', graphId,
    expectedRevision: deleted.revision,
    operations: [
      { type: 'timeline.remove', eventId: 's1' },
      { type: 'timeline.remove', eventId: 's2' },
      { type: 'timeline.remove', eventId: 's4' },
      { type: 'timeline.add', event: trigger('s1', 0.2, 'open') },
      { type: 'timeline.add', event: trigger('s2', 0.6, 'close') },
      { type: 'timeline.add', event: trigger('s3', 0.8, 'open') },
      { type: 'timeline.add', event: trigger('s4', 0.8, 'close') },
    ],
  }));
  assert.deepEqual(restored.timeline.map(event => event.id), ['s1', 's2', 's3', 's4'], 'the same-time order is restored');
  assert.deepEqual(valueOf(analyzeGraphDuration(restored)), { kind: 'finite', seconds: 0.6 });
});

test('undoing a timeline delete leaves a locked peer gate untouched', async () => {
  const graphWith = (timeline: TimelineEvent[], revision = 0): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      { id: 'locked-gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {}, locked: true },
    ],
    connections: [
      { id: 'osc-gate', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'gate', portId: 'audioIn' } },
      { id: 'gate-amp', from: { nodeId: 'gate', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
    ],
    timeline,
    output: { nodeId: 'amp', portId: 'audioOut' },
  });
  const events: TimelineEvent[] = [
    { id: 'd1', type: 'trigger', timeSeconds: 0.8, target: { nodeId: 'gate', portId: 'open' } },
    { id: 'd2', type: 'trigger', timeSeconds: 0.8, target: { nodeId: 'gate', portId: 'close' } },
    { id: 'untouched', type: 'trigger', timeSeconds: 0.35, target: { nodeId: 'locked-gate', portId: 'open' } },
  ];
  const before = graphWith(events);
  const after = graphWith(events.filter(event => event.id !== 'd1'), 1);
  const diff = diffGraphs(before, after, definitions);
  const timelineOps = diff.undo.filter(operation => operation.type === 'timeline.remove' || operation.type === 'timeline.add');
  assert.deepEqual(timelineOps.map(operation => operation.type === 'timeline.add' ? operation.event.id : operation.eventId), ['d2', 'd1', 'd2']);
  assert.equal(timelineOps.some(operation => operation.type === 'timeline.remove' && operation.eventId === 'untouched'), false);

  const core = valueOf(createAnaeCore(after, definitions, { allowNodeLock: true }));
  const restored = valueOf(core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'undo-delete', graphId,
    expectedRevision: 1, operations: diff.undo as [GraphOperation, ...GraphOperation[]],
  }));
  assert.deepEqual(restored.timeline.map(event => event.id), ['untouched', 'd1', 'd2']);
  const gateEvents = restored.timeline.filter(event => event.type === 'trigger' && event.target.nodeId === 'gate');
  assert.deepEqual(gateEvents.map(event => event.id), ['d1', 'd2'], 'open stays before close at the same instant');
  assert.ok(restored.timeline.some(event => event.id === 'untouched' && event.type === 'trigger' && event.target.nodeId === 'locked-gate'));
});

test('a diff that actually changes a locked target is rejected atomically', async () => {
  const lockedEvent: TimelineEvent = { id: 'locked-open', type: 'trigger', timeSeconds: 0.35, target: { nodeId: 'locked-gate', portId: 'open' } };
  const graph = (timeline: TimelineEvent[], revision = 0): SoundGraph => ({
    schemaVersion: '0.2.0', graphId, revision, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'locked-gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {}, locked: true },
    ],
    connections: [],
    timeline,
    output: { nodeId: 'locked-gate', portId: 'audioOut' },
  });
  const before = graph([lockedEvent]);
  const after = graph([], 1);
  const diff = diffGraphs(before, after, definitions);
  const core = valueOf(createAnaeCore(after, definitions, { allowNodeLock: true }));
  const result = core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'restore-locked', graphId,
    expectedRevision: 1, operations: diff.undo as [GraphOperation, ...GraphOperation[]],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, 'LOCKED_SCOPE');
  assert.equal(valueOf(core.readGraph(graphId)).revision, 1);
  assert.deepEqual(valueOf(core.readGraph(graphId)).timeline, []);
});

test('a gate with no events stays shut, and one left open stays continuous', async () => {
  const sdk = harness();
  const saved = await build(sdk);
  const renderer = createWebAudioRenderer(() => 'wav');
  // With no events the gate never opens, so nothing sounds.
  assert.deepEqual(valueOf(analyzeGraphDuration(saved)), { kind: 'finite', seconds: 0 });
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const result = await renderer.render({ graph: saved, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.ok(result.ok);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
  // A gate that only opens is still continuous: nothing closes it.
  const opened = await build(harness(), [trigger('only-open', 0.2, 'open')]);
  assert.deepEqual(valueOf(analyzeGraphDuration(opened)), { kind: 'continuous' });
  // A graph with no events and no gate analyses exactly as before.
  const plain: SoundGraph = {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.4, value: 0 }] as never } },
    ],
    connections: [{ id: 'a', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(plain)), { kind: 'finite', seconds: 0.4 });
});