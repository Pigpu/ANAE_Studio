export const FFT_SIZE = 2048;
export const WAVEFORM_POINTS = 256;

export interface MonitorFrame {
  readonly sampleRate: number;
  readonly fftSize: number;
  /** Peak of the current time-domain window per channel, in dBFS; null is silence. */
  readonly peakDb: readonly [number | null, number | null];
  /** Strongest spectrum bin per channel, in Hz; null when the channel is silent. */
  readonly dominantHz: readonly [number | null, number | null];
  /** Downsampled time-domain data with a fixed ±1 amplitude axis. */
  readonly waveform: readonly [Float32Array, Float32Array];
  /** getFloatFrequencyData output; values may be -Infinity. */
  readonly spectrumDb: readonly [Float32Array, Float32Array];
}

export function peakDb(samples: Float32Array): number | null {
  let peak = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
  }
  // A gain of zero can leave denormal residue far below audibility. Report it
  // as silence instead of a meaningless -300 dBFS reading.
  return peak > 1e-7 ? 20 * Math.log10(peak) : null;
}

export function formatDb(value: number | null): string {
  if (value === null) return "静音";
  return `${value.toFixed(1)} dBFS`;
}

export function binWidth(sampleRate: number, fftSize = FFT_SIZE): number {
  return sampleRate / fftSize;
}

export function frequencyAtBin(bin: number, sampleRate: number, fftSize = FFT_SIZE): number {
  return bin * binWidth(sampleRate, fftSize);
}

export function dominantFrequency(
  spectrumDb: Float32Array, sampleRate: number, fftSize = FFT_SIZE, silent = false,
): number | null {
  if (silent || spectrumDb.length === 0) return null;
  const minimumBin = Math.max(1, Math.ceil(20 / binWidth(sampleRate, fftSize)));
  let bestBin = -1;
  let bestValue = -Infinity;
  for (let bin = minimumBin; bin < spectrumDb.length; bin += 1) {
    const value = spectrumDb[bin]!;
    if (Number.isFinite(value) && value > bestValue) {
      bestValue = value;
      bestBin = bin;
    }
  }
  if (bestBin < 0 || bestValue <= -100) return null;
  return frequencyAtBin(bestBin, sampleRate, fftSize);
}

/** Keep the largest-magnitude sample in each bucket so peaks survive redraws. */
export function downsampleWaveform(samples: Float32Array, points = WAVEFORM_POINTS): Float32Array {
  const count = Math.max(1, Math.min(points, samples.length));
  const result = new Float32Array(count);
  const bucket = samples.length / count;
  for (let index = 0; index < count; index += 1) {
    const start = Math.floor(index * bucket);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((index + 1) * bucket)));
    let chosen = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      const value = samples[cursor]!;
      if (Math.abs(value) > Math.abs(chosen)) chosen = value;
    }
    result[index] = chosen;
  }
  return result;
}

/** Clamp analyser output to the drawing range; -Infinity becomes the floor. */
export function drawableDb(value: number, floor = -100): number {
  return Number.isFinite(value) ? Math.max(floor, Math.min(0, value)) : floor;
}