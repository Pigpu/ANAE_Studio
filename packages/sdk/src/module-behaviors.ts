// Public module behaviour catalog for the registered ANAE modules.
//
// The first two entries are the reviewed M2-R-02b records (white noise and the
// short noise burst) and are kept byte-for-byte. M2-R-09 adds one record for
// every module registered by the real Studio entry (23 base definitions plus
// the three bundled waveform plugin modules), sourced from the definition and
// renderer code. A record only carries `kind: "measured"` evidence when a
// numeric artifact exists under `work/`; the M2-R-01 baseline render results are
// re-used for six modules and are copied into
// `work/m2-r-09/results/measured-cases.json` with their source assertions.
//
// A host may still inject its own records into queryModuleBehavior. Developer A
// reviews whether the built-in catalog stays in the public SDK package.

import type { BehaviorEvidence, BehaviorExecutionPath, ModuleBehavior } from "../../contracts/src/index.ts";

/**
 * The M2-R-01 baseline ran through the editor plan adapter, whose renderer id is
 * `webaudio-plan`. The reviewed M2-R-04d records already group those
 * measurements under `webaudio`; this catalog follows the same convention and
 * keeps the open question visible in the record.
 */
const planAdapterCaveat = "The M2-R-01 baseline measurement ran through the editor plan adapter (renderer id `webaudio-plan`); the reviewed M2-R-04d records group it under `webaudio`. Backend identity is pending Developer A review.";
const sourceOnlyCaveat = "Source and test evidence only: this backend executes the module, but no module-scoped measurement exists yet, so queryModuleBehavior returns unverified (`no-matching-measurement`).";

function rendererSource(symbol: string, lines: readonly [number, number]): BehaviorEvidence {
  return { kind: "source", path: "packages/renderer-webaudio/src/index.ts", symbol, lines };
}

function appSource(path: string, symbol: string, lines: readonly [number, number]): BehaviorEvidence {
  return { kind: "source", path, symbol, lines };
}

function sourceWithoutLines(path: string, symbol: string): BehaviorEvidence {
  return { kind: "source", path, symbol };
}

function baselineMeasurement(
  id: string, caseId: string, field: string, value: number, tolerance: number,
): BehaviorEvidence {
  return {
    kind: "measured", id, backendId: "webaudio", path: "plan", mode: "offline", sampleRateHz: 48000, channels: 1,
    artifact: "tests/fixtures/handoff/anae-studio/measured-cases.json", caseId, field, value, tolerance,
  };
}

function verifiedBackend(limitations: readonly string[]): ModuleBehavior["backends"] {
  return [{ id: "webaudio", status: "verified", limitations }];
}

function limitedBackend(limitations: readonly string[]): ModuleBehavior["backends"] {
  return [{ id: "webaudio", status: "limited", limitations }];
}

function audioOutput(
  channels: "mono" | "stereo" | "input", range: readonly [number, number],
  distribution: "uniform" | "none" = "none",
): ModuleBehavior["output"] {
  return { signal: "audio", channels, unit: "linear", range, distribution, envelope: "none" };
}

function controlOutput(range: readonly [number, number]): ModuleBehavior["output"] {
  return { signal: "control", channels: "mono", unit: "linear", range, distribution: "none", envelope: "none" };
}

/** M1-06: event outputs carry valueless triggers, not an audio-like amplitude. */
function eventOutput(): ModuleBehavior["output"] {
  return { signal: "event", channels: "mono", unit: "linear", range: [0, 0], distribution: "none", envelope: "none" };
}

function evidenceMeasurement(
  id: string, artifact: string, caseId: string, field: string, value: number, tolerance: number,
): BehaviorEvidence {
  return {
    kind: "measured", id, backendId: "webaudio", path: "plan", mode: "offline", sampleRateHz: 48000, channels: 1,
    artifact, caseId, field, value, tolerance,
  };
}

function continuousTiming(): ModuleBehavior["timing"] {
  return { continuity: "continuous", start: { at: "render-start" }, stop: { at: "render-end" } };
}

function inputTiming(): ModuleBehavior["timing"] {
  return { continuity: "input", start: { at: "render-start" }, stop: { at: "input-end" } };
}

function deterministic(note?: string): ModuleBehavior["determinism"] {
  return note === undefined ? { seeded: false, seedInputs: [] } : { seeded: false, seedInputs: [], note };
}

function seededNoise(note: string): ModuleBehavior["determinism"] {
  return { seeded: true, seedInputs: ["graph.seed", "node.id", "noise.color"], note };
}

const declaredModuleBehaviors: readonly ModuleBehavior[] = [
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.white-noise",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": {
      "signal": "audio",
      "channels": "mono",
      "unit": "linear",
      "range": [
        -0.25,
        0.25
      ],
      "rms": 0.14433756729740643,
      "distribution": "uniform",
      "envelope": "none"
    },
    "timing": {
      "continuity": "continuous",
      "start": {
        "at": "render-start"
      },
      "stop": {
        "at": "render-end"
      }
    },
    "determinism": {
      "seeded": true,
      "seedInputs": [
        "graph.seed",
        "node.id",
        "noise.color"
      ],
      "note": "FNV-1a over `${graph.seed}:${node.id}:${color}`, where this module's colour is `white`; a 32-bit xorshift-style generator then fills the buffer."
    },
    "backends": [
      {
        "id": "webaudio",
        "status": "verified",
        "limitations": [
          "Module output bound is 0.25 at unit gain; the renderer's 8 ms fade keeps the measured peak at or below that, and the 3 s render measured exactly 0.25.",
          "One AudioBufferSourceNode per render, not looped; the buffer covers the requested window only.",
          "Measurements cover offline rendering at 48 kHz mono. Live playback and other sample rates are not measured."
        ]
      }
    ],
    "evidence": [
      {
        "kind": "source",
        "path": "packages/renderer-webaudio/src/index.ts",
        "symbol": "buildSignal / noise",
        "lines": [
          1222,
          1252
        ]
      },
      {
        "kind": "source",
        "path": "packages/renderer-webaudio/src/index.ts",
        "symbol": "compileNode / noise",
        "lines": [
          343,
          355
        ]
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-white-peak",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "white-continuous-3s",
        "field": "peak",
        "value": 0.25,
        "tolerance": 0.0001
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-white-rms",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "white-continuous-3s",
        "field": "rmsWindows[1]",
        "value": 0.1442167523180902,
        "tolerance": 0.004
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-white-gain-rms",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "white-gain-0.2-1s",
        "field": "rmsWindows[0]",
        "value": 0.02900547812437787,
        "tolerance": 0.002
      }
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.noise-burst",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": {
      "signal": "audio",
      "channels": "mono",
      "unit": "linear",
      "range": [
        -0.7,
        0.7
      ],
      "distribution": "uniform",
      "envelope": "quadratic-decay"
    },
    "timing": {
      "continuity": "one-shot",
      "start": {
        "at": "render-start"
      },
      "stop": {
        "at": "parameter",
        "parameterId": "duration",
        "required": true,
        "fallback": "none",
        "suggestedDefault": 0.018,
        "minimum": 0.005,
        "maximum": 0.08,
        "rounding": "sample"
      }
    },
    "determinism": {
      "seeded": true,
      "seedInputs": [
        "graph.seed",
        "node.id",
        "noise.color"
      ],
      "note": "Same derivation as white noise; the burst's colour is also `white`."
    },
    "backends": [
      {
        "id": "webaudio",
        "status": "verified",
        "limitations": [
          "Module output bound is 0.7 at unit gain; the render fade lowers the measured peak to 0.518 at 60 ms, 0.233 at 18 ms and 0.557 at 80 ms.",
          "The last non-zero sample lands before the declared duration because the quadratic tail falls under the PCM16 step (60 ms: frame 2863 of 2880).",
          "Measurements cover offline rendering at 48 kHz mono. Live playback and other sample rates are not measured."
        ]
      }
    ],
    "evidence": [
      {
        "kind": "source",
        "path": "packages/renderer-webaudio/src/index.ts",
        "symbol": "buildSignal / noise",
        "lines": [
          1222,
          1252
        ]
      },
      {
        "kind": "source",
        "path": "packages/renderer-webaudio/src/index.ts",
        "symbol": "compileNode / noise",
        "lines": [
          343,
          355
        ]
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-burst-60ms-peak",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "burst-60ms",
        "field": "peak",
        "value": 0.51751708984375,
        "tolerance": 0.01
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-burst-60ms-end",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "burst-60ms",
        "field": "lastNonZeroSeconds",
        "value": 0.059645833333333335,
        "tolerance": 0.0001
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-burst-18ms-peak",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "burst-default",
        "field": "peak",
        "value": 0.232635498046875,
        "tolerance": 0.01
      },
      {
        "kind": "measured",
        "id": "webaudio-offline-burst-80ms-peak",
        "backendId": "webaudio",
        "path": "plan",
        "mode": "offline",
        "sampleRateHz": 48000,
        "channels": 1,
        "artifact": "tests/fixtures/handoff/anae-studio/catalog-results.json",
        "caseId": "burst-80ms",
        "field": "peak",
        "value": 0.557373046875,
        "tolerance": 0.01
      }
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.sine",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-1, 1]),
    "timing": continuousTiming(),
    "determinism": deterministic("Output is a function of frequency, the optional frequency envelope and the render window; each render starts a fresh oscillator phase at render start."),
    "backends": verifiedBackend([
      "Measured case `sine-440-magnitude-under-gain-0.4`: a 440 Hz sine through a gain node, offline 48 kHz mono; there is no sine-only measurement.",
      planAdapterCaveat,
      "Live playback, other sample rates and stereo are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.sine", [21, 21]),
      rendererSource("compileNode / voice fallback", [634, 640]),
      rendererSource("buildSignal / voice", [1254, 1261]),
      rendererSource("signalEndInfo / voice", [780, 783]),
      baselineMeasurement("webaudio-offline-sine-440-magnitude", "sine-440-magnitude-under-gain-0.4", "magnitudeAt440Hz", 0.3999936771040327, 0.004)
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.fm",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-1, 1]),
    "timing": continuousTiming(),
    "determinism": deterministic("Two sine oscillators: the modulator frequency is ratio × carrier frequency and its deviation is depth × ratio × carrier frequency. Same parameters give the same render."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and compile-level test evidence (`tests/anae-editor/fm.test.ts`); no audio measurement.",
      "Carrier and modulator are both sines; depth 0 builds the carrier only so it matches a same-frequency sine node.",
      "No measurement of sideband level, aliasing or live playback."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.fm", [22, 26]),
      rendererSource("compileNode / fm", [619, 633]),
      rendererSource("buildSignal / fm", [992, 1027]),
      rendererSource("signalEndInfo / fm", [780, 783]),
      sourceWithoutLines("tests/anae-editor/fm.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.pink-noise",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-3.5, 3.5]),
    "timing": continuousTiming(),
    "determinism": {
      "seeded": true,
      "seedInputs": ["graph.seed", "node.id", "noise.color"],
      "note": "FNV-1a over `${graph.seed}:${node.id}:pink`; a 32-bit xorshift-style generator drives the white input of the pink running-sum filter."
    },
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source evidence; no audio measurement.",
      "Filtered white noise (Kellet-style running sums scaled by 0.05); the output is not peak-normalised and its distribution is not uniform.",
      "The declared range is a conservative analytic bound from the running-sum coefficients, not a measured level; no spectrum or level measurement exists."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.pink-noise", [28, 28]),
      rendererSource("compileNode / noise", [343, 355]),
      rendererSource("buildSignal / noise", [1222, 1253]),
      rendererSource("signalEndInfo / noise", [784, 784]),
      rendererSource("noiseSeed / randomSequence", [232, 250]),
      sourceWithoutLines("tests/anae-editor/duration.test.ts", "duration analysis of pink noise")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.lowpass",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio BiquadFilterNode: output is a function of the connected input, cutoff, resonance and optional envelopes; no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/filters.test.ts`); no audio measurement.",
      "Exactly one audio source must be connected to audioIn; the input source must expose audioOut.",
      "Resonance is exposed as dB and is passed to the Web Audio Q parameter, which the lowpass/highpass type interprets in dB; it can boost up to +40 dB above the declared nominal range.",
      "Cutoff accuracy, slope and ringing are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.lowpass", [32, 35]),
      rendererSource("compileNode / filters", [357, 382]),
      rendererSource("buildSignal / filter", [1052, 1064]),
      rendererSource("signalEndInfo / filter", [789, 789]),
      sourceWithoutLines("tests/anae-editor/filters.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.highpass",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio BiquadFilterNode: output is a function of the connected input, cutoff, resonance and optional envelopes; no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/filters.test.ts`); no audio measurement.",
      "Exactly one audio source must be connected to audioIn; the input source must expose audioOut.",
      "Resonance is exposed as dB and is passed to the Web Audio Q parameter, which the lowpass/highpass type interprets in dB; it can boost up to +40 dB above the declared nominal range.",
      "Cutoff accuracy, slope and ringing are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.highpass", [36, 39]),
      rendererSource("compileNode / filters", [357, 382]),
      rendererSource("buildSignal / filter", [1052, 1064]),
      rendererSource("signalEndInfo / filter", [789, 789]),
      sourceWithoutLines("tests/anae-editor/filters.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.bandpass",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio BiquadFilterNode: output is a function of the connected input, centre frequency, Q and optional envelopes; no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/filters.test.ts`); no audio measurement.",
      "Exactly one audio source must be connected to audioIn.",
      "Q is a linear quality factor (0.1..20) for the bandpass type; centre gain, bandwidth and transient response are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.bandpass", [40, 43]),
      rendererSource("compileNode / filters", [357, 382]),
      rendererSource("buildSignal / filter", [1052, 1064]),
      rendererSource("signalEndInfo / filter", [789, 789]),
      sourceWithoutLines("tests/anae-editor/filters.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.notch",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio BiquadFilterNode: output is a function of the connected input, centre frequency, Q and optional envelopes; no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/filters.test.ts`); no audio measurement.",
      "Exactly one audio source must be connected to audioIn.",
      "Q is a linear quality factor (0.1..20) for the notch type; notch depth and bandwidth are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.notch", [44, 47]),
      rendererSource("compileNode / filters", [357, 382]),
      rendererSource("buildSignal / filter", [1052, 1064]),
      rendererSource("signalEndInfo / filter", [789, 789]),
      sourceWithoutLines("tests/anae-editor/filters.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.parametric-eq",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A peaking Web Audio BiquadFilterNode: output is a function of the connected input, frequency, Q, gain and optional envelopes; no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/reverb.test.ts` chains it before the reverb); no audio measurement.",
      "Exactly one audio source must be connected to audioIn.",
      "Band gain is -24..24 dB and can boost above the declared nominal range; the EQ curve is not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.parametric-eq", [48, 52]),
      rendererSource("compileNode / filters", [357, 382]),
      rendererSource("buildSignal / filter", [1052, 1064]),
      rendererSource("signalEndInfo / filter", [789, 789]),
      sourceWithoutLines("tests/anae-editor/reverb.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.distortion",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-0.5, 0.5]),
    "timing": inputTiming(),
    "determinism": deterministic("A WaveShaperNode with a fixed 4096-point hard-clip curve and 4x oversampling; output is a function of the connected input and drive."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and compile-level test evidence (`tests/anae-editor/distortion.test.ts`); no audio measurement.",
      "The curve clamps the driven signal and multiplies by 0.5, so ±0.5 is a source-level output bound, not a measured peak.",
      "drive is not automatable and has no envelope support in the renderer."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.distortion", [53, 55]),
      rendererSource("compileNode / drive", [383, 401]),
      rendererSource("buildSignal / drive", [1065, 1075]),
      rendererSource("driveCurve", [252, 262]),
      rendererSource("signalEndInfo / drive", [790, 790]),
      sourceWithoutLines("tests/anae-editor/distortion.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.saturation",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-0.5, 0.5]),
    "timing": inputTiming(),
    "determinism": deterministic("A WaveShaperNode with a fixed 4096-point tanh curve normalised to ±0.5 and 4x oversampling; output is a function of the connected input and drive."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and compile-level test evidence (`tests/anae-editor/distortion.test.ts`); no audio measurement.",
      "The tanh curve is scaled by 0.5 / tanh(drive), so ±0.5 is a source-level output bound, not a measured peak.",
      "drive is not automatable and has no envelope support in the renderer."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.saturation", [56, 58]),
      rendererSource("compileNode / drive", [383, 401]),
      rendererSource("buildSignal / drive", [1065, 1075]),
      rendererSource("driveCurve", [252, 262]),
      rendererSource("signalEndInfo / drive", [790, 790]),
      sourceWithoutLines("tests/anae-editor/distortion.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.delay",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio DelayNode with feedback and wet/dry gains; output is a function of the connected input, time, feedback and wet mix. The renderer rounds feedback-loop compensation to one 128-frame quantum."),
    "backends": verifiedBackend([
      "Measured case `delay-decay-ratio`: 80 ms delay, feedback 0.45, wet 1, fed by a 20 ms noise burst, offline 48 kHz mono; the second echo over the first measured 0.4500.",
      planAdapterCaveat,
      "Graph duration analysis adds ceil(log(0.001)/log(feedback)) × timeMs after the input ends (renderer signalEndInfo). The behavior record type has no tail-after-input variant, so timing.stop says input-end and this limitation carries the tail.",
      "Feedback is internal to the module; user-level graph cycles are still rejected by graph validation.",
      "timeMs/feedback/wet are not automatable and envelope scheduling for them is not implemented."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.delay", [59, 63]),
      rendererSource("compileNode / delay", [402, 422]),
      rendererSource("buildSignal / delay", [1076, 1106]),
      rendererSource("signalEndInfo / delay", [791, 798]),
      baselineMeasurement("webaudio-offline-delay-decay-ratio", "delay-decay-ratio", "secondEchoOverFirstEcho", 0.45000094935377427, 0.03),
      sourceWithoutLines("tests/anae-editor/delay.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.reverb",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": {
      "seeded": true,
      "seedInputs": ["graph.seed", "node.id"],
      "note": "The impulse response is uniform noise generated with FNV-1a over `${graph.seed}:${node.id}:reverb` and normalised to unit energy; tailSeconds sets the IR length."
    },
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/reverb.test.ts`); no audio measurement.",
      "The impulse response is generated per node from graph.seed and node id; tailSeconds changes IR length and normalisation but not the seed.",
      "The duration analyser adds tailSeconds after the input ends; the behavior record type has no tail-after-input variant.",
      "No measured decay time, colouration or level; tailSeconds/wet have no envelope support."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.reverb", [64, 67]),
      rendererSource("compileNode / reverb", [423, 441]),
      rendererSource("buildSignal / reverb", [1107, 1126]),
      rendererSource("reverbImpulse", [315, 330]),
      rendererSource("signalEndInfo / reverb", [799, 804]),
      sourceWithoutLines("tests/anae-editor/reverb.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.modal-resonator",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("The convolution IR is four fixed inharmonic modes (ratios 1, 2.756, 5.404, 8.933) normalised to unit energy; decay sets the T60 of every mode. No random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and compile-level test evidence (`tests/anae-editor/modal.test.ts`); no audio measurement.",
      "The analyser adds decay seconds after the input ends; the behavior record type has no tail-after-input variant.",
      "Output level depends on the excitation and IR normalisation; no measured level, pitch accuracy or ringing.",
      "frequency/decay/gain are not automatable."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.modal-resonator", [68, 72]),
      rendererSource("compileNode / modal", [442, 462]),
      rendererSource("buildSignal / modal", [1127, 1140]),
      rendererSource("modalImpulse", [291, 313]),
      rendererSource("signalEndInfo / modal", [805, 810]),
      sourceWithoutLines("tests/anae-editor/modal.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.compressor",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio DynamicsCompressorNode with knee 0 and fixed attack/release values; output is a function of the connected input, threshold and ratio."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/dynamics.test.ts`); no audio measurement.",
      "knee, attack and release are hard-coded in the renderer (knee 0, attack 3 ms, release 100 ms); only threshold and ratio are module parameters.",
      "The compressor buffers 6 ms, so its output is delayed by that constant; the duration analyser adds the same constant.",
      "No measured gain-reduction curve, knee or attack/release behaviour."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.compressor", [73, 76]),
      rendererSource("compileNode / compressor", [463, 479]),
      rendererSource("buildSignal / compressor", [1141, 1154]),
      rendererSource("signalEndInfo / dynamics", [811, 817]),
      rendererSource("dynamicsLatencySeconds", [16, 19]),
      sourceWithoutLines("tests/anae-editor/dynamics.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.limiter",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A 20:1 DynamicsCompressorNode followed by a WaveShaper hard clip at 10^(ceiling/20); output is a function of the connected input and ceiling."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/dynamics.test.ts`); no audio measurement.",
      "The limiter is a compressor (threshold = ceiling, 20:1, 1 ms attack, 50 ms release) followed by a hard-clip WaveShaper; it is not a look-ahead brickwall limiter.",
      "The compressor latency (6 ms) also applies; no measured overshoot or distortion figure.",
      "ceiling is not automatable."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.limiter", [77, 79]),
      rendererSource("compileNode / limiter", [480, 494]),
      rendererSource("buildSignal / limiter", [1155, 1173]),
      rendererSource("limiterCurve", [264, 272]),
      rendererSource("signalEndInfo / dynamics", [811, 817]),
      sourceWithoutLines("tests/anae-editor/dynamics.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.gain",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("Two Web Audio GainNodes (level and optional LFO modulation) fed by the connected input; output is a function of input, gain, gain envelope and the connected LFO."),
    "backends": verifiedBackend([
      "Measured cases `gain-envelope-level-low` and `gain-envelope-level-high`: a 440 Hz sine through a gain whose linear envelope moves from 0.2 to 0.4 over 0.5 s, offline 48 kHz mono; the two windows measured 0.2800 and 0.4000.",
      planAdapterCaveat,
      "modulationIn accepts at most one control source and only an LFO can be compiled into it; the LFO multiplies the gain by 1 - depth/2 + (depth/2) × sine, so modulation only attenuates.",
      "The only registered control target in the public query is anae.gain.modulationIn -> gain (packages/sdk/src/query.ts controlTargets).",
      "gain is automatable through an envelope; the measurements cover one linear envelope only. Live playback is not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.gain", [80, 80]),
      rendererSource("compileNode / gain", [495, 522]),
      rendererSource("buildSignal / gain", [1028, 1051]),
      rendererSource("signalEndInfo / gain", [818, 827]),
      appSource("packages/sdk/src/query.ts", "controlTargets", [19, 22]),
      baselineMeasurement("webaudio-offline-gain-envelope-low", "gain-envelope-level-low", "magnitudeAt440Hz", 0.2799954346260531, 0.006),
      baselineMeasurement("webaudio-offline-gain-envelope-high", "gain-envelope-level-high", "magnitudeAt440Hz", 0.3999936771040327, 0.004)
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.sample-player",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("input", [-1, 1]),
    "timing": {
      "continuity": "one-shot",
      "start": { "at": "render-start" },
      "stop": { "at": "input-end" }
    },
    "determinism": deterministic("Plays the host-decoded material bound to this node; the same decoded bytes give the same render, but sampleId is a session-scoped host handle."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and compile-level test evidence (`tests/anae-editor/sample.test.ts`); no audio measurement.",
      "Requires a host-decoded sample bound to the node. An unbound handle fails at execution with UNSUPPORTED_CAPABILITY (Sample N is missing from this session).",
      "sampleId is not a portable asset id; v4 projects carry sampleBindings/assets outside the module record and resolve them by node id.",
      "The node starts at render start, does not loop and has no transport trigger; there is no event port and no duration parameter, so timing.stop uses input-end as the closest available stop variant.",
      "Channel count follows the decoded material; the behavior record type has no source-material channel option, so channels is input.",
      "No measured level, pitch or channel mapping."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.sample-player", [81, 81]),
      rendererSource("compileNode / sample-player", [534, 546]),
      rendererSource("buildSignal / sample", [1181, 1197]),
      rendererSource("signalEndInfo / sample", [829, 829]),
      rendererSource("ResolveSample", [174, 182]),
      sourceWithoutLines("tests/anae-editor/sample.test.ts", "compile and binding assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.sample-player",
    "moduleVersion": "0.2.0",
    "role": "source",
    "output": audioOutput("input", [-1, 1]),
    "timing": {
      "continuity": "gated",
      "start": { "at": "event", "portId": "start" },
      "stop": { "at": "event", "portId": "stop" }
    },
    "determinism": deterministic("Plays the host-decoded material bound to this node. start/stop events are merged deterministically: timeline triggers first, then connection events in project order at the same instant, and the later event wins. loop=1 repeats the same buffer until a stop event or the render window ends; each transport instance owns its own buffer source and playback state."),
    "backends": limitedBackend([
      "M2-R-13b measured transport: Chrome 158, offline 48 kHz mono, two cold sessions with identical sha256. One instance stopped at 0.22 s while the other continued to the render end; mix after the stop equals the still-playing instance sample-for-sample. loop windows [0.05,0.15) [0.15,0.25) [0.25,0.35) [0.35,0.45) are bit-identical; replay at 0.05 and 0.35 gives identical segments; same-instant start+stop renders silence.",
      "M2-R-13b measured subgraph case: two `0.2.0` instances inside a 0.3.0 definition, controlled through public `start`/`stop` event inputs and a public `loop` parameter, render byte-identical to the flat reference (work/batch2-20261206/evidence/m2r13b).",
      "0.1.0 is unchanged and keeps its render-start one-shot behavior; a 0.2.0 instance without a start connection keeps the same autoplay default, and the old v4 project renders the same sha256.",
      planAdapterCaveat,
      "The output channel count follows the decoded material; `sampleId` is still a session-scoped host handle, not a portable asset id. Event payloads are unsupported; loop is the numeric 0/1 parameter.",
      "Real stereo material, multiple materials in one project, transport inside a nested definition, and audible realtime monitoring are not measured in this record."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.sample-player@0.2.0", [88, 88]),
      sourceWithoutLines("packages/renderer-webaudio/src/index.ts", "compileNode / sample-player transport"),
      sourceWithoutLines("packages/renderer-webaudio/src/index.ts", "buildSignal / sample transport"),
      sourceWithoutLines("packages/renderer-webaudio/src/index.ts", "signalEndInfo / sample transport"),
      sourceWithoutLines("tests/anae-editor/sample-player-transport.test.ts", "13 transport tests"),
      evidenceMeasurement(
        "webaudio-offline-sample-transport-stop", "tests/fixtures/handoff/anae-studio/artifacts/m2r13b-event-traces.json",
        "flat-independent", "instances[0].stopAtSeconds", 0.22, 0.001,
      ),
      evidenceMeasurement(
        "webaudio-offline-sample-transport-loop", "tests/fixtures/handoff/anae-studio/artifacts/m2r13b-wav-analysis.json",
        "flat-loop", "loopWindowCount", 4, 0,
      )
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.pan",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("stereo", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio StereoPannerNode with equal-power panning; output is a function of the connected input and pan."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Only source and Fake-Web-Audio compile tests (`tests/anae-editor/stereo.test.ts`); no audio measurement.",
      "Equal-power panning: centre reaches each channel at about -3 dB; hard left/right puts the whole signal in one channel.",
      "With a mono input the module produces a stereo signal, but a mono render request downmixes it at the destination, so pan is inaudible in a 1-channel WAV.",
      "pan is not automatable and has no envelope support in the renderer.",
      "No measured channel balance or gain."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.pan", [82, 82]),
      rendererSource("compileNode / pan", [547, 561]),
      rendererSource("buildSignal / pan", [1198, 1209]),
      rendererSource("signalEndInfo / pan", [828, 828]),
      sourceWithoutLines("tests/anae-editor/stereo.test.ts", "renderer compile assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.gate",
    "moduleVersion": "0.1.0",
    "role": "processor",
    "output": audioOutput("input", [-1, 1]),
    "timing": {
      "continuity": "gated",
      "start": { "at": "event", "portId": "open" },
      "stop": { "at": "event", "portId": "close" }
    },
    "determinism": deterministic("The gain is 0 at render start and follows the node's timeline trigger events and any event connections in a deterministic order: project time first, then timeline events before connection events at the same instant, then project order / per-source sequence; the later event wins."),
    "backends": verifiedBackend([
      "Measured cases `gate-active-rms` and `gate-quiet-rms`: a 300 Hz sine × 0.4 through the gate with trigger pairs at 0.1/0.2 s, 0.4/0.5 s and 0.7/0.8 s, offline 48 kHz mono; open windows measured 0.2828 RMS and closed windows measured 0.",
      "M1-06 measured event connections: `anae.event-source` triggers at 0.1 s and 0.7 s through open/close connections render byte-identical WAV to the same graph driven by timeline triggers (work/batch2-20261206/evidence/m1-06). Repeated triggers (0.1–0.6 s) and one producer fanned out to two gates also match their timeline equivalents byte for byte.",
      "M2-R-11 measured subgraph boundary: an external event source drives a Gate inside a subgraph, and an internal event source drives an external Gate; both render byte-identical to their flat references (work/batch2-20261206/evidence/m2r11).",
      planAdapterCaveat,
      "Event payload data is not executable: timeline events carrying payload/data fields are rejected with UNSUPPORTED_CAPABILITY, and event connections carry valueless triggers only.",
      "Closed at render start; never opened means silence; still open at the render end means the input keeps sounding to the end. The behavior record type has no still-open variant, so this limitation carries that case.",
      "Live preview was checked against the same compile path with a fake Web Audio context; audible realtime monitoring at other sample rates is not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.gate", [84, 84]),
      rendererSource("compileNode / gate", [600, 681]),
      rendererSource("buildSignal / gate", [1277, 1288]),
      rendererSource("signalEndInfo / gate", [897, 919]),
      appSource("packages/soundgraph/src/validation.ts", "validateSoundGraph / timeline events", [158, 200]),
      appSource("packages/sdk/src/query.ts", "executionCapabilities", [484, 510]),
      baselineMeasurement("webaudio-offline-gate-active-rms", "gate-active-rms", "rmsActiveWindow0", 0.28283800069313203, 0.004),
      baselineMeasurement("webaudio-offline-gate-quiet-rms", "gate-quiet-rms", "rmsQuietWindow0", 0, 0),
      evidenceMeasurement(
        "webaudio-offline-gate-event-connection-open", "tests/fixtures/handoff/anae-studio/artifacts/m1-06-event-evidence.json",
        "event-driven", "traces.eventDriven.gate1[1].timeSeconds", 0.1, 0.001,
      ),
      evidenceMeasurement(
        "webaudio-offline-gate-event-connection-close", "tests/fixtures/handoff/anae-studio/artifacts/m1-06-event-evidence.json",
        "event-driven", "traces.eventDriven.gate1[2].timeSeconds", 0.7, 0.001,
      ),
      evidenceMeasurement(
        "webaudio-offline-gate-subgraph-event-boundary", "tests/fixtures/handoff/anae-studio/artifacts/m2r11-analysis.json",
        "external-to-internal", "wavPairs[0].differentSamples", 0, 0,
      )
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.event-source",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": eventOutput(),
    "timing": {
      "continuity": "one-shot",
      "start": { "at": "render-start" },
      "stop": {
        "at": "parameter", "parameterId": "atSeconds", "required": false, "fallback": "none",
        "suggestedDefault": 0.1, "minimum": 0, "maximum": 30, "rounding": "sample"
      }
    },
    "determinism": deterministic("Emits `count` valueless triggers at atSeconds + index × intervalSeconds from instance start. No random source; the same graph snapshot produces the same event list in duration analysis, preview and offline render. Count > 1 requires intervalSeconds > 0."),
    "backends": verifiedBackend([
      "M1-06 measured: triggers at 0.1 s and 0.7 s drive anae.gate through event connections; gate AudioParam trace and the rendered WAV are byte-identical to the timeline-trigger baseline (work/batch2-20261206/evidence/m1-06).",
      "M2-R-11 measured: an internal event source exposed through a subgraph event output drives an external Gate; byte-identical to the flat reference (work/batch2-20261206/evidence/m2r11).",
      "Repeat measured: three open events at 0.1/0.3/0.5 s and three close events at 0.2/0.4/0.6 s render byte-identical to six timeline triggers; PCM windows are 0.1–0.2, 0.3–0.4 and 0.5–0.6 s.",
      planAdapterCaveat,
      "Only event outputs are produced. Event payload data is not executable in this slice, and the event list is static for the requested window (no live input or interactive retrigger).",
      "Measured run conditions: offline 48 kHz mono through the editor plan adapter; realtime preview shares the same compile path but was checked with a fake Web Audio context, not by audible monitoring."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.event-source", [90, 94]),
      rendererSource("compileNode / event-source", [355, 380]),
      appSource("packages/soundgraph/src/validation.ts", "validateSoundGraph / timeline events", [158, 200]),
      appSource("packages/sdk/src/query.ts", "executionCapabilities", [484, 510]),
      evidenceMeasurement(
        "webaudio-offline-event-source-first-trigger", "tests/fixtures/handoff/anae-studio/artifacts/m1-06-event-evidence.json",
        "repeated", "traces.repeated.gate1[1].timeSeconds", 0.1, 0.001,
      ),
      evidenceMeasurement(
        "webaudio-offline-event-source-third-trigger", "tests/fixtures/handoff/anae-studio/artifacts/m1-06-event-evidence.json",
        "repeated", "traces.repeated.gate1[5].timeSeconds", 0.5, 0.001,
      )
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.lfo",
    "moduleVersion": "0.1.0",
    "role": "modulator",
    "output": controlOutput([-0.5, 0.5]),
    "timing": continuousTiming(),
    "determinism": deterministic("Builds a sine OscillatorNode at the configured rate scaled by depth/2; the phase starts fresh at render start. No random source."),
    "backends": verifiedBackend([
      "Measured cases `lfo-upper-level-120hz` and `lfo-lower-level-120hz`: a 2 Hz, depth 0.8 LFO drives two gains on 120 Hz and 280 Hz sines, offline 48 kHz mono; the 120 Hz level moved between 0.1788 and 0.0372.",
      planAdapterCaveat,
      "The shape is a sine. The control output is (depth/2) × sine; a gain's modulationIn multiplies its level by 1 - depth/2 + (depth/2) × sine, so modulation only attenuates (depth 1 reaches 0..1).",
      "The only executable control target is anae.gain.modulationIn (packages/sdk/src/query.ts controlTargets); connecting controlOut to anything else fails at compile time.",
      "Control runs at audio rate through an AudioParam; multi-source mixing, smoothing and live playback are not measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.lfo", [84, 87]),
      rendererSource("compileNode / lfo", [523, 533]),
      rendererSource("buildLfo", [959, 971]),
      rendererSource("buildSignal / lfo", [1174, 1180]),
      rendererSource("signalEndInfo / lfo", [780, 783]),
      appSource("packages/sdk/src/query.ts", "controlTargets", [19, 22]),
      baselineMeasurement("webaudio-offline-lfo-upper-level", "lfo-upper-level-120hz", "levelAt120HzUpperLfoPhase", 0.17881476147117298, 0.006),
      baselineMeasurement("webaudio-offline-lfo-lower-level", "lfo-lower-level-120hz", "levelAt120HzLowerLfoPhase", 0.03718207584514669, 0.006)
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.mixer",
    "moduleVersion": "0.1.0",
    "role": "router",
    "output": audioOutput("input", [-1, 1]),
    "timing": inputTiming(),
    "determinism": deterministic("A Web Audio GainNode sum of the connected lanes; output ends when the last connected lane ends. No random source."),
    "backends": verifiedBackend([
      "Measured cases `mixer-120hz-level` and `mixer-280hz-level`: two gains (0.18) carrying 120 Hz and 280 Hz sines into in1/in2 with inputs = 2; both components appear at about 0.1788 in one mono output, offline 48 kHz mono.",
      planAdapterCaveat,
      "Definitions always expose in1..in8; the inputs parameter (1..8, default 2) sets the active count and a connection to a port above the active count fails at compile time.",
      "Each lane accepts at most one source and at least one lane must be connected.",
      "The mixer sums lanes without per-lane gain, so the declared nominal range can be exceeded by summing; only a two-input case is measured."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/engine.ts", "baseDefinitions / anae.mixer", [88, 88]),
      appSource("apps/anae-editor/src/engine.ts", "mixerInputs / mixerMaxInputs", [13, 18]),
      rendererSource("compileNode / mixer", [593, 618]),
      rendererSource("buildSignal / mix", [978, 991]),
      rendererSource("signalEndInfo / mix", [853, 864]),
      baselineMeasurement("webaudio-offline-mixer-120hz", "mixer-120hz-level", "component120HzInMixedOutput", 0.17881476147117298, 0.006),
      baselineMeasurement("webaudio-offline-mixer-280hz", "mixer-280hz-level", "component280HzInMixedOutput", 0.17880997450173547, 0.006)
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.triangle",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-1, 1]),
    "timing": continuousTiming(),
    "determinism": deterministic("The bundled waveform plugin returns an OscillatorNode with type triangle; output is a function of frequency and the render window, with no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Registered by the bundled plugin (`apps/anae-editor/src/oscillator-plugin.ts`); only source, registry and Fake-Web-Audio compile tests (`tests/anae-editor/waveforms.test.ts`), no audio measurement.",
      "The host renderer calls the plugin createNode, which only sets OscillatorNode.type; the registry requires the plugin to declare realtime and offline support for the webaudio backend.",
      "The definition description uses unmeasured subjective tone labels; no spectrum, level or aliasing measurement exists.",
      "frequency is automatable through the generic voice path."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformModule", [7, 24]),
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformPlugin manifest/createNode", [26, 55]),
      rendererSource("compileNode / plugin fallback", [634, 640]),
      rendererSource("buildSignal / voice", [1254, 1261]),
      appSource("packages/plugin-sdk/src/index.ts", "createPluginRegistry", [32, 70]),
      sourceWithoutLines("tests/anae-editor/waveforms.test.ts", "registration and renderer-type assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.square",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-1, 1]),
    "timing": continuousTiming(),
    "determinism": deterministic("The bundled waveform plugin returns an OscillatorNode with type square; output is a function of frequency and the render window, with no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Registered by the bundled plugin (`apps/anae-editor/src/oscillator-plugin.ts`); only source, registry and Fake-Web-Audio compile tests (`tests/anae-editor/waveforms.test.ts`), no audio measurement.",
      "The host renderer calls the plugin createNode, which only sets OscillatorNode.type; the registry requires the plugin to declare realtime and offline support for the webaudio backend.",
      "The definition description uses unmeasured subjective tone labels; no spectrum, level or aliasing measurement exists.",
      "frequency is automatable through the generic voice path."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformModule", [7, 24]),
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformPlugin manifest/createNode", [26, 55]),
      rendererSource("compileNode / plugin fallback", [634, 640]),
      rendererSource("buildSignal / voice", [1254, 1261]),
      appSource("packages/plugin-sdk/src/index.ts", "createPluginRegistry", [32, 70]),
      sourceWithoutLines("tests/anae-editor/waveforms.test.ts", "registration and renderer-type assertions")
    ]
  },
  {
    "schemaVersion": "0.1.0",
    "moduleId": "anae.sawtooth",
    "moduleVersion": "0.1.0",
    "role": "source",
    "output": audioOutput("mono", [-1, 1]),
    "timing": continuousTiming(),
    "determinism": deterministic("The bundled waveform plugin returns an OscillatorNode with type sawtooth; output is a function of frequency and the render window, with no random source."),
    "backends": limitedBackend([
      sourceOnlyCaveat,
      "Registered by the bundled plugin (`apps/anae-editor/src/oscillator-plugin.ts`); only source, registry and Fake-Web-Audio compile tests (`tests/anae-editor/waveforms.test.ts`), no audio measurement.",
      "The host renderer calls the plugin createNode, which only sets OscillatorNode.type; the registry requires the plugin to declare realtime and offline support for the webaudio backend.",
      "The definition description uses unmeasured subjective tone labels; no spectrum, level or aliasing measurement exists.",
      "frequency is automatable through the generic voice path."
    ]),
    "evidence": [
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformModule", [7, 24]),
      appSource("apps/anae-editor/src/oscillator-plugin.ts", "waveformPlugin manifest/createNode", [26, 55]),
      rendererSource("compileNode / plugin fallback", [634, 640]),
      rendererSource("buildSignal / voice", [1254, 1261]),
      appSource("packages/plugin-sdk/src/index.ts", "createPluginRegistry", [32, 70]),
      sourceWithoutLines("tests/anae-editor/waveforms.test.ts", "registration and renderer-type assertions")
    ]
  }
];


/**
 * M2-R-09a: a backend family is reached through one or more execution paths and
 * evidence belongs to the path that produced it. `webaudio` is the registration
 * and family id; the runtime entries report `webaudio` (legacy renderer) and
 * `webaudio-plan` (editor plan adapter). A path with no matching measurement is
 * listed as unverified instead of inheriting another path's evidence.
 */
const executionPathEntries: readonly { readonly id: string; readonly familyId: string; readonly backendId: string }[] =
  Object.freeze([
    Object.freeze({ id: "legacy", familyId: "webaudio", backendId: "webaudio" }),
    Object.freeze({ id: "plan", familyId: "webaudio", backendId: "webaudio-plan" }),
  ]);

function withExecutionPaths(record: ModuleBehavior): ModuleBehavior {
  const backend = record.backends[0];
  if (backend === undefined) return record;
  const measuredPaths = new Set(record.evidence
    .filter((item): item is Extract<ModuleBehavior["evidence"][number], { kind: "measured" }> => item.kind === "measured")
    .map(item => item.path)
    .filter((value): value is string => value !== undefined));
  const executionPaths: BehaviorExecutionPath[] = executionPathEntries
    .filter(entry => entry.familyId === backend.id)
    .map(entry => {
      const measuredHere = measuredPaths.has(entry.id);
      return Object.freeze({
        id: entry.id,
        familyId: entry.familyId,
        backendId: entry.backendId,
        status: measuredHere ? backend.status : "unverified" as const,
        ...(measuredHere
          ? { limitations: backend.limitations ?? [] }
          : { limitations: ["No module-scoped measurement exists on this execution path; the path executes the same module code but its evidence stays unverified."] }),
      });
    });
  return { ...record, executionPaths };
}

export const builtinModuleBehaviors: readonly ModuleBehavior[] = declaredModuleBehaviors.map(withExecutionPaths);
