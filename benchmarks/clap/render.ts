import { createAnaeCore } from "../../packages/anae-core/src/index.ts";
import { createWebAudioRenderer } from "../../packages/renderer-webaudio/src/index.ts";
import { createPreviewEngine } from "../../packages/sdk/src/index.ts";
import { buildLaserOperations, type LaserParameters } from "./laser-sound.ts";
import { modules, toneGraph } from "./tone-graph.ts";

const files = new Map<string, Blob>();
const core = createAnaeCore(toneGraph, modules);
if (!core.ok) throw new Error(core.error.message);
const renderer = createWebAudioRenderer(blob => {
  const id = crypto.randomUUID();
  files.set(id, blob);
  return id;
});
const engine = createPreviewEngine(core.value, renderer);

async function renderLaserCandidate(parameters: LaserParameters): Promise<number[]> {
  const current = await engine.readGraph(toneGraph.graphId);
  if (!current.ok) throw new Error(current.error.message);
  const plan = buildLaserOperations(parameters);
  if (!plan.ok) throw new Error(plan.error.message);
  const edit = await engine.apply({
    schemaVersion: "0.1.0",
    type: "graph.apply",
    commandId: crypto.randomUUID(),
    graphId: current.value.graphId,
    expectedRevision: current.value.revision,
    operations: plan.value,
  });
  if (!edit.ok) throw new Error(edit.error.message);
  const render = await engine.render({
    graph: edit.value,
    durationSeconds: parameters.durationSeconds,
    sampleRateHz: 48000,
    channels: 1,
  });
  if (!render.ok) throw new Error(render.error.message);
  const wav = files.get(render.value.artifact.id);
  if (wav === undefined) throw new Error("Missing rendered WAV.");
  files.delete(render.value.artifact.id);
  return Array.from(new Uint8Array(await wav.arrayBuffer()));
}

declare global {
  interface Window {
    renderLaserCandidate(parameters: LaserParameters): Promise<number[]>;
    __renderReady: boolean;
  }
}

window.renderLaserCandidate = renderLaserCandidate;
window.__renderReady = true;