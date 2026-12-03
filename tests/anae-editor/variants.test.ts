import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  generateVariants, variantAdoptionBlocker, variantGraph, variantIsStale, variantOperations,
} from '../../apps/anae-editor/src/variants.ts';
import type { NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { energyPulseDefinition, energyPulseMixGraph, planDefinitions } from '../fixtures/plan-render/harness.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function callDefinition(): NodeDefinition {
  return {
    id: energyPulseDefinition.id,
    version: energyPulseDefinition.version,
    description: energyPulseDefinition.description,
    inputs: [],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: energyPulseDefinition.parameters.map(parameter => ({
      id: parameter.id,
      description: parameter.description,
      unit: parameter.unit,
      minimum: parameter.minimum,
      maximum: parameter.maximum,
      default: parameter.default,
      automatable: false,
    })),
  };
}

const definitions = [...planDefinitions, callDefinition()];
const graph = energyPulseMixGraph({ pitchHz: 660, intensity: 0.4 }, { pitchHz: 330, intensity: 0.6 });

test('the same graph and seed reproduce the same candidate values', () => {
  const first = valueOf(generateVariants(graph, definitions, 12345));
  const second = valueOf(generateVariants(graph, definitions, 12345));
  assert.deepEqual(second, first);
  const other = valueOf(generateVariants(graph, definitions, 54321));
  assert.notDeepEqual(other, first);
  assert.equal(first.length, 3);
  for (const candidate of first) {
    assert.equal(candidate.changes.length, 4);
    for (const change of candidate.changes) {
      const parameter = callDefinition().parameters.find(item => item.id === change.parameterId)!;
      assert.ok(change.value >= parameter.minimum && change.value <= parameter.maximum);
    }
  }
});

test('locked call nodes and locked layers are excluded from variants', () => {
  const lockedNode: SoundGraph = {
    ...graph,
    nodes: graph.nodes.map(node => node.id === 'pulse-a' ? { ...node, locked: true } : node),
  };
  const candidates = valueOf(generateVariants(lockedNode, definitions, 7));
  assert.equal(candidates[0]!.changes.some(change => change.nodeId === 'pulse-a'), false);
  assert.equal(candidates[0]!.changes.some(change => change.nodeId === 'pulse-b'), true);

  const lockedLayer: SoundGraph = {
    ...graph,
    layers: graph.layers.map(layer => ({ ...layer, locked: true })),
  };
  const blocked = generateVariants(lockedLayer, definitions, 7);
  assert.equal(blocked.ok, false);
});

test('variants derive a preview graph without changing the parent and reject stale parents', () => {
  const candidate = valueOf(generateVariants(graph, definitions, 12345))[0]!;
  const before = JSON.stringify(graph);
  const preview = valueOf(variantGraph(graph, candidate));
  assert.equal(JSON.stringify(graph), before);
  assert.equal(variantIsStale(candidate, graph), false);
  assert.deepEqual(variantOperations(candidate).map(operation => operation.type), ['parameter.set', 'parameter.set', 'parameter.set', 'parameter.set']);
  for (const change of candidate.changes) {
    assert.equal(preview.nodes.find(node => node.id === change.nodeId)?.parameters[change.parameterId], change.value);
  }
  const stale: SoundGraph = { ...graph, revision: graph.revision + 1 };
  assert.equal(variantIsStale(candidate, stale), true);
  const rejected = variantGraph(stale, candidate);
  assert.equal(rejected.ok, false);

  assert.equal(variantAdoptionBlocker(candidate, graph, 4, 4), null);
  assert.match(variantAdoptionBlocker(candidate, graph, 5, 4) ?? '', /工程已切换/);
  assert.match(variantAdoptionBlocker(candidate, stale, 4, 4) ?? '', /父工程修订已变化/);
});