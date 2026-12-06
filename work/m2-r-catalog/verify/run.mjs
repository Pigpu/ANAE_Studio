// M2-R-02 first slice: render the two noise sources in the real editor build and
// check the declared behaviour against the actual WAV.
//
// Prerequisites (see tests/dsp-baseline/README.md):
//   1. npm run dev:editor -- --port 5191 --strictPort
//   2. a headless Chrome with --remote-debugging-port=9354
//   3. node work/m2-r-catalog/verify/run.mjs
//
// Writes results/ with one WAV per case and results.json. Exit code 1 if any
// check fails; failures are kept in results.json with the measured values.

import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cases, repeats } from "./fixtures.mjs";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const rate = 48000;
const output = new URL("../results/", import.meta.url);
const baselineWav = new URL("../../m2-r-baseline/continuous-noise.wav", import.meta.url);

// Renderer facts this script checks against (packages/renderer-webaudio/src/index.ts).
const whiteAmplitude = 0.25;          // line 1230: (random * 2 - 1) * 0.25
const burstAmplitude = 0.7;           // line 1230: 0.7 * (1 - i / (frames - 1)) ** 2
const fadeSeconds = 0.008;            // line 5, applied to every render
const whiteRms = whiteAmplitude / Math.sqrt(3);
const expectedBurstPeak = (seconds) => {
  const frames = Math.ceil(seconds * rate);
  let peak = 0;
  for (let index = 0; index < frames; index += 1) {
    const fade = Math.min(1, index / (fadeSeconds * rate));
    const decay = burstAmplitude * (1 - index / Math.max(1, frames - 1)) ** 2;
    peak = Math.max(peak, fade * decay);
  }
  return peak;
};

async function connect() {
  const browser = await (await fetch(`${chrome}/json/version`)).json();
  const page = await (await fetch(`${chrome}/json/new?${editor}/`, { method: "PUT" })).json();
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  function evaluate(expression) {
    return new Promise((resolve, reject) => {
      const request = ++id;
      const timeout = setTimeout(() => reject(new Error("Chrome evaluation timed out.")), 30000);
      const receive = (event) => {
        const response = JSON.parse(event.data);
        if (response.id !== request) return;
        clearTimeout(timeout);
        socket.removeEventListener("message", receive);
        const error = response.error ?? response.result?.exceptionDetails;
        if (error) reject(new Error(error.exception?.description ?? JSON.stringify(error)));
        else resolve(response.result.result.value);
      };
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({
        id: request, method: "Runtime.evaluate",
        params: { expression, returnByValue: true, awaitPromise: true },
      }));
    });
  }
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await evaluate(`location.origin === "${editor}" && document.readyState === "complete"`)) break;
    if (attempt === 59) throw new Error("The Vite editor did not load.");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return {
    browser: browser.Browser,
    evaluate,
    async close() {
      socket.close();
      await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
    },
  };
}

async function render(browserEvaluate, request) {
  const result = await browserEvaluate(`(async ({graph, durationSeconds}) => {
    const engine = await import("/src/engine.ts");
    const value = (result) => {
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const sdk = value(engine.openEngine(graph, undefined, "plan"));
    const rendered = value(await sdk.render({
      graph, channels: 1, sampleRateHz: ${rate}, durationSeconds,
    }));
    const wav = new Uint8Array(await engine.takeWav(rendered.artifact.id).arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < wav.length; offset += 8192) {
      binary += String.fromCharCode(...wav.subarray(offset, offset + 8192));
    }
    return {
      wav: btoa(binary),
      duration: engine.analyzeDuration(graph),
      exportDuration: engine.analyzeExport(graph, ${rate}),
    };
  })(${JSON.stringify(request)})`);
  return {
    wav: Buffer.from(result.wav, "base64"),
    duration: result.duration,
    exportDuration: result.exportDuration,
  };
}

function decode(wav) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), rate);
  assert.equal(wav.readUInt16LE(34), 16);
  const frames = (wav.length - 44) / 2;
  return Int16Array.from({ length: frames }, (_, index) => wav.readInt16LE(44 + index * 2));
}

const seconds = (samples, index) => index / rate;
const rms = (samples, start, end) => {
  const from = Math.round(start * rate);
  const to = Math.min(samples.length, Math.round(end * rate));
  let sum = 0;
  for (let index = from; index < to; index += 1) sum += (samples[index] / 32768) ** 2;
  return Math.sqrt(sum / (to - from));
};
const peakOf = (samples) => {
  let peak = 0;
  let frame = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.abs(samples[index]);
    if (value > peak) { peak = value; frame = index; }
  }
  return { peak: peak / 32768, frame };
};
const firstNonZero = (samples) => samples.findIndex((sample) => sample !== 0);
const lastNonZero = (samples) => {
  for (let index = samples.length - 1; index >= 0; index -= 1) if (samples[index] !== 0) return index;
  return -1;
};
const difference = (left, right) => {
  let changed = 0;
  let max = 0;
  for (let index = 0; index < left.length; index += 1) {
    const delta = Math.abs(left[index] - right[index]);
    if (delta > 0) changed += 1;
    if (delta > max) max = delta;
  }
  return { changed, max };
};
const near = (actual, expected, tolerance, label) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${label}: expected ${expected} ± ${tolerance}, measured ${actual}`);
const continuous = (result) => result.ok && result.value.kind === "continuous";
const finiteSeconds = (result) => result.ok && result.value.kind === "finite" ? result.value.seconds : null;

await mkdir(output, { recursive: true });
const browser = await connect();
let baseline;
try {
  baseline = decode(await readFile(baselineWav));
} catch {
  baseline = undefined;
}

const rendered = new Map();
const requests = [
  ...cases.map(({ id, graph, durationSeconds }) => ({ id, graph, durationSeconds })),
  ...repeats.map(({ id, of }) => {
    const source = cases.find((item) => item.id === of);
    assert.ok(source, `Repeat case ${id} references ${of}.`);
    return { id, graph: source.graph, durationSeconds: source.durationSeconds };
  }),
];
try {
  for (const request of requests) {
    const result = await render(browser.evaluate, { graph: request.graph, durationSeconds: request.durationSeconds });
    await writeFile(new URL(`${request.id}.wav`, output), result.wav);
    rendered.set(request.id, { ...result, samples: decode(result.wav) });
  }
} finally {
  await browser.close();
}

const casesOut = [];
function runCase(id, check) {
  const entry = rendered.get(id);
  try {
    check(entry);
    casesOut.push({ id, passed: true, ...entry.measure });
  } catch (error) {
    casesOut.push({ id, passed: false, error: error.message, ...entry.measure });
    process.exitCode = 1;
  }
}

const white = rendered.get("white-continuous-3s");
white.measure = {
  frames: white.samples.length,
  durationSeconds: seconds(white.samples, white.samples.length),
  peak: peakOf(white.samples).peak,
  rmsWindows: [0.15, 1.0, 2.0, 2.85].map((start) => rms(white.samples, start, start + 0.1)),
  declaredRange: [-whiteAmplitude, whiteAmplitude],
  expectedRms: whiteRms,
  durationAnalysis: white.duration,
  exportAnalysis: white.exportDuration,
};
runCase("white-continuous-3s", (entry) => {
  assert.ok(continuous(entry.duration), `White noise must analyse as continuous, got ${JSON.stringify(entry.duration)}`);
  for (const [index, value] of entry.measure.rmsWindows.entries()) {
    near(value, whiteRms, 0.004, `white RMS window ${index}`);
  }
  assert.ok(entry.measure.peak <= whiteAmplitude + 1 / 32768, "white peak exceeds the declared 0.25 bound");
  assert.ok(entry.measure.peak >= whiteAmplitude - 0.01, "white peak should approach the declared 0.25 bound");
});

const whiteOther = rendered.get("white-continuous-3s-seed2");
whiteOther.measure = {
  differenceFromBase: difference(white.samples, whiteOther.samples),
  rmsWindows: [0.15, 1.0, 2.0, 2.85].map((start) => rms(whiteOther.samples, start, start + 0.1)),
};
runCase("white-continuous-3s-seed2", (entry) => {
  assert.ok(entry.measure.differenceFromBase.changed > entry.samples.length * 0.9,
    "a different graph seed must change the noise sequence");
  for (const value of entry.measure.rmsWindows) near(value, whiteRms, 0.004, "white RMS with the other seed");
});

const whiteRepeat = rendered.get("white-continuous-3s-repeat");
whiteRepeat.measure = { differenceFromBase: difference(white.samples, whiteRepeat.samples) };
runCase("white-continuous-3s-repeat", (entry) => {
  assert.equal(entry.measure.differenceFromBase.changed, 0, "the same graph and seed must render the same samples");
});

const gainCase = rendered.get("white-gain-0.2-1s");
const gainCaseMeasure = {
  frames: gainCase.samples.length,
  peak: peakOf(gainCase.samples).peak,
  rmsWindows: [0.15, 0.45, 0.75].map((start) => rms(gainCase.samples, start, start + 0.1)),
  expectedRms: whiteAmplitude * 0.2 / Math.sqrt(3),
  matchesBaselineWav: baseline ? difference(baseline, gainCase.samples) : null,
  durationAnalysis: gainCase.duration,
};
gainCase.measure = gainCaseMeasure;
runCase("white-gain-0.2-1s", (entry) => {
  for (const value of entry.measure.rmsWindows) near(value, entry.measure.expectedRms, 0.002, "white RMS after 0.2 gain");
  assert.ok(entry.measure.peak <= 0.05 + 1 / 32768, "white peak after 0.2 gain exceeds 0.05");
  if (baseline !== undefined) {
    assert.equal(entry.measure.matchesBaselineWav.changed, 0,
      "a fresh render must match the earlier dsp-baseline WAV sample for sample");
  }
});

function burstMeasure(entry, durationSeconds) {
  const frames = Math.ceil(durationSeconds * rate);
  const last = lastNonZero(entry.samples);
  return {
    declaredDurationParameter: durationSeconds,
    expectedEndFrame: frames,
    firstNonZero: firstNonZero(entry.samples),
    lastNonZero: last,
    lastNonZeroSeconds: seconds(entry.samples, last),
    silentAfterEnd: last < frames && entry.samples.subarray(frames).every((sample) => sample === 0),
    peak: peakOf(entry.samples).peak,
    peakFrame: peakOf(entry.samples).frame,
    expectedPeak: expectedBurstPeak(durationSeconds),
    declaredRange: [-burstAmplitude, burstAmplitude],
    rmsWindows: [0.005, 0.02, Math.max(0.005, durationSeconds - 0.006)].map(
      (start) => rms(entry.samples, start, Math.min(start + 0.01, durationSeconds))),
    durationAnalysis: entry.duration,
    exportAnalysis: entry.exportDuration,
  };
}

for (const [id, durationSeconds] of [["burst-60ms", 0.06], ["burst-default", 0.018], ["burst-80ms", 0.08]]) {
  const entry = rendered.get(id);
  entry.measure = burstMeasure(entry, durationSeconds);
  runCase(id, (value) => {
    assert.equal(finiteSeconds(value.measure.durationAnalysis), durationSeconds,
      `Burst must analyse as a ${durationSeconds}s transient`);
    near(value.measure.exportAnalysis.value.seconds, durationSeconds, 1e-6, "export duration");
    assert.ok(value.measure.firstNonZero <= 2, "the burst must start at the render start");
    assert.ok(value.measure.lastNonZero < value.measure.expectedEndFrame, "the burst must end inside its duration");
    assert.ok(value.measure.silentAfterEnd, "the output must be silent after the burst");
    assert.ok(value.measure.peak <= burstAmplitude + 1 / 32768, "burst peak exceeds the declared 0.7 bound");
    near(value.measure.peak, value.measure.expectedPeak, 0.01, "burst peak after the render fade");
  });
}

const burstRepeat = rendered.get("burst-60ms-repeat");
burstRepeat.measure = { differenceFromBase: difference(rendered.get("burst-60ms").samples, burstRepeat.samples) };
runCase("burst-60ms-repeat", (entry) => {
  assert.equal(entry.measure.differenceFromBase.changed, 0, "the same burst graph and seed must render the same samples");
});

const evidence = {
  generatedAt: new Date().toISOString(),
  backendId: "webaudio",
  mode: "offline",
  browser: browser.browser,
  rate,
  channels: 1,
  fadeSeconds,
  whiteAmplitude,
  burstAmplitude,
  baselineWavCompared: baseline !== undefined,
  baselineWav: "../../m2-r-baseline/continuous-noise.wav",
  cases: casesOut,
};
await writeFile(new URL("results.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));
if (casesOut.some((entry) => !entry.passed)) process.exitCode = 1;