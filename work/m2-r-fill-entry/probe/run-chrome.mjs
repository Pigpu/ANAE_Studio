// M2-R-03 shared fill entry: Chrome half.
//
// Opens each .soundgraph project through the normal project parser, then runs
// open, duration analysis, offline export and a start/stop preview through the
// prototype engine whose three paths share prepareExecution(). Writes one WAV
// per exporting case plus renders.json.
//
//   npm run dev:editor -- --port 5191 --strictPort
//   chrome --headless=new --remote-debugging-port=9354 --autoplay-policy=no-user-gesture-required
//   node work/m2-r-fill-entry/probe/run-chrome.mjs

import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { cases, fixed } from "./cases.mjs";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const output = new URL("../results/", import.meta.url);
const projects = new URL("../projects/", import.meta.url);
const enginePath = fileURLToPath(new URL("./engine.mjs", import.meta.url)).replaceAll("\\", "/");

const requests = [];
for (const item of cases) {
  if (!item.inProject) continue;
  requests.push({ id: item.id, text: (await readFile(new URL(`${item.id}.soundgraph`, projects), "utf8")).trimEnd() });
}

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
      const timeout = setTimeout(() => reject(new Error("Chrome evaluation timed out.")), 45000);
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
  return { browser: browser.Browser, evaluate, close: async () => {
    socket.close();
    await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
  } };
}

const browser = await connect();
const rendered = new Map();
try {
  for (const request of requests) {
    const result = await browser.evaluate(`(async ({text, enginePath}) => {
      const { parseProject } = await import("/src/project-file.ts");
      const { baseNodeDefinitions } = await import("/src/engine.ts");
      const { createFillEngine } = await import(enginePath);
      const definitions = baseNodeDefinitions();
      const project = parseProject(text, definitions);
      if (!project.ok) return { parse: { ok: false, error: project.error } };
      const engine = createFillEngine(project.project.graph, definitions);
      const open = engine.open();
      if (!open.ok) return { parse: { ok: true }, open, analysis: null, exported: null, preview: null, cleanup: null, report: engine.report() };
      const analysis = engine.analyze(${fixed.sampleRateHz});
      const exported = await engine.render({
        durationSeconds: ${fixed.exportSeconds}, sampleRateHz: ${fixed.sampleRateHz}, channels: ${fixed.channels},
      });
      let wav = null;
      if (exported.ok) {
        const data = new Uint8Array(await exported.blob.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < data.length; offset += 8192) {
          binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
        }
        wav = btoa(binary);
      }
      const preview = await engine.preview({
        durationSeconds: ${fixed.previewSeconds}, sampleRateHz: ${fixed.sampleRateHz},
        channels: ${fixed.channels}, gain: ${fixed.previewGain}, holdMilliseconds: 150,
      });
      const cleanup = await engine.closePreviewContext();
      return {
        parse: { ok: true },
        open: { ...open, fills: open.fills },
        analysis: { ok: analysis.ok, analysis: analysis.analysis, export: analysis.export, error: analysis.error ?? null },
        exported: exported.ok ? { ok: true, bytes: exported.bytes, wav } : { ok: false, error: exported.error },
        preview,
        cleanup,
        report: engine.report(),
      };
    })(${JSON.stringify({ text: request.text, enginePath: `/@fs/${enginePath}` })})`);
    rendered.set(request.id, result);
  }
} finally {
  await browser.close();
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

await mkdir(output, { recursive: true });
const records = [];
const buffers = new Map();
for (const request of requests) {
  const result = rendered.get(request.id);
  const record = {
    id: request.id,
    parse: result.parse,
    open: result.open ?? null,
    analysis: result.analysis ?? null,
    preview: result.preview ?? null,
    cleanup: result.cleanup ?? null,
    source: result.report ? {
      unchanged: result.report.sourceUnchanged,
      revision: result.report.sourceRevision,
      derivedRevision: result.report.derivedRevision,
      historyLength: result.report.historyLength,
      purposes: result.report.purposes,
      fills: result.report.fills,
    } : null,
  };
  if (result.exported?.ok === true) {
    const wav = Buffer.from(result.exported.wav, "base64");
    await writeFile(new URL(`${request.id}.wav`, output), wav);
    buffers.set(request.id, wav);
    record.export = { ok: true, bytes: wav.length, ...measure(decode(wav)) };
  } else {
    record.export = result.exported ?? null;
  }
  records.push(record);
}

const sameBytes = (left, right) => {
  const a = buffers.get(left);
  const b = buffers.get(right);
  return a === undefined || b === undefined ? null : a.equals(b);
};
const previous = new URL("../../m2-r-burst-duration/results/", import.meta.url);
async function matchesPrevious(caseId, file) {
  const current = buffers.get(caseId);
  if (current === undefined) return null;
  try {
    return current.equals(await readFile(new URL(file, previous)));
  } catch {
    return null;
  }
}

const byId = new Map(records.map((record) => [record.id, record]));
const comparisons = {
  filledEqualsExplicit018: sameBytes("missing", "explicit-0.018"),
  explicit018MatchesPreviousProbe: await matchesPrevious("explicit-0.018", "explicit-default.wav"),
  explicit06MatchesPreviousProbe: await matchesPrevious("explicit-0.06", "explicit-valid.wav"),
  missingPreviewCleanedUp: byId.get("missing")?.cleanup?.stateAfter === "closed",
  missingPreviewStopped: byId.get("missing")?.preview?.session?.stoppedCleanly === true,
  missingSourceUnchanged: byId.get("missing")?.source?.unchanged === true,
};
const invalid = ["out-of-range", "null", "unknown-version", "unknown-module"];
const invalidRejected = invalid.every((id) => {
  const record = byId.get(id);
  return record !== undefined && record.parse.ok === false && record.open === null && record.export === null;
});

const evidence = {
  generatedAt: new Date().toISOString(),
  browser: browser.browser,
  backendId: "webaudio",
  rate: fixed.sampleRateHz,
  channels: fixed.channels,
  exportSeconds: fixed.exportSeconds,
  previewSeconds: fixed.previewSeconds,
  previewGain: fixed.previewGain,
  seed: fixed.seed,
  nodeId: fixed.nodeId,
  graphId: fixed.graphId,
  cases: records,
  comparisons,
  invalidRejected,
};
await writeFile(new URL("renders.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));

for (const [name, value] of Object.entries(comparisons)) {
  if (value === false) process.exitCode = 1;
}
if (invalidRejected !== true) process.exitCode = 1;