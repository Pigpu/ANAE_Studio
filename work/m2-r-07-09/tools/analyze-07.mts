// M2-R-07 WAV analysis: flat-vs-encapsulated equality, tail identity, and
// multi-input/multi-output routing evidence.
//
//   node work/m2-r-07-09/tools/analyze-07.mts
//
// Reads the render results and WAV files written by tools/render.mjs, compares
// the declared pairs and writes results/m2r07-analysis.json.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWavs, describeComparison, getChannelData, readWavFile, wavStats } from "./wav.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const renderDir = join(root, "results/m2r07-render");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8")) as {
  renders: { name: string; ok: boolean; error?: string; wav?: string }[];
};
const byName = new Map(results.renders.map(render => [render.name, render]));

function requireOk(name: string): { name: string; wav: string } {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return { name: entry.name, wav: entry.wav };
}

function load(name: string) {
  return readWavFile(join(renderDir, requireOk(name).wav));
}

function compare(left: string, right: string) {
  const a = load(left);
  const b = load(right);
  return { left, right, ...compareWavs(a, b), detail: describeComparison(compareWavs(a, b)) };
}

function samples(name: string): Float32Array {
  return getChannelData(load(name))[0]!;
}

/** Amplitude of one frequency over a window, using a raw DFT bin. */
function toneAmplitude(values: Float32Array, sampleRateHz: number, frequencyHz: number, fromSeconds: number, toSeconds: number): number {
  const start = Math.max(0, Math.floor(fromSeconds * sampleRateHz));
  const end = Math.min(values.length, Math.floor(toSeconds * sampleRateHz));
  const omega = (2 * Math.PI * frequencyHz) / sampleRateHz;
  let real = 0;
  let imaginary = 0;
  let count = 0;
  for (let index = start; index < end; index += 1) {
    const phase = omega * (index - start);
    real += values[index]! * Math.cos(phase);
    imaginary += values[index]! * Math.sin(phase);
    count += 1;
  }
  return count === 0 ? 0 : (2 * Math.hypot(real, imaginary)) / count;
}

function tailSeconds(values: Float32Array, sampleRateHz: number, threshold = 2 / 32768): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (Math.abs(values[index]!) > threshold) return index / sampleRateHz;
  }
  return 0;
}

function rmsWindow(values: Float32Array, sampleRateHz: number, fromSeconds: number, toSeconds: number): number {
  const start = Math.max(0, Math.floor(fromSeconds * sampleRateHz));
  const end = Math.min(values.length, Math.floor(toSeconds * sampleRateHz));
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += values[index]! * values[index]!;
  return end <= start ? 0 : Math.sqrt(sum / (end - start));
}

const withinTolerance = (comparison: ReturnType<typeof compare>) => comparison.withinTolerance === true;

const equalityChecks = [
  { purpose: "zero-input source: flat graph vs subgraph expansion", pair: ["source-flat", "source-wrapped"] },
  { purpose: "effect chain and tail: flat graph vs subgraph expansion", pair: ["chain-flat", "chain-wrapped"] },
  { purpose: "display-name change has no audio effect", pair: ["chain-wrapped", "chain-renamed"] },
  { purpose: "saved v4 project reopened and rendered", pair: ["chain-wrapped", "chain-saved"] },
  { purpose: "legacy 0.1.0 definition expands to the same audio as the flat manual graph", pair: ["legacy-flat", "legacy-wrapped"] },
  { purpose: "deterministic delay tail: flat one-shot chain vs subgraph expansion", pair: ["chain-tail-flat", "chain-tail-wrapped"] },
  { purpose: "reverb chain tail with the same effective node IDs", pair: ["reverb-chain-flat-sameid", "reverb-chain-wrapped"] },
  { purpose: "multi-output routing: swapped sources follow the port mapping", pair: ["dual-b", "dual-swapped"] },
  { purpose: "optional audio input left unconnected uses the mixer empty lane", pair: ["optional-lane-flat", "optional-lane-wrapped"] },
  { purpose: "one connected lane keeps the all-optional mixer executable", pair: ["mixer-one-lane-flat", "mixer-one-lane-wrapped"] },
  { purpose: "fixed internal source keeps the all-optional mixer executable", pair: ["mixer-fixed-source-flat", "mixer-fixed-source-wrapped"] },
];

const comparisons = equalityChecks.map(check => ({
  purpose: check.purpose,
  ...(() => {
    const comparison = compare(check.pair[0]!, check.pair[1]!);
    return {
      left: comparison.left,
      right: comparison.right,
      byteIdentical: comparison.byteIdentical,
      differentSamples: comparison.differentSamples,
      maxAbsDifference: comparison.maxAbsDifferenceLsb,
      withinTolerance: comparison.withinTolerance,
      verdict: comparison.withinTolerance ? "identical-within-tolerance" : "outside-tolerance",
    };
  })(),
}));

const dual = {
  windowSeconds: [0.05, 0.45] as const,
  "dual-a": { amplitude220: toneAmplitude(samples("dual-a"), 48000, 220, 0.05, 0.45), amplitude660: toneAmplitude(samples("dual-a"), 48000, 660, 0.05, 0.45) },
  "dual-b": { amplitude220: toneAmplitude(samples("dual-b"), 48000, 220, 0.05, 0.45), amplitude660: toneAmplitude(samples("dual-b"), 48000, 660, 0.05, 0.45) },
  "dual-swapped": { amplitude220: toneAmplitude(samples("dual-swapped"), 48000, 220, 0.05, 0.45), amplitude660: toneAmplitude(samples("dual-swapped"), 48000, 660, 0.05, 0.45) },
  "dual-mixed": { amplitude220: toneAmplitude(samples("dual-mixed"), 48000, 220, 0.05, 0.45), amplitude660: toneAmplitude(samples("dual-mixed"), 48000, 660, 0.05, 0.45) },
};

const chainFlatSamples = samples("chain-tail-flat");
const chainWrappedSamples = samples("chain-tail-wrapped");
const reverbSameId = samples("reverb-chain-wrapped");
const reverbNatural = samples("reverb-chain-flat-natural");

const reverbNaturalObservation = compare("reverb-chain-flat-natural", "reverb-chain-wrapped");

const tails = {
  chain: {
    case: "noise-burst through trim, low-pass and a 120 ms feedback delay",
    flatTailSeconds: tailSeconds(chainFlatSamples, 48000),
    wrappedTailSeconds: tailSeconds(chainWrappedSamples, 48000),
    tailSamplesIdentical: chainFlatSamples.every((value, index) => value === chainWrappedSamples[index]),
    rmsWindowsSeconds: [0.2, 0.4, 0.8, 1.2, 1.45].map(from => ({ from, to: Math.min(1.5, from + 0.05), rms: rmsWindow(chainFlatSamples, 48000, from, Math.min(1.5, from + 0.05)) })),
  },
  reverb: {
    case: "noise-burst through trim, low-pass, hard clip and a 0.8 s reverb",
    declaredTolerance: {
      tailEndDifferenceSeconds: 0.25,
      naturalIdNote: "Reverb impulse response is seeded by graph.seed plus node ID, so the natural-ID flat graph and the expanded graph must differ in the noise IR. The same-effective-ID flat graph is the byte-identical reference; the natural-ID tail only has to exist and end within 0.25 s.",
    },
    sameIdTailSeconds: tailSeconds(reverbSameId, 48000),
    naturalIdTailSeconds: tailSeconds(reverbNatural, 48000),
    tailEndDifferenceSeconds: Math.abs(tailSeconds(reverbSameId, 48000) - tailSeconds(reverbNatural, 48000)),
    sameIdRms06to12: rmsWindow(reverbSameId, 48000, 0.6, 1.2),
    naturalIdRms06to12: rmsWindow(reverbNatural, 48000, 0.6, 1.2),
    naturalVsWrappedDifferentSamples: reverbNaturalObservation.differentSamples,
    naturalVsWrappedMaxAbsDifference: reverbNaturalObservation.maxAbsDifferenceLsb,
  },
};

const tolerance = {
  audioEquality: "byte-identical preferred; otherwise at most 0.01% of samples different with max |diff| 1 LSB (wav.mjs DEFAULT_WAV_TOLERANCE)",
  toneAmplitude: { expected: 0.5, tolerance: 0.01 },
  reverbTail: tails.reverb.declaredTolerance,
};

const checks = {
  equalityPairsPassed: comparisons.every(item => item.verdict === "identical-within-tolerance"),
  dualPortRoutingPassed:
    dual["dual-a"].amplitude220 > dual["dual-a"].amplitude660 * 20
    && dual["dual-b"].amplitude660 > dual["dual-b"].amplitude220 * 20
    && dual["dual-swapped"].amplitude660 > dual["dual-swapped"].amplitude220 * 20
    && Math.abs(dual["dual-a"].amplitude220 - 0.5) < 0.01
    && Math.abs(dual["dual-swapped"].amplitude660 - 0.5) < 0.01
    && dual["dual-mixed"].amplitude220 > 0.4
    && dual["dual-mixed"].amplitude660 > 0.4,
  chainTailPassed: tails.chain.tailSamplesIdentical && tails.chain.flatTailSeconds > 0.4,
  reverbTailPassed:
    comparisons.some(item => item.left === "reverb-chain-flat-sameid" && item.right === "reverb-chain-wrapped" && item.verdict === "identical-within-tolerance")
    && tails.reverb.tailEndDifferenceSeconds <= tails.reverb.declaredTolerance.tailEndDifferenceSeconds
    && tails.reverb.sameIdTailSeconds > 0.4
    && tails.reverb.naturalIdTailSeconds > 0.4,
  optionalLanePassed:
    comparisons.some(item => item.left === "optional-lane-flat" && item.verdict === "identical-within-tolerance"),
  mixerMixCasesPassed: ["mixer-one-lane-flat", "mixer-fixed-source-flat"].every(left =>
    comparisons.some(item => item.left === left && item.verdict === "identical-within-tolerance")
  ),
  mixerEmptyRejected: (() => {
    const entry = byName.get("mixer-all-empty");
    return entry !== undefined && entry.ok !== true && (entry.error ?? "").includes("internal mixer mix has no connected audio source") && (entry.error ?? "").includes("audioIn, extraIn");
  })(),
  requiredMissingReported: (() => {
    const entry = byName.get("required-missing");
    return entry !== undefined && entry.ok !== true && (entry.error ?? "").includes("required but has no source");
  })(),
};

const report = {
  generatedAt: new Date().toISOString(),
  renderResults: "results/m2r07-render/results.json",
  wavDirectory: "results/m2r07-render",
  environment: { sampleRateHz: 48000, channels: 1, browser: "Chrome/158.0.8127.108", renderer: "editor plan adapter" },
  tolerance,
  comparisons,
  dualRouting: dual,
  tails,
  checks,
  allPassed: Object.values(checks).every(Boolean),
  notes: [
    "source, chain, renamed, saved-project and legacy pairs are byte-identical because the expansion produces the same signal graph and the modules do not depend on node IDs.",
    "reverb flat-sameid vs wrapped is byte-identical when the flat node uses the expanded internal ID; the natural-ID reverb differs because the reverb IR seed includes the node ID, which is existing backend behaviour, not an expansion defect.",
    "required-missing is rendered through openTrialEngine and fails with the located diagnostic; render.mjs records it as a failed render.",
  ],
};

writeFileSync(join(root, "results/m2r07-analysis.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");

console.log(JSON.stringify({
  allPassed: report.allPassed,
  checks,
  comparisons: comparisons.map(item => ({ purpose: item.purpose, verdict: item.verdict, differentSamples: item.differentSamples, maxAbsDifference: item.maxAbsDifference })),
  dual: {
    "dual-a": { a220: dual["dual-a"].amplitude220, a660: dual["dual-a"].amplitude660 },
    "dual-b": { a220: dual["dual-b"].amplitude220, a660: dual["dual-b"].amplitude660 },
    "dual-swapped": { a220: dual["dual-swapped"].amplitude220, a660: dual["dual-swapped"].amplitude660 },
    "dual-mixed": { a220: dual["dual-mixed"].amplitude220, a660: dual["dual-mixed"].amplitude660 },
  },
  chainTail: tails.chain,
  reverbTail: tails.reverb,
}, null, 2));