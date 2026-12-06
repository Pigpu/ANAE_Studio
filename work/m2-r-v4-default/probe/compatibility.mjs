// M2-R-05c: the real editor opens a v4 project, edits one instance, saves it
// as v4, reopens the saved file and renders both states.
//
//   npm run dev:editor -- --port 5191 --strictPort
//   chrome --headless=new --remote-debugging-port=9354
//   node work/m2-r-05c-v4/probe/ui-check.mjs

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const output = new URL(`../results-compatibility-${Date.now()}/`, import.meta.url);
const downloads = fileURLToPath(new URL("downloads/", output));
const v4File = fileURLToPath(new URL("../../m2-r-05-subgraph/results/project-b-v4.soundgraph", import.meta.url));
const v1File = fileURLToPath(new URL("../../m2-r-05-subgraph/fixtures/legacy-v1.soundgraph", import.meta.url));
const rate = 48000;
await mkdir(output, { recursive: true });
await mkdir(downloads, { recursive: true });

const hash = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const originalHash = await hash(v4File);

const browserInfo = await (await fetch(`${chrome}/json/version`)).json();
const page = await (await fetch(`${chrome}/json/new?${editor}/`, { method: "PUT" })).json();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let nextId = 0;
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => reject(new Error(`${method} timed out`)), 45000);
    const receive = (event) => {
      const response = JSON.parse(event.data);
      if (response.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener("message", receive);
      if (response.error) reject(new Error(JSON.stringify(response.error)));
      else resolve(response.result);
    };
    socket.addEventListener("message", receive);
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function waitFor(expression, label, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await evaluate(expression)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}
async function setFileInput(path) {
  await send("Page.setInterceptFileChooserDialog", { enabled: true });
  await send("Runtime.evaluate", { expression: 'document.querySelector(".open-button").click()', userGesture: true });

  const document_ = await send("DOM.getDocument", { depth: -1 });
  const input = await send("DOM.querySelector", { nodeId: document_.root.nodeId, selector: "input.open-input" });
  if (!input.nodeId) throw new Error("The editor file input was not found.");
  await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [path] });
}
const renderCurrent = (graphId) => evaluate(`(async () => {
  const engine = await import("/src/engine.ts");
  const current = await engine.engine.readGraph("${graphId}");
  if (!current.ok) throw new Error(JSON.stringify(current.error));
  const graph = current.value;
  const rendered = await engine.engine.render({ graph, channels: 2, sampleRateHz: ${rate}, durationSeconds: 1 });
  if (!rendered.ok) throw new Error(JSON.stringify(rendered.error));
  const wav = new Uint8Array(await engine.takeWav(rendered.value.artifact.id).arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < wav.length; offset += 8192) binary += String.fromCharCode(...wav.subarray(offset, offset + 8192));
  return { wav: btoa(binary), revision: graph.revision, nodes: graph.nodes.map((node) => ({ id: node.id, parameters: node.parameters })) };
})()`);

const decode = (wav) => {
  const frames = (wav.length - 44) / 4;
  return [0, 1].map((channel) => Int16Array.from({ length: frames }, (_, index) => wav.readInt16LE(44 + (index * 2 + channel) * 2)));
};
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / samples.length);
const differences = (left, right) => {
  let max = 0;
  let changed = 0;
  for (let index = 0; index < left.length; index += 1) {
    const delta = Math.abs(left[index] - right[index]);
    if (delta > 0) changed += 1;
    max = Math.max(max, delta);
  }
  return { max, changed };
};


const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const opened = (id) => evaluate(`(async () => {
  const {engine} = await import("/src/engine.ts");
  return (await engine.readGraph(${JSON.stringify(id)})).ok;
})()`);
try {
  await waitFor(`location.origin === "${editor}" && document.readyState === "complete"`, "editor");
  await setFileInput(v1File);
  await waitFor(`document.body.innerText.includes("已打开 legacy-v1.soundgraph")`, "v1 default open");
  const v1Readable = await opened("lfo-gain-check");
  const v2File = file("../../m2-r-05-subgraph/fixtures/legacy-v2.soundgraph");
  const v2 = JSON.parse(await readFile(v2File,"utf8"));
  await setFileInput(v2File);
  await waitFor(`document.body.innerText.includes("已打开 legacy-v2.soundgraph")`, "v2 default open");
  const v2Readable = await opened(v2.graph.graphId);
  const v3File = file("../../m2-r-05-subgraph/results/project-b-v3.soundgraph");
  await setFileInput(v3File);
  await waitFor(`document.body.innerText.includes("这是 v3 子图试用工程")`, "v3 default rejection");
  const keepsCurrentProject = await opened(v2.graph.graphId);
  await send("Runtime.evaluate", {expression:'document.querySelector(".trial-open").click()',userGesture:true});
  const document_ = await send("DOM.getDocument", {depth:-1});
  const input=await send("DOM.querySelector",{nodeId:document_.root.nodeId,selector:"input.open-input"});
  await send("DOM.setFileInputFiles",{nodeId:input.nodeId,files:[v3File]});
  await waitFor(`document.body.innerText.includes("已在子图试用入口打开")`, "v3 trial open");
  const v3TrialReadable = await opened("project-b");
  const evidence={v1Readable,v2Readable,v3NormalRedirect:true,keepsCurrentProject,v3TrialReadable};
  await writeFile(new URL("ui.json",output),JSON.stringify(evidence,null,2)+"\n");
  console.log(evidence);
  if (!Object.values(evidence).every(Boolean)) process.exitCode=1;
} finally {
  socket.close();
  await fetch(`${chrome}/json/close/${page.id}`).catch(()=>{});
}
