import type { GraphOperation, SoundGraph } from "../../../packages/contracts/src/index.ts";
import {
  baseNodeDefinitions, openTrialEngine, takeWav, type EditorEngine,
} from "./engine.ts";
import {
  parseFormalProject, serializeFormalProject, type FormalProject,
} from "./formal-project.ts";
import { decodeBase64 } from "./project-file.ts";
import { findSampleByAssetId, loadProjectAssets } from "./samples.ts";

const fileInput = document.querySelector<HTMLInputElement>("#file")!;
const playButton = document.querySelector<HTMLButtonElement>("#play")!;
const stopButton = document.querySelector<HTMLButtonElement>("#stop")!;
const exportButton = document.querySelector<HTMLButtonElement>("#export")!;
const saveButton = document.querySelector<HTMLButtonElement>("#save")!;
const status = document.querySelector<HTMLElement>("#status")!;
const calls = document.querySelector<HTMLElement>("#calls")!;
const host = document.querySelector<HTMLElement>("#host")!;

let project: FormalProject | undefined;
let active: EditorEngine | undefined;
let current: SoundGraph | undefined;
let session: { stop(): void } | undefined;

function say(text: string) { status.textContent = text; }
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render() {
  calls.replaceChildren();
  host.replaceChildren();
  if (!project || !current) return;
  const sampleLabels = new Map<string, string>();
  for (const [nodeId, binding] of Object.entries(project.sampleBindings)) {
    const record = binding as { name?: unknown } | null;
    if (record && typeof record.name === "string") sampleLabels.set(nodeId, record.name);
  }
  for (const node of current.nodes) {
    if (node.moduleId.startsWith("anae.subgraph.")) {
      const card = document.createElement("div");
      card.className = "node";
      const title = document.createElement("strong");
      title.textContent = `${project.nodeNames[node.id] ?? node.id} · ${node.moduleId}@${node.moduleVersion}`;
      const body = document.createElement("div");
      body.className = "muted";
      for (const parameterId of ["pitchHz", "intensity"]) {
        if (!(parameterId in node.parameters)) continue;
        const label = document.createElement("label");
        label.textContent = `${parameterId} `;
        const input = document.createElement("input");
        input.type = "number";
        input.value = String(node.parameters[parameterId]);
        input.dataset.nodeId = node.id;
        input.dataset.parameterId = parameterId;
        input.addEventListener("change", () => void changeParameter(node.id, parameterId, input));
        label.append(input);
        body.append(label, document.createTextNode(" "));
      }
      card.append(title, body);
      calls.append(card);
    } else if (node.moduleId === "anae.sample-player") {
      const row = document.createElement("div");
      row.className = "sample";
      const name = sampleLabels.get(node.id) ?? "未绑定";
      row.textContent = `${project.nodeNames[node.id] ?? node.id} · anae.sample-player · ${name} · handle ${node.parameters.sampleId ?? "—"}`;
      host.append(row);
    } else {
      const row = document.createElement("div");
      row.className = "muted";
      row.textContent = `${project.nodeNames[node.id] ?? node.id} · ${node.moduleId}`;
      host.append(row);
    }
  }
}

async function changeParameter(nodeId: string, parameterId: string, input: HTMLInputElement) {
  if (!active || !current) return;
  const value = Number(input.value);
  if (!Number.isFinite(value)) { say("参数必须是有限数值。"); return; }
  const operation: GraphOperation = { type: "parameter.set", nodeId, parameterId, value };
  const result = await active.apply({
    schemaVersion: "0.2.0", type: "graph.apply", commandId: crypto.randomUUID(),
    graphId: current.graphId, expectedRevision: current.revision, operations: [operation],
  });
  if (!result.ok) { say(`无法提交：${result.error.code} · ${result.error.message}`); return; }
  current = result.value;
  project = { ...project!, graph: result.value };
  say(`已提交 ${nodeId}.${parameterId} = ${value}，修订 ${current.revision}。`);
  render();
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = parseFormalProject(text, baseNodeDefinitions());
    if (!parsed.ok) { say(`打开失败：${parsed.error.code} · ${parsed.error.message}`); return; }
    const embedded = parsed.value.project.assets.map(asset => {
      const item = asset as { assetId: string; name: string; mimeType: string; bytes: string };
      return { assetId: item.assetId, name: item.name, mimeType: item.mimeType, bytes: decodeBase64(item.bytes) };
    });
    const loaded = await loadProjectAssets(embedded);
    if (!loaded.ok) { say(`素材打开失败：${loaded.error}`); return; }
    const bindings = new Map();
    const nodes = parsed.value.project.graph.nodes.map(node => {
      if (node.moduleId !== "anae.sample-player") return node;
      const binding = parsed.value.project.sampleBindings[node.id] as { assetId?: string } | undefined;
      const asset = binding?.assetId ? findSampleByAssetId(binding.assetId) : undefined;
      if (asset === undefined) return node;
      bindings.set(node.id, asset);
      return { ...node, parameters: { ...node.parameters, sampleId: asset.handle } };
    });
    const opened = openTrialEngine({ ...parsed.value.project.graph, nodes }, parsed.value.project.subgraphDefinitions, bindings);
    if (!opened.ok) { say(`引擎打开失败：${opened.error.code} · ${opened.error.message}`); return; }
    active = opened.value;
    const read = await active.readGraph(parsed.value.project.graph.graphId);
    if (!read.ok) { say(`读图失败：${read.error.code} · ${read.error.message}`); return; }
    project = parsed.value.project;
    current = read.value;
    say(`已打开 ${file.name}，修订 ${current.revision}。`);
    render();
  } catch (error) {
    say(`打开失败：${error instanceof Error ? error.message : String(error)}`);
  }
});

playButton.addEventListener("click", async () => {
  if (!active || !current) return;
  session?.stop();
  const result = await active.startPreview({
    render: { graph: current, durationSeconds: 0.5, sampleRateHz: 48000, channels: 2 },
    gain: 1,
  });
  if (!result.ok) { say(`试听失败：${result.error.code} · ${result.error.message}`); return; }
  session = result.value;
  say(`正在试听修订 ${current.revision}。`);
});
stopButton.addEventListener("click", () => { session?.stop(); session = undefined; say("已停止。"); });

exportButton.addEventListener("click", async () => {
  if (!active || !current) return;
  const result = await active.render({
    graph: current,
    durationSeconds: 0.5, sampleRateHz: 48000, channels: 2,
  });
  if (!result.ok) { say(`导出失败：${result.error.code} · ${result.error.message}`); return; }
  const wav = takeWav(result.value.artifact.id);
  if (wav === undefined) { say("找不到导出文件。"); return; }
  download(wav, `${current.graphId}-48k.wav`);
  say(`已导出 48 kHz／双声道 WAV。`);
});

saveButton.addEventListener("click", () => {
  if (!project || !current) return;
  const next: FormalProject = { ...project, graph: current };
  download(new Blob([serializeFormalProject(next)], { type: "application/json" }), `${current.graphId}-pilot-v4.soundgraph.json`);
  say(`已另存 v4，修订 ${current.revision}。`);
});