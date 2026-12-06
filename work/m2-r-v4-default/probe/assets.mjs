// M2-R-05f: one v4 file embeds the same WAV twice under two placeholder ids,
// bound to two sample nodes. Both cold and warm sessions must open, render and
// save with both bindings resolving to the one content asset.
//
//   npm run dev:editor -- --port 5191 --strictPort
//   chrome --headless=new --remote-debugging-port=9354
//   node work/m2-r-05f/probe/ui-check.mjs

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const chrome = process.env.ANAE_CHROME ?? "http://127.0.0.1:9354";
const editor = process.env.ANAE_EDITOR ?? "http://127.0.0.1:5191";
const output = new URL(`../results-assets-${Date.now()}/`, import.meta.url);
let downloads;
const aliases = fileURLToPath(new URL("../../tech-leader-m2r-e/asset-aliases/two-aliases.soundgraph", import.meta.url));
const warmUp = fileURLToPath(new URL("../../tech-leader-m2r-d/asset-collision/a.soundgraph", import.meta.url));
const rate = 48000;
await mkdir(output, { recursive: true });


const hash = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const originalHash = await hash(aliases);
const fixture = JSON.parse(await readFile(aliases, "utf8"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const contentId = digest(Buffer.from(fixture.assets[0].bytes, "base64"));

const browserInfo = await (await fetch(`${chrome}/json/version`)).json();
let page;
let socket;
let nextId = 0;
const connect = async (tag) => {
  downloads = fileURLToPath(new URL(tag + "/", output));
  await mkdir(downloads, { recursive: true });
  page = await (await fetch(`${chrome}/json/new?${editor}/`, { method: "PUT" })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  await waitFor(`location.origin === "${editor}" && document.readyState === "complete"`, "the editor page");
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
};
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
async function waitFor(expression, label, attempts = 120) {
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
const openedGraph = (graphId) => waitFor(`(async () => {
  const engine = await import("/src/engine.ts");
  return (await engine.engine.readGraph("${graphId}")).ok;
})()`, graphId);
const renderCurrent = (graphId) => evaluate(`(async () => {
  const engine = await import("/src/engine.ts");
  const current = await engine.engine.readGraph("${graphId}");
  if (!current.ok) throw new Error(JSON.stringify(current.error));
  const rendered = await engine.engine.render({ graph: current.value, channels: 1, sampleRateHz: ${rate}, durationSeconds: 0.5 });
  if (!rendered.ok) throw new Error(JSON.stringify(rendered.error));
  const wav = new Uint8Array(await engine.takeWav(rendered.value.artifact.id).arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < wav.length; offset += 8192) binary += String.fromCharCode(...wav.subarray(offset, offset + 8192));
  return btoa(binary);
})()`);
const sampleIds = (graphId) => evaluate(`(async () => {
  const engine = await import("/src/engine.ts");
  const current = await engine.engine.readGraph("${graphId}");
  return current.ok ? current.value.nodes.map((node) => ({ id: node.id, sampleId: node.parameters.sampleId })) : null;
})()`);
const counts = () => evaluate(`(async () => {
  const samplesUrl = performance.getEntriesByType("resource").map((entry) => entry.name).find((name) => name.includes("/src/samples.ts")) ?? "/src/samples.ts";
  const samples = await import(samplesUrl);
  return samples.sampleCount();
})()`);
const message = () => evaluate(`[...document.querySelectorAll(".message, .status, [role=status]")].map((element) => element.textContent).filter(Boolean).at(-1) ?? ""`);
const saveAsV4 = async () => {
  await evaluate(`(() => { document.querySelector(".export-toggle")?.click(); return true; })()`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await evaluate(`(() => {
    const button = [...document.querySelectorAll("button")].find((element) => element.textContent?.includes("导出 SoundGraph"));
    if (!button) throw new Error("The export menu item was not found.");
    button.click();
    return true;
  })()`);
  let savedPath;
  for (let attempt = 0; attempt < 80 && savedPath === undefined; attempt += 1) {
    const files = await readdir(downloads).catch(() => []);
    const match = files.find((name) => name.endsWith("-v4.soundgraph.json"));
    if (match !== undefined) savedPath = `${downloads}\\${match}`;
    else await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (savedPath === undefined) throw new Error("The v4 save did not download a file.");
  return savedPath;
};
const closePage = async () => {
  socket.close();
  await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
};

const checks = {};
try {
  // Cold session.
  await connect("cold");
  await setFileInput(aliases);
  await openedGraph("two-asset-aliases");
  const coldIds = await sampleIds("two-asset-aliases");
  const coldCount = await counts();
  const coldWav = await renderCurrent("two-asset-aliases");
  const coldSavedPath = await saveAsV4();
  const coldSaved = JSON.parse(await readFile(coldSavedPath, "utf8"));
  await closePage();

  // Warm session: the same 440 Hz bytes are already in the cache.
  await connect("warm");
  await setFileInput(warmUp);
  await openedGraph("asset-collision-a");
  await setFileInput(aliases);
  await openedGraph("two-asset-aliases");
  const warmIds = await sampleIds("two-asset-aliases");
  const warmCount = await counts();
  const warmWav = await renderCurrent("two-asset-aliases");
  const warmSavedPath = await saveAsV4();
  const warmSaved = JSON.parse(await readFile(warmSavedPath, "utf8"));
  await closePage();

  // Reopen the cold save in a fresh session.
  await connect("reopened");
  await setFileInput(coldSavedPath);
  await openedGraph("two-asset-aliases");
  const reopenedIds = await sampleIds("two-asset-aliases");
  const reopenedWav = await renderCurrent("two-asset-aliases");
  await closePage();

  const coldBuffer = Buffer.from(coldWav, "base64");
  const warmBuffer = Buffer.from(warmWav, "base64");
  const reopenedBuffer = Buffer.from(reopenedWav, "base64");
  const bindingsOf = (saved) => Object.values(saved.sampleBindings ?? {}).map((binding) => binding.assetId);
  checks.coldOpens = coldIds !== null;
  checks.coldBothBound = coldIds.every((node) => Number.isFinite(node.sampleId)) && coldIds[0].sampleId === coldIds[1].sampleId;
  checks.coldOneAsset = coldCount === 1;
  checks.coldSavesOneAsset = coldSaved.assets?.length === 1;
  checks.coldSavedAssetIsContent = coldSaved.assets?.[0]?.assetId === contentId;
  checks.coldBindingsShareContent = bindingsOf(coldSaved).length === 2 && bindingsOf(coldSaved).every((id) => id === contentId);
  checks.warmOpens = warmIds !== null;
  checks.warmBothBound = warmIds.every((node) => Number.isFinite(node.sampleId)) && warmIds[0].sampleId === warmIds[1].sampleId;
  checks.warmReusesCache = warmCount === 1;
  checks.warmSavesOneAsset = warmSaved.assets?.length === 1 && warmSaved.assets[0].assetId === contentId;
  checks.warmBindingsShareContent = bindingsOf(warmSaved).length === 2 && bindingsOf(warmSaved).every((id) => id === contentId);
  checks.warmSoundMatchesCold = warmBuffer.equals(coldBuffer);
  checks.reopenedSoundMatches = reopenedBuffer.equals(coldBuffer);
  checks.reopenedBothBound = reopenedIds !== null && reopenedIds.every((node) => Number.isFinite(node.sampleId));
  checks.originalFileUnchanged = (await hash(aliases)) === originalHash;

  await writeFile(new URL("cold.wav", output), coldBuffer);
  await writeFile(new URL("warm.wav", output), warmBuffer);
  await writeFile(new URL("reopened.wav", output), reopenedBuffer);
  const evidence = {
    generatedAt: new Date().toISOString(),
    browser: browserInfo.Browser,
    rate,
    placeholderIds: fixture.assets.map((asset) => asset.assetId),
    contentId,
    coldSavedFile: coldSavedPath,
    warmSavedFile: warmSavedPath,
    checks,
    wavs: ["cold.wav", "warm.wav", "reopened.wav"].map((name) => fileURLToPath(new URL(name, output))),
  };
  await writeFile(new URL("ui.json", output), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} finally {
  if (socket !== undefined) await closePage();
}