import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRhythm } from '../../apps/anae-editor/src/rhythm-check.ts';
import type { SoundPlan } from '../../apps/anae-editor/src/plan-client.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

/**
 * M4-08d: the rhythm check must pass only when one control source drives both
 * planned layers *and* the rendered audio moves at that rhythm.
 */

const plan: SoundPlan = {
  durationSeconds: 5,
  summary: 'washer',
  layers: [
    { id: 'motor', name: '电机低鸣', role: 'r', motion: 'm', modules: ['anae.sawtooth'] },
    {
      id: 'tumble', name: '衣物翻滚', role: 'r', motion: 'm', sharesRhythmWith: 'water',
      modules: ['anae.noise-burst', 'anae.gain'],
    },
    { id: 'water', name: '水声', role: 'r', motion: 'm', modules: ['anae.white-noise', 'anae.gain'] },
    { id: 'shell', name: '机壳振动', role: 'r', motion: 'm', modules: ['anae.bandpass', 'anae.gain'] },
  ],
};

function graph(withControl: boolean): SoundGraph {
  const nodes = [
    { id: 'motor-osc', moduleId: 'anae.sawtooth', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    { id: 'tumble-burst', moduleId: 'anae.noise-burst', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    { id: 'tumble-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.2 } },
    { id: 'water-noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    { id: 'water-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.2 } },
    { id: 'shell-band', moduleId: 'anae.bandpass', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 1400, q: 1 } },
    { id: 'shell-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.05 } },
    { id: 'drum-lfo', moduleId: 'anae.lfo', moduleVersion: '0.1.0', layerId: 'main', parameters: { rate: 0.9, depth: 0.5 } },
    { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 4 } },
  ];
  const connections = [
    { id: 'a', from: { nodeId: 'motor-osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
    { id: 'b', from: { nodeId: 'tumble-burst', portId: 'audioOut' }, to: { nodeId: 'tumble-gain', portId: 'audioIn' } },
    { id: 'c', from: { nodeId: 'tumble-gain', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' } },
    { id: 'd', from: { nodeId: 'water-noise', portId: 'audioOut' }, to: { nodeId: 'water-gain', portId: 'audioIn' } },
    { id: 'e', from: { nodeId: 'water-gain', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in3' } },
    { id: 'f', from: { nodeId: 'shell-band', portId: 'audioOut' }, to: { nodeId: 'shell-gain', portId: 'audioIn' } },
    { id: 'g', from: { nodeId: 'shell-gain', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in4' } },
    ...(withControl ? [
      { id: 'h', from: { nodeId: 'drum-lfo', portId: 'controlOut' }, to: { nodeId: 'tumble-gain', portId: 'modulationIn' } },
      { id: 'i', from: { nodeId: 'drum-lfo', portId: 'controlOut' }, to: { nodeId: 'water-gain', portId: 'modulationIn' } },
    ] : []),
  ];
  return {
    schemaVersion: '0.2.0', graphId: 'rhythm', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [],
    output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

const coverage = [
  { id: 'motor', name: '电机低鸣', nodeIds: ['motor-osc'], reachesOutput: true, status: 'complete' as const },
  { id: 'tumble', name: '衣物翻滚', nodeIds: ['tumble-burst', 'tumble-gain'], reachesOutput: true, status: 'complete' as const },
  { id: 'water', name: '水声', nodeIds: ['water-noise', 'water-gain'], reachesOutput: true, status: 'complete' as const },
  { id: 'shell', name: '机壳振动', nodeIds: ['shell-band', 'shell-gain'], reachesOutput: true, status: 'complete' as const },
];

/** A carrier modulated at `rate` Hz, or a steady one. */
function samples(rate: number | undefined, seconds = 5, sampleRate = 48000): Float32Array {
  const data = new Float32Array(seconds * sampleRate);
  for (let index = 0; index < data.length; index += 1) {
    const time = index / sampleRate;
    const amplitude = rate === undefined ? 0.3 : 0.3 * (0.55 + 0.45 * Math.sin(2 * Math.PI * rate * time));
    data[index] = amplitude * Math.sin(2 * Math.PI * 60 * time);
  }
  return data;
}

test('one control source plus periodic audio passes', () => {
  const check = checkRhythm(graph(true), plan, coverage, samples(0.9), 48000);
  assert.equal(check.verdict, 'complete');
  assert.equal(check.controlSource, 'drum-lfo');
  assert.deepEqual(check.sharedLayers, ['tumble', 'water']);
  assert.ok(check.depthDb > 2);
  assert.ok(check.correlation > 0.5);
  assert.match(check.detail, /节奏已实现/);
});

test('four connected paths without a shared control source fail as missing control', () => {
  const check = checkRhythm(graph(false), plan, coverage, samples(0.9), 48000);
  assert.equal(check.verdict, 'missing-control');
  assert.match(check.detail, /节奏未实现/);
  assert.match(check.detail, /没有控制连线/);
});

test('a control source over steady audio still fails as missing motion', () => {
  const check = checkRhythm(graph(true), plan, coverage, samples(undefined), 48000);
  assert.equal(check.verdict, 'missing-motion');
  assert.match(check.detail, /听不出共同节奏/);
});

test('shared modulation of an unrelated layer does not satisfy the planned pair', () => {
  const draft = graph(true);
  const connections = draft.connections.map(connection => connection.id === 'i'
    ? { ...connection, to: { ...connection.to, nodeId: 'shell-gain' } }
    : connection);
  const check = checkRhythm({ ...draft, connections }, plan, coverage, samples(0.9), 48000);
  assert.equal(check.verdict, 'missing-control');
});

test('a plan without a shared rhythm has nothing to check', () => {
  const flat: SoundPlan = {
    ...plan,
    layers: plan.layers.map(({ sharesRhythmWith: _shared, ...layer }) => layer),
  };
  const check = checkRhythm(graph(true), flat, coverage, samples(0.9), 48000);
  assert.equal(check.verdict, 'no-shared-rhythm');
});
