// M2-R-13c session-consistency probe (adapted from the Tech Leader probe).
//
// Verifies through the real editor UI that the same missing-asset v4 file gives
// the same diagnostic in a cold page and in a page that opened a complete
// project first, and that a saved v4 project reopens byte-identically.
//
//   node work/batch2-20261206/tools/probe-m2r13c-session.mjs
//
// Requires a full-access shell (isolated Chrome + vite on 5193/9356).

import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const evidence = new URL("../evidence/m2r13/", import.meta.url);
const output = new URL("../evidence/m2r13c/", import.meta.url);
const wrapped = new URL("inputs/wrapped-v4.json", evidence);
const missing = new URL("inputs/expected-missing-asset-v4.json", evidence);
const projectId = async file => JSON.parse(await readFile(file, "utf8")).graph.graphId;
const fileHash = async file => createHash("sha256").update(await readFile(file)).digest("hex");
const downloads = new URL("ui-downloads/", output);
await mkdir(downloads, { recursive: true });
await mkdir(output, { recursive: true });

const initialHash = await fileHash(wrapped);
const harness = await startHarness();

async function open(file) {
  const { page } = harness;
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "open button");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await page.send("Runtime.evaluate", {
    expression: "document.querySelector('.open-button').click()", userGesture: true,
  });
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input.open-input" });
  assert.ok(nodeId);
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(file)] });
  const label = fileURLToPath(file).split(/[\\/]/).at(-1);
  await page.waitFor(() => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(label)})`), `open ${label}`);
  return page.evaluate("document.querySelector('.status').textContent");
}

async function render(file, channels = 1) {
  return harness.page.evaluate(`(async () => {
    const { engine, takeWav, currentTrialSampleAssets } = await import("/src/engine.ts");
    const graph = await engine.readGraph(${JSON.stringify(await projectId(file))});
    if (!graph.ok) throw new Error(JSON.stringify(graph.error));
    const result = await engine.render({ graph: graph.value, durationSeconds: 0.25, sampleRateHz: 48000, channels: ${channels} });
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

  const { page } = harness;
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: fileURLToPath(downloads) });
  await page.send("Runtime.evaluate", { expression: "document.querySelector('.export-toggle').click()", userGesture: true });
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "save menu");
  await page.send("Runtime.evaluate", { expression: "document.querySelector('.export-popover [role=menuitem]').click()", userGesture: true });
  let savedFile;
  await page.waitFor(async () => {
    const paths = await readdir(downloads);
    savedFile = paths.find(name => name.endsWith(".soundgraph.json"));
    return savedFile !== undefined;
  }, "v4 download");
  const saved = new URL(savedFile, downloads);
  const savedProject = JSON.parse(await readFile(saved, "utf8"));
  assert.equal(savedProject.fileVersion, 4);
  assert.equal(savedProject.assets.length, 1);
  assert.ok(savedProject.subgraphDefinitions.some(definition => definition.schemaVersion === "0.3.0"));

  const warmMissing = { status: await open(missing), render: await render(missing) };
  await page.navigate(harness.pageUrl);
  const coldReopened = { status: await open(saved), render: await render(saved) };
  assert.deepEqual(coldReopened.render, hydrated.render);
  assert.equal(await fileHash(wrapped), initialHash);

  const checks = {
    coldMissingIsLocatedDiagnostic: coldMissing.render.result?.ok === false
      && coldMissing.render.result.error?.code === "INVALID_GRAPH"
      && /internal sample node/.test(coldMissing.render.result.error.message),
    coldMissingMaterialCountZero: coldMissing.render.materialCount === 0,
    coldMissingHasNote: /定义内部素材不在文件中/.test(coldMissing.status),
    warmMissingMatchesColdStatus: warmMissing.status === coldMissing.status,
    warmMissingMatchesColdRender: JSON.stringify(warmMissing.render) === JSON.stringify(coldMissing.render),
    hydratedRenders: hydrated.render.ok === true,
    savedReopensSameHash: JSON.stringify(coldReopened.render) === JSON.stringify(hydrated.render),
    inputUnchanged: await fileHash(wrapped) === initialHash,
    savedIsV4WithMaterial: savedProject.fileVersion === 4 && savedProject.assets.length === 1,
  };
  const report = {
    probe: "m2-r-13c-session-consistency",
    generatedAt: new Date().toISOString(),
    runCommand: "node work/batch2-20261206/tools/probe-m2r13c-session.mjs",
    coldMissing, hydrated, warmMissing, coldReopened,
    checks,
    allPassed: Object.values(checks).every(Boolean),
    savedAssets: savedProject.assets.length,
  };
  console.log(JSON.stringify(report, null, 2));
  await writeFile(new URL("ui-session.json", output), JSON.stringify(report, null, 2) + "\n");
  if (!report.allPassed) process.exitCode = 1;
} finally {
  await harness.close();
}