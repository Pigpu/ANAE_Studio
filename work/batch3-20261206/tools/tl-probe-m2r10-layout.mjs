// M2-R-10 ordinary-canvas subgraph probe.
//
//   node work/batch3-20261206/tools/probe-m2r10-canvas.mjs
//
// Starts its own vite dev server (127.0.0.1:5193) and an isolated Chrome
// (CDP 9356), drives the real editor UI and writes its readings to
// work/batch3-20261206/evidence/m2r10/ui-session.json plus wav/*.wav.
//
// Covers the full M2-R-10 click matrix: P0 module-palette sample-player
// versions, P1/P2 historical "imported subgraph silences host sample"
// regression, P3 ordinary-canvas wrap, P4 audio/control/event wiring, P5
// internal edit round trip, P6 port mapping, P7 public parameter, P8 nested
// definition and recursion refusal, P9 internal sample, P10 v4 save and clean
// reopen (same WAV SHA), P11 located failures and rollback, P12 undo
// (including catalog snapshots), P13 v1/v2/v3/v4 legacy matrix, plus the
// phase-0 legacy smoke readings. Expected rejections are recorded as per-item
// booleans, so the reading is taken from the JSON body; a failed check exits
// non-zero.
//
// Requires a shell with full process access (isolated Chrome + vite); see
// work/m2-r-07-09/tools/README.md.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";

const evidence = new URL("../evidence/m2r10/", import.meta.url);
const inputs = new URL("inputs/", evidence);
const wavDir = new URL("wav/", evidence);
const screenDir = new URL("screens/", evidence);
const logDir = new URL("harness-logs/", evidence);
await mkdir(inputs, { recursive: true });
await mkdir(wavDir, { recursive: true });
await mkdir(screenDir, { recursive: true });
await mkdir(logDir, { recursive: true });

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const handoff = pathToFileURL(join(repositoryRoot, "tests", "fixtures", "handoff")) + "/";
const planRender = pathToFileURL(join(repositoryRoot, "tests", "fixtures", "plan-render")) + "/";
const legacyV2Dir = pathToFileURL(join(repositoryRoot, "work", "m2-r-05-subgraph", "fixtures")) + "/";
const pilotFile = new URL("v4-pilot.soundgraph.json", handoff);
const definition220File = new URL("definition-220.subgraph.json", handoff);
const v1File = new URL("manual-project.soundgraph", handoff);
const v2File = new URL("legacy-v2.soundgraph", legacyV2Dir);
const v3TrialFile = new URL("subgraph-v3-trial.soundgraph.json", planRender);
const v3LossyFile = new URL("subgraph-v3-lossy.soundgraph.json", planRender);
const fixturesRoot = pathToFileURL(join(repositoryRoot, "tests", "fixtures")) + "/";
const footstepFile = new URL("multimodal/footstep.wav", fixturesRoot);

const pilot = JSON.parse(await readFile(pilotFile, "utf8"));
const pilotGraphId = pilot.graph.graphId;

// P2 fixture: the same embedded material as the pilot, only the host sample
// route remains, so the import cannot change the audible graph at all.
const minimalFile = new URL("minimal-host-sample-v4.json", inputs);
const minimalProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: {
    ...pilot.graph,
    revision: 0,
    nodes: pilot.graph.nodes.filter((node) => node.id === "sample-main"),
    connections: [],
    timeline: [],
    output: { nodeId: "sample-main", portId: "audioOut" },
  },
  layout: { "sample-main": { x: 260, y: 170 }, $output: { x: 940, y: 170 } },
  nodeNames: { "sample-main": "宿主采样" },
  sampleBindings: pilot.sampleBindings,
  assets: pilot.assets,
  subgraphDefinitions: [],
};
await writeFile(minimalFile, `${JSON.stringify(minimalProject, null, 2)}\n`);

const harness = await startHarness({ logDir: fileURLToPath(logDir) });
const { page } = harness;
// The default headless window is 800x600, which squeezes the canvas to a 90px
// strip; wiring and hit-testing below need a workbench-sized viewport.
await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const checks = {};
const readings = {};
const failures = [];

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function waitEditorReady() {
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "editor header");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.node[data-node-id]'))"), "initial graph card");
}

async function statusText() {
  return page.evaluate("document.querySelector('.status')?.textContent ?? ''");
}

async function click(selector) {
  const found = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  assert.ok(found, `missing clickable ${selector}`);
}

async function setFileInput(selector, file) {
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  assert.ok(nodeId, `missing ${selector}`);
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(file)] });
}

async function openProject(file, button = ".open-button", statusIncludes = "") {
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await click(button);
  await setFileInput("input.open-input", file);
  const name = fileURLToPath(file).split(/[\\/]/).at(-1);
  const expected = statusIncludes.length > 0 ? statusIncludes : name;
  await page.waitFor(
    () => page.evaluate(`document.querySelector('.status')?.textContent.includes(${JSON.stringify(expected)})`),
    `open ${name}`,
  );
}

async function importDefinition(file) {
  await click(".subgraph-import");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.definition-modal'))"), "definition modal");
  await setFileInput(".definition-input", file);
  await page.waitFor(() => page.evaluate("!document.querySelector('.definition-modal')"), "definition modal closes");
  await page.waitFor(
    () => page.evaluate("document.querySelector('.status')?.textContent.includes('已导入')"),
    "import status",
  );
}

async function pressCtrlZ() {
  // The file chooser may leave focus on a hidden input; move it to the document
  // so the window keydown handler (which ignores focused inputs) sees the key.
  await page.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()");
  const key = { modifiers: 2, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 };
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await page.waitFor(
    () => page.evaluate("document.querySelector('.status')?.textContent.includes('已撤销')"),
    "undo status",
  );
}

/**
 * Read the open graph, render it and return the observable session state: WAV
 * identity, binding tables, catalog, node counts. WAV bytes are also written
 * under evidence/m2r10/wav so a later comparison can be re-run offline.
 */
async function renderSnapshot(graphId, wavName) {
  const state = await page.evaluate(`(async () => {
    const editor = await import("/src/engine.ts");
    const { engine, takeWav, currentSampleBindings, currentTrialSampleAssets, currentTrialCatalog } = editor;
    const currentStatus = document.querySelector('.status')?.textContent ?? '';
    const graph = await engine.readGraph(${JSON.stringify(graphId)});
    if (!graph.ok) return { ok: false, status: currentStatus, readError: graph.error };
    const bindings = [...currentSampleBindings().entries()].map(([nodeId, asset]) => ({ nodeId, assetId: asset.assetId, name: asset.name }));
    const definitionAssets = [...currentTrialSampleAssets().keys()];
    const catalog = currentTrialCatalog().map(definition => definition.id + '@' + definition.version);
    const render = await engine.render({ graph: graph.value, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    const base = {
      status: currentStatus, revision: graph.value.revision,
      nodeIds: graph.value.nodes.map(node => node.id),
      connectionCount: graph.value.connections.length,
      bindings, definitionAssets, catalog,
    };
    if (!render.ok) return { ok: false, ...base, error: { code: render.error.code, message: render.error.message } };
    const buffer = await takeWav(render.value.artifact.id).arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return { ok: true, ...base, wavBytes: bytes.length, sha256: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join(''), wavBase64: btoa(binary) };
  })()`);
  if (typeof state.wavBase64 === "string") {
    const buffer = Buffer.from(state.wavBase64, "base64");
    await writeFile(new URL(wavName, wavDir), buffer);
    state.wavFile = `wav/${wavName}`;
    state.wavSha256 = sha256(buffer);
    state.wavPeak = wavPeak(buffer);
    delete state.wavBase64;
  }
  return state;
}

async function screenshot(name) {
  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(new URL(name, screenDir), Buffer.from(shot.data, "base64"));
  return `screens/${name}`;
}

/** Click one palette entry and place the node at a viewport-relative point. */
async function placePaletteModule(selector, offsetX, offsetY) {
  const before = await page.evaluate("document.querySelectorAll('.node[data-module-id]').length");
  await click(selector);
  await page.evaluate(`(() => {
    const viewport = document.querySelector('.canvas-scroll');
    const rect = viewport.getBoundingClientRect();
    viewport.dispatchEvent(new MouseEvent('click', {
      bubbles: true, clientX: rect.left + ${offsetX}, clientY: rect.top + ${offsetY},
    }));
  })()`);
  await page.waitFor(
    () => page.evaluate(`document.querySelectorAll('.node[data-module-id]').length > ${before}`),
    "module placed",
  );
}

async function paletteEntries() {
  return page.evaluate(`[...document.querySelectorAll('.module')]
    .filter(button => button.dataset.moduleId === 'anae.sample-player')
    .map(button => ({ version: button.dataset.moduleVersion, text: button.innerText.replace(/\\s+/g, ' ').trim() }))`);
}

async function sampleNodes() {
  return page.evaluate(`[...document.querySelectorAll('.node[data-module-id="anae.sample-player"]')].map(node => {
    const id = node.dataset.nodeId;
    const rect = node.getBoundingClientRect();
    const relative = selector => {
      const element = node.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { top: Math.round(box.top - rect.top), bottom: Math.round(box.bottom - rect.top) };
    };
    return {
      id, version: node.dataset.moduleVersion,
      portIds: [...node.querySelectorAll('[data-input-node]')].map(port => port.dataset.inputPort),
      eventBadges: [...node.querySelectorAll('[data-event-port]')].map(badge => badge.dataset.eventPort),
      numberLabels: [...node.querySelectorAll('input[type=number]')].map(input => input.getAttribute('aria-label')),
      cardHeight: Math.round(node.getBoundingClientRect().height),
      minHeight: node.style.minHeight,
      header: {
        top: relative('.node-top'), sampleLabel: relative('.sample-label'), nodeId: relative('.node-id'),
        ports: relative('.ports'), parameter: relative('.parameter'),
      },
    };
  })`);
}

async function portCenter(selector) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  })()`);
}

/**
 * Card geometry readings for the visual-regression risk R11: how tall each card
 * really is and where its port circles sit relative to the card top. The port
 * rows are expected at 80, 102, 124 ... px regardless of the card's content.
 */
async function cardGeometry() {
  return page.evaluate(`[...document.querySelectorAll('.node[data-node-id]')].map(node => {
    const rect = node.getBoundingClientRect();
    const relative = element => {
      const box = element.getBoundingClientRect();
      return { x: Math.round(box.left - rect.left + box.width / 2), y: Math.round(box.top - rect.top + box.height / 2) };
    };
    /** What would a pointer release at the port centre actually hit? */
    const hitAt = element => {
      const box = element.getBoundingClientRect();
      const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const port = target && target.closest ? target.closest('[data-input-node]') : null;
      return port
        ? { nodeId: port.dataset.inputNode, portId: port.dataset.inputPort }
        : { nodeId: null, portId: null, element: target ? String(target.className || target.tagName) : 'null' };
    };
    return {
      id: node.dataset.nodeId, moduleId: node.dataset.moduleId ?? '', version: node.dataset.moduleVersion ?? '',
      height: Math.round(rect.height), minHeight: node.style.minHeight,
      inputs: [...node.querySelectorAll('.port.in[data-input-node]')].map(port => ({ portId: port.dataset.inputPort, ...relative(port), hit: hitAt(port) })),
      outputs: [...node.querySelectorAll('.port.out')].map(port => ({ label: port.getAttribute('aria-label'), ...relative(port) })),
      verticalOverflow: node.scrollHeight > Math.ceil(rect.height) + 1,
    };
  })`);
}

async function viewportRect() {
  return page.evaluate("(() => { const r = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()");
}

/** Wire drag through the editor's real pointer handlers (pointerdown on the
 * output port button, pointerup on window at the input port centre). */
async function wire(fromSelector, toSelector) {
  const from = await portCenter(fromSelector);
  const to = await portCenter(toSelector);
  assert.ok(from !== null, "missing wire source " + fromSelector);
  assert.ok(to !== null, "missing wire target " + toSelector);
  await page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(fromSelector)});
    element.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: ${from.x}, clientY: ${from.y}, pointerId: 1,
    }));
  })()`);
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.drag-wire'))"), "drag wire started");
  await page.evaluate(`window.dispatchEvent(new PointerEvent("pointerup", {
    bubbles: true, button: 0, clientX: ${to.x}, clientY: ${to.y}, pointerId: 1,
  }))`);
  await page.waitFor(() => page.evaluate("!document.querySelector('.drag-wire')"), "drag wire finished");
  await new Promise(resolve => setTimeout(resolve, 300));
}

/** Marquee selection through the editor's real pointer handlers. */
async function marqueeSelect(x1, y1, x2, y2) {
  const rect = await viewportRect();
  const client = (x, y) => ({ x: rect.left + x, y: rect.top + y });
  const start = client(x1, y1);
  const finish = client(x2, y2);
  await page.evaluate(`(() => {
    const viewport = document.querySelector(".canvas-scroll");
    viewport.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: ${start.x}, clientY: ${start.y}, pointerId: 1,
    }));
  })()`);
  for (let step = 1; step <= 6; step += 1) {
    const point = client(x1 + (x2 - x1) * step / 6, y1 + (y2 - y1) * step / 6);
    await page.evaluate(`window.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, button: 0, clientX: ${point.x}, clientY: ${point.y}, pointerId: 1,
    }))`);
  }
  await page.evaluate(`window.dispatchEvent(new PointerEvent("pointerup", {
    bubbles: true, button: 0, clientX: ${finish.x}, clientY: ${finish.y}, pointerId: 1,
  }))`);
  await page.waitFor(() => page.evaluate("document.querySelectorAll('.node.selected').length > 1"), "marquee selection");
}

/** Newest node of one module: the initial graph may already contain one. */
async function closePanelIfOpen() {
  const open = await page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))");
  if (open) await click(".subgraph-panel-close");
}
async function openPanelIfClosed() {
  const open = await page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))");
  if (!open) {
    await click(".subgraph-panel-toggle");
    await page.waitFor(() => page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))"), "panel opened");
  }
  const onEditTab = await page.evaluate("document.querySelector('.subgraph-tab:nth-child(3)')?.getAttribute('aria-selected') === 'true'");
  if (!onEditTab) {
    await click(".subgraph-tab:nth-child(3)");
    await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.subgraph-port-form'))"), "edit tab shown");
  }
}
async function nodeIdOf(moduleId) {
  return page.evaluate(`[...document.querySelectorAll('.node[data-module-id=${JSON.stringify(moduleId)}]')].at(-1)?.dataset.nodeId`);
}

async function engineState(graphId = "anae-editor") {
  return page.evaluate(`(async () => {
    const editor = await import("/src/engine.ts");
    const { engine } = editor;
    const graph = await engine.readGraph(${JSON.stringify(graphId)});
    const modules = await engine.listModules();
    const byKey = new Map();
    if (modules.ok) for (const module of modules.value) byKey.set(module.id + "@" + module.version, module);
    const definition = editor.currentTrialCatalog();
    const kindOf = (nodeId, portId, side) => {
      const node = graph.ok ? graph.value.nodes.find(item => item.id === nodeId) : undefined;
      if (!node) return "?";
      const module = byKey.get(node.moduleId + "@" + node.moduleVersion);
      const ports = module === undefined ? [] : (side === "in" ? module.inputs : module.outputs);
      const port = ports.find(item => item.id === portId);
      return port === undefined ? "?" : port.kind;
    };
    return {
      ok: graph.ok,
      revision: graph.ok ? graph.value.revision : null,
      nodeIds: graph.ok ? graph.value.nodes.map(node => node.id) : [],
      nodes: graph.ok ? graph.value.nodes.map(node => ({ id: node.id, moduleId: node.moduleId, version: node.moduleVersion, locked: node.locked === true, parameters: node.parameters })) : [],
      connections: graph.ok ? graph.value.connections.map(connection => ({
        id: connection.id, from: connection.from, to: connection.to,
        fromKind: kindOf(connection.from.nodeId, connection.from.portId, "out"),
        toKind: kindOf(connection.to.nodeId, connection.to.portId, "in"),
      })) : [],
      output: graph.ok ? graph.value.output : null,
      catalog: definition.map(item => ({
        id: item.id, version: item.version, schema: item.schemaVersion,
        samples: (item.samples ?? []).length, nodes: item.nodes.length,
        parameters: item.parameters.length, inputs: item.inputs.length, outputs: item.outputs.length,
        inputIds: item.inputs.map(port => port.id), outputIds: item.outputs.map(port => port.id),
        parameterIds: item.parameters.map(parameter => parameter.id),
        nestedModules: item.nodes.filter(node => node.moduleId.startsWith("anae.subgraph.")).map(node => node.moduleId + "@" + node.moduleVersion),
      })),
      hostBindingKeys: [...editor.currentSampleBindings().keys()],
      definitionAssetKeys: [...editor.currentTrialSampleAssets().keys()],
    };
  })()`);
}

async function panelText() {
  return page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent ?? ''");
}
async function setSelect(selector, value) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.value = ${JSON.stringify(value)};
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return element.value === ${JSON.stringify(value)};
  })()`);
}
async function setNumber(selector, value) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.value = ${JSON.stringify(String(value))};
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
}
async function enterLatestDefinition() {
  await click(".subgraph-panel-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))"), "panel open");
  await click(".subgraph-definition-row:last-child .enter-subgraph");
  await page.waitFor(() => page.evaluate("document.querySelector('.editing-badge')?.textContent.includes('正在编辑')"), "internal edit badge");
  const badge = await page.evaluate("document.querySelector('.editing-badge')?.textContent ?? ''");
  const match = /正在编辑 (.+?)@([^\\s]+)/.exec(badge);
  assert.ok(match, `cannot parse editing badge: ${badge}`);
  return { id: match[1], version: match[2] };
}
async function exitAndSave() {
  await click(".exit-subgraph");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已保存为')"), "definition saved");
  return statusText();
}
async function readdirSafe(url) {
  try {
    const { readdir } = await import("node:fs/promises");
    return await readdir(url);
  } catch {
    return [];
  }
}
async function saveProjectDownload() {
  const downloads = new URL("downloads/", evidence);
  const { rm } = await import("node:fs/promises");
  await rm(downloads, { recursive: true, force: true });
  await mkdir(downloads, { recursive: true });
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: fileURLToPath(downloads) });
  const existing = new Set(await readdirSafe(downloads));
  await click(".export-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.export-popover [role=menuitem]'))"), "export menu");
  await click(".export-popover [role=menuitem]");
  let name;
  await page.waitFor(async () => {
    const names = await readdirSafe(downloads);
    name = names.find(item => item.endsWith(".soundgraph.json") && !existing.has(item));
    return name !== undefined;
  }, "project download");
  const path = new URL(name, downloads);
  const content = await readFile(path, "utf8");
  // Archive each saved project next to the probe readings: later saves clear the
  // download folder, and the offline render input needs the exact same file.
  const savedDir = new URL("saved/", evidence);
  await mkdir(savedDir, { recursive: true });
  await writeFile(new URL(name, savedDir), content);
  return { path, text: content, name };
}
/** Peak absolute PCM16 sample of one rendered WAV (0 means silence). */
function wavPeak(buffer) {
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") {
      let peak = 0;
      for (let index = offset + 8; index + 1 < Math.min(offset + 8 + size, buffer.length); index += 2) {
        peak = Math.max(peak, Math.abs(buffer.readInt16LE(index)));
      }
      return peak;
    }
    offset += 8 + size + (size % 2);
  }
  return 0;
}

/** Open the import dialog and hand it one definition file. */
async function importDefinitionFile(file) {
  await click(".subgraph-import");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.definition-modal'))"), "import modal");
  await setFileInput(".definition-input", file);
}
async function closeDefinitionModal() {
  const open = await page.evaluate("Boolean(document.querySelector('.definition-modal'))");
  if (open) await page.evaluate("[...document.querySelectorAll('.definition-modal .modal-actions button')].at(-1)?.click()");
}

try {
  await waitEditorReady();

  // ---------------------------------------------------------------- P0 ----
  const p0Before = { palette: await paletteEntries(), nodes: await sampleNodes() };
  await placePaletteModule('.module[data-module-id="anae.sample-player"][data-module-version="0.1.0"]', 300, 200);
  await placePaletteModule('.module[data-module-id="anae.sample-player"][data-module-version="0.2.0"]', 640, 200);
  const p0 = {
    palette: await paletteEntries(),
    nodes: await sampleNodes(),
    cards: await cardGeometry(),
    render: await renderSnapshot("anae-editor", "p0-versions.wav"),
    screenshot: await screenshot("phase0-p0-sample-player-versions.png"),
  };
  const node010 = p0.nodes.find((node) => node.version === "0.1.0");
  const node020 = p0.nodes.find((node) => node.version === "0.2.0");
  readings.P0 = { before: p0Before, after: p0 };
  checks.P0_paletteHasBothVersions = p0.palette.length === 2
    && p0.palette.map((entry) => entry.version).join(",") === "0.1.0,0.2.0";
  checks.P0_versionsHaveDistinctNames = p0.palette.some((entry) => entry.version === "0.2.0" && entry.text.includes("采样播放器（事件起停）"))
    && p0.palette.some((entry) => entry.version === "0.1.0" && entry.text.includes("采样播放器") && !entry.text.includes("事件起停"));
  checks.P0_placedNodesUseSelectedVersion = node010 !== undefined && node020 !== undefined;
  checks.P0_node010HasNoEventPorts = node010 !== undefined && node010.portIds.length === 0 && !node010.numberLabels.some((label) => /loop/.test(label ?? ""));
  checks.P0_node020ShowsEventTransport = node020 !== undefined
    && ["start", "stop"].every((portId) => node020.portIds.includes(portId))
    && node020.eventBadges.includes("start") && node020.eventBadges.includes("stop")
    && node020.numberLabels.some((label) => /loop/.test(label ?? ""));
  const card020 = p0.cards.find((card) => card.moduleId === "anae.sample-player" && card.version === "0.2.0");
  const startRow = card020?.inputs.find((port) => port.portId === "start");
  const stopRow = card020?.inputs.find((port) => port.portId === "stop");
  const node020Header = node020?.header;
  checks.P0_eventPortsUseSharedRowGeometry = startRow !== undefined && stopRow !== undefined
    && node020Header?.nodeId !== null
    && startRow.y > node020Header.nodeId.bottom + 2
    && stopRow.y - startRow.y === 22;
  checks.P0_eventPortsAreHitTargets = card020 !== undefined
    && card020.inputs.every((port) => port.hit?.nodeId === card020.id && port.hit?.portId === port.portId);
  checks.P0_cardsAreNotClipped = p0.cards.every((card) => !card.verticalOverflow);
  checks.P0_renderStillWorks = p0.render.ok === true;

  // ---------------------------------------------------------------- P1 ----
  // Historical defect: a v4 project with a host sample route must stay audible
  // after importing an unrelated definition. Readings: WAV SHA, binding tables.
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(pilotFile);
  const p1Before = await renderSnapshot(pilotGraphId, "p1-before-import.wav");
  const p1BeforeCards = await cardGeometry();
  assert.equal(p1Before.ok, true, JSON.stringify(p1Before.error));
  await importDefinition(definition220File);
  const p1AfterImport = await renderSnapshot(pilotGraphId, "p1-after-import.wav");
  const p1AfterImportCards = await cardGeometry();
  await pressCtrlZ();
  const p1AfterUndo = await renderSnapshot(pilotGraphId, "p1-after-undo.wav");
  const p1AfterUndoCards = await cardGeometry();
  readings.P1 = {
    before: p1Before, beforeCards: p1BeforeCards,
    afterImport: p1AfterImport, afterImportCards: p1AfterImportCards,
    afterUndo: p1AfterUndo, afterUndoCards: p1AfterUndoCards,
  };

  const bindingKey = (state) => state.bindings.map((binding) => `${binding.nodeId}:${binding.assetId}`).join(",");
  checks.P1_rendersBeforeImport = p1Before.ok === true;
  checks.P1_rendersAfterImport = p1AfterImport.ok === true;
  checks.P1_rendersAfterUndo = p1AfterUndo.ok === true;
  checks.P1_hostBindingsKeptByImport = bindingKey(p1AfterImport) === bindingKey(p1Before);
  checks.P1_definitionAssetsKeptByImport = p1AfterImport.definitionAssets.join(",") === p1Before.definitionAssets.join(",");
  checks.P1_catalogGrewByOne = p1Before.catalog.length === 1 && p1AfterImport.catalog.length === 2;
  checks.P1_importedTwoInstances = p1AfterImport.nodeIds.length === p1Before.nodeIds.length + 2;
  checks.P1_undoRemovedInstances = p1AfterUndo.nodeIds.length === p1Before.nodeIds.length;
  checks.P1_wavIdenticalAcrossImport = p1AfterImport.ok === true && p1AfterImport.sha256 === p1Before.sha256;
  checks.P1_wavIdenticalAfterUndo = p1AfterUndo.ok === true && p1AfterUndo.sha256 === p1Before.sha256;
  const importedCalls = p1AfterImportCards.filter((card) => card.moduleId === "anae.subgraph.user-071f0ae0f9d58dcd");
  checks.P1_callCardsNotClipped = importedCalls.length === 2 && importedCalls.every((card) => (
    !card.verticalOverflow && Number.parseInt(card.minHeight, 10) <= card.height
  ));
  checks.P1_callCardBoxEstimateCoversContent = importedCalls.every((card) => card.height >= 260);
  readings.P1.knownLimitation = {
    catalogAfterUndo: p1AfterUndo.catalog.length,
    note: "M2-R-10: undo restores both the graph and the exact-version catalog snapshot; the imported WAV is byte-identical before import and after undo.",
  };

  // ---------------------------------------------------------------- P2 ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(minimalFile);
  const p2Before = await renderSnapshot(pilotGraphId, "p2-before-import.wav");
  await importDefinition(definition220File);
  const p2AfterImport = await renderSnapshot(pilotGraphId, "p2-after-import.wav");
  readings.P2 = { before: p2Before, afterImport: p2AfterImport };
  checks.P2_minimalProjectRenders = p2Before.ok === true;
  checks.P2_importKeepsMinimalRouteIdentical = p2AfterImport.ok === true && p2AfterImport.sha256 === p2Before.sha256;
  checks.P2_minimalHostBindingKept = bindingKey(p2AfterImport) === bindingKey(p2Before);

  // ------------------------------------------------- legacy read paths ----
  // The phase-0 card/palette edits must not change the existing file readers:
  // v1 and v2 open through the normal entry, a legal v3 opens through the trial
  // entry, and a lossy v3 is rejected while the open project stays untouched.
  const subgraphButtonCount = () => page.evaluate("document.querySelectorAll('.subgraph-export').length");
  const subgraphBadgeCount = () => page.evaluate("document.querySelectorAll('.trial-badge').length");
  await page.navigate(harness.pageUrl);
  await waitEditorReady();

  await openProject(v1File);
  const legacyV1 = { render: await renderSnapshot("anae-editor", "legacy-v1.wav"), subgraphButtons: await subgraphButtonCount(), badges: await subgraphBadgeCount() };

  await openProject(v2File);
  const legacyV2 = { render: await renderSnapshot("lfo-gain-check", "legacy-v2.wav"), subgraphButtons: await subgraphButtonCount(), badges: await subgraphBadgeCount() };

  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(v3TrialFile, ".trial-open");
  const legacyV3 = {
    render: await renderSnapshot("plan-subgraph-mix", "legacy-v3-trial.wav"),
    subgraphButtons: await subgraphButtonCount(),
    badges: await subgraphBadgeCount(),
    status: await statusText(),
  };
  const legacyV3BeforeLossy = await renderSnapshot("plan-subgraph-mix", "legacy-v3-before-lossy.wav");
  await openProject(v3LossyFile, ".trial-open", "无法打开试用工程");
  const legacyV3AfterLossy = await renderSnapshot("plan-subgraph-mix", "legacy-v3-after-lossy.wav");
  const lossyStatus = await statusText();
  readings.legacyReads = {
    v1: legacyV1, v2: legacyV2, v3Trial: legacyV3,
    v3BeforeLossy: legacyV3BeforeLossy, v3AfterLossy: legacyV3AfterLossy,
    lossyStatus,
  };
  checks.legacy_v1Renders = legacyV1.render.ok === true;
  checks.legacy_v2Renders = legacyV2.render.ok === true;
  checks.legacy_v3TrialRenders = legacyV3.render.ok === true;
  checks.legacy_normalOpenKeepsSubgraphCatalogEmpty = legacyV1.badges === 0 && legacyV2.badges === 0;
  checks.legacy_trialOpenShowsSubgraphBadge = legacyV3.badges === 1 && /迁移为 v4/.test(legacyV3.status);
  checks.legacy_lossyV3Rejected = lossyStatus.includes("无法打开试用工程") && /素材/.test(lossyStatus);
  checks.legacy_lossyKeepsCurrentProject = legacyV3AfterLossy.ok === true
    && legacyV3AfterLossy.sha256 === legacyV3BeforeLossy.sha256
    && legacyV3AfterLossy.nodeIds.join(",") === legacyV3BeforeLossy.nodeIds.join(",");

  // ------------------------------------------- P3 ordinary-canvas wrap ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await placePaletteModule('.module[data-module-id="anae.sine"][data-module-version="0.1.0"]', 440, 220);
  await placePaletteModule('.module[data-module-id="anae.gain"][data-module-version="0.1.0"]', 780, 220);
  const p3Sine = await nodeIdOf("anae.sine");
  const p3Gain = await nodeIdOf("anae.gain");
  await wire(`[data-node-id="${p3Sine}"] .port.out`, `[data-node-id="${p3Gain}"] .port.in[data-input-port="audioIn"]`);
  await wire(`[data-node-id="${p3Gain}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  const p3Before = await engineState();
  await marqueeSelect(300, 150, 950, 470);
  await click(".subgraph-export");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已封装')"), "subgraph wrapped");
  const p3After = await engineState();
  const p3Render = await renderSnapshot("anae-editor", "p3-wrap.wav");
  const p3Call = p3After.nodes.find(node => node.moduleId.startsWith("anae.subgraph."));
  readings.P3 = { before: p3Before, after: p3After, render: p3Render, screenshot: await screenshot("phase1-p3-wrap.png") };
  checks.P3_catalogHasOneDefinition = p3After.catalog.length === 1;
  checks.P3_wrapPlacedCallInstance = p3Call !== undefined;
  checks.P3_originalNodesReplacedByCall = p3After.nodeIds.length === p3Before.nodeIds.length - 1;
  checks.P3_badgeShowsSubgraphProject = (await page.evaluate("document.querySelector('.trial-badge')?.textContent ?? ''")).includes("子图工程");
  checks.P3_renderWorks = p3Render.ok === true;
  checks.P3_renderNotSilent = (p3Render.wavPeak ?? 0) > 0;

  // ------------------------------------------- P5 internal edit round trip ----
  const p5RenderBefore = p3Render;
  const p5Editing = await enterLatestDefinition();
  await closePanelIfOpen();
  const internalGraphId = `definition:${p5Editing.id}@${p5Editing.version}`;
  const p5InternalBefore = await engineState(internalGraphId);
  const internalGain = await nodeIdOf("anae.gain");
  // Public parameters override the mapped internal targets, so the internal edit
  // must be a non-public change: insert a delay between the gain and the output.
  await placePaletteModule('.module[data-module-id="anae.delay"][data-module-version="0.1.0"]', 700, 300);
  const internalDelay = await nodeIdOf("anae.delay");
  await wire(`[data-node-id="${internalGain}"] .port.out`, `[data-node-id="${internalDelay}"] .port.in[data-input-port="audioIn"]`);
  await wire(`[data-node-id="${internalDelay}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已保存')"), "internal wiring saved");
  const p5InternalAfter = await engineState(internalGraphId);
  const internalGainAfter = p5InternalAfter.nodes.find(node => node.id === internalGain);

  const selectedLayoutNode = `[data-node-id="${internalGain}"]`;
  const readLayoutPosition = (selector) => page.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    return node ? { x: node.style.left, y: node.style.top } : null;
  })()`);
  const layoutBefore = await readLayoutPosition(selectedLayoutNode);
  await page.evaluate(`(() => {
    const header = document.querySelector(${JSON.stringify(selectedLayoutNode + " .node-top")});
    const rect = header.getBoundingClientRect();
    const clientX = rect.left + 24;
    const clientY = rect.top + 12;
    const send = (target, type, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
    send(header, "pointerdown", clientX, clientY);
    send(window, "pointermove", clientX + 121, clientY + 87);
    send(window, "pointerup", clientX + 121, clientY + 87);
  })()`);
  const layoutMoved = await readLayoutPosition(selectedLayoutNode);
  assert.notDeepEqual(layoutMoved, layoutBefore, "node actually moved");
  async function readDefinitionPosition(id, version, selector) {
    const panelIsOpen = await page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))");
    if (!panelIsOpen) {
      await click(".subgraph-panel-toggle");
      await page.waitFor(() => page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))"), "definitions panel opened");
    }
    await click(".subgraph-tab:nth-child(1)");
    await click(`[data-definition-key="${id}@${version}"] .enter-subgraph`);
    await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.editing-badge'))"), "definition opened for layout check");
    const position = await readLayoutPosition(selector);
    await click(".exit-subgraph-discard");
    await page.waitFor(() => page.evaluate("!document.querySelector('.editing-badge')"), "layout inspection closed");
    return position;
  }

  await exitAndSave();
  const sameSessionLayout = await readDefinitionPosition(p5Editing.id, p5Editing.version, selectedLayoutNode);
  const p5Main = await engineState();
  const p5Render = await renderSnapshot("anae-editor", "p5-after-internal-edit.wav");
  readings.P5 = { editing: p5Editing, internalBefore: p5InternalBefore, internalAfter: p5InternalAfter, main: p5Main, render: p5Render };
  checks.P5_enteredInternalView = p5Editing.id.length > 0;
  checks.P5_internalGraphEdited = p5InternalAfter.nodeIds.length === p5InternalBefore.nodeIds.length + 1 && internalGainAfter !== undefined;
  checks.P5_mainGraphNodeSetUnchanged = p5Main.nodeIds.join(",") === p3After.nodeIds.join(",");
  checks.P5_newDefinitionVersionSaved = p5Main.catalog.length === p3After.catalog.length + 1;
  checks.P5_renderWorks = p5Render.ok === true;
  checks.P5_renderChangedByInternalEdit = p5Render.ok === true && p5Render.sha256 !== p5RenderBefore.sha256;

  // ------------------------------------------- P6 port mapping ----
  const p6Editing = await enterLatestDefinition();
  await closePanelIfOpen();
  await placePaletteModule('.module[data-module-id="anae.pan"][data-module-version="0.1.0"]', 700, 560);
  await openPanelIfClosed();
  const p6Pan = await nodeIdOf("anae.pan");
  const internalTarget = p6Pan;
  await setSelect('.subgraph-port-form select[aria-label="新端口类型"]', "audio");
  await setSelect('.subgraph-port-form select[aria-label="新端口方向"]', "input");
  await setSelect('.subgraph-port-form select[aria-label="新端口内部目标"]', `${internalTarget}:audioIn`);
  await click(".subgraph-port-form .add-port");
  await page.waitFor(() => page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent.includes('已新增输入端口')"), "input port added");
  const p6PortId = await page.evaluate("(() => { const rows = [...document.querySelectorAll('.subgraph-port-row[data-direction=input]')]; return rows.length ? rows[rows.length - 1].dataset.portId : null; })()");
  await exitAndSave();
  await closePanelIfOpen();
  const p6Main = await engineState();
  const p6Call = p6Main.nodes.find(node => node.moduleId.startsWith("anae.subgraph."));
  const p6Definition = p6Main.catalog.at(-1);
  const p6PlacedSine = await (async () => {
    await placePaletteModule('.module[data-module-id="anae.sine"][data-module-version="0.1.0"]', 360, 500);
    return nodeIdOf("anae.sine");
  })();
  await wire(`[data-node-id="${p6PlacedSine}"] .port.out`, `[data-node-id="${p6Call.id}"] .port.in[data-input-port="${p6PortId}"]`);
  const p6AfterWire = await engineState();
  const p6Render = await renderSnapshot("anae-editor", "p6-port-mapping.wav");
  readings.P6 = { editing: p6Editing, portId: p6PortId, main: p6Main, afterWire: p6AfterWire, render: p6Render };
  checks.P6_newInputPortInNewVersion = p6Definition !== undefined && p6Definition.inputIds.includes(p6PortId);
  checks.P6_callCardShowsNewPort = (await page.evaluate(`Boolean(document.querySelector('[data-node-id="${p6Call.id}"] [data-input-port="${p6PortId}"]'))`)) === true;
  checks.P6_mainWireUsesNewPort = p6AfterWire.connections.some(connection => connection.to.nodeId === p6Call.id && connection.to.portId === p6PortId);
  checks.P6_renderWorks = p6Render.ok === true;

  // ------------------------------------------- P7 public parameter ----
  const p7Editing = await enterLatestDefinition();
  await openPanelIfClosed();
  const p7InternalDelay = await nodeIdOf("anae.delay");
  await setSelect('.subgraph-parameter-form select[aria-label="公开参数目标"]', `${p7InternalDelay}:timeMs`);
  await click(".subgraph-parameter-form .add-parameter");
  await page.waitFor(() => page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent.includes('已新增公开参数')"), "public parameter added");
  const p7ParameterId = await page.evaluate("(() => { const rows = [...document.querySelectorAll('.subgraph-parameter-row')]; return rows.length ? rows[rows.length - 1].dataset.parameterId : null; })()");
  await exitAndSave();
  await closePanelIfOpen();
  const p7Main = await engineState();
  const p7Call = p7Main.nodes.find(node => node.moduleId.startsWith("anae.subgraph."));
  const p7Definition = p7Main.catalog.at(-1);
  const p7RenderBefore = await renderSnapshot("anae-editor", "p7-before-parameter.wav");
  const p7Inputs = await page.evaluate(`[...document.querySelectorAll('[data-node-id="${p7Call.id}"] input[type=number]')].map(input => ({ label: input.getAttribute('aria-label'), value: input.value }))`);
  const p7Target = p7Inputs.find(input => (input.label ?? "").includes("数值") && ((input.label ?? "").includes("延迟") || input.value === "200"));
  const p7TargetLabel = p7Target?.label;
  if (p7TargetLabel) await setNumber(`[data-node-id="${p7Call.id}"] input[type=number][aria-label=${JSON.stringify(p7TargetLabel)}]`, 880);
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已保存')"), "instance parameter saved");
  const p7RenderAfter = await renderSnapshot("anae-editor", "p7-after-parameter.wav");
  readings.P7 = { editing: p7Editing, parameterId: p7ParameterId, definition: p7Definition, labels: p7Inputs, renderBefore: p7RenderBefore, renderAfter: p7RenderAfter };
  checks.P7_publicParameterInNewVersion = p7Definition !== undefined && p7Definition.parameterIds.includes(p7ParameterId);
  checks.P7_instanceInputExists = p7TargetLabel !== undefined;
  checks.P7_renderWorks = p7RenderBefore.ok === true && p7RenderAfter.ok === true;
  checks.P7_instanceParameterChangesSound = p7RenderBefore.sha256 !== p7RenderAfter.sha256;

  // ------------------------------------------- P8 nested definitions ----
  await closePanelIfOpen();
  const p8MainBefore = await engineState();
  const p8Call = p8MainBefore.nodes.find(node => node.moduleId.startsWith("anae.subgraph."));
  await page.evaluate(`(() => { const node = document.querySelector('[data-node-id="${p8Call.id}"]'); node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); })()`);
  await click(".subgraph-export");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已封装')"), "nested definition wrapped");
  const p8Main = await engineState();
  const p8Nested = p8Main.catalog.at(-1);
  checks.P8_nestedDefinitionCreated = p8Main.catalog.length === p8MainBefore.catalog.length + 1;
  checks.P8_nestedDefinitionReferencesCatalog = p8Nested !== undefined && p8Nested.nestedModules.length > 0;
  const p8Editing = await enterLatestDefinition();
  const p8InternalBefore = await engineState(`definition:${p8Editing.id}@${p8Editing.version}`);
  await click(`.module[data-module-id=${JSON.stringify(p8Editing.id)}][data-module-version=${JSON.stringify(p8Editing.version)}]`);
  await page.evaluate(`(() => { const viewport = document.querySelector('.canvas-scroll'); const rect = viewport.getBoundingClientRect(); viewport.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + 700, clientY: rect.top + 560 })); })()`);
  await new Promise(resolve => setTimeout(resolve, 400));
  const p8InternalAfterRecursionAttempt = await engineState(`definition:${p8Editing.id}@${p8Editing.version}`);
  const p8RecursionStatus = await statusText();
  await click(".exit-subgraph-discard");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已放弃定义修改')"), "discard internal edit");
  readings.P8 = { nested: p8Nested, recursionStatus: p8RecursionStatus, internalBefore: p8InternalBefore, internalAfterAttempt: p8InternalAfterRecursionAttempt };
  checks.P8_recursiveDefinitionRejected = p8InternalAfterRecursionAttempt.nodeIds.length === p8InternalBefore.nodeIds.length
    && (p8RecursionStatus.includes("不能") || p8RecursionStatus.includes("循环") || p8RecursionStatus.includes("自身"));

  // ------------------------------------------- P9 internal sample ----
  const p9Editing = await enterLatestDefinition();
  const p9InternalId = `definition:${p9Editing.id}@${p9Editing.version}`;
  await closePanelIfOpen();
  await placePaletteModule('.module[data-module-id="anae.sample-player"][data-module-version="0.2.0"]', 420, 500);
  const p9SampleNode = await nodeIdOf("anae.sample-player");
  await wire(`[data-node-id="${p9SampleNode}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  await openPanelIfClosed();
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await click(".subgraph-sample-row .bind-sample");
  await setFileInput("input.slot-input", footstepFile);
  await page.waitFor(() => page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent.includes('已把')"), "internal sample bound");
  const p9ModalDraft = await page.evaluate("document.querySelectorAll('.subgraph-sample-row').length");
  await exitAndSave();
  await closePanelIfOpen();
  const p9Main = await engineState();
  const p9Definition = p9Main.catalog.at(-1);
  const p9Call = p9Main.nodes.find(node => node.moduleId.startsWith("anae.subgraph."));
  if (p9Main.output === null || p9Main.output.nodeId !== p9Call.id) {
    await wire(`[data-node-id="${p9Call.id}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  }
  const p9Render = await renderSnapshot("anae-editor", "p9-internal-sample.wav");
  readings.P9 = { editing: p9Editing, sampleNode: p9SampleNode, sampleRows: p9ModalDraft, definition: p9Definition, main: p9Main, render: p9Render };
  checks.P9_definitionIs030WithSlot = p9Definition !== undefined && p9Definition.schema === "0.3.0" && p9Definition.samples === 1;
  checks.P9_definitionAssetRegistered = p9Main.definitionAssetKeys.length === 1;
  checks.P9_renderWorks = p9Render.ok === true;
  checks.P9_renderNotSilent = (p9Render.wavPeak ?? 0) > 0;

  // ------------------------------------------- P10 save + clean reopen ----
  const p10BeforeSave = await renderSnapshot("anae-editor", "p10-before-save.wav");
  const p10Project = await saveProjectDownload();
  const p10Json = JSON.parse(p10Project.text);
  const p10Checks = {
    fileVersion: p10Json.fileVersion,
    definitions: p10Json.subgraphDefinitions?.length,
    assets: p10Json.assets?.length,
    bindings: Object.keys(p10Json.sampleBindings ?? {}).length,
  };
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(p10Project.path);
  const p10Reopened = await renderSnapshot(p10Json.graph.graphId, "p10-reopened.wav");
  readings.P10 = { project: p10Project.name, file: p10Checks, beforeSave: p10BeforeSave, reopened: p10Reopened };
  checks.P10_savedAsV4 = p10Json.fileVersion === 4;
  checks.P10_savedDefinitionsComplete = p10Checks.definitions === p9Main.catalog.length;
  checks.P10_savedAssetClosure = (p10Checks.assets ?? 0) >= 1 && p10Checks.bindings >= 0;
  checks.P10_reopenedRenders = p10Reopened.ok === true;
  checks.P10_reopenedSameWav = p10Reopened.ok === true && p10BeforeSave.ok === true && p10Reopened.sha256 === p10BeforeSave.sha256;

  const currentVersion = p9Main.catalog.filter((entry) => entry.id === p5Editing.id).at(-1).version;
  const layoutReopened = await readDefinitionPosition(p5Editing.id, p5Editing.version, selectedLayoutNode);
  const newVersionReopened = await readDefinitionPosition(p5Editing.id, currentVersion, selectedLayoutNode);
  await writeFile(new URL("../tl-layout-reopen.json", evidence), JSON.stringify({
    definition: p5Editing, currentVersion, localNodeId: internalGain,
    before: layoutBefore, moved: layoutMoved, inSameSession: sameSessionLayout,
    reopenedSameDefinitionVersion: layoutReopened, reopenedNewVersion: newVersionReopened,
    projectKeys: Object.keys(p10Json), currentDefinitionKeys: Object.keys(p10Json.subgraphDefinitions.find((def) => def.id === p5Editing.id && def.version === currentVersion)),
    preserved: JSON.stringify(layoutMoved) === JSON.stringify(layoutReopened),
  }, null, 2) + "\n");

// ------------------------------------------- P4 three signal kinds ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await placePaletteModule('.module[data-module-id="anae.sine"][data-module-version="0.1.0"]', 360, 170);
  await placePaletteModule('.module[data-module-id="anae.gain"][data-module-version="0.1.0"]', 700, 170);
  await placePaletteModule('.module[data-module-id="anae.lfo"][data-module-version="0.1.0"]', 360, 440);
  await placePaletteModule('.module[data-module-id="anae.event-source"][data-module-version="0.1.0"]', 700, 440);
  await placePaletteModule('.module[data-module-id="anae.sample-player"][data-module-version="0.2.0"]', 1040, 440);
  const p4Sine = await nodeIdOf("anae.sine");
  const p4Gain = await nodeIdOf("anae.gain");
  const p4Lfo = await nodeIdOf("anae.lfo");
  const p4Event = await nodeIdOf("anae.event-source");
  const p4Sample = await nodeIdOf("anae.sample-player");
  await wire(`[data-node-id="${p4Sine}"] .port.out`, `[data-node-id="${p4Gain}"] .port.in[data-input-port="audioIn"]`);
  await wire(`[data-node-id="${p4Lfo}"] .port.out`, `[data-node-id="${p4Gain}"] .port.in[data-input-port="modulationIn"]`);
  await wire(`[data-node-id="${p4Event}"] .port.out`, `[data-node-id="${p4Sample}"] .port.in[data-input-port="start"]`);
  await wire(`[data-node-id="${p4Gain}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  const p4State = await engineState();
  const p4Render = await renderSnapshot("anae-editor", "p4-three-kinds.wav");
  await click(".actions .play");
  const p4Playing = await page.evaluate("[...document.querySelectorAll('.actions button')].some(button => button.textContent.trim() === '停止' && !button.disabled)");
  await page.evaluate("[...document.querySelectorAll('.actions button')].find(button => button.textContent.trim() === '停止')?.click()");
  await page.waitFor(() => page.evaluate("[...document.querySelectorAll('.actions button')].some(button => button.textContent.trim() === '停止' && button.disabled)"), "preview stopped");
  readings.P4 = { state: p4State, render: p4Render, playing: p4Playing, screenshot: await screenshot("phase4-p4-three-kinds.png") };
  const p4Kinds = new Set(p4State.connections.flatMap(connection => [connection.fromKind, connection.toKind]));
  checks.P4_audioConnectionExists = p4State.connections.some(connection => connection.fromKind === "audio" && connection.toKind === "audio");
  checks.P4_controlConnectionExists = p4State.connections.some(connection => connection.fromKind === "control" && connection.toKind === "control");
  checks.P4_eventConnectionExists = p4State.connections.some(connection => connection.fromKind === "event" && connection.toKind === "event");
  checks.P4_allThreeKindsPresent = ["audio", "control", "event"].every(kind => p4Kinds.has(kind));
  checks.P4_renderWorks = p4Render.ok === true;
  checks.P4_previewStartedAndStopped = p4Playing === true;

  // ------------------------------------------- P11 failures and rollback ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  const p11Initial = await engineState();
  await click(".subgraph-import");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.definition-modal'))"), "import modal");
  await page.evaluate(`(() => {
    const textarea = document.querySelector('.definition-modal textarea');
    textarea.value = JSON.stringify({ nodes: [null] });
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await click(".definition-modal .modal-actions .confirm");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('无法导入')"), "bad definition rejected");
  const p11BadStatus = await statusText();
  await closeDefinitionModal();
  const p11AfterBad = await engineState();
  await importDefinitionFile(definition220File);
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已导入')"), "first import");
  const p11AfterFirstImport = await engineState();
  await importDefinitionFile(definition220File);
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已存在')"), "duplicate import rejected");
  const p11DuplicateStatus = await statusText();
  const p11AfterDuplicate = await engineState();
  await placePaletteModule('.module[data-module-id="anae.sine"][data-module-version="0.1.0"]', 900, 560);
  const p11Locked = await nodeIdOf("anae.sine");
  await click(`[data-node-id="${p11Locked}"] .node-lock`);
  await page.waitFor(() => page.evaluate(`document.querySelector('[data-node-id="${p11Locked}"]')?.classList.contains('locked')`), "node locked");
  await page.evaluate(`document.querySelector('[data-node-id="${p11Locked}"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`);
  await click(".subgraph-export");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('无法封装')"), "locked wrap rejected");
  const p11LockedStatus = await statusText();
  const p11AfterLockedWrap = await engineState();
  await closeDefinitionModal();
  const panelVisible = await page.evaluate("Boolean(document.querySelector('aside.subgraph-panel'))");
  if (!panelVisible) await click(".subgraph-panel-toggle");
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.subgraph-definition-row'))"), "definition rows");
  await click(".subgraph-definition-row .delete-definition");
  await page.waitFor(() => page.evaluate("document.querySelector('.subgraph-panel-message')?.textContent.includes('仍被')"), "delete referenced rejected");
  const p11DeleteMessage = await panelText();
  const p11AfterDelete = await engineState();
  readings.P11 = {
    badStatus: p11BadStatus, duplicateStatus: p11DuplicateStatus, lockedStatus: p11LockedStatus,
    deleteMessage: p11DeleteMessage,
    afterBad: p11AfterBad, afterFirstImport: p11AfterFirstImport, afterDuplicate: p11AfterDuplicate,
    afterLockedWrap: p11AfterLockedWrap, afterDelete: p11AfterDelete,
  };
  checks.P11_badDefinitionLocated = p11BadStatus.includes("无法导入") && p11AfterBad.catalog.length === p11Initial.catalog.length;
  checks.P11_duplicateDefinitionRejected = p11DuplicateStatus.includes("已存在") && p11AfterDuplicate.catalog.length === p11AfterFirstImport.catalog.length;
  checks.P11_lockedNodeWrapRejected = p11LockedStatus.includes("无法封装") && p11AfterLockedWrap.catalog.length === p11AfterFirstImport.catalog.length;
  checks.P11_referencedDeleteRejected = p11DeleteMessage.includes("仍被") && p11AfterDelete.catalog.length === p11AfterFirstImport.catalog.length;

  // ------------------------------------------- P12 undo ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await placePaletteModule('.module[data-module-id="anae.sine"][data-module-version="0.1.0"]', 440, 170);
  await placePaletteModule('.module[data-module-id="anae.gain"][data-module-version="0.1.0"]', 780, 170);
  const p12Sine = await nodeIdOf("anae.sine");
  const p12Gain = await nodeIdOf("anae.gain");
  await wire(`[data-node-id="${p12Sine}"] .port.out`, `[data-node-id="${p12Gain}"] .port.in[data-input-port="audioIn"]`);
  await wire(`[data-node-id="${p12Gain}"] .port.out`, `[data-node-id="$output"] .port.in[data-input-port="audioIn"]`);
  const p12BeforeWrap = await engineState();
  await marqueeSelect(300, 150, 950, 470);
  await click(".subgraph-export");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已封装')"), "undo fixture wrapped");
  const p12Wrapped = await engineState();
  await pressCtrlZ();
  const p12Undone = await engineState();
  const p12UndoRender = await renderSnapshot("anae-editor", "p12-undo-wrap.wav");
  await importDefinitionFile(definition220File);
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已导入')"), "undo fixture imported");
  const p12Imported = await engineState();
  await pressCtrlZ();
  const p12ImportUndone = await engineState();
  await marqueeSelect(300, 150, 950, 470);
  await click(".subgraph-export");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已封装')"), "second wrap");
  const p12Editing = await enterLatestDefinition();
  const p12InternalGraphId = `definition:${p12Editing.id}@${p12Editing.version}`;
  const p12InternalBefore = await engineState(p12InternalGraphId);
  await placePaletteModule('.module[data-module-id="anae.pan"][data-module-version="0.1.0"]', 700, 560);
  const p12InternalEdited = await engineState(p12InternalGraphId);
  await pressCtrlZ();
  const p12InternalUndone = await engineState(p12InternalGraphId);
  await click(".exit-subgraph-discard");
  await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('已放弃定义修改')"), "discard after internal undo");
  readings.P12 = {
    beforeWrap: p12BeforeWrap, wrapped: p12Wrapped, undone: p12Undone, undoRender: p12UndoRender,
    imported: p12Imported, importUndone: p12ImportUndone,
    internalBefore: p12InternalBefore, internalEdited: p12InternalEdited, internalUndone: p12InternalUndone,
  };
  checks.P12_wrapUndoRestoresCatalog = p12Wrapped.catalog.length === 1 && p12Undone.catalog.length === 0;
  checks.P12_wrapUndoRestoresGraph = p12Undone.nodeIds.join(",") === p12BeforeWrap.nodeIds.join(",");
  checks.P12_importUndoRestoresCatalog = p12Imported.catalog.length === 1 && p12ImportUndone.catalog.length === 0;
  checks.P12_internalUndoRestoresGraph = p12InternalUndone.nodeIds.length === p12InternalBefore.nodeIds.length
    && p12InternalEdited.nodeIds.length === p12InternalBefore.nodeIds.length + 1;
  checks.P12_undoRenderWorks = p12UndoRender.ok === true;

  // ------------------------------------------- P13 legacy formats ----
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(v3LossyFile, ".trial-open", "无法打开试用工程");
  const p13LossyStatus = await statusText();
  const p13AfterLossy = await engineState();
  await page.navigate(harness.pageUrl);
  await waitEditorReady();
  await openProject(v3TrialFile, ".trial-open");
  const p13V3Trial = await engineState("plan-subgraph-mix");
  const p13V3Export = await saveProjectDownload();
  const p13V3Json = JSON.parse(p13V3Export.text);
  readings.P13 = {
    lossyStatus: p13LossyStatus, afterLossy: p13AfterLossy, v3Trial: p13V3Trial,
    v3ExportFile: { name: p13V3Export.name, fileVersion: p13V3Json.fileVersion, definitions: p13V3Json.subgraphDefinitions?.length },
  };
  checks.P13_lossyV3RejectedKeepsProject = p13LossyStatus.includes("无法打开试用工程") && p13AfterLossy.ok === true;
  checks.P13_legalV3MigratesToV4OnSave = p13V3Json.fileVersion === 4;
  checks.P13_legalV3StillRenders = p13V3Trial.ok === true;
  checks.P13_v4RegressionCoveredByP1AndP10 = checks.P1_rendersBeforeImport === true && checks.P10_reopenedSameWav === true;

  const closeReport = await harness.close();
  const report = {
    probe: "m2-r-10-ordinary-canvas-subgraph",
    phase: 4,
    generatedAt: new Date().toISOString(),
    runCommand: "node work/batch3-20261206/tools/probe-m2r10-canvas.mjs",
    harness: {
      pageUrl: harness.pageUrl,
      chrome: harness.chrome.version,
      close: closeReport,
    },
    fixture: {
      pilot: "tests/fixtures/handoff/v4-pilot.soundgraph.json",
      importedDefinition: "tests/fixtures/handoff/definition-220.subgraph.json",
      minimal: "work/batch3-20261206/evidence/m2r10/inputs/minimal-host-sample-v4.json",
      v1: "tests/fixtures/handoff/manual-project.soundgraph",
      v2: "work/m2-r-05-subgraph/fixtures/legacy-v2.soundgraph",
      v3Trial: "tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json",
      v3Lossy: "tests/fixtures/plan-render/subgraph-v3-lossy.soundgraph.json",
    },
    readings,
    checks,
    allPassed: Object.values(checks).every(Boolean),
  };
  await writeFile(new URL("ui-session.json", evidence), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ phase: 4, checks, allPassed: report.allPassed }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} catch (error) {
  // Read the live page diagnostics BEFORE closing Chrome: harness.close() sends
  // Browser.close, after which every evaluate fails with a closed WebSocket.
  const diagnostics = {
    status: await statusText().catch(() => ""),
    panelMessage: await panelText().catch(() => ""),
    domProbe: await page.evaluate(`({
      href: location.href,
      bodyLength: document.body.innerHTML.length,
      appChildren: document.querySelector('.app')?.children.length ?? null,
      statusExists: Boolean(document.querySelector('.status')),
      panelExists: Boolean(document.querySelector('aside.subgraph-panel')),
      badge: document.querySelector('.editing-badge')?.textContent ?? null,
      importModal: Boolean(document.querySelector('.definition-modal')),
      selected: document.querySelectorAll('.node.selected').length,
      nodes: document.querySelectorAll('.node[data-node-id]').length,
    })`).catch(error => String(error)),
    consoleTail: page.consoleTail(40),
  };
  const closeReport = await harness.close().catch(() => undefined);
  const failure = {
    probe: "m2-r-10-ordinary-canvas-subgraph",
    phase: 0,
    failedAt: new Date().toISOString(),
    error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error),
    ...diagnostics,
    checks,
    readings,
    close: closeReport,
  };
  await writeFile(new URL("failure-phase0.json", evidence), `${JSON.stringify(failure, null, 2)}\n`);
  console.error(failure.error);
  process.exitCode = 1;
}
