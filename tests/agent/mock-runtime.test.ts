import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type {
  ExecutionEvent, PreviewRequest, RenderRequest, Renderer, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import {
  ManualClock, MockAgentRuntime, flushMicrotasks, parseAgentOutput,
  type ModelAdapter, type ModelReply,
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
      return {
        ok: true,
        value: { stop() { /* test double */ }, finished: Promise.resolve({ ok: true, value: undefined }) },
      };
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

async function harness() {
  const clock = new ManualClock();
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const engine = createPreviewEngine(core, fakeRenderer());
  const model = controllableModel();
  const runtime = new MockAgentRuntime({ engine, model: model.model, timeoutMs: 1000, clock });
  return { clock, core, engine, model, runtime };
}

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

type EventOf<T extends ExecutionEvent['type']> = Extract<ExecutionEvent, { type: T }>;

function eventOfType<T extends ExecutionEvent['type']>(events: readonly ExecutionEvent[], type: T): EventOf<T> {
  const found = events.find(item => item.type === type);
  assert.ok(found, `missing event ${type}`);
  return found as EventOf<T>;
}

const REQUEST = {
  schemaVersion: '0.2.0' as const,
  graphId: 'agent-local',
  expectedRevision: 0,
  instruction: '把振荡器频率改成 550 Hz',
};

const PATCH = { operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }] };

test('one text task runs from created to completed and commits exactly once', async () => {
  const { runtime, engine, model } = await harness();
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply(PATCH, '�?osc.frequency 设为 550');
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'graph.committed', 'agent.succeeded']);
  assert.deepEqual(events.map(item => item.sequence), [1, 2, 3, 4]);
  assert.equal(events.every(item => item.taskId === taskId), true);
  assert.equal(events.every(item => item.schemaVersion === '0.2.0'), true);
  assert.equal(eventOfType(events, 'agent.started').payload.mode, 'mock');
  assert.deepEqual(eventOfType(events, 'graph.committed').payload.operations, PATCH.operations);
  assert.equal(eventOfType(events, 'agent.succeeded').payload.revision, 1);

  const after = valueOf(await engine.readGraph('agent-local'));
  assert.equal(after.revision, 1);
  assert.equal(after.nodes[0]!.parameters.frequency, 550);
  assert.equal(runtime.terminalCount(taskId), 1);
  assert.equal(runtime.lateEventCount(taskId), 0);
});

test('a timeout ends the task once and leaves the graph untouched', async () => {
  const { runtime, engine, clock, model } = await harness();
  const before = valueOf(await engine.readGraph('agent-local'));
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  await clock.advance(1500);
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  assert.equal(eventOfType(events, 'agent.failed').payload.error.code, 'INTERNAL');
  assert.match(eventOfType(events, 'agent.failed').payload.error.message, /timeout/);
  assert.equal(runtime.terminalCount(taskId), 1);

  // The model answers after the deadline: no second terminal, no commit.
  model.reply(PATCH);
  await flushMicrotasks();
  const replay = await collect(runtime.events(taskId, 0));
  assert.deepEqual(replay.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  assert.deepEqual(valueOf(await engine.readGraph('agent-local')), before);
});

test('cancel ends the task once and a late response is dropped', async () => {
  const { runtime, engine, model } = await harness();
  const before = valueOf(await engine.readGraph('agent-local'));
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  valueOf(await runtime.cancel(taskId));
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.cancelled']);
  assert.match(eventOfType(events, 'agent.cancelled').payload.reason, /cancel/);

  model.reply(PATCH);
  await flushMicrotasks();
  const replay = await collect(runtime.events(taskId, 0));
  assert.deepEqual(replay.map(item => item.type), ['agent.started', 'agent.plan', 'agent.cancelled']);
  assert.deepEqual(valueOf(await engine.readGraph('agent-local')), before);
  assert.equal(runtime.terminalCount(taskId), 1);

  const again = await runtime.cancel(taskId);
  assert.equal(again.ok, true, 'cancelling a finished task stays idempotent');
  const missing = await runtime.cancel('task-unknown');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, 'NOT_FOUND');
});

test('an invalid model structure fails the task without committing anything', async () => {
  const { runtime, engine, model } = await harness();
  const before = valueOf(await engine.readGraph('agent-local'));
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply({ operations: 'not-an-array' });
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  assert.equal(eventOfType(events, 'agent.failed').payload.error.code, 'INVALID_SCHEMA');
  assert.match(eventOfType(events, 'agent.failed').payload.error.message, /operations array/);
  assert.equal(events.some(item => item.type === 'graph.committed'), false);
  assert.deepEqual(valueOf(await engine.readGraph('agent-local')), before);
  assert.equal(runtime.terminalCount(taskId), 1);
});

test('the engine still rejects an unknown node before any commit event', async () => {
  const { runtime, engine, model } = await harness();
  const before = valueOf(await engine.readGraph('agent-local'));
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const eventsPromise = collect(runtime.events(taskId, 0));
  model.reply({ operations: [{ type: 'parameter.set', nodeId: 'missing', parameterId: 'frequency', value: 550 }] });
  const events = await eventsPromise;

  assert.deepEqual(events.map(item => item.type), ['agent.started', 'agent.plan', 'agent.failed']);
  assert.equal(eventOfType(events, 'agent.failed').payload.error.code, 'NOT_FOUND');
  assert.equal(events.some(item => item.type === 'graph.committed'), false);
  assert.deepEqual(valueOf(await engine.readGraph('agent-local')), before);
});

test('the event cursor resumes without gaps or duplicates and the order is stable', async () => {
  const first = await harness();
  const started = valueOf(await first.runtime.start(REQUEST));
  const taskId = started.taskId;
  const allPromise = collect(first.runtime.events(taskId, 0));
  first.model.reply(PATCH);
  const all = await allPromise;

  const tail = await collect(first.runtime.events(taskId, 2));
  assert.deepEqual(tail.map(item => item.sequence), [3, 4]);
  assert.deepEqual(tail, all.slice(2));

  const second = await harness();
  const secondStarted = valueOf(await second.runtime.start(REQUEST));
  const secondEventsPromise = collect(second.runtime.events(secondStarted.taskId, 0));
  second.model.reply(PATCH);
  const secondEvents = await secondEventsPromise;
  assert.deepEqual(secondEvents.map(item => item.type), all.map(item => item.type));
});

test('the agent output validator rejects null operations and unknown operation types', () => {
  const nullEntry = parseAgentOutput({ operations: [null] });
  assert.equal(nullEntry.ok, false);
  if (!nullEntry.ok) assert.match(nullEntry.error.message, /operations\[0\]/);

  const unknownType = parseAgentOutput({ operations: [{ type: 'graph.rewrite' }] });
  assert.equal(unknownType.ok, false);
  if (!unknownType.ok) assert.match(unknownType.error.message, /operations\[0\]\.type/);

  const empty = parseAgentOutput({ operations: [] });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error.message, /no operations/);

  const valid = parseAgentOutput(PATCH);
  assert.equal(valid.ok, true);
});