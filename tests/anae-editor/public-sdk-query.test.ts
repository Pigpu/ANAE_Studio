/**
 * M2-R-04c candidate regression: an external consumer that imports only public
 * packages rebuilds the reference graphs through graph.apply, queries structure
 * and module behaviour, and repeats the transaction guards.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore, type AnaeCore } from '../../packages/anae-core/src/index.ts';
import type {
  EngineCommand, GraphOperation, ModuleBehavior, NodeDefinition, SoundGraph,
} from '../../packages/contracts/src/index.ts';
import { validateSoundGraph } from '../../packages/soundgraph/src/index.ts';
import {
  createGraphQuery, describeModuleBehavior, executionCapabilities, queryModuleBehavior,
} from '../../packages/sdk/src/index.ts';

const definitions: readonly NodeDefinition[] = [
  { id: 'anae.sine', version: '0.1.0', description: 'Sine', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }] },
  { id: 'anae.gain', version: '0.1.0', description: 'Gain', inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'modulationIn', kind: 'control' }], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }] },
  { id: 'anae.lfo', version: '0.1.0', description: 'LFO', inputs: [], outputs: [{ id: 'controlOut', kind: 'control' }], parameters: [{ id: 'rate', description: 'Rate', unit: 'Hz', minimum: 0.1, maximum: 20, default: 4, automatable: false }, { id: 'depth', description: 'Depth', unit: 'ratio', minimum: 0, maximum: 1, default: 0.5, automatable: false }] },
  { id: 'anae.mixer', version: '0.1.0', description: 'Mixer', inputs: Array.from({ length: 8 }, (_, index) => ({ id: `in${index + 1}`, kind: 'audio' as const })), outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'inputs', description: 'Inputs', unit: 'unitless', minimum: 1, maximum: 8, default: 2, automatable: false }] },
  { id: 'anae.noise-burst', version: '0.1.0', description: 'Burst', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'duration', description: 'Length', unit: 's', minimum: 0.005, maximum: 0.08, default: 0.018, automatable: false }] },
  { id: 'anae.white-noise', version: '0.1.0', description: 'White noise', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [] },
];

const endpoint = (nodeId: string, portId: string) => ({ nodeId, portId });
const node = (id: string, moduleId: string, parameters: Record<string, number>, layerId = 'main') =>
  ({ id, moduleId, moduleVersion: '0.1.0', layerId, parameters });
const wire = (id: string, from: string, fromPort: string, to: string, toPort: string) =>
  ({ id, from: endpoint(from, fromPort), to: endpoint(to, toPort) });

const empty: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'public-query', revision: 0, seed: 31415,
  layers: [{ id: 'main', name: 'Main', locked: false }], nodes: [], connections: [], timeline: [], output: null,
};

function build(operations: GraphOperation[]): { core: AnaeCore; graph: SoundGraph } {
  const core = createAnaeCore(empty, definitions, { allowNodeLock: true, allowLayerLock: true });
  if (!core.ok) assert.fail(JSON.stringify(core.error));
  const command: EngineCommand = {
    type: 'graph.apply', schemaVersion: '0.2.0', graphId: 'public-query', commandId: 'build',
    expectedRevision: 0, operations: [operations[0]!, ...operations.slice(1)],
  };
  const applied = core.value.apply(command);
  if (!applied.ok) assert.fail(JSON.stringify(applied.error));
  return { core: core.value, graph: applied.value };
}

function sharedOperations(mode: 'shared' | 'independent'): GraphOperation[] {
  return [
    { type: 'layer.add', layer: { id: 'branch-a', name: 'A', locked: false } },
    { type: 'layer.add', layer: { id: 'branch-b', name: 'B', locked: false } },
    { type: 'node.add', node: node('sine-a', 'anae.sine', { frequency: 120 }, 'branch-a') },
    { type: 'node.add', node: node('gain-a', 'anae.gain', { gain: 0.18 }, 'branch-a') },
    { type: 'node.add', node: node('sine-b', 'anae.sine', { frequency: 280 }, 'branch-b') },
    { type: 'node.add', node: node('gain-b', 'anae.gain', { gain: 0.18 }, 'branch-b') },
    { type: 'node.add', node: node('lfo', 'anae.lfo', { rate: 2, depth: 0.8 }) },
    ...(mode === 'independent' ? [{ type: 'node.add', node: node('lfo-b', 'anae.lfo', { rate: 2, depth: 0.4 }) } as GraphOperation] : []),
    { type: 'node.add', node: node('mix', 'anae.mixer', { inputs: 2 }) },
    { type: 'connection.add', connection: wire('a-gain', 'sine-a', 'audioOut', 'gain-a', 'audioIn') },
    { type: 'connection.add', connection: wire('b-gain', 'sine-b', 'audioOut', 'gain-b', 'audioIn') },
    { type: 'connection.add', connection: wire('a-mix', 'gain-a', 'audioOut', 'mix', 'in1') },
    { type: 'connection.add', connection: wire('b-mix', 'gain-b', 'audioOut', 'mix', 'in2') },
    { type: 'connection.add', connection: wire('lfo-a', 'lfo', 'controlOut', 'gain-a', 'modulationIn') },
    { type: 'connection.add', connection: wire('lfo-b-link', mode === 'shared' ? 'lfo' : 'lfo-b', 'controlOut', 'gain-b', 'modulationIn') },
    { type: 'output.set', output: endpoint('mix', 'audioOut') },
  ];
}

const behavior: ModuleBehavior = {
  schemaVersion: '0.1.0', moduleId: 'anae.noise-burst', moduleVersion: '0.1.0', role: 'source',
  output: { signal: 'audio', channels: 'mono', unit: 'linear', range: [-0.7, 0.7], distribution: 'uniform', envelope: 'quadratic-decay' },
  timing: {
    continuity: 'one-shot',
    start: { at: 'render-start' },
    stop: { at: 'parameter', parameterId: 'duration', required: true, fallback: 'none', suggestedDefault: 0.018, minimum: 0.005, maximum: 0.08, rounding: 'sample' },
  },
  determinism: { seeded: true, seedInputs: ['graph.seed', 'node.id', 'noise.color'] },
  backends: [{ id: 'webaudio', status: 'verified' }],
  evidence: [{
    kind: 'measured', id: 'webaudio-offline-burst-peak', backendId: 'webaudio', mode: 'offline',
    sampleRateHz: 48000, channels: 1, artifact: 'tests/fixtures/handoff/anae-studio/artifacts/subgraph-validation.json',
    caseId: 'burst', field: 'peak', value: 0.5, tolerance: 0.01,
  }],
};

test('a public consumer finds the shared control source and its targets', () => {
  const { graph } = build(sharedOperations('shared'));
  const query = createGraphQuery(graph, definitions);
  const links = query.controlSources();
  assert.equal(links.length, 2);
  assert.deepEqual([...new Set(links.map((link) => link.source.nodeId))], ['lfo']);
  assert.ok(links.every((link) => link.target.parameterIds.join() === 'gain'));
  assert.deepEqual(query.pathToOutput('sine-a'), ['sine-a', 'gain-a', 'mix']);
  assert.deepEqual(query.outputs().unreachable, ['lfo']);
  assert.deepEqual(query.layers().find((layer) => layer.id === 'branch-a')?.nodeIds, ['sine-a', 'gain-a']);
});

test('a public consumer distinguishes two same-rate, independent LFOs', () => {
  const { graph } = build(sharedOperations('independent'));
  const query = createGraphQuery(graph, definitions);
  const links = query.controlSources();
  assert.equal(links.length, 2);
  assert.deepEqual(links.map((link) => link.source.nodeId).sort(), ['lfo', 'lfo-b']);
  assert.deepEqual(query.controlTargets('gain-a').map((link) => link.source.nodeId), ['lfo']);
  assert.deepEqual(query.controlTargets('gain-b').map((link) => link.source.nodeId), ['lfo-b']);
});

test('query results are detached and frozen', () => {
  const { graph } = build(sharedOperations('shared'));
  const before = JSON.stringify(graph);
  const query = createGraphQuery(graph, definitions);
  assert.throws(() => { (query.node('gain-a') as { parameters: Record<string, number> }).parameters.gain = 0.9; }, TypeError);
  assert.throws(() => { (query.outputs() as { output: { nodeId: string } }).output.nodeId = 'gain-a'; }, TypeError);
  assert.throws(() => { (query.node('gain-a')?.inputPorts as { id: string; kind: string }[]).push({ id: 'x', kind: 'audio' }); }, TypeError);
  assert.equal(JSON.stringify(graph), before);
});

test('behaviour queries keep version, backend and run conditions explicit', () => {
  const verified = queryModuleBehavior([behavior], definitions, 'anae.noise-burst', '0.1.0', 'webaudio', {
    mode: 'offline', sampleRateHz: 48000, channels: 1,
  });
  assert.equal(verified.status, 'verified');
  if (verified.status === 'verified') assert.deepEqual(verified.evidenceIds, ['webaudio-offline-burst-peak']);

  const realtime = queryModuleBehavior([behavior], definitions, 'anae.noise-burst', '0.1.0', 'webaudio', { mode: 'realtime' });
  assert.equal(realtime.status, 'unverified');
  if (realtime.status === 'unverified') assert.equal(realtime.reason, 'scope-not-covered');

  const native = queryModuleBehavior([behavior], definitions, 'anae.noise-burst', '0.1.0', 'native');
  assert.equal(native.status, 'unverified');
  if (native.status === 'unverified') assert.equal(native.reason, 'backend-not-listed');

  const missing = queryModuleBehavior([], definitions, 'anae.noise-burst', '0.1.0', 'webaudio');
  assert.equal(missing.status, 'unverified');
  if (missing.status === 'unverified') assert.equal(missing.reason, 'no-record');

  assert.equal(queryModuleBehavior([behavior], definitions, 'anae.noise-burst', '0.2.0', 'webaudio').status, 'unknown-version');
  assert.equal(queryModuleBehavior([behavior], definitions, 'anae.absent', '0.1.0', 'webaudio').status, 'unknown-module');
});

test('the capability query and graph validation give the same timeline answer', () => {
  const capabilities = executionCapabilities();
  assert.equal(capabilities.timelineEvents.trigger.status, 'supported');
  assert.equal(capabilities.timelineEvents['parameter.set'].status, 'unsupported');

  const graph: SoundGraph = {
    ...empty, graphId: 'timeline', revision: 1,
    nodes: [node('gain', 'anae.gain', { gain: 0.5 })], output: endpoint('gain', 'audioOut'),
    timeline: [{ id: 'ramp', type: 'parameter.set', timeSeconds: 0.2, nodeId: 'gain', parameterId: 'gain', value: 0.2 }],
  };
  const validation = validateSoundGraph(graph, definitions);
  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.equal(validation.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.equal(validation.error.message, capabilities.timelineEvents['parameter.set'].diagnostic);
  }
});

test('the built-in catalog answers the two verified noise sources', () => {
  for (const moduleId of ['anae.white-noise', 'anae.noise-burst']) {
    const verified = describeModuleBehavior(definitions, moduleId, '0.1.0', 'webaudio', {
      mode: 'offline', sampleRateHz: 48000, channels: 1,
    });
    assert.equal(verified.status, 'verified', moduleId);
    if (verified.status === 'verified') {
      assert.ok(verified.evidenceIds.length >= 3);
      assert.equal(verified.behavior.moduleId, moduleId);
    }
  }
});

test('measured evidence is not borrowed across backend, mode, rate or channels', () => {
  const cases = [
    { id: 'native', conditions: {}, backend: 'native', reason: 'backend-not-listed' },
    { id: 'realtime', conditions: { mode: 'realtime' as const, sampleRateHz: 48000, channels: 1 as const }, backend: 'webaudio', reason: 'scope-not-covered' },
    { id: '44.1k', conditions: { mode: 'offline' as const, sampleRateHz: 44100, channels: 1 as const }, backend: 'webaudio', reason: 'scope-not-covered' },
    { id: 'stereo', conditions: { mode: 'offline' as const, sampleRateHz: 48000, channels: 2 as const }, backend: 'webaudio', reason: 'scope-not-covered' },
  ];
  for (const item of cases) {
    const answer = describeModuleBehavior(definitions, 'anae.white-noise', '0.1.0', item.backend, item.conditions);
    assert.equal(answer.status, 'unverified', item.id);
    if (answer.status === 'unverified') assert.equal(answer.reason, item.reason, item.id);
  }
  assert.equal(describeModuleBehavior(definitions, 'anae.white-noise', '0.2.0', 'webaudio').status, 'unknown-version');
  assert.equal(describeModuleBehavior(definitions, 'anae.absent', '0.1.0', 'webaudio').status, 'unknown-module');
});

test('mutating any behaviour answer never reaches the catalog', () => {
  const verified = describeModuleBehavior(definitions, 'anae.white-noise', '0.1.0', 'webaudio', {
    mode: 'offline', sampleRateHz: 48000, channels: 1,
  });
  assert.equal(verified.status, 'verified');
  if (verified.status !== 'verified') return;
  const evidence = verified.behavior.evidence.find((item) => item.kind === 'measured') as { sampleRateHz: number };
  assert.throws(() => { evidence.sampleRateHz = 44100; }, TypeError);
  assert.throws(() => { (verified.behavior.output as { range: readonly [number, number] }).range = [0, 1] as never; }, TypeError);
  assert.throws(() => { (verified.evidenceIds as string[]).push('extra'); }, TypeError);
  assert.throws(() => { (verified.scope[0] as { channels: number }).channels = 2; }, TypeError);

  const unverified = describeModuleBehavior(definitions, 'anae.white-noise', '0.1.0', 'webaudio', { mode: 'realtime' });
  assert.equal(unverified.status, 'unverified');
  if (unverified.status === 'unverified') {
    assert.throws(() => { (unverified.measuredScopes as unknown as { channels: number }[])[0]!.channels = 2; }, TypeError);
  }

  // The catalog still answers exactly as before.
  const again = describeModuleBehavior(definitions, 'anae.white-noise', '0.1.0', 'webaudio', {
    mode: 'offline', sampleRateHz: 48000, channels: 1,
  });
  assert.equal(again.status, 'verified');
  if (again.status === 'verified') assert.ok(again.evidenceIds.includes('webaudio-offline-white-peak'));
  const stillRealtime = describeModuleBehavior(definitions, 'anae.white-noise', '0.1.0', 'webaudio', { mode: 'realtime' });
  assert.equal(stillRealtime.status, 'unverified');
});

test('a limited backend keeps its limitations as a detached copy', () => {
  const limited: ModuleBehavior = {
    ...behavior,
    backends: [{ id: 'webaudio', status: 'limited', limitations: ['Offline only.'] }],
  };
  const answer = queryModuleBehavior([limited], definitions, 'anae.noise-burst', '0.1.0', 'webaudio', {
    mode: 'offline', sampleRateHz: 48000, channels: 1,
  });
  assert.equal(answer.status, 'limited');
  if (answer.status !== 'limited') return;
  assert.deepEqual(answer.limitations, ['Offline only.']);
  assert.throws(() => { (answer.limitations as string[]).push('extra'); }, TypeError);
  const again = queryModuleBehavior([limited], definitions, 'anae.noise-burst', '0.1.0', 'webaudio', {
    mode: 'offline', sampleRateHz: 48000, channels: 1,
  });
  if (again.status === 'limited') assert.deepEqual(again.limitations, ['Offline only.']);
});

test('locks, stale revisions, replay, atomic failure and undo use the public core', () => {
  const { core, graph } = build(sharedOperations('shared'));
  const currentRevision = () => {
    const current = core.readGraph(graph.graphId);
    if (!current.ok) assert.fail(JSON.stringify(current.error));
    return current.value.revision;
  };
  const apply = (commandId: string, operations: GraphOperation[], expectedRevision = currentRevision()) => core.apply({
    type: 'graph.apply', schemaVersion: '0.2.0', graphId: graph.graphId, commandId, expectedRevision,
    operations: [operations[0]!, ...operations.slice(1)],
  });

  assert.ok(apply('lock', [{ type: 'node.lock.set', nodeId: 'gain-a', locked: true }]).ok);
  const lockedEdit = apply('edit-locked', [{ type: 'parameter.set', nodeId: 'gain-a', parameterId: 'gain', value: 0.3 }]);
  assert.equal(lockedEdit.ok, false);
  if (!lockedEdit.ok) assert.equal(lockedEdit.error.code, 'LOCKED_SCOPE');

  const revision = core.readGraph(graph.graphId);
  assert.ok(revision.ok);
  const stale = apply('stale', [{ type: 'parameter.set', nodeId: 'gain-b', parameterId: 'gain', value: 0.3 }], revision.value.revision - 1);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, 'REVISION_CONFLICT');

  const command: EngineCommand = { type: 'graph.apply', schemaVersion: '0.2.0', graphId: graph.graphId, commandId: 'replay', expectedRevision: revision.value.revision, operations: [{ type: 'parameter.set', nodeId: 'gain-b', parameterId: 'gain', value: 0.25 }] };
  const first = core.apply(command);
  const second = core.apply(command);
  assert.ok(first.ok && second.ok);
  if (first.ok && second.ok) assert.deepEqual(first.value, second.value);

  const before = core.readGraph(graph.graphId);
  assert.ok(before.ok);
  const atomic = apply('atomic', [
    { type: 'parameter.set', nodeId: 'gain-b', parameterId: 'gain', value: 0.4 },
    { type: 'connection.add', connection: wire('bad', 'missing', 'audioOut', 'gain-b', 'audioIn') },
  ]);
  assert.equal(atomic.ok, false);
  if (!atomic.ok) assert.equal(atomic.error.code, 'INVALID_GRAPH');
  const after = core.readGraph(graph.graphId);
  assert.ok(after.ok && before.ok);
  assert.equal(after.value.revision, before.value.revision);

  const raised = apply('raise', [{ type: 'parameter.set', nodeId: 'gain-b', parameterId: 'gain', value: 0.3 }]);
  assert.ok(raised.ok);
  const undone = apply('undo', [{ type: 'parameter.set', nodeId: 'gain-b', parameterId: 'gain', value: 0.18 }]);
  assert.ok(undone.ok);
  if (undone.ok) assert.equal(undone.value.nodes.find((entry) => entry.id === 'gain-b')?.parameters.gain, 0.18);
});
