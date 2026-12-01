import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, SoundGraph } from '../../packages/contracts/src/index.ts';
import { layoutForGraph, parseProject, serializeProject } from '../../apps/anae-editor/src/project-file.ts';

const definitions: readonly NodeDefinition[] = [
  { id: 'anae.sine', version: '0.1.0', description: 'Sine', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }] },
];

const graph: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'project-test', revision: 3, seed: 42,
  layers: [{ id: 'main', name: 'Main', locked: false }],
  nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 660 }, locked: true }],
  connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
};
const layout = { osc: { x: 45, y: 110 }, $output: { x: 1010, y: 110 } };

test('round trips a project with graph, layout and lock state', () => {
  const parsed = parseProject(serializeProject(graph, layout), definitions);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.project.graph, graph);
  assert.deepEqual(parsed.project.layout, layout);
  assert.equal(parsed.project.graph.nodes[0]?.locked, true);
});

test('accepts legacy 0.1.0 graphs and fills missing layout positions', () => {
  const legacy = {
    ...graph,
    schemaVersion: '0.1.0' as const,
    nodes: graph.nodes.map(node => {
      const copy = { ...node };
      delete copy.locked;
      return copy;
    }),
  };
  const parsed = parseProject(serializeProject(legacy, { osc: { x: 1, y: 2 } }), definitions);
  assert.ok(parsed.ok);
  const filled = layoutForGraph(parsed.project.graph, parsed.project.layout);
  assert.deepEqual(filled.osc, { x: 1, y: 2 });
  assert.deepEqual(filled.$output, { x: 1010, y: 110 });
});

test('rejects damaged JSON, unsupported versions, invalid layout and unknown modules', () => {
  assert.equal(parseProject('{', definitions).ok, false);
  const unsupported = parseProject(JSON.stringify({ fileVersion: 2, graph, layout }), definitions);
  assert.equal(!unsupported.ok && /不支持的工程文件版本/.test(unsupported.error), true);
  const badLayout = parseProject(JSON.stringify({ fileVersion: 1, graph, layout: { osc: { x: 'left', y: 2 } } }), definitions);
  assert.equal(!badLayout.ok && /布局坐标无效/.test(badLayout.error), true);
  const missingModule = parseProject(JSON.stringify({
    fileVersion: 1,
    graph: { ...graph, nodes: graph.nodes.map(node => ({ ...node, moduleVersion: '9.0.0' })) },
    layout,
  }), definitions);
  assert.equal(!missingModule.ok && /UNKNOWN_MODULE/.test(missingModule.error), true);
});

test('rejects malformed graph shapes before semantic validation', () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ['missing layers', { ...graph, layers: undefined }, /layers/],
    ['wrong layers type', { ...graph, layers: "main" }, /layers/],
    ['wrong nodes type', { ...graph, nodes: {} }, /nodes/],
    ['wrong node parameters type', { ...graph, nodes: [{ ...graph.nodes[0]!, parameters: [] }] }, /parameters/],
    ['wrong connections type', { ...graph, connections: "none" }, /connections/],
    ['null node', { ...graph, nodes: [null] }, /节点结构/],
  ];
  for (const [name, badGraph, pattern] of cases) {
    const parsed = parseProject(JSON.stringify({ fileVersion: 1, graph: badGraph, layout }), definitions);
    assert.equal(parsed.ok, false, name);
    assert.match(!parsed.ok ? parsed.error : '', pattern, name);
  }
});

test('layout only keeps graph nodes and the output card', () => {
  const filled = layoutForGraph(graph, { ghost: { x: 5, y: 6 }, osc: { x: 7, y: 8 } });
  assert.deepEqual(filled, { osc: { x: 7, y: 8 }, $output: { x: 1010, y: 110 } });
});