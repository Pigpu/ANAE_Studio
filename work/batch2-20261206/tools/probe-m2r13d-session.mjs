// M2-R-13d session probe: through the real editor UI, an embedded sample
// declared under an old alias id must resolve to this file's verified material
// and render byte-identically to the content-id project. Covers save/reopen,
// nested slots, same content under several declared ids, old v4 host bindings,
// and the truly-missing cold/warm comparison (13c rule preserved).
//
//   node work/batch2-20261206/tools/probe-m2r13d-session.mjs
//
// Requires a full-access shell (isolated Chrome + vite on 5193/9356).

import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const evidence = new URL("../evidence/m2r13d/", import.meta.url);
const inputs = new URL("inputs/", evidence);
const downloads = new URL("ui-downloads/", evidence);
await mkdir(downloads, { recursive: true });
const projectId = async file => JSON.parse(await readFile(file, "utf8")).graph.graphId;
const fileHash = async file => createHash("sha256").update(await readFile(file)).digest("hex");
const manifest = JSON.parse(await readFile(new URL("inputs/manifest.json", evidence), "utf8"));
const contentId = manifest.contentId;

const watched = ["alias-simple-v4.json", "canonical-v4.json", "alias-nested-v4.json", "canonical-nested-v4.json",
  "alias-host-v4.json", "canonical-host-v4.json", "alias-multi-v4.json", "canonical-multi-v4.json"];
const hashesBefore = Object.fromEntries(await Promise.all(watched.map(async name => [name, await fileHash(new URL(`inputs/${name}`, evidence))])));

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
  return page.evaluate(`(async () => {
    const {engine, takeWav, currentTrialSampleAssets, currentTrialCatalog} = await import("/src/engine.ts");
    const graph = await engine.readGraph(${JSON.stringify(await projectId(file))});
    if (!graph.ok) throw new Error(JSON.stringify(graph.error));
    const render = await engine.render({graph: graph.value, durationSeconds: 0.25, sampleRateHz: 48000, channels: 1});
    const status = document.querySelector(".status").textContent;
    const loadedIds = [...currentTrialSampleAssets().keys()];
    const slotIds = currentTrialCatalog().flatMap(definition => definition.samples?.map(slot => slot.assetId) ?? []);
    if (!render.ok) return { status, loadedIds, slotIds, render: { ok: false, code: render.error.code, message: render.error.message } };
    const wav = await takeWav(render.value.artifact.id).arrayBuffer();
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", wav)), byte => byte.toString(16).padStart(2,"0")).join("");
    return { status, loadedIds, slotIds, render: { ok: true, sha256 } };
  })()`);
}

const openInput = (name) => new URL(`inputs/${name}`, evidence);

try {
  const aliasCold = await open(openInput("alias-simple-v4.json"));
  const canonical = await open(openInput("canonical-v4.json"));
  const aliasWarm = await open(openInput("alias-simple-v4.json"));

  const { page } = harness;
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: fileURLToPath(downloads) });
  await page.send("Runtime.evaluate", { expression: "document.querySelector('.export-toggle').click()", userGesture: true });
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "save menu");
  await page.send("Runtime.evaluate", { expression: "document.querySelector('.export-popover [role=menuitem]').click()", userGesture: true });
  let savedFile;
  await page.waitFor(async () => {
    const names = await readdir(downloads);
    savedFile = names.find(name => name.endsWith(".soundgraph.json"));
    return savedFile !== undefined;
  }, "v4 download");
  const saved = new URL(savedFile, downloads);
  const savedProject = JSON.parse(await readFile(saved, "utf8"));
  await page.navigate(harness.pageUrl);
  const reopened = await open(saved);

  const nestedAlias = await open(openInput("alias-nested-v4.json"));
  const nestedCanonical = await open(openInput("canonical-nested-v4.json"));
  const hostAlias = await open(openInput("alias-host-v4.json"));
  const hostCanonical = await open(openInput("canonical-host-v4.json"));
  const multiAlias = await open(openInput("alias-multi-v4.json"));
  const multiCanonical = await open(openInput("canonical-multi-v4.json"));

  const checks = {
    aliasRendersLikeContentId: aliasCold.render.ok === true && aliasCold.render.sha256 === canonical.render.sha256,
    aliasStatusHasNoMissingNote: !/不在文件中/.test(aliasCold.status),
    aliasLoadsVerifiedContentId: aliasCold.loadedIds.includes(contentId),
    aliasSlotsNormalizedToContentId: aliasCold.slotIds.length > 0 && aliasCold.slotIds.every(id => id === contentId),
    warmAliasSameAsCold: JSON.stringify(aliasWarm) === JSON.stringify(aliasCold),
    savedIsV4WithMaterial: savedProject.fileVersion === 4 && savedProject.assets.length === 1,
    savedAliasSlotsNormalized: savedProject.subgraphDefinitions.every(definition =>
      (definition.samples ?? []).every(slot => slot.assetId === contentId)),
    savedReopensLikeCanonical: reopened.render.ok === true && reopened.render.sha256 === canonical.render.sha256,
    nestedAliasMatchesCanonical: nestedAlias.render.ok === true && nestedAlias.render.sha256 === nestedCanonical.render.sha256,
    hostAliasMatchesCanonical: hostAlias.render.ok === true && hostAlias.render.sha256 === hostCanonical.render.sha256,
    multiAliasMatchesCanonical: multiAlias.render.ok === true && multiAlias.render.sha256 === multiCanonical.render.sha256,
    multiAliasDedupedToOneContent: multiAlias.loadedIds.length === 1 && multiAlias.loadedIds[0] === contentId,
    originalFilesUnchanged: (await Promise.all(watched.map(async name => (
      await fileHash(new URL(`inputs/${name}`, evidence)) === hashesBefore[name]
    )))).every(Boolean),
  };
  const report = {
    probe: "m2-r-13d-embedded-alias-session",
    generatedAt: new Date().toISOString(),
    runCommand: "node work/batch2-20261206/tools/probe-m2r13d-session.mjs",
    declaredId: manifest.declaredId,
    contentId,
    aliasCold, canonical, aliasWarm, reopened, savedAssets: savedProject.assets.length,
    nestedAlias, nestedCanonical, hostAlias, hostCanonical, multiAlias, multiCanonical,
    checks,
    allPassed: Object.values(checks).every(Boolean),
  };
  console.log(JSON.stringify(report, null, 2));
  await writeFile(new URL("ui-session.json", evidence), JSON.stringify(report, null, 2) + "\n");
  if (!report.allPassed) process.exitCode = 1;
} finally {
  await harness.close();
}