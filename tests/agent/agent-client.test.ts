import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutionEvent, SoundGraph } from '../../packages/contracts/src/index.ts';
import type { AgentToolCall } from '../../packages/agent-tools/src/index.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import {
  AgentTaskClient, buildGraphSummary, canAcceptReply, fetchSuggestion, mergeEvents,
  sourceFromHealth, sourceLabel, terminalEventCount,
} from '../../packages/agent-client/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

function graph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'agent-draft', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
    connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
  };
}

const TOOLS: AgentToolCall[] = [
  { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 0.25 } },
  { tool: 'connect', connectionId: 'osc-agent-gain', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' } },
  { tool: 'set-output', output: { nodeId: 'agent-gain', portId: 'audioOut' } },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('the graph summary carries the exact gain module the model may add', () => {
  const summary = buildGraphSummary(graph(), planDefinitions);
  assert.deepEqual(summary.modules, ['anae.sine@0.1.0']);
  const ids = summary.catalog.map(entry => entry.id);
  assert.ok(ids.includes('anae.sine'), 'the used module stays in the catalog');
  assert.ok(ids.includes('anae.gain'), 'the gain candidate is offered');
  assert.equal(ids.includes('anae.sample-player'), false);
  assert.equal(ids.includes('anae.gate'), false);
  assert.equal(summary.catalog.find(entry => entry.id === 'anae.gain')?.version, '0.1.0');
  assert.deepEqual(summary.catalog.find(entry => entry.id === 'anae.gain')?.inputs, [{ id: 'audioIn', kind: 'audio' }, { id: 'modulationIn', kind: 'control' }]);
  assert.deepEqual(summary.catalog.find(entry => entry.id === 'anae.gain')?.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  const gain = summary.catalog.find(entry => entry.id === 'anae.gain')?.parameters.find(parameter => parameter.id === 'gain');
  assert.deepEqual(gain, { id: 'gain', minimum: 0, maximum: 1, default: 0.5, unit: 'linear' });
  assert.equal(summary.output?.nodeId, 'osc');
});

test('the populated editor canvas offers the modules for a synthesized metal strike', () => {
  const summary = buildGraphSummary(graph(), baseNodeDefinitions());
  const modules = new Map(summary.catalog.map(module => [module.id, module]));
  assert.equal(modules.get('anae.white-noise')?.outputs[0]?.id, 'audioOut');
  assert.equal(modules.get('anae.noise-burst')?.parameters[0]?.id, 'duration');
  assert.equal(modules.get('anae.lfo')?.outputs[0]?.kind, 'control');
  assert.ok(modules.get('anae.modal-resonator')?.parameters.some(parameter => parameter.id === 'decay'));
  assert.equal(modules.has('anae.sample-player'), false);
  assert.equal(modules.has('anae.gate'), false);
});

test('health and task modes map to the three distinct sources', () => {
  assert.equal(sourceFromHealth({ mode: 'real', provider: 'openai-compatible' }), 'real');
  assert.equal(sourceFromHealth({ mode: 'mock', provider: 'scripted' }), 'scripted');
  assert.equal(sourceFromHealth({ mode: 'mock', provider: 'other' }), 'mock');
  assert.equal(sourceFromHealth(null), 'mock');
  assert.equal(sourceLabel('real'), '真实模型');
  assert.equal(sourceLabel('scripted'), '脚本化 HTTP 测试服务');
  assert.equal(sourceLabel('mock'), '内置模拟');
});

test('a reply is accepted only while generation, session, graph and revision all match', () => {
  const expected = { generation: 3, projectSession: 7, graphId: 'agent-draft', revision: 0 };
  assert.equal(canAcceptReply({ ...expected }, expected), true);
  assert.equal(canAcceptReply({ ...expected, generation: 4 }, expected), false);
  assert.equal(canAcceptReply({ ...expected, projectSession: 8 }, expected), false);
  assert.equal(canAcceptReply({ ...expected, graphId: 'other' }, expected), false);
  assert.equal(canAcceptReply({ ...expected, revision: 1 }, expected), false);
});

test('a scripted HTTP reply is labelled by the task, not the transport', async () => {
  const bodies: unknown[] = [];
  let polls = 0;
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/healthz')) return json({ ok: true, provider: 'scripted', mode: 'mock' });
    if (url.endsWith('/agent/tasks')) {
      bodies.push(JSON.parse(String(init?.body)));
      return json({ taskId: 'task-1' }, 202);
    }
    polls += 1;
    return json({
      terminal: true, status: 'succeeded', source: 'scripted', provider: 'scripted',
      result: { tools: TOOLS, model: 'scripted-test-double', latencyMs: 121 },
    });
  }) as typeof fetch;

  const result = await fetchSuggestion({ endpoint: 'http://127.0.0.1:8788', instruction: '在输出前加一个增益，把音量调低', summary: buildGraphSummary(graph(), planDefinitions), fetchImpl: fake });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.source, 'scripted');
  assert.equal(result.value.taskId, 'task-1');
  assert.equal(result.value.model, 'scripted-test-double');
  assert.equal(result.value.tools.length, 3);
  assert.equal(polls, 1);
  const body = bodies[0] as { graph: { catalog: unknown[]; modules: string[] } };
  assert.ok(Array.isArray(body.graph.catalog) && body.graph.catalog.length > 0);
  assert.deepEqual(body.graph.modules, ['anae.sine@0.1.0']);
});

test('a real task keeps the real source and reports the backend error on failure', async () => {
  const fake = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/healthz')) return json({ ok: true, provider: 'openai-compatible', mode: 'real' });
    if (url.endsWith('/agent/tasks')) return json({ taskId: 'task-2' }, 202);
    return json({ terminal: true, status: 'failed', source: 'real', provider: 'openai-compatible', error: { code: 'INTERNAL', message: 'provider authentication failed (401).' } });
  }) as typeof fetch;
  const result = await fetchSuggestion({ endpoint: 'http://127.0.0.1:8787', instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions), fetchImpl: fake });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INTERNAL');
    assert.match(result.error.message, /真实模型 的任务失败/);
    assert.match(result.error.message, /authentication failed/);
  }
});

test('a late reply after cancellation is rejected as cancelled', async () => {
  const controller = new AbortController();
  let polls = 0;
  const fake = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/healthz')) return json({ ok: true, provider: 'scripted', mode: 'mock' });
    if (url.endsWith('/agent/tasks')) return json({ taskId: 'task-3' }, 202);
    polls += 1;
    if (polls === 1) {
      controller.abort();
      return json({ terminal: false, status: 'running' });
    }
    return json({ terminal: true, status: 'succeeded', result: { tools: TOOLS, model: 'm', latencyMs: 1 } });
  }) as typeof fetch;
  const result = await fetchSuggestion({
    endpoint: 'http://127.0.0.1:8788', instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions),
    fetchImpl: fake, signal: controller.signal, pollMs: 1,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, 'CANCELLED');
});

test('a malformed proposal in a finished task is rejected before drafting', async () => {
  const fake = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/healthz')) return json({ ok: true, provider: 'scripted', mode: 'mock' });
    if (url.endsWith('/agent/tasks')) return json({ taskId: 'task-4' }, 202);
    return json({ terminal: true, status: 'succeeded', source: 'scripted', result: { tools: [{ tool: 'delete-everything' }], model: 'm', latencyMs: 1 } });
  }) as typeof fetch;
  const result = await fetchSuggestion({ endpoint: 'http://127.0.0.1:8788', instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions), fetchImpl: fake });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(result.error.message, /tools\[0\]\.tool/);
  }
});

test('an unreachable backend is reported before any task is created', async () => {
  const fake = (async () => { throw new Error('connect ECONNREFUSED'); }) as typeof fetch;
  const result = await fetchSuggestion({ endpoint: 'http://127.0.0.1:9', instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions), fetchImpl: fake });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INTERNAL');
    assert.match(result.error.message, /unreachable/);
  }
});
function ev(taskId: string, sequence: number, type: string): ExecutionEvent {
  return { schemaVersion: '0.2.0', taskId, sequence, type, payload: {} } as unknown as ExecutionEvent;
}

test('an in-page gap stops the cursor before the missing sequence', () => {
  const first = mergeEvents([], [ev('t', 1, 'agent.started')], 0);
  const gapped = mergeEvents(first.events, [ev('t', 3, 'agent.succeeded')], first.cursor);
  assert.deepEqual(gapped.events.map(event => event.sequence), [], 'nothing is delivered past the gap');
  assert.equal(gapped.cursor, 1, 'the cursor must stay at the last contiguous sequence');
  assert.equal(gapped.gap, true);
  assert.deepEqual(gapped.pending.map(event => event.sequence), [3], 'the out-of-order event is held');

  const filled = mergeEvents([], [ev('t', 2, 'agent.plan')], gapped.cursor, gapped.pending);
  assert.deepEqual(filled.events.map(event => event.sequence), [2, 3], 'filling the gap releases events in order');
  assert.equal(filled.cursor, 3);
  assert.equal(filled.gap, false);
  assert.deepEqual(filled.pending, []);
});

test('a cross-page gap keeps the cursor and does not move backwards', () => {
  const page1 = mergeEvents([], [ev('t', 1, 'agent.started'), ev('t', 2, 'agent.plan')], 0);
  assert.equal(page1.cursor, 2);
  const page2 = mergeEvents(page1.events, [ev('t', 5, 'agent.succeeded')], page1.cursor);
  assert.equal(page2.cursor, 2, 'a jump in the next page must not skip events 3 and 4');
  assert.equal(page2.gap, true);
  assert.deepEqual(page2.pending.map(event => event.sequence), [5]);

  const empty = mergeEvents(page1.events, [], page2.cursor);
  assert.equal(empty.cursor, 2, 'an empty page must not move the cursor back');
  assert.equal(empty.gap, false);

  const emptyWithBuffer = mergeEvents([], [], 5, [ev('t', 7, 'agent.tool.started')]);
  assert.equal(emptyWithBuffer.cursor, 5);
  assert.equal(emptyWithBuffer.gap, true, 'a buffered event past the cursor is still a gap');
});

test('duplicates and out-of-order pages are handled without re-delivering', () => {
  const shuffled = mergeEvents([], [ev('t', 3, 'agent.tool.started'), ev('t', 1, 'agent.started'), ev('t', 2, 'agent.plan')], 0);
  assert.deepEqual(shuffled.events.map(event => event.sequence), [1, 2, 3], 'delivery order follows the sequence');
  assert.equal(shuffled.cursor, 3);

  const replayed = mergeEvents([], [ev('t', 2, 'agent.plan'), ev('t', 3, 'agent.tool.started')], 3);
  assert.deepEqual(replayed.events, []);
  assert.equal(replayed.cursor, 3);
  assert.equal(replayed.duplicates, 2, 'events at or below the cursor are duplicates');

  const terminalOnce = mergeEvents([], [ev('t', 4, 'agent.succeeded')], 3, []);
  const replayTerminal = mergeEvents([], [ev('t', 4, 'agent.succeeded')], terminalOnce.cursor);
  assert.equal(terminalEventCount(terminalOnce.events), 1);
  assert.equal(terminalEventCount(replayTerminal.events), 0, 'a terminal event is consumed once');

  const samePage = mergeEvents([], [ev('t', 1, 'agent.started'), ev('t', 2, 'agent.plan'), ev('t', 2, 'agent.plan')], 0);
  assert.deepEqual(samePage.events.map(event => event.sequence), [1, 2], 'a repeated sequence is delivered once');
  assert.equal(samePage.duplicates, 1, 'a repeated sequence inside one page is counted');
});

function routedFetch(routes: { health?: unknown; task?: unknown; snapshot?: unknown; events?: unknown; cancel?: number }): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/healthz')) return json(routes.health ?? { ok: true, provider: 'openai-compatible', mode: 'real' });
    if (url.endsWith('/agent/tasks') && init?.method === 'POST') return json(routes.task ?? { taskId: 'task-1' }, 202);
    if (url.includes('/cancel')) return json({ taskId: 'task-1', cancelled: true }, routes.cancel ?? 200);
    if (url.includes('/agent/tasks/task-1/events')) return json(routes.events ?? { taskId: 'task-1', events: [] });
    if (url.includes('/agent/tasks/task-1')) {
      return json(routes.snapshot ?? {
        taskId: 'task-1', status: 'succeeded', terminal: true, mode: 'real', provider: 'openai-compatible',
        source: 'real', events: [],
        result: { tools: TOOLS, model: 'real-model', latencyMs: 250 },
      });
    }
    if (url.includes('/agent/tasks/task-done')) {
      return json({ taskId: 'task-done', status: 'succeeded', terminal: true, source: 'real', provider: 'openai-compatible', events: [] });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'no route' } }, 404);
  }) as typeof fetch;
}

test('the Studio client starts, reads, paginates and cancels a task', async () => {
  const client = new AgentTaskClient({
    endpoint: 'http://127.0.0.1:8787',
    fetchImpl: routedFetch({ events: { taskId: 'task-1', events: [ev('task-1', 1, 'agent.started'), ev('task-1', 2, 'agent.succeeded')] } }),
  });
  const health = await client.health();
  assert.equal(health.ok, true);
  if (health.ok) {
    assert.equal(health.value.source, 'real');
    assert.equal(health.value.provider, 'openai-compatible');
  }

  const created = await client.createTask({ instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions) });
  assert.equal(created.ok, true);
  if (created.ok) assert.equal(created.value.taskId, 'task-1');

  const snapshot = await client.snapshot('task-1');
  assert.equal(snapshot.ok, true);
  if (snapshot.ok) {
    assert.equal(snapshot.value.source, 'real');
    assert.equal(snapshot.value.status, 'succeeded');
    assert.equal(snapshot.value.terminal, true);
  }

  const page = await client.events('task-1', 0);
  assert.equal(page.ok, true);
  if (page.ok) {
    assert.equal(page.value.cursor, 2);
    assert.equal(page.value.gap, false);
  }

  const cancelled = await client.cancel('task-1');
  assert.equal(cancelled.ok, true);
  if (cancelled.ok) assert.equal(cancelled.value.accepted, true);
});

test('cancelling a finished task reports the actual terminal state', async () => {
  const client = new AgentTaskClient({
    endpoint: 'http://127.0.0.1:8787',
    fetchImpl: routedFetch({ cancel: 404 }),
  });
  const result = await client.cancel('task-done');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.accepted, false);
    assert.equal(result.value.terminal, 'succeeded', 'the client reports the backend state instead of a cancel');
  }
});

test('suggest labels a real task and validates its tools', async () => {
  const client = new AgentTaskClient({ endpoint: 'http://127.0.0.1:8787', fetchImpl: routedFetch({}) });
  const suggested = await client.suggest({ instruction: 'x', summary: buildGraphSummary(graph(), planDefinitions) });
  assert.equal(suggested.ok, true);
  if (suggested.ok) {
    assert.equal(suggested.value.source, 'real');
    assert.equal(suggested.value.model, 'real-model');
    assert.equal(suggested.value.tools.length, 3);
  }
});
