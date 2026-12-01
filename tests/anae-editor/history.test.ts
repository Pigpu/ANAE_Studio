import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { diffGraphs } from '../../apps/anae-editor/src/history.ts';

const definitions: readonly NodeDefinition[] = [
  { id: 'anae.sine', version: '0.1.0', description: 'Sine', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }] },
  { id: 'anae.gain', version: '0.1.0', description: 'Gain', inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }] },
  { id: 'anae.mixer', version: '0.1.0', description: 'Mixer', inputs: Array.from({ length: 8 }, (_, index) => ({ id: `in${index + 1}`, kind: 'audio' as const })), outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'inputs', description: 'Inputs', unit: 'unitless', minimum: 1, maximum: 8, default: 2, automatable: false }] },
];

function graph(nodes: SoundGraph['nodes'], connections: SoundGraph['connections'], output: SoundGraph['output'], revision = 0): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'history-test', revision, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes, connections, timeline: [], output,
  };
}

const oscillator = { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } };
const gain = { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } };
const connection = { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } };

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function apply(graphBefore: SoundGraph, operations: GraphOperation[], commandId: string): SoundGraph {
  const core = valueOf(createAnaeCore(graphBefore, definitions, { allowNodeLock: true }));
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', graphId: graphBefore.graphId,
    commandId, expectedRevision: graphBefore.revision, operations: [operations[0]!, ...operations.slice(1)],
  };
  return valueOf(core.apply(command));
}

function content(graphValue: SoundGraph) {
  return { nodes: graphValue.nodes, connections: graphValue.connections, output: graphValue.output };
}

test('diff restores an added node and its connection', () => {
  const before = graph([oscillator], [], { nodeId: 'osc', portId: 'audioOut' });
  const after = graph([oscillator, gain], [connection], { nodeId: 'amp', portId: 'audioOut' }, 1);
  const diff = diffGraphs(before, after);

  assert.deepEqual(diff.redo.map(operation => operation.type), ['node.add', 'connection.add', 'output.set']);
  assert.deepEqual(diff.undo.map(operation => operation.type), ['connection.remove', 'node.remove', 'output.set']);
  const redone = apply(before, diff.redo, 'redo-add');
  assert.deepEqual(content(redone), content(after));
  const undone = apply(redone, diff.undo, 'undo-add');
  assert.deepEqual(content(undone), content(before));
});

test('diff restores a deleted node with its connection and output', () => {
  const before = graph([oscillator, gain], [connection], { nodeId: 'amp', portId: 'audioOut' });
  const after = graph([oscillator], [], { nodeId: 'osc', portId: 'audioOut' }, 1);
  const diff = diffGraphs(before, after);
  const redone = apply(before, diff.redo, 'redo-delete');
  assert.deepEqual(content(redone), content(after));

  const undone = apply(redone, diff.undo, 'undo-delete');
  assert.deepEqual(content(undone), content(before));
  assert.equal(undone.revision, 2);
});

test('diff captures parameter and output changes without recording locks', () => {
  const before = graph([oscillator], [], { nodeId: 'osc', portId: 'audioOut' });
  const after = graph([{ ...oscillator, parameters: { frequency: 660 }, locked: true }], [], null, 1);
  const diff = diffGraphs(before, after);
  assert.deepEqual(diff.redo.map(operation => operation.type), ['parameter.set', 'output.set']);

  const redone = apply(before, diff.redo, 'redo-edit');
  assert.equal(redone.nodes[0]?.parameters.frequency, 660);
  assert.equal(redone.output, null);
  const undone = apply(redone, diff.undo, 'undo-edit');
  assert.equal(undone.nodes[0]?.parameters.frequency, 440);
  assert.deepEqual(undone.output, { nodeId: 'osc', portId: 'audioOut' });
});

test('diff restores an omitted parameter default instead of zero', () => {
  const mixer = { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: {} };
  const before = graph([oscillator, mixer], [{ id: 'osc-mix', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } }], { nodeId: 'mix', portId: 'audioOut' });
  const after = graph([oscillator, { ...mixer, parameters: { inputs: 3 } }], before.connections, before.output, 1);
  const diff = diffGraphs(before, after, definitions);

  assert.deepEqual(diff.undo, [{ type: 'parameter.set', nodeId: 'mix', parameterId: 'inputs', value: 2 }]);
  const undone = apply(after, diff.undo, 'undo-default-inputs');
  assert.equal(undone.nodes.find(node => node.id === 'mix')?.parameters.inputs, 2);
  const redone = apply(undone, diff.redo, 'redo-default-inputs');
  assert.equal(redone.nodes.find(node => node.id === 'mix')?.parameters.inputs, 3);
});

test('diff is empty for identical graphs', () => {
  const before = graph([oscillator, gain], [connection], { nodeId: 'amp', portId: 'audioOut' });
  const diff = diffGraphs(before, structuredClone(before));
  assert.deepEqual(diff, { undo: [], redo: [] });
});