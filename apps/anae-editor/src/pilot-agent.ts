import type { Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import { openEngine, previewEngineFor, takeWav, type EditorEngine } from "./engine.ts";
import { DRAFT_INSTRUCTION, buildDraftFromProposal, mockToolCallsFor } from "./agent-draft.ts";

/**
 * Local M4-02 sample: an external reply (built-in mock or the local test
 * service) is validated against the tool whitelist, turned into a draft on a
 * copy, and rendered twice with the real Web Audio path. No editor entry.
 */

const buildButton = document.querySelector<HTMLButtonElement>("#build")!;
const buildBadButton = document.querySelector<HTMLButtonElement>("#build-bad")!;
const exportOriginalButton = document.querySelector<HTMLButtonElement>("#export-original")!;
const exportDraftButton = document.querySelector<HTMLButtonElement>("#export-draft")!;
const apiBaseInput = document.querySelector<HTMLInputElement>("#api-base")!;
const status = document.querySelector<HTMLElement>("#status")!;
const instructionNode = document.querySelector<HTMLElement>("#instruction")!;
const callsNode = document.querySelector<HTMLElement>("#calls")!;
const sourceNode = document.querySelector<HTMLElement>("#source")!;
const draftNode = document.querySelector<HTMLElement>("#draft")!;
const metricsNode = document.querySelector<HTMLElement>("#metrics")!;

function say(text: string) { status.textContent = text; }

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const baseGraph: SoundGraph = {
  schemaVersion: "0.2.0",
  graphId: "agent-draft",
  revision: 0,
  seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } }],
  connections: [],
  timeline: [],
  output: { nodeId: "osc", portId: "audioOut" },
};

const engine: EditorEngine = valueOf(openEngine(baseGraph));
let originalBlob: Blob | undefined;
let draftBlob: Blob | undefined;

function describeGraph(graph: SoundGraph): string {
  return JSON.stringify({
    graphId: graph.graphId,
    revision: graph.revision,
    nodes: graph.nodes.map(node => ({ id: node.id, moduleId: node.moduleId, parameters: node.parameters })),
    connections: graph.connections,
    output: graph.output,
  }, null, 2);
}

async function renderWav(target: EditorEngine, graph: SoundGraph, durationSeconds = 0.5): Promise<Blob> {
  const rendered = await target.render({ graph, durationSeconds, sampleRateHz: 48000, channels: 2 });
  const result = valueOf(rendered);
  const wav = takeWav(result.artifact.id);
  if (wav === undefined) throw new Error("渲染器没有返回 WAV。");
  return wav;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface WavMetrics {
  readonly bytes: number;
  readonly sampleRate: number;
  readonly channels: number;
  readonly frames: number;
  readonly durationSeconds: number;
  readonly peak: number;
}

async function measure(blob: Blob): Promise<WavMetrics> {
  const buffer = await blob.arrayBuffer();
  const view = new DataView(buffer);
  const sampleRate = view.getUint32(24, true);
  const channels = view.getUint16(22, true);
  const bits = view.getUint16(34, true);
  let dataOffset = -1;
  for (let offset = 12; offset + 8 <= view.byteLength; offset += 1) {
    const tag = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    if (tag === "data") { dataOffset = offset + 8; break; }
  }
  if (dataOffset < 0) throw new Error("WAV 没有 data 块。");
  const dataSize = view.getUint32(dataOffset - 4, true);
  const frameBytes = channels * (bits / 8);
  let peak = 0;
  for (let offset = dataOffset; offset + 1 < dataOffset + dataSize; offset += 2) {
    peak = Math.max(peak, Math.abs(view.getInt16(offset, true)));
  }
  const frames = frameBytes === 0 ? 0 : dataSize / frameBytes;
  return { bytes: buffer.byteLength, sampleRate, channels, frames, durationSeconds: frames / sampleRate, peak };
}

interface Suggestion {
  readonly source: "mock" | "api";
  readonly provider: string;
  readonly model: string;
  readonly tools: readonly AgentToolCall[];
  readonly taskId?: string;
  readonly latencyMs?: number;
}

async function suggestionFrom(source: SoundGraph): Promise<Suggestion> {
  const apiBase = apiBaseInput.value.trim();
  if (apiBase.length === 0) {
    const tools = valueOf(mockToolCallsFor(DRAFT_INSTRUCTION, source));
    return { source: "mock", provider: "built-in", model: "local-mock", tools };
  }
  const modules = [...new Set(source.nodes.map(node => `${node.moduleId}@${node.moduleVersion}`))];
  const response = await fetch(`${apiBase.replace(/\/+$/, "")}/agent/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      graphId: source.graphId,
      expectedRevision: source.revision,
      instruction: DRAFT_INSTRUCTION,
      graph: { graphId: source.graphId, revision: source.revision, nodeCount: source.nodes.length, modules, output: source.output },
    }),
  });
  if (response.status !== 202) {
    const detail = await response.text();
    throw new Error(`后端拒绝任务：HTTP ${response.status} ${detail}`);
  }
  const accepted = await response.json() as { taskId: string };
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const snapshotResponse = await fetch(`${apiBase.replace(/\/+$/, "")}/agent/tasks/${encodeURIComponent(accepted.taskId)}`);
    const snapshot = await snapshotResponse.json() as {
      terminal: boolean;
      status: string;
      error?: { code: string; message: string };
      result?: { tools: AgentToolCall[]; model: string; latencyMs: number };
    };
    if (snapshot.terminal) {
      if (snapshot.status !== "succeeded" || snapshot.result === undefined) {
        throw new Error(`后端任务结束于 ${snapshot.status}：${snapshot.error?.code ?? "UNKNOWN"} ${snapshot.error?.message ?? ""}`);
      }
      return {
        source: "api", provider: "local-service", model: snapshot.result.model,
        tools: snapshot.result.tools, taskId: accepted.taskId, latencyMs: snapshot.result.latencyMs,
      };
    }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  throw new Error("等待后端任务超时。");
}

async function build() {
  buildButton.disabled = true;
  buildBadButton.disabled = true;
  try {
    say("正在获取建议并生成草稿…");
    const source = valueOf(await engine.readGraph("agent-draft"));
    instructionNode.textContent = DRAFT_INSTRUCTION;
    const suggestion = await suggestionFrom(source);
    callsNode.textContent = JSON.stringify({
      source: suggestion.source,
      provider: suggestion.provider,
      model: suggestion.model,
      taskId: suggestion.taskId,
      latencyMs: suggestion.latencyMs,
      tools: suggestion.tools,
    }, null, 2);
    sourceNode.textContent = describeGraph(source);

    const built = valueOf(await buildDraftFromProposal(engine, "agent-draft", { tools: suggestion.tools }));
    draftNode.textContent = describeGraph(built.draft);
    const draftEngine = valueOf(previewEngineFor(built.draft));
    originalBlob = await renderWav(engine, source);
    draftBlob = await renderWav(draftEngine, built.draft);
    const originalMetrics = await measure(originalBlob);
    const draftMetrics = await measure(draftBlob);
    const after = valueOf(await engine.readGraph("agent-draft"));
    const sourceUnchanged = JSON.stringify(after) === JSON.stringify(source);
    metricsNode.textContent = JSON.stringify({
      original: originalMetrics,
      draft: draftMetrics,
      sameDuration: originalMetrics.frames === draftMetrics.frames,
      draftIsQuieter: draftMetrics.peak < originalMetrics.peak,
      sourceUnchanged,
      sourceRevisionAfter: after.revision,
      draftRevision: built.draft.revision,
    }, null, 2);
    (window as unknown as Record<string, unknown>).__agentDraft = {
      instruction: DRAFT_INSTRUCTION,
      source: suggestion.source,
      provider: suggestion.provider,
      model: suggestion.model,
      taskId: suggestion.taskId,
      tools: suggestion.tools,
      summary: built.summary,
      sourceGraph: source,
      draft: built.draft,
      after,
      sourceUnchanged,
      originalMetrics,
      draftMetrics,
      operations: built.operations,
    };
    (window as unknown as Record<string, unknown>).__agentDraftError = undefined;
    say(sourceUnchanged
      ? `草稿已生成（来源 ${suggestion.source}）：${built.summary}。原工程未变，修订 ${after.revision}。`
      : "警告：原工程在生成草稿后发生了变化。");
  } catch (error) {
    say(`生成草稿失败：${error instanceof Error ? error.message : String(error)}`);
    (window as unknown as Record<string, unknown>).__agentDraftError = String(error);
  } finally {
    buildButton.disabled = false;
    buildBadButton.disabled = false;
  }
}

async function buildWithUnknownTool() {
  try {
    const result = await buildDraftFromProposal(engine, "agent-draft", { tools: [{ tool: "delete-everything" }] });
    if (result.ok) {
      say("未知工具被接受了，这是错误。");
      return;
    }
    const after = valueOf(await engine.readGraph("agent-draft"));
    (window as unknown as Record<string, unknown>).__agentDraftRejected = {
      error: result.error,
      revisionAfter: after.revision,
      nodesAfter: after.nodes.length,
    };
    callsNode.textContent = JSON.stringify({ rejectedProposal: { tools: [{ tool: "delete-everything" }] }, error: result.error }, null, 2);
    say(`已拒绝未知工具：${result.error.code} · ${result.error.message}。工程未变，修订 ${after.revision}。`);
  } catch (error) {
    say(`拒绝演示失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

buildButton.addEventListener("click", () => { void build(); });
buildBadButton.addEventListener("click", () => { void buildWithUnknownTool(); });
exportOriginalButton.addEventListener("click", () => {
  if (originalBlob === undefined) { say("先生成草稿。"); return; }
  download(originalBlob, "agent-original-48k.wav");
  say("已导出原图 WAV。");
});
exportDraftButton.addEventListener("click", () => {
  if (draftBlob === undefined) { say("先生成草稿。"); return; }
  download(draftBlob, "agent-draft-48k.wav");
  say("已导出草稿 WAV。");
});

const query = new URLSearchParams(location.search);
if (query.get("api") !== null) apiBaseInput.value = query.get("api") ?? "";
say("点击「生成草稿并渲染对照」。");