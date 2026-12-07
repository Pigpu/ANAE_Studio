import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinition } from '../../packages/soundgraph/src/index.ts';
import {
  analyzeExport, baseNodeDefinitions, currentSampleBindings, currentTrialSampleAssets, openTrialEngine,
  reopenTrialEngine,
} from '../../apps/anae-editor/src/engine.ts';
import { validateImportedDefinition } from '../../apps/anae-editor/src/subgraph-author.ts';
import type { SampleAsset } from '../../apps/anae-editor/src/samples.ts';

/**
 * M2-R-10 Phase 0: regression guard for the historical defect
 * "importing a subgraph definition into a v4 project with host sample material
 * made the existing sample route silent". The root cause was an import-path
 * rebuild that called openTrialEngine with the graph and catalog only, dropping
 * the session's host sample bindings and definition sample assets.
 *
 * This file runs in Node, so instead of a WAV it asserts the same observable
 * state the renderer consumes: the binding tables stay identical across the
 * rebuild, and duration/export analysis (which resolves every sample) still
 * succeeds before, during and after import. A deliberate two-argument rebuild
 * is included as a negative control proving these assertions catch the defect.
 */

interface PilotProject {
  graph: SoundGraph;
  subgraphDefinitions: SubgraphDefinition[];
  sampleBindings: Record<string, { assetId: string; name: string; sampleRate: number; durationSeconds: number; channels: number }>;
}

function loadPilot(): PilotProject {
  return JSON.parse(readFileSync(
    new URL('../fixtures/handoff/v4-pilot.soundgraph.json', import.meta.url), 'utf8',
  )) as PilotProject;
}

function loadDefinition(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/handoff/${name}`, import.meta.url), 'utf8')) as unknown;
}

/**
 * Synthetic SampleAsset with the same identity metadata as the embedded file.
 * Node has no WebAudio decoder, so the decoded Float32 data is present but
 * silent; duration analysis only reads `durationSeconds`, exactly like the
 * browser binding table.
 */
function assetFor(binding: PilotProject['sampleBindings'][string], handle: number): SampleAsset {
  return {
    handle,
    assetId: binding.assetId,
    name: binding.name,
    mimeType: 'audio/wav',
    bytes: new Uint8Array(64).buffer,
    sampleRate: binding.sampleRate,
    durationSeconds: binding.durationSeconds,
    channels: Array.from({ length: binding.channels }, () => new Float32Array(64)),
  };
}

function bindingsFor(project: PilotProject): { bindings: Map<string, SampleAsset>; assets: Map<string, SampleAsset> } {
  const bindings = new Map<string, SampleAsset>();
  let handle = 1;
  for (const [nodeId, binding] of Object.entries(project.sampleBindings)) {
    bindings.set(nodeId, assetFor(binding, handle));
    handle += 1;
  }
  return { bindings, assets: new Map() };
}

/** Stable projection of the session tables: what the renderer may resolve. */
function bindingSnapshot(): { host: [string, string][]; definition: [string, string][] } {
  return {
    host: [...currentSampleBindings().entries()].map(([nodeId, asset]) => [nodeId, asset.assetId] as [string, string]),
    definition: [...currentTrialSampleAssets().entries()].map(([assetId, asset]) => [assetId, asset.name] as [string, string]),
  };
}

function exportSeconds(graph: SoundGraph): number {
  const result = analyzeExport(graph, 48000);
  assert.equal(result.ok, true, result.ok ? '' : `${result.error.code}: ${result.error.message}`);
  if (!result.ok || result.value.kind !== 'finite') assert.fail('expected finite export duration');
  return result.value.seconds;
}

test('importing a definition keeps host sample bindings and the sample route analysable', () => {
  const project = loadPilot();
  const { bindings, assets } = bindingsFor(project);
  const opened = openTrialEngine(project.graph, project.subgraphDefinitions, bindings, assets);
  assert.equal(opened.ok, true, opened.ok ? '' : `${opened.error.code}: ${opened.error.message}`);
  assert.deepEqual([...currentSampleBindings().keys()], ['sample-main']);
  const before = bindingSnapshot();
  const beforeSeconds = exportSeconds(project.graph);

  const parsed = loadDefinition('definition-220.subgraph.json');
  const valid = validateImportedDefinition(parsed, project.subgraphDefinitions, baseNodeDefinitions());
  assert.equal(valid.ok, true, valid.ok ? '' : `${valid.error.code}: ${valid.error.message}`);
  if (!valid.ok) return;
  const nextCatalog = [...project.subgraphDefinitions, valid.value];

  // The import path rebuilds through the single four-argument entry.
  const reopened = reopenTrialEngine(project.graph, nextCatalog);
  assert.equal(reopened.ok, true, reopened.ok ? '' : `${reopened.error.code}: ${reopened.error.message}`);
  assert.equal(currentTrialSampleAssets().size, before.definition.length);
  assert.deepEqual(bindingSnapshot(), before, 'import must not change the session binding tables');
  assert.equal(exportSeconds(project.graph), beforeSeconds, 'the audible sample route must keep its timing after import');
});

test('a two-argument rebuild loses the bindings, so the assertions above catch the old defect', () => {
  const project = loadPilot();
  const { bindings, assets } = bindingsFor(project);
  assert.equal(openTrialEngine(project.graph, project.subgraphDefinitions, bindings, assets).ok, true);
  const before = bindingSnapshot();

  // Historical bug shape: graph + catalog only.
  const buggy = openTrialEngine(project.graph, project.subgraphDefinitions);
  assert.equal(buggy.ok, true);
  assert.deepEqual(bindingSnapshot(), { host: [], definition: [] });
  assert.notDeepEqual(bindingSnapshot(), before);

  const missing = analyzeExport(project.graph, 48000);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(missing.error.message, /missing from this session/);
  }

  // Restoring the captured tables makes the same graph analysable again.
  const restored = openTrialEngine(project.graph, project.subgraphDefinitions, new Map(bindings), new Map(assets));
  assert.equal(restored.ok, true);
  assert.equal(bindingSnapshot().host[0]?.[0], 'sample-main');
  exportSeconds(project.graph);
});

test('undoing an import restores the previous catalog without touching the sample tables', () => {
  const project = loadPilot();
  const { bindings, assets } = bindingsFor(project);
  assert.equal(openTrialEngine(project.graph, project.subgraphDefinitions, bindings, assets).ok, true);
  const before = bindingSnapshot();
  const beforeSeconds = exportSeconds(project.graph);

  const parsed = loadDefinition('definition-220.subgraph.json');
  const valid = validateImportedDefinition(parsed, project.subgraphDefinitions, baseNodeDefinitions());
  if (!valid.ok) assert.fail(valid.error.message);
  const nextCatalog = [...project.subgraphDefinitions, valid.value];
  assert.equal(reopenTrialEngine(project.graph, nextCatalog).ok, true);

  // Ctrl+Z path: re-open the previous catalog through the same rebuild entry.
  assert.equal(reopenTrialEngine(project.graph, project.subgraphDefinitions).ok, true);
  assert.equal(currentTrialSampleAssets().size, 0);
  assert.deepEqual(bindingSnapshot(), before);
  assert.equal(exportSeconds(project.graph), beforeSeconds);
});

test('a minimal host-sample project keeps rendering the same route across a definition import', () => {
  const project = loadPilot();
  const { bindings, assets } = bindingsFor(project);
  // Minimal fixture: the host sample player alone feeds the output. Importing an
  // unconnected definition adds two call nodes but no audio, so the analysed
  // route must stay byte-identical in timing.
  const minimal: SoundGraph = {
    ...project.graph,
    nodes: project.graph.nodes.filter(node => node.id === 'sample-main'),
    connections: [],
    output: { nodeId: 'sample-main', portId: 'audioOut' },
  };
  assert.equal(openTrialEngine(minimal, [], bindings, assets).ok, true);
  const before = bindingSnapshot();
  const beforeSeconds = exportSeconds(minimal);

  const parsed = loadDefinition('definition-220.subgraph.json');
  const valid = validateImportedDefinition(parsed, [], baseNodeDefinitions());
  if (!valid.ok) assert.fail(valid.error.message);
  assert.equal(reopenTrialEngine(minimal, [valid.value]).ok, true);
  assert.deepEqual(bindingSnapshot(), before);
  assert.equal(exportSeconds(minimal), beforeSeconds);
});

test('a failed rebuild leaves the current engine, bindings and sample assets in place', () => {
  const project = loadPilot();
  const { bindings, assets } = bindingsFor(project);
  assert.equal(openTrialEngine(project.graph, project.subgraphDefinitions, bindings, assets).ok, true);
  const before = bindingSnapshot();
  const beforeSeconds = exportSeconds(project.graph);

  // A node that names a version the catalog does not provide fails the rebuild.
  const bad: SoundGraph = {
    ...project.graph,
    nodes: project.graph.nodes.map(node => node.id === 'sample-main' ? { ...node, moduleVersion: '9.9.9' } : node),
  };
  const failed = reopenTrialEngine(bad, project.subgraphDefinitions);
  assert.equal(failed.ok, false);
  assert.deepEqual(bindingSnapshot(), before);
  assert.equal(exportSeconds(project.graph), beforeSeconds);
});