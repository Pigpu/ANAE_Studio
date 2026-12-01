<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import type { Endpoint, GraphOperation, NodeDefinition, NodeInstance, PreviewSession, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { analyzeDuration, engine, openEngine, takeWav } from "./engine.ts";
import { layoutForGraph, parseProject, serializeProject } from "./project-file.ts";
import { decodeMonoPcm16Wav, encodeMonoMp3, type AudioFormat, type Mp3Bitrate, type WavSampleRate } from "./audio-export.ts";
import { panAt, screenToWorld, zoomAt, type Point, type ViewState } from "./canvas-interaction.ts";
import { hiddenMixerPortIds, mixerInputCount, mixerMaxInputs, nextMixerInputCount } from "./mixer-inputs.ts";
import { groupModules, moduleHint, moduleIdPrefix, moduleName } from "./module-palette.ts";
import { diffGraphs, type HistoryEntry, type LayoutSnapshot } from "./history.ts";

type WireDrag = { from: Endpoint; point: Point };
type NodeDrag = { id: string; offset: Point; beforePositions: LayoutSnapshot };
const graph = ref<SoundGraph>();
const graphId = ref('anae-editor');
const modules = ref<readonly NodeDefinition[]>([]);
const positions = ref<Record<string, Point>>({ osc: { x: 45, y: 110 }, '$output': { x: 1010, y: 110 } });
const pendingModule = ref<string>();
const message = ref("从模块列表拖到画布，或点击模块后点击画布放置。");
const canvas = ref<HTMLElement>();
const viewport = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const exportOpen = ref(false);
const audioExportOpen = ref(false);
const audioFormat = ref<AudioFormat>('wav');
const audioSampleRate = ref<WavSampleRate>(48000);
const audioBitrate = ref<Mp3Bitrate>(128);
const exporting = ref(false);
const exportStatus = ref('');
const durationMode = ref<'auto' | 'manual' | 'error'>('manual');
const autoDuration = ref<number>();
const exportDuration = ref(0.5);
const durationError = ref('');
const exportSnapshot = ref<SoundGraph>();
const exportRevision = ref<number>();
const pan = ref<Point>({ x: 0, y: 0 });
const zoom = ref(1);
const gridSize = 20;
const viewState = computed<ViewState>(() => ({ pan: pan.value, zoom: zoom.value }));
const canvasTransform = computed(() => `translate(${pan.value.x}px, ${pan.value.y}px) scale(${zoom.value})`);
const canvasBackground = computed(() => ({
  backgroundSize: `${gridSize * zoom.value}px ${gridSize * zoom.value}px`,
  backgroundPosition: `${pan.value.x}px ${pan.value.y}px`,
}));
const zoomLabel = computed(() => `${Math.round(zoom.value * 100)}%`);
const panning = ref<{ pointerId: number; start: Point; origin: Point }>();
const drafts = ref<Record<string, number>>({});
const draftVersions = new Map<string, number>();
function setDraft(key: string, value: number) {
  drafts.value[key] = value;
  const version = (draftVersions.get(key) ?? 0) + 1;
  draftVersions.set(key, version);
  return version;
}
function sliderInput(event: Event, nodeId: string, paramId: string) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) setDraft(`${nodeId}:${paramId}`, value);
}
function displayed(nodeId: string, paramId: string, saved: number | undefined) {
  return drafts.value[`${nodeId}:${paramId}`] ?? saved;
}
function beginPan(event: PointerEvent) {
  if (event.button !== 2) return;
  event.preventDefault();
  cancel();
  panning.value = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: { ...pan.value } };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function stopPan() { panning.value = undefined; }

const wireDrag = ref<WireDrag>();
const nodeDrag = ref<NodeDrag>();
const playing = ref(false);
const errors = ref<Record<string, string>>({});
let session: PreviewSession | undefined;
let controller: AbortController | undefined;
let playGeneration = 0;
let queue: Promise<void> = Promise.resolve();
const undoStack = ref<HistoryEntry[]>([]);
const redoStack = ref<HistoryEntry[]>([]);
const snapshotPositions = (): LayoutSnapshot => Object.fromEntries(Object.entries(positions.value).map(([id, point]) => [id, { ...point }]));
const restorePositions = (snapshot: LayoutSnapshot) => { positions.value = Object.fromEntries(Object.entries(snapshot).map(([id, point]) => [id, { ...point }])); };
const samePositions = (left: LayoutSnapshot, right: LayoutSnapshot) => JSON.stringify(left) === JSON.stringify(right);
const request = () => ({ graph: graph.value!, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 as const });
const defFor = (id: string, version: string) => modules.value.find(m => m.id === id && m.version === version);
const inputCount = (node: NodeInstance) => node.moduleId === 'anae.mixer' ? mixerInputCount(node.parameters) : 0;
const mixerCardHeight = (node: NodeInstance) => Math.max(155, 70 + inputCount(node) * 22 + 34);
const layerLocked = (node: NodeInstance) => graph.value?.layers.some(layer => layer.id === node.layerId && layer.locked) ?? false;
async function toggleNodeLock(node: NodeInstance) {
  const name = label(node.id);
  const locked = node.locked === true;
  const ok = await apply([{ type: 'node.lock.set', nodeId: node.id, locked: !locked }]);
  if (ok) {
    redoStack.value = [];
    message.value = `${name} 已${locked ? '解锁' : '锁定'}。`;
  }
}
function nodeInputs(node: NodeInstance) {
  const def = defFor(node.moduleId, node.moduleVersion);
  if (!def) return [];
  return node.moduleId === 'anae.mixer' ? def.inputs.slice(0, inputCount(node)) : def.inputs;
}
function nodeParameters(node: NodeInstance) {
  const def = defFor(node.moduleId, node.moduleVersion);
  return def ? def.parameters.filter(parameter => node.moduleId !== 'anae.mixer' || parameter.id !== 'inputs') : [];
}
function parameterLabel(node: NodeInstance, parameterId: string) {
  if (parameterId === 'frequency') {
    if (node.moduleId === 'anae.bandpass' || node.moduleId === 'anae.notch') return '中心频率';
    if (node.moduleId === 'anae.lowpass' || node.moduleId === 'anae.highpass') return '截止频率';
    return '频率';
  }
  if (parameterId === 'resonance') return '共振量';
  if (parameterId === 'q') return 'Q';
  if (parameterId === 'gain') return '增益';
  return parameterId;
}
const moduleGroups = computed(() => groupModules(modules.value));
function label(id: string) {
  if (id === '$output') return '输出';
  const node = graph.value?.nodes.find(n => n.id === id); if (!node) return id;
  const siblings = graph.value!.nodes.filter(n => n.moduleId === node.moduleId);
  const base = moduleName(node.moduleId);
  return `${base} ${siblings.findIndex(n => n.id === id) + 1}`;
}
const coords = (id: string, side: 'in' | 'out', portId?: string): Point => {
  const p = positions.value[id] ?? { x: 20, y: 20 };
  if (side === 'out') return { x: p.x + 220, y: p.y + 80 };
  const node = graph.value?.nodes.find(n => n.id === id);
  const def = node ? defFor(node.moduleId, node.moduleVersion) : undefined;
  const index = node?.moduleId === 'anae.mixer' ? Math.max(0, def?.inputs.findIndex(port => port.id === portId) ?? 0) : 0;
  return { x: p.x, y: p.y + 80 + index * 22 };
};
const path = (a: Point, b: Point) => { const dx = Math.max(50, Math.abs(b.x - a.x) * 0.45); return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`; };
const connections = computed(() => graph.value?.connections ?? []);
const connectionSummary = computed(() => [...connections.value.map(c => ({ id: c.id, text: `${label(c.from.nodeId)} → ${label(c.to.nodeId)}` })), ...(graph.value?.output ? [{ id: '$output', text: `${label(graph.value.output.nodeId)} → 输出` }] : [])]);
async function refresh() { const result = await engine.readGraph(graphId.value); if (result.ok) graph.value = result.value; }
function apply(operations: [GraphOperation, ...GraphOperation[]]): Promise<boolean> {
  let success = false;
  const payload = JSON.parse(JSON.stringify(operations)) as [GraphOperation, ...GraphOperation[]];
  const task = queue.then(async () => {
    if (!graph.value) return;
    const result = await engine.apply({ schemaVersion: '0.2.0', type: 'graph.apply', commandId: crypto.randomUUID(), graphId: graph.value.graphId, expectedRevision: graph.value.revision, operations: payload });
    if (result.ok) { await refresh(); success = true; message.value = '修改已保存。'; }
    else message.value = `无法保存：${result.error.code} · ${result.error.message}`;
  }).catch(() => { message.value = '保存失败，请重试。'; });
  queue = task; return task.then(() => success);
}
async function commit(operations: [GraphOperation, ...GraphOperation[]], label: string, afterApply?: () => void): Promise<boolean> {
  const before = graph.value ? JSON.parse(JSON.stringify(graph.value)) as SoundGraph : undefined;
  const positionsBefore = snapshotPositions();
  const ok = await apply(operations);
  if (!ok || !before) return ok;
  afterApply?.();
  const afterGraph = graph.value;
  if (!afterGraph) return ok;
  const diff = diffGraphs(before, afterGraph, modules.value);
  if (diff.undo.length === 0 && diff.redo.length === 0) return ok;
  undoStack.value.push({ ...diff, positionsBefore, positionsAfter: snapshotPositions(), label });
  redoStack.value = [];
  return ok;
}
function recordLayout(before: LayoutSnapshot, label: string) {
  const after = snapshotPositions();
  if (samePositions(before, after)) return;
  undoStack.value.push({ undo: [], redo: [], positionsBefore: before, positionsAfter: after, label });
  redoStack.value = [];
}
async function undo() {
  const entry = undoStack.value.pop();
  if (!entry) { message.value = '没有可撤销的修改。'; return; }
  if (entry.undo.length > 0) {
    const ok = await apply(entry.undo as [GraphOperation, ...GraphOperation[]]);
    if (!ok) { undoStack.value.push(entry); return; }
  }
  restorePositions(entry.positionsBefore);
  redoStack.value.push(entry);
  message.value = `已撤销：${entry.label}。`;
}
async function redo() {
  const entry = redoStack.value.pop();
  if (!entry) { message.value = '没有可重做的修改。'; return; }
  if (entry.redo.length > 0) {
    const ok = await apply(entry.redo as [GraphOperation, ...GraphOperation[]]);
    if (!ok) { redoStack.value.push(entry); return; }
  }
  restorePositions(entry.positionsAfter);
  undoStack.value.push(entry);
  message.value = `已重做：${entry.label}。`;
}
function onKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.repeat) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
  const key = event.key.toLowerCase();
  if (key === 'z' && !event.shiftKey) { event.preventDefault(); void undo(); }
  else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); void redo(); }
}
function viewportOrigin() {
  const element = viewport.value!;
  const rect = element.getBoundingClientRect();
  return { left: rect.left + element.clientLeft, top: rect.top + element.clientTop };
}
function isBlankCanvasTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('article.node, button, .wire-hit, .connection-list') === null;
}
function canvasPoint(event: { clientX: number; clientY: number }): Point {
  return screenToWorld({ x: event.clientX, y: event.clientY }, viewportOrigin(), viewState.value);
}
function onWheel(event: WheelEvent) {
  if (event.deltaY === 0) return;
  const next = zoomAt(
    viewState.value,
    { x: event.clientX, y: event.clientY },
    viewportOrigin(),
    zoom.value * (event.deltaY < 0 ? 1.1 : 1 / 1.1),
  );
  pan.value = next.pan;
  zoom.value = next.zoom;
}
async function addModule(moduleId: string, point: Point) {
  const def = modules.value.find(m => m.id === moduleId); if (!def) return;
  const id = `${moduleIdPrefix(def.id)}-${crypto.randomUUID()}`;
  positions.value[id] = { x: point.x - 110, y: point.y - 40 };
  const ok = await commit([{ type: 'node.add', node: { id, moduleId: def.id, moduleVersion: def.version, layerId: 'main', parameters: Object.fromEntries(def.parameters.map(p => [p.id, p.default])) } }], `添加${moduleName(def.id)}`);
  if (ok) message.value = `${label(id)} 已添加，拖动标题可移动节点。`;
  else delete positions.value[id];
}
async function removeNode(id: string) {
  const name = label(id);
  const ok = await commit([{ type: 'node.remove', nodeId: id }], `删除${name}`, () => {
    delete positions.value[id];
    const prefix = `${id}:`;
    for (const key of Object.keys(drafts.value)) if (key.startsWith(prefix)) { delete drafts.value[key]; draftVersions.delete(key); }
    for (const key of Object.keys(errors.value)) if (key.startsWith(prefix)) delete errors.value[key];
  });
  if (!ok) return;
  message.value = `${name} 已删除，相关连线一并移除。`;
}
async function addMixerInput(id: string) {
  const node = graph.value?.nodes.find(n => n.id === id);
  if (!node || node.moduleId !== 'anae.mixer') return;
  const count = mixerInputCount(node.parameters);
  const next = nextMixerInputCount(count, 1);
  if (next === count) return;
  const ok = await commit([{ type: 'parameter.set', nodeId: id, parameterId: 'inputs', value: next }], `调整${label(id)}输入数`);
  if (ok) message.value = `${label(id)} 现在有 ${next} 路输入。`;
}
async function removeMixerInput(id: string) {
  const node = graph.value?.nodes.find(n => n.id === id);
  if (!node || node.moduleId !== 'anae.mixer') return;
  const count = mixerInputCount(node.parameters);
  const next = nextMixerInputCount(count, -1);
  if (next === count) return;
  const def = defFor(node.moduleId, node.moduleVersion);
  if (!def) return;
  const hidden = new Set(hiddenMixerPortIds(def.inputs, next));
  const removals: GraphOperation[] = connections.value
    .filter(connection => connection.to.nodeId === id && hidden.has(connection.to.portId))
    .map(connection => ({ type: 'connection.remove', connectionId: connection.id }));
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'parameter.set', nodeId: id, parameterId: 'inputs', value: next },
    ...removals,
  ];
  const ok = await commit(operations, `缩减${label(id)}输入数`);
  if (ok) message.value = `${label(id)} 现在有 ${next} 路输入${removals.length > 0 ? `，已移除 ${removals.length} 条连线` : ''}。`;
}
function dropModule(event: DragEvent) { event.preventDefault(); const id = event.dataTransfer?.getData('text/plain'); if (id && isBlankCanvasTarget(event.target)) void addModule(id, canvasPoint(event)); pendingModule.value = undefined; }
function placeModule(event: MouseEvent) { if (!pendingModule.value || !isBlankCanvasTarget(event.target)) return; const id = pendingModule.value; pendingModule.value = undefined; void addModule(id, canvasPoint(event)); }
function beginNode(event: PointerEvent, id: string) { if (event.button !== 0) return; event.preventDefault(); const p = canvasPoint(event); const pos = positions.value[id]!; nodeDrag.value = { id, offset: { x: p.x - pos.x, y: p.y - pos.y }, beforePositions: snapshotPositions() }; }
function beginWire(event: PointerEvent, nodeId: string, portId: string) { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); wireDrag.value = { from: { nodeId, portId }, point: coords(nodeId, 'out', portId) }; message.value = '拖到输入端口，松开空白处可取消。'; }
function move(event: PointerEvent) {
  if (panning.value?.pointerId === event.pointerId) {
    pan.value = panAt(panning.value.origin, panning.value.start, { x: event.clientX, y: event.clientY });
    return;
  }
  if (!canvas.value) return; const p = canvasPoint(event);
  if (nodeDrag.value) positions.value[nodeDrag.value.id] = { x: p.x - nodeDrag.value.offset.x, y: p.y - nodeDrag.value.offset.y };
  if (wireDrag.value) wireDrag.value.point = p;
}
async function end(event: PointerEvent) {
  if (panning.value?.pointerId === event.pointerId) { stopPan(); return; }
  const drag = nodeDrag.value;
  nodeDrag.value = undefined;
  if (drag) recordLayout(drag.beforePositions, `移动${label(drag.id)}`);
  const origin = wireDrag.value?.from; if (!origin) return;
  const from = { nodeId: origin.nodeId, portId: origin.portId }; wireDrag.value = undefined;
  const el = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-input-node]');
  if (!el) { message.value = '已取消接线，工程没有改变。'; return; }
  const nodeId = el.dataset.inputNode!; const portId = el.dataset.inputPort!;
  if (nodeId === '$output') { await commit([{ type: 'output.set', output: from }], '连接输出'); return; }
  const old = connections.value.filter(c => c.to.nodeId === nodeId && c.to.portId === portId);
  const ops: GraphOperation[] = old.map(c => ({ type: 'connection.remove', connectionId: c.id }));
  ops.push({ type: 'connection.add', connection: { id: crypto.randomUUID(), from, to: { nodeId, portId } } });
  await commit(ops as [GraphOperation, ...GraphOperation[]], '接线');
}
function disconnect(id: string) { return id === '$output' ? commit([{ type: 'output.set', output: null }], '断开输出') : commit([{ type: 'connection.remove', connectionId: id }], '拆线'); }
async function parameter(event: Event, nodeId: string, paramId: string, definition: NodeDefinition['parameters'][number]) {
  const input = event.target as HTMLInputElement; const text = input.value.trim(); const value = Number(text); const key = `${nodeId}:${paramId}`;
  const saved = () => graph.value?.nodes.find(n => n.id === nodeId)?.parameters[paramId];
  if (!text || !Number.isFinite(value) || value < definition.minimum || value > definition.maximum) {
    draftVersions.set(key, (draftVersions.get(key) ?? 0) + 1); delete drafts.value[key];
    errors.value[key] = `请输入 ${definition.minimum}–${definition.maximum} 的数值。`; input.value = String(saved() ?? ''); return;
  }
  delete errors.value[key];
  const version = setDraft(key, value);
  const ok = await commit([{ type: 'parameter.set', nodeId, parameterId: paramId, value }], `调整${label(nodeId)}${paramId === 'frequency' ? '频率' : '增益'}`);
  if (draftVersions.get(key) !== version) return;
  delete drafts.value[key];
  if (!ok) errors.value[key] = '保存失败，已恢复保存的值。';
  input.value = String(saved() ?? '');
}

function renderError(text: string) {
  const exact = /^Connect exactly one audio source to (.+)\.(?:audioIn|in[1-8])\.$/.exec(text);
  if (exact) return `请将一个声音输出连接到${label(exact[1]!)}的输入端口。`;
  const hidden = /^Mixer input (.+)\.(in[1-8]) is outside the active input count\.$/.exec(text);
  if (hidden) return `${label(hidden[1]!)}的 ${hidden[2]} 未启用，请先增加输入路数。`;
  const any = /^Connect at least one audio source to (.+)\.$/.exec(text);
  return any ? `请至少将一个声音输出连接到${label(any[1]!)}。` : text;
}
function stop() { ++playGeneration; controller?.abort(); controller = undefined; session?.stop(); session = undefined; playing.value = false; message.value = '试听已停止。'; }
async function play() {
  if (!graph.value) return; stop(); const run = playGeneration; const abort = new AbortController(); controller = abort; playing.value = true;
  await queue; if (abort.signal.aborted) return;
  const result = await engine.startPreview({ render: request(), gain: 1 }, abort.signal);
  if (run !== playGeneration) { if (result.ok) result.value.stop(); return; }
  if (!result.ok) { playing.value = false; controller = undefined; message.value = `无法试听：${renderError(result.error.message)}`; return; }
  session = result.value; message.value = '正在试听当前工程。';
  void result.value.finished.then(() => { if (run === playGeneration) { playing.value = false; session = undefined; controller = undefined; message.value = '试听已结束。'; } });
}
function refreshAudioAnalysis(resetManual: boolean) {
  if (!graph.value) return;
  const wasManual = durationMode.value === 'manual';
  exportSnapshot.value = JSON.parse(JSON.stringify(graph.value)) as SoundGraph;
  exportRevision.value = graph.value.revision;
  const analysis = analyzeDuration(exportSnapshot.value);
  autoDuration.value = undefined;
  durationError.value = '';
  if (!analysis.ok) {
    durationMode.value = 'error';
    durationError.value = analysis.error.message;
    return;
  }
  if (analysis.value.kind === 'continuous') {
    durationMode.value = 'manual';
    if (resetManual || !wasManual) exportDuration.value = 0.5;
    return;
  }
  const seconds = analysis.value.seconds;
  autoDuration.value = seconds;
  exportDuration.value = seconds;
  if (seconds < 0.08 || seconds > 2) {
    durationMode.value = 'error';
    durationError.value = `自动时长 ${seconds.toFixed(3)} 秒，超出 0.08–2 秒的导出范围。`;
    return;
  }
  durationMode.value = 'auto';
}
function openAudioExport() {
  if (!graph.value) return;
  audioExportOpen.value = true;
  exportOpen.value = false;
  exportStatus.value = '';
  refreshAudioAnalysis(true);
}
async function exportAudio() {
  if (exporting.value) return;
  const duration = durationMode.value === 'auto' ? autoDuration.value
    : durationMode.value === 'manual' ? Number(exportDuration.value) : undefined;
  if (duration === undefined || !Number.isFinite(duration) || duration < 0.08 || duration > 2) {
    exportStatus.value = durationMode.value === 'error'
      ? `无法导出：${durationError.value}`
      : '请填写 0.08–2 秒的导出时长。';
    return;
  }
  const snapshot = exportSnapshot.value;
  if (!snapshot) {
    exportStatus.value = '无法导出：没有已提交的工程快照。';
    return;
  }
  exporting.value = true;
  exportStatus.value = '正在渲染当前修订…';
  try {
    await queue;
    const format = audioFormat.value;
    const rate = audioSampleRate.value;
    const result = await engine.render({ graph: snapshot, durationSeconds: duration, sampleRateHz: rate, channels: 1 });
    if (!result.ok) {
      exportStatus.value = `无法导出：${renderError(result.error.message)}`;
      message.value = exportStatus.value;
      return;
    }
    const wav = takeWav(result.value.artifact.id);
    if (!wav) {
      exportStatus.value = '未找到渲染文件。';
      return;
    }
    let blob = wav;
    let extension = 'wav';
    if (format === 'mp3') {
      exportStatus.value = '正在编码 MP3…';
      const pcm = decodeMonoPcm16Wav(await wav.arrayBuffer());
      blob = await encodeMonoMp3(pcm, rate, audioBitrate.value);
      extension = 'mp3';
    }
    downloadBlob(blob, `anae-revision-${result.value.revision}.${extension}`);
    exportStatus.value = format === 'wav'
      ? `已导出修订 ${result.value.revision} 的 WAV · ${rate / 1000} kHz · 16 位单声道。`
      : `已导出修订 ${result.value.revision} 的 MP3 · ${audioBitrate.value} kbps。`;
    message.value = exportStatus.value;
  } catch (error) {
    exportStatus.value = `导出失败：${error instanceof Error ? error.message : String(error)}`;
    message.value = exportStatus.value;
  } finally {
    exporting.value = false;
  }
}
function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function saveProject() {
  if (!graph.value) return;
  const text = serializeProject(graph.value, positions.value);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${graph.value.graphId}-revision-${graph.value.revision}.soundgraph`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  exportOpen.value = false;
  message.value = `已保存 ${anchor.download}。`;
}
function chooseFile() { fileInput.value?.click(); }
async function openFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let text: string;
  try {
    text = await file.text();
  } catch {
    message.value = '无法读取工程文件。';
    return;
  }
  const parsed = parseProject(text, modules.value);
  if (!parsed.ok) {
    message.value = `无法打开：${parsed.error}`;
    return;
  }
  const opened = openEngine(parsed.project.graph);
  if (!opened.ok) {
    message.value = `无法打开：${opened.error.code} · ${opened.error.message}`;
    return;
  }
  stop();
  graphId.value = parsed.project.graph.graphId;
  await refresh();
  positions.value = layoutForGraph(parsed.project.graph, parsed.project.layout);
  undoStack.value = [];
  redoStack.value = [];
  pendingModule.value = undefined;
  cancel();
  exportOpen.value = false;
  message.value = `已打开 ${file.name}，修订 ${graph.value?.revision ?? '—'}。`;
}
function closeExport(event: PointerEvent) {
  const target = event.target as Element | null;
  if (exportOpen.value && !target?.closest('.export-menu')) exportOpen.value = false;
}
function cancel() { stopPan(); nodeDrag.value = undefined; if (wireDrag.value) { wireDrag.value = undefined; message.value = '已取消接线，工程没有改变。'; } }
watch(() => graph.value?.revision, () => {
  if (audioExportOpen.value && !exporting.value) refreshAudioAnalysis(false);
});
onMounted(async () => { const list = await engine.listModules(); if (list.ok) modules.value = list.value; await refresh(); window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cancel); window.addEventListener('keydown', onKeydown); window.addEventListener('pointerdown', closeExport); });
onBeforeUnmount(() => { stop(); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', onKeydown); window.removeEventListener('pointerdown', closeExport); });
</script>
<template>
<div class="app">
  <header><div><div class="eyebrow">ANAE / AUDIO EDITOR</div><h1>声音画布</h1><p>添加模块，拖动节点并连接声音。</p></div><div class="actions"><span class="revision">修订 {{ graph?.revision ?? '—' }}</span><button class="play" @click="play">▶ 试听</button><button @click="stop" :disabled="!playing">停止</button><button class="open-button" @click="chooseFile">打开</button><div class="export-menu"><button class="export-toggle" :aria-expanded="exportOpen" aria-haspopup="menu" @click="exportOpen = !exportOpen">导出</button><div v-if="exportOpen" class="export-popover" role="menu"><button type="button" role="menuitem" @click="saveProject">导出 SoundGraph</button><button type="button" role="menuitem" @click="openAudioExport">导出音频文件</button><button type="button" role="menuitem" disabled>导出 DAW · FL Studio（待实现）</button></div></div><input ref="fileInput" class="open-input" type="file" accept=".soundgraph,application/json" @change="openFile"></div></header>
  <main><aside><div class="section-label">模块列表</div><h2>添加模块</h2><p>拖到画布，或点击模块后点击空白处。</p><div v-for="group in moduleGroups" :key="group.title" class="module-group"><h3>{{ group.title }}</h3><button v-for="m in group.modules" :key="m.id" class="module" draggable="true" @dragstart="e => e.dataTransfer?.setData('text/plain', m.id)" @click="pendingModule = m.id; message = '点击画布空白处放置模块。'"><span class="module-icon">＋</span><span><strong>{{ moduleName(m.id) }}</strong><small>{{ moduleHint(m.id) }}</small></span></button></div><div class="tip"><b>操作提示</b><p>按住右键拖动画布；滚轮以鼠标位置为中心缩放。拖动标题移动节点，拖动圆点连接端口。点击连线或下方按钮可以拆线。Ctrl+Z 撤销，Ctrl+Y 重做；焦点在输入框时使用系统撤销。</p></div></aside>
  <section class="workspace"><div class="workspace-head"><div><div class="section-label">PATCH / 01</div><h2>声音路径</h2></div><span class="badge" :class="{ warning: !graph?.output }">{{ graph?.output ? '输出已选择' : '输出未连接' }} · {{ zoomLabel }}</span></div>
  <div ref="viewport" class="canvas-scroll" :class="{ panning }" :style="canvasBackground" @pointerdown="beginPan" @contextmenu.prevent @wheel.prevent="onWheel" @lostpointercapture="stopPan" @dragover.prevent @drop="dropModule" @click="placeModule"><div ref="canvas" class="canvas" :style="{ transform: canvasTransform }"><svg class="wires" width="100%" height="100%"><g v-for="c in connections" :key="c.id"><path :d="path(coords(c.from.nodeId, 'out', c.from.portId), coords(c.to.nodeId, 'in', c.to.portId))"/><path class="wire-hit" :d="path(coords(c.from.nodeId, 'out', c.from.portId), coords(c.to.nodeId, 'in', c.to.portId))" @click.stop="disconnect(c.id)"/></g><g v-if="graph?.output"><path :d="path(coords(graph.output.nodeId, 'out', graph.output.portId), coords('$output', 'in', 'audioIn'))"/><path class="wire-hit" :d="path(coords(graph.output.nodeId, 'out', graph.output.portId), coords('$output', 'in', 'audioIn'))" @click.stop="disconnect('$output')"/></g><path v-if="wireDrag" class="drag-wire" :d="path(coords(wireDrag.from.nodeId, 'out', wireDrag.from.portId), wireDrag.point)"/></svg>
    <article v-for="node in graph?.nodes" :key="node.id" class="node" :class="{ locked: node.locked === true, 'layer-locked': layerLocked(node) }" :style="{ left: `${positions[node.id]?.x ?? 20}px`, top: `${positions[node.id]?.y ?? 20}px`, minHeight: node.moduleId === 'anae.mixer' ? `${mixerCardHeight(node)}px` : '155px' }">
      <div class="node-top" @pointerdown="beginNode($event, node.id)"><span>{{ label(node.id) }}</span><span class="node-tools"><button class="node-lock" type="button" :class="{ active: node.locked === true }" :disabled="layerLocked(node)" :aria-label="`${node.locked === true ? '解锁' : '锁定'} ${label(node.id)}`" :aria-pressed="node.locked === true" :title="layerLocked(node) ? '声层已锁定' : ''" @pointerdown.stop @click.stop="toggleNodeLock(node)">{{ node.locked === true ? '解锁' : '锁定' }}</button><button class="node-delete" type="button" :aria-label="`删除 ${label(node.id)}`" @pointerdown.stop @click.stop="removeNode(node.id)">删除</button><span>⋮⋮</span></span></div>
      <small class="node-id">{{ node.id }}{{ node.locked === true ? ' · 已锁定' : '' }}{{ layerLocked(node) ? ' · 声层锁定' : '' }}</small>
      <template v-if="defFor(node.moduleId, node.moduleVersion)">
        <div class="ports" :class="{ mixer: node.moduleId === 'anae.mixer' }">
          <template v-if="node.moduleId === 'anae.mixer'">
            <span v-for="(port, index) in nodeInputs(node)" :key="port.id" class="mixer-port" :style="{ top: `${index * 22}px` }"><button class="port in" :data-input-node="node.id" :data-input-port="port.id" :aria-label="`${label(node.id)} 输入 ${port.id}`"></button><span class="port-text">{{ port.id }}</span></span>
            <span class="mixer-control" :style="{ top: `${inputCount(node) * 22}px` }">
              <button v-if="inputCount(node) < mixerMaxInputs" type="button" class="mixer-button" :aria-label="`为${label(node.id)}添加输入`" @pointerdown.stop @click.stop="addMixerInput(node.id)">＋ 添加输入</button>
              <button v-if="inputCount(node) > 1" type="button" class="mixer-button remove" :aria-label="`减少${label(node.id)}的输入`" @pointerdown.stop @click.stop="removeMixerInput(node.id)">− 减少输入</button>
              <span class="mixer-count">{{ inputCount(node) }}/{{ mixerMaxInputs }}</span>
            </span>
          </template>
          <template v-else>
            <span v-for="port in nodeInputs(node)" :key="port.id"><button class="port in" :data-input-node="node.id" :data-input-port="port.id" :aria-label="`${label(node.id)} 输入 ${port.id}`"></button>输入</span>
          </template>
          <span v-for="port in defFor(node.moduleId, node.moduleVersion)!.outputs" :key="port.id" class="out-label">输出<button class="port out" :aria-label="`${label(node.id)} 输出 ${port.id}`" @pointerdown="beginWire($event, node.id, port.id)"></button></span>
        </div>
        <label v-for="p in nodeParameters(node)" :key="p.id" class="parameter"><span>{{ parameterLabel(node, p.id) }} <small>{{ p.unit }}</small></span><div class="param-controls"><input type="range" :aria-label="`${label(node.id)} ${parameterLabel(node, p.id)}滑杆`" :min="p.minimum" :max="p.maximum" :step="p.id === 'frequency' ? 1 : 0.01" :value="displayed(node.id, p.id, node.parameters[p.id])" @input="sliderInput($event, node.id, p.id)" @change="parameter($event, node.id, p.id, p)"><input type="number" :aria-label="`${label(node.id)} ${parameterLabel(node, p.id)}数值`" :min="p.minimum" :max="p.maximum" :step="p.id === 'frequency' ? 1 : 0.01" :value="displayed(node.id, p.id, node.parameters[p.id])" @change="parameter($event, node.id, p.id, p)"></div><small v-if="errors[`${node.id}:${p.id}`]" class="error">{{ errors[`${node.id}:${p.id}`] }}</small></label>
      </template>
    </article>
    <article class="node output" :style="{ left: `${positions['$output']!.x}px`, top: `${positions['$output']!.y}px` }"><div class="node-top" @pointerdown="beginNode($event, '$output')"><span>输出</span><span>⋮⋮</span></div><p>最终声音</p><div class="ports"><span><button class="port in" data-input-node="$output" data-input-port="audioIn" aria-label="输出 输入"></button>输入</span></div></article>
  </div></div><p class="status" role="status">{{ message }}</p><div class="connection-list"><strong>当前连线</strong><span v-if="!connectionSummary.length">暂无连线</span><button v-for="c in connectionSummary" :key="c.id" @click="disconnect(c.id)" :aria-label="`拆除 ${c.text}`">{{ c.text }} ×</button></div></section></main>
  <footer><span>ANAE · AUDIO EDITOR</span><span>工程保存在当前页面会话中，可导出 .soundgraph 文件</span></footer>
  <div v-if="audioExportOpen" class="modal-backdrop" @pointerdown.self="!exporting && (audioExportOpen = false)">
    <section class="modal" role="dialog" aria-modal="true" aria-label="导出音频">
      <h2>导出音频</h2>
      <p class="modal-hint">使用当前已保存的工程修订 {{ exportRevision ?? '—' }}。WAV 为 16 位单声道 PCM，MP3 为固定码率。</p>
      <div v-if="durationMode === 'auto'" class="duration-field"><span>时长（秒）</span><strong>自动 · {{ autoDuration !== undefined ? autoDuration.toFixed(2) : '—' }} 秒</strong></div>
      <label v-else-if="durationMode === 'manual'" class="modal-field">时长（秒）<input v-model.number="exportDuration" type="number" min="0.08" max="2" step="0.01" :disabled="exporting"></label>
      <p v-else class="duration-error">{{ durationError }}</p>
      <label class="modal-field">格式<select v-model="audioFormat" :disabled="exporting"><option value="wav">WAV</option><option value="mp3">MP3</option></select></label>
      <label class="modal-field">采样率<select v-model.number="audioSampleRate" :disabled="exporting"><option :value="44100">44.1 kHz</option><option :value="48000">48 kHz</option></select></label>
      <label v-if="audioFormat === 'mp3'" class="modal-field">码率<select v-model.number="audioBitrate" :disabled="exporting"><option :value="128">128 kbps</option><option :value="192">192 kbps</option></select></label>
      <div class="modal-actions"><button type="button" class="confirm" :disabled="exporting || durationMode === 'error'" @click="exportAudio">{{ exporting ? '导出中…' : '导出' }}</button><button type="button" :disabled="exporting" @click="audioExportOpen = false">关闭</button></div>
      <p class="export-status" role="status">{{ exportStatus }}</p>
    </section>
  </div>
</div>
</template>
