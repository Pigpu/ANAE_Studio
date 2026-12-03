import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeDuration, analyzeExport, currentTrialCatalog, isTrialEditor, openEngine, openTrialEngine,
} from '../../apps/anae-editor/src/engine.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import { energyPulseDefinition, energyPulseMixGraph } from '../fixtures/plan-render/harness.ts';
import type { Result, SoundGraph } from '../../packages/contracts/src/index.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const callGraph: SoundGraph = energyPulseMixGraph(
  { pitchHz: 660, intensity: 0.4 },
  { pitchHz: 330, intensity: 0.6 },
);

test('the trial engine keeps call nodes editable while the plan uses the expanded graph', async () => {
  const opened = valueOf(openTrialEngine(callGraph, [energyPulseDefinition]));
  assert.equal(isTrialEditor(), true);
  assert.deepEqual(currentTrialCatalog().map(definition => definition.id), ['anae.subgraph.energy-pulse']);

  const stored = valueOf(await opened.readGraph(callGraph.graphId));
  assert.deepEqual(stored.nodes.map(node => node.id), ['pulse-a', 'pulse-b', 'pan-a', 'pan-b', 'mix']);
  assert.equal(stored.nodes.some(node => node.id.startsWith('sg-')), false);

  const modules = valueOf(await opened.listModules());
  const callModule = modules.find(module => module.id === 'anae.subgraph.energy-pulse');
  assert.ok(callModule);
  assert.deepEqual(callModule.parameters.map(parameter => parameter.id), ['pitchHz', 'intensity']);
  assert.deepEqual(callModule.outputs, [{ id: 'audioOut', kind: 'audio' }]);

  assert.deepEqual(analyzeDuration(callGraph), { ok: true, value: { kind: 'finite', seconds: 0.12 } });
  assert.deepEqual(analyzeExport(callGraph, 48000), { ok: true, value: { kind: 'finite', seconds: 0.12 } });
});

test('opening a normal project leaves trial mode and restores the base module list', async () => {
  valueOf(openTrialEngine(callGraph, [energyPulseDefinition]));
  assert.equal(isTrialEditor(), true);
  const normal: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'normal-after-trial', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
    connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
  };
  const opened = valueOf(openEngine(normal));
  assert.equal(isTrialEditor(), false);
  const modules = valueOf(await opened.listModules());
  assert.equal(modules.some(module => module.id.startsWith('anae.subgraph.')), false);
  assert.equal(baseNodeDefinitions().some(definition => definition.id.startsWith('anae.subgraph.')), false);
});

test('a failed trial open leaves the previous engine state intact', () => {
  const normal: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'normal-before-bad-trial', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
    connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
  };
  valueOf(openEngine(normal));
  const bad: SoundGraph = {
    ...callGraph,
    nodes: callGraph.nodes.map(node => node.id === 'pulse-a' ? { ...node, moduleVersion: '9.9.9' } : node),
  };
  const failed = openTrialEngine(bad, [energyPulseDefinition]);
  assert.equal(failed.ok, false);
  assert.equal(isTrialEditor(), false);
});