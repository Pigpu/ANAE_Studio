import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectiveInputPorts, validateSoundGraph } from '../../packages/soundgraph/src/index.ts';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const mixerInputs = Array.from({ length: 8 }, (_, index) => ({ id: `in${index + 1}`, kind: 'audio' as const }));
const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.mixer', version: '0.1.0', description: 'Mixer',
    inputs: mixerInputs, outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'inputs', description: 'Inputs', unit: 'unitless', minimum: 1, maximum: 8, default: 2, automatable: false }],
  },
];

function graph(inputs: number | undefined, connectionPort = 'in2'): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'mixer-ports', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: inputs === undefined ? {} : { inputs } },
    ],
    connections: [{ id: 'c1', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: connectionPort } }],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function engineFor(source: SoundGraph, allowNodeLock = false) {
  const core = valueOf(createAnaeCore(source, definitions, { allowNodeLock }));
  return { core, engine: createPreviewEngine(core, { startPreview: async () => ({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', message: 'test' } }) }) };
}

test('a missing mixer input count keeps the historical two ports', async () => {
  const source = graph(undefined);
  assert.ok(validateSoundGraph(source, definitions).ok);
  const { engine } = engineFor(source);
  const ports = valueOf(await engine.listNodePorts(source.graphId, 'mix'));
  assert.deepEqual(ports.inputs.map(port => port.id), ['in1', 'in2']);
  const described = valueOf(await engine.describeModule('anae.mixer', '0.1.0'));
  assert.equal(described.inputs.length, 8);

  const mixer = source.nodes.find(node => node.id === 'mix')!;
  const effective = valueOf(effectiveInputPorts(mixer, definitions[1]!));
  assert.equal(effective.length, 2);
});

test('graph validation rejects hidden ports and fractional or out-of-range counts', () => {
  for (const source of [graph(2, 'in3'), graph(1, 'in2'), graph(2.5), graph(0), graph(9)]) {
    const result = validateSoundGraph(source, definitions);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /mix|Mixer/);
  }
  assert.ok(validateSoundGraph(graph(3, 'in3'), definitions).ok);
});

test('the SDK reports the same effective ports as graph validation', async () => {
  const source = graph(2);
  const { engine } = engineFor(source);
  assert.deepEqual(valueOf(await engine.listNodePorts(source.graphId, 'mix')).inputs.map(port => port.id), ['in1', 'in2']);
  const added = valueOf(await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'add-lane', graphId: source.graphId,
    expectedRevision: 0, operations: [{ type: 'parameter.set', nodeId: 'mix', parameterId: 'inputs', value: 3 }],
  }));
  assert.equal(added.revision, 1);
  assert.deepEqual(valueOf(await engine.listNodePorts(source.graphId, 'mix')).inputs.map(port => port.id), ['in1', 'in2', 'in3']);
  const missing = await engine.listNodePorts(source.graphId, 'missing');
  assert.equal(!missing.ok && missing.error.code, 'NOT_FOUND');
});

test('a third-port connection and a fractional count are rejected without a commit', async () => {
  const { core, engine } = engineFor(graph(2));
  const third = await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'third-port', graphId: 'mixer-ports',
    expectedRevision: 0, operations: [{
      type: 'connection.add', connection: { id: 'c2', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in3' } },
    }],
  });
  assert.equal(third.ok, false);
  if (!third.ok) assert.match(third.error.message, /mix\.in3/);
  const fraction = await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'fractional', graphId: 'mixer-ports',
    expectedRevision: 0, operations: [{ type: 'parameter.set', nodeId: 'mix', parameterId: 'inputs', value: 2.5 }],
  });
  assert.equal(fraction.ok, false);
  assert.equal(valueOf(await core.readGraph('mixer-ports')).revision, 0);
  assert.equal(core.lastCommit(), undefined);
});

test('shrinking lanes that would remove a locked connection endpoint is rejected atomically', async () => {
  const base = graph(3, 'in3');
  const source: SoundGraph = {
    ...base,
    nodes: base.nodes.map(node => node.id === 'osc' ? { ...node, locked: true } : node),
  };
  const { core, engine } = engineFor(source, true);
  const before = valueOf(await core.readGraph(source.graphId));
  const rejected = await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'shrink-locked', graphId: source.graphId,
    expectedRevision: 0, operations: [
      { type: 'parameter.set', nodeId: 'mix', parameterId: 'inputs', value: 2 },
      { type: 'connection.remove', connectionId: 'c1' },
    ],
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.error.code, 'LOCKED_SCOPE');
  assert.deepEqual(valueOf(await core.readGraph(source.graphId)), before);
  assert.equal(core.lastCommit(), undefined);
});