// M2-R-02: record the two failure cases the behaviour query must keep apart.
//
// Case 1: a graph that passes graph validation but fails at render time because
//         the burst has no `duration` value.
// Case 2: the existing graph-validation error for an unknown module and for an
//         unknown version has the same shape, so a caller cannot tell them apart
//         from the graph path alone.
//
// Writes failures/failure-cases.json and one .soundgraph per case.
// Run with the editor on 5191 and Chrome on 9354 (same setup as verify/run.mjs).

import { mkdir, writeFile } from "node:fs/promises";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const output = new URL("../failures/", import.meta.url);

const endpoint = (nodeId, portId) => ({ nodeId, portId });
const graph = (id, nodes) => ({
  schemaVersion: "0.2.0", graphId: `catalog-${id}`, revision: 0, seed: 31415,
  layers: [{ id: "main", name: "Main", locked: false }], nodes, connections: [], timeline: [],
  output: endpoint(nodes[0].id, "audioOut"),
});
const node = (id, module, version, parameters = {}) =>
  ({ id, moduleId: module, moduleVersion: version, layerId: "main", parameters });

const cases = {
  "burst-missing-duration": graph("burst-missing-duration", [node("burst", "anae.noise-burst", "0.1.0")]),
  "unknown-module": graph("unknown-module", [node("noise", "anae.nope", "0.1.0")]),
  "unknown-version": graph("unknown-version", [node("noise", "anae.white-noise", "0.2.0")]),
};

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

const recorded = {};
try {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await evaluate(`location.origin === "${editor}" && document.readyState === "complete"`)) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await mkdir(output, { recursive: true });
  for (const [caseId, caseGraph] of Object.entries(cases)) {
    recorded[caseId] = await evaluate(`(async (graph) => {
      const engine = await import("/src/engine.ts");
      // Opening the engine runs the existing graph validation against the
      // registered catalog, so a case that opens has passed validation.
      const sdk = engine.openEngine(graph, undefined, "plan");
      let render = null;
      if (sdk.ok) {
        render = await sdk.value.render({ graph, channels: 1, sampleRateHz: 48000, durationSeconds: 0.5 });
        if (render && render.ok) {
          const wav = engine.takeWav(render.value.artifact.id);
          render = { ok: true, bytes: wav.size };
        }
      }
      return {
        engineOpened: sdk.ok,
        openError: sdk.ok ? null : sdk.error,
        render,
      };
    })(${JSON.stringify(caseGraph)})`);
    await writeFile(new URL(`${caseId}.soundgraph`, output), JSON.stringify(caseGraph, null, 2) + "\n");
  }
} finally {
  socket.close();
  await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
}

const evidence = {
  generatedAt: new Date().toISOString(),
  browser: browser.Browser,
  cases: recorded,
};
await writeFile(new URL("failure-cases.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));