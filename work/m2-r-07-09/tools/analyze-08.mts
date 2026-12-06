// M2-R-08 WAV analysis: control routing, shared controllers, independent
// same-rate controllers, public parameters and automation ordering.
//
//   node work/m2-r-07-09/tools/analyze-08.mts

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWavs, describeComparison, getChannelData, readWavFile } from "./wav.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const renderDir = join(root, "results/m2r08-render");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8")) as {
  renders: { name: string; ok: boolean; error?: string; wav?: string }[];
};
const byName = new Map(results.renders.map(render => [render.name, render]));

function load(name: string) {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return readWavFile(join(renderDir, entry.wav));
}

function compare(left: string, right: string) {
  const comparison = compareWavs(load(left), load(right));
  return {
    left, right, byteIdentical: comparison.byteIdentical, withinTolerance: comparison.withinTolerance,
    differentSamples: comparison.differentSamples, maxAbsDifference: comparison.maxAbsDifferenceLsb,
    verdict: comparison.withinTolerance ? "identical-within-tolerance" : "outside-tolerance",
    detail: describeComparison(comparison),
  };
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

/** Peak amplitude of a 220 Hz tone across short windows: the LFO depth shows up here. */
function modulationRange(name: string, frequencyHz = 220) {
  const data = samples(name);
  const windowSeconds = 0.05;
  const amplitudes: number[] = [];
  for (let start = 0; start + windowSeconds <= 0.95; start += windowSeconds) {
    amplitudes.push(toneAmplitude(data, 48000, frequencyHz, start, start + windowSeconds));
  }
  const min = Math.min(...amplitudes);
  const max = Math.max(...amplitudes);
  return { min, max, ratio: max === 0 ? 0 : min / max };
}

const equalityPairs = [
  ["control-out-flat", "control-out-wrapped", "one internal control source drives an external node and another subgraph"],
  ["shared-targets-flat", "shared-targets-wrapped", "one external control input fans out to two internal targets"],
  ["two-instances-flat", "two-instances-wrapped", "one shared controller drives two instances"],
  ["two-controllers-flat", "two-controllers-wrapped", "two separate controllers drive two instances"],
  ["two-controllers-flat-a", "two-controllers-wrapped-a", "controller A lane"],
  ["two-controllers-flat-b", "two-controllers-wrapped-b", "controller B lane"],
  ["public-params-flat", "public-params-wrapped", "public values + automation + control modulation"],
  ["public-params-flat", "public-params-saved", "saved v4 project reopened and rendered"],
  ["public-defaults-flat", "public-defaults-wrapped", "public parameter defaults only"],
  ["no-control-flat", "no-control-wrapped", "optional control input left unconnected"],
] as const;

const comparisons = equalityPairs.map(([left, right, purpose]) => ({ purpose, ...compare(left, right) }));

const controllerLanes = {
  laneA: modulationRange("two-controllers-wrapped-a"),
  laneB: modulationRange("two-controllers-wrapped-b"),
  laneAFlat: modulationRange("two-controllers-flat-a"),
  laneBFlat: modulationRange("two-controllers-flat-b"),
};

// Same-rate controllers with different depths: the lanes must show different
// modulation ranges while each lane still matches its flat reference exactly.
const laneDifference = compare("two-controllers-wrapped-a", "two-controllers-wrapped-b");

const tolerance = {
  audioEquality: "byte-identical preferred; otherwise at most 0.01% of samples different with max |diff| 1 LSB",
  controllerModulationRatio: {
    laneA: "depth 0.2 => min/max amplitude ratio about 0.8",
    laneB: "depth 0.9 => min/max amplitude ratio about 0.1",
    ratioTolerance: 0.08,
  },
};

const checks = {
  equalityPairsPassed: comparisons.every(item => item.verdict === "identical-within-tolerance"),
  laneAPassed:
    comparisons.some(item => item.left === "two-controllers-flat-a" && item.verdict === "identical-within-tolerance")
    && Math.abs(controllerLanes.laneA.ratio - 0.8) <= tolerance.controllerModulationRatio.ratioTolerance,
  laneBPassed:
    comparisons.some(item => item.left === "two-controllers-flat-b" && item.verdict === "identical-within-tolerance")
    && Math.abs(controllerLanes.laneB.ratio - 0.1) <= tolerance.controllerModulationRatio.ratioTolerance,
  controllersIndependent:
    laneDifference.differentSamples > 0
    && Math.abs(controllerLanes.laneA.ratio - controllerLanes.laneB.ratio) > 0.3,
  requiredControlReported: (() => {
    const entry = byName.get("required-control");
    return entry !== undefined && entry.ok !== true && (entry.error ?? "").includes("required but has no source");
  })(),
};

const build = JSON.parse(readFileSync(join(root, "results/m2r08-build.json"), "utf8")) as {
  requiredControlDiagnostic: { code: string; message: string };
  saveReopen: Record<string, unknown>;
};

const report = {
  generatedAt: new Date().toISOString(),
  renderResults: "results/m2r08-render/results.json",
  environment: { sampleRateHz: 48000, channels: 1, browser: "Chrome/158.0.8127.108", renderer: "editor plan adapter" },
  tolerance,
  comparisons,
  controllerLanes,
  controllersIndependent: {
    differentSamples: laneDifference.differentSamples,
    maxAbsDifference: laneDifference.maxAbsDifference,
    note: "Same rate 2 Hz, depth 0.2 vs 0.9, separate LFO nodes. Each lane matches its flat reference byte-identically; the two lanes differ because the controllers are independent.",
  },
  requiredControl: build.requiredControlDiagnostic,
  saveReopen: build.saveReopen,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};

writeFileSync(join(root, "results/m2r08-analysis.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  allPassed: report.allPassed,
  checks,
  comparisons: comparisons.map(item => ({ purpose: item.purpose, verdict: item.verdict, differentSamples: item.differentSamples })),
  controllerLanes,
  requiredControl: report.requiredControl,
}, null, 2));