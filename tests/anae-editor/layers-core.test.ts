import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { EngineCommand, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: true }],
  },
];

const graph: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'layers-core', revision: 0, seed: 42,
  layers: [{ id: 'main', name: 'Main', locked: false }],
  nodes: [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
    { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
  ],
  connections: [{ id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
  timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
};

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function harness(): ReturnType<typeof createPreviewEngine> {
  const core = valueOf(createAnaeCore(graph, definitions, { allowLayerLock: true }));
  return createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
}

function command(revision: number, id: string, operations: EngineCommand['operations']): EngineCommand {
  return { schemaVersion: '0.2.0', type: 'graph.apply', commandId: id, graphId: graph.graphId, expectedRevision: revision, operations };
}

test('the SDK adds a layer and assigns new nodes to it atomically', async () => {
  const engine = harness();
  const added = valueOf(await engine.apply(command(0, 'add-layer', [
    { type: 'layer.add', layer: { id: 'attack', name: 'Attack', locked: false } },
    { type: 'node.add', node: { id: 'osc2', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'attack', parameters: { frequency: 880 } } },
  ])));
  assert.deepEqual(added.layers.map(layer => [layer.id, layer.name, layer.locked]), [
    ['main', 'Main', false], ['attack', 'Attack', false],
  ]);
  assert.equal(added.nodes.find(node => node.id === 'osc2')?.layerId, 'attack');
  assert.equal(added.revision, 1);
});

test('locking a layer blocks edits and additions in that layer but not another layer', async () => {
  const engine = harness();
  valueOf(await engine.apply(command(0, 'add-layer', [
    { type: 'layer.add', layer: { id: 'attack', name: 'Attack', locked: false } },
    { type: 'node.add', node: { id: 'osc2', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'attack', parameters: { frequency: 880 } } },
  ])));
  const locked = valueOf(await engine.apply(command(1, 'lock-layer', [
    { type: 'layer.lock.set', layerId: 'attack', locked: true },
  ])));
  assert.equal(locked.layers.find(layer => layer.id === 'attack')?.locked, true);

  const rejected = await engine.apply(command(2, 'edit-locked', [
    { type: 'parameter.set', nodeId: 'osc2', parameterId: 'frequency', value: 660 },
  ]));
  assert.equal(!rejected.ok && rejected.error.code, 'LOCKED_SCOPE');
  const rejectedAdd = await engine.apply(command(2, 'add-locked', [
    { type: 'node.add', node: { id: 'osc3', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'attack', parameters: { frequency: 220 } } },
  ]));
  assert.equal(!rejectedAdd.ok && rejectedAdd.error.code, 'LOCKED_SCOPE');
  assert.equal(valueOf(await engine.readGraph(graph.graphId)).revision, 2);

  const mainEdit = valueOf(await engine.apply(command(2, 'edit-main', [
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 },
  ])));
  assert.equal(mainEdit.nodes.find(node => node.id === 'osc')?.parameters.frequency, 550);

  const unlocked = valueOf(await engine.apply(command(3, 'unlock-layer', [
    { type: 'layer.lock.set', layerId: 'attack', locked: false },
  ])));
  assert.equal(unlocked.layers.find(layer => layer.id === 'attack')?.locked, false);
  const edit = valueOf(await engine.apply(command(4, 'edit-unlocked', [
    { type: 'parameter.set', nodeId: 'osc2', parameterId: 'frequency', value: 660 },
  ])));
  assert.equal(edit.nodes.find(node => node.id === 'osc2')?.parameters.frequency, 660);
});

test('layer operations reject duplicate IDs, unknown locks and legacy commands', async () => {
  const engine = harness();
  const duplicate = await engine.apply(command(0, 'duplicate', [
    { type: 'layer.add', layer: { id: 'main', name: 'Other', locked: false } },
  ]));
  assert.equal(!duplicate.ok && duplicate.error.code, 'INVALID_GRAPH');
  const unknown = await engine.apply(command(0, 'unknown-lock', [
    { type: 'layer.lock.set', layerId: 'missing', locked: true },
  ]));
  assert.equal(!unknown.ok && unknown.error.code, 'NOT_FOUND');
  const legacy = await engine.apply({ ...command(0, 'legacy', [
    { type: 'layer.add', layer: { id: 'attack', name: 'Attack', locked: false } },
  ]), schemaVersion: '0.1.0' });
  assert.equal(!legacy.ok && legacy.error.code, 'INVALID_SCHEMA');
  assert.equal(valueOf(await engine.readGraph(graph.graphId)).revision, 0);
});

function lockedGraph(): SoundGraph {
  return { ...graph, layers: graph.layers.map(layer => ({ ...layer, locked: true })) };
}

test('the default host cannot lock, unlock or add a locked layer', async () => {
  const core = valueOf(createAnaeCore(lockedGraph(), definitions));
  const engine = createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
  const unlock = await engine.apply({ ...command(0, 'default-unlock', [
    { type: 'layer.lock.set', layerId: 'main', locked: false },
  ]), schemaVersion: '0.2.0' });
  assert.equal(!unlock.ok && unlock.error.code, 'LOCKED_SCOPE');
  const addLocked = await engine.apply({ ...command(0, 'default-add-locked', [
    { type: 'layer.add', layer: { id: 'attack', name: 'Attack', locked: true } },
  ]) });
  assert.equal(!addLocked.ok && addLocked.error.code, 'LOCKED_SCOPE');
  const edit = await engine.apply({ ...command(0, 'default-edit', [
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 550 },
  ]) });
  assert.equal(!edit.ok && edit.error.code, 'LOCKED_SCOPE');
  const addOpen = valueOf(await engine.apply({ ...command(0, 'default-add-open', [
    { type: 'layer.add', layer: { id: 'attack', name: 'Attack', locked: false } },
  ]) }));
  assert.equal(addOpen.layers.find(layer => layer.id === 'attack')?.locked, false);
  assert.equal(core.lastCommit()?.payload.revision, 1);
});

test('a trusted unlock in a new command allows the next edit', async () => {
  const core = valueOf(createAnaeCore(lockedGraph(), definitions, { allowLayerLock: true }));
  const engine = createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
  const unlocked = valueOf(await engine.apply({ ...command(0, 'trusted-unlock', [
    { type: 'layer.lock.set', layerId: 'main', locked: false },
  ]) }));
  assert.equal(unlocked.layers[0]?.locked, false);
  const edited = valueOf(await engine.apply({ ...command(1, 'trusted-edit', [
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 880 },
  ]) }));
  assert.equal(edited.nodes.find(node => node.id === 'osc')?.parameters.frequency, 880);
});

test('unlocking, editing and relocking in one batch is rejected without a commit', async () => {
  const core = valueOf(createAnaeCore(lockedGraph(), definitions, { allowLayerLock: true }));
  const engine = createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
  const before = valueOf(await engine.readGraph(graph.graphId));
  const rejected = await engine.apply({ ...command(0, 'batch-unlock-edit-lock', [
    { type: 'layer.lock.set', layerId: 'main', locked: false },
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 880 },
    { type: 'layer.lock.set', layerId: 'main', locked: true },
  ]) });
  assert.equal(!rejected.ok && rejected.error.code, 'LOCKED_SCOPE');
  assert.deepEqual(valueOf(await engine.readGraph(graph.graphId)), before);
  assert.equal(engine.lastCommit(), undefined);
});

test('locking a layer and editing it in one batch is rejected', async () => {
  const core = valueOf(createAnaeCore(graph, definitions, { allowLayerLock: true }));
  const engine = createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
  const rejected = await engine.apply({ ...command(0, 'batch-lock-edit', [
    { type: 'layer.lock.set', layerId: 'main', locked: true },
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 880 },
  ]) });
  assert.equal(!rejected.ok && rejected.error.code, 'LOCKED_SCOPE');
  assert.equal(valueOf(await engine.readGraph(graph.graphId)).revision, 0);
});

test('a layer locked and unlocked inside one batch still protects its nodes', async () => {
  const core = valueOf(createAnaeCore(graph, definitions, { allowLayerLock: true }));
  const engine = createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) });
  const rejected = await engine.apply({ ...command(0, 'batch-lock-unlock-edit', [
    { type: 'layer.lock.set', layerId: 'main', locked: true },
    { type: 'layer.lock.set', layerId: 'main', locked: false },
    { type: 'parameter.set', nodeId: 'osc', parameterId: 'frequency', value: 880 },
  ]) });
  assert.equal(!rejected.ok && rejected.error.code, 'LOCKED_SCOPE');
  assert.equal(valueOf(await engine.readGraph(graph.graphId)).revision, 0);
});
