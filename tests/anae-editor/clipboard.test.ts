import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, NodeInstance } from '../../packages/contracts/src/index.ts';
import type { Point } from '../../apps/anae-editor/src/canvas-interaction.ts';
import { copyNodes, planPaste } from '../../apps/anae-editor/src/clipboard.ts';

const noise: NodeInstance = { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} };
const filter: NodeInstance = {
  id: 'filter', moduleId: 'anae.lowpass', moduleVersion: '0.1.0', layerId: 'main',
  parameters: { frequency: 1000, resonance: 0 },
  envelopes: { frequency: [{ timeSeconds: 0, value: 1000 }, { timeSeconds: 0.4, value: 200 }] },
  locked: true,
};
const gain: NodeInstance = { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } };
const sine: NodeInstance = { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } };
const connections: Connection[] = [
  { id: 'noise-filter', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: 'filter', portId: 'audioIn' } },
  { id: 'filter-amp', from: { nodeId: 'filter', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
  { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } },
];
const positions: Record<string, Point> = {
  noise: { x: 45, y: 110 }, filter: { x: 300, y: 110 }, amp: { x: 560, y: 110 }, osc: { x: 45, y: 300 },
};
const names = { filter: '尾音滤波' };
const graph = { nodes: [noise, filter, gain, sine], connections };

test('copy keeps selected nodes, their layout, names and internal connections only', () => {
  const snapshot = copyNodes(graph, ['filter', 'amp'], positions, names);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.nodes.map(node => node.id), ['filter', 'amp']);
  assert.deepEqual(snapshot.connections.map(connection => connection.id), ['filter-amp']);
  assert.deepEqual(snapshot.positions, { filter: { x: 300, y: 110 }, amp: { x: 560, y: 110 } });
  assert.deepEqual(snapshot.names, { filter: '尾音滤波' });
  assert.equal(copyNodes(graph, [], positions, names), null);
});

test('paste creates new IDs, unlocks copies, centers the group and remaps internal wires', () => {
  const snapshot = copyNodes(graph, ['filter', 'amp'], positions, names);
  assert.ok(snapshot);
  const counter = new Map<string, number>();
  const plan = planPaste(
    snapshot,
    { x: 500, y: 300 },
    (node) => `copy-${node.id}`,
    () => `wire-${(counter.get('wire') ?? 0) + 1}`,
  );
  assert.ok(plan);
  assert.deepEqual(plan.nodeIds, ['copy-filter', 'copy-amp']);
  assert.deepEqual(plan.operations.map(operation => operation.type), ['node.add', 'node.add', 'connection.add']);
  const filterCopy = plan.operations[0]!;
  assert.equal(filterCopy.type, 'node.add');
  if (filterCopy.type !== 'node.add') return;
  assert.equal(filterCopy.node.id, 'copy-filter');
  assert.equal('locked' in filterCopy.node, false);
  assert.deepEqual(filterCopy.node.envelopes, filter.envelopes);
  assert.notEqual(filterCopy.node.envelopes, filter.envelopes);
  assert.deepEqual(plan.positions, { 'copy-filter': { x: 260, y: 222.5 }, 'copy-amp': { x: 520, y: 222.5 } });
  assert.deepEqual(plan.names, { 'copy-filter': '尾音滤波' });
  const wire = plan.operations[2]!;
  assert.equal(wire.type, 'connection.add');
  if (wire.type !== 'connection.add') return;
  assert.deepEqual(wire.connection, {
    id: 'wire-1',
    from: { nodeId: 'copy-filter', portId: 'audioOut' },
    to: { nodeId: 'copy-amp', portId: 'audioIn' },
  });
});

test('paste keeps the original layer and ignores an empty clipboard', () => {
  const snapshot = copyNodes(graph, ['filter'], positions, names);
  assert.ok(snapshot);
  const plan = planPaste(snapshot, { x: 0, y: 0 }, () => 'copy', () => 'wire');
  assert.ok(plan);
  const operation = plan.operations[0]!;
  assert.equal(operation.type, 'node.add');
  if (operation.type !== 'node.add') return;
  assert.equal(operation.node.layerId, 'main');
  assert.deepEqual(planPaste({ nodes: [], connections: [], positions: {}, names: {} }, { x: 0, y: 0 }, () => 'x', () => 'y'), null);
});

test('copies graph objects wrapped in reactive proxies', () => {
  const proxied = new Proxy({ nodes: [filter, gain], connections }, {});
  const snapshot = copyNodes(proxied, ['filter', 'amp'], positions, names);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.nodes.map(node => node.id), ['filter', 'amp']);
  assert.deepEqual(snapshot.connections.map(connection => connection.id), ['filter-amp']);
});