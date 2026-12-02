import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import type { GraphOperation, NodeDefinition, SoundGraph } from '../../packages/contracts/src/index.ts';
import { moveNodeOperations, soloPreviewGraph } from '../../apps/anae-editor/src/layers.ts';
import { diffGraphs } from '../../apps/anae-editor/src/history.ts';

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
  {
    id: 'anae.pan', version: '0.1.0', description: 'Pan',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'pan', description: 'Pan', unit: 'ratio', minimum: -1, maximum: 1, default: 0, automatable: false }],
  },
  {
    id: 'anae.reverb', version: '0.1.0', description: 'Reverb',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'tailSeconds', description: 'Tail', unit: 's', minimum: 0.2, maximum: 3, default: 1, automatable: false },
      { id: 'wet', description: 'Wet', unit: 'ratio', minimum: 0, maximum: 1, default: 0.3, automatable: false },
    ],
  },
];

function valueOf<T>(result: ReturnType<typeof soloPreviewGraph>): SoundGraph {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const layers = [
  { id: 'main', name: 'Main', locked: false },
  { id: 'attack', name: 'Attack', locked: false },
  { id: 'tail', name: 'Tail', locked: false },
  { id: 'empty', name: 'Empty', locked: false },
];

function graph(nodes: SoundGraph['nodes'], connections: SoundGraph['connections'], output: SoundGraph['output'], timeline: SoundGraph['timeline'] = []): SoundGraph {
  return { schemaVersion: '0.2.0', graphId: 'layers-solo', revision: 7, seed: 42, layers, nodes, connections, timeline, output };
}

const osc = (id: string, layerId: string): SoundGraph['nodes'][number] => ({ id, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId, parameters: { frequency: 440 } });
const gain = (id: string, layerId: string): SoundGraph['nodes'][number] => ({ id, moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId, parameters: { gain: 0.5 } });
const link = (id: string, from: string, to: string): SoundGraph['connections'][number] => ({ id, from: { nodeId: from, portId: 'audioOut' }, to: { nodeId: to, portId: 'audioIn' } });

test('solo keeps the selected layer and shared downstream effects', () => {
  const shared = graph(
    [osc('attack-osc', 'attack'), gain('attack-amp', 'attack'), osc('tail-osc', 'tail'), gain('tail-amp', 'tail'), { id: 'verb', moduleId: 'anae.reverb', moduleVersion: '0.1.0', layerId: 'main', parameters: { tailSeconds: 0.5, wet: 0.4 } }],
    [link('a1', 'attack-osc', 'attack-amp'), link('a2', 'attack-amp', 'verb'), link('t1', 'tail-osc', 'tail-amp'), link('t2', 'tail-amp', 'verb')],
    { nodeId: 'verb', portId: 'audioOut' },
    [
      { id: 'attack-event', type: 'trigger', timeSeconds: 0.1, target: { nodeId: 'attack-amp', portId: 'open' } },
      { id: 'tail-event', type: 'trigger', timeSeconds: 0.2, target: { nodeId: 'tail-amp', portId: 'open' } },
    ],
  );
  const solo = valueOf(soloPreviewGraph(shared, 'attack'));
  assert.deepEqual(solo.nodes.map(node => node.id), ['attack-osc', 'attack-amp', 'verb']);
  assert.deepEqual(solo.connections.map(connection => connection.id), ['a1', 'a2']);
  assert.deepEqual(solo.timeline.map(event => event.id), ['attack-event']);
  assert.equal(solo.output?.nodeId, 'verb');
  assert.equal(solo.revision, shared.revision);
  assert.deepEqual(solo.layers, shared.layers);
});

test('a cross-layer downstream node is kept while its other upstream branch is dropped', () => {
  const cross = graph(
    [osc('attack-osc', 'attack'), osc('tail-osc', 'tail'), gain('tail-gain', 'tail')],
    [link('a', 'attack-osc', 'tail-gain'), link('t', 'tail-osc', 'tail-gain')],
    { nodeId: 'tail-gain', portId: 'audioOut' },
  );
  const solo = valueOf(soloPreviewGraph(cross, 'attack'));
  assert.deepEqual(solo.nodes.map(node => node.id), ['attack-osc', 'tail-gain']);
  assert.deepEqual(solo.connections.map(connection => connection.id), ['a']);
});

test('solo preserves stereo panning in the selected layer', () => {
  const stereo = graph(
    [osc('attack-osc', 'attack'), { id: 'pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'attack', parameters: { pan: -1 } }],
    [link('a', 'attack-osc', 'pan')],
    { nodeId: 'pan', portId: 'audioOut' },
  );
  const solo = valueOf(soloPreviewGraph(stereo, 'attack'));
  assert.equal(solo.nodes.find(node => node.id === 'pan')?.parameters.pan, -1);
  assert.equal(solo.output?.nodeId, 'pan');
});

test('an empty or disconnected layer cannot be soloed', () => {
  const disconnected = graph([osc('attack-osc', 'attack'), gain('main-gain', 'main')], [], { nodeId: 'main-gain', portId: 'audioOut' });
  assert.equal(soloPreviewGraph(disconnected, 'empty').ok, false);
  assert.equal(soloPreviewGraph(disconnected, 'attack').ok, false);
  assert.equal(soloPreviewGraph(disconnected, 'missing').ok, false);
});

test('moving a node uses atomic remove and add operations and preserves its connections', async () => {
  const source = graph(
    [osc('osc', 'attack'), gain('amp', 'attack')],
    [link('a', 'osc', 'amp')],
    { nodeId: 'amp', portId: 'audioOut' },
  );
  const moved = moveNodeOperations(source, 'amp', 'tail');
  assert.ok(moved.ok);
  assert.deepEqual(moved.value.map(operation => operation.type), ['connection.remove', 'node.remove', 'node.add', 'connection.add', 'output.set']);

  const core = createAnaeCore(source, definitions);
  assert.ok(core.ok);
  const applied = core.value.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'move-amp', graphId: source.graphId,
    expectedRevision: 7, operations: moved.value as [GraphOperation, ...GraphOperation[]],
  });
  assert.ok(applied.ok);
  assert.equal(applied.value.nodes.find(node => node.id === 'amp')?.layerId, 'tail');
  assert.equal(applied.value.connections.length, 1);
  assert.equal(applied.value.output?.nodeId, 'amp');
});

test('moving into or out of a locked layer is refused', () => {
  const locked = {
    ...graph([osc('osc', 'attack'), gain('amp', 'attack')], [link('a', 'osc', 'amp')], { nodeId: 'amp', portId: 'audioOut' }),
    layers: layers.map(layer => layer.id === 'tail' ? { ...layer, locked: true } : layer),
  };
  const refused = moveNodeOperations(locked, 'amp', 'tail');
  assert.equal(!refused.ok && refused.error.code, 'LOCKED_SCOPE');
  const lockedNode = { ...graph([{ ...osc('osc', 'attack'), locked: true }], [], { nodeId: 'osc', portId: 'audioOut' }) };
  const nodeRefused = moveNodeOperations(lockedNode, 'osc', 'tail');
  assert.equal(!nodeRefused.ok && nodeRefused.error.code, 'LOCKED_SCOPE');
  const same = moveNodeOperations(locked, 'amp', 'attack');
  assert.ok(same.ok && same.value.length === 0);
});

test('a layer lock change is an invertible history operation', () => {
  const unlocked = graph([], [], null);
  const locked = { ...unlocked, layers: unlocked.layers.map(layer => layer.id === 'attack' ? { ...layer, locked: true } : layer) };
  const diff = diffGraphs(unlocked, locked, definitions);
  assert.deepEqual(diff.redo, [{ type: 'layer.lock.set', layerId: 'attack', locked: true }]);
  assert.deepEqual(diff.undo, [{ type: 'layer.lock.set', layerId: 'attack', locked: false }]);
});