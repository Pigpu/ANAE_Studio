import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toneModules, toneGraph, triangleGraph, trianglePlugin } from '../fixtures/tone-graph.ts';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPluginRegistry } from '../../packages/plugin-sdk/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

function createEngine(graph: SoundGraph) {
  const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>('webaudio', toneModules);
  const registered = registry.register(trianglePlugin);
  if (!registered.ok) assert.fail(registered.error.message);
  const core = createAnaeCore(graph, registry.definitions());
  if (!core.ok) assert.fail(core.error.message);
  return createPreviewEngine(core.value, createWebAudioRenderer(() => 'wav'));
}

const engine = createEngine(toneGraph);
const triangleEngine = createEngine(triangleGraph);

test('the SDK discovers the registered module and describes an exact version', async () => {
  const modules = await engine.listModules();
  assert.ok(modules.ok);
  assert.deepEqual(modules.value.map((module) => module.id), ['anae.sine', 'anae.gain', 'lab.triangle']);
  const detail = await engine.describeModule('lab.triangle', '0.1.0');
  assert.ok(detail.ok);
  assert.deepEqual(detail.value.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  assert.equal(detail.value.parameters[0]?.unit, 'Hz');
  const missing = await engine.describeModule('lab.triangle', '1.0.0');
  assert.equal(!missing.ok && missing.error.code, 'UNKNOWN_MODULE');
});

test('the registry rejects incompatible, duplicate and malformed definitions without adding modules', () => {
  const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>('webaudio', toneModules);
  const original = registry.definitions();
  const incompatible = registry.register({ ...trianglePlugin, manifest: { ...trianglePlugin.manifest, offline: false } });
  assert.equal(!incompatible.ok && incompatible.error.code, 'UNSUPPORTED_CAPABILITY');
  const definition = trianglePlugin.manifest.modules[0]!;
  const invalid = registry.register({
    ...trianglePlugin,
    manifest: {
      ...trianglePlugin.manifest,
      modules: [
        definition,
        { ...definition, id: 'lab.bad', parameters: [{ ...definition.parameters[0]!, default: Infinity }] },
      ],
    },
  });
  assert.equal(!invalid.ok && invalid.error.code, 'INVALID_SCHEMA');
  assert.deepEqual(registry.definitions(), original);

  assert.ok(registry.register(trianglePlugin).ok);
  const duplicate = registry.register(trianglePlugin);
  assert.equal(!duplicate.ok && duplicate.error.code, 'INVALID_GRAPH');
  assert.equal(registry.definitions().length, original.length + 1);
  assert.equal(typeof registry.resolveRenderer('lab.triangle', '0.1.0'), 'function');
});

test('the registered example validates its graph and rejects out-of-range edits', async () => {
  const unregistered = createAnaeCore(triangleGraph, toneModules);
  assert.equal(!unregistered.ok && unregistered.error.code, 'UNKNOWN_MODULE');
  const before = await triangleEngine.readGraph(triangleGraph.graphId);
  assert.ok(before.ok);
  const invalid = await triangleEngine.apply({
    type: 'graph.apply', schemaVersion: '0.1.0', graphId: triangleGraph.graphId,
    commandId: 'invalid-triangle-frequency', expectedRevision: before.value.revision,
    operations: [{ type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 9000 }],
  });
  assert.equal(!invalid.ok && invalid.error.code, 'INVALID_GRAPH');
  assert.deepEqual(await triangleEngine.readGraph(triangleGraph.graphId), before);
});