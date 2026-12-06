import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinitionV2 } from '../../packages/soundgraph/src/subgraph.ts';
import {
  defaultSubgraphExpansionLimits, expandSubgraphs, expandSubgraphsWithSources, validateSubgraphDefinition,
} from '../../packages/soundgraph/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { parseFormalProject, serializeFormalProject } from '../../apps/anae-editor/src/formal-project.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

const lfoDefinition: NodeDefinition = {
  id: 'anae.lfo', version: '0.1.0', description: 'Low-frequency oscillator',
  inputs: [], outputs: [{ id: 'controlOut', kind: 'control' }],
  parameters: [
    { id: 'rate', description: 'Rate', unit: 'Hz', minimum: 0.1, maximum: 20, default: 4, automatable: false },
    { id: 'depth', description: 'Depth', unit: 'ratio', minimum: 0, maximum: 1, default: 0.5, automatable: false },
  ],
};
const definitions = [...planDefinitions, lfoDefinition];

const layer = [{ id: 'main', name: 'Main', locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});
const sourceNode = (id: string, atSeconds: number) => ({
  id, moduleId: 'anae.event-source', moduleVersion: '0.1.0', layerId: 'main', parameters: { atSeconds },
});
const sineNode = (id: string, frequency: number) => ({
  id, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency },
});
const gateNode = (id: string) => ({ id, moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} });
const gainNode = (id: string, gain = 0.5) => ({ id, moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain } });
const lfoNode = (id: string) => ({ id, moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 2, depth: 0.5 } });
const callNode = (id: string, definition: SubgraphDefinitionV2, parameters: Record<string, number> = {}) => ({
  id, moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters,
});

const innerGate: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-inner-gate', version: '0.1.0',
  description: 'Gate with audio and event ports',
  inputs: [
    { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gate', portId: 'audioIn' }] },
    { id: 'openIn', kind: 'event', targets: [{ nodeId: 'gate', portId: 'open' }] },
    { id: 'closeIn', kind: 'event', targets: [{ nodeId: 'gate', portId: 'close' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gate', portId: 'audioOut' } }],
  parameters: [], nodes: [gateNode('gate')], connections: [],
};

const innerGain: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-inner-gain', version: '0.1.0',
  description: 'Gain with a public level parameter and a control input',
  inputs: [
    { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gain', portId: 'audioIn' }] },
    { id: 'mod', kind: 'control', targets: [{ nodeId: 'gain', portId: 'modulationIn' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } }],
  parameters: [{
    id: 'level', description: 'Level', unit: 'linear', minimum: 0, maximum: 2, default: 0.5, automatable: true,
    targets: [{ nodeId: 'gain', parameterId: 'gain', scale: 0.5, offset: 0 }],
  }],
  nodes: [gainNode('gain')],
  connections: [],
};

const outerWrapGate: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-outer-gate', version: '0.1.0',
  description: 'First level wrapping the inner gate',
  inputs: [
    { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'inner', portId: 'audioIn' }] },
    { id: 'openIn', kind: 'event', targets: [{ nodeId: 'inner', portId: 'openIn' }] },
    { id: 'closeIn', kind: 'event', targets: [{ nodeId: 'inner', portId: 'closeIn' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'inner', portId: 'audioOut' } }],
  parameters: [],
  nodes: [callNode('inner', innerGate)],
  connections: [],
};

const outerWrapGain: SubgraphDefinitionV2 = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-outer-gain', version: '0.1.0',
  description: 'First level wrapping the inner gain; composes scale and offset',
  inputs: [
    { id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'inner', portId: 'audioIn' }] },
    { id: 'mod', kind: 'control', targets: [{ nodeId: 'inner', portId: 'mod' }] },
  ],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'inner', portId: 'audioOut' } }],
  parameters: [{
    id: 'outerLevel', description: 'Outer level', unit: 'linear', minimum: 0, maximum: 1, default: 0.2, automatable: true,
    targets: [{ nodeId: 'inner', parameterId: 'level', scale: 1, offset: 0.2 }],
  }],
  nodes: [callNode('inner', innerGain)],
  connections: [],
};

const nestedCatalog = [innerGate, innerGain, outerWrapGate, outerWrapGain];

function graphOf(
  graphId: string, nodes: unknown[], connections: unknown[],
  output: { nodeId: string; portId: string },
): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph['nodes'], connections: connections as SoundGraph['connections'],
    timeline: [], output,
  } as SoundGraph;
}
function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function expand(graph: SoundGraph, options: Parameters<typeof expandSubgraphs>[3] = {}) {
  return expandSubgraphs(graph, nestedCatalog, definitions, options);
}

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  onended: (() => void) | null = null;
  connect(other: FakeNode) { return other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeOscillator extends FakeNode { readonly frequency = new Parameter(); }
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class OfflineContext {
  static last: OfflineContext | undefined;
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames; this.sampleRate = sampleRate; OfflineContext.last = this;
  }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
async function gateTrace(graph: SoundGraph): Promise<Array<{ value: number; time: number }>> {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const rendered = await createWebAudioRenderer(() => 'wav')
      .render({ graph, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, true, rendered.ok ? '' : `${rendered.error.code}: ${rendered.error.message}`);
    const gate = OfflineContext.last!.gains.find(node => (
      node.gain.events.length >= 1 && node.gain.events.every(event => event.kind === 'set') && node.gain.events[0]!.value === 0
    ));
    assert.ok(gate, 'gate gain scheduled');
    return gate!.gain.events.map(event => ({ value: event.value, time: event.time }));
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}
function nodeById(graph: SoundGraph, id: string) {
  const node = graph.nodes.find(candidate => candidate.id === id);
  assert.ok(node, `missing expanded node ${id}`);
  return node!;
}
function findExpanded(graph: SoundGraph, moduleId: string, localId?: string): string[] {
  return graph.nodes.filter(node => (
    node.moduleId === moduleId && (localId === undefined || node.id.includes(localId))
  )).map(node => node.id);
}

// ---- tests -----------------------------------------------------------------

test('nested definitions validate against the exact-version catalog', () => {
  assert.equal(validateSubgraphDefinition(outerWrapGate, planDefinitions, nestedCatalog).ok, true);
  assert.equal(validateSubgraphDefinition(innerGate, planDefinitions, nestedCatalog).ok, true);
  const versionMismatch: SubgraphDefinitionV2 = {
    ...outerWrapGate,
    id: 'anae.subgraph.m2r12-bad-version',
    nodes: [{ id: 'inner', moduleId: innerGate.id, moduleVersion: '0.2.0', layerId: 'local', parameters: {} }],
    inputs: [], outputs: [], parameters: [],
  };
  const rejected = validateSubgraphDefinition(versionMismatch, planDefinitions, nestedCatalog);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.error.message, /0\.2\.0/);
});

test('two nested levels drive a gate through audio and event ports', async () => {
  const flat = graphOf('m2r12-flat-gate', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440), gateNode('gate'),
  ], [
    link('open', 'open-source', 'eventOut', 'gate', 'open'),
    link('close', 'close-source', 'eventOut', 'gate', 'close'),
    link('audio', 'osc', 'audioOut', 'gate', 'audioIn'),
  ], { nodeId: 'gate', portId: 'audioOut' });
  const host = graphOf('m2r12-nested-gate', [
    sourceNode('open-source', 0.1), sourceNode('close-source', 0.7), sineNode('osc', 440),
    callNode('outer', outerWrapGate),
  ], [
    link('open', 'open-source', 'eventOut', 'outer', 'openIn'),
    link('close', 'close-source', 'eventOut', 'outer', 'closeIn'),
    link('audio', 'osc', 'audioOut', 'outer', 'audioIn'),
  ], { nodeId: 'outer', portId: 'audioOut' });
  const expanded = valueOf(expand(host));
  assert.equal(expanded.nodes.filter(node => node.moduleId === 'anae.gate').length, 1, 'both levels collapse to one plain gate node');
  assert.deepEqual(await gateTrace(expanded), await gateTrace(flat));
  assert.deepEqual(await gateTrace(expanded), [{ value: 0, time: 0 }, { value: 1, time: 0.1 }, { value: 0, time: 0.7 }]);
});

test('public parameters compose scale and offset across two levels', () => {
  const host = graphOf('m2r12-nested-parameters', [
    sineNode('osc', 440), callNode('outer', outerWrapGain, { outerLevel: 0.6 }),
  ], [link('audio', 'osc', 'audioOut', 'outer', 'audioIn')], { nodeId: 'outer', portId: 'audioOut' });
  const expanded = valueOf(expand(host));
  const gains = findExpanded(expanded, 'anae.gain', 'gain');
  assert.equal(gains.length, 1);
  // inner level = 0.2 + 1*0.6 = 0.8; gain = 0.5*level = 0.4
  assert.equal(nodeById(expanded, gains[0]!).parameters.gain, 0.4);

  const enveloped = structuredClone(host) as SoundGraph;
  (enveloped.nodes as unknown as Array<{ id: string; envelopes?: Record<string, Array<{ timeSeconds: number; value: number }>> }>)
    .find(node => node.id === 'outer')!.envelopes = { outerLevel: [{ timeSeconds: 0, value: 0 }, { timeSeconds: 1, value: 0.8 }] };
  const envelopeExpansion = valueOf(expand(enveloped));
  const envelopeGain = nodeById(envelopeExpansion, findExpanded(envelopeExpansion, 'anae.gain', 'gain')[0]!);
  // inner level = 0.2 + outer, gain = 0.5*level -> 0.1..0.5
  assert.deepEqual(envelopeGain.envelopes?.gain, [{ timeSeconds: 0, value: 0.1 }, { timeSeconds: 1, value: 0.5 }]);
});

test('control cross two layers reaches the gain modulation input', () => {
  const host = graphOf('m2r12-nested-control', [
    sineNode('osc', 440), lfoNode('lfo'), callNode('outer', outerWrapGain, { outerLevel: 0.5 }),
  ], [
    link('audio', 'osc', 'audioOut', 'outer', 'audioIn'),
    link('mod', 'lfo', 'controlOut', 'outer', 'mod'),
  ], { nodeId: 'outer', portId: 'audioOut' });
  const expanded = valueOf(expand(host));
  const gainId = findExpanded(expanded, 'anae.gain', 'gain')[0]!;
  assert.deepEqual(expanded.connections.find(connection => connection.id === 'mod')?.to, { nodeId: gainId, portId: 'modulationIn' });
  const flat = graphOf('m2r12-flat-control', [
    sineNode('osc', 440), lfoNode('lfo'), gainNode('gain'),
  ], [
    link('audio', 'osc', 'audioOut', 'gain', 'audioIn'),
    link('mod', 'lfo', 'controlOut', 'gain', 'modulationIn'),
  ], { nodeId: 'gain', portId: 'audioOut' });
  assert.deepEqual(
    expanded.connections.map(connection => [connection.from.nodeId.startsWith('sg-') ? 'expanded' : connection.from.nodeId, connection.from.portId]),
    (valueOf(expand(flat)) as SoundGraph).connections.map(connection => [connection.from.nodeId, connection.from.portId]),
  );
});

test('sibling instances keep independent state with identical local ids', () => {
  const host = graphOf('m2r12-siblings', [
    sineNode('osc1', 220), sineNode('osc2', 330),
    callNode('outerA', outerWrapGain, { outerLevel: 0.2 }),
    callNode('outerB', outerWrapGain, { outerLevel: 0.8 }),
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('a1', 'osc1', 'audioOut', 'outerA', 'audioIn'),
    link('a2', 'osc2', 'audioOut', 'outerB', 'audioIn'),
    link('m1', 'outerA', 'audioOut', 'mix', 'in1'),
    link('m2', 'outerB', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' });
  const expanded = valueOf(expand(host));
  const gains = findExpanded(expanded, 'anae.gain', 'gain').sort();
  assert.equal(gains.length, 2);
  const values = gains.map(id => nodeById(expanded, id).parameters.gain).sort((left, right) => left! - right!);
  // 0.5*(0.2+0.2)=0.2 and 0.5*(0.2+0.8)=0.5
  assert.deepEqual(values, [0.2, 0.5]);
  assert.notEqual(gains[0], gains[1]);
});

test('reverse lookup maps expanded nodes to definition version and instance path', () => {
  const host = graphOf('m2r12-sources', [
    sineNode('osc', 440), callNode('outer', outerWrapGate),
  ], [link('audio', 'osc', 'audioOut', 'outer', 'audioIn')], { nodeId: 'outer', portId: 'audioOut' });
  const expansion = valueOf(expandSubgraphsWithSources(host, nestedCatalog, planDefinitions));
  assert.equal(expansion.sources.length, 1);
  const gateSource = expansion.sources.find(source => source.definitionId === innerGate.id);
  assert.ok(gateSource, 'the inner gate definition must appear in the sources');
  assert.equal(gateSource!.definitionVersion, '0.1.0');
  assert.deepEqual(gateSource!.instancePath, ['outer', 'inner']);
  assert.equal(gateSource!.localNodeId, 'gate');
  assert.equal(expansion.graph.nodes.find(node => node.id === gateSource!.expandedNodeId)?.moduleId, 'anae.gate');
});

test('missing exact versions, recursion and cycles are located', () => {
  const mutatedOuter: SubgraphDefinitionV2 = { ...outerWrapGate, nodes: [{ id: 'inner', moduleId: innerGate.id, moduleVersion: '0.9.9', layerId: 'local', parameters: {} }] };
  const missingVersionHost = graphOf('m2r12-missing-version', [callNode('call', mutatedOuter)], [], { nodeId: 'call', portId: 'audioOut' });
  const missing = expandSubgraphs(missingVersionHost, [mutatedOuter], definitions);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error.message, /0\.9\.9/);

  const recursive: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-recursive', version: '0.1.0', description: 'Recursive',
    inputs: [], outputs: [], parameters: [],
    nodes: [{ id: 'self', moduleId: 'anae.subgraph.m2r12-recursive', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
    connections: [],
  };
  const recursiveHost = graphOf('m2r12-recursion', [callNode('call', recursive)], [], { nodeId: 'call', portId: 'audioOut' });
  const direct = expandSubgraphs(recursiveHost, [recursive], planDefinitions);
  assert.equal(direct.ok, false);
  if (!direct.ok) assert.match(direct.error.message, /Recursive subgraph dependency/);

  const cycleA: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-cycle-a', version: '0.1.0', description: 'A wraps B',
    inputs: [], outputs: [], parameters: [],
    nodes: [{ id: 'b', moduleId: 'anae.subgraph.m2r12-cycle-b', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
    connections: [],
  };
  const cycleB: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0', id: 'anae.subgraph.m2r12-cycle-b', version: '0.1.0', description: 'B wraps A',
    inputs: [], outputs: [], parameters: [],
    nodes: [{ id: 'a', moduleId: 'anae.subgraph.m2r12-cycle-a', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
    connections: [],
  };
  const cycleHost = graphOf('m2r12-cycle', [callNode('call', cycleA)], [], { nodeId: 'call', portId: 'audioOut' });
  const indirect = expandSubgraphs(cycleHost, [cycleA, cycleB], planDefinitions);
  assert.equal(indirect.ok, false);
  if (!indirect.ok) assert.match(indirect.error.message, /cycle-a@0\.1\.0 -> .*cycle-b@0\.1\.0 -> .*cycle-a@0\.1\.0/);
});

test('depth and size limits stop runaway expansion with diagnostics', () => {
  const depthHost = graphOf('m2r12-depth', [callNode('outer', outerWrapGate)], [], { nodeId: 'outer', portId: 'audioOut' });
  const limited = expand(depthHost, { requireInputsConnected: false, limits: { ...defaultSubgraphExpansionLimits, maxDepth: 0 } });
  assert.equal(limited.ok, false);
  if (!limited.ok) {
    assert.equal(limited.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(limited.error.message, /nesting depth/i);
  }
  const nodeLimit = expand(depthHost, { requireInputsConnected: false, limits: { ...defaultSubgraphExpansionLimits, maxNodesPerDefinition: 0 } });
  assert.equal(nodeLimit.ok, false);
  if (!nodeLimit.ok) assert.match(nodeLimit.error.message, /node limit/);

  const twoCalls = graphOf('m2r12-expanded-limit', [
    callNode('outerA', outerWrapGate), callNode('outerB', outerWrapGate),
  ], [], { nodeId: 'outerA', portId: 'audioOut' });
  const tooMany = expand(twoCalls, { requireInputsConnected: false, limits: { ...defaultSubgraphExpansionLimits, maxExpandedNodes: 1 } });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.match(tooMany.error.message, /Expanded graph/);
});

function chainCatalog(levels: number): SubgraphDefinitionV2[] {
  const definitions: SubgraphDefinitionV2[] = [];
  for (let index = 0; index < levels; index += 1) {
    const leaf = index === 0;
    definitions.push({
      schemaVersion: '0.2.0',
      id: `anae.subgraph.m2r12a-chain-${index}`,
      version: '0.1.0',
      description: `Depth chain level ${index}`,
      inputs: [],
      outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'inner', portId: 'audioOut' } }],
      parameters: [],
      nodes: [{
        id: 'inner',
        moduleId: leaf ? 'anae.sine' : `anae.subgraph.m2r12a-chain-${index - 1}`,
        moduleVersion: '0.1.0',
        layerId: 'local',
        parameters: leaf ? { frequency: 330 } : {},
      }],
      connections: [],
    });
  }
  return definitions;
}

function chainHost(catalog: SubgraphDefinitionV2[]): SoundGraph {
  const root = catalog[catalog.length - 1]!;
  return graphOf('m2r12a-depth-host', [callNode('root', root)], [], { nodeId: 'root', portId: 'audioOut' });
}

function wrapperCatalog(sharedLevels: number): { sharedRoot: SubgraphDefinitionV2; definitions: SubgraphDefinitionV2[] } {
  const shared = chainCatalog(sharedLevels);
  const sharedRoot = shared[shared.length - 1]!;
  const wrapper = (id: string): SubgraphDefinitionV2 => ({
    schemaVersion: '0.2.0', id, version: '0.1.0', description: 'Sibling wrapper',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'inner', portId: 'audioOut' } }],
    parameters: [],
    nodes: [{ id: 'inner', moduleId: sharedRoot.id, moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
    connections: [],
  });
  const parents = [wrapper('anae.subgraph.m2r12a-sibling-a'), wrapper('anae.subgraph.m2r12a-sibling-b')];
  return { sharedRoot, definitions: [...shared, ...parents] };
}

test('the nesting depth limit does not depend on catalog order or cached subtrees', () => {
  // Exactly at the limit: root at depth 0 with 8 nested levels is allowed.
  const boundary = chainCatalog(9);
  const boundaryHost = chainHost(boundary);
  const allowedRootFirst = expandSubgraphs(boundaryHost, boundary, definitions);
  assert.equal(allowedRootFirst.ok, true, allowedRootFirst.ok ? '' : `${allowedRootFirst.error.code}: ${allowedRootFirst.error.message}`);
  const allowedChildrenFirst = expandSubgraphs(boundaryHost, [...boundary].reverse(), definitions);
  assert.equal(allowedChildrenFirst.ok, true, 'reversed catalog must allow the same boundary chain');

  // One more level (height 9) is rejected for every catalog arrangement.
  const over = chainCatalog(10);
  const overHost = chainHost(over);
  for (const [name, catalog] of [
    ['root first', over],
    ['children first (cache path)', [...over].reverse()],
  ] as const) {
    const result = expandSubgraphs(overHost, catalog, definitions);
    assert.equal(result.ok, false, `${name} must reject 10 levels`);
    if (!result.ok) {
      assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY', name);
      assert.match(result.error.message, /nesting depth/i, name);
      assert.match(result.error.message, /\b9 levels\b|\bexceeds 8\b/, name);
    }
  }

  const wayOver = chainCatalog(12);
  const wayOverHost = chainHost(wayOver);
  assert.equal(expandSubgraphs(wayOverHost, wayOver, definitions).ok, false);
  assert.equal(expandSubgraphs(wayOverHost, [...wayOver].reverse(), definitions).ok, false);
});

test('sibling instances sharing a dependency measure depth per use site', () => {
  // Shared subtree height 7 used at depth 1 stays within the limit.
  const allowed = wrapperCatalog(8);
  const allowedResult = expandSubgraphs(
    graphOf('m2r12a-siblings-allowed-pure', [
      callNode('callA', allowed.definitions.at(-2)!), callNode('callB', allowed.definitions.at(-1)!),
    ], [], { nodeId: 'callA', portId: 'audioOut' }),
    allowed.definitions,
    definitions,
  );
  assert.equal(allowedResult.ok, true, allowedResult.ok ? '' : `${allowedResult.error.code}: ${allowedResult.error.message}`);
  assert.equal(expandSubgraphs(
    graphOf('m2r12a-siblings-allowed-reversed', [
      callNode('callA', allowed.definitions.at(-2)!), callNode('callB', allowed.definitions.at(-1)!),
    ], [], { nodeId: 'callA', portId: 'audioOut' }),
    [...allowed.definitions].reverse(),
    definitions,
  ).ok, true);

  // Shared subtree height 8 used at depth 1 exceeds the limit at both siblings,
  // regardless of catalog order.
  const rejected = wrapperCatalog(9);
  const rejectedHost = graphOf('m2r12a-siblings-rejected', [
    callNode('callA', rejected.definitions.at(-2)!), callNode('callB', rejected.definitions.at(-1)!),
  ], [], { nodeId: 'callA', portId: 'audioOut' });
  for (const catalog of [rejected.definitions, [...rejected.definitions].reverse()]) {
    const result = expandSubgraphs(rejectedHost, catalog, definitions);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /nesting depth/i);
  }
});

test('nested definitions survive a v4 save and reopen', () => {
  const host = graphOf('m2r12-project', [
    sineNode('osc', 440), callNode('outer', outerWrapGain, { outerLevel: 0.5 }),
  ], [link('audio', 'osc', 'audioOut', 'outer', 'audioIn')], { nodeId: 'outer', portId: 'audioOut' });
  const project = {
    format: 'anae-project', fileVersion: 4, graph: host, layout: {}, nodeNames: {},
    sampleBindings: {}, assets: [], subgraphDefinitions: nestedCatalog,
  };
  const reopened = valueOf(parseFormalProject(serializeFormalProject(project as never), planDefinitions)).project;
  assert.equal(reopened.subgraphDefinitions.length, nestedCatalog.length);
  assert.deepEqual(valueOf(expand(reopened.graph as never)), valueOf(expand(host)));
  const beforeGain = valueOf(expand(host)).nodes.find(node => node.moduleId === 'anae.gain')!;
  const afterGain = valueOf(expand(reopened.graph as never)).nodes.find(node => node.moduleId === 'anae.gain')!;
  assert.deepEqual(afterGain.parameters, beforeGain.parameters);
});