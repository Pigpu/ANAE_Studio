import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeMonoPcm16 } from "../../packages/renderer-webaudio/src/wav.ts";

test("encodes mono samples as 16-bit PCM WAV with the requested sample rate", async () => {
  const wav = encodeMonoPcm16(Float32Array.of(-1.1, -0.5, 0, 0.5, 1.1), 48000);
  const bytes = Buffer.from(await wav.arrayBuffer());
  assert.equal(wav.type, "audio/wav");
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 48000);
  assert.equal(bytes.readUInt32LE(28), 96000);
  assert.equal(bytes.readUInt16LE(32), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString("ascii", 36, 40), "data");
  assert.equal(bytes.readUInt32LE(40), 10);
  assert.deepEqual([44, 46, 48, 50, 52].map((offset) => bytes.readInt16LE(offset)), [-32768, -16384, 0, 16384, 32767]);
});

test("rejects non-finite samples before producing a WAV", () => {
  assert.throws(() => encodeMonoPcm16(Float32Array.of(0, NaN), 48000), /non-finite/);
});
