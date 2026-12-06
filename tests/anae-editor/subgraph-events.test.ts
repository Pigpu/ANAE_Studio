import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, Result, SoundGraph, TimelineEvent } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinitionV2 } from '../../packages/soundgraph/src/subgraph.ts';
import { expandSubgraphs, validateSubgraphDefinition } from '../../packages/soundgraph/src/index.ts';
import { createWebAudioPreview, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { parseFormalProject, serializeFormalProject } from '../../apps/anae-editor/src/formal-project.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

const layer = [{ id: 'main', name: 'Main', locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const sourceNode = (id: string, atSeconds: number) => ({
  id, moduleId: 'anae.event-source', moduleVersion: '0.1.0', layerId: 'main', parameters: { atSeconds },
});
const sineNode = (id: string, frequency: number) => ({
  id, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency },
});
const gateNode = (id: string) => ({ id, moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} });
const trigger = (id: string, timeSeconds: number, nodeId: string, portId: string): TimelineEvent => ({
  id, type: 'trigger', timeSeconds, target: { nodeId, portId },
});

/** A subgraph that exposes the gate's event inputs and audio path. */
const gateSubgraph: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r11-gate', version: '0.1.0',
  description: 'Gate with external event and audio ports',
  inputs: [
    { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gate', portId: 'audioIn' }] },
    { id: 'openIn', kind: 'event', targets: [{ nodeId: 'gate', portId: 'open' }] },
    { id: 'closeIn', kind: 'event', targets: [{ nodeId: 'gate', portId: 'close' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gate', portId: 'audioOut' } }],
  parameters: [], nodes: [gateNode('gate')], connections: [],
};

/** A subgraph that produces its own events and exposes them as event outputs. */
const emitterSubgraph: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r11-emitter', version: '0.1.0',
  description: 'Internal deterministic event producer exposed through event output ports',
  inputs: [], outputs: [
    { id: 'openEvent', kind: 'event', source: { nodeId: 'open-source', portId: 'eventOut' } },
    { id: 'closeEvent', kind: 'event', source: { nodeId: 'close-source', portId: 'eventOut' } },
  ],
  parameters: [],
  nodes: [sourceNode('open-source', 0.1), sourceNode('close-source', 0.7)],
  connections: [],
};

function project(graph: SoundGraph): {
  format: 'anae-project'; fileVersion: 4; graph: SoundGraph; layout: Record<string, unknown>;
  nodeNames: Record<string, string>; sampleBindings: Record<string, never>; assets: never[];
  subgraphDefinitions: SubgraphDefinitionV2[];
} {
  return {
    format: 'anae-project', fileVersion: 4, graph, layout: {}, nodeNames: {},
    sampleBindings: {}, assets: [], subgraphDefinitions: [gateSubgraph, emitterSubgraph],
  };
}

const catalog = [gateSubgraph, emitterSubgraph];
function expand(graph: SoundGraph): SoundGraph {
  const result = expandSubgraphs(graph, catalog, planDefinitions);
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function graphOf(
  graphId: string, nodes: unknown[], connections: unknown[], timeline: TimelineEvent[],
  output: { nodeId: string; portId: string },
): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph['nodes'], connections: connections as SoundGraph['connections'],
    timeline, output,
  } as SoundGraph;
}

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  onended: (() => void) | null = null;
  connect(other: FakeNode) { return other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeOscillator extends FakeNode { readonly frequency = new Parameter(); }
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class OfflineContext {
  static last: OfflineContext | undefined;
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames; this.sampleRate = sampleRate; OfflineContext.last = this;
  }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
class PreviewContext {
  static instances: PreviewContext[] = [];
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate = 48000;
  state = 'running';
  currentTime = 0;
  constructor() { PreviewContext.instances.push(this); }
  async resume() {}
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createOscillator() { return new FakeOscillator(); }
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function trace(context: OfflineContext | PreviewContext): Array<{ value: number; time: number }> {
  const gateGain = context.gains.find(node => (
    node.gain.events.length >= 1
    && node.gain.events.every(event => event.kind === 'set')
    && node.gain.events[0]!.value === 0
  ));
  assert.ok(gateGain, 'the gate gain was scheduled');
  return gateGain!.gain.events.map(event => ({ value: event.value, time: event.time }));
}
async function renderTrace(graph: SoundGraph, durationSeconds = 1): Promise<Array<{ value: number; time: number }>> {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const rendered = await renderer.render({ graph, durationSeconds, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true, rendered.ok ? '' : `${rendered.error.code}: ${rendered.error.message}`);
    return trace(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

// ---- flat references -------------------------------------------------------

function flatExternal(): SoundGraph {
  return graphOf('m2r11-flat-external', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440), gateNode('gate'),
  ], [
    link('open', 'open-source', 'eventOut', 'gate', 'open'),
    link('close', 'close-source', 'eventOut', 'gate', 'close'),
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], [], { nodeId: 'gate', portId: 'audioOut' });
}

function wrappedExternal(): SoundGraph {
  return graphOf('m2r11-wrapped-external', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [
    link('open', 'open-source', 'eventOut', 'call', 'openIn'),
    link('close', 'close-source', 'eventOut', 'call', 'closeIn'),
    link('audio', 'osc', 'audioOut', 'call', 'audioIn'),
  ], [], { nodeId: 'call', portId: 'audioOut' });
}

function flatInternal(): SoundGraph {
  return graphOf('m2r11-flat-internal', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440), gateNode('gate'),
  ], [
    link('open', 'open-source', 'eventOut', 'gate', 'open'),
    link('close', 'close-source', 'eventOut', 'gate', 'close'),
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], [], { nodeId: 'gate', portId: 'audioOut' });
}

function wrappedInternal(): SoundGraph {
  return graphOf('m2r11-wrapped-internal', [
    { id: 'emitter', moduleId: emitterSubgraph.id, moduleVersion: emitterSubgraph.version, layerId: 'main', parameters: {} },
    sineNode('osc', 440), gateNode('gate'),
  ], [
    link('open', 'emitter', 'openEvent', 'gate', 'open'),
    link('close', 'emitter', 'closeEvent', 'gate', 'close'),
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], [], { nodeId: 'gate', portId: 'audioOut' });
}

function flatChain(): SoundGraph {
  return graphOf('m2r11-flat-chain', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440), gateNode('gate'),
  ], [
    link('open', 'open-source', 'eventOut', 'gate', 'open'),
    link('close', 'close-source', 'eventOut', 'gate', 'close'),
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], [], { nodeId: 'gate', portId: 'audioOut' });
}

function wrappedChain(): SoundGraph {
  return graphOf('m2r11-wrapped-chain', [
    { id: 'emitter', moduleId: emitterSubgraph.id, moduleVersion: emitterSubgraph.version, layerId: 'main', parameters: {} },
    { id: 'consumer', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
    sineNode('osc', 440),
  ], [
    link('open', 'emitter', 'openEvent', 'consumer', 'openIn'),
    link('close', 'emitter', 'closeEvent', 'consumer', 'closeIn'),
    link('audio', 'osc', 'audioOut', 'consumer', 'audioIn'),
  ], [], { nodeId: 'consumer', portId: 'audioOut' });
}

// ---- tests -----------------------------------------------------------------

test('event definitions expose event ports and validate', () => {
  assert.equal(validateSubgraphDefinition(gateSubgraph, planDefinitions).ok, true);
  assert.equal(validateSubgraphDefinition(emitterSubgraph, planDefinitions).ok, true);
  const wrong = structuredClone(gateSubgraph) as SubgraphDefinitionV2;
  (wrong.inputs as unknown as Array<{ kind: string }>)[1]!.kind = 'audio';
  assert.equal(validateSubgraphDefinition(wrong, planDefinitions).ok, false);
});

test('external event connections drive a gate inside a subgraph', async () => {
  const flat = await renderTrace(flatExternal());
  const wrapped = await renderTrace(expand(wrappedExternal()));
  assert.deepEqual(wrapped, flat);
  assert.deepEqual(wrapped, [{ value: 0, time: 0 }, { value: 1, time: 0.1 }, { value: 0, time: 0.7 }]);
  const expanded = expand(wrappedExternal());
  assert.ok(expanded.connections.some(connection => connection.to.portId === 'open'));
  assert.ok(expanded.connections.every(connection => !connection.to.nodeId.startsWith('anae.subgraph.')));
});

test('an event produced inside a subgraph drives an external gate', async () => {
  const flat = await renderTrace(flatInternal());
  const expanded = expand(wrappedInternal());
  assert.deepEqual(await renderTrace(expanded), flat);
  const sourceConnection = expanded.connections.find(connection => connection.id === 'open');
  assert.ok(sourceConnection !== undefined);
  assert.ok(sourceConnection!.from.nodeId.startsWith('sg-'), 'host connection comes from the expanded producer');
});

test('an event crosses from one subgraph into another', async () => {
  const flat = await renderTrace(flatChain());
  assert.deepEqual(await renderTrace(expand(wrappedChain())), flat);
});

test('timeline events targeting a call become internal events with stable ids', async () => {
  const host = graphOf('m2r11-timeline-call', [
    sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [link('audio', 'osc', 'audioOut', 'call', 'audioIn')], [
    trigger('open', 0.1, 'call', 'openIn'),
    trigger('close', 0.7, 'call', 'closeIn'),
  ], { nodeId: 'call', portId: 'audioOut' });
  const expanded = expand(host);
  assert.equal(expanded.timeline.length, 2);
  assert.ok(expanded.timeline.every(event => event.type === 'trigger' && event.target.nodeId.startsWith('sg-')));
  assert.deepEqual(expanded.timeline.map(event => event.timeSeconds), [0.1, 0.7]);
  const flat = graphOf('m2r11-timeline-flat', [sineNode('osc', 440), gateNode('gate')], [
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], [trigger('open', 0.1, 'gate', 'open'), trigger('close', 0.7, 'gate', 'close')], { nodeId: 'gate', portId: 'audioOut' });
  assert.deepEqual(await renderTrace(expanded), await renderTrace(flat));

  // Expansion is deterministic across repeated runs (same ids and times).
  assert.deepEqual(expand(host), expanded);
});

test('same-instant ordering stays timeline-first on the subgraph boundary', async () => {
  const host = graphOf('m2r11-timeline-order', [
    sourceNode('close-source', 0.2), sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [
    link('close', 'close-source', 'eventOut', 'call', 'closeIn'),
    link('audio', 'osc', 'audioOut', 'call', 'audioIn'),
  ], [trigger('open', 0.2, 'call', 'openIn')], { nodeId: 'call', portId: 'audioOut' });
  const trace = await renderTrace(expand(host));
  assert.deepEqual(trace, [
    { value: 0, time: 0 }, { value: 1, time: 0.2 }, { value: 0, time: 0.2 },
  ]);
});

test('a subgraph event output fans out to several external targets', async () => {
  const host = graphOf('m2r11-fanout', [
    { id: 'emitter', moduleId: emitterSubgraph.id, moduleVersion: emitterSubgraph.version, layerId: 'main', parameters: {} },
    sineNode('osc', 440), gateNode('gate1'), gateNode('gate2'),
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('open1', 'emitter', 'openEvent', 'gate1', 'open'),
    link('open2', 'emitter', 'openEvent', 'gate2', 'open'),
    link('close1', 'emitter', 'closeEvent', 'gate1', 'close'),
    link('close2', 'emitter', 'closeEvent', 'gate2', 'close'),
    link('a1', 'osc', 'audioOut', 'gate1', 'audioIn'),
    link('a2', 'osc', 'audioOut', 'gate2', 'audioIn'),
    link('m1', 'gate1', 'audioOut', 'mix', 'in1'),
    link('m2', 'gate2', 'audioOut', 'mix', 'in2'),
  ], [], { nodeId: 'mix', portId: 'audioOut' });
  const expanded = expand(host);
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const rendered = await createWebAudioRenderer(() => 'wav')
      .render({ graph: expanded, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true);
    const gates = OfflineContext.last!.gains.filter(node => (
      node.gain.events.length >= 1 && node.gain.events.every(event => event.kind === 'set') && node.gain.events[0]!.value === 0
    ));
    assert.equal(gates.length, 2);
    for (const node of gates) {
      assert.deepEqual(node.gain.events.map(event => [event.value, event.time]), [[0, 0], [1, 0.1], [0, 0.7]]);
    }
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('missing event connections stay silent and wrong types are located', async () => {
  const unconnectedCall = graphOf('m2r11-unconnected', [
    sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [link('audio', 'osc', 'audioOut', 'call', 'audioIn')], [], { nodeId: 'call', portId: 'audioOut' });
  assert.deepEqual(await renderTrace(expand(unconnectedCall)), [{ value: 0, time: 0 }]);

  const wrongType = wrappedExternal();
  (wrongType.connections as unknown as Array<{ id: string; from: { nodeId: string; portId: string }; to: { nodeId: string; portId: string } }>)
    .push({ id: 'audio-as-event', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'call', portId: 'openIn' } });
  const rejected = expandSubgraphs(wrongType, catalog, planDefinitions);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.error.code, 'INVALID_GRAPH');
    assert.match(rejected.error.message, /Invalid connection audio-as-event/);
  }

  const wrongTimeline = graphOf('m2r11-wrong-timeline', [
    sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [link('audio', 'osc', 'audioOut', 'call', 'audioIn')], [
    trigger('bad', 0.1, 'call', 'audioIn'),
  ], { nodeId: 'call', portId: 'audioOut' });
  const timelineRejected = expandSubgraphs(wrongTimeline, catalog, planDefinitions);
  assert.equal(timelineRejected.ok, false);
  if (!timelineRejected.ok) {
    assert.equal(timelineRejected.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(timelineRejected.error.message, /can only target event inputs/);
  }

  const automation = graphOf('m2r11-automation', [
    sineNode('osc', 440),
    { id: 'call', moduleId: gateSubgraph.id, moduleVersion: gateSubgraph.version, layerId: 'main', parameters: {} },
  ], [link('audio', 'osc', 'audioOut', 'call', 'audioIn')], [
    { id: 'param', type: 'parameter.set', timeSeconds: 0.1, nodeId: 'call', parameterId: 'gain', value: 0.5 },
  ] as never, { nodeId: 'call', portId: 'audioOut' });
  const automationRejected = expandSubgraphs(automation, catalog, planDefinitions);
  assert.equal(automationRejected.ok, false);
  if (!automationRejected.ok) assert.match(automationRejected.error.message, /M2-R-12/);
});

test('event subgraphs survive a v4 save and reopen', async () => {
  const original = wrappedExternal();
  const reopened = valueOf(parseFormalProject(serializeFormalProject(project(original) as never), planDefinitions)).project;
  assert.deepEqual(reopened.graph, original);
  assert.equal(reopened.subgraphDefinitions.length, 2);
  const before = await renderTrace(expand(original));
  const after = await renderTrace(expand(reopened.graph));
  assert.deepEqual(after, before);
  assert.deepEqual(expand(reopened.graph), expand(original));
});

test('preview replay of an event subgraph is deterministic and stop releases', async () => {
  const originalAudio = globalThis.AudioContext;
  globalThis.AudioContext = PreviewContext as unknown as typeof AudioContext;
  PreviewContext.instances = [];
  try {
    const expanded = expand(wrappedExternal());
    const preview = createWebAudioPreview();
    const request = { render: { graph: expanded, durationSeconds: 1, sampleRateHz: 48000, channels: 1 as const }, gain: 1 };
    const first = await preview.startPreview(request);
    assert.equal(first.ok, true);
    const firstTrace = trace(PreviewContext.instances[PreviewContext.instances.length - 1]!);
    first.value.stop();
    const second = await preview.startPreview(request);
    assert.equal(second.ok, true);
    const secondTrace = trace(PreviewContext.instances[PreviewContext.instances.length - 1]!);
    second.value.stop();
    assert.deepEqual(secondTrace, firstTrace);
  } finally {
    globalThis.AudioContext = originalAudio;
  }
});