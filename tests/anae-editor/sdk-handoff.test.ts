import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type {
  Renderer, RenderRequest, PreviewRequest, Result, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function graph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'sdk-handoff', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
    connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
  };
}

function fakeRenderer(requests: RenderRequest[]): Renderer {
  return {
    backendId: 'test-double',
    async render(request: RenderRequest) {
      requests.push(JSON.parse(JSON.stringify(request)) as RenderRequest);
      return {
        ok: true,
        value: {
          graphId: request.graph.graphId, revision: request.graph.revision,
          artifact: { kind: 'fixture', id: 'fake-wav' },
        },
      };
    },
    async startPreview(request: PreviewRequest) {
      requests.push(JSON.parse(JSON.stringify(request.render)) as RenderRequest);
      return {
        ok: true,
        value: { stop() { /* test double */ }, finished: Promise.resolve({ ok: true, value: undefined }) },
      };
    },
  };
}

test('public SDK module query, read, commit and lastCommit work on a real Core with a test double', async () => {
  const requests: RenderRequest[] = [];
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const engine = createPreviewEngine(core, fakeRenderer(requests));

  const modules = valueOf(await engine.listModules());
  assert.ok(modules.some(module => module.id === 'anae.sine'));
  const before = valueOf(await engine.readGraph('sdk-handoff'));
  assert.equal(before.revision, 0);

  const applied = valueOf(await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'change-pitch', graphId: 'sdk-handoff',
    expectedRevision: 0,
    operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }],
  }));
  assert.equal(applied.revision, 1);
  assert.equal(applied.nodes[0]!.parameters.frequency, 550);
  const commit = engine.lastCommit();
  assert.ok(commit);
  assert.equal(commit.type, 'graph.committed');
  assert.equal(commit.payload.graphId, 'sdk-handoff');
  assert.equal(commit.payload.revision, 1);
  assert.deepEqual(commit.payload.operations, [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }]);

  const rendered = valueOf(await engine.render({
    graph: applied, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1,
  }));
  assert.equal(rendered.artifact.kind, 'fixture');
  assert.equal(requests[0]!.graph.nodes[0]!.parameters.frequency, 550);

  const preview = valueOf(await engine.startPreview({
    render: { graph: applied, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }, gain: 1,
  }));
  preview.stop();
  assert.equal(requests.length, 2);
});

test('the same SDK path reports stale revisions and locked nodes like the real adapter', async () => {
  const core = valueOf(createAnaeCore(graph(), planDefinitions, { allowNodeLock: true }));
  const engine = createPreviewEngine(core, fakeRenderer([]));

  const changed = valueOf(await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'change-1', graphId: 'sdk-handoff', expectedRevision: 0,
    operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 }],
  }));

  const stale = await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'stale', graphId: 'sdk-handoff', expectedRevision: 0,
    operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 660 }],
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, 'REVISION_CONFLICT');

  const locked = valueOf(await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock', graphId: 'sdk-handoff', expectedRevision: changed.revision,
    operations: [{ type: 'node.lock.set', nodeId: 'osc', locked: true }],
  }));
  const blocked = await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'locked-change', graphId: 'sdk-handoff', expectedRevision: locked.revision,
    operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 660 }],
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.error.code, 'LOCKED_SCOPE');
  assert.equal((await engine.readGraph('sdk-handoff')).ok, true);
});