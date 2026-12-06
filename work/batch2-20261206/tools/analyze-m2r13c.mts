// M2-R-13c WAV analysis: nested definition + material transfer/stereo.
//
//   node work/batch2-20261206/tools/analyze-m2r13c.mts

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWavs, describeComparison, getChannelData, readWavFile } from "../../../work/m2-r-07-09/tools/wav.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r13c");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function loadResults(dir) {
  const results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  const byName = new Map(results.renders.map(render => [render.name, render]));
  const load = (name) => {
    const entry = byName.get(name);
    if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
      throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
    }
    return { entry, wav: readWavFile(join(dir, entry.wav)) };
  };
  return { results, load };
}

function toneAmplitude(values, sampleRateHz, frequencyHz) {
  const omega = (2 * Math.PI * frequencyHz) / sampleRateHz;
  let real = 0;
  let imaginary = 0;
  for (let index = 0; index < values.length; index += 1) {
    real += values[index] * Math.cos(omega * index);
    imaginary += values[index] * Math.sin(omega * index);
  }
  return (2 * Math.hypot(real, imaginary)) / values.length;
}

const mono = loadResults(join(evidence, "render/mono"));
const stereo = loadResults(join(evidence, "render/stereo"));
const pair = (left, right) => {
  const a = mono.load(left).wav;
  const b = mono.load(right).wav;
  return { left, right, ...compareWavs(a, b), detail: describeComparison(compareWavs(a, b)) };
};
const nested = mono.load("nested-multilayer");
const reopened = mono.load("nested-reopened");
const transferred = mono.load("nested-transferred");
const stereoFile = stereo.load("stereo-multi").wav;
const stereoReopened = stereo.load("stereo-multi-reopened").wav;
const [leftSamples, rightSamples] = getChannelData(stereoFile);

const manifest = JSON.parse(readFileSync(join(evidence, "inputs/manifest.json"), "utf8"));
const fileHash = (name) => sha256(readFileSync(join(evidence, "inputs", name)));

const comparisons = [
  { purpose: "two-level nested definition sample vs flat reference", ...pair("nested-multilayer", "flat-nested") },
];
const checks = {
  nestedVsFlatByteIdentical: comparisons[0].byteIdentical === true,
  nestedReopenSameHash: nested.entry.sha256 === reopened.entry.sha256,
  nestedTransferredSameHash: nested.entry.sha256 === transferred.entry.sha256,
  nestedWavNonSilent: nested.entry.peak > 0.01,
  manifestHashesStable: fileHash("nested-multilayer-v4.json") === manifest.projects["nested-multilayer-v4.json"],
  stereoOutputIsStereo: stereoFile.channels === 2,
  stereoFrames: stereoFile.frames === 12000,
  // The stereo asset contributes 220 Hz only to the left channel and 330 Hz
  // only to the right; the mono hit adds 220 Hz to both.
  stereoLeft220Combined: toneAmplitude(leftSamples, 48000, 220) > 0.6,
  stereoRight330Only: Math.abs(toneAmplitude(rightSamples, 48000, 330) - 0.4) < 0.05,
  stereoRight220Mono: toneAmplitude(rightSamples, 48000, 220) > 0.1 && toneAmplitude(rightSamples, 48000, 220) < 0.3,
  stereoLeft330Absent: toneAmplitude(leftSamples, 48000, 330) < 0.05,
  stereoChannelsDiffer: leftSamples.some((value, index) => value !== rightSamples[index]),
  stereoReopenSameHash: stereo.load("stereo-multi").entry.sha256 === stereo.load("stereo-multi-reopened").entry.sha256,
  stereoProjectHasTwoAssets: manifest.expected.stereoAssets === 2,
  nestedProjectHasTwoDefinitions: manifest.expected.nestedDefinitions === 2,
};
const analysis = {
  analysis: "m2-r-13c-sample-dependency-session",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input.json && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input-stereo.json && node work/batch2-20261206/tools/analyze-m2r13c.mts",
  runConditions: {
    backend: "webaudio", executionPath: "plan (editor preview adapter)",
    browser: "Chrome 158 headless-new", mode: "offline",
    mono: { sampleRateHz: 48000, channels: 1 },
    stereo: { sampleRateHz: 48000, channels: 2 },
  },
  comparisons,
  hashes: {
    nested: nested.entry.sha256,
    nestedReopened: reopened.entry.sha256,
    nestedTransferred: transferred.entry.sha256,
    stereoMulti: stereo.load("stereo-multi").entry.sha256,
    stereoReopened: stereoReopened === undefined ? null : stereo.load("stereo-multi-reopened").entry.sha256,
    fixtureNested: fileHash("nested-multilayer-v4.json"),
    fixtureStereo: fileHash("stereo-multi-v4.json"),
  },
  stereoReadings: {
    leftTone220: toneAmplitude(leftSamples, 48000, 220),
    rightTone220: toneAmplitude(rightSamples, 48000, 220),
    leftTone330: toneAmplitude(leftSamples, 48000, 330),
    rightTone330: toneAmplitude(rightSamples, 48000, 330),
    frames: stereoFile.frames,
    channels: stereoFile.channels,
  },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, checks }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;