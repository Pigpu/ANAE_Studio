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
const output = new URL(`../results-subgraphs-${Date.now()}/`, import.meta.url);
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

const checks = {};
const opens = {};
try {
  await waitFor(`location.origin === "${editor}" && document.readyState === "complete"`, "the editor page");
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });

  // v4 opens through the isolated entry and keeps its author graph.
  await setFileInput(v4File);
  await waitFor(`(async () => {
    const engine = await import("/src/engine.ts");
    const current = await engine.engine.readGraph("project-b");
    return current.ok && current.value.nodes.length === 5;
  })()`, "the v4 project");
  checks.standardV4Badge = await evaluate('document.querySelector(".trial-badge")?.textContent === "v4 工程"');
  const beforeEdit = await renderCurrent("project-b");
  opens.v4 = beforeEdit.revision;

  // Edit one instance's public parameter.
  await evaluate(`(() => {
    const node = document.querySelector('[data-node-id="pulse-a"]');
    if (!node) throw new Error("pulse-a is not on the canvas.");
    const box = node.getBoundingClientRect();
    const options = { bubbles: true, pointerId: 1, isPrimary: true, clientX: box.left + 20, clientY: box.top + 12 };
    node.dispatchEvent(new PointerEvent("pointerdown", options));
    window.dispatchEvent(new PointerEvent("pointerup", options));
    return true;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const field = await evaluate(`(() => {
    const input = [...document.querySelectorAll('input[type="number"]')]
      .find((element) => /intensity|强度/i.test(element.getAttribute("aria-label") ?? ""));
    return input ? input.getAttribute("aria-label") : null;
  })()`);
  if (field === null) throw new Error("The intensity field was not rendered.");
  await evaluate(`(() => {
    const input = [...document.querySelectorAll('input[type="number"]')]
      .find((element) => /intensity|强度/i.test(element.getAttribute("aria-label") ?? ""));
    input.value = "0.7";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await waitFor(`(async () => {
    const engine = await import("/src/engine.ts");
    const current = await engine.engine.readGraph("project-b");
    return current.ok && current.value.revision > 1;
  })()`, "the interface edit");
  const afterEdit = await renderCurrent("project-b");

  // Save as v4 from the export menu, then reopen the downloaded file.
  await evaluate(`(() => { document.querySelector(".export-toggle")?.click(); return true; })()`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await evaluate(`(() => {
    const button = [...document.querySelectorAll("button")].find((element) => element.textContent?.includes("导出 SoundGraph"));
    if (!button) throw new Error("The export menu item was not found.");
    button.click();
    return true;
  })()`);
  let savedPath;
  for (let attempt = 0; attempt < 60 && savedPath === undefined; attempt += 1) {
    const files = await readdir(downloads).catch(() => []);
    const match = files.find((name) => name.includes("-v4.soundgraph.json"));
    if (match !== undefined) savedPath = `${downloads}\\${match}`;
    else await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (savedPath === undefined) throw new Error("The v4 save did not download a file.");
  const saved = JSON.parse(await readFile(savedPath, "utf8"));

  await setFileInput(savedPath);
  await waitFor(`(async () => {
    const engine = await import("/src/engine.ts");
    const current = await engine.engine.readGraph("project-b");
    return current.ok && current.value.nodes.find((node) => node.id === "pulse-a")?.parameters.intensity === 0.7;
  })()`, "the reopened v4 project");
  const reopened = await renderCurrent("project-b");

  // v1 stays readable through the normal entry. Opening it leaves the trial
  // entry, so this runs after the v4 flow.
  await setFileInput(v1File);
  await waitFor(`(async () => {
    const engine = await import("/src/engine.ts");
    return (await engine.engine.readGraph("lfo-gain-check")).ok;
  })()`, "the v1 project");
  opens.v1 = "lfo-gain-check";

  const beforeChannels = decode(Buffer.from(beforeEdit.wav, "base64"));
  const editChannels = decode(Buffer.from(afterEdit.wav, "base64"));
  const reopenedChannels = decode(Buffer.from(reopened.wav, "base64"));
  checks.v1Readable = opens.v1 === "lfo-gain-check";
  checks.v4AuthorGraphKept = saved.graph.nodes.length === 5 && saved.fileVersion === 4 && saved.format === "anae-project";
  checks.savedDefinitionsPresent = Array.isArray(saved.subgraphDefinitions) && saved.subgraphDefinitions.length === 1;
  checks.savedLayoutPresent = saved.layout !== undefined && saved.layout["pulse-a"] !== undefined;
  checks.savedEditPersisted = saved.graph.nodes.find((node) => node.id === "pulse-a").parameters.intensity === 0.7;
  checks.reopenedEditPersisted = reopened.nodes.find((node) => node.id === "pulse-a").parameters.intensity === 0.7;
  checks.otherInstanceUnchanged = reopened.nodes.find((node) => node.id === "pulse-b").parameters.intensity === 0.35;
  checks.reopenedSoundIdentical = differences(editChannels[0], reopenedChannels[0]).max === 0
    && differences(editChannels[1], reopenedChannels[1]).max === 0;
  checks.rightChannelUnchanged = differences(beforeChannels[1], editChannels[1]).max === 0;
  checks.leftChannelRaised = Math.abs(rms(editChannels[0]) / rms(beforeChannels[0]) - 1.4) < 0.05;
  checks.originalFileUntouched = (await hash(v4File)) === originalHash;

  const evidence = {
    generatedAt: new Date().toISOString(),
    browser: browserInfo.Browser,
    rate,
    openFile: v4File,
    savedFile: savedPath,
    field,
    revisions: { opened: beforeEdit.revision, edited: afterEdit.revision, reopened: reopened.revision },
    intensities: {
      saved: saved.graph.nodes.find((node) => node.id === "pulse-a").parameters.intensity,
      reopened: reopened.nodes.find((node) => node.id === "pulse-a").parameters.intensity,
      other: reopened.nodes.find((node) => node.id === "pulse-b").parameters.intensity,
    },
    audio: {
      beforeLeftRms: rms(beforeChannels[0]),
      editLeftRms: rms(editChannels[0]),
      reopenedLeftRms: rms(reopenedChannels[0]),
      beforeRightRms: rms(beforeChannels[1]),
      editRightRms: rms(editChannels[1]),
      rightDelta: differences(beforeChannels[1], editChannels[1]),
    },
    checks,
  };
  await writeFile(new URL("ui.json", output), JSON.stringify(evidence, null, 2) + "\n");
  await writeFile(new URL("open-before-edit.wav", output), Buffer.from(beforeEdit.wav, "base64"));
  await writeFile(new URL("open-after-edit.wav", output), Buffer.from(afterEdit.wav, "base64"));
  await writeFile(new URL("reopened.wav", output), Buffer.from(reopened.wav, "base64"));
  console.log(JSON.stringify(evidence, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} finally {
  socket.close();
  await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
}