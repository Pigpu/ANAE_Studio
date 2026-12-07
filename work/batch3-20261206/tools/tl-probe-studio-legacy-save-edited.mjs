import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";
import { builtinModuleDefinitions } from "../../../packages/sdk/src/index.ts";
import { parseFormalProject } from "../../batch2-20261206/evidence/m2r13/legacy-reader/.patched/published-50cc31d7/formal-project.ts";

const evidence = new URL("../evidence/tl-studio-legacy-save-edited/", import.meta.url);
const downloads = new URL("downloads/", evidence);
const pilot = new URL("../../../tests/fixtures/handoff/v4-pilot.soundgraph.json", import.meta.url);
await mkdir(downloads, { recursive: true });
const harness = await startHarness({ logDir: fileURLToPath(new URL("logs/", evidence)) });
const { page } = harness;
const hash = (value) => createHash("sha256").update(value).digest("hex");
async function click(selector) {
  const expression = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); return Boolean(el); })()`;
  assert.ok(await page.evaluate(expression), selector);
}
async function open(file, name) {
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "open button");
  await click(".open-button");
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input.open-input" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(file)] });
  await page.waitFor(
    () => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(name)})`), `opened ${name}`,
  );
}
try {
  const source = await readFile(pilot, "utf8");
  await page.navigate(harness.pageUrl);
  await open(pilot, "v4-pilot.soundgraph.json");

const readPosition = () => page.evaluate("(() => { const node = document.querySelector('[data-node-id=pulse-a]'); return node ? { x: parseFloat(node.style.left), y: parseFloat(node.style.top) } : null; })()");
const before = await readPosition();
assert.ok(before);
await page.evaluate(`(() => {
  const header = document.querySelector('[data-node-id=pulse-a] .node-top');
  const rect = header.getBoundingClientRect();
  const x = rect.left + 18, y = rect.top + 12;
  const send = (target, type, clientX, clientY) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX, clientY }));
  send(header, 'pointerdown', x, y);
  send(window, 'pointermove', x + 139, y + 75);
  send(window, 'pointerup', x + 139, y + 75);
})()`);
const moved = await readPosition();
assert.notDeepEqual(moved, before);

  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: fileURLToPath(downloads) });
  const existing = new Set(await readdir(downloads));
  await click(".export-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "save menu");
  await click(".export-popover [role=menuitem]");
  let savedName;
  await page.waitFor(async () => {
    savedName = (await readdir(downloads)).find(name => !existing.has(name) && name.endsWith(".soundgraph.json"));
    return savedName !== undefined;
  }, "downloaded project");
  const downloaded = await readFile(new URL(savedName, downloads), "utf8");
  const savedFile = new URL("studio-default-saved.soundgraph.json", evidence);
  await writeFile(savedFile, downloaded);
  await page.navigate(harness.pageUrl);
  await open(savedFile, "studio-default-saved.soundgraph.json");

const reopened = await readPosition();
const savedJson = JSON.parse(downloaded);
assert.deepEqual(reopened, moved);
assert.deepEqual(savedJson.layout["pulse-a"], moved);
assert.deepEqual(savedJson.subgraphDefinitions, JSON.parse(source).subgraphDefinitions);
assert.deepEqual(savedJson.assets, JSON.parse(source).assets);

  const readings = { before, moved, reopened,
    currentStudioReopens: true,
    originalHashUnchanged: hash(source) === hash(await readFile(pilot, "utf8")),
    files: [source, downloaded].map((value, index) => {
      const old = parseFormalProject(value, builtinModuleDefinitions);
      const json = JSON.parse(value);
      return {
        name: index === 0 ? "original" : "ordinary-studio-save",
        definitionSchemas: json.subgraphDefinitions.map(definition => definition.schemaVersion),
        hostAssets: json.assets.length,
        publishedReader: old.ok ? { ok: true } : old,
      };
    }),
  };
  const config = {
    durationSeconds: 0.5, sampleRateHz: 48000, channels: 1,
    outputDir: "work/batch3-20261206/evidence/tl-studio-legacy-save-edited/wav",
    renders: [
      { name: "original", mode: "formal", projectFile: "../../../../tests/fixtures/handoff/v4-pilot.soundgraph.json" },
      { name: "studio-default-saved", mode: "formal", projectFile: "studio-default-saved.soundgraph.json" },
    ],
  };
  await writeFile(new URL("results.json", evidence), JSON.stringify(readings, null, 2) + "\n");
  await writeFile(new URL("render-input.json", evidence), JSON.stringify(config, null, 2) + "\n");
  console.log(JSON.stringify(readings, null, 2));
} finally {
  await harness.close();
}
