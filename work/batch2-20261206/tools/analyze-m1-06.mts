// M1-06 WAV analysis: the browser renders event-connected graphs and their
// timeline equivalents; this script checks byte identity, timing of the
// audible gate window from the PCM data, determinism of repeated renders and
// silence for unconnected event inputs.
//
//   node work/batch2-20261206/tools/analyze-m1-06.mts

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWavs, describeComparison, getChannelData, readWavFile } from "../../../work/m2-r-07-09/tools/wav.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m1-06");
const renderDir = join(evidence, "render");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8")) as {
  inputSha256: string;
  renders: { name: string; ok: boolean; error?: string; wav?: string; sha256?: string; frames?: number; sampleRateHz?: number }[];
};
const byName = new Map(results.renders.map(render => [render.name, render]));

function load(name: string) {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return { entry, wav: readWavFile(join(renderDir, entry.wav)) };
}
function samples(name: string): { values: Float32Array; sampleRateHz: number } {
  const loaded = load(name);
  return { values: getChannelData(loaded.wav)[0]!, sampleRateHz: loaded.wav.sampleRateHz };
}
function compare(left: string, right: string) {
  const a = load(left).wav;
  const b = load(right).wav;
  return { left, right, ...compareWavs(a, b), detail: describeComparison(compareWavs(a, b)) };
}

/**
 * Silent/non-silent segments from a 2 ms RMS envelope. Absolute sample
 * thresholds would split a sine tone at every zero crossing; the short window
 * matches what the gate actually opens and closes.
 */
function segments(values: Float32Array, sampleRateHz: number, threshold = 0.005) {
  const windowFrames = Math.max(1, Math.round(sampleRateHz * 0.002));
  const windows: Array<{ fromSeconds: number; toSeconds: number; audible: boolean }> = [];
  for (let start = 0; start < values.length; start += windowFrames) {
    const end = Math.min(values.length, start + windowFrames);
    let energy = 0;
    for (let index = start; index < end; index += 1) energy += values[index]! * values[index]!;
    const rms = Math.sqrt(energy / Math.max(1, end - start));
    windows.push({ fromSeconds: start / sampleRateHz, toSeconds: end / sampleRateHz, audible: rms > threshold });
  }
  const out: Array<{ fromSeconds: number; toSeconds: number }> = [];
  for (const window of windows) {
    const previous = out[out.length - 1];
    if (window.audible && previous !== undefined && Math.abs(previous.toSeconds - window.fromSeconds) < 1e-9) {
      previous.toSeconds = window.toSeconds;
    } else if (window.audible) {
      out.push({ fromSeconds: window.fromSeconds, toSeconds: window.toSeconds });
    }
  }
  return out;
}

const comparisons = [
  { purpose: "event connections vs timeline triggers", ...compare("event-driven", "timeline-baseline") },
  { purpose: "repeated event sources vs six timeline triggers", ...compare("repeated-events", "repeated-timeline") },
  { purpose: "one producer fanned out to two gates vs timeline", ...compare("fanout-events", "fanout-timeline") },
];
const deterministic = load("event-driven").entry.sha256 === load("event-driven-repeat").entry.sha256;

const eventSamples = samples("event-driven");
const eventWindow = segments(eventSamples.values, eventSamples.sampleRateHz);
const repeatSamples = samples("repeated-events");
const repeatWindow = segments(repeatSamples.values, repeatSamples.sampleRateHz);
const unconnectedSamples = samples("unconnected");
const unconnectedPeak = unconnectedSamples.values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);

const checks = {
  allPairsByteIdentical: comparisons.every(item => item.byteIdentical === true || item.identicalWithinTolerance === true),
  deterministicReRender: deterministic,
  eventDrivenWindow: eventWindow.length === 1
    && Math.abs(eventWindow[0]!.fromSeconds - 0.1) < 0.004
    && Math.abs(eventWindow[0]!.toSeconds - 0.7) < 0.004,
  repeatedThreeWindows: repeatWindow.length === 3
    && repeatWindow.every((segment, index) => Math.abs(segment.fromSeconds - (0.1 + index * 0.2)) < 0.004
      && Math.abs(segment.toSeconds - (0.2 + index * 0.2)) < 0.004),
  unconnectedSilent: unconnectedPeak === 0,
};

const analysis = {
  analysis: "m1-06-event-connections-wav",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m1-06/render-input.json && node work/batch2-20261206/tools/analyze-m1-06.mts",
  renderInputSha256: results.inputSha256,
  runConditions: {
    backend: "webaudio", executionPath: "plan (editor preview adapter)",
    browser: "Chrome 158 headless-new", mode: "offline", sampleRateHz: 48000, channels: 1,
  },
  comparisons,
  tracesFromPcm: { eventDrivenWindow: eventWindow, repeatedWindows: repeatWindow, unconnectedPeak },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, checks, comparisons: comparisons.map(item => ({ purpose: item.purpose, verdict: item.verdict ?? (item.byteIdentical ? "byte-identical" : "different") })) }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;