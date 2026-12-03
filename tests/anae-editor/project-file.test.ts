import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  decodeBase64, encodeBase64, layoutForGraph, MAX_PROJECT_ASSET_BYTES, parseProject, serializeProject,
} from '../../apps/anae-editor/src/project-file.ts';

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

test('keeps 0.1.0 and 0.2.0 graph semantics across save and reopen', () => {
  const legacy = {
    ...graph,
    schemaVersion: '0.1.0' as const,
    nodes: graph.nodes.map(node => {
      const copy = { ...node };
      delete copy.locked;
      return copy;
    }),
  };
  const legacyText = serializeProject(legacy, layout, { osc: '旧振荡器' });
  const legacyParsed = parseProject(legacyText, definitions);
  assert.ok(legacyParsed.ok);
  assert.equal(legacyParsed.project.fileVersion, 1);
  assert.equal(legacyParsed.project.graph.schemaVersion, '0.1.0');
  assert.deepEqual(legacyParsed.project.graph.nodes, legacy.nodes);
  assert.deepEqual(legacyParsed.project.nodeNames, { osc: '旧振荡器' });
  const legacyAgain = parseProject(serializeProject(legacyParsed.project.graph, legacyParsed.project.layout, legacyParsed.project.nodeNames), definitions);
  assert.ok(legacyAgain.ok);
  assert.deepEqual(legacyAgain.project.graph, legacyParsed.project.graph);

  const currentText = serializeProject(graph, layout, { osc: '主振荡器' });
  const current = parseProject(currentText, definitions);
  assert.ok(current.ok);
  assert.equal(current.project.graph.schemaVersion, '0.2.0');
  assert.equal(current.project.graph.nodes[0]?.locked, true);
  const currentAgain = parseProject(serializeProject(current.project.graph, current.project.layout, current.project.nodeNames), definitions);
  assert.ok(currentAgain.ok);
  assert.deepEqual(currentAgain.project.graph, current.project.graph);
});

test('rejects a legacy project with a bad connection or unknown graph schema', () => {
  const badConnection = {
    ...graph,
    connections: [{ id: 'bad', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'osc', portId: 'missingIn' } }],
  };
  const bad = parseProject(JSON.stringify({ fileVersion: 1, graph: badConnection, layout }), definitions);
  assert.equal(bad.ok, false);
  assert.match(!bad.ok ? bad.error : '', /bad|missingIn/);
  const unknownGraph = parseProject(JSON.stringify({
    fileVersion: 1,
    graph: { ...graph, schemaVersion: '0.3.0' },
    layout,
  }), definitions);
  assert.equal(unknownGraph.ok, false);
  assert.match(!unknownGraph.ok ? unknownGraph.error : '', /Unsupported|0\.3/);
});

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
  const unsupported = parseProject(JSON.stringify({ fileVersion: 3, graph, layout }), definitions);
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

test('round trips node names, trims them and ignores stale IDs', () => {
  const text = serializeProject(graph, layout, { osc: '  主振荡器  ', ghost: '不存在', $output: '输出' });
  const parsed = parseProject(text, definitions);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.project.nodeNames, { osc: '主振荡器' });
  assert.equal(JSON.parse(serializeProject(graph, layout)).nodeNames, undefined);
});

test('reads old projects without names and rejects a malformed name map', () => {
  const parsed = parseProject(serializeProject(graph, layout), definitions);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.project.nodeNames, {});

  for (const bad of [[], 'names', { osc: 5 }]) {
    const result = parseProject(JSON.stringify({ fileVersion: 1, graph, layout, nodeNames: bad }), definitions);
    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.error : '', /nodeNames|名称/);
  }
});

test('round trips sample bindings and ignores stale node IDs', () => {
  const binding = { assetId: 'a'.repeat(64), name: 'tone.wav', sampleRate: 48000, durationSeconds: 0.25, channels: 2 };
  const text = serializeProject(graph, layout, {}, { osc: binding, ghost: { ...binding, name: 'old.wav' } });
  const parsed = parseProject(text, definitions);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.project.sampleBindings, { osc: binding });
  assert.equal(JSON.parse(serializeProject(graph, layout)).sampleBindings, undefined);
});

test('rejects a malformed sample binding for a current node', () => {
  for (const bad of [null, {}, { assetId: '', name: 'x', sampleRate: 48000, durationSeconds: 0.2, channels: 1 }]) {
    const result = parseProject(JSON.stringify({ fileVersion: 1, graph, layout, sampleBindings: { osc: bad } }), definitions);
    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.error : '', /素材绑定/);
  }
  const old = parseProject(serializeProject(graph, layout), definitions);
  assert.ok(old.ok);
  assert.deepEqual(old.project.sampleBindings, {});
});

test('round trips embedded project assets and deduplicates references', () => {
  const binding = { assetId: 'b'.repeat(64), name: 'tone.wav', sampleRate: 48000, durationSeconds: 0.25, channels: 1 };
  const payload = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]).buffer;
  const asset = { assetId: binding.assetId, name: binding.name, mimeType: 'audio/wav', bytes: encodeBase64(payload) };
  const parsed = parseProject(serializeProject(graph, layout, {}, { osc: binding }, [asset]), definitions);
  assert.ok(parsed.ok);
  assert.equal(parsed.project.fileVersion, 2);
  assert.deepEqual(parsed.project.assets, [asset]);
  assert.deepEqual(new Uint8Array(decodeBase64(parsed.project.assets[0]!.bytes)), new Uint8Array(payload));
});

test('rejects invalid or oversized embedded assets', () => {
  const graphWithBinding = { fileVersion: 2, graph, layout, assets: [] };
  const badBase64 = parseProject(JSON.stringify({
    ...graphWithBinding,
    assets: [{ assetId: 'a', name: 'x.wav', mimeType: 'audio/wav', bytes: 'not base64!' }],
  }), definitions);
  assert.equal(!badBase64.ok && /工程素材结构无效/.test(badBase64.error), true);
  const duplicate = parseProject(JSON.stringify({
    ...graphWithBinding,
    assets: [
      { assetId: 'a', name: 'x.wav', mimeType: 'audio/wav', bytes: 'AAAA' },
      { assetId: 'a', name: 'y.wav', mimeType: 'audio/wav', bytes: 'BBBB' },
    ],
  }), definitions);
  assert.equal(!duplicate.ok && /重复/.test(duplicate.error), true);
  const huge = 'A'.repeat(4 * Math.ceil((MAX_PROJECT_ASSET_BYTES + 1) / 3));
  assert.throws(() => serializeProject(graph, layout, {}, {}, [{
    assetId: 'huge', name: 'huge.wav', mimeType: 'audio/wav', bytes: huge,
  }]), /16 MB/);
  const oversized = parseProject(JSON.stringify({
    ...graphWithBinding,
    assets: [{ assetId: 'huge', name: 'huge.wav', mimeType: 'audio/wav', bytes: huge }],
  }), definitions);
  assert.equal(!oversized.ok && /16 MB/.test(oversized.error), true);
});