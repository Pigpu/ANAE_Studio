import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => resolve(here, name);
const base = process.env.ANAE_BASE_URL ?? "http://127.0.0.1:5174";
const port = process.env.ANAE_CDP_PORT ?? "9223";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const downloads = mkdtempSync(resolve(tmpdir(), "anae-handoff-"));
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = list.find((item) => item.type === "page");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
let id = 0;
const pending = new Map();
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id === undefined) return;
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
  else entry.resolve(message.result);
};
const send = (method, params = {}) => {
  const current = ++id;
  socket.send(JSON.stringify({ id: current, method, params }));
  return new Promise((done, fail) => pending.set(current, { resolve: done, reject: fail }));
};
async function evaluate(expression) {
  const response = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result?.value;
}
async function waitDownload(label, extension, before = new Set()) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const files = readdirSync(downloads).filter((name) => name.endsWith(extension) && !name.endsWith(".crdownload") && !before.has(name));
    if (files.length > 0) {
      await sleep(300);
      return resolve(downloads, files[0]);
    }
    await sleep(150);
  }
  throw new Error(`download timeout: ${label}`);
}
async function openFile(selector, path) {
  const doc = await send("DOM.getDocument", { depth: -1 });
  const node = await send("DOM.querySelector", { nodeId: doc.root.nodeId, selector });
  await send("DOM.setFileInputFiles", { files: [path], nodeId: node.nodeId });
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change', { bubbles: true }))`);
  await sleep(1800);
}

await send("Page.enable");
await send("DOM.enable");
await send("Runtime.enable");
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
try { await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads }); } catch { /* older Chrome */ }

await send("Page.navigate", { url: `${base}/pilot-v4.html?handoff=${Date.now()}` });
await send("Page.bringToFront");
await sleep(3000);
await openFile("input#file", fixture("v4-pilot.soundgraph.json"));
await evaluate(`document.querySelector('#export').click()`);
const v4Path = await waitDownload("v4", ".wav");
const v4 = readFileSync(v4Path);
const v4Reference = readFileSync(fixture("v4-reference.wav"));
assert.equal(v4.equals(v4Reference), true);

await send("Page.navigate", { url: `${base}/?handoff-editor=${Date.now()}` });
await send("Page.bringToFront");
await sleep(3000);
await openFile("input.open-input", fixture("manual-project.soundgraph"));
await evaluate(`document.querySelector('.export-toggle').click()`);
await evaluate(`document.querySelectorAll('.export-popover button')[1].click()`);
await sleep(400);
await evaluate(`(() => { const channel = document.querySelector('select[aria-label="声道"]'); channel.value = '2'; channel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(100);
const beforeManual = new Set(readdirSync(downloads));
await evaluate(`document.querySelector('.modal .confirm').click()`);
const manualPath = await waitDownload("manual", ".wav", beforeManual);
const manual = readFileSync(manualPath);
const manualReference = readFileSync(fixture("manual-reference.wav"));
assert.equal(manual.equals(manualReference), true);

const summary = {
  base,
  v4: { path: v4Path, bytes: v4.length, sha256: createHash("sha256").update(v4).digest("hex"), matchesFixture: true },
  manual: { path: manualPath, bytes: manual.length, sha256: createHash("sha256").update(manual).digest("hex"), matchesFixture: true },
};
console.log(JSON.stringify(summary, null, 2));
socket.close();
process.exit(0);