import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutionEvent, Result } from '../../../packages/contracts/src/index.ts';
import type { ProviderReply, TextProvider } from '../src/provider.ts';
import { AgentTaskService, type AgentTaskRequest, type ServiceClock } from '../src/service.ts';

function valueOfTask(result: Result<{ taskId: string }>): string {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value.taskId;
}

class ManualClock implements ServiceClock {
  private time = 0;
  private timers: Array<{ at: number; callback: () => void; cancelled: boolean }> = [];

  now(): number {
    return this.time;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { at: this.time + delayMs, callback, cancelled: false };
    this.timers.push(timer);
    return () => { timer.cancelled = true; };
  }

  async advance(delayMs: number): Promise<void> {
    const target = this.time + delayMs;
    for (;;) {
      const due = this.timers.filter(timer => !timer.cancelled && timer.at <= target).sort((left, right) => left.at - right.at)[0];
      if (due === undefined) break;
      this.timers = this.timers.filter(timer => timer !== due);
      this.time = due.at;
      due.callback();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    this.time = target;
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

const REQUEST: AgentTaskRequest = {
  graphId: 'agent-draft',
  expectedRevision: 0,
  instruction: '在输出前加一个增益，把音量调低',
  graph: {
    graphId: 'agent-draft', revision: 0, nodeCount: 1,
    modules: ['anae.sine@0.1.0'], output: { nodeId: 'osc', portId: 'audioOut' },
  },
};

const REPLY: ProviderReply = {
  tools: [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 0.25 } },
    { tool: 'connect', connectionId: 'osc-agent-gain', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' } },
    { tool: 'set-output', output: { nodeId: 'agent-gain', portId: 'audioOut' } },
  ],
  model: 'stub-model',
  latencyMs: 12,
  rawText: '{"tools":[...]}',
};

function stub(impl: (signal: AbortSignal) => Promise<import('../../../packages/contracts/src/index.ts').Result<ProviderReply>>): TextProvider {
  return { id: 'stub', complete: ({ signal }) => impl(signal) };
}

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

test('a suggestion-only task publishes started, tool and success events in order', async () => {
  const service = new AgentTaskService({ provider: stub(async () => ({ ok: true, value: REPLY })), mode: 'real' });
  const started = await service.start(REQUEST);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const events = await collect(service.events(started.value.taskId, 0));
  assert.deepEqual(events.map(event => event.type), [
    'agent.started', 'agent.plan', 'agent.tool.started', 'agent.tool.finished', 'agent.succeeded',
  ]);
  assert.deepEqual(events.map(event => event.sequence), [1, 2, 3, 4, 5]);
  const snapshot = service.snapshot(started.value.taskId);
  assert.equal(snapshot.ok, true);
  if (snapshot.ok) {
    assert.equal(snapshot.value.status, 'succeeded');
    assert.equal(snapshot.value.result?.tools.length, 3);
    assert.equal(snapshot.value.result?.model, 'stub-model');
    assert.equal(snapshot.value.result?.source, 'provider');
  }
});

test('an authentication failure ends the task once with a clear error', async () => {
  const service = new AgentTaskService({
    provider: stub(async () => ({ ok: false, error: { code: 'INTERNAL', message: 'provider authentication failed (401).' } })),
  });
  const started = await service.start(REQUEST);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const events = await collect(service.events(started.value.taskId, 0));
  assert.deepEqual(events.map(event => event.type), [
    'agent.started', 'agent.plan', 'agent.tool.started', 'agent.tool.finished', 'agent.failed',
  ]);
  assert.equal(events.filter(event => event.type === 'agent.failed').length, 1);
  const snapshot = service.snapshot(started.value.taskId);
  if (snapshot.ok) assert.match(snapshot.value.error?.message ?? '', /authentication failed/);
});

test('the service timeout ends a slow task and drops the late reply', async () => {
  const clock = new ManualClock();
  let resolveLate!: (value: { ok: true; value: ProviderReply }) => void;
  const pending = new Promise<{ ok: true; value: ProviderReply }>((resolve) => { resolveLate = resolve; });
  const service = new AgentTaskService({ provider: stub(async () => pending), timeoutMs: 800, clock });
  const started = await service.start(REQUEST);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const taskId = started.value.taskId;
  const eventsPromise = collect(service.events(taskId, 0));
  await clock.advance(1200);
  const events = await eventsPromise;
  assert.equal(events.at(-1)?.type, 'agent.failed');
  assert.match(String((events.at(-1)?.payload as { error: { message: string } }).error.message), /timeout/);

  resolveLate({ ok: true, value: REPLY });
  await new Promise(resolve => setImmediate(resolve));
  const replay = await collect(service.events(taskId, 0));
  assert.equal(replay.length, events.length, 'a late reply must not add events');
  assert.equal(service.lateEventCount(taskId), 0);
});

test('cancel ends the task once and a late reply is ignored', async () => {
  let resolveLate!: (value: { ok: true; value: ProviderReply }) => void;
  const pending = new Promise<{ ok: true; value: ProviderReply }>((resolve) => { resolveLate = resolve; });
  const service = new AgentTaskService({ provider: stub(async () => pending) });
  const started = await service.start(REQUEST);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const taskId = started.value.taskId;
  const eventsPromise = collect(service.events(taskId, 0));
  const cancelled = await service.cancel(taskId);
  assert.equal(cancelled.ok, true);
  const events = await eventsPromise;
  assert.deepEqual(events.map(event => event.type), [
    'agent.started', 'agent.plan', 'agent.tool.started', 'agent.tool.finished', 'agent.cancelled',
  ]);
  assert.equal(events.filter(event => event.type === 'agent.cancelled').length, 1);

  resolveLate({ ok: true, value: REPLY });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await collect(service.events(taskId, 0))).length, events.length);
  assert.equal((await service.cancel(taskId)).ok, true, 'cancelling a finished task stays idempotent');
  const missing = await service.cancel('task-unknown');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, 'NOT_FOUND');
});

test('a malformed provider reply fails the task without a result', async () => {
  const service = new AgentTaskService({
    provider: stub(async () => ({ ok: false, error: { code: 'INVALID_SCHEMA', message: 'Assistant content is not a JSON proposal.' } })),
  });
  const started = await service.start(REQUEST);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const events = await collect(service.events(started.value.taskId, 0));
  assert.equal(events.at(-1)?.type, 'agent.failed');
  assert.equal((events.at(-1)?.payload as { error: { code: string } }).error.code, 'INVALID_SCHEMA');
  const snapshot = service.snapshot(started.value.taskId);
  if (snapshot.ok) {
    assert.equal(snapshot.value.status, 'failed');
    assert.equal(snapshot.value.result, undefined);
  }
});

test('an empty instruction is rejected before a task is created', async () => {
  const service = new AgentTaskService({ provider: stub(async () => ({ ok: true, value: REPLY })) });
  const invalid = await service.start({ ...REQUEST, instruction: '   ' });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.error.code, 'INVALID_SCHEMA');
});

test('snapshots label the task source from mode and provider', async () => {
  const realService = new AgentTaskService({ provider: stub(async () => ({ ok: true, value: REPLY })), mode: 'real' });
  const realTask = valueOfTask(await realService.start(REQUEST));
  const realSnapshot = realService.snapshot(realTask);
  assert.equal(realSnapshot.ok, true);
  if (realSnapshot.ok) {
    assert.equal(realSnapshot.value.source, 'real');
    assert.equal(realSnapshot.value.mode, 'real');
    assert.equal(realSnapshot.value.provider, 'stub');
  }

  const scripted = { id: 'scripted', complete: async () => ({ ok: true as const, value: REPLY }) };
  const scriptedService = new AgentTaskService({ provider: scripted, mode: 'mock' });
  const scriptedTask = valueOfTask(await scriptedService.start(REQUEST));
  const scriptedSnapshot = scriptedService.snapshot(scriptedTask);
  assert.equal(scriptedSnapshot.ok, true);
  if (scriptedSnapshot.ok) {
    assert.equal(scriptedSnapshot.value.source, 'scripted');
    assert.equal(scriptedSnapshot.value.mode, 'mock');
    assert.equal(scriptedSnapshot.value.provider, 'scripted');
  }
});