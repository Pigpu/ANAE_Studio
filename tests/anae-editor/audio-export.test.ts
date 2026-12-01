import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeMonoPcm16 } from '../../packages/renderer-webaudio/src/wav.ts';
import { decodeMonoPcm16Wav, encodeMonoMp3 } from '../../apps/anae-editor/src/audio-export.ts';

async function samples(): Promise<Float32Array> {
  const input = new Float32Array(4800);
  for (let index = 0; index < input.length; index += 1) input[index] = Math.sin(index / 48000 * 2 * Math.PI * 440) * 0.25;
  return input;
}

test('decodes the mono 16-bit PCM WAV produced by the renderer at both sample rates', async () => {
  const input = await samples();
  for (const rate of [44100, 48000] as const) {
    const blob = encodeMonoPcm16(input, rate);
    const decoded = decodeMonoPcm16Wav(await blob.arrayBuffer());
    assert.equal(decoded.length, input.length);
    assert.ok(Math.abs(decoded[10]! - input[10]!) < 1 / 32768);
    assert.equal(new DataView(await blob.arrayBuffer()).getUint32(24, true), rate);
  }
});

test('rejects a non-WAV buffer before decoding', () => {
  assert.throws(() => decodeMonoPcm16Wav(new Uint8Array([1, 2, 3, 4]).buffer), /WAV/);
});

test('encodes mono PCM to a non-empty MP3 stream at the requested bitrate', async () => {
  const encoded = await encodeMonoMp3(await samples(), 48000, 128);
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  assert.ok(bytes.length > 1000);
  assert.equal(encoded.type, 'audio/mpeg');
  assert.ok(bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 || bytes[0] === 0xff);
});