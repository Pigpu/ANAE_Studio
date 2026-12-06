import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  expandSubgraphs, inputAcceptsAbsentSource, normalizeSubgraphDefinition, subgraphCallDefinition,
  subgraphCallDefinitions, subgraphConnectionId, subgraphInputConnectionId, subgraphInputIsRequired,
  subgraphNodeId, validateSoundGraph,
  type SubgraphDefinition, type SubgraphDefinitionV2,
} from '../../packages/soundgraph/src/index.ts';
import { parseCandidateProject, serializeCandidateProject } from '../../apps/anae-editor/src/subgraph-project.ts';
import { energyPulseDefinition, energyPulseHostGraph, planDefinitions } from '../fixtures/plan-render/harness.ts';

const layer = [{ id: 'main', name: 'Main', locked: false }];

/** planDefinitions has no LFO; the control port tests register this exact version locally. */
const lfoDefinition: NodeDefinition = {
  id: 'anae.lfo', version: '0.1.0', description: 'Low-frequency oscillator',
  inputs: [], outputs: [{ id: 'controlOut', kind: 'control' }],
  parameters: [
    { id: 'rate', description: 'Rate', unit: 'Hz', minimum: 0.1, maximum: 20, default: 4, automatable: false },
    { id: 'depth', description: 'Depth', unit: 'ratio', minimum: 0, maximum: 1, default: 0.5, automatable: false },
  ],
};
const controlsDefinitions: readonly NodeDefinition[] = [...planDefinitions, lfoDefinition];

function link(id: string, from: string, fromPort: string, to: string, toPort: string) {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

/** Two audio inputs, two audio outputs and one public gain parameter. */
function dualDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.dual-check',
    version: '0.1.0',
    description: 'Two independent gain lanes with explicit port mappings',
    inputs: [
      { id: 'audioA', kind: 'audio', displayName: 'A in', targets: [{ nodeId: 'gainA', portId: 'audioIn' }] },
      { id: 'audioB', kind: 'audio', displayName: 'B in', targets: [{ nodeId: 'gainB', portId: 'audioIn' }] },
    ],
    outputs: [
      { id: 'outA', kind: 'audio', displayName: 'A out', source: { nodeId: 'gainA', portId: 'audioOut' } },
      { id: 'outB', kind: 'audio', displayName: 'B out', source: { nodeId: 'gainB', portId: 'audioOut' } },
    ],
    parameters: [{
      id: 'level', description: 'Gain A level', unit: 'linear', minimum: 0, maximum: 1, default: 0.4, automatable: false,
      targets: [{ nodeId: 'gainA', parameterId: 'gain' }],
    }],
    nodes: [
      { id: 'gainA', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.4 } },
      { id: 'gainB', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.7 } },
    ],
    connections: [],
  };
}

function dualHostGraph(parameters: Record<string, number> = {}): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'm2r07-dual-host', revision: 4, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      {
        id: 'call', moduleId: dualDefinition().id, moduleVersion: dualDefinition().version,
        layerId: 'main', parameters,
      },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('osc-call', 'osc', 'audioOut', 'call', 'audioA'),
      link('noise-call', 'noise', 'audioOut', 'call', 'audioB'),
      link('call-a-mix', 'call', 'outA', 'mix', 'in1'),
      link('call-b-mix', 'call', 'outB', 'mix', 'in2'),
    ],
    timeline: [],
    output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

function expandedHost(): SoundGraph {
  const expanded = expandSubgraphs(dualHostGraph(), [dualDefinition()], planDefinitions);
  if (!expanded.ok) assert.fail(`${expanded.error.code}: ${expanded.error.message}`);
  return expanded.value;
}

test('expands multiple audio inputs and outputs through their explicit internal mapping', () => {
  const host = dualHostGraph({ level: 0.25 });
  const before = JSON.stringify(host);
  const expanded = expandSubgraphs(host, [dualDefinition()], planDefinitions);
  if (!expanded.ok) assert.fail(`${expanded.error.code}: ${expanded.error.message}`);
  const graph = expanded.value;
  assert.equal(JSON.stringify(host), before, 'expansion must not mutate the author graph');

  const gainA = subgraphNodeId('call', 'gainA');
  const gainB = subgraphNodeId('call', 'gainB');
  assert.deepEqual(graph.nodes.map(node => node.id), ['osc', 'noise', 'mix', gainA, gainB]);
  assert.equal(graph.nodes.some(node => node.moduleId.startsWith('anae.subgraph.')), false);
  assert.deepEqual(graph.connections, [
    { id: 'osc-call', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: gainA, portId: 'audioIn' } },
    { id: 'noise-call', from: { nodeId: 'noise', portId: 'audioOut' }, to: { nodeId: gainB, portId: 'audioIn' } },
    { id: 'call-a-mix', from: { nodeId: gainA, portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
    { id: 'call-b-mix', from: { nodeId: gainB, portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' } },
  ]);
  assert.deepEqual(graph.output, { nodeId: 'mix', portId: 'audioOut' });
  assert.equal(validateSoundGraph(graph, planDefinitions).ok, true);

  const gainANode = graph.nodes.find(node => node.id === gainA);
  const gainBNode = graph.nodes.find(node => node.id === gainB);
  assert.deepEqual(gainANode?.parameters, { gain: 0.25 }, 'public parameter is mapped onto the internal target');
  assert.deepEqual(gainBNode?.parameters, { gain: 0.7 }, 'the other lane keeps its own value');

  const repeated = expandSubgraphs(host, [dualDefinition()], planDefinitions);
  assert.deepEqual(repeated, { ok: true, value: graph });
});

test('a call output port can directly feed the host output', () => {
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-direct-out', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 330 } },
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'call', moduleId: dualDefinition().id, moduleVersion: dualDefinition().version, layerId: 'main', parameters: {} },
    ],
    connections: [
      link('osc-call-a', 'osc', 'audioOut', 'call', 'audioA'),
      link('noise-call-b', 'noise', 'audioOut', 'call', 'audioB'),
    ],
    timeline: [],
    output: { nodeId: 'call', portId: 'outB' },
  };
  const expanded = expandSubgraphs(host, [dualDefinition()], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  assert.deepEqual(expanded.value.output, { nodeId: subgraphNodeId('call', 'gainB'), portId: 'audioOut' });
  assert.equal(validateSoundGraph(expanded.value, planDefinitions).ok, true);
});

test('one external input can fan out to several internal inputs', () => {
  const definition: SubgraphDefinitionV2 = {
    ...dualDefinition(),
    inputs: [{ id: 'bus', kind: 'audio', targets: [
      { nodeId: 'gainA', portId: 'audioIn' },
      { nodeId: 'gainB', portId: 'audioIn' },
    ] }],
    outputs: [
      { id: 'outA', kind: 'audio', source: { nodeId: 'gainA', portId: 'audioOut' } },
      { id: 'outB', kind: 'audio', source: { nodeId: 'gainB', portId: 'audioOut' } },
    ],
    parameters: [],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-fanout', revision: 1, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('in-bus', 'osc', 'audioOut', 'call', 'bus'),
      link('a-mix', 'call', 'outA', 'mix', 'in1'),
      link('b-mix', 'call', 'outB', 'mix', 'in2'),
    ],
    timeline: [],
    output: { nodeId: 'mix', portId: 'audioOut' },
  };
  const expanded = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const gainA = subgraphNodeId('call', 'gainA');
  const gainB = subgraphNodeId('call', 'gainB');
  assert.deepEqual(expanded.value.connections.filter(connection => connection.from.nodeId === 'osc'), [
    { id: subgraphInputConnectionId('call', 'in-bus', 0), from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: gainA, portId: 'audioIn' } },
    { id: subgraphInputConnectionId('call', 'in-bus', 1), from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: gainB, portId: 'audioIn' } },
  ]);
  assert.equal(validateSoundGraph(expanded.value, planDefinitions).ok, true);
});

test('a zero-input 0.2.0 definition still expands like a source module', () => {
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.portable-source',
    version: '0.2.0',
    description: 'Sine through a gain',
    inputs: [],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'amp', portId: 'audioOut' } }],
    parameters: [{
      id: 'level', description: 'Level', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: false,
      targets: [{ nodeId: 'amp', parameterId: 'gain' }],
    }],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 440 } },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
    ],
    connections: [link('osc-amp', 'osc', 'audioOut', 'amp', 'audioIn')],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-source-host', revision: 0, seed: 42, layers: layer,
    nodes: [{ id: 'pulse', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} }],
    connections: [], timeline: [], output: { nodeId: 'pulse', portId: 'audioOut' },
  };
  const expanded = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const osc = subgraphNodeId('pulse', 'osc');
  const amp = subgraphNodeId('pulse', 'amp');
  assert.deepEqual(expanded.value.nodes.map(node => node.id), [osc, amp]);
  assert.equal(expanded.value.connections.length, 1);
  assert.deepEqual(expanded.value.connections[0], {
    id: subgraphConnectionId('pulse', 'osc-amp'),
    from: { nodeId: osc, portId: 'audioOut' },
    to: { nodeId: amp, portId: 'audioIn' },
  });
  assert.deepEqual(expanded.value.output, { nodeId: amp, portId: 'audioOut' });
});

test('a required input blocks execution but not authoring', () => {
  const definition = dualDefinition();
  const host: SoundGraph = {
    ...dualHostGraph(),
    graphId: 'm2r07-unconnected',
    nodes: dualHostGraph().nodes.filter(node => node.id !== 'osc'),
    connections: [link('noise-call', 'noise', 'audioOut', 'call', 'audioB')],
    output: { nodeId: 'call', portId: 'outA' },
  };
  const strict = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(strict.ok, false);
  if (!strict.ok) {
    assert.equal(strict.error.code, 'INVALID_GRAPH');
    assert.match(strict.error.message, /call input port audioA/);
    assert.match(strict.error.message, /required but has no source/);
  }
  const authoring = expandSubgraphs(host, [definition], planDefinitions, { requireInputsConnected: false });
  assert.equal(authoring.ok, true, 'opening a draft with a temporarily missing source must stay possible');

  const callDefinitions = subgraphCallDefinitions([definition]);
  assert.equal(validateSoundGraph(host, [...planDefinitions, ...callDefinitions]).ok, true);
});

test('an optional audio input may stay unconnected and leaves its internal target silent', () => {
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.optional-lane',
    version: '0.1.0',
    description: 'Two lanes mixed; the second lane is optional',
    inputs: [
      { id: 'main', kind: 'audio', targets: [{ nodeId: 'gain', portId: 'audioIn' }] },
      { id: 'extra', kind: 'audio', required: false, targets: [{ nodeId: 'mix', portId: 'in2' }] },
    ],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'mix', portId: 'audioOut' } }],
    parameters: [],
    nodes: [
      { id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'local', parameters: { inputs: 2 } },
    ],
    connections: [link('gain-mix', 'gain', 'audioOut', 'mix', 'in1')],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-optional', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    ],
    connections: [link('osc-main', 'osc', 'audioOut', 'call', 'main')],
    timeline: [],
    output: { nodeId: 'call', portId: 'audioOut' },
  };
  const expanded = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const mix = subgraphNodeId('call', 'mix');
  assert.equal(expanded.value.connections.some(connection => connection.to.nodeId === mix && connection.to.portId === 'in2'), false);
  assert.equal(validateSoundGraph(expanded.value, planDefinitions).ok, true);

  const audioPort = { kind: 'audio' } as const;
  assert.equal(subgraphInputIsRequired({ id: 'a', ...audioPort, targets: [] }), true);
  assert.equal(subgraphInputIsRequired({ id: 'c', kind: 'control', targets: [] }), false);
  assert.equal(subgraphInputIsRequired({ id: 'e', kind: 'event', targets: [] }), false);
  assert.equal(subgraphInputIsRequired({ id: 'm', ...audioPort, required: false, targets: [] }), false);
  assert.equal(subgraphInputIsRequired({ id: 'x', kind: 'control', required: true, targets: [] }), true);
});

test('two external inputs cannot bind the same single-source internal target', () => {
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r07a-shared-target',
    version: '0.1.0',
    description: 'Two control ports accidentally bound to the same modulation input',
    inputs: [
      { id: 'modA', kind: 'control', targets: [{ nodeId: 'gain', portId: 'modulationIn' }] },
      { id: 'modB', kind: 'control', targets: [{ nodeId: 'gain', portId: 'modulationIn' }] },
    ],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } }],
    parameters: [],
    nodes: [{ id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } }],
    connections: [],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07a-shared-target', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'lfo-a', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 2, depth: 0.4 } },
      { id: 'lfo-b', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 2, depth: 0.6 } },
      { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    ],
    connections: [
      link('a', 'lfo-a', 'controlOut', 'call', 'modA'),
      link('b', 'lfo-b', 'controlOut', 'call', 'modB'),
    ],
    timeline: [],
    output: { nodeId: 'call', portId: 'audioOut' },
  };
  const rejected = expandSubgraphs(host, [definition], controlsDefinitions);
  assert.equal(rejected.ok, false, 'definition validation must reject the conflicting target before expansion');
  if (!rejected.ok) {
    assert.equal(rejected.error.code, 'INVALID_GRAPH');
    assert.match(rejected.error.message, /input ports modA and modB both target gain\.modulationIn/);
    assert.match(rejected.error.message, /accepts a single source/);
  }

  // The legal shape stays available: the earlier fan-out test covers one external
  // input feeding several distinct internal inputs.
});

test('an optional audio input must target a port that accepts an empty slot', () => {
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r07a-optional-gain',
    version: '0.1.0',
    description: 'Optional audio input directly into a gain that needs a real source',
    inputs: [{ id: 'audioIn', kind: 'audio', required: false, targets: [{ nodeId: 'gain', portId: 'audioIn' }] }],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } }],
    parameters: [],
    nodes: [{ id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } }],
    connections: [],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07a-optional-gain', revision: 0, seed: 42, layers: layer,
    nodes: [{ id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} }],
    connections: [],
    timeline: [],
    output: { nodeId: 'call', portId: 'audioOut' },
  };
  const rejected = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.match(rejected.error.message, /input audioIn is optional but target gain\.audioIn requires a source/);
  }
  assert.equal(inputAcceptsAbsentSource('anae.mixer', '0.1.0', 'in2'), true);
  assert.equal(inputAcceptsAbsentSource('anae.gain', '0.1.0', 'audioIn'), false);
  assert.equal(inputAcceptsAbsentSource('anae.lowpass', '0.1.0', 'audioIn'), false);
});

test('a subgraph mixer with no connected source is rejected at execution but authoring still opens', () => {
  const emptyMixerDefinition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r07b-empty-mixer',
    version: '0.1.0',
    description: 'Both audio inputs are optional and reach mixer lanes',
    inputs: [
      { id: 'audioIn', kind: 'audio', required: false, targets: [{ nodeId: 'mix', portId: 'in1' }] },
      { id: 'extraIn', kind: 'audio', required: false, targets: [{ nodeId: 'mix', portId: 'in2' }] },
    ],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'mix', portId: 'audioOut' } }],
    parameters: [],
    nodes: [
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'local', parameters: { inputs: 2 } },
    ],
    connections: [],
  };
  const emptyHost: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07b-empty-mixer', revision: 0, seed: 42, layers: layer,
    nodes: [{ id: 'call', moduleId: emptyMixerDefinition.id, moduleVersion: emptyMixerDefinition.version, layerId: 'main', parameters: {} }],
    connections: [],
    timeline: [],
    output: { nodeId: 'call', portId: 'audioOut' },
  };
  const strict = expandSubgraphs(emptyHost, [emptyMixerDefinition], planDefinitions);
  assert.equal(strict.ok, false);
  if (!strict.ok) {
    assert.equal(strict.error.code, 'INVALID_GRAPH');
    assert.match(strict.error.message, /Subgraph call call internal mixer mix has no connected audio source/);
    assert.match(strict.error.message, /input port\(s\) audioIn, extraIn are unconnected/);
    assert.match(strict.error.message, /no fixed internal source/);
  }
  // Opening/editing a draft keeps the temporarily unconnected call valid.
  const authoring = expandSubgraphs(emptyHost, [emptyMixerDefinition], planDefinitions, { requireInputsConnected: false });
  assert.equal(authoring.ok, true);

  // One connected lane is enough.
  const oneLaneHost: SoundGraph = {
    ...emptyHost,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      ...emptyHost.nodes,
    ],
    connections: [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')],
  };
  assert.equal(expandSubgraphs(oneLaneHost, [emptyMixerDefinition], planDefinitions).ok, true);

  // A fixed internal source also satisfies execution preparation.
  const fixedSourceDefinition: SubgraphDefinitionV2 = {
    ...emptyMixerDefinition,
    id: 'anae.subgraph.m2r07b-fixed-source-mixer',
    inputs: [
      { id: 'audioIn', kind: 'audio', required: false, targets: [{ nodeId: 'mix', portId: 'in2' }] },
    ],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 440 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'local', parameters: { inputs: 2 } },
    ],
    connections: [link('osc-mix', 'osc', 'audioOut', 'mix', 'in1')],
  };
  const fixedSourceHost: SoundGraph = {
    ...emptyHost,
    nodes: [{ id: 'call', moduleId: fixedSourceDefinition.id, moduleVersion: fixedSourceDefinition.version, layerId: 'main', parameters: {} }],
  };
  const fixed = expandSubgraphs(fixedSourceHost, [fixedSourceDefinition], planDefinitions);
  assert.equal(fixed.ok, true);
  if (fixed.ok) {
    assert.equal(fixed.value.connections.filter(connection => connection.to.portId === 'in1').length, 1);
  }
});

test('renaming a port display name keeps every saved connection', () => {
  const definition = dualDefinition();
  const host = dualHostGraph();
  const before = expandedHost();
  const renamed: SubgraphDefinitionV2 = {
    ...definition,
    inputs: definition.inputs.map(port => ({ ...port, displayName: `${port.displayName} renamed` })),
    outputs: definition.outputs.map(port => ({ ...port, displayName: `${port.displayName} renamed` })),
  };
  const after = expandSubgraphs(host, [renamed], planDefinitions);
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.deepEqual(after.value, before);

  const text = JSON.stringify({
    format: 'anae-subgraph-candidate',
    fileVersion: 3,
    graph: host,
    layout: { call: { x: 10, y: 20 } },
    subgraphDefinitions: [renamed],
  });
  const reopened = parseCandidateProject(text, planDefinitions);
  assert.equal(reopened.ok, true);
  if (!reopened.ok) return;
  assert.deepEqual(reopened.value.graph, before);
  assert.deepEqual(reopened.value.definitions[0]!.schemaVersion, '0.2.0');
});

test('changing a port kind is rejected against existing host connections', () => {
  const definition = dualDefinition();
  const host = dualHostGraph();
  const callDefinitions = subgraphCallDefinitions([definition]);
  assert.equal(validateSoundGraph(host, [...planDefinitions, ...callDefinitions]).ok, true);

  const changed: SubgraphDefinitionV2 = {
    ...definition,
    // A structurally valid definition change: the port stays usable inside the
    // definition (it now drives the gain modulation input), but the saved host
    // connection still feeds audio and must be reported at the call port.
    inputs: definition.inputs.map(port => port.id === 'audioA'
      ? { ...port, kind: 'control' as const, targets: [{ nodeId: 'gainA', portId: 'modulationIn' }] }
      : port),
  };
  const invalid = validateSoundGraph(host, [...planDefinitions, ...subgraphCallDefinitions([changed])]);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.match(invalid.error.message, /Invalid connection osc-call/);

  const expanded = expandSubgraphs(host, [changed], planDefinitions);
  assert.equal(expanded.ok, false);
  if (!expanded.ok) assert.match(expanded.error.message, /is audio but subgraph input call\.audioA is control/);
});

test('illegal subgraph connections are located at the call port', () => {
  const definition = dualDefinition();
  const unknownPort: SoundGraph = {
    ...dualHostGraph(),
    connections: [
      link('osc-call', 'osc', 'audioOut', 'call', 'nope'),
      ...dualHostGraph().connections.slice(1),
    ],
  };
  const unknown = expandSubgraphs(unknownPort, [definition], planDefinitions);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.error.message, /call has no input port nope/);

  const duplicateSource: SoundGraph = {
    ...dualHostGraph(),
    connections: [
      ...dualHostGraph().connections,
      link('second-osc-call', 'noise', 'audioOut', 'call', 'audioA'),
    ],
  };
  const duplicate = expandSubgraphs(duplicateSource, [definition], planDefinitions);
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.match(duplicate.error.message, /Input call\.audioA already has a source/);

  const cyclic: SubgraphDefinitionV2 = {
    ...definition,
    inputs: [],
    outputs: definition.outputs.slice(0, 1),
    connections: [
      link('a-b', 'gainA', 'audioOut', 'gainB', 'audioIn'),
      link('b-a', 'gainB', 'audioOut', 'gainA', 'audioIn'),
    ],
  };
  const cyclicHost: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-cycle', revision: 0, seed: 42, layers: layer,
    nodes: [{ id: 'call', moduleId: cyclic.id, moduleVersion: cyclic.version, layerId: 'main', parameters: {} }],
    connections: [], timeline: [], output: { nodeId: 'call', portId: 'outA' },
  };
  const cycle = expandSubgraphs(cyclicHost, [cyclic], planDefinitions);
  assert.equal(cycle.ok, false);
  if (!cycle.ok) assert.match(cycle.error.message, /contains a cycle/);

  const missingInternalTarget: SubgraphDefinitionV2 = {
    ...definition,
    inputs: [{ id: 'audioA', kind: 'audio', targets: [{ nodeId: 'gainA', portId: 'missingIn' }] }],
  };
  const missing = expandSubgraphs(dualHostGraph(), [missingInternalTarget], planDefinitions);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error.message, /not an input port/);
});

test('declared audio channel policy rejects a stereo source into a mono input and allows mono up-mix', () => {
  const channelDefinitions: readonly NodeDefinition[] = planDefinitions.map(definition => {
    if (definition.id === 'anae.pan') {
      return {
        ...definition,
        inputs: definition.inputs.map(port => ({ ...port, channels: 'mono' as const })),
        outputs: definition.outputs.map(port => ({ ...port, channels: 'stereo' as const })),
      };
    }
    if (definition.id === 'anae.sine') {
      return { ...definition, outputs: definition.outputs.map(port => ({ ...port, channels: 'mono' as const })) };
    }
    if (definition.id === 'anae.gain') {
      return {
        ...definition,
        inputs: definition.inputs.map(port => port.id === 'audioIn' ? { ...port, channels: 'mono' as const } : port),
        outputs: definition.outputs.map(port => ({ ...port, channels: 'mono' as const })),
      };
    }
    return definition;
  });
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.channel-check',
    version: '0.1.0',
    description: 'One mono input into a gain',
    inputs: [{ id: 'audioIn', kind: 'audio', channels: 'mono', targets: [{ nodeId: 'gain', portId: 'audioIn' }] }],
    outputs: [{ id: 'audioOut', kind: 'audio', channels: 'mono', source: { nodeId: 'gain', portId: 'audioOut' } }],
    parameters: [],
    nodes: [{ id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } }],
    connections: [],
  };
  const hostWithPan = (): SoundGraph => ({
    schemaVersion: '0.2.0', graphId: 'm2r07-channel', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: 0 } },
      { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    ],
    connections: [link('pan-call', 'pan', 'audioOut', 'call', 'audioIn')],
    timeline: [],
    output: { nodeId: 'call', portId: 'audioOut' },
  });
  const channelDefs = [...channelDefinitions, ...subgraphCallDefinitions([definition])];
  const stereoIntoMono = validateSoundGraph(hostWithPan(), channelDefs);
  assert.equal(stereoIntoMono.ok, false);
  if (!stereoIntoMono.ok) assert.match(stereoIntoMono.error.message, /channel-incompatible/);

  const hostWithSine = { ...hostWithPan(), nodes: hostWithPan().nodes.map(node => node.id === 'pan' ? {
    ...node, id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', parameters: { frequency: 220 },
  } : node), connections: [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')] };
  const monoIntoMono = validateSoundGraph(hostWithSine, channelDefs);
  assert.equal(monoIntoMono.ok, true);

  // A stereo internal path cannot claim a mono external output: that would
  // silently drop a channel.
  const stereoSource: SubgraphDefinitionV2 = {
    ...definition,
    id: 'anae.subgraph.stereo-source',
    inputs: [{ id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gain', portId: 'audioIn' }] }],
    outputs: [{ id: 'audioOut', kind: 'audio', channels: 'mono', source: { nodeId: 'panner', portId: 'audioOut' } }],
    nodes: [
      { id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'panner', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'local', parameters: { pan: 0.5 } },
    ],
    connections: [{ id: 'gain-panner', from: { nodeId: 'gain', portId: 'audioOut' }, to: { nodeId: 'panner', portId: 'audioIn' } }],
  };
  const stereoHost: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-stereo-claim', revision: 0, seed: 42, layers: layer,
    nodes: [{ id: 'call', moduleId: stereoSource.id, moduleVersion: stereoSource.version, layerId: 'main', parameters: {} }],
    connections: [], timeline: [], output: { nodeId: 'call', portId: 'audioOut' },
  };
  const expanded = expandSubgraphs(stereoHost, [stereoSource], channelDefinitions);
  assert.equal(expanded.ok, false, 'a stereo internal source cannot claim a mono external output');
  if (!expanded.ok) assert.match(expanded.error.message, /channel-incompatible/);
});

test('control ports are carried through expansion and timeline events cross the event boundary', () => {
  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.control-check',
    version: '0.1.0',
    description: 'Audio input with a control input and a control output',
    inputs: [
      { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gain', portId: 'audioIn' }] },
      { id: 'mod', kind: 'control', targets: [{ nodeId: 'gain', portId: 'modulationIn' }] },
    ],
    outputs: [
      { id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } },
      { id: 'modOut', kind: 'control', source: { nodeId: 'lfo', portId: 'controlOut' } },
    ],
    parameters: [],
    nodes: [
      { id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'lfo', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'local', parameters: { rate: 2, depth: 0.5 } },
    ],
    connections: [],
  };
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-control', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      { id: 'lfoHost', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 1, depth: 0.2 } },
      { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
      { id: 'sink', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
    ],
    connections: [
      link('osc-call', 'osc', 'audioOut', 'call', 'audioIn'),
      link('lfo-call', 'lfoHost', 'controlOut', 'call', 'mod'),
      link('call-sink', 'call', 'audioOut', 'sink', 'audioIn'),
      link('call-mod-sink', 'call', 'modOut', 'sink', 'modulationIn'),
    ],
    timeline: [],
    output: { nodeId: 'sink', portId: 'audioOut' },
  };
  const expanded = expandSubgraphs(host, [definition], controlsDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const gain = subgraphNodeId('call', 'gain');
  const lfo = subgraphNodeId('call', 'lfo');
  assert.deepEqual(expanded.value.connections.find(connection => connection.id === 'lfo-call')?.to, { nodeId: gain, portId: 'modulationIn' });
  assert.deepEqual(expanded.value.connections.find(connection => connection.id === 'call-mod-sink')?.from, { nodeId: lfo, portId: 'controlOut' });
  assert.equal(validateSoundGraph(expanded.value, controlsDefinitions).ok, true);

  const eventDefinition: SubgraphDefinitionV2 = {
    ...definition,
    id: 'anae.subgraph.event-check',
    inputs: [{ id: 'open', kind: 'event', targets: [{ nodeId: 'gate', portId: 'open' }] }],
    nodes: [...definition.nodes, { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
  };
  const hostWithTimeline: SoundGraph = {
    ...host,
    nodes: [{ id: 'call', moduleId: eventDefinition.id, moduleVersion: eventDefinition.version, layerId: 'main', parameters: {} }],
    connections: [],
    timeline: [{ id: 'open-call', type: 'trigger', timeSeconds: 0.1, target: { nodeId: 'call', portId: 'open' } }],
    output: { nodeId: 'call', portId: 'audioOut' },
  };
  // M2-R-11: the timeline event crosses the boundary and targets the internal gate.
  const crossed = expandSubgraphs(hostWithTimeline, [eventDefinition], controlsDefinitions);
  assert.equal(crossed.ok, true);
  if (!crossed.ok) return;
  const expandedGate = subgraphNodeId('call', 'gate');
  assert.deepEqual(crossed.value.timeline, [{
    id: 'open-call', type: 'trigger', timeSeconds: 0.1, target: { nodeId: expandedGate, portId: 'open' },
  }]);
});

test('legacy 0.1.0 definitions still expand and normalize to the port model', () => {
  const normalized = normalizeSubgraphDefinition(energyPulseDefinition);
  assert.equal(normalized.schemaVersion, '0.2.0');
  assert.deepEqual(normalized.inputs, []);
  assert.deepEqual(normalized.outputs, [{
    id: 'audioOut',
    kind: 'audio',
    source: { nodeId: 'amp', portId: 'audioOut' },
  }]);
  const expanded = expandSubgraphs(energyPulseHostGraph(), [energyPulseDefinition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  assert.deepEqual(expanded.value.connections.find(connection => connection.id === 'a-mix')?.from, {
    nodeId: subgraphNodeId('pulse-a', 'amp'),
    portId: 'audioOut',
  });
});

test('a candidate project round-trips 0.2.0 and legacy definitions without rewriting their version', () => {
  const layout = { call: { x: 20, y: 40 }, osc: { x: 0, y: 0 } };
  const text = serializeCandidateProject(dualHostGraph(), layout, [dualDefinition()]);
  assert.equal(text.ok, true);
  if (!text.ok) return;
  const saved = JSON.parse(text.value) as { subgraphDefinitions: { schemaVersion: string }[] };
  assert.equal(saved.subgraphDefinitions[0]!.schemaVersion, '0.2.0');

  const parsed = parseCandidateProject(text.value, planDefinitions);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.value.graph, expandedHost());
  assert.equal(JSON.stringify(parsed.value.definitions[0]), JSON.stringify(dualDefinition()));

  const legacyText = serializeCandidateProject(energyPulseHostGraph(), {}, [energyPulseDefinition]);
  assert.equal(legacyText.ok, true);
  if (!legacyText.ok) return;
  const legacySaved = JSON.parse(legacyText.value) as { subgraphDefinitions: { schemaVersion: string }[] };
  assert.equal(legacySaved.subgraphDefinitions[0]!.schemaVersion, '0.1.0');
  const legacyParsed = parseCandidateProject(legacyText.value, planDefinitions);
  assert.equal(legacyParsed.ok, true);
  if (!legacyParsed.ok) return;
  const legacyExpanded = expandSubgraphs(energyPulseHostGraph(), [energyPulseDefinition], planDefinitions);
  assert.equal(legacyExpanded.ok, true);
  if (!legacyExpanded.ok) return;
  assert.deepEqual(legacyParsed.value.graph, legacyExpanded.value);
  assert.equal(legacyParsed.value.definitions[0]!.schemaVersion, '0.1.0');
});

test('two instances keep their own internal targets for the same definition', () => {
  const definition = dualDefinition();
  const host: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'm2r07-two-instances', revision: 0, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'call-a', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.2 } },
      { id: 'call-b', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.9 } },
    ],
    connections: [
      link('osc-a', 'osc', 'audioOut', 'call-a', 'audioA'),
      link('noise-a', 'noise', 'audioOut', 'call-a', 'audioB'),
      link('osc-b', 'osc', 'audioOut', 'call-b', 'audioA'),
      link('noise-b', 'noise', 'audioOut', 'call-b', 'audioB'),
    ],
    timeline: [],
    output: { nodeId: 'call-a', portId: 'outA' },
  };
  const expanded = expandSubgraphs(host, [definition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const a = expanded.value.nodes.find(node => node.id === subgraphNodeId('call-a', 'gainA'));
  const b = expanded.value.nodes.find(node => node.id === subgraphNodeId('call-b', 'gainA'));
  assert.deepEqual(a?.parameters, { gain: 0.2 });
  assert.deepEqual(b?.parameters, { gain: 0.9 });
  assert.deepEqual(expanded.value.connections.find(connection => connection.id === 'osc-a')?.to, {
    nodeId: subgraphNodeId('call-a', 'gainA'), portId: 'audioIn',
  });
  assert.deepEqual(expanded.value.connections.find(connection => connection.id === 'osc-b')?.to, {
    nodeId: subgraphNodeId('call-b', 'gainA'), portId: 'audioIn',
  });
});

test('the synthesized call definition exposes every external port and no parameter automation', () => {
  const call = subgraphCallDefinition(dualDefinition());
  assert.deepEqual(call.inputs.map(port => `${port.id}:${port.kind}`), ['audioA:audio', 'audioB:audio']);
  assert.deepEqual(call.outputs.map(port => `${port.id}:${port.kind}`), ['outA:audio', 'outB:audio']);
  assert.deepEqual(call.parameters.map(parameter => parameter.id), ['level']);
  assert.equal(call.parameters[0]!.automatable, false);
  assert.equal(call.id, 'anae.subgraph.dual-check');
  assert.equal(subgraphCallDefinitions([dualDefinition()]).length, 1);
  const legacy = subgraphCallDefinition(energyPulseDefinition);
  assert.deepEqual(legacy.inputs, []);
  assert.deepEqual(legacy.outputs, [{ id: 'audioOut', kind: 'audio' }]);
});