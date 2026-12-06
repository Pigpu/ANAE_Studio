import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const data = new URL("../evidence/m2r13/", import.meta.url);
const normal = new URL("inputs/wrapped-v4.json", data);
const alias = new URL("../evidence/m2r13c/tl-embedded-alias-v4.json", import.meta.url);
const file = JSON.parse(await readFile(normal, "utf8"));
const contentId = file.assets[0].assetId;
const declaredId = "local-1234567890abcdef";
file.graph.graphId = "tl-embedded-alias-v4";
file.assets = file.assets.map(asset => asset.assetId === contentId ? { ...asset, assetId: declaredId } : asset);
for (const definition of file.subgraphDefinitions) {
  for (const sample of definition.samples ?? []) {
    if (sample.assetId === contentId) sample.assetId = declaredId;
  }
}
await writeFile(alias, JSON.stringify(file, null, 2) + "\n");

const harness = await startHarness();
try {
  const {page} = harness;
  const palette = await page.evaluate(`(async () => {
    const { baseNodeDefinitions } = await import("/src/engine.ts");
    const versions = baseNodeDefinitions().filter(module => module.id === "anae.sample-player").map(module => module.version);
    const buttons = [...document.querySelectorAll(".module-group .module")].filter(button =>
      button.querySelector("strong")?.textContent.includes("采样播放器"));
    return { versions, buttonLabels: buttons.map(b => b.querySelector("strong")?.textContent) };
  })()`);
  const open = async (project, graphId) => {
    const path = fileURLToPath(project);
    const name = path.split(/[\\/]/).at(-1);
    await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await page.send("Runtime.evaluate", {
      expression: "document.querySelector('.open-button').click()", userGesture: true,
    });
    const { root } = await page.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input.open-input" });
    assert.ok(nodeId);
    await page.send("DOM.setFileInputFiles", { nodeId, files: [path] });
    await page.waitFor(() => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(name)})`), `open ${name}`);
    return page.evaluate(`(async () => {
      const {engine, takeWav, currentTrialSampleAssets, currentTrialCatalog} = await import("/src/engine.ts");
      const graph = await engine.readGraph(${JSON.stringify(graphId)});
      if (!graph.ok) throw new Error(JSON.stringify(graph.error));
      const render = await engine.render({graph: graph.value, durationSeconds: 0.25, sampleRateHz: 48000, channels: 1});
      const status = document.querySelector(".status").textContent;
      const loadedIds = [...currentTrialSampleAssets().keys()];
      const slotIds = currentTrialCatalog().flatMap(definition => definition.samples?.map(slot => slot.assetId) ?? []);
      if (!render.ok) return { status, loadedIds, slotIds, render };
      const wav = await takeWav(render.value.artifact.id).arrayBuffer();
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", wav)), byte => byte.toString(16).padStart(2,"0")).join("");
      return { status, loadedIds, slotIds, render: { ok: true, sha256 } };
    })()`);
  };

  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "open button");
  const aliasCold = await open(alias, file.graph.graphId);
  const hashProject = JSON.parse(await readFile(normal, "utf8"));
  const canonical = await open(normal, hashProject.graph.graphId);
  const aliasWarm = await open(alias, file.graph.graphId);
  const report = { palette, embeddedAssetCount: file.assets.length, declaredId, contentId, aliasCold, canonical, aliasWarm };
  console.log(JSON.stringify(report, null, 2));
  await writeFile(new URL("../evidence/m2r13c/tl-embedded-alias-result.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
} finally {
  await harness.close();
}
