import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";
import { loadJob, openCleanPage, renderWav } from "../../m2-r-07-09/tools/render.mjs";

const evidence = new URL("../evidence/m2r13e/", import.meta.url);
const inputs = new URL("inputs/", evidence);
await mkdir(inputs, { recursive: true });
const read = async file => JSON.parse(await readFile(file, "utf8"));
const write = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const pcmHash = asset => hash(Buffer.from(asset.bytes, "base64"));

const canonical = await read(new URL("../evidence/m2r13c/inputs/nested-multilayer-v4.json", import.meta.url));
const multichannel = await read(new URL("../evidence/m2r13c/inputs/stereo-multi-v4.json", import.meta.url));
const [sampleA] = canonical.assets;
const sampleB = multichannel.assets.find(asset => asset.assetId !== sampleA.assetId);
assert.ok(sampleB);
const contentA = pcmHash(sampleA);
const contentB = pcmHash(sampleB);
assert.equal(contentA, sampleA.assetId);
assert.equal(contentB, sampleB.assetId);
assert.notEqual(contentA, contentB);

const hostNode = multichannel.graph.nodes.find(node => node.id === "stereoHit");
assert.ok(hostNode);
const {graph} = canonical;
const nestedOutput = graph.output;
graph.graphId = "m2r13e-canonical";
graph.nodes.push(hostNode, {
  id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0",
  layerId: "main", parameters: { inputs: 2 },
});
graph.connections.push(
  { id: "nested-mix", from: nestedOutput, to: { nodeId: "mix", portId: "in1" } },
  { id: "host-mix", from: { nodeId: hostNode.id, portId: "audioOut" }, to: { nodeId: "mix", portId: "in2" } },
);
graph.output = { nodeId: "mix", portId: "audioOut" };
canonical.assets.push(sampleB);
canonical.sampleBindings[hostNode.id] = multichannel.sampleBindings[hostNode.id];
const alias = "local-1234567890abcdef";
const overlapping = structuredClone(canonical);
overlapping.graph.graphId = "m2r13e-overlapping";
overlapping.assets[0].assetId = alias;
overlapping.assets[1].assetId = contentA;
overlapping.sampleBindings[hostNode.id].assetId = contentA;
for (const definition of overlapping.subgraphDefinitions) {
  for (const slot of definition.samples ?? []) {
    if (slot.assetId === contentA) slot.assetId = alias;
  }
}
const reversed = structuredClone(overlapping);
reversed.graph.graphId = "m2r13e-reversed";
reversed.assets.reverse();

const projects = { canonical, overlapping, reversed };
const fileFor = name => new URL(`${name}-v4.json`, inputs);
for (const [name, project] of Object.entries(projects)) await write(fileFor(name), project);
const originalHashes = Object.fromEntries(await Promise.all(
  Object.keys(projects).map(async name => [name, hash(await readFile(fileFor(name)))]),
));
const renderInput = new URL("render-input.json", evidence);
const wavDir = new URL("render/", evidence);
await mkdir(wavDir, { recursive: true });
await write(renderInput, {
  durationSeconds: 0.25, sampleRateHz: 48000, channels: 2, isolate: true,
  outputDir: "work/batch2-20261206/evidence/m2r13e/render",
  renders: Object.keys(projects).map(name => ({ name, mode: "formal", projectFile: `inputs/${name}-v4.json` })),
});
const standaloneInput = new URL("../evidence/m2r13d/tl-alias-overlap-render.json", import.meta.url);
const downloads = await mkdtemp(fileURLToPath(new URL("ui-downloads-", evidence)));

const harness = await startHarness();
const {page} = harness;
async function open(file) {
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "editor open button");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await page.send("Runtime.evaluate", {
    expression: "document.querySelector('.open-button').click()", userGesture: true,
  });
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input.open-input" });
  assert.ok(nodeId);
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(file)] });
  const label = fileURLToPath(file).split(/[\\/]/).at(-1);
  await page.waitFor(() => page.evaluate(
    `document.querySelector('.status')?.textContent.includes(${JSON.stringify(label)})`,
  ), `open ${label}`);
  const opened = await read(file);
  const result = await page.evaluate(`(async () => {
    const engineModule = await import("/src/engine.ts");
    const {engine, takeWav, currentTrialSampleAssets, currentTrialCatalog, sampleForNode} = engineModule;
    const graph = await engine.readGraph(${JSON.stringify(opened.graph.graphId)});
    if (!graph.ok) throw new Error(JSON.stringify(graph.error));
    const render = await engine.render({graph: graph.value, durationSeconds: 0.25, sampleRateHz: 48000, channels: 2});
    if (!render.ok) throw new Error(JSON.stringify(render.error));
    const wav = await takeWav(render.value.artifact.id).arrayBuffer();
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", wav)), byte => byte.toString(16).padStart(2,"0")).join("");
    return {
      sha256,
      status: document.querySelector(".status").textContent,
      nestedAssets: [...currentTrialSampleAssets().keys()],
      nestedSlots: currentTrialCatalog().flatMap(definition => (definition.samples ?? []).map(slot => slot.assetId)),
      hostAsset: sampleForNode(${JSON.stringify(hostNode.id)})?.assetId,
    };
  })()`);
  assert.deepEqual(result.nestedAssets, [contentA]);
  assert.deepEqual(result.nestedSlots, [contentA]);
  assert.equal(result.hostAsset, contentB);
  assert.doesNotMatch(result.status, /不在文件中/);
  return result;
}

try {
  const formal = {};
  for (const spec of loadJob(fileURLToPath(renderInput)).renders) {
    await openCleanPage(page, harness.pageUrl);
    const rendered = await renderWav(page, spec);
    await writeFile(new URL(`${spec.name}.wav`, wavDir), rendered.bytes);
    formal[spec.name] = { sha256: rendered.sha256, rms: rendered.stats.rms };
  }
  assert.ok(formal.canonical.rms > 0.001);
  assert.deepEqual(formal.overlapping, formal.canonical);
  assert.deepEqual(formal.reversed, formal.canonical);

  const originalProbe = {};
  for (const spec of loadJob(fileURLToPath(standaloneInput)).renders) {
    await openCleanPage(page, harness.pageUrl);
    const rendered = await renderWav(page, spec);
    await writeFile(new URL(`tl-${spec.name}.wav`, wavDir), rendered.bytes);
    originalProbe[spec.name] = rendered.sha256;
  }
  assert.equal(originalProbe["alias-overlap"], originalProbe.canonical);

  await page.navigate(harness.pageUrl);
  const cold = await open(fileFor("overlapping"));
  const control = await open(fileFor("canonical"));
  const warm = await open(fileFor("overlapping"));
  const reversedOpened = await open(fileFor("reversed"));

  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await page.send("Runtime.evaluate", {
    expression: "document.querySelector('.export-toggle').click()", userGesture: true,
  });
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "save menu");
  await page.send("Runtime.evaluate", {
    expression: "document.querySelector('.export-popover [role=menuitem]').click()", userGesture: true,
  });
  let savedName;
  await page.waitFor(async () => {
    savedName = (await readdir(downloads)).find(name => name.endsWith(".soundgraph.json"));
    return savedName !== undefined;
  }, "v4 download");

  const saved = pathToFileURL(join(downloads, savedName));
  const savedProject = await read(saved);
  assert.equal(savedProject.fileVersion, 4);
  assert.deepEqual(savedProject.assets.map(asset => asset.assetId).sort(), [contentA, contentB].sort());
  assert.equal(savedProject.sampleBindings[hostNode.id].assetId, contentB);
  assert.deepEqual(savedProject.subgraphDefinitions.flatMap(definition => (definition.samples ?? []).map(slot => slot.assetId)), [contentA]);

  await page.navigate(harness.pageUrl);
  const reopened = await open(saved);
  for (const result of [cold, control, warm, reversedOpened, reopened]) {
    assert.equal(result.sha256, formal.canonical.sha256);
  }
  for (const [name, original] of Object.entries(originalHashes)) {
    assert.equal(hash(await readFile(fileFor(name))), original);
  }

  const report = {
    allPassed: true, browser: harness.chrome.version, sampleRateHz: 48000, channels: 2, durationSeconds: 0.25,
    contentA, contentB, originalProbe, formal, ui: { cold, control, warm, reversedOpened, reopened },
    savedAssets: savedProject.assets.map(asset => asset.assetId), originalHashes,
  };
  await write(new URL("result.json", evidence), report);
  console.log(JSON.stringify({ allPassed: true, formal, originalProbe, ui: reopened.sha256, originalHashes }, null, 2));
} finally {
  await harness.close();
}
