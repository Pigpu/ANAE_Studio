// Records the real event stream of the local mock agent. Offline: real Core and
// public SDK, a test-double renderer and a mock model, no network or credentials.
//   node tests/agent/record-events.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type {
  ExecutionEvent, PreviewRequest, RenderRequest, Renderer, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import {
  ManualClock, MockAgentRuntime, flushMicrotasks, type ModelAdapter, type ModelReply,
} from './mock-runtime.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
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
    backendId: 'offline-test-double',
    async render(request: RenderRequest) {
      return {
        ok: true,
        value: { graphId: request.graph.graphId, revision: request.graph.revision, artifact: { kind: 'fixture', id: 'fake-wav' } },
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

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const REQUEST = {
  schemaVersion: '0.2.0' as const,
  graphId: 'agent-local',
  expectedRevision: 0,
  instruction: '把振荡器频率改成 550 Hz',
};

const PATCH = { operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }] };

async function scenario(name: string, drive: (context: {
  runtime: MockAgentRuntime;
  model: ReturnType<typeof controllableModel>;
  clock: ManualClock;
  taskId: string;
}) => Promise<void>) {
  const clock = new ManualClock();
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const engine = createPreviewEngine(core, fakeRenderer());
  const model = controllableModel();
  const runtime = new MockAgentRuntime({ engine, model: model.model, timeoutMs: 1000, clock });
  const before = valueOf(await engine.readGraph('agent-local'));
  const started = valueOf(await runtime.start(REQUEST));
  const taskId = started.taskId;
  const collection = collect(runtime.events(taskId, 0));
  await drive({ runtime, model, clock, taskId });
  const events = await collection;
  const after = valueOf(await engine.readGraph('agent-local'));
  return {
    name,
    instruction: REQUEST.instruction,
    taskId,
    events: events.map(event => ({
      sequence: event.sequence,
      type: event.type,
      payload: event.payload,
    })),
    terminalCount: runtime.terminalCount(taskId),
    droppedAfterTerminal: runtime.lateEventCount(taskId),
    graphBefore: { revision: before.revision, nodes: before.nodes },
    graphAfter: { revision: after.revision, nodes: after.nodes },
    graphUnchanged: JSON.stringify(before) === JSON.stringify(after),
  };
}

const scenarios = [];

scenarios.push(await scenario('success', async ({ model }) => {
  model.reply(PATCH, '把 osc.frequency 设为 550');
}));

scenarios.push(await scenario('timeout', async ({ clock, model }) => {
  await clock.advance(1500);
  model.reply(PATCH);            // arrives after the deadline and must be dropped
  await flushMicrotasks();
}));

scenarios.push(await scenario('cancel-then-late-response', async ({ runtime, model, taskId }) => {
  valueOf(await runtime.cancel(taskId));
  model.reply(PATCH);            // arrives after cancel and must be dropped
  await flushMicrotasks();
}));

scenarios.push(await scenario('invalid-structure', async ({ model }) => {
  model.reply({ operations: 'not-an-array' });
}));

scenarios.push(await scenario('engine-rejects-unknown-node', async ({ model }) => {
  model.reply({ operations: [{ type: 'parameter.set', nodeId: 'missing', parameterId: 'frequency', value: 550 }] });
}));

const record = {
  generatedAt: new Date().toISOString(),
  command: 'node tests/agent/record-events.ts',
  note: 'Local mock model over the public task and event contract. No real model, network or credentials.',
  contract: 'packages/contracts/src/index.ts (schemaVersion 0.2.0)',
  scenarios,
};

const output = resolve('work/m4-01/events.json');
mkdirSync(resolve('work/m4-01'), { recursive: true });
writeFileSync(output, JSON.stringify(record, null, 2));
console.log(JSON.stringify({
  output,
  scenarios: scenarios.map(item => ({
    name: item.name,
    types: item.events.map(event => event.type),
    terminalCount: item.terminalCount,
    graphUnchanged: item.graphUnchanged,
  })),
}, null, 2));