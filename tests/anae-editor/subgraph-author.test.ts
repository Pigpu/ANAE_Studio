import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  definitionContentId, definitionFromSelection, validateImportedDefinition,
} from '../../apps/anae-editor/src/subgraph-author.ts';
import type { Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinition, SubgraphDefinitionV1 } from '../../packages/soundgraph/src/index.ts';
import { normalizeSubgraphDefinition } from '../../packages/soundgraph/src/index.ts';
import {
  parseCandidateProject, serializeCandidateProject,
} from '../fixtures/plan-render/candidate-project.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function sourceGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'author-source', revision: 2, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'fm', moduleId: 'anae.fm', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220, ratio: 2, depth: 0.5 } },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.4 } },
    ],
    connections: [{ id: 'fm-amp', from: { nodeId: 'fm', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
  };
}

function exportDefinition(graph: SoundGraph, selected: readonly string[]): SubgraphDefinitionV1 {
  return valueOf(definitionFromSelection(graph, selected, planDefinitions, { version: '0.1.0' }));
}

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/handoff/${name}`, import.meta.url), 'utf8')) as unknown;
}

test('exports a selected oscillator and gain as a two-parameter source subgraph', () => {
  const graph = sourceGraph();
  const before = JSON.stringify(graph);
  const definition = exportDefinition(graph, ['fm', 'amp']);
  assert.equal(JSON.stringify(graph), before);
  assert.match(definition.id, /^anae\.subgraph\.user-[0-9a-f]{16}$/);
  assert.deepEqual(definition.inputs, []);
  assert.deepEqual(definition.outputs, [{ id: 'audioOut', kind: 'audio' }]);
  assert.deepEqual(definition.output, { nodeId: 'amp', portId: 'audioOut' });
  assert.equal(definition.nodes.length, 2);
  assert.equal(definition.parameters.length, 2);
  assert.deepEqual(definition.parameters.map(parameter => parameter.id), ['frequency', 'ratio']);
  assert.equal(definition.parameters[0]!.targets[0]!.nodeId, 'fm');
  assert.equal(definition.parameters[1]!.targets[0]!.nodeId, 'fm');
});

test('authoring rejects external inputs, samples, cross-layer selection and nested subgraphs', () => {
  const external = sourceGraph() as any;
  external.nodes.push({ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } });
  external.connections.push({ id: 'osc-fm', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'fm', portId: 'audioIn' } });
  const incoming = definitionFromSelection(external, ['fm', 'amp'], planDefinitions, { version: '0.1.0' });
  assert.equal(incoming.ok, false);
  if (!incoming.ok) assert.match(incoming.error.message, /入边|零输入/);

  const sample = sourceGraph() as any;
  sample.nodes[1] = { ...sample.nodes[1]!, moduleId: 'anae.sample-player', parameters: { sampleId: 1 } };
  const sampled = definitionFromSelection(sample, ['fm', 'amp'], planDefinitions, { version: '0.1.0' });
  assert.equal(sampled.ok, false);
  if (!sampled.ok) assert.match(sampled.error.message, /采样/);

  const crossLayer = sourceGraph() as any;
  crossLayer.layers.push({ id: 'other', name: 'Other', locked: false });
  crossLayer.nodes[1] = { ...crossLayer.nodes[1]!, layerId: 'other' };
  const crossed = definitionFromSelection(crossLayer, ['fm', 'amp'], planDefinitions, { version: '0.1.0' });
  assert.equal(crossed.ok, false);
  if (!crossed.ok) assert.match(crossed.error.message, /跨声层/);

  const nested = sourceGraph() as any;
  nested.nodes[0] = { ...nested.nodes[0]!, moduleId: 'anae.subgraph.other', moduleVersion: '0.1.0' };
  const nestedResult = definitionFromSelection(nested, ['fm', 'amp'], planDefinitions, { version: '0.1.0' });
  assert.equal(nestedResult.ok, false);
  if (!nestedResult.ok) assert.match(nestedResult.error.message, /嵌套/);
});

test('the same selection with a different output endpoint gets a different ID', () => {
  const throughGain = sourceGraph();
  const bypassGain = sourceGraph();
  bypassGain.output = { nodeId: 'fm', portId: 'audioOut' };

  const gainFirst = exportDefinition(throughGain, ['fm', 'amp']);
  const gainBypassed = exportDefinition(bypassGain, ['fm', 'amp']);

  assert.deepEqual(gainFirst.output, { nodeId: 'amp', portId: 'audioOut' });
  assert.deepEqual(gainBypassed.output, { nodeId: 'fm', portId: 'audioOut' });
  assert.notEqual(gainFirst.id, gainBypassed.id);
  assert.equal(definitionContentId(gainFirst), gainFirst.id);
  assert.equal(definitionContentId(gainBypassed), gainBypassed.id);

  // Both definitions can be imported into one catalog, then saved and reopened.
  const firstImport = validateImportedDefinition(gainFirst, [], planDefinitions);
  assert.equal(firstImport.ok, true);
  const secondImport = validateImportedDefinition(gainBypassed, [gainFirst], planDefinitions);
  assert.equal(secondImport.ok, true);

  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'author-host', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      {
        id: 'call-a', moduleId: gainFirst.id, moduleVersion: gainFirst.version, layerId: 'main',
        parameters: Object.fromEntries(gainFirst.parameters.map(parameter => [parameter.id, parameter.default])),
      },
      {
        id: 'call-b', moduleId: gainBypassed.id, moduleVersion: gainBypassed.version, layerId: 'main',
        parameters: Object.fromEntries(gainBypassed.parameters.map(parameter => [parameter.id, parameter.default])),
      },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      { id: 'a-mix', from: { nodeId: 'call-a', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
      { id: 'b-mix', from: { nodeId: 'call-b', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' } },
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
  const saved = valueOf(serializeCandidateProject(host, { 'call-a': { x: 40, y: 40 }, 'call-b': { x: 40, y: 260 } }, [gainFirst, gainBypassed]));
  const reopened = valueOf(parseCandidateProject(saved, planDefinitions));
  assert.deepEqual(reopened.definitions.map(definition => definition.id), [gainFirst.id, gainBypassed.id]);
  assert.equal(reopened.graph.nodes.length, 5);
  assert.deepEqual(reopened.graph.output, { nodeId: 'mix', portId: 'audioOut' });
});

test('identical content keeps a stable ID and is not exported twice into the same catalog', () => {
  const first = exportDefinition(sourceGraph(), ['fm', 'amp']);
  const second = exportDefinition(sourceGraph(), ['fm', 'amp']);
  assert.equal(first.id, second.id);

  const duplicate = definitionFromSelection(sourceGraph(), ['fm', 'amp'], planDefinitions, {
    version: '0.1.0', existingDefinitions: [first],
  });
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.match(duplicate.error.message, /已存在/);
});

test('an out-of-range node value is reported instead of thrown', () => {
  const base = sourceGraph();
  const graph: SoundGraph = {
    ...base,
    nodes: [
      { ...base.nodes[0]!, parameters: { frequency: 99999, ratio: 2, depth: 0.5 } },
      base.nodes[1]!,
    ],
  };
  const result = definitionFromSelection(graph, ['fm', 'amp'], planDefinitions, { version: '0.1.0' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error.message, /fm\.frequency/);
});

test('import rejects null entries with the exact path instead of throwing', () => {
  const definition = exportDefinition(sourceGraph(), ['fm', 'amp']);
  const candidates: Array<[string, unknown]> = [
    ['nodes[0]', { ...definition, nodes: [null] }],
    ['nodes[1]', { ...definition, nodes: [definition.nodes[0], 'amp'] }],
    ['output', { ...definition, output: { nodeId: 'amp' } }],
    ['output.nodeId', { ...definition, output: { nodeId: 'missing', portId: 'audioOut' } }],
    ['connections[0].from.portId', {
      ...definition,
      connections: [{ id: 'fm-amp', from: { nodeId: 'fm' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
    }],
    ['connections[0].to.nodeId', {
      ...definition,
      connections: [{ id: 'fm-amp', from: { nodeId: 'fm', portId: 'audioOut' }, to: { nodeId: 'nope', portId: 'audioIn' } }],
    }],
    ['parameters[0].targets[0]', {
      ...definition,
      parameters: [{ ...definition.parameters[0]!, targets: [null] }],
    }],
    ['parameters[0].targets[0].nodeId', {
      ...definition,
      parameters: [{ ...definition.parameters[0]!, targets: [{ nodeId: 'nope', parameterId: 'frequency' }] }],
    }],
    ['parameters[0].minimum', {
      ...definition,
      parameters: [{ ...definition.parameters[0]!, minimum: 'low' }],
    }],
    ['parameters[0].default', {
      ...definition,
      parameters: [{ ...definition.parameters[0]!, default: 99999 }],
    }],
  ];
  for (const [path, value] of candidates) {
    const result = validateImportedDefinition(value, []);
    assert.equal(result.ok, false, `expected a rejection for ${path}`);
    if (!result.ok) assert.ok(result.error.message.includes(path), `${path} not in: ${result.error.message}`);
  }
});

test('import reports unregistered modules and undeclared parameter targets with paths', () => {
  const definition = exportDefinition(sourceGraph(), ['fm', 'amp']);

  const unknownModule = validateImportedDefinition({
    ...definition,
    nodes: definition.nodes.map(node => node.id === 'amp' ? { ...node, moduleId: 'anae.unknown' } : node),
  }, [], planDefinitions);
  assert.equal(unknownModule.ok, false);
  if (!unknownModule.ok) {
    assert.equal(unknownModule.error.code, 'UNKNOWN_MODULE');
    assert.match(unknownModule.error.message, /nodes\[1\]/);
  }

  const badTarget = validateImportedDefinition({
    ...definition,
    parameters: [
      { ...definition.parameters[0]!, targets: [{ nodeId: 'fm', parameterId: 'nope' }] },
      definition.parameters[1]!,
    ],
  }, [], planDefinitions);
  assert.equal(badTarget.ok, false);
  if (!badTarget.ok) assert.match(badTarget.error.message, /parameters\[0\]\.targets\[0\]\.parameterId/);
});

test('existing definition files keep their own IDs and stay importable', () => {
  const first = valueOf(validateImportedDefinition(fixture('definition-220.subgraph.json'), [], planDefinitions));
  const second = valueOf(validateImportedDefinition(fixture('definition-330.subgraph.json'), [first], planDefinitions));
  assert.equal(first.id, 'anae.subgraph.user-071f0ae0f9d58dcd');
  assert.notEqual(first.id, second.id);
  assert.equal(normalizeSubgraphDefinition(first).outputs[0]!.source.nodeId, 'amp');
  assert.equal(normalizeSubgraphDefinition(second).outputs[0]!.source.nodeId, 'amp');
});

test('duplicate and sample-bearing definitions are still rejected', () => {
  const definition = exportDefinition(sourceGraph(), ['fm', 'amp']);
  const duplicate = validateImportedDefinition(definition, [definition]);
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.match(duplicate.error.message, /已存在/);

  const sampled: SubgraphDefinition = {
    ...definition,
    nodes: definition.nodes.map(node => node.id === 'amp' ? { ...node, moduleId: 'anae.sample-player', parameters: { sampleId: 1 } } : node),
  };
  const sampledResult = validateImportedDefinition(sampled, []);
  assert.equal(sampledResult.ok, false);
  if (!sampledResult.ok) assert.match(sampledResult.error.message, /采样/);
});