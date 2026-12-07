// Analyse the M2-R-14 Chrome WAV evidence produced by the independent consumer
// example. Reads only recorded readings: render results, WAV bytes, the Node
// event trace and the SDK report. Writes evidence/m2r14/wav-analysis.json.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const evidence = join(root, "work", "batch3-20261206", "evidence", "m2r14");
const casesDir = join(root, "examples", "subgraph-sdk", "out");
const wavDir = join(evidence, "wav");

interface RenderResult {
  readonly name: string;
  readonly mode: string;
  readonly wav: string;
  readonly sha256: string;
  readonly frames: number;
  readonly sampleRateHz: number;
  readonly channels: number;
  readonly peak: number;
  readonly rms: number;
}

interface Check {
  readonly case: string;
  readonly check: string;
  readonly ok: boolean;
  readonly actual: unknown;
  readonly expected: unknown;
}

interface CaseSpec {
  readonly id: string;
  readonly mode: string;
  readonly covers: readonly string[];
  readonly durationSeconds: number;
  readonly expect: Record<string, unknown>;
}

function fail(message: string): never {
  throw new Error(`analysis input error: ${message}`);
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function parsePcm16Wav(path: string): { sampleRate: number; channels: number; samples: Float32Array } {
  const bytes = readFileSync(path);
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
    fail(`${path} is not a RIFF/WAVE file`);
  }
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      sampleRate = bytes.readUInt32LE(body + 4);
      channels = bytes.readUInt16LE(body + 2);
    } else if (id === "data") {
      dataOffset = body;
      dataSize = size;
    }
    offset = body + size + (size % 2);
  }
  if (sampleRate === 0 || dataOffset < 0) fail(`${path} has no fmt/data chunk`);
  const frames = dataSize / (channels * 2);
  const samples = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    samples[frame] = bytes.readInt16LE(dataOffset + frame * channels * 2) / 32768;
  }
  return { sampleRate, channels, samples };
}

function windowRms(samples: Float32Array, sampleRate: number, startSeconds: number, endSeconds: number): number {
  const start = Math.max(0, Math.round(startSeconds * sampleRate));
  const end = Math.min(samples.length, Math.round(endSeconds * sampleRate));
  if (end <= start) return 0;
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += samples[index]! * samples[index]!;
  return Math.sqrt(sum / (end - start));
}

function maxAbs(samples: Float32Array, from: number, to: number): number {
  let peak = 0;
  for (let index = from; index < Math.min(to, samples.length); index += 1) peak = Math.max(peak, Math.abs(samples[index]!));
  return peak;
}

function goertzelAmplitude(samples: Float32Array, sampleRate: number, frequency: number): number {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let index = 0; index < samples.length; index += 1) {
    s0 = samples[index]! + coefficient * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coefficient * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / samples.length;
}

function shaResults(path: string): Map<string, RenderResult> {
  const value = readJson<{ renders?: RenderResult[]; results?: RenderResult[] }>(path);
  const list = value.renders ?? value.results;
  if (!Array.isArray(list)) fail("results.json has no renders array");
  return new Map(list.filter((item) => (item as { ok?: boolean }).ok !== false).map((item) => [item.name, item]));
}

const checks: Check[] = [];
function check(name: string, id: string, ok: boolean, actual: unknown, expected: unknown): void {
  checks.push({ case: name, check: id, ok, actual, expected });
}

const results = shaResults(join(wavDir, "results.json"));
const cases = readJson<{ cases: CaseSpec[] }>(join(casesDir, "cases.json")).cases;
const eventTrace = readJson<{ allPassed: boolean; scheduledGateAutomation: { timeSeconds: number; open: boolean }[] }>(
  join(casesDir, "event-traces.json"),
);
const sdkReport = readJson<Record<string, any>>(join(casesDir, "sdk-report.json"));

const wavs = new Map<string, { sampleRate: number; channels: number; samples: Float32Array }>();
function wavOf(name: string) {
  if (wavs.has(name)) return wavs.get(name)!;
  const result = results.get(name);
  if (result === undefined) fail(`no render result for ${name}`);
  const wav = parsePcm16Wav(join(wavDir, result.wav));
  wavs.set(name, wav);
  return wav;
}

// 1) Every case rendered with the requested frame count and a non-zero result.
for (const spec of cases) {
  const result = results.get(spec.id);
  check(spec.id, "rendered", result !== undefined, result === undefined ? null : result.sha256, "one WAV per case");
  if (result === undefined) continue;
  const expectedFrames = Math.round(spec.durationSeconds * 48000);
  check(spec.id, "frames", result.frames === expectedFrames, result.frames, expectedFrames);
  check(spec.id, "sampleRateHz", result.sampleRateHz === 48000, result.sampleRateHz, 48000);
  check(spec.id, "channels", result.channels === 1, result.channels, 1);
  const wav = wavOf(spec.id);
  check(spec.id, "notClipped", result.peak < 0.999, result.peak, "< 0.999");
  if (spec.expect.nonSilent === true) {
    check(spec.id, "nonSilent", result.peak > 0.001, result.peak, "> 0.001");
    check(spec.id, "decodedFramesMatch", wav.samples.length === expectedFrames, wav.samples.length, expectedFrames);
  }
  const silence = spec.expect.silentBeforeSeconds;
  if (typeof silence === "number") {
    const silentSamples = Math.round(Math.max(0, silence - 0.005) * 48000);
    const peak = maxAbs(wav.samples, 0, silentSamples);
    check(spec.id, "silentBeforeEvent", peak < 0.01, Number(peak.toFixed(6)), `< 0.01 in first ${silentSamples} frames`);
  }
  const mod = spec.expect.modulationRatio as { minimum: number } | undefined;
  if (mod !== undefined) {
    const windows: number[] = [];
    const start = 0.05;
    const span = spec.durationSeconds - start - 0.02;
    for (let index = 0; index < 5; index += 1) {
      windows.push(windowRms(wav.samples, 48000, start + (span * index) / 5, start + (span * (index + 1)) / 5));
    }
    const finite = windows.filter((value) => value > 1e-6);
    const ratio = finite.length === 0 ? 0 : Math.max(...finite) / Math.min(...finite);
    check(spec.id, "modulationRatio", ratio >= mod.minimum, Number(ratio.toFixed(3)), `>= ${mod.minimum}`);
  }
  const equal = spec.expect.equalsShaOf;
  if (typeof equal === "string") {
    const other = results.get(equal);
    check(spec.id, "wavIdenticalTo", other !== undefined && other.sha256 === result.sha256,
      { self: result.sha256, other: other?.sha256 ?? null }, `same sha256 as ${equal}`);
  }
}

// 2) Peak ratio for two identical sample instances (H) and per-instance sums (I).
for (const spec of cases) {
  const ratio = spec.expect.peakRatioTo as { case: string; minimum: number; maximum: number } | undefined;
  if (ratio === undefined) continue;
  const self = results.get(spec.id);
  const other = results.get(ratio.case);
  if (self === undefined || other === undefined) {
    check(spec.id, "peakRatioTo", false, null, ratio);
    continue;
  }
  const value = self.peak / other.peak;
  check(spec.id, "peakRatioTo", value >= ratio.minimum && value <= ratio.maximum, Number(value.toFixed(3)),
    `${ratio.minimum}..${ratio.maximum} vs ${ratio.case}`);
}
for (const spec of cases) {
  const sumOf = spec.expect.sumOf as string[] | undefined;
  if (sumOf === undefined) continue;
  const combined = wavOf(spec.id).samples;
  const parts = sumOf.map((name) => wavOf(name).samples);
  let differing = 0;
  let maximum = 0;
  for (let index = 0; index < combined.length; index += 1) {
    const sum = parts.reduce((total, part) => total + (part[index] ?? 0), 0);
    const bounded = Math.max(-1, Math.min(1, sum));
    const difference = Math.abs(Math.round(bounded * 32767) - Math.round(combined[index]! * 32767));
    if (difference > 0) differing += 1;
    maximum = Math.max(maximum, difference);
  }
  // Two separately rounded PCM16 renders summed in one mixer can differ from a
  // single rounded mixed render by 1 LSB on any frame; the per-frame signal is
  // still identical within one quantization step, which is what "independent
  // instances add up" means for integer PCM.
  check(spec.id, "sumOfComponents", maximum <= 2 && differing / combined.length < 0.5,
    { maxDeltaLsb: maximum, differing, frames: combined.length },
    "max <= 2 LSB and fewer than half the frames differ by rounding");
}

// 3) Tone presence and independence for case I.
for (const spec of cases) {
  const tones = spec.expect.tones as { frequency: number; minimumShare: number }[] | undefined;
  if (tones !== undefined) {
    const wav = wavOf(spec.id);
    const amplitudes = tones.map((tone) => goertzelAmplitude(wav.samples, 48000, tone.frequency));
    const total = amplitudes.reduce((sum, value) => sum + value, 0);
    tones.forEach((tone, index) => {
      const share = total === 0 ? 0 : amplitudes[index]! / total;
      check(spec.id, `toneShare:${tone.frequency}`, share >= tone.minimumShare, Number(share.toFixed(3)), `>= ${tone.minimumShare}`);
    });
  }
  const tone = spec.expect.tone as { frequency: number; maximumOtherShare: number } | undefined;
  if (tone !== undefined) {
    const wav = wavOf(spec.id);
    const target = goertzelAmplitude(wav.samples, 48000, tone.frequency);
    const other = goertzelAmplitude(wav.samples, 48000, tone.frequency === 220 ? 330 : 220);
    const share = target + other === 0 ? 0 : target / (target + other);
    check(spec.id, "singleInstanceTone", share >= 1 - tone.maximumOtherShare, Number(share.toFixed(3)),
      `target share >= ${1 - tone.maximumOtherShare}`);
  }
}

// 4) Node event trace and SDK report readings.
check("event-trace", "allPassed", eventTrace.allPassed === true, eventTrace.allPassed, true);
const opens = eventTrace.scheduledGateAutomation.filter((event) => event.open && Math.abs(event.timeSeconds - 0.05) < 1e-6);
check("event-trace", "twoScheduledOpensAt0.05", opens.length === 2, opens.length, 2);
check("sdk-report", "aToICoverage", sdkReport.definitions?.aToICoverage?.A?.length > 0
  && "ABCDEFGHI".split("").every((letter) => (sdkReport.definitions?.aToICoverage?.[letter]?.length ?? 0) > 0),
  sdkReport.definitions?.aToICoverage ?? null, "every letter A–I has at least one case");
check("sdk-report", "v4ReadOk", sdkReport.v4RoundTrip?.readOk === true, sdkReport.v4RoundTrip, "readOk true");
check("sdk-report", "sampleContentIdentity", sdkReport.v4RoundTrip?.sampleContentIdentityMatches === true,
  sdkReport.v4RoundTrip?.sampleContentIdentityMatches, true);
check("sdk-report", "combinedValidation", sdkReport.validation?.combinedOk === true, sdkReport.validation ?? null, "ok");
check("sdk-report", "sharedControlSingleSource",
  Array.isArray(sdkReport.controlObservations?.shared)
    && sdkReport.controlObservations.shared.length === 2
    && sdkReport.controlObservations.shared.every((link: { sourceNodeId: string }) => link.sourceNodeId === "lfo"),
  sdkReport.controlObservations?.shared ?? null, "two shared links from lfo");
check("sdk-report", "independentControlTwoSources",
  Array.isArray(sdkReport.controlObservations?.independent)
    && new Set(sdkReport.controlObservations.independent.map((link: { sourceNodeId: string }) => link.sourceNodeId)).size === 2,
  sdkReport.controlObservations?.independent ?? null, "two independent source node ids");
check("sdk-report", "definitionUpgradeDoesNotTouchOldCalls",
  sdkReport.transactions?.oldCallVersionUnaffected === "0.1.0"
    && sdkReport.transactions?.upgradeBreakingDiagnostics === 0
    && sdkReport.transactions?.upgradedCallVersion === "0.2.0",
  sdkReport.transactions ?? null, "old call stays 0.1.0 until explicit upgrade");
check("sdk-report", "staleEditRejected",
  sdkReport.transactions?.staleEditCode === "REVISION_CONFLICT",
  sdkReport.transactions?.staleEditCode ?? null, "REVISION_CONFLICT");
check("sdk-report", "editReplayAndUndo",
  sdkReport.transactions?.replayedEdit === true
    && sdkReport.transactions?.undoOk === true
    && sdkReport.transactions?.undoRestoredCallVersion === "0.1.0"
    && typeof sdkReport.transactions?.undoRestoredRevision?.graphRevision === "number"
    && sdkReport.transactions.undoRestoredRevision.graphRevision >= 1,
  {
    replayed: sdkReport.transactions?.replayedEdit,
    undoOk: sdkReport.transactions?.undoOk,
    callVersion: sdkReport.transactions?.undoRestoredCallVersion,
    revision: sdkReport.transactions?.undoRestoredRevision,
  },
  "replay recognised; undo restored the 0.1.0 call and published a monotonic new revision");check("sdk-report", "subgraphCatalogStructuralOnly",
  sdkReport.catalog?.sourceEntry?.measured?.status === "structural",
  sdkReport.catalog?.sourceEntry?.measured?.status ?? null, "structural");

const failures = checks.filter((item) => !item.ok);
const analysis = {
  schema: "anae-m2r-14-wav-analysis/v1",
  device: results.get("a-source") === undefined ? "unknown" : "Chrome offline 48 kHz mono (work/m2-r-07-09/tools/render.mjs)",
  inputs: {
    renderResults: "wav/results.json",
    cases: "examples/subgraph-sdk/out/cases.json",
    eventTrace: "examples/subgraph-sdk/out/event-traces.json",
    sdkReport: "examples/subgraph-sdk/out/sdk-report.json",
  },
  allPassed: failures.length === 0,
  totals: { checks: checks.length, passed: checks.length - failures.length, failed: failures.length, cases: cases.length },
  caseHashes: Object.fromEntries([...results.entries()].map(([name, result]) => [name, {
    sha256: result.sha256, frames: result.frames, peak: result.peak, rms: result.rms,
  }])),
  checks,
};
writeFileSync(join(evidence, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, totals: analysis.totals, failures: failures.slice(0, 10) }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;