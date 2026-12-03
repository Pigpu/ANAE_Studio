import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseProject } from '../../apps/anae-editor/src/project-file.ts';
import { parseCandidateProject } from '../../apps/anae-editor/src/subgraph-project.ts';
import { buildExecutionPlan } from '../../packages/soundgraph/src/index.ts';
import type { Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import {
  formalFileVersion, migrateLegacyToFormal, migrateTrialToFormal, parseFormalProject,
  type LegacyProjectLike,
} from '../fixtures/plan-render/formal-project.ts';

const TRIAL_FIXTURE = new URL('../fixtures/plan-render/subgraph-v3-trial.soundgraph.json', import.meta.url);
const LOSSY_TRIAL_FIXTURE = new URL('../fixtures/plan-render/subgraph-v3-lossy.soundgraph.json', import.meta.url);

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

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

function legacyV2AssetProject(): string {
  return JSON.stringify({
    fileVersion: 2,
    graph: {
      schemaVersion: '0.2.0', graphId: 'legacy-v2-asset', revision: 2, seed: 42,
      layers: [{ id: 'main', name: 'Main', locked: false }],
      nodes: [{ id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } }],
      connections: [], timeline: [], output: { nodeId: 'sample', portId: 'audioOut' },
    },
    layout: { sample: { x: 80, y: 120 }, $output: { x: 700, y: 110 } },
    nodeNames: { sample: '主素材' },
    sampleBindings: {
      sample: { assetId: 'tone-asset', name: 'tone.wav', sampleRate: 48000, durationSeconds: 0.05, channels: 1 },
    },
    assets: [{ assetId: 'tone-asset', name: 'tone.wav', mimeType: 'audio/wav', bytes: tinyWavBase64() }],
  });
}

test('v3 trial migrates to the formal wrapper without changing calls, definitions, layout or plan', () => {
  const trialText = readFileSync(TRIAL_FIXTURE, 'utf8');
  const trial = valueOf(parseCandidateProject(trialText, planDefinitions));
  const formal = valueOf(migrateTrialToFormal(trial.source));
  assert.equal(formal.format, 'anae-project');
  assert.equal(formal.fileVersion, formalFileVersion);
  const reopened = valueOf(parseFormalProject(JSON.stringify(formal), planDefinitions));
  assert.deepEqual(reopened.graph, trial.graph);
  const callNodes = reopened.project.graph.nodes.filter(node => node.moduleId.startsWith('anae.subgraph.'));
  assert.deepEqual(callNodes.map(node => node.id), ['pulse-a', 'pulse-b']);
  assert.deepEqual(callNodes.map(node => node.parameters), [
    { pitchHz: 660, intensity: 0.4 }, { pitchHz: 330, intensity: 0.6 },
  ]);
  assert.deepEqual(reopened.project.subgraphDefinitions.map(definition => `${definition.id}@${definition.version}`), [
    'anae.subgraph.energy-pulse@0.1.0',
  ]);
  assert.deepEqual(reopened.project.layout, trial.source.layout);
  const beforePlan = valueOf(buildExecutionPlan(trial.graph, planDefinitions));
  const afterPlan = valueOf(buildExecutionPlan(reopened.graph, planDefinitions));
  assert.deepEqual(afterPlan.order.map(node => node.id), beforePlan.order.map(node => node.id));
});

test('an early lossy v3 candidate is rejected with a path to the retained sample node', () => {
  const trialText = readFileSync(LOSSY_TRIAL_FIXTURE, 'utf8');
  const trial = valueOf(parseCandidateProject(trialText, planDefinitions));
  const migrated = migrateTrialToFormal(trial.source);
  assert.equal(migrated.ok, false);
  if (migrated.ok) return;
  assert.match(migrated.error.message, /graph\.nodes\[\d+\]/);
  assert.match(migrated.error.message, /sample-lossy/);
  assert.match(migrated.error.message, /no asset bytes or sample binding/);
});

test('v1 and v2 legacy projects migrate with names, assets and bindings intact', () => {
  const v1 = JSON.stringify({
    fileVersion: 1,
    graph: {
      schemaVersion: '0.2.0', graphId: 'legacy-v1', revision: 0, seed: 42,
      layers: [{ id: 'main', name: 'Main', locked: false }],
      nodes: [
        { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
        { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      ],
      connections: [{ id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
      timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
    },
    layout: { osc: { x: 40, y: 100 }, amp: { x: 300, y: 100 } },
  });
  const v1Project = projectOf(parseProject(v1, planDefinitions));
  const v1Formal = migrateLegacyToFormal({ ...v1Project, fileVersion: 1 } as LegacyProjectLike);
  const v1Reopened = valueOf(parseFormalProject(JSON.stringify(v1Formal), planDefinitions));
  assert.deepEqual(v1Reopened.graph, v1Project.graph);
  assert.deepEqual(v1Reopened.project.layout, v1Project.layout);

  const v2Project = projectOf(parseProject(legacyV2AssetProject(), planDefinitions));
  const v2Formal = migrateLegacyToFormal({ ...v2Project, fileVersion: 2 } as LegacyProjectLike);
  const v2Reopened = valueOf(parseFormalProject(JSON.stringify(v2Formal), planDefinitions));
  assert.deepEqual(v2Reopened.graph, v2Project.graph);
  assert.deepEqual(v2Reopened.project.nodeNames, { sample: '主素材' });
  assert.equal(v2Reopened.project.assets.length, 1);
  assert.equal(Object.keys(v2Reopened.project.sampleBindings).length, 1);

  const unbound = JSON.parse(JSON.stringify(v2Formal)) as { sampleBindings: Record<string, unknown> };
  unbound.sampleBindings = {};
  const unboundReopened = valueOf(parseFormalProject(JSON.stringify(unbound), planDefinitions));
  assert.equal(unboundReopened.project.graph.nodes.some(node => node.moduleId === 'anae.sample-player'), true);
  assert.equal(Object.keys(unboundReopened.project.sampleBindings).length, 0);

  const missing = JSON.parse(legacyV2AssetProject()) as { assets: unknown[] };
  missing.assets = [];
  const recovered = projectOf(parseProject(JSON.stringify(missing), planDefinitions));
  assert.equal(recovered.assets.length, 0);
  assert.equal(Object.keys(recovered.sampleBindings).length, 1);
});

test('subgraph definitions containing a sample node are rejected with definition, local node and call paths', () => {
  const raw = JSON.parse(readFileSync(TRIAL_FIXTURE, 'utf8')) as any;
  raw.subgraphDefinitions[0].parameters = raw.subgraphDefinitions[0].parameters.filter((parameter: any) => parameter.id !== 'pitchHz');
  raw.subgraphDefinitions[0].nodes = raw.subgraphDefinitions[0].nodes.map((node: any) => node.id === 'osc'
    ? { ...node, moduleId: 'anae.sample-player', parameters: { sampleId: 1 } }
    : node);
  for (const node of raw.graph.nodes) {
    if (node.moduleId.startsWith('anae.subgraph.')) delete node.parameters.pitchHz;
  }
  const migrated = migrateTrialToFormal(raw);
  assert.equal(migrated.ok, false);
  if (!migrated.ok) {
    assert.match(migrated.error.message, /anae\.subgraph\.energy-pulse@0\.1\.0/);
    assert.match(migrated.error.message, /local node osc/);
    assert.match(migrated.error.message, /call pulse-a/);
  }

  const v4 = {
    format: 'anae-project', fileVersion: 4,
    graph: raw.graph, layout: raw.layout, nodeNames: {}, sampleBindings: {}, assets: [],
    subgraphDefinitions: raw.subgraphDefinitions,
  };
  const parsed = parseFormalProject(JSON.stringify(v4), planDefinitions);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.error.code, 'INVALID_GRAPH');
    assert.match(parsed.error.message, /sample-player/);
  }
});

test('formal reader deeply rejects corrupt names, layout, bindings and assets', () => {
  const v2Project = projectOf(parseProject(legacyV2AssetProject(), planDefinitions));
  const base = migrateLegacyToFormal({ ...v2Project, fileVersion: 2 } as LegacyProjectLike);
  const parse = (mutate: (value: any) => void) => {
    const value = JSON.parse(JSON.stringify(base));
    mutate(value);
    return parseFormalProject(JSON.stringify(value), planDefinitions);
  };

  const numericName = parse(value => { value.nodeNames.sample = 42; });
  assert.equal(numericName.ok, false);
  if (!numericName.ok) assert.match(numericName.error.message, /名称无效/);

  const nullBinding = parse(value => { value.sampleBindings.sample = null; });
  assert.equal(nullBinding.ok, false);
  if (!nullBinding.ok) assert.match(nullBinding.error.message, /素材绑定无效/);

  const nullAsset = parse(value => { value.assets = [null]; });
  assert.equal(nullAsset.ok, false);
  if (!nullAsset.ok) assert.match(nullAsset.error.message, /工程素材结构无效/);

  const badLayout = parse(value => { value.layout.sample = { x: 'left', y: 10 }; });
  assert.equal(badLayout.ok, false);
  if (!badLayout.ok) assert.match(badLayout.error.message, /布局坐标无效|layout.*invalid/i);

  const unknownName = parse(value => { value.nodeNames.missing = '不存在'; });
  assert.equal(unknownName.ok, false);
  if (!unknownName.ok) assert.match(unknownName.error.message, /nodeNames\.missing/);

  const unknownLayout = parse(value => { value.layout.missing = { x: 1, y: 2 }; });
  assert.equal(unknownLayout.ok, false);
  if (!unknownLayout.ok) assert.match(unknownLayout.error.message, /layout\.missing/);

  const nonSampleBinding = parse(value => {
    value.sampleBindings.osc = value.sampleBindings.sample;
    delete value.sampleBindings.sample;
  });
  assert.equal(nonSampleBinding.ok, false);
  if (!nonSampleBinding.ok) assert.match(nonSampleBinding.error.message, /sample-player/);

  const danglingAsset = parse(value => { value.sampleBindings.sample.assetId = 'missing'; });
  assert.equal(danglingAsset.ok, false);
  if (!danglingAsset.ok) assert.match(danglingAsset.error.message, /does not reference an embedded asset/);

  const badBase64 = parse(value => { value.assets[0].bytes = '!!!'; });
  assert.equal(badBase64.ok, false);
  if (!badBase64.ok) assert.match(badBase64.error.message, /工程素材结构无效/);
});

test('formal reader rejects unknown versions and missing definitions', () => {
  const trialText = readFileSync(TRIAL_FIXTURE, 'utf8');
  const trial = valueOf(parseCandidateProject(trialText, planDefinitions));
  const formal = valueOf(migrateTrialToFormal(trial.source));

  const unknown = parseFormalProject(JSON.stringify({ ...formal, fileVersion: 5 }), planDefinitions);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.error.message, /Unsupported formal project file version: 5/);

  const missing = parseFormalProject(JSON.stringify({ ...formal, subgraphDefinitions: [] }), planDefinitions);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, 'UNKNOWN_MODULE');
});

test('formal graph types remain the public 0.2.0 SoundGraph', () => {
  const trialText = readFileSync(TRIAL_FIXTURE, 'utf8');
  const trial = valueOf(parseCandidateProject(trialText, planDefinitions));
  const formal = valueOf(migrateTrialToFormal(trial.source));
  const graph: SoundGraph = formal.graph;
  assert.equal(graph.schemaVersion, '0.2.0');
  assert.equal('format' in graph, false);
});