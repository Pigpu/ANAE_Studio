import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  expandSubgraphs, mapSubgraphPublicEnvelopes, subgraphCallDefinitions, subgraphNodeId,
  validateSoundGraph,
  type SubgraphDefinitionV2,
} from '../../packages/soundgraph/src/index.ts';
import { createGraphQuery } from '../../packages/sdk/src/index.ts';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { diffGraphs } from '../../apps/anae-editor/src/history.ts';
import {
  parseFormalProject, serializeFormalProject, type FormalProject,
} from '../../apps/anae-editor/src/formal-project.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

const lfoDefinition: NodeDefinition = {
  id: 'anae.lfo', version: '0.1.0', description: 'Low-frequency oscillator',
  inputs: [], outputs: [{ id: 'controlOut', kind: 'control' }],
  parameters: [
    { id: 'rate', description: 'Rate', unit: 'Hz', minimum: 0.1, maximum: 20, default: 4, automatable: false },
    { id: 'depth', description: 'Depth', unit: 'ratio', minimum: 0, maximum: 1, default: 0.5, automatable: false },
  ],
};
const modules: readonly NodeDefinition[] = [...planDefinitions, lfoDefinition];
const layer = [{ id: 'main', name: 'Main', locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const graph = (nodes: unknown[], connections: unknown[], output: { nodeId: string; portId: string }, graphId: string): SoundGraph => ({
  schemaVersion: '0.2.0', graphId, revision: 0, seed: 42, layers: layer,
  nodes, connections, timeline: [], output,
} as SoundGraph);

function lfoNode(id: string, rate: number, depth: number) {
  return { id, moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate, depth } };
}

/** Zero-input source with an audio output and an internal LFO control output. */
function sourceWithControlDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r08-source-control',
    version: '0.1.0',
    description: 'Sine through an amplitude stage, with an internal LFO exposed as a control output',
    inputs: [],
    outputs: [
      { id: 'audioOut', kind: 'audio', source: { nodeId: 'amp', portId: 'audioOut' } },
      { id: 'modOut', kind: 'control', source: { nodeId: 'lfo', portId: 'controlOut' } },
    ],
    parameters: [],
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 220 } },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'lfo', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'local', parameters: { rate: 1, depth: 0.5 } },
    ],
    connections: [link('osc-amp', 'osc', 'audioOut', 'amp', 'audioIn')],
  };
}

/** Source with one control input that fans out to two internal modulation targets. */
function sharedControlDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r08-shared-control',
    version: '0.1.0',
    description: 'Two internal gain stages driven by one external control input',
    inputs: [{ id: 'mod', kind: 'control', targets: [
      { nodeId: 'gainA', portId: 'modulationIn' },
      { nodeId: 'gainB', portId: 'modulationIn' },
    ] }],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'mix', portId: 'audioOut' } }],
    parameters: [],
    nodes: [
      { id: 'oscA', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 220 } },
      { id: 'gainA', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'oscB', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 330 } },
      { id: 'gainB', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'local', parameters: { inputs: 2 } },
    ],
    connections: [
      link('a-in', 'oscA', 'audioOut', 'gainA', 'audioIn'),
      link('b-in', 'oscB', 'audioOut', 'gainB', 'audioIn'),
      link('a-mix', 'gainA', 'audioOut', 'mix', 'in1'),
      link('b-mix', 'gainB', 'audioOut', 'mix', 'in2'),
    ],
  };
}

/** Processor subgraph: audio input plus a control input modulating its gain. */
function controlProcessorDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r08-control-processor',
    version: '0.1.0',
    description: 'Audio through a gain that a control input modulates',
    inputs: [
      { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'amp', portId: 'audioIn' }] },
      { id: 'mod', kind: 'control', targets: [{ nodeId: 'amp', portId: 'modulationIn' }] },
    ],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'amp', portId: 'audioOut' } }],
    parameters: [],
    nodes: [{ id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } }],
    connections: [],
  };
}

/** Public parameters with direct and linear multi-target mapping, plus a control input. */
function publicParameterDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r08-public-params',
    version: '0.1.0',
    description: 'Public level on a trim stage and public intensity on a modulated envelope stage',
    inputs: [
      { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'trim', portId: 'audioIn' }] },
      { id: 'mod', kind: 'control', targets: [{ nodeId: 'amp', portId: 'modulationIn' }] },
    ],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'amp', portId: 'audioOut' } }],
    parameters: [
      {
        id: 'level', description: 'Trim level', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: true,
        targets: [{ nodeId: 'trim', parameterId: 'gain', scale: 0.5, offset: 0.1 }],
      },
      {
        id: 'intensity', description: 'Envelope intensity', unit: 'ratio', minimum: 0, maximum: 1, default: 0.8, automatable: true,
        targets: [
          { nodeId: 'amp', parameterId: 'gain', kind: 'parameter' },
          { nodeId: 'amp', parameterId: 'gain', kind: 'envelope-start' },
        ],
      },
    ],
    nodes: [
      { id: 'trim', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.2 } },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.8 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
      },
    ],
    connections: [link('trim-amp', 'trim', 'audioOut', 'amp', 'audioIn')],
  };
}

function expanded(definition: SubgraphDefinitionV2, host: SoundGraph): SoundGraph {
  const result = expandSubgraphs(host, [definition], modules);
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function nodeById(graphValue: SoundGraph, id: string) {
  return graphValue.nodes.find(node => node.id === id);
}

test('a subgraph control output drives an external ordinary node and another subgraph', () => {
  const source = sourceWithControlDefinition();
  const processor = controlProcessorDefinition();
  const host = graph([
    { id: 'source', moduleId: source.id, moduleVersion: source.version, layerId: 'main', parameters: {} },
    { id: 'processor', moduleId: processor.id, moduleVersion: processor.version, layerId: 'main', parameters: {} },
  ], [
    link('audio', 'source', 'audioOut', 'processor', 'audioIn'),
    link('control', 'source', 'modOut', 'processor', 'mod'),
  ], { nodeId: 'processor', portId: 'audioOut' }, 'm2r08-control-output');

  const result = expandSubgraphs(host, [source, processor], modules);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const sourceLfo = subgraphNodeId('source', 'lfo');
  const sourceAmp = subgraphNodeId('source', 'amp');
  const processorAmp = subgraphNodeId('processor', 'amp');
  assert.deepEqual(result.value.connections.find(connection => connection.id === 'audio'), {
    id: 'audio', from: { nodeId: sourceAmp, portId: 'audioOut' }, to: { nodeId: processorAmp, portId: 'audioIn' },
  });
  assert.deepEqual(result.value.connections.find(connection => connection.id === 'control'), {
    id: 'control', from: { nodeId: sourceLfo, portId: 'controlOut' }, to: { nodeId: processorAmp, portId: 'modulationIn' },
  });
  assert.equal(validateSoundGraph(result.value, modules).ok, true);
});

test('one external control source drives several internal targets and two instances', () => {
  const definition = sharedControlDefinition();
  const host = graph([
    lfoNode('lfo', 2, 0.8),
    { id: 'call-a', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    { id: 'call-b', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('lfo-a', 'lfo', 'controlOut', 'call-a', 'mod'),
    link('lfo-b', 'lfo', 'controlOut', 'call-b', 'mod'),
    link('a-mix', 'call-a', 'audioOut', 'mix', 'in1'),
    link('b-mix', 'call-b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' }, 'm2r08-shared-control');

  const result = expandSubgraphs(host, [definition], modules);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  for (const call of ['call-a', 'call-b'] as const) {
    // One external control connection fans out to both internal modulation
    // targets, so both expanded connections get derived IDs.
    const targets = result.value.connections
      .filter(connection => connection.from.nodeId === 'lfo' && connection.to.nodeId.startsWith(`sg-${call}`))
      .map(connection => `${connection.to.nodeId}:${connection.to.portId}`)
      .sort();
    assert.deepEqual(targets, [
      `${subgraphNodeId(call, 'gainA')}:modulationIn`,
      `${subgraphNodeId(call, 'gainB')}:modulationIn`,
    ].sort());
    assert.ok(result.value.connections.filter(connection => (connection.to.nodeId === subgraphNodeId(call, 'gainA') && connection.to.portId === 'modulationIn'))
      .every(connection => connection.id.startsWith('sgi-')));
  }
  assert.equal(validateSoundGraph(result.value, modules).ok, true);
});

test('two same-speed controllers stay separate sources and can drive different instances', () => {
  const definition = sharedControlDefinition();
  const host = graph([
    lfoNode('lfo-a', 2, 0.2),
    lfoNode('lfo-b', 2, 0.9),
    { id: 'call-a', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    { id: 'call-b', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('a-control', 'lfo-a', 'controlOut', 'call-a', 'mod'),
    link('b-control', 'lfo-b', 'controlOut', 'call-b', 'mod'),
    link('a-mix', 'call-a', 'audioOut', 'mix', 'in1'),
    link('b-mix', 'call-b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' }, 'm2r08-two-controllers');

  const result = expandSubgraphs(host, [definition], modules);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.connections.some(connection => (
    connection.from.nodeId === 'lfo-a' && connection.to.nodeId === subgraphNodeId('call-a', 'gainA')
  )), true);
  assert.equal(result.value.connections.some(connection => (
    connection.from.nodeId === 'lfo-b' && connection.to.nodeId === subgraphNodeId('call-b', 'gainA')
  )), true);
  // Same rate, different depths: the instances really use separate LFO nodes.
  const query = createGraphQuery(host, [...modules, ...subgraphCallDefinitions([definition])], {
    subgraphCatalog: [definition],
  });
  const sources = query.controlSources();
  assert.equal(sources.length, 2);
  assert.deepEqual(sources.map(entry => entry.source.nodeId), ['lfo-a', 'lfo-b']);
  assert.notEqual(sources[0]!.source.nodeId, sources[1]!.source.nodeId);
});

test('an unconnected optional control input renders as no modulation; a required one is rejected', () => {
  const definition = controlProcessorDefinition();
  const optionalHost = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-optional-control');
  const optional = expandSubgraphs(optionalHost, [definition], modules);
  assert.equal(optional.ok, true);
  if (!optional.ok) return;
  const amp = subgraphNodeId('call', 'amp');
  assert.equal(optional.value.connections.some(connection => connection.to.portId === 'modulationIn'), false);
  assert.equal(nodeById(optional.value, amp)?.moduleId, 'anae.gain');

  const requiredDefinition: SubgraphDefinitionV2 = {
    ...definition,
    inputs: definition.inputs.map(port => port.id === 'mod' ? { ...port, required: true } : port),
  };
  const required = expandSubgraphs(optionalHost, [requiredDefinition], modules);
  assert.equal(required.ok, false);
  if (!required.ok) {
    assert.match(required.error.message, /input port mod \(control\) is required but has no source/);
  }
});

test('illegal control targets and illegal control sources are located', () => {
  const audioTarget: SubgraphDefinitionV2 = {
    ...controlProcessorDefinition(),
    inputs: [{ id: 'mod', kind: 'control', targets: [{ nodeId: 'amp', portId: 'audioIn' }] }],
  };
  const hostWithCall = graph([
    { id: 'call', moduleId: audioTarget.id, moduleVersion: audioTarget.version, layerId: 'main', parameters: {} },
  ], [], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-illegal-target');
  const target = expandSubgraphs(hostWithCall, [audioTarget], modules);
  assert.equal(target.ok, false);
  if (!target.ok) assert.match(target.error.message, /input mod is control but target amp\.audioIn is audio/);

  const audioSource: SubgraphDefinitionV2 = {
    ...sourceWithControlDefinition(),
    outputs: [
      sourceWithControlDefinition().outputs[0]!,
      { id: 'modOut', kind: 'control', source: { nodeId: 'amp', portId: 'audioOut' } },
    ],
  };
  const sourceHost = graph([
    { id: 'call', moduleId: audioSource.id, moduleVersion: audioSource.version, layerId: 'main', parameters: {} },
  ], [], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-illegal-source');
  const source = expandSubgraphs(sourceHost, [audioSource], modules);
  assert.equal(source.ok, false);
  if (!source.ok) assert.match(source.error.message, /output modOut is control but source amp\.audioOut is audio/);
});

test('public parameter values use direct and linear multi-target mapping', () => {
  const definition = publicParameterDefinition();
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.6, intensity: 0.8 } },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-public-values');
  const expandedGraph = expanded(definition, host);
  const trim = nodeById(expandedGraph, subgraphNodeId('call', 'trim'));
  const amp = nodeById(expandedGraph, subgraphNodeId('call', 'amp'));
  assert.deepEqual(trim?.parameters, { gain: 0.1 + 0.5 * 0.6 });
  assert.deepEqual(amp?.parameters, { gain: 0.8 });
  assert.deepEqual(amp?.envelopes?.gain, [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }]);

  const query = createGraphQuery(host, [...modules, ...subgraphCallDefinitions([definition])], {
    subgraphCatalog: [definition],
  });
  const parameters = query.publicParameters();
  assert.deepEqual(parameters.map(parameter => parameter.id), ['level', 'intensity']);
  const level = parameters[0]!;
  assert.deepEqual(level.targets, [{
    nodeId: 'trim', parameterId: 'gain', kind: 'parameter', scale: 0.5, offset: 0.1, value: 0.4,
  }]);
  const intensity = parameters[1]!;
  assert.deepEqual(intensity.targets.map(target => [target.kind, target.value]), [
    ['parameter', 0.8],
    ['envelope-start', 0.8],
  ]);
  assert.throws(() => {
    (parameters[0]!.targets as unknown as { value: number }[])[0]!.value = 1;
  }, TypeError);
});

test('host automation maps through public parameters with scale and offset', () => {
  const definition = publicParameterDefinition();
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.6, intensity: 0.8 },
      envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] },
    },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-public-envelope');
  const expandedGraph = expanded(definition, host);
  const trim = nodeById(expandedGraph, subgraphNodeId('call', 'trim'));
  assert.deepEqual(trim?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.1 + 0.5 * 0.2 },
    { timeSeconds: 0.4, value: 0.1 + 0.5 * 0.9 },
  ]);
  assert.deepEqual(trim?.parameters, { gain: 0.4 });

  const mapping = mapSubgraphPublicEnvelopes(definition, 'call', { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] } as never, modules);
  assert.equal(mapping.ok, true);
  if (!mapping.ok) return;
  assert.deepEqual(mapping.value, [{
    nodeId: 'trim', parameterId: 'gain', kind: 'parameter',
    points: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.55 }],
  }]);
});

test('instance automation replaces a designed envelope target and keeps an envelope-start decay', () => {
  const definition = publicParameterDefinition();
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.6, intensity: 0.8 },
      envelopes: {
        level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }],
        intensity: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.2, value: 0.1 }],
      },
    },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-envelope-order');
  const expandedGraph = expanded(definition, host);
  const amp = nodeById(expandedGraph, subgraphNodeId('call', 'amp'));
  // The parameter-kind target gets the full automation; the envelope-start
  // target then rewrites the first point only, so no designed tail is invented.
  assert.deepEqual(amp?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.5 },
    { timeSeconds: 0.2, value: 0.1 },
  ]);
  assert.deepEqual(amp?.parameters, { gain: 0.8 });
});

test('invalid public automation is rejected with the mapping location', () => {
  const definition = publicParameterDefinition();

  const notAutomatable: SubgraphDefinitionV2 = {
    ...definition,
    parameters: definition.parameters.map(parameter => parameter.id === 'level' ? { ...parameter, automatable: false } : parameter),
  };
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {},
      envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] },
    },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-invalid-automation');
  const rejected = expandSubgraphs(host, [notAutomatable], modules);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.error.message, /parameter level .* is not automatable/);

  const outOfRange: SubgraphDefinitionV2 = {
    ...definition,
    parameters: definition.parameters.map(parameter => parameter.id === 'level'
      ? { ...parameter, targets: [{ nodeId: 'trim', parameterId: 'gain', scale: 2 }] }
      : parameter),
  };
  const rangeHost = { ...host, nodes: host.nodes.map(node => node.id === 'call' ? { ...node, parameters: { level: 0.6 }, envelopes: undefined } : node) } as SoundGraph;
  const range = expandSubgraphs(rangeHost, [outOfRange], modules);
  assert.equal(range.ok, false, '0.6 × 2 exceeds the internal gain range');

  const unknown = { ...host, nodes: host.nodes.map(node => node.id === 'call' ? { ...node, parameters: {}, envelopes: { unknown: [{ timeSeconds: 0, value: 0.2 }] } } : node) } as SoundGraph;
  const unknownResult = expandSubgraphs(unknown, [definition], modules);
  assert.equal(unknownResult.ok, false);
  if (!unknownResult.ok) assert.match(unknownResult.error.message, /Unknown subgraph parameter envelope unknown/);
});

test('the graph query reports real control sources and internal targets through calls', () => {
  const source = sourceWithControlDefinition();
  const processor = controlProcessorDefinition();
  const host = graph([
    { id: 'source', moduleId: source.id, moduleVersion: source.version, layerId: 'main', parameters: {} },
    { id: 'processor', moduleId: processor.id, moduleVersion: processor.version, layerId: 'main', parameters: {} },
    { id: 'sink', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
  ], [
    link('audio', 'source', 'audioOut', 'processor', 'audioIn'),
    link('control-in', 'source', 'modOut', 'processor', 'mod'),
  ], { nodeId: 'processor', portId: 'audioOut' }, 'm2r08-query-control');
  const query = createGraphQuery(host, [...modules, ...subgraphCallDefinitions([source, processor])], {
    subgraphCatalog: [source, processor],
  });
  const control = query.controlSources();
  assert.equal(control.length, 1);
  const linkValue = control[0]!;
  assert.deepEqual(linkValue.source, { nodeId: 'source', portId: 'modOut' });
  assert.deepEqual(linkValue.sourceThrough, {
    callNodeId: 'source', definitionId: source.id, definitionVersion: source.version,
    localNodeId: 'lfo', localPortId: 'controlOut',
  });
  assert.deepEqual(linkValue.target.parameterIds, ['gain']);
  assert.deepEqual(linkValue.targetThrough, {
    callNodeId: 'processor', definitionId: processor.id, definitionVersion: processor.version,
    localNodeId: 'amp', localPortId: 'modulationIn',
  });

  const processorTargets = query.controlTargets('processor');
  assert.equal(processorTargets.length, 1);

  const lfoHost = graph([
    lfoNode('lfo', 2, 0.5),
    { id: 'call', moduleId: processor.id, moduleVersion: processor.version, layerId: 'main', parameters: {} },
  ], [link('lfo-call', 'lfo', 'controlOut', 'call', 'mod')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-query-input');
  const inputQuery = createGraphQuery(lfoHost, [...modules, ...subgraphCallDefinitions([processor])], {
    subgraphCatalog: [processor],
  });
  const inputControl = inputQuery.controlSources();
  assert.equal(inputControl.length, 1);
  assert.deepEqual(inputControl[0]!.target.parameterIds, ['gain']);
  assert.deepEqual(inputControl[0]!.targetThrough, {
    callNodeId: 'call', definitionId: processor.id, definitionVersion: processor.version,
    localNodeId: 'amp', localPortId: 'modulationIn',
  });
});

test('the control query lists every fan-out target with its own node, port and parameter', () => {
  const definition = sharedControlDefinition();
  const host = graph([
    lfoNode('lfo', 2, 0.8),
    { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {} },
  ], [link('lfo-call', 'lfo', 'controlOut', 'call', 'mod')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08a-fanout-query');
  const expandedGraph = expandSubgraphs(host, [definition], modules);
  assert.equal(expandedGraph.ok, true);
  if (!expandedGraph.ok) return;
  const modulationTargets = expandedGraph.value.connections
    .filter(connection => connection.from.nodeId === 'lfo' && connection.to.portId === 'modulationIn')
    .map(connection => connection.to.nodeId);
  assert.deepEqual(modulationTargets, [subgraphNodeId('call', 'gainA'), subgraphNodeId('call', 'gainB')]);

  const query = createGraphQuery(host, [...modules, ...subgraphCallDefinitions([definition])], {
    subgraphCatalog: [definition],
  });
  const links = query.controlSources();
  assert.equal(links.length, 1);
  const control = links[0]!;
  assert.deepEqual(control.source, { nodeId: 'lfo', portId: 'controlOut' });
  assert.deepEqual(control.target.parameterIds, ['gain']);
  const expectedRoutes = [
    {
      callNodeId: 'call', definitionId: definition.id, definitionVersion: definition.version,
      localNodeId: 'gainA', localPortId: 'modulationIn', parameterIds: ['gain'],
    },
    {
      callNodeId: 'call', definitionId: definition.id, definitionVersion: definition.version,
      localNodeId: 'gainB', localPortId: 'modulationIn', parameterIds: ['gain'],
    },
  ];
  assert.deepEqual(control.targetRoutes, expectedRoutes);
  // The first-target convenience field stays for existing callers.
  assert.deepEqual(control.targetThrough, {
    callNodeId: 'call', definitionId: definition.id, definitionVersion: definition.version,
    localNodeId: 'gainA', localPortId: 'modulationIn',
  });
  // Both routes keep one shared source identity and the same call instance.
  const routes = control.targetRoutes!;
  assert.equal(new Set(routes.map(route => route.callNodeId)).size, 1);
  assert.equal(new Set(routes.map(route => route.definitionId)).size, 1);
  assert.equal(routes.length, 2);
  assert.deepEqual(query.controlTargets('call'), links);
  assert.throws(() => { (routes as unknown as { localNodeId: string }[])[0]!.localNodeId = 'other'; }, TypeError);
  assert.throws(() => { (routes as unknown as { parameterIds: string[] }[])[0]!.parameterIds.push('other'); }, TypeError);
});

test('a v4 project keeps control wiring, public parameters and automation through save and reopen', () => {
  const definition = publicParameterDefinition();
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    lfoNode('lfo', 2, 0.5),
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main',
      parameters: { level: 0.6, intensity: 0.8 },
      envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] },
    },
  ], [
    link('osc-call', 'osc', 'audioOut', 'call', 'audioIn'),
    link('lfo-call', 'lfo', 'controlOut', 'call', 'mod'),
  ], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-save-reopen');
  const project: FormalProject = {
    format: 'anae-project', fileVersion: 4, graph: host,
    layout: { osc: { x: 0, y: 0 }, lfo: { x: 0, y: 120 }, call: { x: 260, y: 0 } },
    nodeNames: { call: 'Processor' }, sampleBindings: {}, assets: [], subgraphDefinitions: [definition],
  };
  const text = serializeFormalProject(project);
  const reopened = parseFormalProject(text, modules);
  assert.equal(reopened.ok, true);
  if (!reopened.ok) return;
  assert.deepEqual(reopened.value.project.graph, host);
  assert.deepEqual(reopened.value.project.subgraphDefinitions, [definition]);
  const before = expandSubgraphs(host, [definition], modules);
  const after = expandSubgraphs(reopened.value.project.graph, reopened.value.project.subgraphDefinitions, modules);
  assert.deepEqual(after, before);
});

test('undo restores call parameters, automation and control wiring through public core operations', async () => {
  const definition = publicParameterDefinition();
  const modulesWithCalls = [...modules, ...subgraphCallDefinitions([definition])];
  const before = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    lfoNode('lfo', 2, 0.5),
    { id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.2, intensity: 0.5 } },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-undo');
  const after: SoundGraph = {
    ...before,
    nodes: before.nodes.map(node => node.id === 'call'
      ? {
        ...node,
        parameters: { level: 0.8, intensity: 0.9 },
        envelopes: { level: [{ timeSeconds: 0, value: 0.1 }, { timeSeconds: 0.3, value: 0.7 }] },
      }
      : node),
    connections: [...before.connections, link('lfo-call', 'lfo', 'controlOut', 'call', 'mod')],
  };

  const core = createAnaeCore(before, modulesWithCalls, { allowNodeLock: true, allowLayerLock: true });
  assert.equal(core.ok, true);
  if (!core.ok) return;
  const diff = diffGraphs(before, after, modulesWithCalls);
  assert.equal(diff.redo.length > 0, true);
  const applied = await core.value.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'redo', graphId: before.graphId,
    expectedRevision: 0, operations: diff.redo as never,
  });
  assert.equal(applied.ok, true);
  const redoGraph = core.value.readGraph(before.graphId);
  assert.equal(redoGraph.ok, true);
  if (!redoGraph.ok) return;
  assert.deepEqual(redoGraph.value.nodes.find(node => node.id === 'call')?.parameters, { level: 0.8, intensity: 0.9 });
  assert.equal(redoGraph.value.connections.some(connection => connection.id === 'lfo-call'), true);
  assert.deepEqual(
    redoGraph.value.nodes.find(node => node.id === 'call')?.envelopes?.level,
    [{ timeSeconds: 0, value: 0.1 }, { timeSeconds: 0.3, value: 0.7 }],
  );

  const undone = await core.value.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'undo', graphId: before.graphId,
    expectedRevision: redoGraph.value.revision, operations: diff.undo as never,
  });
  assert.equal(undone.ok, true);
  const undoGraph = core.value.readGraph(before.graphId);
  assert.equal(undoGraph.ok, true);
  if (!undoGraph.ok) return;
  const call = undoGraph.value.nodes.find(node => node.id === 'call');
  assert.deepEqual(call?.parameters, { level: 0.2, intensity: 0.5 });
  assert.equal(call?.envelopes?.level, undefined);
  assert.deepEqual(undoGraph.value.connections.map(connection => connection.id), ['osc-call']);
});

test('a live parameter edit changes the mapped base value while automation stays in place', async () => {
  const definition = publicParameterDefinition();
  const modulesWithCalls = [...modules, ...subgraphCallDefinitions([definition])];
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: { level: 0.2, intensity: 0.5 },
      envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.6 }] },
    },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-live-edit');
  const core = createAnaeCore(host, modulesWithCalls, { allowNodeLock: true, allowLayerLock: true });
  assert.equal(core.ok, true);
  if (!core.ok) return;
  const applied = await core.value.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'level-edit', graphId: host.graphId, expectedRevision: 0,
    operations: [{ type: 'parameter.set', nodeId: 'call', parameterId: 'level', value: 0.8 }] as never,
  });
  assert.equal(applied.ok, true);
  const current = core.value.readGraph(host.graphId);
  assert.equal(current.ok, true);
  if (!current.ok) return;
  const expandedGraph = expanded(definition, current.value);
  const trim = nodeById(expandedGraph, subgraphNodeId('call', 'trim'));
  assert.deepEqual(trim?.parameters, { gain: 0.1 + 0.5 * 0.8 });
  assert.deepEqual(trim?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.1 + 0.5 * 0.2 },
    { timeSeconds: 0.4, value: 0.1 + 0.5 * 0.6 },
  ]);
});

test('call envelopes are accepted by host validation only for automatable public parameters', () => {
  const definition = publicParameterDefinition();
  const callDefinitions = subgraphCallDefinitions([definition]);
  const host = graph([
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    {
      id: 'call', moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters: {},
      envelopes: { level: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.4, value: 0.9 }] },
    },
  ], [link('osc-call', 'osc', 'audioOut', 'call', 'audioIn')], { nodeId: 'call', portId: 'audioOut' }, 'm2r08-validation');
  assert.equal(validateSoundGraph(host, [...modules, ...callDefinitions]).ok, true);

  const locked: SubgraphDefinitionV2 = {
    ...definition,
    parameters: definition.parameters.map(parameter => parameter.id === 'level' ? { ...parameter, automatable: false } : parameter),
  };
  const rejected = validateSoundGraph(host, [...modules, ...subgraphCallDefinitions([locked])]);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.error.message, /Envelope call\.level is not supported/);
});

test('a call controls another call with one shared external controller', () => {
  const source = sourceWithControlDefinition();
  const processor = controlProcessorDefinition();
  const host = graph([
    { id: 'source', moduleId: source.id, moduleVersion: source.version, layerId: 'main', parameters: {} },
    { id: 'processor', moduleId: processor.id, moduleVersion: processor.version, layerId: 'main', parameters: {} },
  ], [
    link('audio', 'source', 'audioOut', 'processor', 'audioIn'),
    link('control', 'source', 'modOut', 'processor', 'mod'),
  ], { nodeId: 'processor', portId: 'audioOut' }, 'm2r08-call-to-call');
  const result = expandSubgraphs(host, [source, processor], modules);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const query = createGraphQuery(host, [...modules, ...subgraphCallDefinitions([source, processor])], {
    subgraphCatalog: [source, processor],
  });
  const links = query.controlSources();
  assert.equal(links.length, 1);
  assert.deepEqual(links[0]!.sourceThrough?.localNodeId, 'lfo');
  assert.deepEqual(links[0]!.targetThrough?.localNodeId, 'amp');
  assert.deepEqual(links[0]!.target.parameterIds, ['gain']);
});