import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startHarness } from "./harness.mjs";
import { loadJob, renderWav } from "./render.mjs";

const emptyFile = new URL("../cases/empty-mixer-project.json", import.meta.url);
const emptyText = await readFile(emptyFile, "utf8");
const project = JSON.parse(emptyText);
const jobPath = fileURLToPath(new URL("../inputs/m2r07-render.json", import.meta.url));
const job = loadJob(jobPath);
const oneLane = job.renders.find(({ name }) => name === "mixer-one-lane-wrapped");
const fixedSource = job.renders.find(({ name }) => name === "mixer-fixed-source-wrapped");
const disconnected = structuredClone(oneLane);
disconnected.graph.connections = [];
disconnected.graph.output = { nodeId: "osc", portId: "audioOut" };
const harness = await startHarness();

try {
  const { page } = harness;
  await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "normal editor open button");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  await page.send("Runtime.evaluate", { expression: "document.querySelector('.open-button').click()", userGesture: true });
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", {
    nodeId: root.nodeId, selector: "input.open-input",
  });
  assert.ok(nodeId);
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(emptyFile)] });
  await page.waitFor(() => page.evaluate(
    "document.querySelector('.trial-badge')?.textContent === 'v4 工程' && document.querySelector('.canvas')?.textContent.includes('Empty mixer')",
  ), "v4 badge and empty mixer node");

  const read = await page.evaluate(`(async () => {
    const { engine, analyzeDuration } = await import("/src/engine.ts");
    const result = await engine.readGraph(${JSON.stringify(project.graph.graphId)});
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const request = { graph: result.value, durationSeconds: 0.1, sampleRateHz: 48000, channels: 1 };
    return {
      authorGraph: { connections: result.value.connections.length, output: result.value.output },
      duration: analyzeDuration(result.value),
      preview: await engine.startPreview({ render: request, gain: 0.05 }),
      render: await engine.render(request),
    };
  })()`);
  assert.equal(read.authorGraph.connections, 0);
  assert.deepEqual(read.authorGraph.output, project.graph.output);
  assert.equal(read.duration.ok, false);
  assert.equal(read.duration.error.code, "INVALID_GRAPH");
  assert.match(read.duration.error.message, /call internal mixer mix.*audioIn, extraIn/);
  assert.deepEqual(read.preview, read.duration);
  assert.deepEqual(read.render, read.duration);

  await page.send("Runtime.evaluate", { expression: "document.querySelector('.play').click()", userGesture: true });
  await page.waitFor(() => page.evaluate(
    "document.querySelector('.status')?.textContent.includes('Subgraph call call internal mixer mix')",
  ), "canvas preview diagnostic");
  read.canvasMessage = await page.evaluate("document.querySelector('.status').textContent");

  const positives = [];
  for (const spec of [oneLane, fixedSource, disconnected]) {
    const execution = await page.evaluate(`(async () => {
      const { analyzeDuration, openTrialEngine, closePreviewContext } = await import("/src/engine.ts");
      const { graph, catalog } = ${JSON.stringify(spec)};
      const opened = openTrialEngine(graph, catalog);
      if (!opened.ok) throw new Error(JSON.stringify(opened.error));
      const duration = analyzeDuration(graph);
      const preview = await opened.value.startPreview({
        render: { graph, durationSeconds: 0.1, sampleRateHz: 48000, channels: 1 }, gain: 0.05,
      });
      if (!preview.ok) return { duration, preview };
      preview.value.stop();
      await preview.value.finished;
      closePreviewContext();
      return { duration, preview: { ok: true } };
    })()`);
    assert.equal(execution.duration.ok, true, JSON.stringify(execution));
    assert.equal(execution.preview.ok, true, JSON.stringify(execution));
    const wav = await renderWav(page, spec);
    assert.ok(wav.stats.rms > 0.001);
    positives.push({ kind: spec === disconnected ? "unreachable-empty-mixer" : spec.name, ...execution, rms: wav.stats.rms });
  }
  const flat = await renderWav(page, { ...disconnected, mode: "flat", catalog: undefined, graph: {
    ...disconnected.graph, nodes: disconnected.graph.nodes.filter(({ id }) => id === "osc"),
  } });
  const detached = await renderWav(page, disconnected);
  assert.deepEqual(detached.bytes, flat.bytes);
  assert.equal(await readFile(emptyFile, "utf8"), emptyText);
  const report = { browser: harness.chrome.version, openAndExecute: read, positives, unreachableMatchesFlatBytes: true };
  await writeFile(new URL("../results/tl-execution-and-canvas.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await harness.close();
}
