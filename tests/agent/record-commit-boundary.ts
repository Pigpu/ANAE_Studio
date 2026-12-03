// Records the commit-boundary event stream for M4-01b. Offline: real Core and
// public SDK, mock model, no network. Run with:
//   node tests/agent/record-commit-boundary.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
      return { ok: true, value: { graphId: request.graph.graphId, revision: request.graph.revision, artifact: { kind: 'fixture', id: 'fake-wav' } } };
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
  return { model, reply(output: unknown, summary = 'mock plan') { resolveReply({ output, summary }); } };
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, resolve: () => release() };
}

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const REQUEST: AgentRunRequest = {
  schemaVersion: '0.2.0',
  graphId: 'agent-local',
  expectedRevision: 0,
  instruction: '把振荡器频率改成 550 Hz',
};

const PATCH = { operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }] };

interface ScenarioOptions {
  readonly gateBeforeCommit: boolean;
  readonly delayCommit: boolean;
  readonly trigger: "cancel" | "timeout" | "none";
  readonly output: unknown;
}

async function runScenario(name: string, options: ScenarioOptions) {
  const clock = new ManualClock();
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const sdk = createPreviewEngine(core, fakeRenderer());
  const model = controllableModel();
  const deferred: DeferredReason[] = [];
  let applyCalls = 0;
  const pending = gate();
  const engine = options.delayCommit
    ? {
      async apply(command: EngineCommand) { applyCalls += 1; await pending.promise; return sdk.apply(command); },
    }
    : {
      async apply(command: EngineCommand) { applyCalls += 1; return sdk.apply(command); },
    };
  const runtime = new MockAgentRuntime({
    engine: engine as Pick<AudioEngine, "apply">,
    model: model.model,
    timeoutMs: 1000,
    clock,
    ...(options.gateBeforeCommit ? { beforeCommit: () => pending.promise } : {}),
    onDeferred: (_taskId, reason) => { deferred.push(reason); },
  });
  const before = valueOf(await sdk.readGraph('agent-local'));
  const taskId = valueOf(await runtime.start(REQUEST)).taskId;
  const collection = collect(runtime.events(taskId, 0));
  await flushMicrotasks();
  model.reply(options.output);
  await flushMicrotasks();
  if (options.trigger === "cancel") valueOf(await runtime.cancel(taskId));
  if (options.trigger === "timeout") await clock.advance(1500);
  const phaseAtTrigger = runtime.phaseOf(taskId);
  if (options.gateBeforeCommit || options.delayCommit) pending.resolve();
  const events = await collection;
  const after = valueOf(await sdk.readGraph('agent-local'));
  return {
    name,
    trigger: options.trigger,
    gateBeforeCommit: options.gateBeforeCommit,
    delayedCommit: options.delayCommit,
    phaseAtTrigger,
    applyCalls,
    deferredReasons: deferred,
    terminalCount: runtime.terminalCount(taskId),
    events: events.map(event => ({ sequence: event.sequence, type: event.type, payload: event.payload })),
    graphBefore: { revision: before.revision, nodes: before.nodes },
    graphAfter: { revision: after.revision, nodes: after.nodes },
    graphUnchanged: JSON.stringify(before) === JSON.stringify(after),
  };
}

const scenarios = [
  await runScenario("cancel-before-commit", { gateBeforeCommit: true, delayCommit: false, trigger: "cancel", output: PATCH }),
  await runScenario("timeout-before-commit", { gateBeforeCommit: true, delayCommit: false, trigger: "timeout", output: PATCH }),
  await runScenario("cancel-during-commit", { gateBeforeCommit: false, delayCommit: true, trigger: "cancel", output: PATCH }),
  await runScenario("timeout-during-commit", { gateBeforeCommit: false, delayCommit: true, trigger: "timeout", output: PATCH }),
  await runScenario("commit-failure-after-cancel", {
    gateBeforeCommit: false, delayCommit: true, trigger: "cancel",
    output: { operations: [{ type: "parameter.set", nodeId: "missing", parameterId: "frequency", value: 550 }] },
  }),
  await runScenario("malformed-node-add", { gateBeforeCommit: false, delayCommit: false, trigger: "none", output: { operations: [{ type: "node.add" }] } }),
];

const record = {
  generatedAt: new Date().toISOString(),
  command: 'node tests/agent/record-commit-boundary.ts',
  note: 'Local mock model over the public task and event contract. No real model, network or credentials.',
  contract: 'packages/contracts/src/index.ts (schemaVersion 0.2.0)',
  contractSuggestions: [
    {
      gap: 'timeout error code',
      suggestion: 'Add "TIMEOUT" to ContractError["code"] and report a deadline as agent.failed with code "TIMEOUT".',
      compatibility: 'Additive enum value; existing codes and event types unchanged.',
    },
    {
      gap: 'cancel during an in-flight commit',
      suggestion: 'Document that cancel only takes effect before the commit starts; after graph.apply begins, the terminal follows the real commit result and still emits graph.committed on success.',
      compatibility: 'Documentation only; no new event fields. An optional agent.cancel.requested event would need review.',
    },
    {
      gap: 'structured agent output',
      suggestion: 'Declare AgentProposal { operations: EngineCommand["operations"] } and require validation before graph.apply; a malformed envelope fails with INVALID_SCHEMA.',
      compatibility: 'New type; existing events and codes unchanged.',
    },
  ],
  scenarios,
};

const output = resolve('work/m4-01b/events.json');
mkdirSync(resolve('work/m4-01b'), { recursive: true });
writeFileSync(output, JSON.stringify(record, null, 2));
console.log(JSON.stringify({
  output,
  scenarios: scenarios.map(item => ({
    name: item.name,
    types: item.events.map(event => event.type),
    applyCalls: item.applyCalls,
    deferred: item.deferredReasons,
    terminalCount: item.terminalCount,
    graphUnchanged: item.graphUnchanged,
  })),
}, null, 2));