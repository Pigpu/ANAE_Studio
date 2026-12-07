// M2-R-14 candidate: pure helpers for the public v4 project sample boundary.
//
// The approved v4 wrapper embeds raw audio bytes as base64 and never persists a
// session handle. The public SDK can decode WAV material deterministically in
// Node and in the browser, so an external consumer can turn a v4 project into
// the numeric handles the Web Audio renderer expects. Other container formats
// stay host-provided; see the M2-R-14 proposal for that boundary.

import type { Id, Result } from "../../contracts/src/index.ts";

function failure(code: "INVALID_SCHEMA" | "UNSUPPORTED_CAPABILITY", message: string, path?: string): Result<never> {
  return { ok: false, error: { code, message, ...(path === undefined ? {} : { path }) } };
}

/** Decoded PCM16 WAV data, one Float32Array per channel. */
export interface DecodedPcm16Wav {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
  readonly frames: number;
  readonly durationSeconds: number;
}

function fourCc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  );
}

/**
 * Decode a RIFF/WAVE PCM16 file (mono or multi-channel). The editor imports the
 * same container family; the public helper deliberately rejects float WAV and
 * compressed containers with a located diagnostic instead of guessing.
 */
export function decodePcm16Wav(bytes: ArrayBuffer | Uint8Array): Result<DecodedPcm16Wav> {
  const view = bytes instanceof Uint8Array
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new DataView(bytes);
  if (view.byteLength < 44) return failure("INVALID_SCHEMA", "WAV data is shorter than the 44-byte header.");
  if (fourCc(view, 0) !== "RIFF" || fourCc(view, 8) !== "WAVE") {
    return failure("INVALID_SCHEMA", "Sample bytes are not a RIFF/WAVE file.");
  }
  let format: number | null = null;
  let channelCount = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = fourCc(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > view.byteLength) {
      return failure("INVALID_SCHEMA", `WAV chunk ${id} extends past the end of the sample bytes.`);
    }
    if (id === "fmt ") {
      if (size < 16) return failure("INVALID_SCHEMA", "WAV fmt chunk is too short.");
      format = view.getUint16(body, true);
      channelCount = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === "data") {
      dataOffset = body;
      dataSize = size;
    }
    offset = body + size + (size % 2);
  }
  if (format === null) return failure("INVALID_SCHEMA", "WAV data has no fmt chunk.");
  if (dataOffset < 0) return failure("INVALID_SCHEMA", "WAV data has no data chunk.");
  if (format !== 1) {
    return failure(
      "UNSUPPORTED_CAPABILITY",
      `WAV format ${format} is not PCM integer audio; the public decoder supports PCM16 only.`,
    );
  }
  if (bitsPerSample !== 16) {
    return failure("UNSUPPORTED_CAPABILITY", `WAV bit depth ${bitsPerSample} is not supported; the public decoder supports 16-bit PCM.`);
  }
  if (channelCount < 1 || channelCount > 8) {
    return failure("INVALID_SCHEMA", `WAV channel count ${channelCount} is out of range.`);
  }
  if (sampleRate < 8000 || sampleRate > 192000) {
    return failure("INVALID_SCHEMA", `WAV sample rate ${sampleRate} is out of range.`);
  }
  const blockAlign = channelCount * 2;
  if (dataSize % blockAlign !== 0) return failure("INVALID_SCHEMA", "WAV data chunk is not a whole number of frames.");
  const frames = dataSize / blockAlign;
  const channels: Float32Array[] = Array.from({ length: channelCount }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const sample = view.getInt16(dataOffset + frame * blockAlign + channel * 2, true);
      channels[channel]![frame] = sample / 32768;
    }
  }
  return {
    ok: true,
    value: { sampleRate, channels, frames, durationSeconds: frames / sampleRate },
  };
}

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** UTF-8 independent base64 encoder (works in Node and in browser pages). */
export function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let binary = "";
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
    }
    return btoa(binary);
  }
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    output += base64Alphabet[first >> 2];
    output += base64Alphabet[((first & 0x03) << 4) | ((second ?? 0) >> 4)];
    output += second === undefined ? "=" : base64Alphabet[((second & 0x0f) << 2) | ((third ?? 0) >> 6)];
    output += third === undefined ? "=" : base64Alphabet[third & 0x3f];
  }
  return output;
}

const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decode base64 asset text; returns a located failure instead of throwing. */
export function decodeBase64(text: string): Result<Uint8Array> {
  if (typeof text !== "string" || text.length % 4 !== 0 || !base64Pattern.test(text)) {
    return failure("INVALID_SCHEMA", "Project asset bytes are not valid base64.");
  }
  if (typeof atob === "function") {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return { ok: true, value: bytes };
  }
  const reverse = new Map<string, number>([...base64Alphabet].map((character, index) => [character, index]));
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  let write = 0;
  for (let index = 0; index < text.length; index += 4) {
    const values = [0, 1, 2, 3].map((offset) => {
      const character = text[index + offset]!;
      return character === "=" ? 0 : reverse.get(character) ?? 0;
    });
    bytes[write++] = (values[0]! << 2) | (values[1]! >> 4);
    if (write < bytes.length) bytes[write++] = ((values[1]! & 0x0f) << 4) | (values[2]! >> 2);
    if (write < bytes.length) bytes[write++] = ((values[2]! & 0x03) << 6) | values[3]!;
  }
  return { ok: true, value: bytes };
}

/** Base64 size in bytes without decoding (used for the 16 MB project limit). */
export function base64ByteLength(text: string): number {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

/**
 * Content identity of raw bytes: SHA-256 hex when SubtleCrypto is available,
 * otherwise the deterministic `local-…` fingerprint the editor documents. The
 * identity is what a v4 asset entry and a definition sample slot must carry.
 */
export async function contentIdentityOf(bytes: ArrayBuffer | Uint8Array): Promise<Id> {
  const buffer = bytes instanceof Uint8Array
    ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    : bytes.slice(0);
  const subtle = globalThis.crypto?.subtle;
  if (subtle !== undefined) {
    try {
      const digest = await subtle.digest("SHA-256", buffer as ArrayBuffer);
      return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
    } catch {
      // fall through to the deterministic local fingerprint
    }
  }
  const view = new Uint8Array(buffer);
  let first = 2166136261;
  let second = 2246822519;
  for (const value of view) {
    first = Math.imul(first ^ value, 16777619) >>> 0;
    second = Math.imul(second ^ value, 3266489917) >>> 0;
  }
  return `local-${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}${view.length.toString(16)}`;
}