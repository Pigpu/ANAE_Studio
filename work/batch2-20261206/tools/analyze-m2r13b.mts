// M2-R-13b WAV analysis: compares the two cold Chrome harness runs produced by
// work/m2-r-07-09/tools/render.mjs for the sample-player@0.2.0 fixtures.
//
//   node work/batch2-20261206/tools/analyze-m2r13b.mts
//
// Inputs:  evidence/m2r13b/render/run1/{results.json,*.wav}
//          evidence/m2r13b/render/run2/{results.json,*.wav}
//          evidence/m2r13b/event-traces.json (Node probe)
//          evidence/m2r13/... (13a recorded legacy WAV hash)
// Output:  evidence/m2r13b/wav-analysis.json
//
// What the checks prove:
//   * two cold sessions render every case byte-identically;
//   * the 0.3.0 subgraph expansion is byte-identical to the flat reference;
//   * an unconnected 0.2.0 instance is byte-identical to the untouched 0.1.0
//     legacy project, whose hash equals the 13a record (old WAV unchanged);
//   * with A stopped at 0.22 s the mixed WAV equals B alone and A alone is
//     silence: one instance stopping did not stop the other;
//   * looped repeats and replayed bursts are byte-identical PCM windows;
//   * a timeline start followed by a connection stop at the same instant is
//     silent, matching the probe's zero-length voice;
//   * the stereo output carries the same mono PCM in both channels.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13b");
const repoRoot = join(here, "..", "..", "..");
const run1Dir = join(evidence, "render", "run1");
const run2Dir = join(evidence, "render", "run2");
const inputsDir = join(evidence, "inputs");
const outputFile = join(evidence, "wav-analysis.json");

const SAMPLE_RATE = 48000;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const wavModule = await import(pathToFileURL(join(repoRoot, "work", "m2-r-07-09", "tools", "wav.mjs")).href);
const { parseWav } = wavModule;

const checks = [];
function record(name, ok, expected, actual) {
  checks.push({ name, ok, expected, actual });
}

function summary(directory) {
  const document = readJson(join(directory, "results.json"));
  return { document, byName: new Map(document.renders.map(entry => [entry.name, entry])) };
}
const run1 = summary(run1Dir);
const run2 = summary(run2Dir);
const names = [...run1.byName.keys()];
record("run 1: all browser renders succeed", run1.document.ok === true && names.length === 10, { ok: true, renders: 10 }, { ok: run1.document.ok, renders: names.length });
record("run 2: all browser renders succeed", run2.document.ok === true && run2.byName.size === 10, { ok: true, renders: 10 }, { ok: run2.document.ok, renders: run2.byName.size });

function wavOf(name, directory = run1Dir) {
  return parseWav(readFileSync(join(directory, `${name}.wav`)));
}
function int16Of(name, directory = run1Dir) {
  return wavOf(name, directory).channelData[0];
}
function frameAt(seconds) {
  return Math.round(seconds * SAMPLE_RATE);
}
function windowPcm(data, startSeconds, endSeconds) {
  const start = frameAt(startSeconds);
  const end = frameAt(endSeconds);
  const slice = data.subarray(start, end);
  return { start, end, bytes: Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength) };
}
function firstAudibleFrame(data) {
  for (let index = 0; index < data.length; index += 1) if (data[index] !== 0) return index;
  return -1;
}
/** Onsets: the first non-zero sample after at least `gapFrames` of exact silence. */
function audibleOnsets(data, gapFrames = 64) {
  const onsets = [];
  let zeroRun = 0;
  for (let index = 0; index < data.length; index += 1) {
    if (data[index] === 0) {
      zeroRun += 1;
      continue;
    }
    if (zeroRun >= gapFrames) onsets.push(index);
    zeroRun = 0;
  }
  return onsets;
}

// 1. Cold-session determinism across the two independent harness runs.
const crossRun = names.map(name => ({
  name,
  run1: run1.byName.get(name)?.sha256,
  run2: run2.byName.get(name)?.sha256,
}));
record(
  "a second cold harness run reproduces every render byte-for-byte",
  crossRun.every(entry => entry.run1 !== undefined && entry.run1 === entry.run2),
  "all sha256 pairs equal",
  crossRun,
);

// 2. Subgraph expansion equals the flat reference.
const flat = run1.byName.get("flat-independent");
const wrapped = run1.byName.get("wrapped-independent");
record(
  "the 0.3.0 definition with two internal 0.2.0 instances renders byte-identically to its flat reference",
  flat?.ok === true && wrapped?.ok === true && flat.sha256 === wrapped.sha256,
  "equal sha256",
  { flat: flat?.sha256, wrapped: wrapped?.sha256 },
);

// 3. 0.1.0 compatibility: 13a legacy hash, and 0.2.0-without-start equals it.
const legacy = run1.byName.get("legacy-010");
const autoplay = run1.byName.get("autoplay-020");
const m2r13Run1 = readJson(join(here, "..", "evidence", "m2r13", "render", "run1", "results.json"));
const m2r13Legacy = m2r13Run1.renders.find(entry => entry.name === "legacy-top-level");
record(
  "the old v4 top-level 0.1.0 project keeps the 13a WAV hash",
  legacy?.ok === true && legacy.sha256 === m2r13Legacy?.sha256,
  m2r13Legacy?.sha256,
  legacy?.sha256,
);
record(
  "an unconnected 0.2.0 instance renders byte-identically to the 0.1.0 project",
  autoplay?.ok === true && autoplay.sha256 === legacy?.sha256,
  legacy?.sha256,
  autoplay?.sha256,
);

// 4. One instance stops, the other continues.
const mix = int16Of("flat-independent");
const aOnly = int16Of("flat-independent-a");
const bOnly = int16Of("flat-independent-b");
const afterStopStart = frameAt(0.24);
const sumReading = (() => {
  let differentSamples = 0;
  let maxAbsDifference = 0;
  for (let index = 0; index < mix.length; index += 1) {
    const difference = Math.abs(aOnly[index] + bOnly[index] - mix[index]);
    if (difference > 0) {
      differentSamples += 1;
      if (difference > maxAbsDifference) maxAbsDifference = difference;
    }
  }
  return { frames: mix.length, differentSamples, maxAbsDifferenceLsb: maxAbsDifference };
})();
record(
  "the mixed two-instance WAV equals isolated A + isolated B within 16-bit rounding",
  sumReading.maxAbsDifferenceLsb <= 2,
  { maxAbsDifferenceLsb: "<= 2" },
  sumReading,
);
const aAfterStop = aOnly.subarray(afterStopStart);
const aSilentFrames = aAfterStop.reduce((count, value) => count + (value === 0 ? 1 : 0), 0);
record(
  "instance A is exactly silent after its stop event at 0.22 s",
  aSilentFrames === aAfterStop.length,
  { frames: 24000 - afterStopStart, silent: 24000 - afterStopStart },
  { frames: aAfterStop.length, silent: aSilentFrames },
);
let bAudibleAfter = 0;
let maxAfterDifference = 0;
let differentAfter = 0;
for (let index = afterStopStart; index < mix.length; index += 1) {
  if (bOnly[index] !== 0) bAudibleAfter += 1;
  const difference = Math.abs(bOnly[index] - mix[index]);
  if (difference !== 0) differentAfter += 1;
  if (difference > maxAfterDifference) maxAfterDifference = difference;
}
record(
  "instance B keeps sounding after A stops, and the mix equals B alone there",
  bAudibleAfter > 0 && maxAfterDifference <= 2,
  { bAudibleFrames: "> 0", maxAbsDifferenceLsb: "<= 2" },
  { bAudibleFrames: bAudibleAfter, differentSamplesVsMix: differentAfter, maxAbsDifferenceLsb: maxAfterDifference },
);

// 5. Loop repeats are byte-identical windows.
const loopWav = int16Of("flat-loop");
const loopWindows = [
  windowPcm(loopWav, 0.05, 0.15),
  windowPcm(loopWav, 0.15, 0.25),
  windowPcm(loopWav, 0.25, 0.35),
  windowPcm(loopWav, 0.35, 0.45),
].map(window => ({ startFrame: window.start, sha256: sha256(window.bytes) }));
const loopOnset = firstAudibleFrame(loopWav);
record(
  "four looped repeats are byte-identical PCM windows",
  new Set(loopWindows.map(window => window.sha256)).size === 1,
  "one sha256",
  loopWindows,
);
record(
  "the looped instance starts at its start event (0.05 s = frame 2400)",
  Math.abs(loopOnset - frameAt(0.05)) <= 3,
  frameAt(0.05),
  loopOnset,
);

// 6. Replayed bursts are byte-identical windows.
const replayWav = int16Of("flat-replay");
const replayFirst = windowPcm(replayWav, 0.05, 0.15);
const replaySecond = windowPcm(replayWav, 0.35, 0.45);
const replayOnsets = audibleOnsets(replayWav);
record(
  "a replay start reproduces the same burst PCM after the stop",
  sha256(replayFirst.bytes) === sha256(replaySecond.bytes),
  "equal sha256",
  { first: sha256(replayFirst.bytes), second: sha256(replaySecond.bytes), startFrames: [replayFirst.start, replaySecond.start] },
);
record(
  "the two replay bursts start at their start events (0.05 s and 0.35 s)",
  replayOnsets.length === 2
    && Math.abs(replayOnsets[0] - frameAt(0.05)) <= 3
    && Math.abs(replayOnsets[1] - frameAt(0.35)) <= 3,
  [frameAt(0.05), frameAt(0.35)],
  replayOnsets,
);

// 7. Same-instant ordering: timeline start then connection stop is silent.
const sameInstant = run1.byName.get("same-instant");
const sameInstantWav = wavOf("same-instant");
record(
  "timeline start followed by a same-instant connection stop renders silence",
  sameInstant?.ok === true && sameInstant.nonSilent === false && firstAudibleFrame(sameInstantWav.channelData[0]) === -1,
  { nonSilent: false, firstAudibleFrame: -1 },
  { nonSilent: sameInstant?.nonSilent, firstAudibleFrame: firstAudibleFrame(sameInstantWav.channelData[0]) },
);

// 8. Stereo output: both channels carry the same mono PCM.
const stereo = wavOf("stereo-loop");
const stereoLeft = stereo.channelData[0];
const stereoRight = stereo.channelData[1];
record(
  "the stereo render is 48 kHz with two identical channels carrying the mono loop PCM",
  stereo.channels === 2 && stereo.sampleRateHz === SAMPLE_RATE
    && sha256(Buffer.from(stereoLeft.buffer, stereoLeft.byteOffset, stereoLeft.byteLength))
      === sha256(Buffer.from(stereoRight.buffer, stereoRight.byteOffset, stereoRight.byteLength))
    && sha256(Buffer.from(stereoLeft.buffer, stereoLeft.byteOffset, stereoLeft.byteLength))
      === sha256(Buffer.from(loopWav.buffer, loopWav.byteOffset, loopWav.byteLength)),
  { channels: 2, leftEqualsRight: true, leftEqualsMonoLoop: true },
  {
    channels: stereo.channels,
    leftEqualsRight: sha256(Buffer.from(stereoLeft.buffer, stereoLeft.byteOffset, stereoLeft.byteLength))
      === sha256(Buffer.from(stereoRight.buffer, stereoRight.byteOffset, stereoRight.byteLength)),
    leftEqualsMonoLoop: sha256(Buffer.from(stereoLeft.buffer, stereoLeft.byteOffset, stereoLeft.byteLength))
      === sha256(Buffer.from(loopWav.buffer, loopWav.byteOffset, loopWav.byteLength)),
  },
);

// 9. The Node probe (event traces) passed and agrees with the WAV onsets.
const traceFile = join(evidence, "event-traces.json");
const traces = existsSync(traceFile) ? readJson(traceFile) : undefined;
record(
  "the Node event-trace probe passes",
  traces?.allPassed === true,
  true,
  traces === undefined ? "event-traces.json missing" : { allPassed: traces.allPassed, checks: traces.checks?.length, failed: traces.failed },
);
if (traces !== undefined) {
  const loopTrace = traces.traces?.["flat-loop"]?.instances?.[0]?.voices?.[0];
  record(
    "the WAV loop start matches the probe voice schedule",
    loopTrace !== undefined && Math.abs(loopTrace.startAt - loopOnset / SAMPLE_RATE) <= 3 / SAMPLE_RATE,
    loopTrace,
    { wavOnsetSeconds: loopOnset / SAMPLE_RATE },
  );
  const wrappedVsFlat = traces.traces?.["wrapped-independent"]?.instances?.map(instance => instance.voices);
  const flatVsFlat = traces.traces?.["flat-independent"]?.instances?.map(instance => instance.voices);
  record(
    "the probe reports identical transport voices for the wrapped and flat two-instance projects",
    JSON.stringify(wrappedVsFlat) === JSON.stringify(flatVsFlat),
    flatVsFlat,
    wrappedVsFlat,
  );
}

// 10. The generated fixtures are still the bytes the manifest recorded.
const manifest = readJson(join(inputsDir, "manifest.json"));
const inputHashes = {};
let inputsUnchanged = true;
for (const [name, expected] of Object.entries(manifest.inputs)) {
  const actual = sha256(readFileSync(join(inputsDir, name)));
  inputHashes[name] = actual;
  if (actual !== expected) inputsUnchanged = false;
}
record("every generated fixture is unchanged from the recorded manifest", inputsUnchanged, true, inputHashes);

// ---------------------------------------------------------------------------
// Output document.
// ---------------------------------------------------------------------------

const allPassed = checks.every(check => check.ok);
const renderSummary = names.map(name => {
  const entry = run1.byName.get(name);
  return {
    name, ok: entry.ok, sha256: entry.sha256, frames: entry.frames, channels: entry.channels,
    sampleRateHz: entry.sampleRateHz, peak: entry.peak, rms: entry.rms,
  };
});
const document = {
  schemaVersion: "anae-m2r13b-wav-analysis/v1",
  generatedAt: new Date().toISOString(),
  allPassed,
  checks,
  failed: checks.filter(check => !check.ok).map(check => check.name),
  runs: {
    run1: { ok: run1.document.ok, results: "render/run1/results.json" },
    run2: { ok: run2.document.ok, results: "render/run2/results.json" },
  },
  environment: run1.document.environment,
  renders: renderSummary,
  crossRun,
  legacy010: { sha256: legacy?.sha256, thirteenASha256: m2r13Legacy?.sha256, frames: legacy?.frames, sampleRateHz: legacy?.sampleRateHz, channels: legacy?.channels },
  autoplay020: { sha256: autoplay?.sha256, frames: autoplay?.frames },
  instanceSum: sumReading,
  afterStop: {
    stopSeconds: 0.22, windowStartSeconds: 0.24,
    aSilentFrames, aWindowFrames: aAfterStop.length,
    bAudibleFrames: bAudibleAfter, differentSamplesVsMix: differentAfter, maxAbsDifferenceLsb: maxAfterDifference,
  },
  loopWindows,
  loopOnsetFrame: loopOnset,
  replayWindows: { first: replayFirst.start, second: replaySecond.start, sha256: [sha256(replayFirst.bytes), sha256(replaySecond.bytes)] },
  replayOnsetFrames: replayOnsets,
  stereo: { channels: stereo.channels, frames: stereo.frames, sampleRateHz: stereo.sampleRateHz, sha256: run1.byName.get("stereo-loop")?.sha256 },
  inputHashes,
  wavFiles: Object.fromEntries(names.map(name => {
    const wav = wavOf(name);
    return [name, { frames: wav.frames, sampleRateHz: wav.sampleRateHz, channels: wav.channels, sha256: run1.byName.get(name)?.sha256 }];
  })),
};
mkdirSync(evidence, { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  allPassed, checks: checks.length, failed: document.failed, output: outputFile,
}, null, 2));
if (!allPassed) process.exitCode = 1;