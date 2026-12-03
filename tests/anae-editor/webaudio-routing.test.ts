import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, NodeDefinition, NodeInstance, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { analyzeGraphDuration } from '../../packages/renderer-webaudio/src/index.ts';
import { buildGraphRouting } from '../../packages/renderer-webaudio/src/graph-routing.ts';

const node = (id: string, moduleId: string, parameters: Record<string, number> = {}): NodeInstance => ({
  id, moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters,
});
const link = (id: string, fromNode: string, fromPort: string, toNode: string, toPort: string): Connection => ({
  id, from: { nodeId: fromNode, portId: fromPort }, to: { nodeId: toNode, portId: toPort },
});

const nodes: NodeInstance[] = [
  node('osc', 'anae.sine', { frequency: 440 }),
  node('left', 'anae.gain', { gain: 0.5 }),
  node('right', 'anae.gain', { gain: 0.25 }),
  node('mix', 'anae.mixer', { inputs: 2 }),
  node('lfo', 'anae.lfo'),
  node('filter', 'anae.lowpass', { frequency: 500 }),
  node('orphan', 'anae.sine', { frequency: 880 }),
];
const connections: Connection[] = [
  link('shared-left', 'osc', 'audioOut', 'left', 'audioIn'),
  link('shared-right', 'osc', 'audioOut', 'right', 'audioIn'),
  link('left-mix', 'left', 'audioOut', 'mix', 'in1'),
  link('right-mix', 'right', 'audioOut', 'mix', 'in2'),
  link('lfo-filter', 'lfo', 'controlOut', 'filter', 'modulationIn'),
];
const graph: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'routing-test', revision: 3, seed: 42,
  layers: [{ id: 'main', name: 'Main', locked: false }],
  nodes, connections, timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
};

test('node, connection and port lookups match the existing find and filter queries', () => {
  const routing = buildGraphRouting(graph);
  for (const item of nodes) assert.equal(routing.node(item.id), graph.nodes.find(candidate => candidate.id === item.id));
  for (const item of connections) {
    assert.equal(routing.connection(item.id), graph.connections.find(candidate => candidate.id === item.id));
    assert.deepEqual(routing.incoming(item.to.nodeId, item.to.portId), graph.connections.filter(candidate => candidate.to.nodeId === item.to.nodeId && candidate.to.portId === item.to.portId));
    assert.deepEqual(routing.outgoing(item.from.nodeId, item.from.portId), graph.connections.filter(candidate => candidate.from.nodeId === item.from.nodeId && candidate.from.portId === item.from.portId));
  }
  assert.deepEqual(routing.output(), graph.output);
});

test('shared sources, mixer lanes and an LFO control line keep all routes and order', () => {
  const routing = buildGraphRouting(graph);
  assert.deepEqual(routing.outgoing('osc', 'audioOut').map(item => item.id), ['shared-left', 'shared-right']);
  assert.deepEqual(routing.incoming('mix').map(item => item.id), ['left-mix', 'right-mix']);
  assert.deepEqual(routing.incoming('mix', 'in2').map(item => item.id), ['right-mix']);
  assert.deepEqual(routing.incoming('filter', 'modulationIn').map(item => item.id), ['lfo-filter']);
  assert.deepEqual(routing.outgoing('lfo', 'controlOut').map(item => item.id), ['lfo-filter']);
  assert.deepEqual(routing.incoming('mix', 'in3'), []);
});

test('unconnected nodes and unknown ports return no routes', () => {
  const routing = buildGraphRouting(graph);
  assert.equal(routing.node('orphan')?.id, 'orphan');
  assert.deepEqual(routing.incoming('orphan'), []);
  assert.deepEqual(routing.outgoing('orphan'), []);
  assert.equal(routing.node('missing'), undefined);
  assert.equal(routing.connection('missing'), undefined);
  assert.deepEqual(routing.incoming('missing'), []);
  assert.deepEqual(routing.outgoing('missing', 'audioOut'), []);
});

test('duplicate IDs keep first-match and original-order semantics', () => {
  const duplicateNodes = [...nodes, node('osc', 'anae.sine', { frequency: 880 })];
  const duplicateConnections = [
    ...connections,
    link('shared-left', 'osc', 'audioOut', 'left', 'audioIn'),
  ];
  const malformed: SoundGraph = { ...graph, nodes: duplicateNodes, connections: duplicateConnections };
  const routing = buildGraphRouting(malformed);
  assert.equal(routing.node('osc')?.parameters.frequency, 440);
  assert.equal(routing.connection('shared-left'), duplicateConnections[0]);
  assert.deepEqual(routing.outgoing('osc', 'audioOut').map(item => item.id), ['shared-left', 'shared-right', 'shared-left']);
  assert.equal(routing.incoming('left', 'audioIn').length, 2);
});

test('building two routing tables does not mutate either graph or share state', () => {
  const second: SoundGraph = {
    ...graph,
    graphId: 'routing-second',
    nodes: graph.nodes.filter(item => item.id !== 'lfo'),
    connections: graph.connections.filter(item => item.id !== 'lfo-filter'),
    output: { nodeId: 'left', portId: 'audioOut' },
  };
  const beforeGraph = JSON.stringify(graph);
  const beforeSecond = JSON.stringify(second);
  const firstRouting = buildGraphRouting(graph);
  const secondRouting = buildGraphRouting(second);
  assert.deepEqual(firstRouting.incoming('filter', 'modulationIn').map(item => item.id), ['lfo-filter']);
  assert.deepEqual(secondRouting.incoming('filter', 'modulationIn'), []);
  assert.equal(secondRouting.node('lfo'), undefined);
  assert.deepEqual(firstRouting.output(), { nodeId: 'mix', portId: 'audioOut' });
  assert.deepEqual(secondRouting.output(), { nodeId: 'left', portId: 'audioOut' });
  assert.equal(JSON.stringify(graph), beforeGraph);
  assert.equal(JSON.stringify(second), beforeSecond);
});

test('a graph without an output is still queryable', () => {
  const routing = buildGraphRouting({ ...graph, output: null });
  assert.equal(routing.output(), null);
  assert.equal(routing.node('mix')?.id, 'mix');
});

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
    id: 'test.collision', version: '0.1.0', description: 'Custom collision port',
    inputs: [{ id: 'b\u0000audioIn', kind: 'audio' }], outputs: [{ id: 'b\u0000audioOut', kind: 'audio' }],
    parameters: [],
  },
];

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

test('node and port IDs are indexed separately for incoming routes', () => {
  const collision: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'collision-incoming', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      node('osc', 'anae.sine', { frequency: 440 }),
      node('a\u0000b', 'anae.gain', { gain: 0.5 }),
      node('a', 'test.collision'),
    ],
    connections: [
      link('to-gain', 'osc', 'audioOut', 'a\u0000b', 'audioIn'),
      link('to-custom', 'osc', 'audioOut', 'a', 'b\u0000audioIn'),
    ],
    timeline: [], output: { nodeId: 'a\u0000b', portId: 'audioOut' },
  };
  const routing = buildGraphRouting(collision);
  assert.deepEqual(routing.incoming('a\u0000b', 'audioIn').map(item => item.id), ['to-gain']);
  assert.deepEqual(routing.incoming('a', 'b\u0000audioIn').map(item => item.id), ['to-custom']);
  assert.equal(routing.incoming('a\u0000b', 'audioIn').length, 1);
  assert.equal(routing.incoming('a', 'b\u0000audioIn').length, 1);
  const core = valueOf(createAnaeCore(collision, definitions));
  const analyzed = analyzeGraphDuration(valueOf(core.readGraph('collision-incoming')));
  assert.equal(analyzed.ok, true);
  if (analyzed.ok) assert.equal(analyzed.value.kind, 'continuous');
});

test('node and port IDs are indexed separately for outgoing routes', () => {
  const collision: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'collision-outgoing', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      node('a\u0000b', 'anae.sine', { frequency: 440 }),
      node('a', 'test.collision'),
      node('sink', 'test.collision'),
    ],
    connections: [
      link('from-gain', 'a\u0000b', 'audioOut', 'sink', 'b\u0000audioIn'),
      link('from-custom', 'a', 'b\u0000audioOut', 'sink', 'b\u0000audioIn'),
    ],
    timeline: [], output: { nodeId: 'sink', portId: 'b\u0000audioOut' },
  };
  const routing = buildGraphRouting(collision);
  assert.deepEqual(routing.outgoing('a\u0000b', 'audioOut').map(item => item.id), ['from-gain']);
  assert.deepEqual(routing.outgoing('a', 'b\u0000audioOut').map(item => item.id), ['from-custom']);
});