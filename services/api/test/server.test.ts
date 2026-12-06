import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScriptedProvider } from '../../agent-runtime/src/scripted.ts';
import { AgentTaskService } from '../../agent-runtime/src/service.ts';
import { startApiServer } from '../src/server.ts';

const body = {
  graphId: 'agent-draft',
  expectedRevision: 0,
  instruction: '在输出前加一个增益，把音量调低',
  graph: {
    graphId: 'agent-draft', revision: 0, nodeCount: 1,
    modules: ['anae.sine@0.1.0'],
    catalog: [{
      id: 'anae.gain', version: '0.1.0',
      inputs: [{ id: 'audioIn', kind: 'audio' }],
      outputs: [{ id: 'audioOut', kind: 'audio' }],
      parameters: [{ id: 'gain', minimum: 0, maximum: 1, default: 0.5, unit: 'linear' }],
    }],
    output: { nodeId: 'osc', portId: 'audioOut' },
  },
};

test('the HTTP service starts a suggestion task and reports events and result', async () => {
  const provider = createScriptedProvider({ delayMs: 10 });
  const service = new AgentTaskService({ provider, timeoutMs: 2000, mode: 'mock' });
  const started = await startApiServer({ service, providerId: provider.id, mode: 'mock', port: 0 });
  const base = `http://127.0.0.1:${started.port}`;
  try {
    const health = await (await fetch(`${base}/healthz`)).json() as { ok: boolean; provider: string; mode: string; stage: string; source: string };
    assert.equal(health.ok, true);
    assert.equal(health.provider, 'scripted');
    assert.equal(health.mode, 'mock');
    assert.equal(health.source, 'scripted');
    assert.equal(health.stage, 'suggestions-only');

    const response = await fetch(`${base}/agent/tasks`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 202);
    const accepted = await response.json() as { taskId: string };
    assert.match(accepted.taskId, /^task-\d+$/);

    let snapshot: { terminal: boolean; status: string; source?: string; provider?: string; result?: { tools: unknown[]; model: string } } | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      snapshot = await (await fetch(`${base}/agent/tasks/${accepted.taskId}`)).json() as typeof snapshot;
      if (snapshot?.terminal === true) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(snapshot?.terminal, true);
    assert.equal(snapshot?.status, 'succeeded');
    assert.equal(snapshot?.source, 'scripted', 'the task snapshot labels the scripted source');
    assert.equal(snapshot?.provider, 'scripted');
    assert.equal(snapshot?.result?.tools.length, 3);
    assert.equal(snapshot?.result?.model, 'scripted-test-double');

    const events = await (await fetch(`${base}/agent/tasks/${accepted.taskId}/events?after=2`)).json() as { events: { sequence: number; type: string }[] };
    assert.deepEqual(events.events.map(event => event.sequence), [3, 4, 5]);
    assert.equal(events.events.at(-1)?.type, 'agent.succeeded');

    const cancelled = await fetch(`${base}/agent/tasks/${accepted.taskId}/cancel`, { method: 'POST' });
    assert.equal(cancelled.status, 200);
  } finally {
    await new Promise<void>(resolve => started.server.close(() => resolve()));
  }
});

test('invalid bodies, unknown tasks and write routes are rejected', async () => {
  const provider = createScriptedProvider({ delayMs: 10 });
  const service = new AgentTaskService({ provider, timeoutMs: 2000, mode: 'mock' });
  const started = await startApiServer({ service, providerId: provider.id, mode: 'mock', port: 0 });
  const base = `http://127.0.0.1:${started.port}`;
  try {
    const bad = await fetch(`${base}/agent/tasks`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ graphId: 'x' }),
    });
    assert.equal(bad.status, 400);
    const badBody = await bad.json() as { error: { code: string } };
    assert.equal(badBody.error.code, 'INVALID_SCHEMA');

    const broken = await fetch(`${base}/agent/tasks`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
    });
    assert.equal(broken.status, 400);

    const unknown = await fetch(`${base}/agent/tasks/task-404`);
    assert.equal(unknown.status, 404);

    const apply = await fetch(`${base}/agent/tasks/task-1/apply`, { method: 'POST' });
    assert.equal(apply.status, 404, 'the suggestion stage must not expose a write route');

    const health = await fetch(`${base}/healthz`);
    assert.equal(health.headers.get('access-control-allow-origin'), '*');
  } finally {
    await new Promise<void>(resolve => started.server.close(() => resolve()));
  }
});