import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, Result, SoundGraph, TimelineEvent } from '../../packages/contracts/src/index.ts';
import { buildExecutionPlan, validateSoundGraph } from '../../packages/soundgraph/src/index.ts';
import {
  analyzeExportDuration, analyzeGraphDuration, createPlanWebAudioRenderer, createWebAudioPreview,
  createWebAudioRenderer,
} from '../../packages/renderer-webaudio/src/index.ts';
import { executionCapabilities } from '../../packages/sdk/src/index.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gate', version: '0.1.0', description: 'Gate',
    inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'open', kind: 'event' }, { id: 'close', kind: 'event' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 2, default: 0.5, automatable: true }],
  },
  {
    id: 'anae.mixer', version: '0.1.0', description: 'Mixer',
    inputs: [{ id: 'in1', kind: 'audio' }, { id: 'in2', kind: 'audio' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'inputs', description: 'Inputs', unit: 'unitless', minimum: 1, maximum: 2, default: 2, automatable: false }],
  },
  {
    id: 'anae.event-source', version: '0.1.0', description: 'Deterministic triggered source',
    inputs: [], outputs: [{ id: 'eventOut', kind: 'event' }],
    parameters: [
      { id: 'atSeconds', description: 'First trigger', unit: 's', minimum: 0, maximum: 30, default: 0.1, automatable: false },
      { id: 'intervalSeconds', description: 'Repeat interval', unit: 's', minimum: 0, maximum: 10, default: 0, automatable: false },
      { id: 'count', description: 'Trigger count', unit: 'unitless', minimum: 1, maximum: 16, default: 1, automatable: false },
    ],
  },
];

const layer = [{ id: 'main', name: 'Main', locked: false }];
const eventSource = (id: string, atSeconds: number, extra: Record<string, number> = {}) => ({
  id, moduleId: 'anae.event-source', moduleVersion: '0.1.0', layerId: 'main',
  parameters: { atSeconds, ...extra },
});
const sine = (id: string, frequency = 440) => ({
  id, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency },
});
const gate = (id: string) => ({ id, moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} });
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});

function eventDrivenGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'm1-06-event-driven', revision: 0, seed: 42, layers: layer,
    nodes: [
      eventSource('open-source', 0.1),
      eventSource('close-source', 0.7),
      sine('osc'),
      gate('gate'),
    ],
    connections: [
      link('open-link', 'open-source', 'eventOut', 'gate', 'open'),
      link('close-link', 'close-source', 'eventOut', 'gate', 'close'),
      link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn'),
    ],
    timeline: [],
    output: { nodeId: 'gate', portId: 'audioOut' },
  };
}

function timelineBaselineGraph(): SoundGraph {
  return {
    ...eventDrivenGraph(),
    nodes: [sine('osc'), gate('gate')],
    connections: [link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn')],
    timeline: [
      { id: 'open', type: 'trigger', timeSeconds: 0.1, target: { nodeId: 'gate', portId: 'open' } },
      { id: 'close', type: 'trigger', timeSeconds: 0.7, target: { nodeId: 'gate', portId: 'close' } },
    ],
  };
}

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

function gateTrace(context: OfflineContext): Array<{ value: number; time: number }> {
  const gateGain = context.gains.find(node => (
    node.gain.events.length >= 1
    && node.gain.events.every(event => event.kind === 'set')
    && node.gain.events[0]!.value === 0
  ));
  assert.ok(gateGain, 'the gate gain was scheduled');
  return gateGain!.gain.events.map(event => ({ value: event.value, time: event.time }));
}

async function legacyTrace(graph: SoundGraph, durationSeconds = 1): Promise<Array<{ value: number; time: number }>> {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const rendered = await renderer.render({ graph, durationSeconds, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true, rendered.ok ? '' : `${rendered.error.code}: ${rendered.error.message}`);
    return gateTrace(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

async function planTrace(graph: SoundGraph, durationSeconds = 1): Promise<Array<{ value: number; time: number }>> {
  const plan = valueOf(buildExecutionPlan(graph, definitions));
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createPlanWebAudioRenderer(() => 'wav');
    const rendered = await renderer.render({ plan, durationSeconds, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true, rendered.ok ? '' : `${rendered.error.code}: ${rendered.error.message}`);
    return gateTrace(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the product registry exposes the deterministic event source and gate event ports', () => {
  const product = baseNodeDefinitions();
  const source = product.find(definition => definition.id === 'anae.event-source');
  assert.ok(source, 'anae.event-source must be registered');
  assert.deepEqual(source!.outputs, [{ id: 'eventOut', kind: 'event' }]);
  assert.deepEqual(source!.inputs, []);
  assert.deepEqual(source!.parameters.map(parameter => parameter.id), ['atSeconds', 'intervalSeconds', 'count']);
  const gateDefinition = product.find(definition => definition.id === 'anae.gate');
  assert.deepEqual(gateDefinition!.inputs.map(port => `${port.id}:${port.kind}`), ['audioIn:audio', 'open:event', 'close:event']);
});

test('event connections validate, and unsupported payloads are located', () => {
  const graph = eventDrivenGraph();
  assert.equal(validateSoundGraph(graph, definitions).ok, true);

  const wrongKind = structuredClone(graph) as SoundGraph;
  (wrongKind.connections as unknown as Array<{ to: { portId: string } }>)[0]!.to.portId = 'audioIn';
  const wrong = validateSoundGraph(wrongKind, definitions);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error.message, /Invalid connection open-link/);

  const duplicateSource = structuredClone(graph) as SoundGraph;
  (duplicateSource.connections as unknown as Array<{ id: string; from: { nodeId: string; portId: string }; to: { nodeId: string; portId: string } }>).push({
    id: 'second-open', from: { nodeId: 'close-source', portId: 'eventOut' }, to: { nodeId: 'gate', portId: 'open' },
  });
  const duplicate = validateSoundGraph(duplicateSource, definitions);
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.match(duplicate.error.message, /already has a source/);

  const outOfRange = structuredClone(graph) as SoundGraph;
  (outOfRange.nodes as unknown as Array<{ id: string; parameters: Record<string, number> }>)[0]!.parameters.atSeconds = 99;
  const range = validateSoundGraph(outOfRange, definitions);
  assert.equal(range.ok, false);
  if (!range.ok) assert.match(range.error.message, /Parameter open-source\.atSeconds/);

  const payload = structuredClone(timelineBaselineGraph()) as SoundGraph;
  (payload.timeline as unknown as Array<TimelineEvent & { payload?: unknown }>)[0]!.payload = { velocity: 1 };
  const rejected = validateSoundGraph(payload, definitions);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(rejected.error.message, /event data/);
  }
});

test('the execution plan keeps event nodes and connections in dependency order', () => {
  const plan = valueOf(buildExecutionPlan(eventDrivenGraph(), definitions));
  assert.deepEqual(plan.order.map(step => step.id), ['open-source', 'close-source', 'osc', 'gate']);
  assert.deepEqual(plan.snapshot.connections.map(connection => connection.id), ['open-link', 'close-link', 'osc-gate']);
});

test('an event-driven gate schedules the same trace as the timeline baseline on both render paths', async () => {
  const expected = [
    { value: 0, time: 0 },
    { value: 1, time: 0.1 },
    { value: 0, time: 0.7 },
  ];
  assert.deepEqual(await legacyTrace(timelineBaselineGraph()), expected);
  assert.deepEqual(await legacyTrace(eventDrivenGraph()), expected);
  assert.deepEqual(await planTrace(timelineBaselineGraph()), expected);
  assert.deepEqual(await planTrace(eventDrivenGraph()), expected);
});

test('same-instant ordering is deterministic: timeline first, then connection order', async () => {
  const graph = eventDrivenGraph();
  (graph.nodes as unknown as Array<{ id: string; parameters: Record<string, number> }>)[0]!.parameters.atSeconds = 0.2;
  (graph.nodes as unknown as Array<{ id: string; parameters: Record<string, number> }>)[1]!.parameters.atSeconds = 0.2;
  graph.timeline = [
    { id: 'timeline-open', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'gate', portId: 'open' } },
  ];
  const trace = await legacyTrace(graph);
  // Timeline open runs first (rank 0), then the connection events in project
  // order: open-link (open) then close-link (close). Later event wins.
  assert.deepEqual(trace, [
    { value: 0, time: 0 },
    { value: 1, time: 0.2 },
    { value: 1, time: 0.2 },
    { value: 0, time: 0.2 },
  ]);
});

test('a repeated event source drives the gate repeatedly', async () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm1-06-repeat', revision: 0, seed: 42, layers: layer,
    nodes: [
      eventSource('open-source', 0.1, { intervalSeconds: 0.2, count: 3 }),
      eventSource('close-source', 0.2, { intervalSeconds: 0.2, count: 3 }),
      sine('osc'), gate('gate'),
    ],
    connections: [
      link('open-link', 'open-source', 'eventOut', 'gate', 'open'),
      link('close-link', 'close-source', 'eventOut', 'gate', 'close'),
      link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn'),
    ],
    timeline: [], output: { nodeId: 'gate', portId: 'audioOut' },
  };
  const trace = await legacyTrace(graph);
  assert.deepEqual(trace, [
    { value: 0, time: 0 },
    { value: 1, time: 0.1 },
    { value: 0, time: 0.2 },
    { value: 1, time: 0.3 },
    { value: 0, time: 0.4 },
    { value: 1, time: 0.5 },
    { value: 0, time: 0.6 },
  ]);
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 0.6 });
});

test('one event source can fan out to several gates', async () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm1-06-fanout', revision: 0, seed: 42, layers: layer,
    nodes: [
      eventSource('open-source', 0.1),
      eventSource('close-source', 0.5),
      sine('osc1', 220), sine('osc2', 330),
      gate('gate1'), gate('gate2'),
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('o1', 'open-source', 'eventOut', 'gate1', 'open'),
      link('o2', 'open-source', 'eventOut', 'gate2', 'open'),
      link('c1', 'close-source', 'eventOut', 'gate1', 'close'),
      link('c2', 'close-source', 'eventOut', 'gate2', 'close'),
      link('a1', 'osc1', 'audioOut', 'gate1', 'audioIn'),
      link('a2', 'osc2', 'audioOut', 'gate2', 'audioIn'),
      link('g1-mix', 'gate1', 'audioOut', 'mix', 'in1'),
      link('g2-mix', 'gate2', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const rendered = await renderer.render({ graph, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true);
    const gates = OfflineContext.last!.gains.filter(node => (
      node.gain.events.length >= 1
      && node.gain.events.every(event => event.kind === 'set')
      && node.gain.events[0]!.value === 0
    ));
    assert.equal(gates.length, 2);
    for (const node of gates) {
      assert.deepEqual(node.gain.events.map(event => ({ value: event.value, time: event.time })), [
        { value: 0, time: 0 }, { value: 1, time: 0.1 }, { value: 0, time: 0.5 },
      ]);
    }
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('unconnected event inputs leave the gate closed and the graph executable', async () => {
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm1-06-unconnected', revision: 0, seed: 42, layers: layer,
    nodes: [sine('osc'), gate('gate')],
    connections: [link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn')],
    timeline: [], output: { nodeId: 'gate', portId: 'audioOut' },
  };
  assert.equal(validateSoundGraph(graph, definitions).ok, true);
  assert.deepEqual(await legacyTrace(graph), [{ value: 0, time: 0 }]);
  assert.deepEqual(valueOf(analyzeGraphDuration(graph)), { kind: 'finite', seconds: 0 });
  assert.deepEqual(valueOf(analyzeExportDuration(graph, undefined, 48000)), { kind: 'finite', seconds: 0 });
});

test('renderer diagnostics locate wrong event sources and out-of-range times', async () => {
  const wrongType: SoundGraph = {
    ...eventDrivenGraph(),
    nodes: [sine('osc'), sine('not-a-producer'), gate('gate')],
    connections: [
      link('wrong-link', 'not-a-producer', 'audioOut', 'gate', 'open'),
      link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn'),
    ],
  };
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const wrong = await renderer.render({ graph: wrongType, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(wrong.ok, false);
    if (!wrong.ok) {
      assert.equal(wrong.error.code, 'UNSUPPORTED_CAPABILITY');
      assert.match(wrong.error.message, /not an event producer/);
    }
    const outOfRange = eventDrivenGraph();
    (outOfRange.nodes as unknown as Array<{ id: string; parameters: Record<string, number> }>)[0]!.parameters.atSeconds = 99;
    const range = await renderer.render({ graph: outOfRange, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(range.ok, false);
    if (!range.ok) {
      assert.equal(range.error.code, 'INVALID_GRAPH');
      assert.match(range.error.message, /Event source open-source atSeconds/);
    }
  } finally {
    globalThis.OfflineAudioContext = original;
  }
});

test('preview and offline rendering compile the same event trace, and replay is deterministic', async () => {
  const original = globalThis.AudioContext;
  globalThis.AudioContext = PreviewContext as unknown as typeof AudioContext;
  PreviewContext.instances = [];
  try {
    const preview = createWebAudioPreview();
    const request = { render: { graph: eventDrivenGraph(), durationSeconds: 1, sampleRateHz: 48000, channels: 1 as const }, gain: 1 };
    const first = await preview.startPreview(request);
    assert.equal(first.ok, true);
    const firstContext = PreviewContext.instances[PreviewContext.instances.length - 1]!;
    const firstRaw = gateTrace(firstContext as unknown as OfflineContext);
    const offset = firstRaw[0]!.time;
    const normalize = (trace: Array<{ value: number; time: number }>) => trace.map(event => ({ value: event.value, time: Math.round((event.time - offset) * 1e9) / 1e9 }));
    const firstTrace = normalize(firstRaw);
    assert.deepEqual(firstTrace, [{ value: 0, time: 0 }, { value: 1, time: 0.1 }, { value: 0, time: 0.7 }]);
    first.value.stop();

    const second = await preview.startPreview(request);
    assert.equal(second.ok, true);
    const secondContext = PreviewContext.instances[PreviewContext.instances.length - 1]!;
    assert.deepEqual(normalize(gateTrace(secondContext as unknown as OfflineContext)), firstTrace);
    second.value.stop();
  } finally {
    globalThis.AudioContext = original;
  }
});

test('duration analysis uses the same event semantics for timeline and connections', () => {
  const event = valueOf(analyzeGraphDuration(eventDrivenGraph()));
  const timeline = valueOf(analyzeGraphDuration(timelineBaselineGraph()));
  assert.deepEqual(event, timeline);
  assert.deepEqual(event, { kind: 'finite', seconds: 0.7 });
  assert.deepEqual(
    valueOf(analyzeExportDuration(eventDrivenGraph(), undefined, 48000)),
    valueOf(analyzeExportDuration(timelineBaselineGraph(), undefined, 48000)),
  );
});

test('the capability query documents node events and unsupported payload data', () => {
  const capabilities = executionCapabilities();
  assert.equal(capabilities.timelineEvents.trigger.status, 'supported');
  assert.equal(capabilities.timelineEvents['parameter.set'].status, 'unsupported');
  assert.equal(capabilities.nodeEvents.status, 'supported');
  assert.equal(capabilities.nodeEvents.eventData.status, 'unsupported');
  assert.match(capabilities.nodeEvents.eventData.diagnostic ?? '', /payload/i);
});