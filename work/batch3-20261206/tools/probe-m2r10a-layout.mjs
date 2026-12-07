// M2-R-10a supplement probe: definition-internal layout persistence across the
// v4 save/reopen boundary, version isolation and main-graph layout stability.
//
//   node work/batch3-20261206/tools/probe-m2r10a-layout.mjs
//
// Input: the v4 project archived by the TL layout probe run
// (work/batch3-20261206/evidence/m2r10/saved/*-v4.soundgraph.json).
// Output: work/batch3-20261206/evidence/m2r10a/layout-session.json, screenshots,
// a saved v4 project and a WAV comparison reading.

import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const evidence = new URL("../evidence/m2r10a/", import.meta.url);
const screens = new URL("screens/", evidence);
const savedDir = new URL("saved/", evidence);
const downloads = new URL("downloads/", evidence);
const logDir = new URL("harness-logs/", import.meta.url);
for (const dir of [screens, savedDir, logDir]) await mkdir(dir, { recursive: true });
await rm(downloads, { recursive: true, force: true });
await mkdir(downloads, { recursive: true });

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const tlEvidence = new URL("../evidence/m2r10/", import.meta.url);
const savedSourceDir = join(repositoryRoot, "work", "batch3-20261206", "evidence", "m2r10", "saved");
const projectNames = (await readdir(savedSourceDir)).filter(name => /revision-13-v4\.soundgraph\.json$/.test(name));
assert.ok(projectNames.length > 0, "no TL-saved v4 project to inspect");
const projectName = projectNames.sort().at(-1);
const sourceProjectFile = join(savedSourceDir, projectName);
const sourceProject = JSON.parse(await readFile(sourceProjectFile, "utf8"));
const definitionIds = [...new Set(sourceProject.subgraphDefinitions.map(def => def.id))];
const mainDefinitionId = definitionIds[0];
const mainDefinition = sourceProject.subgraphDefinitions.find(def => def.id === mainDefinitionId && def.version === "0.1.3")
  ?? sourceProject.subgraphDefinitions.filter(def => def.id === mainDefinitionId).at(-1);
const gainNodeId = mainDefinition.nodes.find(node => node.moduleId === "anae.gain").id;
const latestLayout = sourceProject.definitionLayouts?.[`${mainDefinitionId}@${mainDefinition.version}`];
assert.ok(latestLayout !== undefined, "TL-saved project has no definition layout for the latest version");
const expectedMoved = latestLayout[gainNodeId];
const oldestDefinition = sourceProject.subgraphDefinitions.find(def => def.id === mainDefinitionId && def.version === "0.1.0");
const gridIndex = oldestDefinition.nodes.findIndex(node => node.id === gainNodeId);
const expectedGrid = { x: 40 + (gridIndex % 4) * 180, y: 60 + Math.floor(gridIndex / 4) * 150 };
const mainLayoutKeys = Object.keys(sourceProject.layout);
const internalNodeIds = new Set(sourceProject.subgraphDefinitions.flatMap(def => def.nodes.map(node => node.id)));
const uiSession = JSON.parse(await readFile(new URL("ui-session.json", tlEvidence), "utf8"));
const tlReadings = uiSession.readings;

const harness = await startHarness({ logDir: fileURLToPath(logDir) });
const { page } = harness;
const checks = {};
const readings = {};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");
async function click(selector) {
  const found = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  assert.ok(found, `missing clickable ${selector}`);
}
async function setFileInput(selector, file) {
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  assert.ok(nodeId, `missing ${selector}`);
  const path = typeof file === "string" ? file : fileURLToPath(file);
  await page.send("DOM.setFileInputFiles", { nodeId, files: [path] });
}
async function openProject(file) {
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await click(".open-button");
  await setFileInput("input.open-input", file);
  const name = (typeof file === "string" ? file : fileURLToPath(file)).split(/[\\/]/).at(-1);
  await page.waitFor(() => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(name)})`), `open ${name}`);
}
async function statusText() {
  return page.evaluate("document.querySelector('.status')?.textContent ?? ''");
}
async function mainPositions() {
  return page.evaluate(`Object.fromEntries([...document.querySelectorAll('.node[data-node-id]')].map(node => [
    node.dataset.nodeId, { x: node.style.left, y: node.style.top },
  ]))`);
}
async function internalPosition(selector) {
  return page.evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); return node ? { x: node.style.left, y: node.style.top } : null; })()`);
}
async function openPanel() {
  const open = await page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))");
  if (!open) await click(".subgraph-panel-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))"), "panel");
  await click(".subgraph-tab:nth-child(1)");
  await wait(120);
}
async function enterDefinition(id, version) {
  await openPanel();
  await click(`[data-definition-key="${id}@${version}"] .enter-subgraph`);
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.editing-badge'))"), `enter ${id}@${version}`);
  return page.evaluate("document.querySelector('.editing-badge')?.textContent ?? ''");
}
async function discardDefinition() {
  await click(".exit-subgraph-discard");
  await page.waitFor(() => page.evaluate("!document.querySelector('.editing-badge')"), "discard definition edit");
  await wait(200);
}
async function dragNode(selector, deltaX, deltaY) {
  await page.evaluate(`(() => {
    const header = document.querySelector(${JSON.stringify(selector + " .node-top")});
    const rect = header.getBoundingClientRect();
    const clientX = rect.left + 24;
    const clientY = rect.top + 12;
    const send = (target, type, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
    send(header, "pointerdown", clientX, clientY);
    send(window, "pointermove", clientX + ${deltaX}, clientY + ${deltaY});
    send(window, "pointerup", clientX + ${deltaX}, clientY + ${deltaY});
  })()`);
  await wait(150);
}
async function renderWav() {
  const state = await page.evaluate(`(async () => {
    const editor = await import("/src/engine.ts");
    const { engine, takeWav } = editor;
    const graph = await engine.readGraph(${JSON.stringify(sourceProject.graph.graphId)});
    if (!graph.ok) return { ok: false, readError: graph.error };
    const render = await engine.render({ graph: graph.value, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    if (!render.ok) return { ok: false, error: render.error };
    const buffer = await takeWav(render.value.artifact.id).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return { ok: true, bytes: buffer.byteLength, sha256: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("") };
  })()`);
  return state;
}
async function saveProjectDownload() {
  await rm(downloads, { recursive: true, force: true });
  await mkdir(downloads, { recursive: true });
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: fileURLToPath(downloads) });
  await click(".export-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "export menu");
  await click(".export-popover [role=menuitem]");
  let name;
  await page.waitFor(async () => {
    try {
      const names = await readdir(downloads);
      name = names.find(item => item.endsWith(".soundgraph.json"));
      return name !== undefined;
    } catch {
      return false;
    }
  }, "project download");
  const content = await readFile(new URL(name, downloads), "utf8");
  await writeFile(new URL(name, savedDir), content);
  return { name, content };
}

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "editor ready");
  await openProject(sourceProjectFile);
  const mainBefore = await mainPositions();
  const wavBefore = await renderWav();
  const oldVersion = oldestDefinition.version;
  const latestVersion = mainDefinition.version;

  // 1. The oldest version keeps the deterministic grid: its layout was never moved.
  await enterDefinition(mainDefinitionId, oldVersion);
  const oldPosition = await internalPosition(`[data-node-id="${gainNodeId}"]`);
  await discardDefinition();
  checks.oldVersionKeepsOriginalGrid = JSON.stringify(oldPosition) === JSON.stringify({ x: `${expectedGrid.x}px`, y: `${expectedGrid.y}px` });

  // 2. The saved latest version restores the moved layout from the v4 field.
  await enterDefinition(mainDefinitionId, latestVersion);
  const restoredPosition = await internalPosition(`[data-node-id="${gainNodeId}"]`);
  checks.latestVersionRestoresMovedLayout = JSON.stringify(restoredPosition) === JSON.stringify({ x: `${expectedMoved.x}px`, y: `${expectedMoved.y}px` });

  // 3. Move it again, save as a new version: only the new key changes.
  await dragNode(`[data-node-id="${gainNodeId}"]`, 58, 34);
  const draggedPosition = await internalPosition(`[data-node-id="${gainNodeId}"]`);
  assert.notDeepEqual(draggedPosition, restoredPosition, "internal node actually moved");
  await click(".exit-subgraph");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已保存为')"), "definition saved");
  await wait(300);
  const mainAfterEdit = await mainPositions();
  const wavAfterEdit = await renderWav();
  const savedProject = await saveProjectDownload();
  const savedJson = JSON.parse(savedProject.content);
  const versions = savedJson.subgraphDefinitions.filter(def => def.id === mainDefinitionId).map(def => def.version).sort();
  const newVersion = versions.at(-1);
  const layouts = savedJson.definitionLayouts ?? {};
  const expectedDragged = { x: Number.parseInt(draggedPosition.x, 10), y: Number.parseInt(draggedPosition.y, 10) };
  readings.reopen = {
    sourceProject: projectName,
    mainDefinitionId,
    gainNodeId,
    oldVersion,
    latestVersion,
    newVersion,
    expectedGrid,
    expectedMoved,
    oldPosition,
    restoredPosition,
    draggedPosition,
    expectedDragged,
    mainLayoutKeys: Object.keys(savedJson.layout),
    mainLayoutHasInternalIds: Object.keys(savedJson.layout).some(id => internalNodeIds.has(id)),
    definitionLayoutKeys: Object.keys(layouts),
  };
  checks.savedProjectKeepsMainLayoutOnly = Object.keys(savedJson.layout).every(id => !internalNodeIds.has(id));
  checks.mainGraphPositionsUnchanged = JSON.stringify(mainAfterEdit) === JSON.stringify(mainBefore);
  checks.wavUnchangedByLayoutEdits = wavAfterEdit.ok === true && wavAfterEdit.sha256 === wavBefore.sha256;
  checks.newVersionHasDraggedLayout = JSON.stringify(layouts[`${mainDefinitionId}@${newVersion}`]?.[gainNodeId]) === JSON.stringify(expectedDragged);
  checks.latestVersionLayoutUnchanged = JSON.stringify(layouts[`${mainDefinitionId}@${latestVersion}`]?.[gainNodeId]) === JSON.stringify(expectedMoved);
  checks.oldVersionStillAbsentOrUnchanged = layouts[`${mainDefinitionId}@${oldVersion}`] === undefined;

  // 4. Clean-page reopen: each version reads its own layout.
  await page.navigate(harness.pageUrl);
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "editor ready after navigate");
  const archived = new URL(savedProject.name, savedDir);
  await openProject(archived);
  const mainReopened = await mainPositions();
  await enterDefinition(mainDefinitionId, oldVersion);
  const oldReopened = await internalPosition(`[data-node-id="${gainNodeId}"]`);
  await discardDefinition();
  await enterDefinition(mainDefinitionId, newVersion);
  const newReopened = await internalPosition(`[data-node-id="${gainNodeId}"]`);
  await discardDefinition();
  const screenshotNames = [];
  for (const name of ["m2r10a-versions-panel"]) {
    const shot = await page.send("Page.captureScreenshot", { format: "png" });
    await writeFile(new URL(`${name}.png`, screens), Buffer.from(shot.data, "base64"));
    screenshotNames.push(name);
  }
  readings.reopen.oldReopened = oldReopened;
  readings.reopen.newReopened = newReopened;
  readings.reopen.mainReopened = mainReopened;
  readings.reopen.savedProjectFile = savedProject.name;
  readings.wav = { before: wavBefore, afterInternalEdit: wavAfterEdit, pageWavSha: tlReadings.P10?.reopened?.sha256 };
  checks.cleanReopenNewVersionLayout = JSON.stringify(newReopened) === JSON.stringify({ x: `${expectedDragged.x}px`, y: `${expectedDragged.y}px` });
  checks.cleanReopenOldVersionLayout = JSON.stringify(oldReopened) === JSON.stringify({ x: `${expectedGrid.x}px`, y: `${expectedGrid.y}px` });
  checks.cleanReopenMainPositionsUnchanged = JSON.stringify(mainReopened) === JSON.stringify(mainBefore);
  checks.pageWavMatchesTlReading = wavBefore.ok === true && wavBefore.sha256 === tlReadings.P10?.reopened?.sha256;

  const report = {
    probe: "m2-r-10a-definition-layout-roundtrip",
    generatedAt: new Date().toISOString(),
    runCommand: "node work/batch3-20261206/tools/probe-m2r10a-layout.mjs",
    project: projectName,
    readings,
    checks,
    allPassed: Object.values(checks).every(Boolean),
  };
  await writeFile(new URL("layout-session.json", evidence), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: report.allPassed }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} catch (error) {
  const diagnostics = {
    status: await statusText().catch(() => ""),
    panelMessage: await page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent ?? ''").catch(() => ""),
    badge: await page.evaluate("document.querySelector('.editing-badge')?.textContent ?? ''").catch(() => ""),
    consoleTail: page.consoleTail(20),
  };
  const close = await harness.close().catch(() => undefined);
  await writeFile(new URL("failure-layout.json", evidence), `${JSON.stringify({
    probe: "m2-r-10a-definition-layout-roundtrip",
    error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error),
    ...diagnostics, readings, checks, close,
  }, null, 2)}\n`);
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await harness.close().catch(() => undefined);
}