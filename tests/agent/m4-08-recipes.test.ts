import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseProject } from '../../apps/anae-editor/src/project-file.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import { analyzeExportDuration } from '../../packages/renderer-webaudio/src/index.ts';
import type { EnvelopePoint, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

/**
 * M4-08 text-sound quality round: the two listening references and the two
 * adjustable recipes must open, validate against the public registry, and keep
 * the timing that makes each sound recognisable.
 */

const definitions = baseNodeDefinitions();

function load(name: string): SoundGraph {
  const text = readFileSync(new URL(`../fixtures/agent/${name}.soundgraph`, import.meta.url), 'utf8');
  const result = parseProject(text, definitions);
  if (!result.ok) assert.fail(`${name}: ${result.error}`);
  return result.project.graph;
}

function secondsOf(result: Result<{ kind: 'finite'; seconds: number } | { kind: 'continuous' }>): number | 'continuous' {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value.kind === 'finite' ? result.value.seconds : 'continuous';
}

const endsAt = (points: readonly EnvelopePoint[] | undefined) => points?.[points.length - 1]?.timeSeconds;

test('the forge recipe keeps a short hit and a metallic ring with an adjustable decay', () => {
  const graph = load('forge-recipe');
  const strike = graph.nodes.find(node => node.id === 'strike');
  const metal = graph.nodes.find(node => node.id === 'metal');
  assert.equal(strike?.moduleId, 'anae.noise-burst');
  assert.equal(strike?.parameters.duration, 0.012);
  assert.equal(metal?.moduleId, 'anae.modal-resonator');
  assert.equal(metal?.parameters.frequency, 830);
  assert.equal(metal?.parameters.decay, 0.7);
  // Two branches from one strike: the broadband click and the resonator ring.
  const fromStrike = graph.connections.filter(connection => connection.from.nodeId === 'strike').map(connection => connection.to.nodeId);
  assert.deepEqual(fromStrike.sort(), ['click', 'metal']);
  assert.equal(secondsOf(analyzeExportDuration(graph, undefined, 48000) as never), 0.712);

  // A longer ring is the same graph with one parameter changed, and the
  // analysed end grows with it.
  const longer = JSON.parse(JSON.stringify(graph)) as SoundGraph;
  (longer.nodes.find(node => node.id === 'metal')!.parameters as Record<string, number>).decay = 1.15;
  assert.equal(secondsOf(analyzeExportDuration(longer, undefined, 48000) as never), 1.162);
});

test('the forge reference adds a second partial and a room tail', () => {
  const graph = load('forge-reference');
  const modals = graph.nodes.filter(node => node.moduleId === 'anae.modal-resonator');
  assert.equal(modals.length, 2);
  assert.deepEqual(modals.map(node => node.parameters.frequency).sort((left, right) => Number(left) - Number(right)), [830, 1290]);
  const reverb = graph.nodes.find(node => node.moduleId === 'anae.reverb');
  assert.equal(reverb?.parameters.wet, 0.16);
  assert.equal(secondsOf(analyzeExportDuration(graph, undefined, 48000) as never), 1.21);
});

test('the shield recipe sweeps up and keeps an independent sustained layer', () => {
  const graph = load('shield-recipe');
  const rise = graph.nodes.find(node => node.id === 'rise');
  const hold = graph.nodes.find(node => node.id === 'hold');
  const holdLevel = graph.nodes.find(node => node.id === 'hold-level');
  assert.equal(rise?.moduleId, 'anae.fm');
  assert.equal(endsAt(rise?.envelopes?.frequency), 0.45, 'the pitch sweep ends when the expansion ends');
  assert.equal(endsAt(graph.nodes.find(node => node.id === 'bright-band')?.envelopes?.frequency), 0.45, 'the brightness sweep shares the expansion end');
  // The sustained layer is fed by its own oscillator, not by the rise layer.
  const holdInput = graph.connections.find(connection => connection.to.nodeId === 'hold-level' && connection.to.portId === 'audioIn');
  assert.equal(holdInput?.from.nodeId, 'hold');
  assert.equal(endsAt(holdLevel?.envelopes?.gain), 1.9, 'the sustain outlives the expansion');
  const mixer = graph.nodes.find(node => node.id === 'mix');
  assert.equal(mixer?.parameters.inputs, 3);
  assert.equal(secondsOf(analyzeExportDuration(graph, undefined, 48000) as never), 1.9);
});

test('the long shield variant only moves the expansion end and keeps the sustain', () => {
  const graph = load('shield-recipe-long');
  assert.equal(endsAt(graph.nodes.find(node => node.id === 'rise')?.envelopes?.frequency), 1.05);
  assert.equal(endsAt(graph.nodes.find(node => node.id === 'bright-band')?.envelopes?.frequency), 1.05);
  assert.equal(endsAt(graph.nodes.find(node => node.id === 'hold-level')?.envelopes?.gain), 1.9);
  assert.equal(secondsOf(analyzeExportDuration(graph, undefined, 48000) as never), 1.9);
});

test('the expansion section alone is shorter than the whole craft in both variants', () => {
  // Without the sustain layer the mixer only carries the expansion; that length
  // is what changes between the two variants.
  const withoutSustain = (graph: SoundGraph): SoundGraph => {
    const copy = JSON.parse(JSON.stringify(graph)) as SoundGraph;
    const kept = copy.nodes.filter(node => !['hold', 'hold-motion', 'hold-level'].includes(node.id));
    const connections = copy.connections.filter(connection => !['hold', 'hold-motion', 'hold-level'].includes(connection.from.nodeId));
    const inputIds = new Set(connections.filter(connection => connection.to.nodeId === 'mix').map(connection => connection.to.portId));
    const inputs = ['in1', 'in2', 'in3'].filter(port => inputIds.has(port)).length;
    const mixer = kept.find(node => node.id === 'mix')!;
    (mixer.parameters as Record<string, number>).inputs = inputs;
    return { ...copy, nodes: kept, connections };
  };
  assert.equal(secondsOf(analyzeExportDuration(withoutSustain(load('shield-recipe')), undefined, 48000) as never), 0.45);
  assert.equal(secondsOf(analyzeExportDuration(withoutSustain(load('shield-recipe-long')), undefined, 48000) as never), 1.05);
  // The sustain window of both variants still reaches 1.9 seconds.
  assert.equal(secondsOf(analyzeExportDuration(load('shield-recipe'), undefined, 48000) as never), 1.9);
  assert.equal(secondsOf(analyzeExportDuration(load('shield-recipe-long'), undefined, 48000) as never), 1.9);
});

test('the reviewed shield reference still opens and analyses', () => {
  const graph = load('shield-reference');
  assert.equal(graph.graphId, 'shield-listening-reference');
  assert.equal(secondsOf(analyzeExportDuration(graph, undefined, 48000) as never), 'continuous');
});