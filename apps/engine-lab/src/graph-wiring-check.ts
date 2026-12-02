import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { createWebAudioRenderer } from "../../../packages/renderer-webaudio/src/index.ts";
import { createPreviewEngine } from "../../../packages/sdk/src/index.ts";
import type { GraphOperation, PreviewSession, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { modules, toneGraph } from "./example.ts";

const initial: SoundGraph = { ...toneGraph, graphId: "wiring-check", nodes: [], connections: [], output: null };
const core = createAnaeCore(initial, modules);
if (!core.ok) throw new Error(core.error.message);
const files = new Map<string, Blob>();
const engine = createPreviewEngine(core.value, createWebAudioRenderer(blob => { const id = crypto.randomUUID(); files.set(id, blob); return id; }));
const state = document.querySelector<HTMLElement>("#state")!;
const status = document.querySelector<HTMLElement>("#status")!;
let graph = initial;
let session: PreviewSession | undefined;
let counter = 0;
const request = () => ({ graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 as const });
function show() { state.textContent = `修订 ${graph.revision}，输出 ${graph.output?.nodeId}.${graph.output?.portId}，连线 ${graph.connections.map(c => `${c.from.nodeId}.${c.from.portId} → ${c.to.nodeId}.${c.to.portId}`).join("，") || "无"}`; }
async function apply(operations: [GraphOperation, ...GraphOperation[]]) {
  const result = await engine.apply({ schemaVersion: "0.1.0", type: "graph.apply", graphId: graph.graphId, expectedRevision: graph.revision, commandId: `check-${++counter}`, operations });
  if (result.ok) { graph = result.value; status.textContent = "保存成功"; } else status.textContent = `${result.error.code}: ${result.error.message}`;
  show();
}
const discovered = await engine.describeModule("anae.sine", "0.1.0");
if (!discovered.ok) throw new Error(discovered.error.message);
await apply([{ type: "node.add", node: { id: "osc", moduleId: discovered.value.id, moduleVersion: discovered.value.version, layerId: "tone", parameters: { frequency: 440 } } }, { type: "output.set", output: { nodeId: "osc", portId: "audioOut" } }]);
document.querySelector<HTMLButtonElement>("#insert")!.onclick = () => void apply([{ type: "node.add", node: { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "tone", parameters: { gain: 0.25 } } }, { type: "connection.add", connection: { id: "link", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } } }, { type: "output.set", output: { nodeId: "amp", portId: "audioOut" } }]);
document.querySelector<HTMLButtonElement>("#bad")!.onclick = () => void apply([{ type: "connection.add", connection: { id: "bad", from: { nodeId: "osc", portId: "wrong" }, to: { nodeId: "amp", portId: "audioIn" } } }]);
document.querySelector<HTMLButtonElement>("#cycle")!.onclick = () => void apply([{ type: "connection.add", connection: { id: "cycle", from: { nodeId: "amp", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } } }]);
document.querySelector<HTMLButtonElement>("#play")!.onclick = async () => { session?.stop(); const result = await engine.startPreview({ render: request(), gain: 1 }); if (result.ok) { session = result.value; status.textContent = "播放中"; } else status.textContent = result.error.code; };
document.querySelector<HTMLButtonElement>("#stop")!.onclick = () => { session?.stop(); status.textContent = "已停止"; };
document.querySelector<HTMLButtonElement>("#download")!.onclick = async () => { const result = await engine.render(request()); if (!result.ok) { status.textContent = result.error.code; return; } const blob = files.get(result.value.artifact.id)!; files.delete(result.value.artifact.id); const bytes = new DataView(await blob.arrayBuffer()); let peak = 0; for (let i = 44; i < bytes.byteLength; i += 2) peak = Math.max(peak, Math.abs(bytes.getInt16(i, true))); status.textContent = `修订 ${graph.revision}，峰值 ${peak} / 32768，帧数 ${(bytes.byteLength - 44) / 2}`; const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `wiring-rev-${graph.revision}.wav`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
