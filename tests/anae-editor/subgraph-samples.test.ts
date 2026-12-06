import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  subgraphSampleHandleKey, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphDefinitionV2, type SubgraphDefinitionV3,
} from '../../packages/soundgraph/src/index.ts';
import {
  parseCandidateProject, parseDefinitionValue, serializeCandidateProject,
} from '../../apps/anae-editor/src/subgraph-project.ts';
import {
  definitionSampleAssetIds, parseFormalProject, remapDefinitionSampleAssets, serializeFormalProject,
} from '../../apps/anae-editor/src/formal-project.ts';
import {
  currentTrialSampleAssets, openTrialEngine, baseNodeDefinitions, analyzeDuration,
} from '../../apps/anae-editor/src/engine.ts';
import {
  clearSamples, findSampleByAssetId, loadProjectAssets, sampleCount, type SampleAsset,
} from '../../apps/anae-editor/src/samples.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SAMPLE_RATE = 48000;

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Deterministic 16-bit PCM mono WAV, used as project material. */
function makeWav(seconds = 0.1, frequency = 440, amplitude = 8000): {
  readonly bytes: Uint8Array; readonly base64: string; readonly assetId: string;
} {
  const frames = Math.round(seconds * SAMPLE_RATE);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(frames * 2, 40);
  for (let index = 0; index < frames; index += 1) {
    buffer.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * index / SAMPLE_RATE) * amplitude), 44 + index * 2);
  }
  const bytes = new Uint8Array(buffer);
  return { bytes, base64: buffer.toString('base64'), assetId: sha256(bytes) };
}

function decodedChannels(wav: ReturnType<typeof makeWav>): Float32Array[] {
  const frames = Math.round(0.1 * SAMPLE_RATE);
  void frames;
  const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
  const dataBytes = view.getUint32(40, true);
  const count = dataBytes / 2;
  const channel = new Float32Array(count);
  for (let index = 0; index < count; index += 1) channel[index] = view.getInt16(44 + index * 2, true) / 32768;
  return [channel];
}

function sampleAssetOf(wav: ReturnType<typeof makeWav>, handle: number, assetId = wav.assetId): SampleAsset {
  const channels = decodedChannels(wav);
  return {
    handle, assetId, name: 'hit.wav', mimeType: 'audio/wav',
    bytes: wav.bytes.buffer.slice(wav.bytes.byteOffset, wav.bytes.byteOffset + wav.bytes.byteLength) as ArrayBuffer,
    sampleRate: SAMPLE_RATE,
    durationSeconds: channels[0]!.length / SAMPLE_RATE,
    channels,
  };
}

const impactId = 'anae.subgraph.m2r13-impact';
const impactVersion = '0.3.0';
const localHit = 'hit';

function impactDefinition(assetId?: string): SubgraphDefinitionV3 {
  return {
    schemaVersion: '0.3.0',
    id: impactId,
    version: impactVersion,
    description: 'Internal sample player feeding a gain, with one public level parameter',
    inputs: [],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } }],
    parameters: [{
      id: 'level', description: 'Output level', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: 'gain', parameterId: 'gain' }],
    }],
    nodes: [
      { id: localHit, moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'local', parameters: {} },
      { id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } },
    ],
    connections: [{
      id: 'hit-gain', from: { nodeId: localHit, portId: 'audioOut' }, to: { nodeId: 'gain', portId: 'audioIn' },
    }],
    samples: [{ localNodeId: localHit, ...(assetId === undefined ? {} : { assetId }), name: 'hit.wav' }],
  };
}

function passthroughDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: '0.2.0',
    id: 'anae.subgraph.m2r13-passthrough',
    version: '0.1.0',
    description: 'Plain 0.2.0 gain wrapper used beside a 0.3.0 sample definition',
    inputs: [{ id: 'audioIn', kind: 'audio', targets: [{ nodeId: 'gain', portId: 'audioIn' }] }],
    outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'gain', portId: 'audioOut' } }],
    parameters: [{
      id: 'level', description: 'Level', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: 'gain', parameterId: 'gain' }],
    }],
    nodes: [{ id: 'gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.5 } }],
    connections: [],
  };
}

const layer = [{ id: 'main', name: 'Main', locked: false }];

function graphOf(graphId: string, nodes: unknown[], connections: unknown[], output: { nodeId: string; portId: string } | null): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42, layers: layer,
    nodes: nodes as SoundGraph['nodes'], connections: connections as SoundGraph['connections'],
    timeline: [], output,
  } as SoundGraph;
}

function callNode(id: string, definition: { id: string; version: string }, parameters: Record<string, number>): unknown {
  return { id, moduleId: definition.id, moduleVersion: definition.version, layerId: 'main', parameters };
}

function link(id: string, from: string, fromPort: string, to: string, toPort: string): unknown {
  return { id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } };
}

/** Two sibling calls of the same definition; a mixer and the host output. */
function twoCallGraph(): SoundGraph {
  return graphOf('m2r13-two-calls', [
    callNode('a', impactDefinition(), { level: 0.25 }),
    callNode('b', impactDefinition(), { level: 1 }),
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('a-mix', 'a', 'audioOut', 'mix', 'in1'),
    link('b-mix', 'b', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' });
}

function singleCallGraph(callId: string, level: number): SoundGraph {
  return graphOf('m2r13-single', [callNode(callId, impactDefinition(), { level })], [], { nodeId: callId, portId: 'audioOut' });
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function failureOf<T>(result: Result<T>): { code: string; message: string } {
  if (result.ok) assert.fail('expected a failure result');
  return result.error;
}

// ---------------------------------------------------------------------------
// Fake Web Audio context: records buffer sources, copied sample data and gain
// schedules, so an offline render can be inspected without a browser.
// ---------------------------------------------------------------------------

class FakeParam {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() { this.connections.length = 0; }
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeGain extends FakeNode { readonly gain = new FakeParam(); }
class FakeOscillator extends FakeNode {
  type = 'sine';
  readonly frequency = new FakeParam();
}
class FakeAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly channels: Float32Array[];
  get duration(): number { return this.length / this.sampleRate; }
  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  copyToChannel(data: Float32Array, index: number) { this.channels[index]!.set(data.subarray(0, this.length)); }
  getChannelData(index: number) { return this.channels[index]!; }
}
class FakeSource extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
  started = false;
  stopped = false;
  start(_time?: number) { this.started = true; }
  stop(_time?: number) { this.stopped = true; }
}
function decodeWavBytes(bytes: ArrayBuffer): FakeAudioBuffer {
  const view = new DataView(bytes);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const dataBytes = view.getUint32(40, true);
  const frames = dataBytes / 2 / channels;
  const buffer = new FakeAudioBuffer(channels, frames, sampleRate);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      buffer.channels[channel]![frame] = view.getInt16(44 + (frame * channels + channel) * 2, true) / 32768;
    }
  }
  return buffer;
}
class FakeOfflineContext {
  static created: FakeOfflineContext[] = [];
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly buffers: FakeAudioBuffer[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  readonly channelCount: number;
  constructor(channels: number, frames: number, sampleRate: number) {
    this.channelCount = channels;
    this.frames = frames;
    this.sampleRate = sampleRate;
    FakeOfflineContext.created.push(this);
  }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createOscillator() { const node = new FakeOscillator(); return node; }
  createBufferSource() { const node = new FakeSource(); this.sources.push(node); return node; }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const buffer = new FakeAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  async startRendering() { return new FakeAudioBuffer(this.channelCount, this.frames, this.sampleRate); }
  async decodeAudioData(bytes: ArrayBuffer) { return decodeWavBytes(bytes); }
}

async function withFakeAudio<T>(body: () => Promise<T>): Promise<T> {
  const original = globalThis.OfflineAudioContext;
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = FakeOfflineContext as unknown;
  try {
    return await body();
  } finally {
    (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = original;
    FakeOfflineContext.created.length = 0;
  }
}

/** Render one author graph through the opened trial engine and return its context. */
async function renderTrial(
  opened: { render: (request: { graph: SoundGraph; durationSeconds: number; sampleRateHz: number; channels: 1 | 2 }) => Promise<Result<unknown>> },
  graph: SoundGraph,
): Promise<{ context: FakeOfflineContext; result: Result<unknown> }> {
  const before = FakeOfflineContext.created.length;
  const result = await opened.render({ graph, durationSeconds: 0.2, sampleRateHz: 48000, channels: 2 });
  const created = FakeOfflineContext.created.slice(before);
  const context = created.at(-1);
  assert.ok(context, 'render created an offline context');
  return { context: context!, result };
}

function expandedSampleNodes(graph: SoundGraph): Array<{ id: string; sampleId: number }> {
  return graph.nodes
    .filter(node => node.moduleId === 'anae.sample-player')
    .map(node => ({ id: node.id, sampleId: node.parameters.sampleId ?? Number.NaN }));
}

function gainLevels(context: FakeOfflineContext): number[] {
  return context.gains
    .map(gain => gain.gain.events.filter(event => event.kind === 'set').map(event => event.value))
    .filter(values => values.length > 0)
    .flat()
    .sort((left, right) => left - right);
}

// ---------------------------------------------------------------------------
// Definition model and validation
// ---------------------------------------------------------------------------

test('a 0.3.0 definition declares internal sample slots and validates', () => {
  const definition = impactDefinition('a'.repeat(64));
  assert.equal(validateSubgraphDefinition(definition, planDefinitions).ok, true);
  const topLevel = validateSubgraphDefinition(definition, planDefinitions);
  assert.deepEqual(topLevel, { ok: true, value: undefined });

  const unbound = impactDefinition();
  assert.equal(validateSubgraphDefinition(unbound, planDefinitions).ok, true);
  assert.equal(unbound.samples?.[0]?.assetId, undefined);
});

test('sample slots are validated: missing, dangling, duplicated and non-sample entries are located', () => {
  const missingEntry: SubgraphDefinitionV3 = { ...impactDefinition('a'.repeat(64)), samples: [] };
  const missing = validateSubgraphDefinition(missingEntry, planDefinitions);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.error.code, 'INVALID_GRAPH');
    assert.match(missing.error.message, /local sample-player node hit has no samples entry/);
  }

  const dangling: SubgraphDefinitionV3 = {
    ...impactDefinition('a'.repeat(64)),
    samples: [{ localNodeId: 'ghost', assetId: 'b'.repeat(64) }],
  };
  const danglingResult = validateSubgraphDefinition(dangling, planDefinitions);
  assert.equal(danglingResult.ok, false);
  if (!danglingResult.ok) assert.match(danglingResult.error.message, /references missing local node ghost/);

  const nonSample: SubgraphDefinitionV3 = {
    ...impactDefinition('a'.repeat(64)),
    samples: [
      { localNodeId: localHit, assetId: 'a'.repeat(64) },
      { localNodeId: 'gain', assetId: 'b'.repeat(64) },
    ],
  };
  const nonSampleResult = validateSubgraphDefinition(nonSample, planDefinitions);
  assert.equal(nonSampleResult.ok, false);
  if (!nonSampleResult.ok) assert.match(nonSampleResult.error.message, /not an anae.sample-player/);

  const duplicated: SubgraphDefinitionV3 = {
    ...impactDefinition('a'.repeat(64)),
    samples: [
      { localNodeId: localHit, assetId: 'a'.repeat(64) },
      { localNodeId: localHit, assetId: 'b'.repeat(64) },
    ],
  };
  const duplicateResult = validateSubgraphDefinition(duplicated, planDefinitions);
  assert.equal(duplicateResult.ok, false);
  if (!duplicateResult.ok) assert.match(duplicateResult.error.message, /declares samples for node hit twice/);
});

test('an invalid content identity is rejected with the slot path', () => {
  const definition = impactDefinition('not-a-content-id');
  const result = validateSubgraphDefinition(definition, planDefinitions);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INVALID_SCHEMA');
    assert.match(result.error.message, /samples\[0\]\.assetId/);
  }
  const parsed = parseDefinitionValue(JSON.parse(JSON.stringify(definition)));
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.match(parsed.error.message, /assetId is not a content identity/);
});

test('legacy definition versions still reject sample nodes with an upgrade hint', () => {
  const legacy: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0', id: 'anae.subgraph.m2r13-legacy-sample', version: '0.1.0',
    description: 'legacy', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: 'hit', portId: 'audioOut' } }],
    parameters: [], connections: [],
    nodes: [{ id: 'hit', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'local', parameters: {} }],
  };
  const result = validateSubgraphDefinition(legacy, planDefinitions);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INVALID_GRAPH');
    assert.match(result.error.message, /cannot carry internal sample bindings/);
    assert.match(result.error.message, /0\.3\.0/);
  }
  // The candidate reader also refuses a 0.2.0 definition that tries to carry slots.
  const parsed = parseDefinitionValue({ ...legacy, samples: [{ localNodeId: 'hit' }] });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.match(parsed.error.message, /requires schemaVersion 0\.3\.0/);
});

// ---------------------------------------------------------------------------
// Expansion: handle injection, diagnostics and two-instance isolation
// ---------------------------------------------------------------------------

function handlesFor(asset: SampleAsset, definition: SubgraphDefinitionV3 = impactDefinition(asset.assetId)): Map<string, number> {
  return new Map([[subgraphSampleHandleKey(definition.id, definition.version, localHit), asset.handle]]);
}

test('the v3 trial candidate cannot save a definition with internal samples', () => {
  const wav = makeWav();
  const definition = impactDefinition(wav.assetId);
  const serialized = serializeCandidateProject(twoCallGraph(), {}, [definition]);
  assert.equal(serialized.ok, false);
  if (!serialized.ok) {
    assert.equal(serialized.error.code, 'INVALID_SCHEMA');
    assert.match(serialized.error.message, /cannot carry asset bytes/);
  }
});

test('two calls of one definition expand to independent sample nodes sharing one handle', async () => {
  const wav = makeWav();
  const asset = sampleAssetOf(wav, 3);
  const definition = impactDefinition(asset.assetId);
  await withFakeAudio(async () => {
    const opened = valueOf(openTrialEngine(twoCallGraph(), [definition], new Map(), new Map([[asset.assetId, asset]])));
    const rendered = await renderTrial(opened, twoCallGraph());
    assert.equal(rendered.result.ok, true);
    assert.equal(currentTrialSampleAssets().size, 1);
    const sources = rendered.context.sources;
    assert.equal(sources.length, 2, 'each instance owns its own buffer source');
    assert.notEqual(sources[0], sources[1]);
    for (const source of sources) {
      assert.equal(source.started, true);
      assert.equal(source.stopped, true);
      const buffer = source.buffer!;
      assert.equal(buffer.numberOfChannels, asset.channels.length);
      assert.equal(buffer.length, asset.channels[0]!.length);
      assert.equal(buffer.sampleRate, SAMPLE_RATE);
      // The decoded PCM is copied into a per-render buffer, not shared by reference.
      assert.equal(buffer.channels[0]![10], asset.channels[0]![10]);
    }
    // The two public levels reach the two internal gains independently.
    const levels = gainLevels(rendered.context);
    assert.ok(levels.includes(0.25), `expected gain 0.25 in ${JSON.stringify(levels)}`);
    assert.ok(levels.includes(1), `expected gain 1 in ${JSON.stringify(levels)}`);
  });
});

test('the expanded sample nodes carry distinct ids, one handle and the two instance paths', async () => {
  const wav = makeWav();
  const asset = sampleAssetOf(wav, 5);
  const definition = impactDefinition(asset.assetId);
  const host = twoCallGraph();
  const { expandSubgraphsWithSources } = await import('../../packages/soundgraph/src/index.ts');
  const expansion = valueOf(expandSubgraphsWithSources(host, [definition], planDefinitions, {
    sampleHandles: handlesFor(asset),
    requireInputsConnected: false,
  }));
  const sampleNodes = expandedSampleNodes(expansion.graph);
  assert.equal(sampleNodes.length, 2);
  assert.notEqual(sampleNodes[0]!.id, sampleNodes[1]!.id);
  assert.deepEqual(sampleNodes.map(node => node.sampleId), [5, 5]);
  const sampleSources = expansion.sources.filter(source => source.sample !== undefined);
  assert.equal(sampleSources.length, 2);
  assert.deepEqual(sampleSources.map(source => source.instancePath), [['a'], ['b']]);
  assert.deepEqual(sampleSources.map(source => source.definitionId), [impactId, impactId]);
  assert.deepEqual(sampleSources.map(source => source.localNodeId), [localHit, localHit]);
  assert.deepEqual(sampleSources.map(source => source.sample), [
    { assetId: asset.assetId, name: 'hit.wav', handle: 5 },
    { assetId: asset.assetId, name: 'hit.wav', handle: 5 },
  ]);
});

test('execution preparation reports missing and unbound sample slots with definition, path and local node', async () => {
  const { expandSubgraphs } = await import('../../packages/soundgraph/src/index.ts');
  const wav = makeWav();
  const asset = sampleAssetOf(wav, 9);
  const definition = impactDefinition(asset.assetId);
  const host = twoCallGraph();

  const missing = failureOf(expandSubgraphs(host, [definition], planDefinitions));
  assert.equal(missing.code, 'INVALID_GRAPH');
  assert.match(missing.message, /call a internal sample node hit/);
  assert.match(missing.message, new RegExp(`${impactId.replace(/\./g, '\\.')}@0\\.3\\.0`));
  assert.match(missing.message, /instance path a/);
  assert.match(missing.message, new RegExp(asset.assetId));
  assert.match(missing.message, /not available in this session/);

  // An authoring read keeps the project openable: no handle is injected, no error.
  const authoring = valueOf(expandSubgraphs(host, [definition], planDefinitions, { requireSamplesBound: false }));
  assert.deepEqual(expandedSampleNodes(authoring).map(node => Number.isNaN(node.sampleId)), [true, true]);

  const unbound = impactDefinition();
  const unboundResult = failureOf(expandSubgraphs(host, [unbound], planDefinitions, { sampleHandles: handlesFor(asset) }));
  assert.match(unboundResult.message, /has no asset binding/);
});

test('a legacy reader-facing v4 project with 0.3.0 definitions reopens and re-renders identically in a clean session', async () => {
  const wav = makeWav();
  const assetId = wav.assetId;
  const definition = impactDefinition(assetId);
  const host = twoCallGraph();
  const project = {
    format: 'anae-project', fileVersion: 4, graph: host, layout: {}, nodeNames: {},
    sampleBindings: {},
    assets: [{ assetId, name: 'hit.wav', mimeType: 'audio/wav', bytes: wav.base64 }],
    subgraphDefinitions: [definition],
  };
  const text = JSON.stringify(project, null, 2);
  const sourceHash = sha256(text);
  assert.equal(sampleCount(), 0);

  await withFakeAudio(async () => {
    clearSamples();
    const parsed = valueOf(parseFormalProject(text, planDefinitions));
    assert.equal(parsed.project.subgraphDefinitions[0]!.schemaVersion, '0.3.0');
    assert.deepEqual(definitionSampleAssetIds(parsed.project.subgraphDefinitions), [assetId]);

    const open = async (projectText: string) => {
      const parsedText = valueOf(parseFormalProject(projectText, planDefinitions));
      const embedded = (parsedText.project.assets as readonly { assetId: string; name: string; mimeType: string; bytes: string }[])
        .map(entry => {
          const binary = Buffer.from(entry.bytes, 'base64');
          return {
            assetId: entry.assetId, name: entry.name, mimeType: entry.mimeType,
            bytes: binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength),
          };
        });
      const loaded = await loadProjectAssets(embedded, { verifyAssetId: false });
      if (!loaded.ok) assert.fail(loaded.error);
      const resolved = new Map(loaded.resolved);
      const definitions = remapDefinitionSampleAssets(parsedText.project.subgraphDefinitions, resolved);
      const sampleAssets = new Map<string, SampleAsset>();
      for (const id of definitionSampleAssetIds(definitions)) {
        const asset = resolved.get(id) ?? findSampleByAssetId(id);
        if (asset !== undefined) sampleAssets.set(asset.assetId, asset);
      }
      const opened = valueOf(openTrialEngine(parsedText.project.graph, definitions, new Map(), sampleAssets));
      const rendered = await renderTrial(opened, parsedText.project.graph);
      assert.equal(rendered.result.ok, true);
      return { parsed: parsedText, rendered };
    };

    const hot = await open(text);
    assert.equal(hot.rendered.context.sources.length, 2);
    const expectedChannels = decodedChannels(wav);
    const hotData = hot.rendered.context.sources.map(source => Array.from(source.buffer!.channels[0]!));
    assert.deepEqual(hotData[0], Array.from(expectedChannels[0]!));
    assert.deepEqual(hotData[1], Array.from(expectedChannels[0]!));
    const duration = valueOf(analyzeDuration(host));
    assert.equal(duration.kind, 'finite');
    assert.ok(Math.abs((duration as { seconds: number }).seconds - 0.1) < 1e-6);

    clearSamples();
    assert.equal(sampleCount(), 0);
    const cold = await open(text);
    assert.equal(cold.rendered.context.sources.length, 2);
    const coldData = cold.rendered.context.sources.map(source => Array.from(source.buffer!.channels[0]!));
    assert.deepEqual(coldData, hotData);
    assert.equal(sha256(text), sourceHash, 'reading and rendering never rewrites the source project');
  });
});

test('mixed 0.2.0 and 0.3.0 definitions survive a v4 save and reopen with versions unchanged', async () => {
  const wav = makeWav();
  const assetId = wav.assetId;
  const plain = passthroughDefinition();
  const sample = impactDefinition(assetId);
  const host = graphOf('m2r13-mixed', [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 220 } },
    callNode('plain', plain, { level: 0.6 }),
    callNode('sample-call', sample, { level: 0.5 }),
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
  ], [
    link('osc-plain', 'osc', 'audioOut', 'plain', 'audioIn'),
    link('plain-mix', 'plain', 'audioOut', 'mix', 'in1'),
    link('sample-mix', 'sample-call', 'audioOut', 'mix', 'in2'),
  ], { nodeId: 'mix', portId: 'audioOut' });

  await withFakeAudio(async () => {
    const asset = sampleAssetOf(wav, 2);
    const project = {
      format: 'anae-project', fileVersion: 4, graph: host, layout: {}, nodeNames: {},
      sampleBindings: {}, assets: [{ assetId, name: 'hit.wav', mimeType: 'audio/wav', bytes: wav.base64 }],
      subgraphDefinitions: [plain, sample],
    };
    const text = JSON.stringify(project, null, 2);
    const first = valueOf(parseFormalProject(text, planDefinitions));
    assert.deepEqual(first.project.subgraphDefinitions.map(item => `${item.id}@${item.version}`), [
      `${plain.id}@${plain.version}`, `${sample.id}@${sample.version}`,
    ]);
    assert.deepEqual(first.project.subgraphDefinitions.map(item => item.schemaVersion), ['0.2.0', '0.3.0']);

    const saved = serializeFormalProject({
      ...first.project,
      graph: first.project.graph,
      assets: [{ assetId, name: 'hit.wav', mimeType: 'audio/wav', bytes: wav.base64 }],
    } as never);
    const reopened = valueOf(parseFormalProject(saved, planDefinitions));
    assert.deepEqual(reopened.project.subgraphDefinitions.map(item => `${item.id}@${item.version}`), [
      `${plain.id}@${plain.version}`, `${sample.id}@${sample.version}`,
    ]);
    const sampleAssets = new Map([[asset.assetId, asset]]);
    const opened = valueOf(openTrialEngine(reopened.project.graph, reopened.project.subgraphDefinitions, new Map(), sampleAssets));
    const rendered = await renderTrial(opened, reopened.project.graph);
    assert.equal(rendered.result.ok, true, rendered.result.ok ? '' : JSON.stringify(rendered.result.error));
    assert.equal(rendered.context.sources.length, 1, 'the 0.3.0 sample instance still plays after reopen');
  });
});

test('a top-level v4 sample project still opens and renders its embedded material', async () => {
  const wav = makeWav();
  const other = makeWav(0.05, 660, 4000);
  const assetId = wav.assetId;
  const graph = graphOf('m2r13-top-level-v4', [
    { id: 'hit', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } },
  ], [], { nodeId: 'hit', portId: 'audioOut' });
  const project = {
    format: 'anae-project', fileVersion: 4, graph, layout: {}, nodeNames: {},
    sampleBindings: {
      hit: { assetId, name: 'hit.wav', sampleRate: SAMPLE_RATE, durationSeconds: 0.1, channels: 1 },
    },
    assets: [{ assetId, name: 'hit.wav', mimeType: 'audio/wav', bytes: wav.base64 }],
    subgraphDefinitions: [],
  };
  await withFakeAudio(async () => {
    const parsed = valueOf(parseFormalProject(JSON.stringify(project), planDefinitions));
    const loaded = await loadProjectAssets([{
      assetId,
      name: 'hit.wav',
      mimeType: 'audio/wav',
      bytes: wav.bytes.buffer.slice(wav.bytes.byteOffset, wav.bytes.byteOffset + wav.bytes.byteLength) as ArrayBuffer,
    }], { verifyAssetId: false });
    if (!loaded.ok) assert.fail(loaded.error);
    const asset = loaded.resolved.get(assetId)!;
    const bindings = new Map([[firstNodeId(parsed.project.graph), asset]]);
    const opened = valueOf(openTrialEngine(parsed.project.graph, parsed.project.subgraphDefinitions, bindings));
    const rendered = await renderTrial(opened, parsed.project.graph);
    assert.equal(rendered.result.ok, true);
    assert.equal(rendered.context.sources.length, 1);
    assert.equal(rendered.context.sources[0]!.buffer!.length, decodedChannels(wav)[0]!.length);
    void other;
  });
});

function firstNodeId(graph: SoundGraph): string {
  const node = graph.nodes[0];
  assert.ok(node);
  return node.id;
}

test('the module catalog keeps the 0.1.0 sample player and adds the 0.2.0 transport version', () => {
  // M2-R-13b adds anae.sample-player@0.2.0 (start/stop/loop); the 13a behaviour
  // here still uses the untouched 0.1.0 one-shot definition.
  const samplePlayers = baseNodeDefinitions().filter(definition => definition.id === 'anae.sample-player');
  assert.deepEqual(samplePlayers.map(definition => definition.version), ['0.1.0', '0.2.0']);
  assert.equal(impactDefinition().nodes[0]!.moduleVersion, '0.1.0');
});