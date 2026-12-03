import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type {
  AgentRunRequest, AudioEngine, EngineCommand, ExecutionEvent, PreviewRequest, RenderRequest,
  Renderer, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import {
  ManualClock, MockAgentRuntime, flushMicrotasks, type DeferredReason, type ModelAdapter, type ModelReply,
} from './mock-runtime.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function graph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'agent-local', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.4 } },
    ],
    connections: [{ id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
  };
}

function fakeRenderer(): Renderer {
  return {
    backendId: 'test-double',
    async render(request: RenderRequest) {
      return {
        ok: true,
        value: {
          graphId: request.graph.graphId, revision: request.graph.revision,
          artifact: { kind: 'fixture', id: 'fake-wav' },
        },
      };
    },
    async startPreview(_request: PreviewRequest) {
      return { ok: true, value: { stop() { /* test double */ }, finished: Promise.resolve({ ok: true, value: undefined }) } };
    },
  };
}

function controllableModel() {
  let resolveReply!: (reply: ModelReply) => void;
  const promise = new Promise<ModelReply>((resolve) => { resolveReply = resolve; });
  const model: ModelAdapter = () => promise;
  return {
    model,
    reply(output: unknown, summary = 'mock plan') { resolveReply({ output, summary }); },
  };
}

interface Gate {
  readonly promise: Promise<void>;
  resolve(): void;
}

function gate(): Gate {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, resolve: () => release() };
}

const REQUEST: AgentRunRequest = {
  schemaVersion: '0.2.0',
  graphId: 'agent-local',
  expectedRevision: 0,
  instruction: '把振荡器频率改成 550 Hz',
};

const PATCH = { operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }] };

type ApplyEngine = Pick<AudioEngine, 'apply'>;

async function harness(options: {
  beforeCommit?: () => Promise<void>;
  wrapEngine?: (engine: ApplyEngine) => ApplyEngine;
  onDeferred?: (taskId: string, reason: DeferredReason) => void;
} = {}) {
  const clock = new ManualClock();
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const sdk = createPreviewEngine(core, fakeRenderer());
  const model = controllableModel();
  const base: ApplyEngine = sdk;
  const engine = options.wrapEngine === undefined ? base : options.wrapEngine(base);
  const runtime = new MockAgentRuntime({
    engine,
    model: model.model,
    timeoutMs: 1000,
    clock,
    ...(options.beforeCommit === undefined ? {} : { beforeCommit: options.beforeCommit }),
    ...(options.onDeferred === undefined ? {} : { onDeferred: options.onDeferred }),
  });
  return { clock, core, sdk, model, runtime };
}

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

test('cancel while the commit is gated never writes the graph', async () => {
  const pending = gate();
  let applyCalls = 0;
  const { runtime, model, sdk } = await harness({
    beforeCommit: () => pending.promise,
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { applyCalls += 1; return engine.apply(command); },
    }),
  });
  const before = valueOf(await sdk.readGraph('agent-local'));
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  await flushMicrotasks();
  assert.equal(runtime.phaseOf(taskId), 'planning');

  model.reply(PATCH);
  await flushMicrotasks();
  valueOf(await runtime.cancel(taskId));
  pending.resolve();
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.cancelled']);
  assert.equal(applyCalls, 0, 'the engine must not be called after a cancel');
  assert.deepEqual(valueOf(await sdk.readGraph('agent-local')), before);
  assert.equal(runtime.terminalCount(taskId), 1);
});

test('timeout while the commit is gated never writes the graph', async () => {
  const pending = gate();
  let applyCalls = 0;
  const { runtime, model, clock, sdk } = await harness({
    beforeCommit: () => pending.promise,
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { applyCalls += 1; return engine.apply(command); },
    }),
  });
  const before = valueOf(await sdk.readGraph('agent-local'));
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  await flushMicrotasks();
  model.reply(PATCH);
  await flushMicrotasks();

  await clock.advance(1500);
  pending.resolve();
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  const failed = events[2];
  assert.equal(failed!.type, 'agent.failed');
  if (failed!.type === 'agent.failed') {
    assert.equal(failed!.payload.error.code, 'INTERNAL');
    assert.match(failed!.payload.error.message, /timeout/);
  }
  assert.equal(applyCalls, 0);
  assert.deepEqual(valueOf(await sdk.readGraph('agent-local')), before);
});

test('cancel during an in-flight commit follows the real commit result', async () => {
  const pending = gate();
  let applyCalls = 0;
  const { runtime, model, sdk } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { applyCalls += 1; await pending.promise; return engine.apply(command); },
    }),
  });
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply(PATCH);
  await flushMicrotasks();
  assert.equal(runtime.phaseOf(taskId), 'committing');

  valueOf(await runtime.cancel(taskId));
  assert.equal(runtime.terminalCount(taskId), 0, 'no terminal while the commit is in flight');
  assert.equal(runtime.deferredReason(taskId), 'cancel');

  pending.resolve();
  const events = await eventsPromise;
  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'graph.committed', 'agent.succeeded']);
  const committed = events[2];
  assert.equal(committed!.type, 'graph.committed');
  if (committed!.type === 'graph.committed') {
    assert.equal(committed!.payload.revision, 1);
    assert.deepEqual(committed!.payload.operations, PATCH.operations);
  }
  const after = valueOf(await sdk.readGraph('agent-local'));
  assert.equal(after.revision, 1);
  assert.equal(after.nodes[0]!.parameters.frequency, 550);
  assert.equal(applyCalls, 1);
  assert.equal(runtime.terminalCount(taskId), 1);
});

test('timeout during an in-flight commit follows the real commit result', async () => {
  const pending = gate();
  const { runtime, model, clock, sdk } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { await pending.promise; return engine.apply(command); },
    }),
  });
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply(PATCH);
  await flushMicrotasks();
  assert.equal(runtime.phaseOf(taskId), 'committing');

  await clock.advance(1500);
  assert.equal(runtime.deferredReason(taskId), 'timeout');
  assert.equal(runtime.terminalCount(taskId), 0);

  pending.resolve();
  const events = await eventsPromise;
  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'graph.committed', 'agent.succeeded']);
  assert.equal(valueOf(await sdk.readGraph('agent-local')).revision, 1);
});

test('a commit failure during a deferred cancel reports the failure, not the cancel', async () => {
  const pending = gate();
  const { runtime, model, sdk } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { await pending.promise; return engine.apply(command); },
    }),
  });
  const before = valueOf(await sdk.readGraph('agent-local'));
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply({ operations: [{ type: 'parameter.set', nodeId: 'missing', parameterId: 'frequency', value: 550 }] });
  await flushMicrotasks();
  valueOf(await runtime.cancel(taskId));
  pending.resolve();
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  const failed = events[2];
  assert.equal(failed!.type, 'agent.failed');
  if (failed!.type === 'agent.failed') assert.equal(failed!.payload.error.code, 'NOT_FOUND');
  assert.deepEqual(valueOf(await sdk.readGraph('agent-local')), before);
  assert.equal(runtime.deferredReason(taskId), 'cancel');
});

test('repeated cancel during a commit keeps one terminal and drops the late response', async () => {
  const pending = gate();
  const { runtime, model, sdk } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { await pending.promise; return engine.apply(command); },
    }),
  });
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply(PATCH);
  await flushMicrotasks();
  valueOf(await runtime.cancel(taskId));
  valueOf(await runtime.cancel(taskId));
  assert.equal(runtime.deferredReason(taskId), 'cancel');
  pending.resolve();
  const events = await eventsPromise;

  assert.equal(runtime.terminalCount(taskId), 1);
  assert.equal(events.filter(item => item.type === 'agent.cancelled').length, 0);
  assert.equal(events.at(-1)!.type, 'agent.succeeded');
  const again = await runtime.cancel(taskId);
  assert.equal(again.ok, true);
  assert.equal(valueOf(await sdk.readGraph('agent-local')).revision, 1);
});

test('a node.add without a node field fails before the engine is called', async () => {
  let applyCalls = 0;
  const { runtime, model, sdk } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { applyCalls += 1; return engine.apply(command); },
    }),
  });
  const before = valueOf(await sdk.readGraph('agent-local'));
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply({ operations: [{ type: 'node.add' }] });
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  const failed = events[2];
  assert.equal(failed!.type, 'agent.failed');
  if (failed!.type === 'agent.failed') {
    assert.equal(failed!.payload.error.code, 'INVALID_SCHEMA');
    assert.match(failed!.payload.error.message, /operations\[0\]\.node is missing/);
  }
  assert.equal(applyCalls, 0);
  assert.deepEqual(valueOf(await sdk.readGraph('agent-local')), before);
});

test('a cancel while planning drops a later model response', async () => {
  let applyCalls = 0;
  const { runtime, model } = await harness({
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { applyCalls += 1; return engine.apply(command); },
    }),
  });
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  valueOf(await runtime.cancel(taskId));
  model.reply(PATCH);
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.cancelled']);
  await flushMicrotasks();
  assert.equal(applyCalls, 0);
  assert.equal(runtime.lateEventCount(taskId), 0);
});

test('the deferred reason is only recorded once per task', async () => {
  const pending = gate();
  const seen: DeferredReason[] = [];
  const { runtime, model } = await harness({
    onDeferred: (_taskId, reason) => { seen.push(reason); },
    wrapEngine: engine => ({
      async apply(command: EngineCommand) { await pending.promise; return engine.apply(command); },
    }),
  });
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply(PATCH);
  await flushMicrotasks();
  valueOf(await runtime.cancel(taskId));
  valueOf(await runtime.cancel(taskId));
  pending.resolve();
  await eventsPromise;
  assert.deepEqual(seen, ['cancel']);
  assert.equal(runtime.deferredReason(taskId), 'cancel');
});