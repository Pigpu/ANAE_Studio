import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RenderResult, Result } from '../../packages/contracts/src/index.ts';
import {
  analyzeExportDuration, analyzeGraphDuration, analyzePlanDuration, analyzePlanExportDuration,
  createPlanWebAudioRenderer, createWebAudioRenderer,
} from '../../packages/renderer-webaudio/src/index.ts';
import {
  fixedSeedNoiseGraph, missingSampleGraph, planFor, planRequest, sharedEnvelopeGraph, triggerGraph,
} from '../fixtures/plan-render/harness.ts';

test('fixture plans keep their render snapshot independent from the source', () => {
  for (const source of [sharedEnvelopeGraph(), fixedSeedNoiseGraph(), triggerGraph()]) {
    const plan = planFor(source);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.deepEqual(plan.value.snapshot, source);
    assert.equal(plan.value.snapshot.seed, source.seed);
    assert.deepEqual(plan.value.snapshot.timeline.map(event => event.id), source.timeline.map(event => event.id));
    (source.nodes[0]!.parameters as Record<string, number>).frequency = 999;
    assert.notEqual(plan.value.snapshot.nodes[0]!.parameters.frequency, 999);
  }
});

test('a plan render request reads every graph field from the snapshot', () => {
  const source = sharedEnvelopeGraph();
  const plan = planFor(source);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const request = planRequest(plan.value, 1, 2);
  assert.equal(request.graph, plan.value.snapshot);
  assert.equal(request.sampleRateHz, 48000);
  assert.equal(request.channels, 2);
  const renderer = createWebAudioRenderer(() => 'unused');
  assert.equal(renderer.backendId, 'webaudio');
  (source.nodes[0]!.parameters as Record<string, number>).frequency = 660;
  assert.equal(request.graph.nodes[0]?.parameters.frequency, 440);
});

test('fixed seed, envelopes and trigger order survive the snapshot', () => {
  const noise = planFor(fixedSeedNoiseGraph());
  assert.ok(noise.ok);
  if (!noise.ok) return;
  assert.equal(noise.value.snapshot.seed, 12345);
  const shared = planFor(sharedEnvelopeGraph());
  assert.ok(shared.ok);
  if (!shared.ok) return;
  const left = shared.value.snapshot.nodes.find(node => node.id === 'left');
  assert.deepEqual(left?.envelopes?.gain, [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.5, value: 0.4 }]);
  const trigger = planFor(triggerGraph());
  assert.ok(trigger.ok);
  if (!trigger.ok) return;
  assert.deepEqual(trigger.value.snapshot.timeline.map(event => event.id), ['open-first', 'close-second']);
  assert.deepEqual(trigger.value.snapshot.timeline.map(event => event.timeSeconds), [0.1, 0.7]);
});

test('missing sample diagnostics are the same from the original and the plan snapshot', () => {
  const source = missingSampleGraph();
  const plan = planFor(source);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const original = analyzeGraphDuration(source);
  const snapshot = analyzeGraphDuration(plan.value.snapshot);
  assert.equal(original.ok, false);
  assert.equal(snapshot.ok, false);
  if (!original.ok && !snapshot.ok) {
    assert.equal(snapshot.error.code, original.error.code);
    assert.equal(snapshot.error.message, original.error.message);
    assert.match(snapshot.error.message, /Sample 1 is missing/);
  }
});

test('the nested snapshot stays frozen at runtime', () => {
  const plan = planFor(sharedEnvelopeGraph());
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const snapshot = plan.value.snapshot as unknown as import('../../packages/contracts/src/index.ts').SoundGraph;
  const left = snapshot.nodes.find(node => node.id === 'left')!;
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.nodes), true);
  assert.equal(Object.isFrozen(snapshot.nodes[0]), true);
  assert.equal(Object.isFrozen(snapshot.nodes[0]!.parameters), true);
  assert.equal(Object.isFrozen(left.envelopes!.gain), true);
  assert.equal(Object.isFrozen(left.envelopes!.gain![0]), true);
  assert.equal(Object.isFrozen(snapshot.connections[0]), true);
  assert.equal(Object.isFrozen(snapshot.connections[0]!.to), true);
  assert.equal(Object.isFrozen(snapshot.timeline[0]), true);
  assert.throws(() => { snapshot.connections[0]!.to.portId = 'other'; });
  assert.throws(() => { snapshot.nodes[0]!.parameters = {}; });
  assert.throws(() => { (snapshot.nodes[0]!.parameters as Record<string, number>).frequency = 1; });
  assert.throws(() => { left.envelopes!.gain![0]!.value = 0; });
  assert.throws(() => { snapshot.timeline[0]!.timeSeconds = 0; });
  assert.throws(() => { snapshot.layers[0]!.name = 'Other'; });
  assert.throws(() => { snapshot.output!.nodeId = 'other'; });
});

test('two plans do not share arrays or records', () => {
  const source = fixedSeedNoiseGraph();
  const first = planFor(source);
  const second = planFor(source);
  assert.ok(first.ok && second.ok);
  if (!first.ok || !second.ok) return;
  assert.notEqual(first.value.snapshot, second.value.snapshot);
  assert.notEqual(first.value.snapshot.nodes, second.value.snapshot.nodes);
  assert.throws(() => { (first.value.snapshot.nodes as unknown as unknown[]).push({}); });
});

class PlanParameter {
  readonly events: number[] = [];
  setValueAtTime(value: number) { this.events.push(value); }
  linearRampToValueAtTime(value: number) { this.events.push(value); }
  cancelScheduledValues() { this.events.length = 0; }
}
class PlanNode {
  readonly connections: PlanNode[] = [];
  onended: (() => void) | null = null;
  connect(other: PlanNode) { this.connections.push(other); return other; }
  disconnect() {}
  start() {}
  stop() {}
}
class PlanGain extends PlanNode { readonly gain = new PlanParameter(); }
class PlanOscillator extends PlanNode { type: OscillatorType = 'sine'; readonly frequency = new PlanParameter(); }
class PlanBufferSource extends PlanNode { buffer: PlanBuffer | null = null; }
class PlanBuffer {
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
class PlanOfflineContext {
  readonly destination = new PlanNode();
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames;
    this.sampleRate = sampleRate;
  }
  createGain() { return new PlanGain(); }
  createOscillator() { return new PlanOscillator(); }
  createBuffer(_channels: number, length: number, sampleRate: number) { return new PlanBuffer(length, sampleRate); }
  createBufferSource() { return new PlanBufferSource(); }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
async function renderPlanToBlob(plan: unknown, sampleRateHz = 48000): Promise<{ result: Result<RenderResult>; blob: Blob | undefined }> {
  let context: PlanOfflineContext | undefined;
  class Capture extends PlanOfflineContext {
    constructor(channels: number, frames: number, rate: number) { super(channels, frames, rate); context = this; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Capture as unknown as typeof OfflineAudioContext;
  try {
    let blob: Blob | undefined;
    const renderer = createPlanWebAudioRenderer(wav => { blob = wav; return 'wav'; });
    const result = await renderer.render({
      plan: plan as { order: readonly { id: string }[]; snapshot: import('../../packages/contracts/src/index.ts').SoundGraph },
      durationSeconds: 1,
      sampleRateHz,
      channels: 1,
    });
    return { result, blob };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

test('the plan renderer prepares nodes in dependency order and rejects a reversed plan', async () => {
  const plan = planFor(fixedSeedNoiseGraph());
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const rendered = await renderPlanToBlob(plan.value);
  assert.ok(rendered.result.ok);
  assert.equal(rendered.blob?.size, 44 + 48000 * 2);

  const reversed = { order: [...plan.value.order].reverse(), snapshot: plan.value.snapshot };
  const rejected = await renderPlanToBlob(reversed);
  assert.equal(rejected.result.ok, false);
  if (!rejected.result.ok) {
    assert.equal(rejected.result.error.code, 'INVALID_GRAPH');
    assert.match(rejected.result.error.message, /before its input/);
  }
});

test('unconnected nodes do not add a planned render error', async () => {
  const graph = fixedSeedNoiseGraph();
  const unconnected = {
    ...graph,
    nodes: [
      ...graph.nodes,
      { id: 'unused', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    ],
  };
  const plan = planFor(unconnected);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const rendered = await renderPlanToBlob(plan.value);
  assert.ok(rendered.result.ok);
});

test('planned durations and missing-sample diagnostics match the legacy path', () => {
  for (const source of [sharedEnvelopeGraph(), fixedSeedNoiseGraph(), triggerGraph()]) {
    const plan = planFor(source);
    assert.ok(plan.ok);
    if (!plan.ok) return;
    assert.deepEqual(analyzePlanDuration(plan.value), analyzeGraphDuration(source));
    assert.deepEqual(
      analyzePlanExportDuration(plan.value, undefined, 48000),
      analyzeExportDuration(source, undefined, 48000),
    );
  }
  const missing = missingSampleGraph();
  const plan = planFor(missing);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const legacy = analyzeGraphDuration(missing);
  const planned = analyzePlanDuration(plan.value);
  assert.equal(legacy.ok, false);
  assert.equal(planned.ok, false);
  if (!legacy.ok && !planned.ok) {
    assert.equal(planned.error.code, legacy.error.code);
    assert.equal(planned.error.message, legacy.error.message);
  }
});

class RecordingRenderer {
  readonly requests: unknown[] = [];
  readonly backendId = 'recording';
  async render(request: unknown): Promise<Result<RenderResult>> {
    this.requests.push(request);
    return { ok: false, error: { code: 'CANCELLED', message: 'test' } };
  }
  async startPreview(): Promise<never> { throw new Error('not used'); }
}

test('the test entry can route a plan to an existing renderer interface', async () => {
  const plan = planFor(sharedEnvelopeGraph());
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const renderer = new RecordingRenderer();
  await renderer.render(planRequest(plan.value));
  assert.equal((renderer.requests[0] as { graph: unknown }).graph, plan.value.snapshot);
});