<script setup lang="ts">
/**
 * M2.5-08 migration canvas demo.
 *
 * A deliberately small, clickable Studio-style page that drives the FastAPI
 * service through the typed client in `packages/anae-api-client`: the server
 * graph is the only state, every response re-renders the canvas, mutations go
 * through `POST /projects/{sid}/commands` (`applyCommand`) and the revision is
 * sent back as `expectedRevision` so a stale edit surfaces as a 409 that the
 * page reports and refreshes instead of retrying. Product UI rework is M5.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import {
  AneApiError,
  createAneApiClient,
  type AneApiClient,
  type EventRecord,
  type GraphOperation,
  type GraphPayload,
  type ModuleDefinition,
  type NodeInstance,
  type ParameterDefinition,
  type PortDefinition,
  type Revision,
  type SoundGraph,
} from "../../../../packages/anae-api-client/src/index.ts";

/* ------------------------------------------------------------------ */
/* Types and constants                                                 */
/* ------------------------------------------------------------------ */

interface MigrationState {
  status: string;
  error: string | null;
  sessionId: string | null;
  revision: Revision | null;
  cursor: number;
  lastWavSha: string;
  playing: boolean;
}

interface HarnessState {
  revision: number | null;
  cursor: number;
  sessionId: string | null;
  nodeCount: number;
  lastWavSha: string | null;
  playing: boolean;
  error: string | null;
}

type HarnessWindow = Window & {
  __migrationState?: HarnessState;
  __migrationClient?: AneApiClient;
  __migrationApiBase?: string;
};

interface CanvasPoint {
  x: number;
  y: number;
}

interface NodeParameterView {
  id: string;
  value: number;
  unit: string;
}

interface NodeView {
  id: string;
  moduleId: string;
  moduleVersion: string;
  label: string;
  x: number;
  y: number;
  height: number;
  parameters: readonly NodeParameterView[];
  inputs: readonly PortDefinition[];
  outputs: readonly PortDefinition[];
  selected: boolean;
}

interface WireView {
  id: string;
  d: string;
}

interface PaletteEntry {
  id: string;
  icon: string;
  label: string;
  hint: string;
}

const NODE_WIDTH = 220;
const PORT_TOP = 88;
const PORT_GAP = 22;
const COLUMN_GAP = 90;
const ROW_GAP = 36;
const CANVAS_MARGIN = 40;
const NODE_MIN_HEIGHT = 155;
const PLAIN_PATH = "plain.soundgraph.json";
const COMBINED_PATH = "combined.soundgraph.json";

const PALETTE: readonly PaletteEntry[] = [
  { id: "anae.sine", icon: "∿", label: "Sine", hint: "正弦振荡器 · frequency" },
  { id: "anae.gain", icon: "▮", label: "Gain", hint: "增益 · gain" },
  { id: "anae.delay", icon: "↻", label: "Delay", hint: "延迟 · timeMs / feedback / wet" },
];

const MODULE_LABELS: Readonly<Record<string, string>> = {
  "anae.sine": "正弦振荡器",
  "anae.triangle": "三角波",
  "anae.square": "方波",
  "anae.sawtooth": "锯齿波",
  "anae.fm": "FM 振荡器",
  "anae.white-noise": "白噪声",
  "anae.pink-noise": "粉噪声",
  "anae.gain": "增益",
  "anae.delay": "延迟",
  "anae.pan": "声像",
  "anae.mixer": "混音器",
  "anae.gate": "门",
  "anae.sample-player": "采样播放器",
  "anae.subgraph.energy-pulse": "子图 · energy-pulse",
};

/* ------------------------------------------------------------------ */
/* Reactive state                                                      */
/* ------------------------------------------------------------------ */

const state = reactive<MigrationState>({
  status: "正在初始化…",
  error: null,
  sessionId: null,
  revision: null,
  cursor: 0,
  lastWavSha: "",
  playing: false,
});

const graph = ref<SoundGraph | null>(null);
const apiBaseLabel = ref("/api/anae/v1");
const moduleCatalog = ref<readonly ModuleDefinition[]>([]);
const eventLog = ref<EventRecord[]>([]);
const selectedNodeId = ref("");
const selectedParameterId = ref("");
const paramInput = ref("");
const projectPath = ref<string | null>(null);
const previewUrl = ref<string | null>(null);
const busy = ref(false);
const previewPlayer = ref<HTMLAudioElement | null>(null);

let client: AneApiClient | null = null;
let commandSerial = 0;
// M2.5-08b: monotonic token for the current preview request. Stop, project
// switch and page leave bump it; a late response whose token is stale may not
// set a source, call play(), rewrite the stop status or re-attach audio.
let previewGeneration = 0;
const harnessWindow = window as HarnessWindow;

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

const nodes = computed<readonly NodeInstance[]>(() => graph.value?.nodes ?? []);
const connections = computed(() => graph.value?.connections ?? []);
const graphSummary = computed(() =>
  graph.value === null
    ? "未打开工程"
    : `${graph.value.graphId} · ${nodes.value.length} 节点 / ${connections.value.length} 连线`,
);
const selectedNode = computed<NodeInstance | null>(
  () => nodes.value.find((node) => node.id === selectedNodeId.value) ?? null,
);
const selectedDefinition = computed<ModuleDefinition | null>(() =>
  selectedNode.value === null ? null : (moduleDefinitionFor(selectedNode.value) ?? null),
);
const selectedParameters = computed<readonly ParameterDefinition[]>(
  () => selectedDefinition.value?.parameters ?? [],
);
const selectedParameter = computed<ParameterDefinition | null>(
  () => selectedParameters.value.find((parameter) => parameter.id === selectedParameterId.value) ?? null,
);
const selectedLabel = computed<string>(() =>
  selectedDefinition.value === null ? "未选择节点" : moduleLabel(selectedDefinition.value.id),
);
const layout = computed<Record<string, CanvasPoint>>(() => layoutGraph(graph.value));

const nodeViews = computed<NodeView[]>(() => {
  const current = graph.value;
  if (current === null) return [];
  const positions = layout.value;
  return current.nodes.map((node) => {
    const definition = moduleDefinitionFor(node);
    const position = positions[node.id] ?? { x: CANVAS_MARGIN, y: CANVAS_MARGIN };
    const inputs = definition?.inputs ?? [];
    const outputs = definition?.outputs ?? [];
    const rows = Math.max(inputs.length, outputs.length, 1);
    return {
      id: node.id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
      label: moduleLabel(node.moduleId),
      x: position.x,
      y: position.y,
      height: Math.max(NODE_MIN_HEIGHT, PORT_TOP + rows * PORT_GAP + 12),
      parameters: (definition?.parameters ?? []).map((parameter) => ({
        id: parameter.id,
        value: node.parameters[parameter.id] ?? parameter.default,
        unit: parameter.unit,
      })),
      inputs,
      outputs,
      selected: node.id === selectedNodeId.value,
    };
  });
});

const canvasSize = computed<{ width: number; height: number }>(() => {
  if (graph.value === null || nodeViews.value.length === 0) return { width: 760, height: 340 };
  let width = 0;
  let height = 0;
  for (const view of nodeViews.value) {
    width = Math.max(width, view.x + NODE_WIDTH);
    height = Math.max(height, view.y + view.height);
  }
  return { width: width + CANVAS_MARGIN, height: height + CANVAS_MARGIN };
});

const wires = computed<WireView[]>(() => {
  const current = graph.value;
  if (current === null) return [];
  const views = new Map(nodeViews.value.map((view) => [view.id, view] as const));
  const result: WireView[] = [];
  for (const connection of current.connections) {
    const from = views.get(connection.from.nodeId);
    const to = views.get(connection.to.nodeId);
    if (from === undefined || to === undefined) continue;
    const fromIndex = Math.max(0, from.outputs.findIndex((port) => port.id === connection.from.portId));
    const toIndex = Math.max(0, to.inputs.findIndex((port) => port.id === connection.to.portId));
    const x1 = from.x + NODE_WIDTH;
    const y1 = from.y + portCenter(fromIndex);
    const x2 = to.x;
    const y2 = to.y + portCenter(toIndex);
    const bend = Math.max(48, Math.abs(x2 - x1) / 2);
    result.push({ id: connection.id, d: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}` });
  }
  return result;
});

/* ------------------------------------------------------------------ */
/* Small pure helpers                                                  */
/* ------------------------------------------------------------------ */

function moduleLabel(moduleId: string): string {
  return MODULE_LABELS[moduleId] ?? moduleId.replace(/^anae\./, "").replace(/[-.]/g, " ");
}

function moduleDefinitionFor(node: NodeInstance): ModuleDefinition | undefined {
  const key = `${node.moduleId}@${node.moduleVersion}`;
  return (
    moduleCatalog.value.find((module) => `${module.id}@${module.version}` === key) ??
    moduleCatalog.value.find((module) => module.id === node.moduleId)
  );
}

function moduleDefinitionById(moduleId: string): ModuleDefinition | undefined {
  const matches = moduleCatalog.value.filter((module) => module.id === moduleId);
  return matches[matches.length - 1];
}

function portTop(index: number): number {
  return PORT_TOP + index * PORT_GAP;
}

function portCenter(index: number): number {
  return portTop(index) + 6;
}

function layoutGraph(current: SoundGraph | null): Record<string, CanvasPoint> {
  if (current === null || current.nodes.length === 0) return {};
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const node of current.nodes) {
    outgoing.set(node.id, []);
    incoming.set(node.id, 0);
  }
  for (const connection of current.connections) {
    const from = connection.from.nodeId;
    const to = connection.to.nodeId;
    if (!outgoing.has(from) || !incoming.has(to)) continue;
    outgoing.get(from)?.push(to);
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
  }
  const depth = new Map<string, number>();
  for (const node of current.nodes) {
    if ((incoming.get(node.id) ?? 0) === 0) depth.set(node.id, 0);
  }
  // Relax a bounded number of times: a DAG stabilises, a cycle stays bounded.
  for (let pass = 0; pass < current.nodes.length; pass += 1) {
    let changed = false;
    for (const node of current.nodes) {
      const nodeDepth = depth.get(node.id);
      if (nodeDepth === undefined) continue;
      for (const target of outgoing.get(node.id) ?? []) {
        const next = nodeDepth + 1;
        if ((depth.get(target) ?? -1) < next) {
          depth.set(target, next);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  let fallbackColumn = 0;
  for (const node of current.nodes) {
    if (!depth.has(node.id)) {
      depth.set(node.id, fallbackColumn);
      fallbackColumn += 1;
    }
  }
  const columns = new Map<number, string[]>();
  for (const node of current.nodes) {
    const column = depth.get(node.id) ?? 0;
    const list = columns.get(column);
    if (list === undefined) columns.set(column, [node.id]);
    else list.push(node.id);
  }
  const rowCounts = [...columns.values()].map((list) => list.length);
  const maxRows = Math.max(...rowCounts, 1);
  const positions: Record<string, CanvasPoint> = {};
  const sorted = [...columns.entries()].sort((left, right) => left[0] - right[0]);
  for (const [column, ids] of sorted) {
    ids.forEach((id, row) => {
      const verticalOffset = ((maxRows - ids.length) * (NODE_MIN_HEIGHT + ROW_GAP)) / 2;
      positions[id] = {
        x: CANVAS_MARGIN + column * (NODE_WIDTH + COLUMN_GAP),
        y: CANVAS_MARGIN + verticalOffset + row * (NODE_MIN_HEIGHT + ROW_GAP),
      };
    });
  }
  return positions;
}

/** Plain projects render 0.25 s mono; a project with panning renders 0.5 s stereo. */
function renderProfileFor(current: SoundGraph): { durationSeconds: number; channels: number } {
  const stereo = current.nodes.some((node) => node.moduleId === "anae.pan");
  return stereo ? { durationSeconds: 0.5, channels: 2 } : { durationSeconds: 0.25, channels: 1 };
}

function nextCommandId(prefix: string): string {
  commandSerial += 1;
  return `migration-${prefix}-${commandSerial}`;
}

function nextNodeId(moduleId: string, current: SoundGraph): string {
  const base =
    moduleId
      .replace(/^anae\./, "")
      .replace(/[^a-z0-9-]+/gi, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "node";
  const existing = new Set(current.nodes.map((node) => node.id));
  let index = 1;
  while (existing.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function expectedRevisionBody(): { expectedRevision?: number } {
  return state.revision === null ? {} : { expectedRevision: state.revision.graphRevision };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* ------------------------------------------------------------------ */
/* Harness state and log                                               */
/* ------------------------------------------------------------------ */

function publishState(): void {
  harnessWindow.__migrationState = {
    revision: state.revision?.graphRevision ?? null,
    cursor: state.cursor,
    sessionId: state.sessionId,
    nodeCount: nodes.value.length,
    lastWavSha: state.lastWavSha === "" ? null : state.lastWavSha,
    playing: state.playing,
    error: state.error,
  };
}

function applyGraphPayload(payload: GraphPayload): void {
  graph.value = payload.graph;
  state.revision = payload.revision;
  if (payload.modules.length > 0) moduleCatalog.value = payload.modules;
  syncSelection();
  publishState();
}

function applyCommandResult(result: { revision: Revision; graph: SoundGraph }): void {
  graph.value = result.graph;
  state.revision = result.revision;
  syncSelection();
  publishState();
}

function syncSelection(): void {
  const current = nodes.value;
  if (!current.some((node) => node.id === selectedNodeId.value)) {
    selectedNodeId.value = current[0]?.id ?? "";
  }
}

function resetSessionState(): void {
  stopPreview();
  graph.value = null;
  moduleCatalog.value = [];
  eventLog.value = [];
  state.sessionId = null;
  state.revision = null;
  state.cursor = 0;
  state.lastWavSha = "";
  projectPath.value = null;
  selectedNodeId.value = "";
  selectedParameterId.value = "";
  paramInput.value = "";
  publishState();
}

async function refreshEvents(): Promise<void> {
  const session = state.sessionId;
  if (client === null || session === null) return;
  try {
    const page = await client.events(session, state.cursor);
    if (page.events.length > 0) eventLog.value = [...eventLog.value, ...page.events];
    state.cursor = page.lastSequence;
    state.revision = page.revision;
  } catch (error) {
    // Polling must never mask the result of the mutation that triggered it.
    if (!(error instanceof AneApiError && error.status === 404)) {
      state.error = `事件轮询失败：${errorMessage(error)}`;
    }
  }
  publishState();
}

/* ------------------------------------------------------------------ */
/* Error handling and conflict refresh                                 */
/* ------------------------------------------------------------------ */

function reportError(error: unknown): void {
  if (error instanceof AneApiError) {
    if (error.status === 409 || error.code === "REVISION_CONFLICT") {
      state.error = `409 REVISION_CONFLICT: ${error.message} — 修订冲突；正在刷新服务端图，请稍后重试（不会自动重试）。`;
      state.status = "修订冲突：正在刷新服务端状态…";
      publishState();
      void resyncAfterConflict();
      return;
    }
    state.error = `${error.status > 0 ? `${error.status} ` : ""}${error.code}: ${error.message}${error.path === undefined ? "" : `（${error.path}）`}`;
    state.status = "操作失败";
  } else {
    state.error = errorMessage(error);
    state.status = "操作失败";
  }
  publishState();
}

async function resyncAfterConflict(): Promise<void> {
  const session = state.sessionId;
  if (client === null || session === null) return;
  try {
    const payload = await client.graph(session);
    applyGraphPayload(payload);
    await refreshEvents();
    state.status = "已刷新服务端图，请重新操作。";
  } catch (error) {
    state.error = `刷新服务端图失败：${errorMessage(error)}`;
    state.status = "刷新失败";
  }
  publishState();
}

async function runAction(label: string, action: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  state.error = null;
  state.status = label;
  publishState();
  try {
    await action();
  } catch (error) {
    reportError(error);
  } finally {
    busy.value = false;
    publishState();
  }
}

/* ------------------------------------------------------------------ */
/* Session lifecycle                                                   */
/* ------------------------------------------------------------------ */

async function closeCurrentSession(): Promise<void> {
  const session = state.sessionId;
  if (client === null || session === null) return;
  try {
    await client.close(session);
  } catch {
    // A vanished session is fine: the next open creates a fresh one anyway.
  }
}

async function openProjectPath(path: string, verb: string): Promise<void> {
  if (client === null) throw new Error("API 客户端尚未初始化。");
  stopPreview();
  await closeCurrentSession();
  resetSessionState();
  const opened = await client.openProject(path);
  state.sessionId = opened.sessionId;
  state.revision = opened.revision;
  state.cursor = 0;
  projectPath.value = path;
  const payload = await client.graph(opened.sessionId);
  applyGraphPayload(payload);
  await refreshEvents();
  const diagnostics = opened.diagnostics;
  const diagnosticsText =
    diagnostics !== null && typeof diagnostics === "object" && "diagnostics" in diagnostics
      ? Array.isArray((diagnostics as { diagnostics?: unknown }).diagnostics)
        ? (diagnostics as { diagnostics: unknown[] }).diagnostics.length
        : 0
      : 0;
  state.status = `${verb} ${path}：修订 ${payload.revision.graphRevision}，${payload.graph.nodes.length} 节点${
    diagnosticsText > 0 ? `，${diagnosticsText} 条工程诊断` : ""
  }`;
  publishState();
}

function createPlainProject(): void {
  void runAction("正在新建普通工程（sine 220 → gain 0.2 → output）…", async () => {
    if (client === null) throw new Error("API 客户端尚未初始化。");
    stopPreview();
    await closeCurrentSession();
    resetSessionState();
    const created = await client.createProject({ graphId: "migration-plain", seed: 42 });
    state.sessionId = created.sessionId;
    state.revision = created.revision;
    state.cursor = 0;
    projectPath.value = null;
    const operations: GraphOperation[] = [
      {
        type: "node.add",
        node: {
          id: "osc",
          moduleId: "anae.sine",
          moduleVersion: "0.1.0",
          layerId: "main",
          parameters: { frequency: 220 },
        },
      },
      {
        type: "node.add",
        node: {
          id: "amp",
          moduleId: "anae.gain",
          moduleVersion: "0.1.0",
          layerId: "main",
          parameters: { gain: 0.2 },
        },
      },
      {
        type: "connection.add",
        connection: {
          id: "osc-amp",
          from: { nodeId: "osc", portId: "audioOut" },
          to: { nodeId: "amp", portId: "audioIn" },
        },
      },
      { type: "output.set", output: { nodeId: "amp", portId: "audioOut" } },
    ];
    const applied = await client.applyCommand(created.sessionId, {
      operations,
      commandId: nextCommandId("new-plain"),
      expectedRevision: created.revision.graphRevision,
    });
    applyCommandResult(applied);
    // Load the production catalog + layer info in the same session.
    const payload = await client.graph(created.sessionId);
    applyGraphPayload(payload);
    await refreshEvents();
    state.status = `已新建普通工程：修订 ${applied.revision.graphRevision}，sine(220 Hz) → gain(0.2) → output。`;
    publishState();
  });
}

function openPlainProject(): void {
  void runAction(`正在打开 ${PLAIN_PATH}…`, () => openProjectPath(PLAIN_PATH, "已打开"));
}

function openCombinedProject(): void {
  void runAction(`正在打开 ${COMBINED_PATH}…`, () => openProjectPath(COMBINED_PATH, "已打开"));
}

function saveProject(): void {
  void runAction("正在保存工程…", async () => {
    if (client === null || state.sessionId === null) throw new Error("请先新建或打开工程。");
    const path = projectPath.value ?? PLAIN_PATH;
    const saved = await client.save(state.sessionId, { path });
    state.revision = saved.revision;
    projectPath.value = projectPath.value ?? path;
    await refreshEvents();
    state.status = `已保存 ${path}：${saved.bytes} 字节，sha256 ${saved.sha256.slice(0, 12)}…，修订 ${saved.revision.graphRevision}。`;
    publishState();
  });
}

function reopenProject(): void {
  void runAction("正在新会话中重新打开工程…", async () => {
    if (client === null || state.sessionId === null) throw new Error("请先保存一个工程，再重新打开。");
    const path = projectPath.value ?? PLAIN_PATH;
    await openProjectPath(path, "已在全新会话中重新打开");
  });
}

/* ------------------------------------------------------------------ */
/* Module palette (applyCommand: node.add + auto-connect)              */
/* ------------------------------------------------------------------ */

function selectNode(nodeId: string): void {
  if (nodeId === selectedNodeId.value) return;
  selectedNodeId.value = nodeId;
}

function planModuleAdd(
  definition: ModuleDefinition,
  current: SoundGraph,
): { nodeId: string; operations: GraphOperation[]; note: string } {
  const nodeId = nextNodeId(definition.id, current);
  const layerId = current.layers[0]?.id;
  const parameters: Record<string, number> = {};
  for (const parameter of definition.parameters) parameters[parameter.id] = parameter.default;
  const node: NodeInstance = {
    id: nodeId,
    moduleId: definition.id,
    moduleVersion: definition.version,
    parameters,
    ...(layerId === undefined ? {} : { layerId }),
  };
  const operations: GraphOperation[] = [{ type: "node.add", node }];
  const audioIn = definition.inputs.find((port) => port.kind === "audio");
  const audioOut = definition.outputs.find((port) => port.kind === "audio");
  const output = current.output;
  if (audioIn !== undefined && output !== null) {
    operations.push({
      type: "connection.add",
      connection: { id: `${output.nodeId}-${nodeId}`, from: output, to: { nodeId, portId: audioIn.id } },
    });
    if (audioOut !== undefined) {
      operations.push({ type: "output.set", output: { nodeId, portId: audioOut.id } });
      return { nodeId, operations, note: `插在 ${output.nodeId} 之后，成为新的输出` };
    }
    return { nodeId, operations, note: `从 ${output.nodeId}.${output.portId} 接入` };
  }
  if (audioOut !== undefined && output === null) {
    operations.push({ type: "output.set", output: { nodeId, portId: audioOut.id } });
    return { nodeId, operations, note: "设为工程输出" };
  }
  const controlOut = definition.outputs.find((port) => port.kind === "control");
  const eventOut = definition.outputs.find((port) => port.kind === "event");
  const kind = controlOut !== undefined ? "control" : eventOut !== undefined ? "event" : null;
  if (kind !== null) {
    const sourcePort = kind === "control" ? controlOut : eventOut;
    const target = findFreeInput(current, kind);
    if (sourcePort !== undefined && target !== undefined) {
      operations.push({
        type: "connection.add",
        connection: {
          id: `${nodeId}-to-${target.nodeId}`,
          from: { nodeId, portId: sourcePort.id },
          to: { nodeId: target.nodeId, portId: target.portId },
        },
      });
      return { nodeId, operations, note: `自动接到 ${target.nodeId}.${target.portId}` };
    }
  }
  return { nodeId, operations, note: "已添加（没有可自动连接的端口）" };
}

function findFreeInput(
  current: SoundGraph,
  kind: "audio" | "control" | "event",
): { nodeId: string; portId: string } | undefined {
  for (const node of current.nodes) {
    const definition = moduleDefinitionFor(node);
    if (definition === undefined) continue;
    for (const port of definition.inputs) {
      if (port.kind !== kind) continue;
      const occupied = current.connections.some(
        (connection) => connection.to.nodeId === node.id && connection.to.portId === port.id,
      );
      if (!occupied) return { nodeId: node.id, portId: port.id };
    }
  }
  return undefined;
}

function addModule(moduleId: string): void {
  void runAction(`正在添加 ${moduleId}…`, async () => {
    if (client === null || state.sessionId === null) throw new Error("请先新建或打开工程。");
    const current = graph.value;
    if (current === null) throw new Error("当前没有打开的图。");
    const definition = moduleDefinitionById(moduleId);
    if (definition === undefined) throw new Error(`生产模块目录中没有 ${moduleId}。`);
    const planned = planModuleAdd(definition, current);
    const applied = await client.applyCommand(state.sessionId, {
      operations: planned.operations,
      commandId: nextCommandId("node-add"),
      ...expectedRevisionBody(),
    });
    applyCommandResult(applied);
    await refreshEvents();
    state.status = `已添加 ${planned.nodeId}（${planned.note}），修订 ${applied.revision.graphRevision}。`;
    publishState();
  });
}

/* ------------------------------------------------------------------ */
/* Parameter edit (applyCommand: parameter.set)                        */
/* ------------------------------------------------------------------ */

function applyParameter(): void {
  void runAction("正在应用参数…", async () => {
    if (client === null || state.sessionId === null) throw new Error("请先新建或打开工程。");
    const node = selectedNode.value;
    const parameter = selectedParameter.value;
    if (node === null) throw new Error("请先在画布上选择一个节点。");
    if (parameter === null) throw new Error("当前节点没有可编辑参数。");
    const value = Number(paramInput.value);
    if (!Number.isFinite(value)) throw new Error(`参数 ${parameter.id} 需要一个数字。`);
    if (value < parameter.minimum || value > parameter.maximum) {
      throw new Error(`参数 ${parameter.id} 必须在 ${parameter.minimum} 与 ${parameter.maximum} ${parameter.unit} 之间。`);
    }
    const applied = await client.applyCommand(state.sessionId, {
      operations: [{ type: "parameter.set", nodeId: node.id, parameterId: parameter.id, value }],
      commandId: nextCommandId("parameter-set"),
      ...expectedRevisionBody(),
    });
    applyCommandResult(applied);
    await refreshEvents();
    state.status = `已把 ${node.id}.${parameter.id} 设为 ${value} ${parameter.unit}，修订 ${applied.revision.graphRevision}。`;
    publishState();
  });
}

/* ------------------------------------------------------------------ */
/* Undo                                                                */
/* ------------------------------------------------------------------ */

function undoLastCommand(): void {
  void runAction("正在撤销上一次修改…", async () => {
    if (client === null || state.sessionId === null) throw new Error("请先新建或打开工程。");
    const undone = await client.undo(state.sessionId);
    applyCommandResult(undone);
    await refreshEvents();
    state.status = `已撤销，修订 ${undone.revision.graphRevision}。`;
    publishState();
  });
}

/* ------------------------------------------------------------------ */
/* Preview (user-gesture, low volume) and stop                         */
/* ------------------------------------------------------------------ */

function stopPreview(): void {
  // Invalidate any preview response that is still in flight before touching the
  // element: a late result must not restart playback or rewrite stop state.
  previewGeneration += 1;
  const player = previewPlayer.value;
  if (player !== null) {
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  if (previewUrl.value !== null) {
    URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = null;
  }
  state.playing = false;
}

function previewProject(): void {
  void renderAndPlayPreview();
}

async function renderAndPlayPreview(): Promise<void> {
  const activeClient = client;
  const activeSession = state.sessionId;
  if (activeClient === null || activeSession === null) {
    reportError(new Error("请先新建或打开工程。"));
    return;
  }
  stopPreview();
  const generation = previewGeneration;
  state.error = null;
  state.status = "正在渲染 0.5 s 预览…";
  publishState();
  try {
    const rendered = await activeClient.previewWav(activeSession, { durationSeconds: 0.5 });
    if (generation !== previewGeneration) return;
    const player = previewPlayer.value;
    if (player === null) throw new Error("页面缺少 <audio id=\"preview-player\"> 播放器。");
    const url = URL.createObjectURL(rendered.wav);
    if (generation !== previewGeneration) {
      URL.revokeObjectURL(url);
      return;
    }
    previewUrl.value = url;
    player.src = url;
    player.volume = 0.2;
    state.playing = true;
    try {
      await player.play();
    } catch (error) {
      if (generation !== previewGeneration) return;
      state.playing = false;
      throw new Error(`浏览器拦截了播放（${errorMessage(error)}）；请再次点击「试听」。`);
    }
    if (generation !== previewGeneration) return;
    state.status = `已播放 0.5 s 预览（修订 ${rendered.revision.graphRevision}，${rendered.frames} 帧，音量 0.2）。`;
    await refreshEvents();
    if (generation === previewGeneration) publishState();
  } catch (error) {
    if (generation === previewGeneration) reportError(error);
  }
}

function stopPreviewClick(): void {
  stopPreview();
  state.status = "已停止预览。";
  publishState();
}

function onPreviewEnded(): void {
  if (!state.playing) return;
  state.playing = false;
  publishState();
}

/* ------------------------------------------------------------------ */
/* Export (render WAV + SHA-256 + download)                            */
/* ------------------------------------------------------------------ */

async function sha256Hex(blob: Blob): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const digest = await subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportProject(): void {
  void runAction("正在导出 WAV…", async () => {
    if (client === null || state.sessionId === null) throw new Error("请先新建或打开工程。");
    const current = graph.value;
    if (current === null) throw new Error("当前没有可导出的图。");
    const profile = renderProfileFor(current);
    state.status = `正在渲染 ${profile.durationSeconds} s / ${profile.channels} 声道 WAV…`;
    const rendered = await client.renderWav(state.sessionId, {
      durationSeconds: profile.durationSeconds,
      channels: profile.channels,
      sampleRate: 48000,
      blockFrames: 128,
      seed: current.seed,
      ...expectedRevisionBody(),
    });
    let sha256 = rendered.wavSha256;
    try {
      sha256 = await sha256Hex(rendered.wav);
    } catch {
      // crypto.subtle is unavailable on insecure origins; keep the server hash.
    }
    state.lastWavSha = sha256;
    if (sha256 !== rendered.wavSha256) {
      state.error = `本地 SHA-256 ${sha256} 与服务端 ${rendered.wavSha256} 不一致。`;
    }
    downloadBlob(rendered.wav, `anae-migration-${rendered.revision.graphRevision}.wav`);
    state.status = `已导出 ${rendered.frames} 帧 WAV（修订 ${rendered.revision.graphRevision}，sha256 ${sha256.slice(0, 12)}…）。`;
    await refreshEvents();
    publishState();
  });
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

watch(selectedNodeId, () => {
  const node = selectedNode.value;
  if (node === null) {
    selectedParameterId.value = "";
    paramInput.value = "";
    return;
  }
  const definition = moduleDefinitionFor(node);
  const parameters = definition?.parameters ?? [];
  if (!parameters.some((parameter) => parameter.id === selectedParameterId.value)) {
    selectedParameterId.value = parameters[0]?.id ?? "";
  }
});

watch(
  [selectedNodeId, selectedParameterId, () => graph.value],
  () => {
    const node = selectedNode.value;
    const parameter = selectedParameter.value;
    if (node === null || parameter === null) {
      paramInput.value = "";
      return;
    }
    const value = node.parameters[parameter.id];
    paramInput.value = typeof value === "number" ? String(value) : String(parameter.default);
  },
  { immediate: true },
);

function resolveApiBase(): string {
  const override = new URLSearchParams(window.location.search).get("api");
  if (override === null || override.trim() === "") return "";
  return override.trim();
}

async function bootstrap(): Promise<void> {
  void runAction("正在连接服务…", async () => {
    if (client === null) throw new Error("API 客户端尚未初始化。");
    const health = await client.health();
    const modules = await client.modules();
    moduleCatalog.value = modules;
    state.status = `已连接 ${health.service}：原生库${health.native.loaded ? "已加载" : "未加载"}，生产模块 ${modules.length} 个。点击「新建普通工程」或「打开 plain」开始。`;
    publishState();
  });
}

onMounted(() => {
  const apiBase = resolveApiBase();
  client = apiBase === "" ? createAneApiClient() : createAneApiClient({ baseUrl: apiBase });
  apiBaseLabel.value = client.baseUrl;
  harnessWindow.__migrationClient = client;
  harnessWindow.__migrationApiBase = client.baseUrl;
  publishState();
  void bootstrap();
});

onBeforeUnmount(() => {
  stopPreview();
  const session = state.sessionId;
  if (client !== null && session !== null) {
    void client.close(session).catch(() => undefined);
  }
});
</script>

<template>
  <div class="app">
    <header>
      <div>
        <p class="eyebrow">M2.5-08 · FastAPI 与前端接口迁移</p>
        <h1>迁移画布演示</h1>
        <p class="migration-subtitle">
          同源 <code>{{ apiBaseLabel }}</code> · 服务端 graph 是唯一状态源 · 点击画布节点编辑参数
        </p>
      </div>
      <div class="actions">
        <button id="new-plain" @click="createPlainProject">新建普通工程</button>
        <button id="open-plain" @click="openPlainProject">打开 plain</button>
        <button id="open-combined" @click="openCombinedProject">打开 combined</button>
        <button id="save" @click="saveProject">保存</button>
        <button id="reopen" @click="reopenProject">重新打开</button>
        <button id="preview" class="play" @click="previewProject">试听</button>
        <button id="stop" @click="stopPreviewClick">停止</button>
        <button id="export" @click="exportProject">导出 WAV</button>
        <button id="undo" @click="undoLastCommand">撤销</button>
      </div>
    </header>

    <div class="migration-status-row">
      <span class="migration-status-item">状态：<span id="status">{{ state.status }}</span></span>
      <span class="migration-status-item">修订：<span id="revision" :data-revision="state.revision?.graphRevision ?? ''">{{ state.revision?.graphRevision ?? "–" }}</span></span>
      <span class="migration-status-item">事件游标：<span id="cursor">{{ state.cursor }}</span></span>
      <span class="migration-status-item">会话：<span id="session-id">{{ state.sessionId ?? "–" }}</span></span>
      <span class="migration-status-item">WAV SHA-256：<code id="wav-sha">{{ state.lastWavSha === "" ? "–" : state.lastWavSha }}</code></span>
      <span id="error" class="migration-error">{{ state.error ?? "" }}</span>
    </div>

    <main class="migration-workbench">
      <aside class="node-library migration-sidebar">
        <div class="section-label"><span>模块</span><span>node.add</span></div>
        <p class="migration-hint">点击模块会通过 applyCommand 添加节点；能接入输出链时自动连线。</p>
        <button
          v-for="entry in PALETTE"
          :key="entry.id"
          class="module"
          type="button"
          :data-module-id="entry.id"
          :title="entry.id"
          @click="addModule(entry.id)"
        >
          <span class="module-icon">{{ entry.icon }}</span>
          <span>
            <strong>{{ entry.label }}</strong>
            <small>{{ entry.hint }}</small>
          </span>
        </button>
        <p class="tip">
          这是迁移演示页，不是 M5 的产品 UI。每次服务端响应都会用返回的 graph 重新渲染节点与连线。
        </p>
      </aside>

      <section class="workspace migration-workspace">
        <div class="workspace-head">
          <div>
            <p class="eyebrow">服务端图</p>
            <h2>{{ graphSummary }}</h2>
          </div>
          <label class="migration-select">
            选中节点
            <select id="node-select" v-model="selectedNodeId">
              <option v-if="nodes.length === 0" value="">（无节点）</option>
              <option v-for="node in nodes" :key="node.id" :value="node.id">{{ node.id }} · {{ node.moduleId }}</option>
            </select>
          </label>
        </div>

        <div class="canvas-scroll migration-canvas-scroll">
          <canvas-host class="migration-canvas-host">
            <div class="migration-canvas" :style="{ width: `${canvasSize.width}px`, height: `${canvasSize.height}px` }">
              <svg class="wires" :width="canvasSize.width" :height="canvasSize.height" :viewBox="`0 0 ${canvasSize.width} ${canvasSize.height}`" aria-hidden="true">
                <path v-for="wire in wires" :key="wire.id" :data-connection-id="wire.id" :d="wire.d" />
              </svg>
              <article
                v-for="nodeView in nodeViews"
                :key="nodeView.id"
                class="node"
                :class="{ selected: nodeView.selected }"
                :data-node-id="nodeView.id"
                :style="{ left: `${nodeView.x}px`, top: `${nodeView.y}px`, height: `${nodeView.height}px` }"
                @click="selectNode(nodeView.id)"
              >
                <div class="node-top">
                  <span>{{ nodeView.label }}</span>
                  <small>{{ nodeView.moduleVersion }}</small>
                </div>
                <code class="node-id">{{ nodeView.moduleId }}</code>
                <ul class="migration-node-params">
                  <li v-for="parameter in nodeView.parameters" :key="parameter.id">
                    <span>{{ parameter.id }}</span>
                    <strong>{{ parameter.value }}</strong>
                    <small>{{ parameter.unit }}</small>
                  </li>
                </ul>
                <span
                  v-for="(port, index) in nodeView.inputs"
                  :key="`in-${port.id}`"
                  class="m-port in"
                  :class="`kind-${port.kind}`"
                  :style="{ top: `${portTop(index)}px` }"
                  :title="`输入 ${port.id}（${port.kind}）`"
                ></span>
                <span
                  v-for="(port, index) in nodeView.outputs"
                  :key="`out-${port.id}`"
                  class="m-port out"
                  :class="`kind-${port.kind}`"
                  :style="{ top: `${portTop(index)}px` }"
                  :title="`输出 ${port.id}（${port.kind}）`"
                ></span>
              </article>
              <p v-if="nodes.length === 0" class="migration-empty">画布为空：点击「新建普通工程」或「打开 plain」。</p>
            </div>
          </canvas-host>
        </div>

        <section class="migration-inspector">
          <div class="migration-inspector-head">
            <div>
              <p class="eyebrow">节点参数</p>
              <h2>{{ selectedLabel }}</h2>
            </div>
            <code v-if="selectedNode !== null" class="migration-node-ref">{{ selectedNode.id }}</code>
          </div>
          <div class="actions migration-param-row">
            <select v-if="selectedParameters.length > 1" id="param-key" v-model="selectedParameterId" aria-label="参数选择">
              <option v-for="parameter in selectedParameters" :key="parameter.id" :value="parameter.id">{{ parameter.id }}</option>
            </select>
            <input
              id="param-input"
              v-model="paramInput"
              type="number"
              step="any"
              :min="selectedParameter?.minimum ?? undefined"
              :max="selectedParameter?.maximum ?? undefined"
              :disabled="selectedNode === null || selectedParameter === null"
              aria-label="参数值"
            />
            <button id="apply-param" type="button" @click="applyParameter">应用参数</button>
            <span v-if="selectedParameter !== null" class="migration-hint">
              {{ selectedParameter.id }} · {{ selectedParameter.minimum }}–{{ selectedParameter.maximum }} {{ selectedParameter.unit }} · applyCommand(parameter.set)
            </span>
            <span v-else class="migration-hint">点击画布或下拉框选择节点后，可修改它的参数。</span>
          </div>
          <p class="migration-hint">
            试听由用户点击触发且音量固定 0.2；导出按钮按工程渲染 0.25 s（普通）/ 0.5 s（含声像的工程）、声道数随工程。
          </p>
        </section>

        <section class="migration-events">
          <div class="migration-events-head">
            <div>
              <p class="eyebrow">事件流</p>
              <h2>events(after={{ state.cursor }})</h2>
            </div>
            <span class="migration-hint">每次服务端操作 / 渲染后轮询一次，追加到下方</span>
          </div>
          <ol id="event-log" class="migration-event-log">
            <li v-if="eventLog.length === 0" class="migration-event-empty">尚无事件。</li>
            <li v-for="event in eventLog" :key="event.sequence" :data-sequence="event.sequence">
              <span class="migration-event-seq">#{{ event.sequence }}</span>
              <span class="migration-event-type">{{ event.type }}</span>
              <span class="migration-hint">修订 {{ event.revision.graphRevision }}</span>
            </li>
          </ol>
        </section>

        <audio id="preview-player" ref="previewPlayer" preload="none" @ended="onPreviewEnded"></audio>
      </section>
    </main>
  </div>
</template>

<style scoped>
.migration-subtitle {
  margin-top: 4px;
  color: #99aaa8;
  font-size: 12px;
}

.migration-subtitle code,
.migration-node-ref {
  color: #9ad9c0;
  font-size: 11px;
}

.migration-status-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 20px;
  padding: 10px 32px;
  border-bottom: 1px solid #303a40;
  background: #141b1f;
  font-size: 12px;
  color: #a9bbb4;
}

.migration-status-item {
  white-space: nowrap;
}

#revision {
  color: #e8f3ed;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

#cursor,
#session-id {
  color: #c7dfd3;
  font-variant-numeric: tabular-nums;
}

#wav-sha {
  color: #9ad9c0;
  font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
  font-size: 11px;
  overflow-wrap: anywhere;
}

.migration-error {
  color: #ffb4a8;
  overflow-wrap: anywhere;
}

.migration-workbench {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.migration-sidebar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: auto;
  min-height: 0;
}

.migration-sidebar .module {
  cursor: pointer;
}

.migration-hint {
  margin: 0;
  color: #91a69f;
  font-size: 11px;
  line-height: 1.6;
}

.migration-workspace {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.migration-canvas-scroll {
  flex: 0 0 auto;
  height: clamp(320px, 48vh, 560px);
  min-height: 320px;
  margin-top: 10px;
  overflow: auto;
}

.migration-canvas-host {
  display: block;
  position: relative;
  width: 100%;
  min-height: 100%;
}

.migration-canvas {
  position: relative;
  min-width: 100%;
  min-height: 100%;
}

.migration-canvas .wires {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
}

.migration-canvas .node {
  cursor: pointer;
}

.migration-canvas .node.selected {
  border-color: #9ad9c0;
  box-shadow: 0 0 0 2px #9ad9c0, 0 0 18px #9ad9c055, 0 10px 24px #0004;
}

.m-port {
  position: absolute;
  left: -6px;
  width: 12px;
  height: 12px;
  border: 2px solid #28363a;
  border-radius: 50%;
  background: #aae6c5;
  pointer-events: none;
}

.m-port.out {
  left: auto;
  right: -6px;
}

.m-port.kind-control {
  background: #c3aef0;
}

.m-port.kind-event {
  background: #e0b98a;
}

.migration-node-params {
  list-style: none;
  margin: 2px 12px 10px;
  padding: 0;
  display: grid;
  gap: 2px;
  font-size: 11px;
  color: #b9cfc6;
}

.migration-node-params li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.migration-node-params strong {
  color: #e8f3ed;
  font-variant-numeric: tabular-nums;
}

.migration-node-params small {
  color: #8fa49c;
}

.migration-empty {
  position: absolute;
  left: 40px;
  top: 40px;
  margin: 0;
  color: #8fa39c;
  font-size: 13px;
}

.migration-select {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #a8bcb3;
}

.migration-select select,
.migration-param-row select,
.migration-param-row input {
  padding: 6px 7px;
  border: 1px solid #5b7269;
  border-radius: 4px;
  background: #111b1e;
  color: #e8f2ee;
}

.migration-select select {
  min-width: 200px;
}

.migration-param-row input {
  width: 140px;
  font-variant-numeric: tabular-nums;
}

.migration-inspector {
  margin-top: 14px;
  padding: 14px;
  border: 1px solid #35474b;
  border-radius: 8px;
  background: #182327;
  display: grid;
  gap: 10px;
}

.migration-inspector-head,
.migration-events-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.migration-inspector-head h2,
.migration-events-head h2 {
  margin: 5px 0 0;
  font-size: 16px;
}

.migration-events {
  margin-top: 14px;
  padding: 14px;
  border: 1px solid #35474b;
  border-radius: 8px;
  background: #182327;
}

.migration-event-log {
  list-style: none;
  margin: 10px 0 0;
  padding: 8px;
  max-height: 168px;
  overflow: auto;
  display: grid;
  gap: 3px;
  border: 1px solid #2c3a40;
  border-radius: 6px;
  background: #0d1619;
  font-size: 11px;
  color: #9fb6ac;
}

.migration-event-log li {
  display: flex;
  gap: 10px;
}

.migration-event-seq {
  color: #7d948a;
  font-variant-numeric: tabular-nums;
}

.migration-event-type {
  color: #b8e0cf;
}

.migration-event-empty {
  color: #6f847c;
}

#preview-player {
  display: none;
}

@media (max-width: 900px) {
  .migration-workbench {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .migration-status-row {
    padding: 10px 14px;
  }
}
</style>
