import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  binWidth, dominantFrequency, downsampleWaveform, drawableDb, formatDb, peakDb, FFT_SIZE,
} from '../../apps/anae-editor/src/audio-monitor.ts';
import { createWebAudioPreview } from '../../packages/renderer-webaudio/src/index.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

test('peak conversion covers full scale, half scale and silence', () => {
  assert.equal(peakDb(new Float32Array([0, 1, -0.5])), 20 * Math.log10(1));
  assert.ok(Math.abs(peakDb(new Float32Array([0.5, -0.5]))! - (-6.0206)) < 1e-3);
  assert.equal(peakDb(new Float32Array([0, 0, 0])), null);
  assert.equal(peakDb(new Float32Array([1e-9, -2e-9])), null);
  assert.equal(formatDb(null), '静音');
  assert.equal(formatDb(-27.96), '-28.0 dBFS');
});

test('frequency bins follow the actual sample rate and fft size', () => {
  assert.equal(FFT_SIZE, 2048);
  assert.equal(binWidth(48000), 23.4375);
  assert.equal(binWidth(44100), 21.533203125);
  assert.equal(dominantFrequency(binWithPeak(19), 48000), 19 * 48000 / FFT_SIZE);
  assert.equal(dominantFrequency(binWithPeak(20), 44100), 20 * 44100 / FFT_SIZE);
  assert.equal(dominantFrequency(binWithPeak(19), 48000, FFT_SIZE, true), null);
});

test('silent or below-floor spectra have no reported peak', () => {
  assert.equal(dominantFrequency(new Float32Array(1024).fill(-Infinity), 48000), null);
  assert.equal(dominantFrequency(new Float32Array(1024).fill(-120), 48000), null);
  assert.equal(drawableDb(-Infinity), -100);
  assert.equal(drawableDb(-20), -20);
  assert.equal(drawableDb(3), 0);
});

test('waveform downsampling keeps length and the largest excursion', () => {
  const samples = new Float32Array(4096);
  samples[100] = 0.75;
  samples[3000] = -0.5;
  const points = downsampleWaveform(samples, 256);
  assert.equal(points.length, 256);
  assert.equal(Math.max(...points), 0.75);
  assert.equal(Math.min(...points), -0.5);
  assert.equal(downsampleWaveform(new Float32Array([0.2, -0.1]), 32).length, 2);
});

function binWithPeak(bin: number): Float32Array {
  const values = new Float32Array(1024).fill(-100);
  values[bin] = -12;
  return values;
}

class Parameter {
  events: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'ramp', value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class FakeOsc extends FakeNode { readonly frequency = new Parameter(); }
class FakeContext {
  static created = 0;
  readonly destination = new FakeNode();
  readonly sampleRate = 48000;
  state = 'running';
  constructor() { FakeContext.created += 1; }
  async resume() {}
  createGain() { return new FakeGain(); }
  createOscillator() { return new FakeOsc(); }
}

const graph: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'monitor-preview', revision: 0, seed: 42,
  layers: [{ id: 'main', name: 'Main', locked: false }],
  nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
  connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
};

test('preview hands the current session output to the observer and survives a broken observer', async () => {
  const original = globalThis.AudioContext;
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext;
  try {
    let observed: { session: unknown; sampleRate: number; output: unknown } | undefined;
    const preview = createWebAudioPreview(undefined, undefined, (observation) => {
      observed = { session: observation.session, sampleRate: observation.sampleRate, output: observation.output };
    });
    const result = await preview.startPreview({ render: { graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }, gain: 1 });
    assert.ok(result.ok);
    assert.equal(observed?.session, result.value);
    assert.equal(observed?.sampleRate, 48000);
    assert.ok(observed?.output instanceof FakeGain);
    result.value.stop();

    const throwing = createWebAudioPreview(undefined, undefined, () => { throw new Error('analyser failed'); });
    const second = await throwing.startPreview({ render: { graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }, gain: 1 });
    assert.ok(second.ok);
    second.value.stop();
  } finally {
    globalThis.AudioContext = original;
  }
});

test('preview renderers sharing a context host reuse one AudioContext', async () => {
  const original = globalThis.AudioContext;
  FakeContext.created = 0;
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext;
  try {
    const host: { context?: AudioContext } = {};
    const first = createWebAudioPreview(undefined, undefined, undefined, host);
    const second = createWebAudioPreview(undefined, undefined, undefined, host);
    const request = { render: { graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 as const }, gain: 1 };
    const one = await first.startPreview(request);
    const two = await second.startPreview(request);
    assert.ok(one.ok && two.ok);
    assert.equal(FakeContext.created, 1);
    assert.ok(host.context instanceof FakeContext);
    one.value.stop();
    two.value.stop();

    host.context!.state = 'closed';
    const third = await second.startPreview(request);
    assert.ok(third.ok);
    assert.equal(FakeContext.created, 2);
    third.value.stop();
  } finally {
    globalThis.AudioContext = original;
  }
});