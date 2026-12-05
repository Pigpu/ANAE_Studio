// M2-R-03 prerequisite: Chrome half of the short-burst duration probe.
//
// Renders the same fixed graph through the direct path and through option A
// (reject before execution) and option B (fill the catalog default), then
// compares the WAV bytes and checks the duration analysis against the audio.
//
//   npm run dev:editor -- --port 5191 --strictPort
//   chrome --headless=new --remote-debugging-port=9354 --user-data-dir=<dir>
//   node work/m2-r-burst-duration/probe/run-chrome.mjs

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { burstGraph, fixed } from "../../m2-r-burst-duration/probe/graphs.mjs";
import { fillRegisteredDefaults, rejectMissingRequired } from "../../m2-r-burst-duration/probe/options.mjs";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const output = new URL("../results/", import.meta.url);
const definitions = baseNodeDefinitions();

const base = burstGraph({ duration: 0.018 });
const missing = burstGraph({});
const valid = burstGraph({ duration: 0.06 });

const rejected = rejectMissingRequired(missing);
const filled = fillRegisteredDefaults(missing, definitions);
const filledValid = fillRegisteredDefaults(base, definitions);
const acceptedDefault = rejectMissingRequired(base);
const acceptedNondefault = rejectMissingRequired(valid);
assert.ok(acceptedDefault.ok && acceptedNondefault.ok);

const requests = [
  { id: "explicit-default", path: "direct", graph: base },
  { id: "explicit-valid", path: "direct", graph: valid },
  { id: "missing", path: "direct", graph: missing, expectError: true },
  { id: "missing-filled", path: "option-b", graph: filled.graph },
  { id: "below-min", path: "direct", graph: burstGraph({ duration: 0.004 }), expectError: true },
  { id: "above-max", path: "direct", graph: burstGraph({ duration: 0.081 }), expectError: true },
  // NaN and Infinity cannot cross the debugger's JSON boundary; `null` is what
  // they look like after a JSON round trip, so the browser sees that shape.
  { id: "null", path: "direct", graph: burstGraph({ duration: null }), expectError: true },
  { id: "explicit-default-via-a", path: "option-a", graph: acceptedDefault.graph },
  { id: "explicit-default-via-b", path: "option-b", graph: filledValid.graph },
  { id: "explicit-valid-via-a", path: "option-a", graph: acceptedNondefault.graph },
  { id: "explicit-valid-via-b", path: "option-b", graph: fillRegisteredDefaults(valid, definitions).graph },
];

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

function decode(wav) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  const frames = (wav.length - 44) / 2;
  return Int16Array.from({ length: frames }, (_, index) => wav.readInt16LE(44 + index * 2));
}

function measure(samples) {
  let peak = 0;
  let last = -1;
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.abs(samples[index]);
    if (value > peak) peak = value;
    if (value !== 0) last = index;
  }
  return { frames: samples.length, peak: peak / 32768, lastNonZero: last };
}

const browser = await connect();
const rendered = new Map();
try {
  for (const request of requests) {
    const result = await browser.evaluate(`(async ({graph}) => {
      const engine = await import("/src/engine.ts");
      const value = (result) => {
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        return result.value;
      };
      const sdk = engine.openEngine(graph, undefined, "plan");
      if (!sdk.ok) return { opened: false, error: sdk.error };
      const render = await sdk.value.render({
        graph, channels: ${fixed.channels}, sampleRateHz: ${fixed.sampleRateHz},
        durationSeconds: ${fixed.exportSeconds},
      });
      if (!render.ok) return {
        opened: true,
        render: { ok: false, error: render.error },
        duration: engine.analyzeDuration(graph),
        exportDuration: engine.analyzeExport(graph, ${fixed.sampleRateHz}),
      };
      const wav = new Uint8Array(await engine.takeWav(render.value.artifact.id).arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < wav.length; offset += 8192) {
        binary += String.fromCharCode(...wav.subarray(offset, offset + 8192));
      }
      return {
        opened: true,
        render: { ok: true, wav: btoa(binary) },
        duration: engine.analyzeDuration(graph),
        exportDuration: engine.analyzeExport(graph, ${fixed.sampleRateHz}),
      };
    })(${JSON.stringify({ graph: request.graph })})`);
    rendered.set(request.id, result);
  }
} finally {
  await browser.close();
}

await mkdir(output, { recursive: true });
const records = [];
const buffers = new Map();
for (const request of requests) {
  const result = rendered.get(request.id);
  if (!result.opened) {
    records.push({ id: request.id, path: request.path, opened: false, error: result.error });
    continue;
  }
  if (!result.render.ok) {
    records.push({ id: request.id, path: request.path, opened: true, render: { ok: false, error: result.render.error }, duration: result.duration, exportDuration: result.exportDuration });
    continue;
  }
  const wav = Buffer.from(result.render.wav, "base64");
  await writeFile(new URL(`${request.id}.wav`, output), wav);
  buffers.set(request.id, wav);
  records.push({
    id: request.id,
    path: request.path,
    opened: true,
    render: { ok: true, bytes: wav.length, ...measure(decode(wav)) },
    duration: result.duration,
    exportDuration: result.exportDuration,
  });
}

const byId = new Map(records.map((record) => [record.id, record]));
function sameBytes(left, right) {
  const a = buffers.get(left);
  const b = buffers.get(right);
  if (a === undefined || b === undefined) return null;
  return a.equals(b);
}

const comparisons = {
  validDirectEqualsOptionA: sameBytes("explicit-default", "explicit-default-via-a"),
  validDirectEqualsOptionB: sameBytes("explicit-default", "explicit-default-via-b"),
  nondefaultDirectEqualsOptionA: sameBytes("explicit-valid", "explicit-valid-via-a"),
  nondefaultDirectEqualsOptionB: sameBytes("explicit-valid", "explicit-valid-via-b"),
  filledEqualsExplicitDefault: sameBytes("missing-filled", "explicit-default"),
  optionARejectedMissing: rejected.ok === false,
  optionAError: rejected.ok === false ? rejected.error : null,
  optionBFilledMissing: filled.changed,
  optionBFill: filled.filled,
  optionBFillOnValidGraph: filledValid.changed,
  directRenderOfMissing: byId.get("missing")?.render ?? null,
};

const evidence = {
  generatedAt: new Date().toISOString(),
  browser: browser.browser,
  backendId: "webaudio",
  mode: "offline",
  rate: fixed.sampleRateHz,
  channels: fixed.channels,
  exportSeconds: fixed.exportSeconds,
  seed: fixed.seed,
  nodeId: fixed.nodeId,
  graphId: fixed.graphId,
  cases: records,
  comparisons,
};
await writeFile(new URL("renders.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));
const expectedTrue = ["validDirectEqualsOptionA", "validDirectEqualsOptionB", "filledEqualsExplicitDefault",
  "nondefaultDirectEqualsOptionA", "nondefaultDirectEqualsOptionB", "optionARejectedMissing", "optionBFilledMissing"];
const expectedFalse = ["optionBFillOnValidGraph"];
for (const name of expectedTrue) {
  if (comparisons[name] !== true) process.exitCode = 1;
}
for (const name of expectedFalse) {
  if (comparisons[name] !== false) process.exitCode = 1;
}
if (comparisons.directRenderOfMissing?.ok !== false) process.exitCode = 1;
