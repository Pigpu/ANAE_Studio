import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { expandSubgraphs, subgraphNodeId, subgraphParameterOperations } from '../../packages/soundgraph/src/index.ts';
import type { GraphOperation, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  energyPulseDefinition, energyPulseHostGraph, planDefinitions,
} from '../fixtures/plan-render/harness.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function hostWithValues(values: Record<string, number>): SoundGraph {
  return {
    ...energyPulseHostGraph(),
    nodes: energyPulseHostGraph().nodes.map(node => node.id === 'pulse-a' ? { ...node, parameters: values } : node),
  };
}

function expandedWithValues(values: Record<string, number>): SoundGraph {
  return valueOf(expandSubgraphs(hostWithValues(values), [energyPulseDefinition], planDefinitions));
}

function operationsFor(values: Record<string, number>): GraphOperation[] {
  return [...valueOf(subgraphParameterOperations(energyPulseDefinition, 'pulse-a', values, planDefinitions))];
}

const aOsc = subgraphNodeId('pulse-a', 'osc');
const aAmp = subgraphNodeId('pulse-a', 'amp');
const bOsc = subgraphNodeId('pulse-b', 'osc');
const bAmp = subgraphNodeId('pulse-b', 'amp');

test('a macro batch changes one instance and leaves the other untouched', async () => {
  const graph = expandedWithValues({});
  const core = valueOf(createAnaeCore(graph, planDefinitions, { allowNodeLock: true }));
  const operations = operationsFor({ pitchHz: 660, intensity: 0.5 });
  const applied = valueOf(await core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'set-pulse-a', graphId: graph.graphId,
    expectedRevision: graph.revision, operations: operations as [GraphOperation, ...GraphOperation[]],
  }));
  const find = (id: string) => applied.nodes.find(node => node.id === id);
  assert.deepEqual(find(aOsc)?.parameters, { frequency: 660 });
  assert.deepEqual(find(aAmp)?.parameters, { gain: 0.5 });
  assert.deepEqual(find(aAmp)?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.12, value: 0 },
  ]);
  assert.deepEqual(find(bOsc)?.parameters, { frequency: 440 });
  assert.deepEqual(find(bAmp)?.parameters, { gain: 0.8 });
  assert.deepEqual(find(bAmp)?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 },
  ]);
});

test('a locked target rejects the whole macro batch', async () => {
  const graph = expandedWithValues({});
  const core = valueOf(createAnaeCore(graph, planDefinitions, { allowNodeLock: true }));
  const locked = valueOf(await core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock-amp', graphId: graph.graphId,
    expectedRevision: graph.revision,
    operations: [{ type: 'node.lock.set', nodeId: aAmp, locked: true }],
  }));
  assert.equal(locked.revision, graph.revision + 1);
  const operations = operationsFor({ pitchHz: 660, intensity: 0.5 });
  const rejected = await core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'macro-onto-locked', graphId: graph.graphId,
    expectedRevision: locked.revision, operations: operations as [GraphOperation, ...GraphOperation[]],
  });
  assert.equal(rejected.ok, false);
  if (rejected.ok) return;
  assert.equal(rejected.error.code, 'LOCKED_SCOPE');
  const current = valueOf(await core.readGraph(graph.graphId));
  assert.equal(current.revision, locked.revision);
  assert.deepEqual(current.nodes.find(node => node.id === aOsc)?.parameters, { frequency: 440 });
  assert.deepEqual(current.nodes.find(node => node.id === aAmp)?.parameters, { gain: 0.8 });
});

test('macro mapping rejects an out-of-range public value before applying anything', async () => {
  const graph = expandedWithValues({});
  const core = valueOf(createAnaeCore(graph, planDefinitions, { allowNodeLock: true }));
  const mapped = subgraphParameterOperations(energyPulseDefinition, 'pulse-a', { pitchHz: 3000 }, planDefinitions);
  assert.equal(mapped.ok, false);
  if (mapped.ok) return;
  assert.equal(mapped.error.code, 'INVALID_GRAPH');
  assert.match(mapped.error.message, /outside its range/);
  const current = valueOf(await core.readGraph(graph.graphId));
  assert.deepEqual(current.nodes.find(node => node.id === aOsc)?.parameters, { frequency: 440 });
});

test('a partial macro edit changes only the supplied public value', async () => {
  const graph = expandedWithValues({ pitchHz: 440, intensity: 0.2 });
  const core = valueOf(createAnaeCore(graph, planDefinitions, { allowNodeLock: true }));
  const initial = valueOf(await core.readGraph(graph.graphId));
  assert.deepEqual(initial.nodes.find(node => node.id === aAmp)?.parameters, { gain: 0.2 });
  assert.deepEqual(initial.nodes.find(node => node.id === aAmp)?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.12, value: 0 },
  ]);

  const operations = operationsFor({ pitchHz: 660 });
  assert.deepEqual(operations, [
    { type: 'parameter.set', nodeId: aOsc, parameterId: 'frequency', value: 660 },
  ]);
  const applied = valueOf(await core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'pitch-only', graphId: graph.graphId,
    expectedRevision: graph.revision, operations: operations as [GraphOperation, ...GraphOperation[]],
  }));
  assert.deepEqual(applied.nodes.find(node => node.id === aOsc)?.parameters, { frequency: 660 });
  assert.deepEqual(applied.nodes.find(node => node.id === aAmp)?.parameters, { gain: 0.2 });
  assert.deepEqual(applied.nodes.find(node => node.id === aAmp)?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.12, value: 0 },
  ]);
  assert.deepEqual(applied.nodes.find(node => node.id === bAmp)?.parameters, { gain: 0.8 });

  const restored = valueOf(await core.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'pitch-back', graphId: graph.graphId,
    expectedRevision: applied.revision,
    operations: operationsFor({ pitchHz: 440 }) as [GraphOperation, ...GraphOperation[]],
  }));
  assert.deepEqual(restored.nodes.find(node => node.id === aOsc)?.parameters, { frequency: 440 });
  assert.deepEqual(restored.nodes.find(node => node.id === aAmp)?.parameters, { gain: 0.2 });
  assert.deepEqual(restored.nodes.find(node => node.id === aAmp)?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.12, value: 0 },
  ]);
});

test('initial expansion still fills default public values', () => {
  const graph = expandedWithValues({});
  assert.deepEqual(graph.nodes.find(node => node.id === aOsc)?.parameters, { frequency: 440 });
  assert.deepEqual(graph.nodes.find(node => node.id === aAmp)?.parameters, { gain: 0.8 });
});