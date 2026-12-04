import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureWav } from '../../apps/anae-editor/src/wav-measure.ts';

interface WavOptions {
  readonly samples: readonly number[];
  readonly channels?: number;
  readonly sampleRate?: number;
  readonly bitsPerSample?: number;
  readonly audioFormat?: number;
  readonly extraChunk?: boolean;
  readonly truncateDataBytes?: number;
  readonly oddDataBytes?: boolean;
}

/** Build a small RIFF/WAVE file for measurement tests. */
function buildWav(options: WavOptions): Uint8Array {
  const channels = options.channels ?? 1;
  const sampleRate = options.sampleRate ?? 48000;
  const bits = options.bitsPerSample ?? 16;
  const audioFormat = options.audioFormat ?? 1;
  const samples = options.samples;
  let dataBytes = options.truncateDataBytes ?? samples.length * 2;
  if (options.oddDataBytes === true) dataBytes += 1;
  const blockAlign = channels * (bits / 8);
  const extraBytes = options.extraChunk === true ? 8 + 4 : 0;
  const total = 12 + 24 + extraBytes + 8 + dataBytes;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  write(0, 'RIFF');
  view.setUint32(4, total - 8, true);
  write(8, 'WAVE');
  let offset = 12;
  if (options.extraChunk === true) {
    write(offset, 'LIST');
    view.setUint32(offset + 4, 4, true);
    write(offset + 8, 'INFO');
    offset += 8 + 4;
  }
  write(offset, 'fmt ');
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, audioFormat, true);
  view.setUint16(offset + 10, channels, true);
  view.setUint32(offset + 12, sampleRate, true);
  view.setUint32(offset + 16, sampleRate * blockAlign, true);
  view.setUint16(offset + 20, blockAlign, true);
  view.setUint16(offset + 22, bits, true);
  offset += 24;
  write(offset, 'data');
  view.setUint32(offset + 4, dataBytes, true);
  for (let index = 0; index < samples.length && index * 2 + 1 < dataBytes; index += 1) {
    view.setInt16(offset + 8 + index * 2, samples[index]!, true);
  }
  return new Uint8Array(buffer);
}

test('known samples give exact duration, peak and RMS', () => {
  const measured = measureWav(buildWav({ samples: [16384, -16384, 8192, -8192] }));
  assert.equal(measured.ok, true);
  if (!measured.ok) return;
  assert.equal(measured.value.frames, 4);
  assert.equal(measured.value.durationSeconds, 4 / 48000);
  assert.equal(measured.value.peak, 0.5);
  assert.equal(
    measured.value.rms,
    Math.sqrt((0.5 ** 2 + 0.5 ** 2 + 0.25 ** 2 + 0.25 ** 2) / 4),
  );
  assert.equal(measured.value.channels, 1);
  assert.equal(measured.value.bitsPerSample, 16);
});

test('stereo frames and extra chunks are handled', () => {
  const measured = measureWav(buildWav({ samples: [1000, -1000, 2000, -2000], channels: 2, extraChunk: true }));
  assert.equal(measured.ok, true);
  if (!measured.ok) return;
  assert.equal(measured.value.channels, 2);
  assert.equal(measured.value.frames, 2);
  assert.equal(measured.value.sampleCount, 4);
  assert.equal(measured.value.peak, 2000 / 32768);
});

test('silence measures as peak 0 and RMS 0', () => {
  const measured = measureWav(buildWav({ samples: [0, 0, 0, 0] }));
  assert.equal(measured.ok, true);
  if (!measured.ok) return;
  assert.equal(measured.value.peak, 0);
  assert.equal(measured.value.rms, 0);
});

test('truncated, empty, misaligned and unsupported files are rejected', () => {
  const shortView = new Uint8Array(buildWav({ samples: [100, 200, 300] }).subarray(0, 30));
  // Claim a data chunk larger than the bytes that follow it.
  const lyingData = buildWav({ samples: [100, 200, 300] });
  new DataView(lyingData.buffer).setUint32(40, 100, true);
  const cases: Array<[string, Uint8Array, RegExp]> = [
    ['truncated header', shortView, /shorter than a RIFF header|RIFF size exceeds/],
    ['not riff', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), /Not a RIFF/],
    ['empty data', buildWav({ samples: [], truncateDataBytes: 0 }), /data chunk is empty|no data chunk/],
    ['odd data', buildWav({ samples: [100, 200], oddDataBytes: true }), /not aligned|truncated/],
    ['float format', buildWav({ samples: [100], audioFormat: 3 }), /Unsupported WAV encoding/],
    ['24 bit', buildWav({ samples: [100], bitsPerSample: 24 }), /Unsupported bit depth/],
    ['chunk larger than file', lyingData, /Chunk data is truncated|RIFF size exceeds/],
  ];
  for (const [name, bytes, pattern] of cases) {
    const result = measureWav(bytes);
    assert.equal(result.ok, false, `${name} should fail`);
    if (!result.ok) assert.match(result.error.message, pattern, `${name}: ${result.error.message}`);
  }
});