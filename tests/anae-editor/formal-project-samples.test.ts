import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SubgraphDefinition } from '../../packages/soundgraph/src/subgraph.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import {
  definitionSampleAssetIds, parseFormalProject, resolveFormalProjectSampleUsage, serializeFormalProject,
} from '../../apps/anae-editor/src/formal-project.ts';
import type { SampleAsset } from '../../apps/anae-editor/src/samples.ts';

const layer = [{ id: 'main', name: 'Main', locked: false }];
const assetId = (suffix: string) => suffix.repeat(64).slice(0, 64);

function sampleAsset(handle: number, id: string, channels = 1): SampleAsset {
  return {
    handle,
    assetId: id,
    name: `hit-${handle}.wav`,
    mimeType: 'audio/wav',
    bytes: new Uint8Array(64).buffer,
    sampleRate: 48000,
    durationSeconds: 0.25,
    channels: Array.from({ length: channels }, () => new Float32Array(64)),
  };
}

function graphOf(nodes: unknown[]): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'm2r13c-formal', revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph['nodes'], connections: [], timeline: [], output: null,
  } as SoundGraph;
}

const samplePlayerNode = (id: string) => ({
  id, moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 },
});

const innerDefinition: SubgraphDefinition = {
  schemaVersion: '0.3.0', id: 'anae.subgraph.m2r13c-inner', version: '0.1.0',
  description: 'Inner definition with an internal sample slot',
  inputs: [], outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'hit', portId: 'audioOut' } }],
  parameters: [],
  samples: [{ localNodeId: 'hit', assetId: assetId('a') }],
  nodes: [{ ...samplePlayerNode('hit'), layerId: 'local' }],
  connections: [],
};

const outerDefinition: SubgraphDefinition = {
  schemaVersion: '0.2.0', id: 'anae.subgraph.m2r13c-outer', version: '0.1.0',
  description: 'Outer definition wrapping the inner one',
  inputs: [], outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'inner', portId: 'audioOut' } }],
  parameters: [],
  nodes: [{ id: 'inner', moduleId: innerDefinition.id, moduleVersion: innerDefinition.version, layerId: 'local', parameters: {} }],
  connections: [],
};

function formalProject(nodes: unknown[], definitions: SubgraphDefinition[] = [], bindings: Record<string, unknown> = {}) {
  return {
    format: 'anae-project', fileVersion: 4, graph: graphOf(nodes),
    layout: {}, nodeNames: {}, sampleBindings: bindings, assets: [], subgraphDefinitions: definitions,
  } as never;
}

test('formal project sample usage is resolved from the file bytes only', () => {
  const missingId = assetId('a');
  const project = formalProject([samplePlayerNode('hit')], [innerDefinition]);
  const cold = resolveFormalProjectSampleUsage(project as never, new Map());
  assert.deepEqual(cold.missingInternalSamples, [missingId]);
  assert.equal(cold.trialSampleAssets.size, 0);
  // A warm session that has other material available cannot change the result:
  // the helper never receives or consults the session cache.
  const other = sampleAsset(9, assetId('b'));
  const warm = resolveFormalProjectSampleUsage(project as never, new Map([[other.assetId, other]]));
  assert.deepEqual(warm.missingInternalSamples, [missingId]);
  assert.equal(warm.trialSampleAssets.size, 0);

  const asset = sampleAsset(4, missingId);
  const hydrated = resolveFormalProjectSampleUsage(project as never, new Map([[missingId, asset]]));
  assert.deepEqual(hydrated.missingInternalSamples, []);
  assert.equal(hydrated.trialSampleAssets.get(missingId), asset);
});

test('host sample bindings also stay inside the formal file', () => {
  const id = assetId('c');
  const project = formalProject([samplePlayerNode('hit')], [], {
    hit: { assetId: id, name: 'hit.wav', sampleRate: 48000, durationSeconds: 0.25, channels: 1 },
  });
  const missing = resolveFormalProjectSampleUsage(project as never, new Map());
  assert.match(missing.missingBinding ?? '', /hit\.wav/);
  assert.equal(missing.bindings.size, 0);

  const asset = sampleAsset(7, id, 2);
  const resolved = resolveFormalProjectSampleUsage(project as never, new Map([[id, asset]]));
  assert.equal(resolved.missingBinding, undefined);
  assert.equal(resolved.bindings.get('hit'), asset);
  assert.equal(resolved.resolvedBindings.hit?.assetId, id);
  assert.equal(resolved.resolvedBindings.hit?.channels, 2);
  assert.equal(resolved.nodes.find((node) => node.id === 'hit')?.parameters.sampleId, 7);
});

test('nested definition sample dependencies are collected for transfer', () => {
  const id = assetId('a');
  const project = formalProject([{ id: 'call', moduleId: outerDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} }], [innerDefinition, outerDefinition]);
  assert.deepEqual(definitionSampleAssetIds([innerDefinition, outerDefinition]), [id], JSON.stringify(definitionSampleAssetIds([innerDefinition, outerDefinition])));
  const asset = sampleAsset(3, id);
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([[id, asset]]));
  assert.equal(usage.trialSampleAssets.get(id), asset);
  assert.deepEqual(usage.remappedDefinitions.map((definition) => definition.id), [innerDefinition.id, outerDefinition.id]);

  // The saved v4 wrapper embeds the material and reopens to the same usage.
  const saved = serializeFormalProject({
    ...(project as never as Record<string, unknown>),
    assets: [{ assetId: id, name: 'hit.wav', mimeType: 'audio/wav', bytes: 'AAAA' }],
  } as never);
  const reopened = parseFormalProject(saved, baseNodeDefinitions());
  assert.equal(reopened.ok, true, reopened.ok ? '' : reopened.error.message);
  if (reopened.ok) {
    assert.deepEqual(definitionSampleAssetIds(reopened.value.project.subgraphDefinitions), [id], JSON.stringify(reopened.value.project.subgraphDefinitions));
  }
});

test('multiple assets and stereo layouts keep their own identities', () => {
  const mono = sampleAsset(1, assetId('e'), 1);
  const stereo = sampleAsset(2, assetId('f'), 2);
  const project = formalProject([samplePlayerNode('hit')], [], {
    hit: { assetId: stereo.assetId, name: 'stereo.wav', sampleRate: 48000, durationSeconds: 0.5, channels: 2 },
  });
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([
    [mono.assetId, mono], [stereo.assetId, stereo],
  ]));
  assert.equal(usage.bindings.get('hit'), stereo);
  assert.equal(usage.resolvedBindings.hit?.channels, 2);
  assert.notEqual(mono.assetId, stereo.assetId);
  assert.equal(usage.trialSampleAssets.size, 0);
});

test('the 16 MB project asset boundary is enforced when reading a v4 file', () => {
  const limit = 16 * 1024 * 1024;
  const exactly = (base64Length: number, padding: number) => `${'A'.repeat(base64Length - padding)}${'='.repeat(padding)}`;
  const base64ForBytes = (bytes: number) => {
    const padding = (3 - (bytes % 3)) % 3;
    return exactly((bytes + padding) / 3 * 4, padding);
  };
  const projectText = (assetBytes: string) => JSON.stringify({
    format: 'anae-project', fileVersion: 4,
    graph: graphOf([]), layout: {}, nodeNames: {}, sampleBindings: {},
    assets: [{ assetId: assetId('9'), name: 'big.wav', mimeType: 'audio/wav', bytes: assetBytes }],
    subgraphDefinitions: [],
  });
  const atLimit = parseFormalProject(projectText(base64ForBytes(limit)), baseNodeDefinitions());
  assert.equal(atLimit.ok, true, atLimit.ok ? '' : atLimit.error.message);
  const overLimit = parseFormalProject(projectText(base64ForBytes(limit + 1)), baseNodeDefinitions());
  assert.equal(overLimit.ok, false);
  if (!overLimit.ok) assert.match(overLimit.error.message, /16 MB/);
});

const aliasId = 'local-1234567890abcdef';

function aliasInnerDefinition(slotId: string): SubgraphDefinition {
  return {
    ...innerDefinition,
    samples: [{ localNodeId: 'hit', assetId: slotId }],
  } as SubgraphDefinition;
}

test('an embedded alias id still resolves to the verified content asset', () => {
  const contentId = assetId('a');
  const asset = sampleAsset(11, contentId);
  const aliasInner = aliasInnerDefinition(aliasId);
  const project = formalProject(
    [{ id: 'call', moduleId: outerDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} }],
    [aliasInner, outerDefinition],
  );
  // loadProjectAssets keys the map by the declared id the file used.
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([[aliasId, asset]]));
  assert.deepEqual(usage.missingInternalSamples, []);
  assert.equal(usage.trialSampleAssets.get(contentId), asset);
  assert.deepEqual(definitionSampleAssetIds(usage.remappedDefinitions), [contentId]);
});

test('one content shared by several declared ids resolves once', () => {
  const contentId = assetId('a');
  const asset = sampleAsset(12, contentId);
  const innerA = { ...aliasInnerDefinition('local-aaaaaaaaaaaaaaaa'), id: 'anae.subgraph.m2r13c-inner-a' } as SubgraphDefinition;
  const innerB = { ...aliasInnerDefinition('local-bbbbbbbbbbbbbbbb'), id: 'anae.subgraph.m2r13c-inner-b' } as SubgraphDefinition;
  const project = formalProject([], [innerA, innerB]);
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([
    ['local-aaaaaaaaaaaaaaaa', asset], ['local-bbbbbbbbbbbbbbbb', asset],
  ]));
  assert.deepEqual(usage.missingInternalSamples, []);
  assert.equal(usage.trialSampleAssets.size, 1);
  assert.equal(usage.trialSampleAssets.get(contentId), asset);
  assert.deepEqual(definitionSampleAssetIds(usage.remappedDefinitions), [contentId]);
});

test('nested definitions and old v4 host bindings remap declared ids to content ids', () => {
  const contentId = assetId('a');
  const asset = sampleAsset(13, contentId);
  const aliasInner = aliasInnerDefinition(aliasId);
  const nestedProject = formalProject(
    [{ id: 'call', moduleId: outerDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} }],
    [aliasInner, outerDefinition],
  );
  const nestedUsage = resolveFormalProjectSampleUsage(nestedProject as never, new Map([[aliasId, asset]]));
  assert.deepEqual(nestedUsage.missingInternalSamples, []);
  assert.equal(nestedUsage.trialSampleAssets.get(contentId), asset);

  const hostProject = formalProject([samplePlayerNode('hit')], [], {
    hit: { assetId: aliasId, name: 'hit.wav', sampleRate: 48000, durationSeconds: 0.25, channels: 1 },
  });
  const hostUsage = resolveFormalProjectSampleUsage(hostProject as never, new Map([[aliasId, asset]]));
  assert.equal(hostUsage.missingBinding, undefined);
  assert.equal(hostUsage.bindings.get('hit'), asset);
  assert.equal(hostUsage.resolvedBindings.hit?.assetId, contentId);
});

test('a content id slot still resolves when the file declared an alias', () => {
  const contentId = assetId('a');
  const asset = sampleAsset(14, contentId);
  const contentInner = aliasInnerDefinition(contentId);
  const project = formalProject([], [contentInner]);
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([[aliasId, asset]]));
  assert.deepEqual(usage.missingInternalSamples, []);
  assert.equal(usage.trialSampleAssets.get(contentId), asset);
});

test('a truly missing alias stays missing in a warm session', () => {
  const unrelated = sampleAsset(15, assetId('b'));
  const project = formalProject([], [aliasInnerDefinition(aliasId)]);
  const usage = resolveFormalProjectSampleUsage(project as never, new Map([[unrelated.assetId, unrelated]]));
  assert.deepEqual(usage.missingInternalSamples, [aliasId]);
  assert.equal(usage.trialSampleAssets.size, 0);
});


test('nested sample slots preserve the original asset when its content id is another file alias', () => {
  const sampleA = sampleAsset(21, assetId('a'));
  const sampleB = sampleAsset(22, assetId('b'));
  const definitions = [aliasInnerDefinition(aliasId), outerDefinition];
  const project = formalProject([
    { id: 'nested', moduleId: outerDefinition.id, moduleVersion: outerDefinition.version, layerId: 'main', parameters: {} },
    samplePlayerNode('host'),
  ], definitions, { host: { assetId: sampleA.assetId, name: 'Other sample.wav' } });
  const declared = [[aliasId, sampleA], [sampleA.assetId, sampleB]] as const;

  for (const entries of [declared, [...declared].reverse()]) {
    const usage = resolveFormalProjectSampleUsage(project, new Map(entries));
    assert.deepEqual(usage.missingInternalSamples, []);
    assert.equal(usage.missingBinding, undefined);
    assert.deepEqual(definitionSampleAssetIds(usage.remappedDefinitions), [sampleA.assetId]);
    assert.deepEqual(usage.trialSampleAssets, new Map([[sampleA.assetId, sampleA]]));
    assert.equal(usage.bindings.get('host'), sampleB);
    assert.equal(usage.resolvedBindings.host?.assetId, sampleB.assetId);
    assert.equal(usage.nodes.find(node => node.id === 'host')?.parameters.sampleId, sampleB.handle);
    assert.deepEqual(definitionSampleAssetIds(definitions), [aliasId]);
  }
});
