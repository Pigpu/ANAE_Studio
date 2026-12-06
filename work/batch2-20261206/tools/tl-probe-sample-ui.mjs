import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const evidence = new URL("../evidence/m2r13/", import.meta.url);
const wrapped = new URL("inputs/wrapped-v4.json", evidence);
const missing = new URL("inputs/expected-missing-asset-v4.json", evidence);
const projectId = async file => JSON.parse(await readFile(file, "utf8")).graph.graphId;
const fileHash = async file => createHash("sha256").update(await readFile(file)).digest("hex");
const downloads = new URL("tl-downloads/", evidence);
await mkdir(downloads, { recursive: true });
const initialHash = await fileHash(wrapped);
const harness = await startHarness();

async function open(file) {
  const {page} = harness;
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "open button");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await page.send("Runtime.evaluate", {
    expression: "document.querySelector('.open-button').click()", userGesture: true,
  });
  const {root} = await page.send("DOM.getDocument", {depth: -1});
  const {nodeId} = await page.send("DOM.querySelector", {nodeId: root.nodeId, selector: "input.open-input"});
  assert.ok(nodeId);
  await page.send("DOM.setFileInputFiles", {nodeId, files: [fileURLToPath(file)]});
  const label = fileURLToPath(file).split(/[\\/]/).at(-1);
  await page.waitFor(() => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(label)})`), `open ${label}`);
  return page.evaluate("document.querySelector('.status').textContent");
}

async function render(file) {
  return harness.page.evaluate(`(async () => {
    const {engine, takeWav, currentTrialSampleAssets} = await import("/src/engine.ts");
    const graph = await engine.readGraph(${JSON.stringify(await projectId(file))});
    if (!graph.ok) throw new Error(JSON.stringify(graph.error));
    const result = await engine.render({ graph: graph.value, durationSeconds: 0.25, sampleRateHz: 48000, channels: 1 });
    if (!result.ok) return { result, materialCount: currentTrialSampleAssets().size };
    const bytes = await takeWav(result.value.artifact.id).arrayBuffer();
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
    return { ok: true, sha256, materialCount: currentTrialSampleAssets().size };
  })()`);
}

try {
  const coldMissing = { status: await open(missing), render: await render(missing) };
  const hydrated = { status: await open(wrapped), render: await render(wrapped) };
  assert.ok(hydrated.render.ok);
  const {page} = harness;
  await page.send("Page.setDownloadBehavior", {behavior: "allow", downloadPath: fileURLToPath(downloads)});
  await page.send("Runtime.evaluate", {expression: "document.querySelector('.export-toggle').click()", userGesture: true});
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "save menu");
  await page.send("Runtime.evaluate", {expression: "document.querySelector('.export-popover [role=menuitem]').click()", userGesture: true});
  let savedFile;
  await page.waitFor(async () => {
    const paths = await readdir(downloads);
    savedFile = paths.find(name => name.endsWith(".soundgraph.json"));
    return savedFile !== undefined;
  }, "v4 download");
  const saved = new URL(savedFile, downloads);
  const savedProject = JSON.parse(await readFile(saved, "utf8"));
  assert.equal(savedProject.fileVersion, 4);
  assert.ok(savedProject.assets.length === 1);
  assert.ok(savedProject.subgraphDefinitions.some(definition => definition.schemaVersion === "0.3.0"));

  const warmMissing = { status: await open(missing), render: await render(missing) };
  await page.navigate(harness.pageUrl);
  const coldReopened = { status: await open(saved), render: await render(saved) };
  assert.deepEqual(coldReopened.render, hydrated.render);
  assert.equal(await fileHash(wrapped), initialHash);
  const report = {
    coldMissing, hydrated, warmMissing, coldReopened,
    savedAssets: savedProject.assets.length,
    inputUnchanged: true,
  };
  console.log(JSON.stringify(report, null, 2));
  await writeFile(new URL("tl-ui-open-save.json", evidence), JSON.stringify(report, null, 2) + "\n");
} finally {
  await harness.close();
}
