import type { Result } from "../../../packages/contracts/src/index.ts";

/**
 * RIFF/PCM16 measurement for exported files. It reads the actual `fmt ` and
 * `data` chunks, rejects truncated or unsupported files, and reports duration,
 * peak and RMS from the samples — never from the UI or the model.
 */

export interface WavMeasurement {
  readonly format: "pcm";
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: 16;
  readonly blockAlign: number;
  readonly frames: number;
  readonly durationSeconds: number;
  readonly dataBytes: number;
  readonly sampleCount: number;
  /** max(abs(x)) with x = int16 / 32768 */
  readonly peak: number;
  /** sqrt(sum(x*x) / sampleCount) with the same normalization */
  readonly rms: number;
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: "INVALID_SCHEMA", message } };
}

function ascii(view: DataView, offset: number, length: number): string {
  let text = "";
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(view.getUint8(offset + index));
  return text;
}

export function measureWav(bytes: Uint8Array): Result<WavMeasurement> {
  if (bytes.byteLength < 12) return failure("WAV is shorter than a RIFF header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(view, 0, 4) !== "RIFF") return failure("Not a RIFF file.");
  if (ascii(view, 8, 4) !== "WAVE") return failure("RIFF file is not WAVE.");
  const riffSize = view.getUint32(4, true);
  if (riffSize + 8 > bytes.byteLength) return failure("RIFF size exceeds the file length.");

  let format: { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number; blockAlign: number } | undefined;
  let dataOffset = -1;
  let dataBytes = 0;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = ascii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    if (payload + size > bytes.byteLength) return failure(`Chunk ${id} is truncated.`);
    if (id === "fmt ") {
      if (size < 16) return failure("fmt chunk is shorter than 16 bytes.");
      format = {
        audioFormat: view.getUint16(payload, true),
        channels: view.getUint16(payload + 2, true),
        sampleRate: view.getUint32(payload + 4, true),
        blockAlign: view.getUint16(payload + 12, true),
        bitsPerSample: view.getUint16(payload + 14, true),
      };
    } else if (id === "data") {
      dataOffset = payload;
      dataBytes = size;
    }
    offset = payload + size + (size % 2);
  }
  if (format === undefined) return failure("WAV has no fmt chunk.");
  if (dataOffset < 0) return failure("WAV has no data chunk.");
  if (format.audioFormat !== 1) return failure(`Unsupported WAV encoding ${format.audioFormat}; only PCM is supported.`);
  if (format.bitsPerSample !== 16) return failure(`Unsupported bit depth ${format.bitsPerSample}; only 16-bit PCM is supported.`);
  if (format.channels < 1) return failure("WAV channel count is invalid.");
  if (format.sampleRate <= 0) return failure("WAV sample rate is invalid.");
  if (format.blockAlign !== format.channels * 2) return failure("WAV block alignment does not match the channel count.");
  if (dataBytes === 0) return failure("WAV data chunk is empty.");
  if (dataBytes % format.blockAlign !== 0) return failure("WAV data chunk is not aligned to whole frames.");

  const sampleCount = dataBytes / 2;
  let peak = 0;
  let sumSquares = 0;
  for (let sample = 0; sample < sampleCount; sample += 1) {
    const value = view.getInt16(dataOffset + sample * 2, true) / 32768;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    sumSquares += value * value;
  }
  const frames = dataBytes / format.blockAlign;
  return {
    ok: true,
    value: {
      format: "pcm",
      sampleRate: format.sampleRate,
      channels: format.channels,
      bitsPerSample: 16,
      blockAlign: format.blockAlign,
      frames,
      durationSeconds: frames / format.sampleRate,
      dataBytes,
      sampleCount,
      peak,
      rms: Math.sqrt(sumSquares / sampleCount),
    },
  };
}