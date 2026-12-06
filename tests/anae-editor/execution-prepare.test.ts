/**
 * M2-R-03b candidate regression: execution-time fill of a missing burst
 * `duration`, the open/edit boundary, the fill scope, the undo path and the
 * per-call preparation result.
 *
 * The fill lives in `prepareExecutionGraph` and runs on the author graph before
 * any subgraph expansion. `prepareExecutionPlan` returns the plan together with
 * the fills of that call; the engine keeps no copy between calls, so a request
 * refused before preparation cannot observe another call's fills.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineCommand, GraphOperation, SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinition } from '../../packages/soundgraph/src/index.ts';
import { diffGraphs } from '../../apps/anae-editor/src/history.ts';
import { prepareExecutionGraph, prepareExecutionPlan } from '../../apps/anae-editor/src/execution-prepare.ts';
import * as engineModule from '../../apps/anae-editor/src/engine.ts';
import {
  analyzeDuration, analyzeExport, currentPlanTrace, openEngine, openTrialEngine,
} from '../../apps/anae-editor/src/engine.ts';

const endpoint = (nodeId: string, portId: string) => ({ nodeId, portId });

function graph(nodes: SoundGraph['nodes'], output: SoundGraph['output'], overrides: Partial<SoundGraph> = {}): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'execution-prepare', revision: 0, seed: 31415,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes, connections: [], timeline: [], output,
    ...overrides,
  };
}

const burst = (parameters: Record<string, number>, extra: Record<string, unknown> = {}) => ({
  id: 'burst', moduleId: 'anae.noise-burst', moduleVersion: '0.1.0', layerId: 'main', parameters, ...extra,
});
const gain = (value: number) => ({
  id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: value },
});

function value<T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function open(graphValue: SoundGraph) {
  return value(openEngine(graphValue));
}

async function definitions() {
  const engine = value(openEngine(graph([], null)));
  return value(await engine.listModules());
}

async function apply(
  engine: ReturnType<typeof open>, graphValue: SoundGraph, operations: GraphOperation[], commandId: string,
): Promise<SoundGraph> {
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', graphId: graphValue.graphId, commandId,
    expectedRevision: graphValue.revision, operations: [operations[0]!, ...operations.slice(1)],
  };
  return value(await engine.apply(command));
}

test('the engine keeps no global preparation accessor', () => {
  assert.equal('currentExecutionPreparation' in engineModule, false);
  assert.equal('currentExecutionFills' in engineModule, false);
});

test('a blank project opens and stays editable', async () => {
  const blank = graph([], null);
  const engine = open(blank);
  assert.equal(value(await engine.readGraph(blank.graphId)).revision, 0);

  const edited = await apply(engine, blank, [
    { type: 'node.add', node: gain(0.4) as SoundGraph['nodes'][number] },
    { type: 'output.set', output: endpoint('amp', 'audioOut') },
  ], 'add-gain');
  assert.equal(edited.revision, 1);
  assert.equal(edited.nodes.length, 1);
});

test('a project without an output opens, edits, and only preparation refuses it', async () => {
  const noOutput = graph([burst({})], null);
  const engine = open(noOutput);

  const edited = await apply(engine, noOutput, [{ type: 'output.set', output: endpoint('burst', 'audioOut') }], 'wire-output');
  assert.equal(edited.revision, 1);

  const prepared = prepareExecutionPlan(noOutput, value(await engine.listModules()));
  assert.equal(prepared.ok, false);
  if (!prepared.ok) {
    assert.equal(prepared.error.code, 'INVALID_GRAPH');
    assert.equal(prepared.error.message, 'The graph has no output.');
  }
  const duration = analyzeDuration(noOutput);
  assert.equal(duration.ok, false);
  if (!duration.ok) assert.equal(duration.error.message, 'The graph has no output.');
});

test('a missing burst duration is filled for analysis and export, and only there', async () => {
  const missing = graph([burst({})], endpoint('burst', 'audioOut'));
  open(missing);
  const prepared = prepareExecutionPlan(missing, value(await open(missing).listModules()));
  assert.equal(prepared.ok, true);
  if (prepared.ok) {
    assert.deepEqual(prepared.value.fills, [{
      nodeId: 'burst', parameterId: 'duration', value: 0.018,
      moduleId: 'anae.noise-burst', moduleVersion: '0.1.0', source: 'module-catalog-default',
    }]);
  }

  assert.deepEqual(analyzeDuration(missing), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
  assert.deepEqual(analyzeExport(missing, 48000), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
  assert.deepEqual(currentPlanTrace(), { purpose: 'export-duration', order: ['burst'] });

  // The author graph keeps no value and no revision change.
  assert.deepEqual(missing.nodes[0]!.parameters, {});
  assert.equal(missing.revision, 0);
});

test('each preparation reports its own fills', async () => {
  const moduleList = await definitions();
  const missing = graph([burst({})], endpoint('burst', 'audioOut'));
  const explicit = graph([burst({ duration: 0.06 })], endpoint('burst', 'audioOut'));

  const first = prepareExecutionPlan(missing, moduleList);
  const second = prepareExecutionPlan(explicit, moduleList);
  assert.equal(first.ok && first.value.fills.length, 1);
  assert.equal(second.ok && second.value.fills.length, 0);
});

test('a rejected request cannot borrow the previous graph\'s fills', async () => {
  const moduleList = await definitions();
  const graphA = { ...graph([burst({})], endpoint('burst', 'audioOut')), graphId: 'graph-a' };
  const graphB = { ...graph([burst({ duration: 0.06 })], endpoint('burst', 'audioOut')), graphId: 'graph-b' };

  const engineA = open(graphA);
  assert.deepEqual(analyzeDuration(graphA), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
  const preparedA = prepareExecutionPlan(graphA, moduleList);
  assert.equal(preparedA.ok && preparedA.value.fills.length, 1);

  const engineB = open(graphB);
  // The request is refused by request validation, before any preparation runs.
  const rendered = await engineB.render({ graph: graphB, durationSeconds: -1, sampleRateHz: 48000, channels: 1 });
  assert.equal(rendered.ok, false);
  if (!rendered.ok) {
    assert.equal(rendered.error.code, 'INVALID_GRAPH');
    assert.equal(rendered.error.message, 'Render duration is outside the supported range.');
  }

  // B's own preparation carries no fill, and B analyses to its own value.
  const preparedB = prepareExecutionPlan(graphB, moduleList);
  assert.equal(preparedB.ok && preparedB.value.fills.length, 0);
  assert.deepEqual(analyzeDuration(graphB), { ok: true, value: { kind: 'finite', seconds: 0.06 } });
  // The first SDK instance still reads its own graph untouched.
  assert.equal(value(await engineA.readGraph('graph-a')).graphId, 'graph-a');
});

test('preparation can succeed while execution fails, for example on a missing sample', async () => {
  const sampleGraph = graph([
    burst({}),
    { id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } },
  ], endpoint('sample', 'audioOut'));
  open(sampleGraph);
  const moduleList = value(await open(sampleGraph).listModules());

  // Stage 1: preparation builds a plan and fills the burst; this is not a
  // promise that the renderer can execute it.
  const prepared = prepareExecutionPlan(sampleGraph, moduleList);
  assert.equal(prepared.ok, true);
  if (prepared.ok) assert.equal(prepared.value.fills.length, 1);

  // Stage 2: execution fails because the sample is not bound in this session.
  const analysis = analyzeDuration(sampleGraph);
  assert.equal(analysis.ok, false);
  if (!analysis.ok) {
    assert.equal(analysis.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.equal(analysis.error.message, 'Sample 1 is missing from this session.');
  }
});

test('an explicit duration is never overwritten', async () => {
  const moduleList = await definitions();
  for (const seconds of [0.018, 0.06]) {
    const explicit = graph([burst({ duration: seconds })], endpoint('burst', 'audioOut'));
    open(explicit);
    assert.deepEqual(analyzeDuration(explicit), { ok: true, value: { kind: 'finite', seconds } });
    const prepared = prepareExecutionPlan(explicit, moduleList);
    assert.equal(prepared.ok && prepared.value.fills.length, 0);
  }
});

test('the fill never supplies a value for an invalid or unknown instance', () => {
  const cases: SoundGraph[] = [
    graph([burst({ duration: 0.004 })], endpoint('burst', 'audioOut')),
    graph([burst({ duration: 0.081 })], endpoint('burst', 'audioOut')),
    graph([burst({ duration: "0.02" } as unknown as Record<string, number>)], endpoint('burst', 'audioOut')),
    graph([burst({ duration: Number.NaN })], endpoint('burst', 'audioOut')),
    graph([burst({ duration: Number.POSITIVE_INFINITY })], endpoint('burst', 'audioOut')),
    graph([{ ...burst({}), moduleVersion: '0.2.0' }], endpoint('burst', 'audioOut')),
    graph([{ ...burst({}), moduleId: 'anae.nope' }], endpoint('burst', 'audioOut')),
  ];
  for (const item of cases) {
    const prepared = prepareExecutionGraph(item, []);
    assert.deepEqual(prepared.fills, []);
    assert.equal(JSON.stringify(prepared.graph), JSON.stringify(item));
  }
});

test('invalid and unknown projects are refused by Core, before execution', () => {
  const cases: { id: string; graph: SoundGraph; code: string }[] = [
    { id: 'below-min', graph: graph([burst({ duration: 0.004 })], endpoint('burst', 'audioOut')), code: 'INVALID_GRAPH' },
    { id: 'above-max', graph: graph([burst({ duration: 0.081 })], endpoint('burst', 'audioOut')), code: 'INVALID_GRAPH' },
    { id: 'nan', graph: graph([burst({ duration: Number.NaN })], endpoint('burst', 'audioOut')), code: 'INVALID_GRAPH' },
    { id: 'infinity', graph: graph([burst({ duration: Number.POSITIVE_INFINITY })], endpoint('burst', 'audioOut')), code: 'INVALID_GRAPH' },
    { id: 'unknown-version', graph: graph([{ ...burst({}), moduleVersion: '0.2.0' }], endpoint('burst', 'audioOut')), code: 'UNKNOWN_MODULE' },
    { id: 'unknown-module', graph: graph([{ ...burst({}), moduleId: 'anae.nope' }], endpoint('burst', 'audioOut')), code: 'UNKNOWN_MODULE' },
  ];
  for (const item of cases) {
    const opened = openEngine(item.graph);
    assert.equal(opened.ok, false, item.id);
    if (!opened.ok) assert.equal(opened.error.code, item.code, item.id);
  }
});

test('a locked project keeps its locks and its author graph', async () => {
  const locked = graph([burst({}, { locked: true })], endpoint('burst', 'audioOut'), {
    layers: [{ id: 'main', name: 'Main', locked: true }],
  });
  const before = JSON.stringify(locked);
  const engine = open(locked);
  assert.deepEqual(analyzeDuration(locked), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
  const prepared = prepareExecutionPlan(locked, value(await engine.listModules()));
  assert.equal(prepared.ok && prepared.value.fills.length, 1);
  assert.equal(JSON.stringify(locked), before);
  assert.equal(locked.nodes[0]!.locked, true);
  assert.equal(locked.layers[0]!.locked, true);
});

test('preview and render go through the same preparation as analysis', async () => {
  const missing = graph([burst({})], endpoint('burst', 'audioOut'));
  const engine = open(missing);

  // Node has no Web Audio, so the backend fails after preparation. The plan
  // trace shows the shared preparation still ran.
  const preview = await engine.startPreview({
    render: { graph: missing, durationSeconds: 0.4, sampleRateHz: 48000, channels: 1 }, gain: 0.05,
  });
  assert.equal(preview.ok, false);
  if (!preview.ok) assert.equal(preview.error.code, 'INTERNAL');
  assert.deepEqual(currentPlanTrace(), { purpose: 'preview', order: ['burst'] });

  const rendered = await engine.render({ graph: missing, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
  assert.equal(rendered.ok, false);
  if (!rendered.ok) assert.equal(rendered.error.code, 'INTERNAL');
  assert.deepEqual(currentPlanTrace(), { purpose: 'render', order: ['burst'] });
  assert.deepEqual(missing.nodes[0]!.parameters, {});
});

test('a burst inside a subgraph is not filled by the top-level rule', () => {
  const definition: SubgraphDefinition = {
    schemaVersion: '0.1.0', id: 'anae.subgraph.fill-scope', version: '0.1.0',
    description: 'Internal burst without a duration',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
    nodes: [{ id: 'inside', moduleId: 'anae.noise-burst', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
    connections: [], output: endpoint('inside', 'audioOut'),
  };
  const trial = graph([{ id: 'call', moduleId: definition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} }], endpoint('call', 'audioOut'));
  assert.ok(openTrialEngine(trial, [definition]).ok);

  // The author graph has only the call node, which matches no fill rule.
  assert.deepEqual(prepareExecutionGraph(trial, []).fills, []);
  const analysis = analyzeDuration(trial);
  assert.equal(analysis.ok, false);
  if (!analysis.ok) assert.equal(analysis.error.code, 'INVALID_GRAPH');

  // Reset the editor back to the normal (non-trial) engine for later tests.
  open(graph([burst({})], endpoint('burst', 'audioOut')));
});

test('the legacy render path keeps its behaviour and never fills', () => {
  const missing = graph([burst({})], endpoint('burst', 'audioOut'));
  openEngine(missing, new Map(), 'legacy');
  const legacy = analyzeDuration(missing);
  assert.equal(legacy.ok, false);
  if (!legacy.ok) assert.equal(legacy.error.code, 'INVALID_GRAPH');

  // The plan path fills the same graph; the contrast is the observable rule.
  open(missing);
  assert.deepEqual(analyzeDuration(missing), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
});

test('analysis, preview and export leave an existing undo entry usable', async () => {
  const before = graph([burst({}), gain(0.5)], endpoint('amp', 'audioOut'), {
    connections: [{ id: 'burst-amp', from: endpoint('burst', 'audioOut'), to: endpoint('amp', 'audioIn') }],
  });
  const engine = open(before);

  // The edit an editor would record: gain 0.5 -> 0.2.
  const after = await apply(engine, before, [{ type: 'parameter.set', nodeId: 'amp', parameterId: 'gain', value: 0.2 }], 'set-gain');
  const entry = diffGraphs(before, after, value(await engine.listModules()));

  // Execution work on the edited revision.
  assert.deepEqual(analyzeDuration(after), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
  const prepared = prepareExecutionPlan(after, value(await engine.listModules()));
  assert.equal(prepared.ok && prepared.value.fills.length, 1);
  assert.equal(after.revision, 1);

  // Undo applies the recorded operations through the same SDK path the editor uses.
  const undone = await apply(engine, after, entry.undo, 'undo-set-gain');
  assert.equal(undone.revision, 2);
  assert.deepEqual(undone.nodes.map((node) => node.parameters), before.nodes.map((node) => node.parameters));
  assert.equal(undone.layers[0]!.locked, before.layers[0]!.locked);
  assert.equal(JSON.stringify(before.nodes[0]!.parameters), '{}');

  // The reverted revision still renders through the fill.
  assert.deepEqual(analyzeDuration(undone), { ok: true, value: { kind: 'finite', seconds: 0.018 } });
});
