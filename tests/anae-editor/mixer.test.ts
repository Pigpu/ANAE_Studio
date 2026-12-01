import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { Connection, SoundGraph } from '../../packages/contracts/src/index.ts';

class Parameter {
  readonly events: Array<{ kind: 'set' | 'ramp'; value: number }> = [];
  setValueAtTime(value: number) { this.events.push({ kind: 'set', value }); }
  linearRampToValueAtTime(value: number) { this.events.push({ kind: 'ramp', value }); }
  cancelScheduledValues() { this.events.length = 0; }
  get baseValue() { return this.events[0]?.value; }
}

class FakeNode {
  readonly gain = new Parameter();
  readonly frequency = new Parameter();
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  starts = 0;
  stops = 0;
  disconnects = 0;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() { this.disconnects += 1; }
  start() { this.starts += 1; }
  stop() { this.stops += 1; }
}

class FakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  readonly destination = new FakeNode();
  readonly oscillators: FakeNode[] = [];
  readonly gains: FakeNode[] = [];
  createOscillator() { const node = new FakeNode(); this.oscillators.push(node); return node; }
  createGain() { const node = new FakeNode(); this.gains.push(node); return node; }
  async resume() {}
}

interface Rendered {
  result: Awaited<ReturnType<ReturnType<typeof createWebAudioRenderer>['render']>>;
  oscillators: FakeNode[];
  gains: FakeNode[];
  destination: FakeNode;
  blobs: Blob[];
}

async function renderGraph(graph: SoundGraph): Promise<Rendered> {
  const oscillators: FakeNode[] = [];
  const gains: FakeNode[] = [];
  const destination = new FakeNode();
  class Offline {
    readonly sampleRate: number;
    readonly frames: number;
    readonly destination = destination;
    constructor(_channels: number, frames: number, rate: number) { this.frames = frames; this.sampleRate = rate; }
    createOscillator() { const node = new FakeNode(); oscillators.push(node); return node; }
    createGain() { const node = new FakeNode(); gains.push(node); return node; }
    async startRendering() { return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) }; }
  }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Offline as unknown as typeof OfflineAudioContext;
  try {
    const blobs: Blob[] = [];
    const renderer = createWebAudioRenderer(blob => { blobs.push(blob); return 'wav'; });
    const result = await renderer.render({ graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    return { result, oscillators, gains, destination, blobs };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

function mixerGraph(connections: Connection[], inputCount: number | undefined = 2): SoundGraph {
  return {
    schemaVersion: '0.1.0', graphId: 'mixer-test', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'osc1', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      { id: 'gain1', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      { id: 'osc2', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 880 } },
      { id: 'gain2', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: inputCount === undefined ? {} : { inputs: inputCount } },
    ],
    connections,
    timeline: [],
    output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

const bothInputs: Connection[] = [
  { id: 'osc1-gain1', from: { nodeId: 'osc1', portId: 'audioOut' }, to: { nodeId: 'gain1', portId: 'audioIn' } },
  { id: 'gain1-in1', from: { nodeId: 'gain1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
  { id: 'osc2-gain2', from: { nodeId: 'osc2', portId: 'audioOut' }, to: { nodeId: 'gain2', portId: 'audioIn' } },
  { id: 'gain2-in2', from: { nodeId: 'gain2', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' } },
];

const directFanOut: Connection[] = [
  { id: 'osc1-in1', from: { nodeId: 'osc1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
  { id: 'osc1-in2', from: { nodeId: 'osc1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' } },
];

test('mixes two independent gain paths into the output and encodes one WAV', async () => {
  const { result, oscillators, gains, destination, blobs } = await renderGraph(mixerGraph(bothInputs));

  assert.ok(result.ok);
  assert.deepEqual(result.value.artifact, { kind: 'wav', id: 'wav' });
  assert.equal(oscillators.length, 2);
  assert.deepEqual(oscillators.map(node => node.frequency.baseValue), [440, 880]);
  assert.deepEqual(gains.slice(2).filter(node => node.gain.baseValue !== undefined).map(node => node.gain.baseValue), [0.5, 0.5]);
  assert.deepEqual(oscillators.map(node => [node.starts, node.stops]), [[1, 1], [1, 1]]);

  const [master, sum, gain1, lane1, gain2, lane2] = gains as [FakeNode, FakeNode, FakeNode, FakeNode, FakeNode, FakeNode];
  assert.equal(oscillators[0]!.connections[0], gain1);
  assert.equal(gain1.connections[0], lane1);
  assert.equal(lane1.connections[0], sum);
  assert.equal(oscillators[1]!.connections[0], gain2);
  assert.equal(gain2.connections[0], lane2);
  assert.equal(lane2.connections[0], sum);
  assert.equal(sum.connections[0], master);
  assert.equal(master.connections[0], destination);
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0]!.size, 44 + 24000 * 2);
});

test('treats an unconnected mixer input as silence', async () => {
  const oneInput = bothInputs.filter(connection => connection.id !== 'gain2-in2');
  const { result, oscillators, gains } = await renderGraph(mixerGraph(oneInput));

  assert.ok(result.ok);
  assert.equal(oscillators.length, 1);
  assert.equal(oscillators[0]!.frequency.baseValue, 440);
  assert.equal(gains.length, 4);
});

test('defaults to two active inputs when the parameter is missing', async () => {
  const withThird = [...bothInputs, {
    id: 'gain1-in3', from: { nodeId: 'gain1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in3' },
  }];
  const { result } = await renderGraph(mixerGraph(withThird, undefined));

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(result.error.message, 'Mixer input mix.in3 is outside the active input count.');
});

test('sums every input enabled by the input count parameter', async () => {
  const withThird = [...bothInputs, {
    id: 'gain1-in3', from: { nodeId: 'gain1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in3' },
  }];
  const { result, oscillators, gains } = await renderGraph(mixerGraph(withThird, 3));

  assert.ok(result.ok);
  assert.deepEqual(oscillators.map(node => node.frequency.baseValue), [440, 880]);
  assert.equal(gains.length, 7);
  assert.equal(gains[2]!.connections.length, 2);
  assert.equal(gains[3]!.connections[0], gains[1]);
  assert.equal(gains[5]!.connections[0], gains[1]);
  assert.equal(gains[6]!.connections[0], gains[1]);
});

test('shares one oscillator when its output feeds two mixer inputs', async () => {
  const { result, oscillators, gains, destination } = await renderGraph(mixerGraph(directFanOut, 2));

  assert.ok(result.ok);
  assert.equal(oscillators.length, 1);
  assert.equal(oscillators[0]!.starts, 1);
  assert.equal(oscillators[0]!.stops, 1);
  assert.equal(oscillators[0]!.disconnects, 1);

  const [master, sum, lane1, lane2] = gains as [FakeNode, FakeNode, FakeNode, FakeNode];
  assert.equal(gains.length, 4);
  assert.deepEqual(oscillators[0]!.connections, [lane1, lane2]);
  assert.equal(lane1.connections[0], sum);
  assert.equal(lane2.connections[0], sum);
  assert.equal(sum.connections[0], master);
  assert.equal(master.connections[0], destination);
});

test('creates a fresh shared instance for each render', async () => {
  const first = await renderGraph(mixerGraph(directFanOut, 2));
  const second = await renderGraph(mixerGraph(directFanOut, 2));

  assert.ok(first.result.ok);
  assert.ok(second.result.ok);
  assert.equal(first.oscillators.length, 1);
  assert.equal(second.oscillators.length, 1);
  assert.notEqual(first.oscillators[0], second.oscillators[0]);
});

test('preview schedules one shared oscillator and cleans it once', async () => {
  const original = globalThis.AudioContext;
  let context: FakeAudioContext | undefined;
  class PreviewContext extends FakeAudioContext {
    constructor() { super(); context = this; }
  }
  globalThis.AudioContext = PreviewContext as unknown as typeof AudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const result = await renderer.startPreview({
      render: { graph: mixerGraph(directFanOut, 2), durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 },
      gain: 1,
    });
    assert.ok(result.ok);
    assert.ok(context);
    assert.equal(context.oscillators.length, 1);
    assert.equal(context.oscillators[0]!.starts, 1);
    assert.equal(context.oscillators[0]!.stops, 1);
    assert.equal(context.gains.length, 4);

    result.value.stop();
    assert.equal(context.oscillators[0]!.stops, 2);
    context.oscillators[0]!.onended?.();
    const finished = await result.value.finished;
    assert.ok(finished.ok);
    assert.equal(context.oscillators[0]!.disconnects, 1);

    result.value.stop();
    assert.equal(context.oscillators[0]!.stops, 2);
  } finally {
    globalThis.AudioContext = original;
  }
});

test('rejects a connection to an input hidden by the input count', async () => {
  const withThird = [...bothInputs, {
    id: 'gain1-in3', from: { nodeId: 'gain1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in3' },
  }];
  const { result } = await renderGraph(mixerGraph(withThird, 2));

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(result.error.message, 'Mixer input mix.in3 is outside the active input count.');
});

test('rejects an input count outside one through eight', async () => {
  for (const inputCount of [0, 9, 2.5]) {
    const { result } = await renderGraph(mixerGraph(bothInputs, inputCount));
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
    assert.equal(result.error.message, 'The mixer input count must be an integer from 1 to 8.');
  }
});

test('supports the eighth input when eight are active', async () => {
  const eighth: Connection[] = [{
    id: 'osc1-in8', from: { nodeId: 'osc1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in8' },
  }];
  const { result, oscillators } = await renderGraph(mixerGraph(eighth, 8));

  assert.ok(result.ok);
  assert.equal(oscillators.length, 1);
});

test('rejects a mixer input with more than one connection', async () => {
  const duplicate: Connection[] = [...bothInputs, {
    id: 'osc1-in2', from: { nodeId: 'osc1', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in2' },
  }];
  const { result } = await renderGraph(mixerGraph(duplicate));

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(result.error.message, 'Connect exactly one audio source to mix.in2.');
});

test('rejects a mixer with no connected inputs', async () => {
  const { result } = await renderGraph(mixerGraph([]));

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(result.error.message, 'Connect at least one audio source to mix.');
});

test('detects a cycle even before SoundGraph validation would reject it', async () => {
  const graph: SoundGraph = {
    ...mixerGraph([]),
    nodes: [
      { id: 'a', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
      { id: 'b', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
    ],
    connections: [
      { id: 'a-b', from: { nodeId: 'a', portId: 'audioOut' }, to: { nodeId: 'b', portId: 'audioIn' } },
      { id: 'b-a', from: { nodeId: 'b', portId: 'audioOut' }, to: { nodeId: 'a', portId: 'audioIn' } },
    ],
    output: { nodeId: 'a', portId: 'audioOut' },
  };
  const { result } = await renderGraph(graph);

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(result.error.message, 'The audio path contains a cycle.');
});