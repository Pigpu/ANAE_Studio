import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProject } from '../../apps/anae-editor/src/project-file.ts';
import { expandSubgraphs } from '../../packages/soundgraph/src/index.ts';
import type { Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  energyPulseDefinition, energyPulseHostGraph, planDefinitions,
} from '../fixtures/plan-render/harness.ts';
import {
  parseCandidateProject, serializeCandidateProject,
} from '../fixtures/plan-render/candidate-project.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function hostWithTwoInstances(): SoundGraph {
  return {
    ...energyPulseHostGraph(),
    nodes: energyPulseHostGraph().nodes.map(node => {
      if (node.id === 'pulse-a') return { ...node, parameters: { pitchHz: 660, intensity: 0.4 } };
      if (node.id === 'pulse-b') return { ...node, parameters: { pitchHz: 440, intensity: 0.2 } };
      return node;
    }),
  };
}

const layout = {
  'pulse-a': { x: 80, y: 120 },
  'pulse-b': { x: 80, y: 320 },
  mix: { x: 500, y: 220 },
  $output: { x: 900, y: 210 },
};

test('candidate save and reopen keeps both instances, versions, parameters and connections', () => {
  const host = hostWithTwoInstances();
  const before = valueOf(expandSubgraphs(host, [energyPulseDefinition], planDefinitions));
  const text = valueOf(serializeCandidateProject(host, layout, [energyPulseDefinition]));
  assert.match(text, /"format": "anae-subgraph-candidate"/);
  assert.match(text, /"fileVersion": 3/);
  assert.match(text, /"moduleVersion": "0.1.0"/);
  const reopened = valueOf(parseCandidateProject(text, planDefinitions));
  assert.deepEqual(reopened.graph, before);
  assert.deepEqual(reopened.definitions.map(definition => `${definition.id}@${definition.version}`), [
    'anae.subgraph.energy-pulse@0.1.0',
  ]);
  assert.deepEqual(reopened.layout, layout);
  const calls = reopened.source.graph.nodes.filter(node => node.moduleId.startsWith('anae.subgraph.'));
  assert.deepEqual(calls.map(node => [node.id, node.moduleVersion, node.parameters]), [
    ['pulse-a', '0.1.0', { pitchHz: 660, intensity: 0.4 }],
    ['pulse-b', '0.1.0', { pitchHz: 440, intensity: 0.2 }],
  ]);
  assert.equal(reopened.source.graph.connections.length, 2);
});

test('candidate reader rejects unknown versions, missing definitions and version mismatches', () => {
  const host = hostWithTwoInstances();
  const text = valueOf(serializeCandidateProject(host, layout, [energyPulseDefinition]));
  const document = JSON.parse(text) as Record<string, unknown>;

  const badVersion = parseCandidateProject(JSON.stringify({ ...document, fileVersion: 99 }), planDefinitions);
  assert.equal(badVersion.ok, false);
  if (!badVersion.ok) {
    assert.equal(badVersion.error.code, 'INVALID_SCHEMA');
    assert.match(badVersion.error.message, /Unsupported candidate project file version: 99/);
  }

  const noDefinitions = parseCandidateProject(JSON.stringify({ ...document, subgraphDefinitions: [] }), planDefinitions);
  assert.equal(noDefinitions.ok, false);
  if (!noDefinitions.ok) assert.equal(noDefinitions.error.code, 'UNKNOWN_MODULE');

  const mismatched = JSON.parse(text) as { graph: SoundGraph };
  mismatched.graph = {
    ...mismatched.graph,
    nodes: mismatched.graph.nodes.map(node => node.id === 'pulse-a' ? { ...node, moduleVersion: '9.9.9' } : node),
  };
  const mismatch = parseCandidateProject(JSON.stringify(mismatched), planDefinitions);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.equal(mismatch.error.code, 'UNKNOWN_MODULE');
    assert.match(mismatch.error.message, /not available/);
  }
});

function projectOf(result: ReturnType<typeof parseProject>) {
  if (!result.ok) assert.fail(result.error);
  return result.project;
}

function tinyWavBase64(): string {
  const samples = 2400;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(48000, 24);
  buffer.writeUInt32LE(48000 * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    buffer.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * index / 48000) * 12000), 44 + index * 2);
  }
  return buffer.toString('base64');
}

function legacyToneProject(): string {
  return JSON.stringify({
    fileVersion: 1,
    graph: {
      schemaVersion: '0.2.0', graphId: 'fixture-tone', revision: 0, seed: 42,
      layers: [{ id: 'main', name: 'Main', locked: false }],
      nodes: [
        { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
        { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      ],
      connections: [{ id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
      timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
    },
    layout: { osc: { x: 60, y: 120 }, amp: { x: 320, y: 120 }, $output: { x: 900, y: 110 } },
  });
}

function legacyAssetProject(): string {
  const bytes = tinyWavBase64();
  return JSON.stringify({
    fileVersion: 2,
    graph: {
      schemaVersion: '0.2.0', graphId: 'fixture-asset', revision: 0, seed: 42,
      layers: [{ id: 'main', name: 'Main', locked: false }],
      nodes: [{ id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } }],
      connections: [], timeline: [], output: { nodeId: 'sample', portId: 'audioOut' },
    },
    layout: { sample: { x: 80, y: 120 }, $output: { x: 700, y: 110 } },
    sampleBindings: {
      sample: { assetId: 'tone-asset', name: 'tone.wav', sampleRate: 48000, durationSeconds: 0.05, channels: 1 },
    },
    assets: [{ assetId: 'tone-asset', name: 'tone.wav', mimeType: 'audio/wav', bytes }],
  });
}

test('existing normal and asset projects still read through the editor parser', () => {
  const toneProject = projectOf(parseProject(legacyToneProject(), planDefinitions));
  assert.equal(toneProject.graph.nodes.length, 2);
  assert.deepEqual(toneProject.graph.output, { nodeId: 'amp', portId: 'audioOut' });

  const assetProject = projectOf(parseProject(legacyAssetProject(), planDefinitions));
  assert.equal(assetProject.graph.nodes.length, 1);
  assert.equal(assetProject.assets.length, 1);
  assert.equal(Object.keys(assetProject.sampleBindings).length, 1);
});

test('the candidate reader does not pretend an old project is a candidate', () => {
  const parsed = parseCandidateProject(legacyToneProject(), planDefinitions);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.error.code, 'INVALID_SCHEMA');
    assert.match(parsed.error.message, /not an ANAE subgraph candidate project/);
  }
});

test('candidate reader rejects missing fields, empty corrupt graphs and null parameters', () => {
  const host = hostWithTwoInstances();
  const text = valueOf(serializeCandidateProject(host, layout, [energyPulseDefinition]));
  const document = JSON.parse(text) as { graph: SoundGraph; subgraphDefinitions: unknown[] };

  const missingRevision = JSON.parse(text);
  delete missingRevision.graph.revision;
  const missing = parseCandidateProject(JSON.stringify(missingRevision), planDefinitions);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, 'INVALID_SCHEMA');

  const emptyCorrupt = parseCandidateProject(JSON.stringify({ ...document, graph: { nodes: [] }, subgraphDefinitions: [] }), planDefinitions);
  assert.equal(emptyCorrupt.ok, false);
  if (!emptyCorrupt.ok) {
    assert.equal(emptyCorrupt.error.code, 'INVALID_SCHEMA');
    assert.match(emptyCorrupt.error.message, /schemaVersion|graphId|revision|seed|layers|connections|timeline|output/);
  }

  const nullParameter = JSON.parse(text);
  nullParameter.graph.nodes[0].parameters.intensity = null;
  const nulled = parseCandidateProject(JSON.stringify(nullParameter), planDefinitions);
  assert.equal(nulled.ok, false);
  if (!nulled.ok) {
    assert.equal(nulled.error.code, 'INVALID_SCHEMA');
    assert.match(nulled.error.message, /not a finite number/);
  }

  const emptyDraft = parseCandidateProject(JSON.stringify({
    ...document,
    graph: {
      schemaVersion: '0.2.0', graphId: 'empty-draft', revision: 0, seed: 42,
      layers: [], nodes: [], connections: [], timeline: [], output: null,
    },
    subgraphDefinitions: [],
  }), planDefinitions);
  assert.equal(emptyDraft.ok, true);
  if (emptyDraft.ok) {
    assert.equal(emptyDraft.value.graph.output, null);
    assert.equal(emptyDraft.value.graph.nodes.length, 0);
  }
});