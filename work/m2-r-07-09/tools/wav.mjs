// WAV parsing and comparison helpers for the M2-R deterministic render evidence.
//
// Scope: canonical PCM16 RIFF/WAVE files written by the renderer (mono or
// stereo). Header validation is strict by default so a header change is reported
// as a format error instead of silently comparing the wrong bytes.
//
//   import { readWavFile, compareWavs, wavStats } from "./wav.mjs";
//   const a = readWavFile("expected.wav");
//   const b = readWavFile("actual.wav");
//   console.log(compareWavs(a, b).maxAbsDifference);
//
// CLI: node wav.mjs <expected.wav> <actual.wav> [--expect-byte-identical | --expect-within-tolerance]
//
// compareWavs() always reports the raw byte-identity reading and the per-sample
// diff. A "within tolerance" verdict follows DEFAULT_WAV_TOLERANCE: identical
// layout/header/frames plus <= 0.01% differing samples and a maximum difference of
// 1 LSB. Byte identity is still reported and preferred.

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export class WavFormatError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "WavFormatError";
    this.code = "WAV_FORMAT";
    this.details = details;
  }
}

const INT16_SCALE = 32768;

/**
 * Pre-agreed tolerance for Chrome WebAudio offline renders of the same graph.
 *
 * The engine's own DSP is deterministic (no Math.random / Date), but separate
 * OfflineAudioContext instances on this machine can quantise a handful of PCM16
 * samples one LSB apart (the M2-R audit recorded 17/240000 such samples). Byte
 * identity is always preferred; a comparison is only accepted when the layout,
 * header and frame count match and the residual is <= 0.01% of samples with a
 * maximum difference of 1 LSB. Anything else is a structural difference and is
 * reported as a failure.
 */
export const DEFAULT_WAV_TOLERANCE = Object.freeze({
  maxDifferentSamplesRatio: 0.0001,
  maxAbsDifferenceLsb: 1,
});

export function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256File(path) {
  return sha256Bytes(readFileSync(path));
}

function requireBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError("expected a Buffer, Uint8Array or ArrayBuffer WAV payload");
}

/**
 * Parse a canonical PCM16 RIFF/WAVE payload.
 * Returns bytes (Buffer), header fields, de-interleaved Int16 channel data,
 * frame count and normalized duration. With strict: true (default) the RIFF
 * sizes, fmt fields and the exact file length are validated.
 */
export function parseWav(payload, options = {}) {
  const strict = options.strict ?? true;
  const buffer = Buffer.isBuffer(payload) ? payload : Buffer.from(requireBytes(payload));
  const warnings = [];
  if (buffer.length < 44) throw new WavFormatError(`WAV is too short: ${buffer.length} bytes`);
  if (buffer.toString("ascii", 0, 4) !== "RIFF") throw new WavFormatError("missing RIFF signature");
  if (buffer.toString("ascii", 8, 12) !== "WAVE") throw new WavFormatError("missing WAVE signature");
  const riffSize = buffer.readUInt32LE(4);
  if (riffSize !== buffer.length - 8) {
    const message = `RIFF size ${riffSize} does not match file length ${buffer.length} (expected ${buffer.length - 8})`;
    if (strict) throw new WavFormatError(message);
    warnings.push(message);
  }

  let fmt;
  let dataOffset = -1;
  let dataSize = -1;
  let position = 12;
  while (position + 8 <= buffer.length) {
    const id = buffer.toString("ascii", position, position + 4);
    const size = buffer.readUInt32LE(position + 4);
    const body = position + 8;
    if (id === "fmt ") {
      if (size < 16 || body + size > buffer.length) throw new WavFormatError(`invalid fmt chunk (size ${size})`);
      fmt = {
        size,
        audioFormat: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRateHz: buffer.readUInt32LE(body + 4),
        byteRate: buffer.readUInt32LE(body + 8),
        blockAlign: buffer.readUInt16LE(body + 12),
        bitsPerSample: buffer.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      if (body + size > buffer.length) throw new WavFormatError(`data chunk size ${size} exceeds file length ${buffer.length}`);
      dataOffset = body;
      dataSize = size;
      if (size % 2 === 1) {
        const message = "data chunk size is odd; trailing pad byte is not sample data";
        if (strict) throw new WavFormatError(message);
        warnings.push(message);
      }
    }
    position = body + size + (size % 2);
  }
  if (fmt === undefined) throw new WavFormatError("missing fmt chunk");
  if (dataOffset < 0) throw new WavFormatError("missing data chunk");
  if (dataOffset + dataSize !== buffer.length) {
    const message = `data chunk ends at ${dataOffset + dataSize}, file length is ${buffer.length}`;
    if (strict) throw new WavFormatError(message);
    warnings.push(message);
  }
  if (fmt.audioFormat !== 1) throw new WavFormatError(`unsupported audio format ${fmt.audioFormat} (expected PCM 1)`);
  if (fmt.bitsPerSample !== 16) throw new WavFormatError(`unsupported bit depth ${fmt.bitsPerSample} (expected 16)`);
  if (fmt.channels < 1 || fmt.channels > 2) throw new WavFormatError(`unsupported channel count ${fmt.channels}`);
  if (!Number.isInteger(fmt.blockAlign) || fmt.blockAlign !== fmt.channels * 2) {
    throw new WavFormatError(`blockAlign ${fmt.blockAlign} does not match ${fmt.channels} channel(s) of 16-bit PCM`);
  }
  if (fmt.byteRate !== fmt.sampleRateHz * fmt.blockAlign) {
    throw new WavFormatError(`byteRate ${fmt.byteRate} does not match sampleRateHz ${fmt.sampleRateHz} x blockAlign ${fmt.blockAlign}`);
  }
  if (!Number.isFinite(fmt.sampleRateHz) || fmt.sampleRateHz <= 0) throw new WavFormatError(`invalid sample rate ${fmt.sampleRateHz}`);
  if (dataSize % fmt.blockAlign !== 0) throw new WavFormatError(`data size ${dataSize} is not a whole number of frames`);
  const frames = dataSize / fmt.blockAlign;
  const channelData = Array.from({ length: fmt.channels }, (_, channel) => {
    const samples = new Int16Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
      samples[frame] = buffer.readInt16LE(dataOffset + frame * fmt.blockAlign + channel * 2);
    }
    return samples;
  });
  return {
    bytes: buffer,
    byteLength: buffer.length,
    riffSize,
    ...fmt,
    dataOffset,
    dataSize,
    frames,
    durationSeconds: frames / fmt.sampleRateHz,
    channelData,
    warnings,
  };
}

export function readWavFile(path, options = {}) {
  const wav = parseWav(readFileSync(path), options);
  return { ...wav, path };
}

/**
 * Equivalent of AudioBuffer.getChannelData for a parsed PCM16 WAV: float samples
 * scaled by 1/32768. Returns one Float32Array per channel.
 */
export function getChannelData(wav) {
  return wav.channelData.map((samples) => {
    const floats = new Float32Array(samples.length);
    for (let index = 0; index < samples.length; index += 1) floats[index] = samples[index] / INT16_SCALE;
    return floats;
  });
}

function channelPeakRms(samples) {
  let peak = 0;
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    sumSquares += value * value;
  }
  const rms = samples.length === 0 ? 0 : Math.sqrt(sumSquares / samples.length);
  return { peak: peak / INT16_SCALE, rms: rms / INT16_SCALE };
}

function dbfs(value) {
  return value > 0 ? 20 * Math.log10(value) : null;
}

/** Peak and RMS of a parsed WAV, across all channels, normalized to [-1, 1). */
export function wavStats(wav) {
  let peak = 0;
  let sumSquares = 0;
  let count = 0;
  for (const samples of wav.channelData) {
    const stats = channelPeakRms(samples);
    if (stats.peak > peak) peak = stats.peak;
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index] / INT16_SCALE;
      sumSquares += value * value;
      count += 1;
    }
  }
  const rms = count === 0 ? 0 : Math.sqrt(sumSquares / count);
  return {
    frames: wav.frames,
    sampleRateHz: wav.sampleRateHz,
    channels: wav.channels,
    durationSeconds: wav.durationSeconds,
    peak,
    peakDbfs: dbfs(peak),
    rms,
    rmsDbfs: dbfs(rms),
    nonSilent: peak > 0,
  };
}

/**
 * Structured comparison of two parsed WAVs.
 * The sample diff is measured on the stored Int16 values (LSB units), which is
 * the exact quantity the renderer writes; RMS values are normalized floats.
 */
export function compareWavs(a, b, options = {}) {
  const maxExamples = options.maxExamples ?? 20;
  const tolerance = { ...DEFAULT_WAV_TOLERANCE, ...(options.tolerance ?? {}) };
  const byteIdentical = a.bytes.equals(b.bytes);
  const headerIdentical = a.bytes.subarray(0, a.dataOffset).equals(b.bytes.subarray(0, b.dataOffset));
  const layoutMatches = a.channels === b.channels && a.sampleRateHz === b.sampleRateHz;
  const framesCompared = layoutMatches ? Math.min(a.frames, b.frames) : 0;
  const firstDifferences = [];
  let differentSamples = 0;
  let differentFrames = 0;
  let maxAbsDifference = 0;
  let sumAbsDifference = 0;
  let sumSquaredDifference = 0;
  let samplesCompared = 0;
  if (layoutMatches) {
    for (let frame = 0; frame < framesCompared; frame += 1) {
      let frameDifferent = false;
      for (let channel = 0; channel < a.channels; channel += 1) {
        const left = a.channelData[channel][frame];
        const right = b.channelData[channel][frame];
        const difference = Math.abs(left - right);
        samplesCompared += 1;
        sumAbsDifference += difference;
        sumSquaredDifference += difference * difference;
        if (difference !== 0) {
          differentSamples += 1;
          frameDifferent = true;
          if (maxAbsDifference < difference) maxAbsDifference = difference;
          if (firstDifferences.length < maxExamples) {
            firstDifferences.push({
              frame, channel, expected: left, actual: right, delta: right - left,
              timeSeconds: frame / a.sampleRateHz,
            });
          }
        }
      }
      if (frameDifferent) differentFrames += 1;
    }
  }
  const statsA = wavStats(a);
  const statsB = wavStats(b);
  const structuralMatch = layoutMatches && headerIdentical && a.frames === b.frames;
  const maxDifferentSamples = Math.floor(samplesCompared * tolerance.maxDifferentSamplesRatio);
  const outsideToleranceReasons = [];
  if (!structuralMatch) {
    if (!layoutMatches) outsideToleranceReasons.push("channel count or sample rate differs");
    if (!headerIdentical) outsideToleranceReasons.push("WAV header bytes differ");
    if (a.frames !== b.frames) outsideToleranceReasons.push(`frame count differs (${a.frames} vs ${b.frames})`);
  } else {
    if (differentSamples > maxDifferentSamples) {
      outsideToleranceReasons.push(`different samples ${differentSamples} > allowed ${maxDifferentSamples} (${tolerance.maxDifferentSamplesRatio * 100}%)`);
    }
    if (maxAbsDifference > tolerance.maxAbsDifferenceLsb) {
      outsideToleranceReasons.push(`max |diff| ${maxAbsDifference} LSB > allowed ${tolerance.maxAbsDifferenceLsb} LSB`);
    }
  }
  const withinTolerance = byteIdentical || (structuralMatch && outsideToleranceReasons.length === 0);
  return {
    byteIdentical,
    withinTolerance,
    verdict: byteIdentical ? "byte-identical" : withinTolerance ? "within-tolerance" : "outside-tolerance",
    outsideToleranceReasons,
    tolerance: {
      maxDifferentSamplesRatio: tolerance.maxDifferentSamplesRatio,
      maxAbsDifferenceLsb: tolerance.maxAbsDifferenceLsb,
      maxDifferentSamples,
    },
    headerIdentical,
    layoutMatches,
    structuralMatch,
    byteLength: { expected: a.byteLength, actual: b.byteLength },
    frames: { expected: a.frames, actual: b.frames },
    sampleRateHz: { expected: a.sampleRateHz, actual: b.sampleRateHz },
    channels: { expected: a.channels, actual: b.channels },
    framesCompared,
    framesOnlyInExpected: Math.max(0, a.frames - b.frames),
    framesOnlyInActual: Math.max(0, b.frames - a.frames),
    samplesCompared,
    differentSamples,
    differentFrames,
    differentPercent: samplesCompared === 0 ? null : (differentSamples / samplesCompared) * 100,
    maxAbsDifference,
    maxDifferenceNormalized: maxAbsDifference / INT16_SCALE,
    meanAbsDifferenceLsb: samplesCompared === 0 ? null : sumAbsDifference / samplesCompared,
    rmsDifferenceLsb: samplesCompared === 0 ? null : Math.sqrt(sumSquaredDifference / samplesCompared),
    rmsDifferenceNormalized: samplesCompared === 0 ? null : Math.sqrt(sumSquaredDifference / samplesCompared) / INT16_SCALE,
    firstDifferences,
    stats: { expected: statsA, actual: statsB },
  };
}

/** Human-readable one-line verdict used by validate.mjs and the CLI. */
export function describeComparison(comparison) {
  if (comparison.byteIdentical) {
    return `byte-identical (${comparison.byteLength.expected} bytes, ${comparison.frames.expected} frames)`;
  }
  const residual = `${comparison.differentSamples}/${comparison.samplesCompared} samples differ, max |diff| ${comparison.maxAbsDifference} LSB`;
  if (comparison.withinTolerance) {
    const tolerance = comparison.tolerance;
    return `within tolerance: ${residual} (allowed ${tolerance.maxDifferentSamples} samples at ${tolerance.maxDifferentSamplesRatio * 100}%, ${tolerance.maxAbsDifferenceLsb} LSB)`;
  }
  if (!comparison.structuralMatch) {
    return `outside tolerance (structural mismatch): ${comparison.outsideToleranceReasons.join("; ")}`;
  }
  return `outside tolerance: ${residual}; ${comparison.outsideToleranceReasons.join("; ")}`;
}

async function main(argv) {
  const paths = argv.filter((argument) => !argument.startsWith("--"));
  const expectByteIdentical = argv.includes("--expect-byte-identical");
  const expectWithinTolerance = argv.includes("--expect-within-tolerance");
  if (paths.length !== 2) {
    console.error("usage: node wav.mjs <expected.wav> <actual.wav> [--expect-byte-identical | --expect-within-tolerance]");
    return 2;
  }
  const [expectedPath, actualPath] = paths;
  const expected = readWavFile(expectedPath);
  const actual = readWavFile(actualPath);
  const comparison = compareWavs(expected, actual);
  const result = {
    expected: { path: expectedPath, sha256: sha256Bytes(expected.bytes), ...wavStats(expected) },
    actual: { path: actualPath, sha256: sha256Bytes(actual.bytes), ...wavStats(actual) },
    comparison,
    verdict: describeComparison(comparison),
  };
  console.log(JSON.stringify(result, null, 2));
  if (expectByteIdentical && !comparison.byteIdentical) return 1;
  if (expectWithinTolerance && !comparison.withinTolerance) return 1;
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}