import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeExportDuration } from '../../packages/renderer-webaudio/src/index.ts';
import type { PreviewRequest, RenderRequest, Renderer, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import { buildDraft, type DraftToolCall } from '../../apps/anae-editor/src/agent-draft.ts';
import {
  compensationCalls, decodePcm16Wav, levelDeltaDb, nextDryGain, peakOf,
  planReverbLevelCompensation, rmsWindow,
} from '../../apps/anae-editor/src/level-compare.ts';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function shortBurst(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'reverb-level', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'tone', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 330 }, locked: true },
      {
        id: 'level', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.45 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.45 }, { timeSeconds: 0.12, value: 0.45 }, { timeSeconds: 0.16, value: 0 }] as never },
      },
    ],
    connections: [{ id: 'tone-level', from: { nodeId: 'tone', portId: 'audioOut' }, to: { nodeId: 'level', portId: 'audioIn' } }],
    timeline: [], output: { nodeId: 'level', portId: 'audioOut' },
  };
}

function fakeRenderer(): Renderer {
  return {
    backendId: 'test-double',
    async render(request: RenderRequest) {
      return { ok: true, value: { graphId: request.graph.graphId, revision: request.graph.revision, artifact: { kind: 'fixture', id: 'fake-wav' } } };
    },
    async startPreview(_request: PreviewRequest) {
      return { ok: true, value: { stop() { /* test double */ }, finished: Promise.resolve({ ok: true, value: undefined }) } };
    },
  };
}

/** The tool calls a model returns for "add a bit more space". */
const reverbCalls: readonly DraftToolCall[] = [
  {
    tool: 'add-node', nodeId: 'space-reverb', moduleId: 'anae.reverb', moduleVersion: '0.1.0',
    parameters: { wet: 0.3, tailSeconds: 1 },
  },
  {
    tool: 'connect', connectionId: 'level-space-reverb',
    from: { nodeId: 'level', portId: 'audioOut' }, to: { nodeId: 'space-reverb', portId: 'audioIn' },
  },
  { tool: 'set-output', output: { nodeId: 'space-reverb', portId: 'audioOut' } },
];

async function harness() {
  const core = valueOf(createAnaeCore(shortBurst(), planDefinitions, { allowNodeLock: true, allowLayerLock: true }));
  return createPreviewEngine(core, fakeRenderer());
}

function wav(sampleRateHz: number, channels: readonly number[][]): ArrayBuffer {
  const frames = channels[0]!.length;
  const buffer = new ArrayBuffer(44 + frames * channels.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, label: string) => { for (let index = 0; index < 4; index += 1) view.setUint8(offset + index, label.charCodeAt(index)); };
  text(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * channels.length * 2, true);
  view.setUint16(32, channels.length * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * channels.length * 2, true);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels.length; channel += 1) {
      view.setInt16(44 + (frame * channels.length + channel) * 2, Math.round((channels[channel]![frame] ?? 0) * 32767), true);
    }
  }
  return buffer;
}

test('the reverb that owns the output gets a parallel dry branch at the wet amount', async () => {
  const engine = await harness();
  const root = valueOf(await buildDraft(engine, 'reverb-level', reverbCalls));
  const added = root.operations.flatMap(operation => operation.type === 'node.add' ? [operation.node.id] : []);
  const plan = planReverbLevelCompensation(root.draft, added, root.source.output);
  assert.ok(plan, 'a reverb on the output must be compensatable');
  assert.equal(plan!.reverbId, 'space-reverb');
  assert.deepEqual(plan!.input, { nodeId: 'level', portId: 'audioOut' });
  assert.equal(plan!.wet, 0.3);
  assert.equal(plan!.dryNodeId, 'space-reverb-dry');
  assert.equal(plan!.mixNodeId, 'space-reverb-mix');

  const calls = compensationCalls(plan!, plan!.wet);
  assert.equal(calls.length, 6);
  const compensated = valueOf(await buildDraft(engine, 'reverb-level', [...reverbCalls, ...calls]));
  const draft = compensated.draft;
  const dry = draft.nodes.find(node => node.id === 'space-reverb-dry');
  assert.equal(dry?.moduleId, 'anae.gain');
  assert.equal(dry?.parameters.gain, 0.3);
  const mixer = draft.nodes.find(node => node.id === 'space-reverb-mix');
  assert.equal(mixer?.moduleId, 'anae.mixer');
  assert.equal(mixer?.parameters.inputs, 2);
  assert.deepEqual(draft.output, { nodeId: 'space-reverb-mix', portId: 'audioOut' });
  // Dry path: level -> dry gain -> mixer in2. Wet path: level -> reverb -> mixer in1.
  const ends = draft.connections.map(connection => `${connection.from.nodeId}.${connection.from.portId}>${connection.to.nodeId}.${connection.to.portId}`).sort();
  assert.deepEqual(ends, [
    'level.audioOut>space-reverb-dry.audioIn',
    'level.audioOut>space-reverb.audioIn',
    'space-reverb-dry.audioOut>space-reverb-mix.in2',
    'space-reverb.audioOut>space-reverb-mix.in1',
    'tone.audioOut>level.audioIn',
  ]);
  // The original gain, its envelope and the locked oscillator are untouched.
  const level = draft.nodes.find(node => node.id === 'level');
  assert.equal(level?.parameters.gain, 0.45);
  assert.deepEqual(level?.envelopes?.gain, shortBurst().nodes[1]!.envelopes?.gain);
  assert.equal(draft.nodes.find(node => node.id === 'tone')?.locked, true);
  // A finite tail, not a continuous tone: the mixer sums two finite branches.
  assert.deepEqual(valueOf(analyzeExportDuration(draft, undefined, 48000)), { kind: 'finite', seconds: 1.16 });
});

test('a reverb that is not the draft output is not rewritten', async () => {
  const engine = await harness();
  const calls: readonly DraftToolCall[] = [
    ...reverbCalls.slice(0, 2),
    {
      tool: 'add-node', nodeId: 'space-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0',
      parameters: { gain: 0.8 },
    },
    {
      tool: 'connect', connectionId: 'space-reverb-space-gain',
      from: { nodeId: 'space-reverb', portId: 'audioOut' }, to: { nodeId: 'space-gain', portId: 'audioIn' },
    },
    { tool: 'set-output', output: { nodeId: 'space-gain', portId: 'audioOut' } },
  ];
  const built = valueOf(await buildDraft(engine, 'reverb-level', calls));
  const added = built.operations.flatMap(operation => operation.type === 'node.add' ? [operation.node.id] : []);
  assert.equal(planReverbLevelCompensation(built.draft, added, built.source.output), null);
});

test('only a reverb added by this draft is compensated', async () => {
  const engine = await harness();
  const built = valueOf(await buildDraft(engine, 'reverb-level', reverbCalls));
  assert.equal(planReverbLevelCompensation(built.draft, [], built.source.output), null);
});

test('a new sound with its own reverb is not level-matched against an unrelated original', async () => {
  const engine = await harness();
  const built = valueOf(await buildDraft(engine, 'reverb-level', reverbCalls));
  const added = built.operations.flatMap(operation => operation.type === 'node.add' ? [operation.node.id] : []);
  assert.equal(planReverbLevelCompensation(built.draft, added, { nodeId: 'tone', portId: 'audioOut' }), null);
  assert.equal(planReverbLevelCompensation(built.draft, added, null), null);
});

test('a silent or missing window reports no level instead of a number', () => {
  const silent = decodePcm16Wav(wav(48000, [new Array<number>(4800).fill(0)]));
  assert.equal(rmsWindow(silent, 0, 0.12), 0);
  assert.equal(levelDeltaDb(0, 0.5), null);
  assert.equal(levelDeltaDb(null, 0.5), null);
  assert.equal(levelDeltaDb(0.5, null), null);
});

test('RMS and peak follow the rendered samples inside the window', () => {
  const half = decodePcm16Wav(wav(48000, [new Array<number>(4800).fill(0.5)]));
  assert.equal(half.sampleRateHz, 48000);
  assert.equal(half.channels.length, 1);
  assert.ok(Math.abs(rmsWindow(half, 0, 0.12)! - 0.5) < 0.001);
  assert.ok(Math.abs(peakOf(half) - 0.5) < 0.001);
  // Only the first 0.05 s is inside a 0..0.05 window, and the rest is silent.
  const firstHalf = wav(48000, [Array.from({ length: 4800 }, (_, index) => index < 2400 ? 0.5 : 0)]);
  const decoded = decodePcm16Wav(firstHalf);
  assert.ok(Math.abs(rmsWindow(decoded, 0, 0.05)! - 0.5) < 0.001);
  assert.equal(rmsWindow(decoded, 0.06, 0.1), 0);
  const stereo = decodePcm16Wav(wav(44100, [new Array<number>(4410).fill(0.25), new Array<number>(4410).fill(0.25)]));
  assert.equal(stereo.channels.length, 2);
  assert.equal(stereo.sampleRateHz, 44100);
  assert.ok(Math.abs(rmsWindow(stereo, 0, 0.1)! - 0.25) < 0.001);
});

test('the measured correction moves the dry gain toward the measured zero point', () => {
  // One measurement: multiplicative estimate of the excess.
  assert.ok(Math.abs(nextDryGain([{ gain: 0.3, deltaDb: 3 }], 0.3)! - 0.3 * 10 ** (-3 / 20)) < 1e-6);
  // A negative delta cannot raise the dry path above the analytic unity value.
  assert.equal(nextDryGain([{ gain: 0.25, deltaDb: -3 }], 0.3), 0.3);
  assert.equal(nextDryGain([{ gain: 0.3, deltaDb: -3 }], 0.3), 0.3);
  // Two measurements: the secant crosses zero at 0.15.
  assert.ok(Math.abs(nextDryGain([{ gain: 0.3, deltaDb: 6 }, { gain: 0.2, deltaDb: 2 }], 0.3)! - 0.15) < 1e-9);
  // Degenerate input stays put or clamps.
  assert.equal(nextDryGain([{ gain: 0.3, deltaDb: 0 }], 0.3), 0.3);
  assert.equal(nextDryGain([], 0.3), null);
  assert.equal(nextDryGain([{ gain: 0.1, deltaDb: 40 }], 0.3), 0.001);
  const clamped = compensationCalls(plan(), 2)[0];
  assert.equal(clamped?.tool === 'add-node' ? clamped.parameters?.gain : -1, 1, 'the dry gain is clamped to 1');
});

function plan() {
  return {
    reverbId: 'reverb', input: { nodeId: 'level', portId: 'audioOut' }, layerId: 'main', wet: 0.3,
    dryNodeId: 'reverb-dry', mixNodeId: 'reverb-mix',
  };
}
