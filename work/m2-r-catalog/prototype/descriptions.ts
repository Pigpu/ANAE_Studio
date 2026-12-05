/**
 * Behaviour records for the M2-R-02b slice: continuous white noise and the
 * short noise burst.
 *
 * Every number here is either the implementation's own constant (source
 * evidence) or a measurement stored in `work/m2-r-catalog/results/results.json`
 * (measured evidence). Each measurement names the backend, run mode, sample
 * rate and channel count it was taken under, so a Web Audio offline render is
 * never used to certify another backend or live playback. The tests in
 * `work/m2-r-catalog/tests` re-read that file, so a record cannot drift from
 * the evidence it cites.
 */

import type { ModuleBehavior } from "./behavior-catalog.ts";

const results = "work/m2-r-catalog/results/results.json";
const renderer = "packages/renderer-webaudio/src/index.ts";

// Every measured entry below comes from verify/run.mjs: 48 kHz, mono, offline
// render in Chrome 158.0.8127.108.
const scope = { backendId: "webaudio", mode: "offline", sampleRateHz: 48000, channels: 1 } as const;

const whiteNoise: ModuleBehavior = {
  schemaVersion: "0.1.0",
  moduleId: "anae.white-noise",
  moduleVersion: "0.1.0",
  role: "source",
  output: {
    signal: "audio",
    channels: "mono",
    unit: "linear",
    // Uniform draw scaled by 0.25: every sample lies in [-0.25, 0.25],
    // so the RMS of the ideal uniform distribution is 0.25 / sqrt(3).
    range: [-0.25, 0.25],
    rms: 0.14433756729740643,
    distribution: "uniform",
    envelope: "none",
  },
  timing: {
    continuity: "continuous",
    start: { at: "render-start" },
    // No internal stop: the requested preview, render or export window ends it.
    stop: { at: "render-end" },
  },
  determinism: {
    seeded: true,
    seedInputs: ["graph.seed", "node.id", "noise.color"],
    note: "FNV-1a over `${graph.seed}:${node.id}:${color}`, where this module's colour is `white`; a 32-bit xorshift-style generator then fills the buffer.",
  },
  backends: [
    {
      id: "webaudio",
      status: "verified",
      limitations: [
        "Module output bound is 0.25 at unit gain; the renderer's 8 ms fade keeps the measured peak at or below that, and the 3 s render measured exactly 0.25.",
        "One AudioBufferSourceNode per render, not looped; the buffer covers the requested window only.",
        "Measurements cover offline rendering at 48 kHz mono. Live playback and other sample rates are not measured.",
      ],
    },
  ],
  evidence: [
    { kind: "source", path: renderer, symbol: "buildSignal / noise", lines: [1222, 1252] },
    { kind: "source", path: renderer, symbol: "compileNode / noise", lines: [343, 355] },
    {
      kind: "measured", id: "webaudio-offline-white-peak", ...scope,
      artifact: results, caseId: "white-continuous-3s", field: "peak",
      value: 0.25, tolerance: 0.0001,
    },
    {
      kind: "measured", id: "webaudio-offline-white-rms", ...scope,
      artifact: results, caseId: "white-continuous-3s", field: "rmsWindows[1]",
      value: 0.1442167523180902, tolerance: 0.004,
    },
    {
      kind: "measured", id: "webaudio-offline-white-gain-rms", ...scope,
      artifact: results, caseId: "white-gain-0.2-1s", field: "rmsWindows[0]",
      value: 0.02900547812437787, tolerance: 0.002,
    },
  ],
};

const noiseBurst: ModuleBehavior = {
  schemaVersion: "0.1.0",
  moduleId: "anae.noise-burst",
  moduleVersion: "0.1.0",
  role: "source",
  output: {
    signal: "audio",
    channels: "mono",
    unit: "linear",
    // A uniform random waveform multiplied by 0.7 * (1 - i / (frames - 1))^2:
    // the carrier keeps its sign, the envelope starts at 0.7 and ends at 0.
    range: [-0.7, 0.7],
    distribution: "uniform",
    envelope: "quadratic-decay",
  },
  timing: {
    continuity: "one-shot",
    start: { at: "render-start" },
    stop: {
      at: "parameter",
      parameterId: "duration",
      // The renderer reads the stored value and refuses a missing one with
      // INVALID_GRAPH, while graph validation alone accepts the node.
      required: true,
      fallback: "none",
      // 0.018 s is the value an editor or author should write explicitly.
      suggestedDefault: 0.018,
      minimum: 0.005,
      maximum: 0.08,
      rounding: "sample",
    },
  },
  determinism: {
    seeded: true,
    seedInputs: ["graph.seed", "node.id", "noise.color"],
    note: "Same derivation as white noise; the burst's colour is also `white`.",
  },
  backends: [
    {
      id: "webaudio",
      status: "verified",
      limitations: [
        "Module output bound is 0.7 at unit gain; the render fade lowers the measured peak to 0.518 at 60 ms, 0.233 at 18 ms and 0.557 at 80 ms.",
        "The last non-zero sample lands before the declared duration because the quadratic tail falls under the PCM16 step (60 ms: frame 2863 of 2880).",
        "Measurements cover offline rendering at 48 kHz mono. Live playback and other sample rates are not measured.",
      ],
    },
  ],
  evidence: [
    { kind: "source", path: renderer, symbol: "buildSignal / noise", lines: [1222, 1252] },
    { kind: "source", path: renderer, symbol: "compileNode / noise", lines: [343, 355] },
    {
      kind: "measured", id: "webaudio-offline-burst-60ms-peak", ...scope,
      artifact: results, caseId: "burst-60ms", field: "peak",
      value: 0.51751708984375, tolerance: 0.01,
    },
    {
      kind: "measured", id: "webaudio-offline-burst-60ms-end", ...scope,
      artifact: results, caseId: "burst-60ms", field: "lastNonZeroSeconds",
      value: 0.059645833333333335, tolerance: 0.0001,
    },
    {
      kind: "measured", id: "webaudio-offline-burst-18ms-peak", ...scope,
      artifact: results, caseId: "burst-default", field: "peak",
      value: 0.232635498046875, tolerance: 0.01,
    },
    {
      kind: "measured", id: "webaudio-offline-burst-80ms-peak", ...scope,
      artifact: results, caseId: "burst-80ms", field: "peak",
      value: 0.557373046875, tolerance: 0.01,
    },
  ],
};

const noiseBehaviors: readonly ModuleBehavior[] = [whiteNoise, noiseBurst];

export { noiseBehaviors, noiseBurst, whiteNoise };