<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { Endpoint, Envelope, GraphOperation, Layer, NodeDefinition, NodeInstance, PreviewSession, SoundGraph, TimelineEvent } from "../../../packages/contracts/src/index.ts";
import {
  analyzeDuration, analyzeExport, baseNodeDefinitions, bindSampleNode, closePreviewContext, currentSampleBindings,
  currentTrialSampleAssets, engine, openEngine, openTrialEngine, previewEngineFor, replaceSampleBindings, reopenTrialEngine,
  sampleForNode, takePreviewObservation, takeWav, unbindSampleNodes,
} from "./engine.ts";
import {
  isCandidateProjectText, parseCandidateProject, serializeCandidateProject,
} from "./subgraph-project.ts";
import { trialPasteBlocker, trialSaveBlocker } from "./trial-save.ts";
import {
  generateVariants, variantAdoptionBlocker, variantGraph, variantOperations, type VariantCandidate,
} from "./variants.ts";
import { definitionFromSelection, validateImportedDefinition } from "./subgraph-author.ts";
import {
  applyDefinitionEdits, catalogFacts, cycleBlocker, definitionDeleteBlocker, definitionKey,
  definitionSampleAssetIds, definitionSampleBindings, definitionSampleSlots, definitionToGraph, graphToDefinition,
  gridLayout, importDefinitionValue, installEditorStateAccessors, instanceViews, missingDefinitionSampleAssets,
  nextDefinitionVersion, openV4ProjectObject, openV4ProjectText, rebuildDefinitionEditorEngine, rebuildEditorEngine,
  saveEditedDefinition, serializeProjectForSave, wrapSelectionForEditor, type OpenableProject, type OpenedProjectState,
} from "./subgraph-adapter.ts";
import {
  layoutForDefinition, pruneDefinitionLayouts, sanitizeDefinitionLayouts, withDefinitionLayout, type DefinitionLayouts,
} from "./definition-layouts.ts";
import { applyDraftRepair, DRAFT_INSTRUCTION, buildDraft, buildDraftFromProposal, draftStaleReason, mockToolCallsFor, repairDraftInstruction, type DraftToolCall, type DraftLayerResult } from "./agent-draft.ts";
import { isFormalProjectText, migrateTrialToFormal } from "./formal-project.ts";
import { requestPlan, type SoundPlan } from "./plan-client.ts";
import { checkLayers, describeCheck, measureSamples, repairForClipping, type DraftRenderCheck } from "./draft-check.ts";
import { coverageText, planCoverage, type LayerCoverage } from "./plan-coverage.ts";
import { checkRhythm, type RhythmCheck } from "./rhythm-check.ts";
import { recipeCatalogFor, type RecipeDraftInfo } from "./sound-recipes.ts";
import {
  AGENT_INSTRUCTION, AgentTaskClient, buildGraphSummary, canAcceptReply, emptyProgress, planLines,
  reduceProgress, replaySteps, sourceLabel, type AgentProgress, type AgentSource, type CreateTaskInput, type ReplyCheckpoint, type TaskSnapshot,
} from "./agent-client.ts";
import type { SubgraphDefinition } from "../../../packages/soundgraph/src/index.ts";
import { bindingFor, findSampleByAssetId, importSample, loadProjectAssets, type SampleAsset, type SampleBinding } from "./samples.ts";
import {
  decodeBase64, encodeBase64, layoutForGraph, MAX_PROJECT_ASSET_BYTES, parseProject, serializeProject,
  type NodeNames, type ProjectAsset,
} from "./project-file.ts";
import { decodeMonoPcm16Wav, encodeMonoMp3, type AudioFormat, type Mp3Bitrate, type WavSampleRate } from "./audio-export.ts";
import { defaultManualDuration, exportDurationMaximum, exportDurationMinimum, planDraftDuration, planExportDuration } from "./export-duration.ts";
import { resolveRequestedDuration } from "./request-duration.ts";
import {
  compensationCalls, compensationSummary, decodePcm16Wav, levelDeltaDb, levelRenderSeconds,
  levelWindowFromSeconds, levelWindowToSeconds, nextDryGain, peakOf, planReverbLevelCompensation, rmsWindow,
  type LevelMeasurement,
} from "./level-compare.ts";
import { panAt, screenToWorld, zoomAt, type Point, type ViewState } from "./canvas-interaction.ts";
import { hiddenMixerPortIds, mixerInputCount, mixerMaxInputs, nextMixerInputCount } from "./mixer-inputs.ts";
import { groupModules, moduleHint, moduleIdPrefix, moduleLabel, moduleName, moduleVersionLabel } from "./module-palette.ts";
import {
  callNodeCardHeight, parameterOffsetFor, PARAMETER_BASE_TOP, portBlockTopFor, portLayoutOf, portRowCenter,
  type PortLayout,
} from "./subgraph-workspace.ts";
import { diffGraphs, type HistoryEntry, type LayoutSnapshot } from "./history.ts";
import { effectiveInputPorts } from "../../../packages/soundgraph/src/index.ts";
import {
  lockedSampleBindingChange, resolveSampleBindings, sameSampleBindings, snapshotSampleBindings, type SampleBindingSnapshot,
} from "./sample-history.ts";
import { copyNodes, planPaste, type ClipboardSnapshot } from "./clipboard.ts";
import { nodesInRect, placeNodeCards, rectFromPoints, type NodeBox, type Rect } from "./selection.ts";
import { shortcutAction } from "./shortcuts.ts";
import AudioMonitor from "./AudioMonitor.vue";
import LocalModelSettings from "./LocalModelSettings.vue";
import SubgraphPanel from "./SubgraphPanel.vue";
import { localAgentPath, localModelSettingsPath } from "../../../packages/agent-client/src/local-model-settings.ts";
import {
  dominantFrequency, downsampleWaveform, FFT_SIZE, peakDb, type MonitorFrame,
} from "./audio-monitor.ts";
import { connectMonitorBranch, type MonitorBranch } from "./monitor-branch.ts";
import { layerName, moveNodeOperations, soloPreviewGraph } from "./layers.ts";
import {
  createGainEnvelope, envelopeLabel, envelopePolyline, envelopeSecondsAtRatio, envelopeSilenceSeconds,
  envelopeX, envelopeY, moveEnvelopeEnd,
} from "./envelope-edit.ts";

type WireDrag = { from: Endpoint; point: Point };
type NodeDrag = { id: string; offset: Point; beforePositions: LayoutSnapshot };
/** M2-R-10: everything the main canvas needs back after internal definition editing. */
interface MainSnapshot {
  readonly graphId: string;
  readonly graph: SoundGraph;
  readonly positions: LayoutSnapshot;
  readonly nodeNames: NodeNames;
  readonly sampleBindings: Record<string, SampleBinding>;
  readonly activeLayerId: string;
  readonly soloLayerId: string | undefined;
  readonly undoStack: HistoryEntry[];
  readonly redoStack: HistoryEntry[];
  readonly explicitExportDuration: number | undefined;
  readonly catalog: readonly SubgraphDefinition[];
  readonly formalMode: boolean;
  readonly trialEntryRequested: boolean;
}
interface EditingDefinitionState {
  readonly id: string;
  readonly version: string;
  /** Declaration being edited in the panel (ports/parameters/samples). */
  readonly draft: SubgraphDefinition;
}
const graph = ref<SoundGraph>();
const graphId = ref('anae-editor');
const trialMode = ref(false);
const trialDefinitions = ref<readonly SubgraphDefinition[]>([]);
const formalMode = ref(false);
const trialEntryRequested = ref(
  typeof location !== "undefined" && new URLSearchParams(location.search).get("trial") === "subgraph",
);
const definitionOpen = ref(false);
const definitionText = ref('');
const subgraphPanelOpen = ref(false);
const subgraphPanelTab = ref<'definitions' | 'instances' | 'edit'>('definitions');
const editingDefinition = ref<EditingDefinitionState>();
const mainSnapshot = ref<MainSnapshot>();
const definitionLayouts = ref<DefinitionLayouts>({});
const definitionFormats = ref<OpenedProjectState['definitionFormats']>();
const catalogRevision = ref(0);
const panelMessage = ref('');
const portDraft = ref({ kind: 'audio' as 'audio' | 'control' | 'event', direction: 'input' as 'input' | 'output', target: '', name: '' });
const parameterDraft = ref({ target: '', id: '' });
const pendingSlotNodeId = ref<string>();
const slotInput = ref<HTMLInputElement>();
const variantsOpen = ref(false);
const variantSeed = ref(12345);
const variantCandidates = ref<readonly VariantCandidate[]>([]);
const variantError = ref('');
const variantParentSession = ref<number>();
const variantAdoptionInFlight = ref(false);
const activeLayerId = ref('main');
const soloLayerId = ref<string>();
const newLayerName = ref('');
const agentOpen = ref(false);
const agentBusy = ref(false);
const agentApplying = ref(false);
const agentPreviewing = ref(false);
const agentRequesting = ref(false);
const agentError = ref('');
const agentNotice = ref('');
const agentEndpoint = ref(typeof location !== 'undefined' ? new URLSearchParams(location.search).get('agentApi') ?? '' : '');
const agentInstruction = ref(AGENT_INSTRUCTION);
function connectLocalModel(endpoint: string, explicit: boolean) {
  if (explicit || agentEndpoint.value === '') agentEndpoint.value = endpoint;
}
const agentSource = ref<AgentSource>('mock');
const agentTaskId = ref('');
const agentProvider = ref('');
const agentModel = ref('');
const agentGeneration = ref(0);
/** UI ownership token: only the newest request may write notices or status. */
const agentSerial = ref(0);
const agentCancelRequested = ref(false);
const agentBackendStatus = ref('');
const agentDraft = ref<{
  readonly summary: string;
  readonly operations: readonly GraphOperation[];
  readonly draft: SoundGraph;
  readonly sourceGraph: SoundGraph;
  readonly baseGraphId: string;
  readonly baseRevision: number;
  readonly instruction: string;
  readonly source: AgentSource;
  readonly taskId: string;
  readonly model: string;
  readonly layoutArea: Pick<Rect, 'x' | 'y' | 'width'>;
  /** Present when the draft came from a known sound recipe (M4-15). */
  readonly recipe?: RecipeDraftInfo;
  /** Total length named by the instruction; it wins over the analysed end. */
  readonly explicitSeconds?: number;
  /** Plain-language note about the requested length (clamped or unusable). */
  readonly durationNote?: string;
}>();
/** M4-08b: the design plan shown before any node is built. */
const agentPlan = ref<{
  readonly plan: SoundPlan;
  readonly model: string;
  readonly latencyMs: number;
  readonly mode?: string;
  readonly usage?: { readonly promptTokens: number; readonly completionTokens: number; readonly totalTokens: number };
  readonly graphId: string;
  readonly revision: number;
}>();
const agentPlanStatus = ref('');
/**
 * M4-08e ablation switch (`?flow=old|prompt|plan`). `old` skips the plan and
 * uses the legacy build prompt, `prompt` shows the plan but does not send it,
 * `plan` sends it to the build. `?recipes=off` hides the recipes so the plain
 * build path is what the comparison sees.
 */
const agentFlow = ref<'old' | 'prompt' | 'plan'>(readFlow());
const agentRecipesEnabled = ref(readRecipes());
function readFlow(): 'old' | 'prompt' | 'plan' {
  if (typeof location === 'undefined') return 'plan';
  const value = new URLSearchParams(location.search).get('flow');
  return value === 'old' || value === 'prompt' ? value : 'plan';
}
function readRecipes(): boolean {
  if (typeof location === 'undefined') return true;
  return new URLSearchParams(location.search).get('recipes') !== 'off';
}
/** M4-20b: how the finished draft maps onto the planned layers. */
const agentCoverage = ref<readonly LayerCoverage[]>([]);
/** M4-08d: whether the planned shared rhythm is wired and audible. */
const agentRhythm = ref<RhythmCheck>();
/** M4-20b: a failed plan means the build ran unplanned; counted separately. */
const agentPlanFallback = ref(false);
/** M4-20b: provider-reported usage for the plan and build calls. */
const agentUsage = ref<{ plan?: { promptTokens: number; completionTokens: number; totalTokens: number }; build?: { promptTokens: number; completionTokens: number; totalTokens: number } }>({});
/** M4-20b: thinking applies to the plan step of new tasks only. */
const agentThinking = ref(false);
const agentThinkingNote = ref('');

/** M4-20b: usage line for the panel, from the provider's own receipts. */
const usageLine = computed<string>(() => {
  const parts: string[] = [];
  if (agentUsage.value.plan !== undefined) parts.push(`规划 ${agentUsage.value.plan.totalTokens} tokens`);
  if (agentUsage.value.build !== undefined) parts.push(`建图 ${agentUsage.value.build.totalTokens} tokens`);
  return parts.join(' · ');
});
/** Read the saved preference once; the settings dialog writes the same store. */
async function loadThinkingPreference(): Promise<void> {
  try {
    const response = await fetch(localModelSettingsPath, { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) return;
    const value = await response.json() as { thinking?: unknown; provider?: unknown };
    if (typeof value.thinking === 'boolean') agentThinking.value = value.thinking;
  } catch {
    // The editor also runs without the optional local settings service.
  }
}
/** Persist the switch; the backend applies it to new tasks, never the running one. */
async function setThinking(next: boolean): Promise<void> {
  agentThinking.value = next;
  agentThinkingNote.value = next ? '已开启：下一项任务的规划使用低档思考。' : '已关闭：规划沿用常规请求。';
  try {
    const response = await fetch(localModelSettingsPath, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ thinking: next }),
    });
    if (!response.ok) {
      const value = await response.json() as { message?: string };
      agentThinkingNote.value = value.message ?? '深度思考偏好未保存。';
      return;
    }
    const value = await response.json() as { thinking?: unknown };
    if (typeof value.thinking === 'boolean') agentThinking.value = value.thinking;
  } catch {
    agentThinkingNote.value = '无法连接本机设置，偏好只在本次页面生效。';
  }
}
/** M4-08c: real per-layer build results, in the order the layers ran. */
const agentLayers = ref<readonly {
  readonly id: string;
  readonly name: string;
  readonly status: 'done' | 'running' | 'error';
  readonly nodeIds: readonly string[];
  readonly detail: string;
}[]>([]);
const agentLayerHighlight = ref<{ readonly id: string; readonly nodeIds: readonly string[] }>();
/**
 * M4-04b comparison window: one duration, sample rate and channel count shared
 * by the original, the draft and the applied result. It is captured from the
 * draft once and kept after applying, so the three files line up sample for
 * sample even when the export dialog settings change later.
 */
const agentCompare = ref<{
  readonly seconds: number;
  readonly sampleRateHz: WavSampleRate;
  readonly channels: 1 | 2;
  readonly graphId: string;
  readonly baseRevision: number;
  readonly source: SoundGraph;
  readonly draft: SoundGraph;
  applied: boolean;
  appliedRevision: number | undefined;
}>();
const agentCompareStatus = ref('');
let agentPreviewSession: PreviewSession | undefined;
let agentController: AbortController | undefined;
let agentClient: AgentTaskClient | undefined;
const layers = computed<readonly Layer[]>(() => graph.value?.layers ?? []);
const activeLayer = computed(() => layers.value.find(layer => layer.id === activeLayerId.value));
const activeLayerLabel = computed(() => activeLayer.value?.name ?? '未选择');
const modules = ref<readonly NodeDefinition[]>([]);
const positions = ref<Record<string, Point>>({ osc: { x: 45, y: 110 }, '$output': { x: 1010, y: 110 } });
const nodeNames = ref<NodeNames>({});
const selectedIds = ref<string[]>([]);
const marquee = ref<{ anchor: Point; current: Point; startClient: Point; moved: boolean }>();
const contextMenu = ref<{ nodeId: string; x: number; y: number }>();
const detailsOpen = ref(false);
const detailsNodeId = ref<string>();
const renaming = ref<{ nodeId: string; name: string }>();
const clearConfirmOpen = ref(false);
const clipboard = ref<ClipboardSnapshot>();
let suppressContextMenu = false;
const pendingModule = ref<{ id: string; version: string }>();
const message = ref("从模块列表拖到画布，或点击模块后点击画布放置。");
const canvas = ref<HTMLElement>();
const viewport = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const definitionInput = ref<HTMLInputElement>();
const sampleInput = ref<HTMLInputElement>();
const rebindInput = ref<HTMLInputElement>();
const pendingRebindId = ref<string>();
const sampleBindings = ref<Record<string, SampleBinding>>({});
const exportOpen = ref(false);
const audioExportOpen = ref(false);
const audioFormat = ref<AudioFormat>('wav');
const audioSampleRate = ref<WavSampleRate>(48000);
const audioChannels = ref<1 | 2>(1);
/** What the file will actually contain: MP3 is always mono. */
const effectiveChannels = computed<1 | 2>(() => audioFormat.value === 'mp3' ? 1 : audioChannels.value);
function changeChannels(event: Event) {
  if (audioFormat.value === 'mp3') return;
  audioChannels.value = Number((event.target as HTMLSelectElement).value) === 2 ? 2 : 1;
}
const lockedSampleRate = ref<WavSampleRate>(48000);
const audioBitrate = ref<Mp3Bitrate>(128);
const exporting = ref(false);
const exportStatus = ref('');
const durationMode = ref<'auto' | 'manual' | 'silent' | 'error'>('manual');
const autoDuration = ref<number>();
const exportDuration = ref(defaultManualDuration);
/** Total length carried from an Agent instruction into the applied export. */
const explicitExportDuration = ref<number>();
const durationError = ref('');
const exportSnapshot = ref<SoundGraph>();
const exportRevision = ref<number>();
const projectSession = ref(0);
const workspaceInspector = ref<HTMLElement>();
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
const panning = ref<{ pointerId: number; start: Point; origin: Point; moved: boolean }>();
const drafts = ref<Record<string, number>>({});
const draftVersions = new Map<string, number>();
const envelopeWidth = 200;
const envelopeHeight = 44;
const envelopeDrag = ref<{ nodeId: string; pointerId: number; seconds: number; left: number; width: number }>();
function gainEnvelope(node: NodeInstance) {
  return node.moduleId === 'anae.gain' ? node.envelopes?.gain : undefined;
}
function envelopeLocked(node: NodeInstance) { return node.locked === true || layerLocked(node); }
function envelopeDraftSeconds(node: NodeInstance): number | null {
  const draft = envelopeDrag.value;
  if (draft?.nodeId === node.id) return draft.seconds;
  return envelopeSilenceSeconds(gainEnvelope(node), node.parameters.gain);
}
function envelopePoints(node: NodeInstance) {
  const points = gainEnvelope(node);
  if (points === undefined) return undefined;
  const draft = envelopeDrag.value;
  return draft?.nodeId === node.id ? moveEnvelopeEnd(points, draft.seconds) : points;
}
function envelopeCurve(node: NodeInstance) {
  return envelopePolyline(envelopePoints(node), envelopeWidth, envelopeHeight);
}
function envelopeHandle(node: NodeInstance) {
  const seconds = envelopeDraftSeconds(node);
  return seconds === null ? undefined : { x: envelopeX(seconds, envelopeWidth), y: envelopeHeight };
}
function envelopeSummary(node: NodeInstance) {
  return envelopeLabel(envelopeDraftSeconds(node));
}
function controlPortLabel(portId: string) {
  return portId === 'modulationIn' ? '调制' : portId;
}
const timelineEvents = computed(() => graph.value?.timeline ?? []);
const eventTargets = computed(() => (graph.value?.nodes ?? []).flatMap(node => {
  const definition = defFor(node.moduleId, node.moduleVersion);
  return (definition?.inputs ?? []).filter(port => port.kind === 'event')
    .map(port => ({ nodeId: node.id, portId: port.id, label: `${label(node.id)} · ${eventAction(port.id)}` }));
}));
const timelineDraft = ref({ target: '', seconds: 0.2 });
function eventAction(portId: string) {
  if (portId === 'open') return '开门';
  if (portId === 'close') return '关门';
  return portId;
}
function eventLabel(event: TimelineEvent) {
  if (event.type !== 'trigger') return `${event.timeSeconds.toFixed(2)} 秒 · 参数事件`;
  const target = eventTargets.value.find(item => item.nodeId === event.target.nodeId && item.portId === event.target.portId);
  return `${event.timeSeconds.toFixed(2)} 秒 · ${target ? target.label : `${label(event.target.nodeId)} · ${event.target.portId}`}`;
}
async function addTimelineEvent() {
  const [nodeId, portId] = timelineDraft.value.target.split('|');
  if (!nodeId || !portId) { message.value = '请先选择事件目标。'; return; }
  const seconds = Math.round(Number(timelineDraft.value.seconds) * 1000) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 100) { message.value = '事件时间须在 0–100 秒之间。'; return; }
  const event: TimelineEvent = { id: crypto.randomUUID(), type: 'trigger', timeSeconds: seconds, target: { nodeId, portId } };
  const ok = await commit([{ type: 'timeline.add', event }], `添加${eventAction(portId)}事件`);
  if (ok) message.value = `已在 ${seconds.toFixed(2)} 秒添加${eventAction(portId)}事件。`;
}
function removeTimelineEvent(event: TimelineEvent) {
  return commit([{ type: 'timeline.remove', eventId: event.id }], '删除时间线事件');
}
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
  suppressContextMenu = false;
  closeContextMenu();
  cancel();
  panning.value = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: { ...pan.value }, moved: false };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function stopPan() {
  if (panning.value?.moved) suppressContextMenu = true;
  panning.value = undefined;
}

const wireDrag = ref<WireDrag>();
const nodeDrag = ref<NodeDrag>();
const playing = ref(false);
const errors = ref<Record<string, string>>({});
let session: PreviewSession | undefined;
let controller: AbortController | undefined;
let playGeneration = 0;
let queue: Promise<unknown> = Promise.resolve();
type MonitorState = "idle" | "live" | "unavailable";
const monitorState = ref<MonitorState>("idle");
const monitorFrame = shallowRef<MonitorFrame>();
let monitorHandle: MonitorBranch | undefined;
let monitorRaf: number | undefined;

function stopMonitor(state: MonitorState = "idle") {
  if (monitorRaf !== undefined) cancelAnimationFrame(monitorRaf);
  monitorRaf = undefined;
  try { monitorHandle?.disconnect(); } catch { /* already disconnected */ }
  monitorHandle = undefined;
  monitorFrame.value = undefined;
  monitorState.value = state;
}

function attachMonitor(output: AudioNode) {
  stopMonitor("idle");
  try {
    const context = output.context;
    const handle = connectMonitorBranch(output, context);
    monitorHandle = handle;
    const left = handle.left;
    const right = handle.right;
    for (const analyser of [left, right]) {
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;
    }
    const timeLeft = new Float32Array(left.fftSize);
    const timeRight = new Float32Array(right.fftSize);
    const spectrumLeft = new Float32Array(left.frequencyBinCount);
    const spectrumRight = new Float32Array(right.frequencyBinCount);
    monitorState.value = "live";
    const sampleRate = context.sampleRate;
    const loop = () => {
      if (monitorState.value !== "live") return;
      left.getFloatTimeDomainData(timeLeft);
      right.getFloatTimeDomainData(timeRight);
      left.getFloatFrequencyData(spectrumLeft);
      right.getFloatFrequencyData(spectrumRight);
      const peakLeft = peakDb(timeLeft);
      const peakRight = peakDb(timeRight);
      monitorFrame.value = {
        sampleRate,
        fftSize: left.fftSize,
        peakDb: [peakLeft, peakRight],
        dominantHz: [
          dominantFrequency(spectrumLeft, sampleRate, left.fftSize, peakLeft === null || peakLeft <= -100),
          dominantFrequency(spectrumRight, sampleRate, right.fftSize, peakRight === null || peakRight <= -100),
        ],
        waveform: [downsampleWaveform(timeLeft), downsampleWaveform(timeRight)],
        spectrumDb: [new Float32Array(spectrumLeft), new Float32Array(spectrumRight)],
      };
      monitorRaf = requestAnimationFrame(loop);
    };
    loop();
  } catch {
    stopMonitor("unavailable");
  }
}
const undoStack = ref<HistoryEntry[]>([]);
const redoStack = ref<HistoryEntry[]>([]);
const snapshotPositions = (): LayoutSnapshot => Object.fromEntries(Object.entries(positions.value).map(([id, point]) => [id, { ...point }]));
const restorePositions = (snapshot: LayoutSnapshot) => { positions.value = Object.fromEntries(Object.entries(snapshot).map(([id, point]) => [id, { ...point }])); };
const samePositions = (left: LayoutSnapshot, right: LayoutSnapshot) => JSON.stringify(left) === JSON.stringify(right);
const defFor = (id: string, version: string) => modules.value.find(m => m.id === id && m.version === version);
const inputCount = (node: NodeInstance) => node.moduleId === 'anae.mixer' ? nodeInputs(node).length : 0;
const mixerCardHeight = (node: NodeInstance) => Math.max(155, 70 + inputCount(node) * 22 + 34);
const layerLocked = (node: NodeInstance) => graph.value?.layers.some(layer => layer.id === node.layerId && layer.locked) ?? false;
const nodeLayerLabel = (node: NodeInstance) => layerName(graph.value!, node.layerId);
const layerNodeCount = (layerId: string) => graph.value?.nodes.filter(node => node.layerId === layerId).length ?? 0;
function addLayer() {
  const name = newLayerName.value.trim();
  if (name.length === 0) { message.value = '请先填写声层名称。'; return; }
  const id = `layer-${crypto.randomUUID()}`;
  return commit(
    [{ type: 'layer.add', layer: { id, name, locked: false } }],
    `添加声层 ${name}`,
    () => { activeLayerId.value = id; newLayerName.value = ''; },
  ).then(ok => {
    if (ok) message.value = `已添加声层「${name}」，新节点会放入这一层。声层新增暂不进入撤销。`;
    return ok;
  });
}
function toggleLayerLock(layer: Layer) {
  const name = layer.name;
  return commit(
    [{ type: 'layer.lock.set', layerId: layer.id, locked: !layer.locked }],
    `${layer.locked ? '解锁' : '锁定'}声层 ${name}`,
  ).then(ok => {
    if (ok) message.value = `声层「${name}」已${layer.locked ? '解锁' : '锁定'}。`;
    return ok;
  });
}
async function changeNodeLayer(nodeId: string, event: Event) {
  const target = (event.target as HTMLSelectElement).value;
  const node = graph.value?.nodes.find(item => item.id === nodeId);
  if (!graph.value || !node || target === node.layerId) return;
  const plan = moveNodeOperations(graph.value, nodeId, target);
  if (!plan.ok) {
    message.value = `无法移动：${plan.error.code} · ${plan.error.message}`;
    (event.target as HTMLSelectElement).value = node.layerId ?? '';
    return;
  }
  if (plan.value.length === 0) return;
  const ok = await commit(plan.value as [GraphOperation, ...GraphOperation[]], `移动${label(nodeId)}到${layerName(graph.value, target)}`);
  if (ok) message.value = `${label(nodeId)} 已移动到声层「${layerName(graph.value!, target)}」。`;
  else (event.target as HTMLSelectElement).value = node.layerId ?? '';
}
function toggleSolo(layerId: string) {
  soloLayerId.value = soloLayerId.value === layerId ? undefined : layerId;
  if (soloLayerId.value === undefined) message.value = '已切回整体混音试听。';
  else message.value = `独奏声层「${layerName(graph.value!, soloLayerId.value)}」，点「试听」检查这一层。`;
  if (playing.value) { stop(); void play(); }
}
function toggleNodeLock(node: NodeInstance) {
  return queueEdit(async current => {
    const name = label(node.id);
    const locked = current.nodes.find(candidate => candidate.id === node.id)?.locked === true;
    if (!await apply(current, [{ type: 'node.lock.set', nodeId: node.id, locked: !locked }])) return false;
    redoStack.value = [];
    message.value = `${name} 已${locked ? '解锁' : '锁定'}。`;
    return true;
  });
}
function nodeInputs(node: NodeInstance) {
  const def = defFor(node.moduleId, node.moduleVersion);
  if (!def) return [];
  const ports = effectiveInputPorts(node, def);
  return ports.ok ? ports.value : def.inputs;
}
function nodeOutputs(node: NodeInstance) {
  return defFor(node.moduleId, node.moduleVersion)?.outputs ?? [];
}
/** Shared port-row geometry: the card template and `coords` both use it. */
function nodePortLayout(node: NodeInstance): PortLayout {
  return portLayoutOf(nodeInputs(node), nodeOutputs(node));
}
function portRowOffset(node: NodeInstance): number {
  return parameterOffsetFor(nodePortLayout(node));
}
function inputPortRows(node: NodeInstance) {
  return nodePortLayout(node).inputs;
}
function outputPortRows(node: NodeInstance) {
  return nodePortLayout(node).outputs;
}
function firstParameterStyle(node: NodeInstance, index: number): Record<string, string> | undefined {
  if (index !== 0) return undefined;
  const offset = portRowOffset(node);
  return offset > 0 ? { marginTop: `${PARAMETER_BASE_TOP + offset}px` } : undefined;
}
function nodeModuleName(node: NodeInstance) {
  return moduleLabel({ id: node.moduleId, version: node.moduleVersion });
}
function nodeParameters(node: NodeInstance) {
  const def = defFor(node.moduleId, node.moduleVersion);
  return def ? def.parameters.filter(parameter => (
    (node.moduleId !== 'anae.mixer' || parameter.id !== 'inputs')
    && (node.moduleId !== 'anae.sample-player' || parameter.id !== 'sampleId')
  )) : [];
}
function parameterLabel(node: NodeInstance, parameterId: string) {
  if (node.moduleId.startsWith('anae.subgraph.')) {
    if (parameterId === 'pitchHz') return '音高';
    if (parameterId === 'intensity') return '强度';
  }
  if (node.moduleId === 'anae.fm') {
    if (parameterId === 'frequency') return '载波频率';
    if (parameterId === 'ratio') return '调制比';
    if (parameterId === 'depth') return '调制深度';
  }
  if (node.moduleId === 'anae.modal-resonator') {
    if (parameterId === 'frequency') return '共振频率';
    if (parameterId === 'decay') return '衰减';
  }
  if (parameterId === 'frequency') {
    if (node.moduleId === 'anae.bandpass' || node.moduleId === 'anae.notch' || node.moduleId === 'anae.parametric-eq') return '中心频率';
    if (node.moduleId === 'anae.lowpass' || node.moduleId === 'anae.highpass') return '截止频率';
    return '频率';
  }
  if (parameterId === 'resonance') return '共振量';
  if (parameterId === 'q') return 'Q';
  if (parameterId === 'drive') return 'Drive';
  if (parameterId === 'timeMs') return '延迟时间';
  if (parameterId === 'tailSeconds') return '尾音长度';
  if (parameterId === 'threshold') return '阈值';
  if (parameterId === 'ratio') return '比例';
  if (parameterId === 'ceiling') return '峰值上限';
  if (parameterId === 'feedback') return '反馈';
  if (parameterId === 'wet') return '干湿比例';
  if (parameterId === 'gain') return '增益';
  return parameterId;
}
function parameterUnit(node: NodeInstance, parameter: NodeDefinition['parameters'][number]) {
  if (node.moduleId === 'anae.delay' && parameter.id === 'timeMs') return 'ms';
  if (node.moduleId === 'anae.limiter' && parameter.id === 'ceiling') return 'dBFS';
  return parameter.unit;
}
function parameterStep(node: NodeInstance, parameter: NodeDefinition['parameters'][number]) {
  if (parameter.id === 'frequency' || parameter.id === 'pitchHz' || (node.moduleId === 'anae.delay' && parameter.id === 'timeMs')) return 1;
  return 0.01;
}
const moduleGroups = computed(() => groupModules(modules.value));
function defaultLabel(id: string) {
  if (id === '$output') return '输出';
  const node = graph.value?.nodes.find(n => n.id === id); if (!node) return id;
  const siblings = graph.value!.nodes.filter(n => n.moduleId === node.moduleId);
  const base = nodeModuleName(node);
  return `${base} ${siblings.findIndex(n => n.id === id) + 1}`;
}
function label(id: string) {
  if (id === '$output') return '输出';
  return nodeNames.value[id] ?? defaultLabel(id);
}
function nodeCardHeight(node: NodeInstance) {
  if (node.moduleId === 'anae.mixer') return mixerCardHeight(node);
  const layout = nodePortLayout(node);
  // M2-R-10: call nodes stack one row per external port; their card must grow
  // with the port rows and public parameter rows instead of the fixed height.
  if (node.moduleId.startsWith('anae.subgraph.')) {
    return callNodeCardHeight(layout.rowCount, nodeParameters(node).length);
  }
  const base = node.moduleId === 'anae.gain' ? 232 : 155;
  // Multi-row cards push the parameters below the last port row.
  return base + parameterOffsetFor(layout);
}
const selectedSet = computed(() => new Set(selectedIds.value));
const nodeBoxes = computed<NodeBox[]>(() => (graph.value?.nodes ?? []).map(node => ({
  id: node.id, x: positions.value[node.id]?.x ?? 20, y: positions.value[node.id]?.y ?? 20, width: 220, height: nodeCardHeight(node),
})));
const marqueeRect = computed(() => marquee.value?.moved ? rectFromPoints(marquee.value.anchor, marquee.value.current) : undefined);
const detailsNode = computed(() => graph.value?.nodes.find(node => node.id === detailsNodeId.value));
const detailsLocked = computed(() => detailsNode.value ? detailsNode.value.locked === true || layerLocked(detailsNode.value) : false);
const menuNode = computed(() => graph.value?.nodes.find(node => node.id === contextMenu.value?.nodeId));
function setSelection(ids: readonly string[]) {
  const existing = new Set(graph.value?.nodes.map(node => node.id));
  selectedIds.value = [...new Set(ids.filter(id => existing.has(id)))];
}
function blurActiveInput() {
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && active.closest('input, textarea, select')) active.blur();
}
function clearSelection() { selectedIds.value = []; }
function pruneSelection() {
  setSelection(selectedIds.value);
  if (detailsNodeId.value !== undefined && detailsOpen.value && !graph.value?.nodes.some(node => node.id === detailsNodeId.value)) detailsOpen.value = false;
}
function selectNode(event: PointerEvent, id: string) {
  if (event.button !== 0) return;
  const target = event.target as Element | null;
  if (target?.closest('button, input, select, textarea, .port')) return;
  blurActiveInput();
  setSelection([id]);
}
const coords = (id: string, side: 'in' | 'out', portId?: string): Point => {
  const p = positions.value[id] ?? { x: 20, y: 20 };
  if (side === 'out') {
    const node = graph.value?.nodes.find(n => n.id === id);
    const y = node
      ? portRowCenter(nodePortLayout(node), 'out', portId ?? '', portBlockTopFor(node.moduleId))
      : 80;
    return { x: p.x + 220, y: p.y + y };
  }
  const node = graph.value?.nodes.find(n => n.id === id);
  if (!node) return { x: p.x, y: p.y + 80 };
  // The $output card keeps its single fixed input row.
  const y = id === '$output'
    ? 80
    : portRowCenter(nodePortLayout(node), 'in', portId ?? '', portBlockTopFor(node.moduleId));
  return { x: p.x, y: p.y + y };
};
const path = (a: Point, b: Point) => { const dx = Math.max(50, Math.abs(b.x - a.x) * 0.45); return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`; };
const connections = computed(() => graph.value?.connections ?? []);
const connectionSummary = computed(() => [...connections.value.map(c => ({ id: c.id, text: `${label(c.from.nodeId)} → ${label(c.to.nodeId)}` })), ...(graph.value?.output ? [{ id: '$output', text: `${label(graph.value.output.nodeId)} → 输出` }] : [])]);
async function refresh() { const result = await engine.readGraph(graphId.value); if (result.ok) graph.value = result.value; }
function queueEdit(edit: (current: SoundGraph) => Promise<boolean>): Promise<boolean> {
  const epoch = projectSession.value;
  const task = queue.then(async () => {
    if (epoch !== projectSession.value) { message.value = '工程已切换，操作已取消。'; return false; }
    return graph.value ? edit(graph.value) : false;
  }).catch(() => { message.value = '保存失败，请重试。'; return false; });
  queue = task;
  return task;
}
async function apply(current: SoundGraph, operations: [GraphOperation, ...GraphOperation[]]): Promise<boolean> {
  const payload = JSON.parse(JSON.stringify(operations)) as [GraphOperation, ...GraphOperation[]];
  const result = await engine.apply({ schemaVersion: '0.2.0', type: 'graph.apply', commandId: crypto.randomUUID(), graphId: current.graphId, expectedRevision: current.revision, operations: payload });
  if (!result.ok) {
    message.value = `无法保存：${result.error.code} · ${result.error.message}`;
    return false;
  }
  await refresh();
  message.value = '修改已保存。';
  return true;
}
function commit(
  operations: [GraphOperation, ...GraphOperation[]], label: string, afterApply?: () => void,
  guard?: (current: SoundGraph) => string | null,
  catalog?: { readonly before: readonly SubgraphDefinition[]; readonly after: readonly SubgraphDefinition[] },
): Promise<boolean> {
  return queueEdit(async current => {
    const blocked = guard?.(current);
    if (blocked !== null && blocked !== undefined) {
      message.value = blocked;
      return false;
    }
    const positionsBefore = snapshotPositions();
    const namesBefore = snapshotNames();
    const bindingsBefore = snapshotBindings();
    const durationBefore = explicitExportDuration.value;
    if (!await apply(current, operations)) return false;
    afterApply?.();
    const diff = diffGraphs(current, graph.value ?? current, modules.value);
    const positionsAfter = snapshotPositions();
    const namesAfter = snapshotNames();
    const bindingsAfter = snapshotBindings();
    const durationAfter = explicitExportDuration.value;
    const catalogChanged = catalog !== undefined
      && JSON.stringify(catalog.before) !== JSON.stringify(catalog.after);
    if (diff.undo.length === 0 && diff.redo.length === 0 && samePositions(positionsBefore, positionsAfter)
      && JSON.stringify(namesBefore) === JSON.stringify(namesAfter)
      && sameSampleBindings(bindingsBefore, bindingsAfter) && durationBefore === durationAfter
      && !catalogChanged) return true;
    undoStack.value.push({
      ...diff, positionsBefore, positionsAfter, namesBefore, namesAfter, bindingsBefore, bindingsAfter, label,
      ...(catalogChanged ? { catalog: { before: catalog!.before, after: catalog!.after } } : {}),
      ...(durationBefore === durationAfter ? {} : { explicitDuration: { before: durationBefore, after: durationAfter } }),
    });
    redoStack.value = [];
    return true;
  });
}
function stopAgentPreview() {
  agentPreviewSession?.stop();
  agentPreviewSession = undefined;
  agentPreviewing.value = false;
}
function abortAgentRequest() {
  agentGeneration.value += 1;
  agentCancelRequested.value = true;
  agentController?.abort();
  agentController = undefined;
  agentRequesting.value = false;
}
function clearAgentDraft() {
  const hadDraft = agentDraft.value !== undefined;
  stopAgentPreview();
  agentSerial.value += 1;
  abortAgentRequest();
  agentDraft.value = undefined;
  agentCompare.value = undefined;
  agentCompareStatus.value = '';
  agentError.value = '';
  agentNotice.value = hadDraft ? '工程已切换，未应用的 Agent 草稿已丢弃。' : '';
  if (hadDraft) pushChat('system', '工程已切换，未应用的 Agent 草稿已丢弃。');
  agentBusy.value = false;
  agentApplying.value = false;
  agentTaskId.value = '';
  agentModel.value = '';
  agentBackendStatus.value = '';
}
async function openAgentDraft() {
  agentOpen.value = true;
  agentError.value = '';
  agentNotice.value = '';
  await nextTick();
  workspaceInspector.value?.scrollTo({ top: 0 });
}
function agentCheckpoint(generation: number, graphId: string, revision: number): ReplyCheckpoint {
  return { generation, projectSession: projectSession.value, graphId, revision };
}
function replyStillValid(expected: ReplyCheckpoint): boolean {
  const current = graph.value;
  if (current === undefined) return false;
  return canAcceptReply(
    agentCheckpoint(agentGeneration.value, current.graphId, current.revision),
    expected,
  );
}
/** Draft preview and export share the formal canvas duration plan. */
const agentDraftPlan = computed(() => {
  const draft = agentDraft.value?.draft;
  if (draft === undefined) return undefined;
  return planExportDuration(analyzeExport(draft, audioSampleRate.value), audioSampleRate.value);
});
const agentDraftSeconds = computed<number>(() => {
  const draft = agentDraft.value?.draft;
  if (draft === undefined) return defaultManualDuration;
  const explicit = agentDraft.value?.explicitSeconds;
  if (explicit !== undefined) return explicit;
  return planDraftDuration(analyzeExport(draft, audioSampleRate.value), audioSampleRate.value, Number(exportDuration.value));
});
/** Say which duration rule produced the draft window, including the fallbacks. */
const agentDraftDurationNote = computed<string>(() => {
  const pending = agentDraft.value;
  if (pending === undefined) return '';
  if (pending.explicitSeconds !== undefined) {
    const head = `按文字要求的总时长 ${pending.explicitSeconds.toFixed(3)} 秒：试听、草稿 WAV 与应用后导出都用这个长度；混响尾长仍由节点参数决定。`;
    return pending.durationNote === undefined ? head : `${head}${pending.durationNote}`;
  }
  if (pending.durationNote !== undefined) return pending.durationNote;
  const plan = agentDraftPlan.value;
  if (plan === undefined) return '';
  if (plan.mode === 'silent') return `草稿全程静音：正式导出会提示无可导出声音，草稿试听与导出回退到 ${defaultManualDuration.toFixed(2)} 秒。`;
  if (plan.mode === 'error') return `草稿时长分析失败（${plan.message}）：试听与导出回退到 ${defaultManualDuration.toFixed(2)} 秒。`;
  if (plan.mode === 'manual') return `持续音：试听与导出使用画布的手动时长 ${agentDraftSeconds.value.toFixed(3)} 秒（与正式导出一致）。`;
  return `自动时长 ${plan.seconds.toFixed(3)} 秒，含混响尾部；试听、草稿 WAV 与正式导出使用同一时长与设置。`;
});
const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const agentDraftStale = computed<string | null>(() => {
  const pending = agentDraft.value;
  const current = graph.value;
  if (pending === undefined || current === undefined) return null;
  return draftStaleReason(
    { graphId: current.graphId, revision: current.revision },
    { graphId: pending.baseGraphId, revision: pending.baseRevision },
  );
});
/**
 * Wait for the task while reading events by cursor. A failed page keeps the
 * cursor, so the next poll resumes instead of replaying or skipping steps.
 */
async function waitForTaskWithProgress(
  client: AgentTaskClient, taskId: string, serial: number,
): Promise<Awaited<ReturnType<AgentTaskClient["snapshot"]>>> {
  const deadline = Date.now() + 32000;
  const session = projectSession.value;
  // Every async response must still belong to this request, task and session.
  const stillMine = () => agentSerial.value === serial
    && !agentCancelRequested.value
    && projectSession.value === session
    && agentProgress.value?.taskId === taskId;
  const cancelled = { ok: false as const, error: { code: "CANCELLED" as const, message: "The suggestion request was cancelled." } };
  let failures = 0;
  while (Date.now() < deadline) {
    if (!stillMine()) return cancelled;
    const progress = agentProgress.value;
    if (progress !== undefined && progress.taskId === taskId) {
      const page = await client.events(taskId, progress.cursor);
      if (!stillMine()) return cancelled;
      if (page.ok && agentProgress.value !== undefined) {
        agentProgress.value = reduceProgress(agentProgress.value, page.value.events);
      }
    }
    const snapshot = await client.snapshot(taskId);
    if (!stillMine()) return cancelled;
    if (!snapshot.ok) {
      // A dropped connection is not a failed task: keep the cursor and retry.
      if (snapshot.error.code === "CANCELLED" || snapshot.error.code === "NOT_FOUND") return snapshot;
      failures += 1;
      if (failures > 30) return snapshot;
      await sleep(300);
      continue;
    }
    failures = 0;
    if (snapshot.value.terminal) {
      const current = agentProgress.value;
      if (current !== undefined && current.taskId === taskId) {
        // The snapshot carries the full event list of this task; reducing it is
        // race-free even when the last events page is fetched a moment early.
        const withSnapshot = reduceProgress(current, snapshot.value.events);
        const tail = await client.events(taskId, withSnapshot.cursor);
        if (!stillMine()) return cancelled;
        agentProgress.value = tail.ok ? reduceProgress(withSnapshot, tail.value.events) : withSnapshot;
      }
      return snapshot;
    }
    await sleep(220);
  }
  return { ok: false, error: { code: "INTERNAL", message: "Agent task did not finish in time." } };
}
type AgentChatMessage = { role: 'user' | 'assistant' | 'system'; text: string; at: string };
const agentChat = ref<AgentChatMessage[]>([]);
/** Live, de-duplicated task progress for the current request only. */
const agentProgress = ref<AgentProgress>();
const agentReplayCount = ref(0);
const agentReplaySteps = computed(() => agentDraft.value === undefined
  ? []
  : replaySteps(agentDraft.value.operations as unknown as Record<string, unknown>[]));
const agentReplayActive = computed(() => agentReplayCount.value === 0
  ? undefined
  : agentReplaySteps.value[agentReplayCount.value - 1]);
function pushChat(role: AgentChatMessage['role'], text: string): void {
  const at = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  agentChat.value = [...agentChat.value, { role, text, at }].slice(-40);
}
/** Draft nodes that do not exist in the formal graph yet. */
const agentDraftNodes = computed(() => {
  const draft = agentDraft.value?.draft;
  if (draft === undefined) return [];
  const formal = new Set((graph.value?.nodes ?? []).map(node => node.id));
  return draft.nodes.filter(node => !formal.has(node.id));
});
/** Draft connections that are not in the formal graph. */
const agentDraftConnections = computed(() => {
  const draft = agentDraft.value?.draft;
  if (draft === undefined) return [];
  const known = new Set((graph.value?.connections ?? []).map(connection => connection.id));
  return draft.connections.filter(connection => !known.has(connection.id));
});
/** Formal nodes whose parameters or envelopes the draft would change. */
const agentDraftChangedNodeIds = computed(() => {
  const draft = agentDraft.value?.draft;
  const current = graph.value;
  if (draft === undefined || current === undefined) return new Set<string>();
  const changed = new Set<string>();
  for (const node of draft.nodes) {
    const before = current.nodes.find(candidate => candidate.id === node.id);
    if (before === undefined) continue;
    if (JSON.stringify(before.parameters) !== JSON.stringify(node.parameters)) changed.add(node.id);
    if (JSON.stringify(before.envelopes ?? {}) !== JSON.stringify(node.envelopes ?? {})) changed.add(node.id);
  }
  return changed;
});
function agentCardHeight(node: NodeInstance): number {
  const parameterCount = defFor(node.moduleId, node.moduleVersion)?.parameters.length ?? 0;
  return Math.max(nodeCardHeight(node), 88 + parameterCount * 90);
}
function draftLayoutArea(): Pick<Rect, 'x' | 'y' | 'width'> {
  const element = viewport.value;
  if (!element) return { x: 35, y: 65, width: 1050 };
  const origin = viewportOrigin();
  const start = screenToWorld({ x: origin.left + 32, y: origin.top + 28 }, origin, viewState.value);
  return { ...start, width: Math.max(220, (element.clientWidth - 64) / viewState.value.zoom) };
}
const agentDraftNewPositions = computed<Record<string, Point>>(() => {
  const pending = agentDraft.value;
  if (pending === undefined || agentDraftNodes.value.length === 0) return {};
  const occupied = (graph.value?.nodes ?? []).map(node => ({
    id: node.id, ...(positions.value[node.id] ?? { x: 20, y: 20 }), width: 220, height: agentCardHeight(node),
  }));
  const output = positions.value['$output'] ?? { x: 1010, y: 110 };
  occupied.push({ id: '$output', ...output, width: 220, height: 155 });
  return placeNodeCards(agentDraftNodes.value.map(node => ({ id: node.id, height: agentCardHeight(node) })), occupied, pending.layoutArea);
});
const agentDraftPositions = computed(() => ({ ...positions.value, ...agentDraftNewPositions.value }));
function revealAgentCards(newPositions: Record<string, Point>): void {
  const element = viewport.value;
  const points = Object.values(newPositions);
  const first = points[0];
  if (!element || first === undefined) return;
  const visible = points.some(point => {
    const x = pan.value.x + (point.x + 16) * zoom.value;
    const y = pan.value.y + (point.y + 14) * zoom.value;
    return x >= 12 && x <= element.clientWidth - 16 && y >= 12 && y <= element.clientHeight - 48;
  });
  if (visible) return;
  pan.value = {
    x: element.clientWidth * 0.55 - (first.x + 110) * zoom.value,
    y: Math.min(96, element.clientHeight * 0.25) - first.y * zoom.value,
  };
}
function draftCoords(id: string, side: 'in' | 'out'): Point {
  const point = agentDraftPositions.value[id] ?? { x: 20, y: 20 };
  return side === 'out' ? { x: point.x + 220, y: point.y + 80 } : { x: point.x, y: point.y + 80 };
}
function draftParameterText(node: SoundGraph['nodes'][number]): string {
  const parameters = Object.entries(node.parameters).map(([key, value]) => `${key}=${value}`);
  return parameters.length === 0 ? '无参数' : parameters.join('，');
}
function draftChangeLines(): string[] {
  const draft = agentDraft.value?.draft;
  if (draft === undefined) return [];
  const current = graph.value;
  const before = new Map((current?.nodes ?? []).map(node => [node.id, node]));
  const lines: string[] = [];
  for (const node of agentDraftNodes.value) {
    lines.push(`新增 ${node.id}（${node.moduleId}，${draftParameterText(node)}）`);
  }
  for (const connection of agentDraftConnections.value) {
    lines.push(`连线 ${connection.from.nodeId}.${connection.from.portId} → ${connection.to.nodeId}.${connection.to.portId}`);
  }
  for (const node of draft.nodes) {
    const old = before.get(node.id);
    if (old === undefined) continue;
    for (const [key, value] of Object.entries(node.parameters)) {
      if (old.parameters[key] !== value) lines.push(`参数 ${node.id}.${key}：${old.parameters[key] ?? '默认'} → ${value}`);
    }
    if (JSON.stringify(old.envelopes ?? {}) !== JSON.stringify(node.envelopes ?? {})) lines.push(`包络 ${node.id} 有变化`);
  }
  const output = draft.output;
  if (output !== null && (current?.output === null || current?.output?.nodeId !== output.nodeId || current?.output?.portId !== output.portId)) {
    lines.push(`输出 → ${output.nodeId}.${output.portId}`);
  }
  return lines;
}
type PendingDraft = NonNullable<typeof agentDraft.value>;
function draftStillCurrent(pending: PendingDraft, generation: number): boolean {
  return agentDraft.value === pending
    && agentGeneration.value === generation
    && agentDraftStale.value === null;
}
function staleActionBlocked(action: string): boolean {
  const reason = agentDraftStale.value;
  if (reason === null) return false;
  agentError.value = `${reason}（${action}已阻止）`;
  return true;
}
/**
 * Cancel the backend task bound to the request that owns `serial`. The backend
 * call always happens; the UI is only updated while that request still owns the
 * panel. A late task ID is cancelled here as soon as it arrives.
 */
async function settleCancelled(
  client: AgentTaskClient, taskId: string, serial: number, announce: boolean,
): Promise<void> {
  const cancelled = await client.cancel(taskId);
  let statusText = 'unknown';
  if (cancelled.ok && cancelled.value.terminal !== undefined) statusText = cancelled.value.terminal;
  else {
    const settled = await client.waitForTerminal(taskId, { timeoutMs: 1500, pollMs: 120 });
    if (settled.ok) statusText = settled.value.status;
  }
  // A newer request owns the panel: keep the backend cancellation, drop the UI.
  if (agentSerial.value !== serial) return;
  agentBackendStatus.value = statusText;
  if (!announce) return;
  if (statusText === 'cancelled') {
    agentNotice.value = `已取消 ${taskId}；后端任务已结束（cancelled），结果已丢弃。`;
  } else if (statusText === 'succeeded' || statusText === 'failed') {
    agentNotice.value = `已请求取消 ${taskId}，但后端任务已结束（${statusText}），结果已丢弃。`;
  } else {
    agentNotice.value = `已请求取消 ${taskId}，暂时无法确认后端状态，结果已丢弃。`;
  }
  // Pull the final events for this task only, so progress ends at its real
  // terminal state without touching a newer task's progress.
  if (agentProgress.value?.taskId === taskId) {
    const page = await client.events(taskId, agentProgress.value.cursor);
    if (page.ok) agentProgress.value = reduceProgress(agentProgress.value, page.value.events);
  }
}
function recipeParameterText(info: RecipeDraftInfo): string {
  return Object.entries(info.parameters).map(([key, value]) => `${key} ${value}`).join('，');
}
/** One readable line per plan layer, plus which layers share a rhythm. */
function planChatText(plan: SoundPlan): string {
  const layers = plan.layers
    .map(layer => `${layer.name}（${layer.role}；${layer.motion}）`)
    .join('；');
  const shared = plan.layers
    .filter(layer => layer.sharesRhythmWith !== undefined)
    .map(layer => `${layer.name} 与 ${plan.layers.find(item => item.id === layer.sharesRhythmWith)?.name ?? layer.sharesRhythmWith} 共用节奏`);
  return `设计计划（总时长 ${plan.durationSeconds.toFixed(3)} 秒，${plan.layers.length} 层）：${layers}。${shared.length === 0 ? '' : `${shared.join('；')}。`}${plan.summary}`;
}
function showAgentLayers(layers: readonly DraftLayerResult[], generation: number): void {
  const view = layers.map(layer => ({
    id: layer.id,
    name: layer.name,
    status: layer.ok ? 'done' as const : 'error' as const,
    nodeIds: layer.nodeIds,
    detail: layer.ok ? `${layer.nodeIds.length} 个节点、${layer.operationCount} 个操作` : layer.error ?? '失败',
  }));
  agentLayers.value = view;
  const total = view.length;
  view.forEach((layer, index) => {
    setTimeout(() => {
      if (agentGeneration.value !== generation) return;
      agentLayerHighlight.value = { id: layer.id, nodeIds: layer.nodeIds };
      pushChat('assistant', `第 ${index + 1}/${total} 层 ${layer.name}：${layer.status === 'done' ? '完成' : `失败（${layer.detail}）`}${layer.status === 'done' ? `，${layer.detail}` : ''}。`);
    }, index * 420);
  });
  setTimeout(() => { if (agentGeneration.value === generation) agentLayerHighlight.value = undefined; }, total * 420 + 600);
}
function setAgentDraft(
  built: {
    summary: string; operations: readonly GraphOperation[]; draft: SoundGraph; source: SoundGraph;
    recipe?: RecipeDraftInfo; layers?: readonly DraftLayerResult[];
  },
  source: AgentSource, taskId: string, model: string, instruction: string, note = '',
): void {
  agentCompare.value = undefined;
  agentCompareStatus.value = '';
  // A length named in the instruction becomes the total file length for the
  // preview, the draft WAV and the applied export. Out-of-range values are
  // clamped and unusable ones are reported instead of silently ignored.
  const requested = resolveRequestedDuration(instruction);
  const explicitSeconds = requested?.seconds ?? explicitExportDuration.value;
  agentDraft.value = {
    summary: note === '' ? built.summary : `${built.summary}；${note}`,
    operations: built.operations,
    draft: built.draft,
    sourceGraph: built.source,
    baseGraphId: built.source.graphId,
    baseRevision: built.source.revision,
    instruction,
    source,
    taskId,
    model,
    layoutArea: draftLayoutArea(),
    ...(built.recipe === undefined ? {} : { recipe: built.recipe }),
    ...(explicitSeconds === undefined ? {} : { explicitSeconds }),
    ...(requested?.note === undefined && requested?.error === undefined
      ? {}
      : { durationNote: requested?.note ?? requested?.error ?? '' }),
  };
  revealAgentCards(agentDraftNewPositions.value);
  if (built.layers !== undefined && built.layers.length > 0) showAgentLayers(built.layers, agentGeneration.value);
  // M4-08e: map the actual draft back onto the planned layers. Nodes that were
  // already in the project before the draft never count as plan fulfilment.
  // The render check computed the same mapping on the final draft; reuse it so
  // the panel and the rhythm check talk about one graph.
  const coverage = agentCoverage.value.length > 0
    ? agentCoverage.value
    : agentPlan.value === undefined
      ? []
      : planCoverage(built.draft, agentPlan.value.plan, built.source.nodes.map(node => node.id));
  agentCoverage.value = coverage;
  if (coverage.length > 0) pushChat('assistant', coverageText(coverage));
  if (agentRhythm.value !== undefined) pushChat('assistant', agentRhythm.value.detail);
  const recipeLine = built.recipe === undefined
    ? ''
    : `配方 ${built.recipe.name}（${recipeParameterText(built.recipe)}，${built.recipe.mode === 'create' ? '新建' : '调整'}）`;
  agentNotice.value = `草稿已生成，基于修订 ${built.source.revision}${recipeLine === '' ? '' : `；${recipeLine}`}；来源：${sourceLabel(source)}${taskId === '' ? '' : `（${taskId}）`}，原工程未改变。`;
  const changes = draftChangeLines();
  const plan = planLines(built.operations).join(' → ');
  if (recipeLine !== '') pushChat('assistant', `${recipeLine}。`);
  if (requested?.note !== undefined) pushChat('system', requested.note);
  if (requested?.error !== undefined) pushChat('system', requested.error);
  if (requested?.seconds !== undefined) pushChat('assistant', `总时长按文字要求：${requested.seconds.toFixed(3)} 秒。`);
  if (built.recipe !== undefined && built.recipe.notes.length > 0) pushChat('assistant', `参数调整：${built.recipe.notes.join('；')}。`);
  pushChat('assistant', `制作计划（按草稿操作顺序回放）：${plan}。生效内容：${changes.length === 0 ? built.summary : changes.join('；')}。试听和导出不会改动工程，确认后再应用。`);
  if (note !== '') pushChat('assistant', note);
  const replayFor = agentDraft.value;
  const total = built.operations.length;
  agentReplayCount.value = 0;
  for (let step = 1; step <= total; step += 1) {
    setTimeout(() => {
      if (agentDraft.value === replayFor && agentDraftStale.value === null) agentReplayCount.value = step;
    }, step * 320);
  }
}
/**
 * M4-08d: render the draft and look at the result before showing it as done.
 * A clipping draft gets one documented repair (lower the output gain), then the
 * render is measured again. Anything else is reported, not silently changed.
 */
async function checkDraftRender(
  built: {
    summary: string; operations: readonly GraphOperation[]; draft: SoundGraph; source: SoundGraph;
    calls: readonly DraftToolCall[]; recipe?: RecipeDraftInfo; layers?: readonly DraftLayerResult[];
  },
  instruction: string,
): Promise<{
  draft: typeof built;
  note: string;
  coverage: readonly LayerCoverage[];
  rhythm?: RhythmCheck;
}> {
  const rate = audioSampleRate.value;
  const channels = audioChannels.value;
  const requested = resolveRequestedDuration(instruction);
  const seconds = requested?.seconds ?? planDraftDuration(
    analyzeExport(built.draft, rate), rate, Number(exportDuration.value),
  );
  const plan = agentPlan.value?.plan;
  const first = await renderGraphWav(built.draft, seconds, rate, channels);
  if (first === undefined) return { draft: built, note: '渲染检查：草稿渲染失败。', coverage: [] };
  const decoded = decodePcm16Wav(first);
  const measured = measureSamples(decoded.channels);
  // M4-08d: map the draft back onto the plan and check the shared rhythm on the
  // audio that was just rendered.
  let coverage = plan === undefined ? [] : planCoverage(built.draft, plan, built.source.nodes.map(node => node.id));
  let rhythm = plan === undefined || decoded.channels[0] === undefined
    ? undefined
    : checkRhythm(built.draft, plan, coverage, decoded.channels[0], rate);
  const layerViews = (built.layers ?? []).map(layer => ({ id: layer.id, name: layer.name, nodeIds: layer.nodeIds }));
  let check: DraftRenderCheck = {
    peak: measured.peak, rms: measured.rms, nearFullScale: measured.nearFullScale,
    audible: measured.rms > 1e-5, layers: checkLayers(built.draft, layerViews), repaired: false,
  };
  let result = built;
  if (measured.peak >= 0.99) {
    const repair = repairForClipping(built.draft, measured, built.draft.layers[0]?.id ?? 'main');
    if (repair.operations.length > 0) {
      const repaired = await applyDraftRepair(engine, built.draft, repair.operations);
      if (repaired.ok) {
        const second = await renderGraphWav(repaired.value, seconds, rate, channels);
        if (second !== undefined) {
          const decodedAfter = decodePcm16Wav(second);
          const after = measureSamples(decodedAfter.channels);
          check = {
            ...check, repaired: after.nearFullScale === 0, repairNote: repair.note, layers: checkLayers(repaired.value, layerViews),
            peak: after.peak, rms: after.rms, nearFullScale: after.nearFullScale, audible: after.rms > 1e-5,
          };
          result = {
            ...built,
            draft: repaired.value,
            // The repair is part of the draft: apply and undo must commit the
            // same graph that was checked and exported.
            operations: [...built.operations, ...repair.operations],
          };
          coverage = plan === undefined ? [] : planCoverage(repaired.value, plan, built.source.nodes.map(node => node.id));
          rhythm = plan === undefined || decodedAfter.channels[0] === undefined
            ? undefined
            : checkRhythm(repaired.value, plan, coverage, decodedAfter.channels[0], rate);
        }
      }
    }
  }
  return { draft: result, note: describeCheck(check), coverage, ...(rhythm === undefined ? {} : { rhythm }) };
}
async function requestAgentTask(
  client: AgentTaskClient, input: CreateTaskInput, baseline: ReplyCheckpoint, serial: number,
): Promise<TaskSnapshot | undefined> {
  agentTaskId.value = '';
  const created = await client.createTask(input);
  if (!created.ok) {
    if (agentGeneration.value === baseline.generation) {
      agentError.value = `${sourceLabel(agentSource.value)} 任务提交失败：${created.error.code} · ${created.error.message}`;
    }
    return;
  }
  // Cancel a late ID even when a newer request owns the panel.
  if (agentGeneration.value !== baseline.generation || agentCancelRequested.value) {
    await settleCancelled(client, created.value.taskId, serial, true);
    return;
  }
  agentTaskId.value = created.value.taskId;
  agentProgress.value = emptyProgress(created.value.taskId);
  const snapshot = await waitForTaskWithProgress(client, created.value.taskId, serial);
  if (agentGeneration.value !== baseline.generation) return;
  if (!snapshot.ok) {
    if (snapshot.error.code === 'CANCELLED') await settleCancelled(client, created.value.taskId, serial, false);
    else agentError.value = `${sourceLabel(agentSource.value)} 任务读取失败（${snapshot.error.code}）：${snapshot.error.message}`;
    return;
  }
  const terminal = snapshot.value;
  agentSource.value = terminal.source;
  agentProvider.value = terminal.provider;
  if (!replyStillValid(baseline)) {
    agentNotice.value = '结果返回时工程已变化，草稿未采用。';
    return;
  }
  agentModel.value = terminal.result?.model ?? 'unknown';
  if (terminal.result?.usage !== undefined) agentUsage.value = { ...agentUsage.value, build: terminal.result.usage };
  return terminal;
}
async function generateAgentDraft() {
  if (agentBusy.value || graph.value === undefined) return;
  const current = graph.value;
  const instruction = agentInstruction.value.trim() || AGENT_INSTRUCTION;
  pushChat('user', instruction);
  const endpoint = agentEndpoint.value.trim();
  const generation = ++agentGeneration.value;
  const serial = ++agentSerial.value;
  const baseline = agentCheckpoint(generation, current.graphId, current.revision);
  agentBusy.value = true;
  agentRequesting.value = endpoint !== '';
  agentError.value = '';
  agentNotice.value = '';
  agentTaskId.value = '';
  agentModel.value = '';
  agentBackendStatus.value = '';
  agentCancelRequested.value = false;
  stopAgentPreview();
  const controller = new AbortController();
  agentController = controller;
  try {
    if (endpoint === '') {
      agentSource.value = 'mock';
      const calls = mockToolCallsFor(instruction, current);
      if (!calls.ok) {
        agentError.value = `${sourceLabel('mock')} · ${calls.error.code} · ${calls.error.message}`;
        return;
      }
      const built = await buildDraft(engine, current.graphId, calls.value);
      if (!built.ok) {
        agentError.value = `${sourceLabel('mock')} · ${built.error.code} · ${built.error.message}`;
        return;
      }
      if (!replyStillValid(baseline)) {
        agentNotice.value = '请求期间的工程变动使结果失效，未采用。';
        return;
      }
      const compensated = await compensateDraftLevel(built.value);
      if (!replyStillValid(baseline)) {
        agentNotice.value = '电平补偿期间工程已变化，草稿未采用。';
        return;
      }
      setAgentDraft(compensated.draft, 'mock', '', 'local-mock', instruction, compensated.note);
      return;
    }
    const client = new AgentTaskClient({ endpoint, ...(endpoint.endsWith(localAgentPath) ? { timeoutMs: 32000 } : {}) });
    agentClient = client;
    const health = await client.health();
    if (agentGeneration.value !== generation) return;
    if (!health.ok) {
      agentError.value = `无法连接 Agent 后端：${health.error.message}`;
      return;
    }
    agentSource.value = health.value.source;
    agentProvider.value = health.value.provider;
    const listed = await engine.listModules();
    if (agentGeneration.value !== generation) return;
    if (!listed.ok) {
      agentError.value = `${listed.error.code} · ${listed.error.message}`;
      return;
    }
    const standardSummary = buildGraphSummary(
      current,
      listed.value,
      current.nodes.length === 0 ? listed.value.map(definition => definition.id) : undefined,
    );
    const summary = {
      ...standardSummary,
      catalog: [...standardSummary.catalog, ...(agentRecipesEnabled.value ? recipeCatalogFor(current) : [])],
    };
    // M4-08b: design first, build second. The plan is shown in the conversation
    // before any node exists; a rejected plan is reported, not hidden.
    // M4-08e: `flow` selects the ablation — old (no plan, legacy prompt),
    // prompt (plan shown but not sent), plan (plan drives the build).
    agentPlan.value = undefined;
    agentLayers.value = [];
    agentCoverage.value = [];
    agentRhythm.value = undefined;
    agentPlanFallback.value = false;
    agentLayerHighlight.value = undefined;
    const flow = agentFlow.value;
    if (flow === 'plan' && endpoint.endsWith(localAgentPath)) {
      agentPlanStatus.value = agentThinking.value ? '正在设计声层计划（深度思考 low）…' : '正在设计声层计划…';
      const planned = await requestPlan(endpoint, instruction, summary, {
        thinking: agentThinking.value, signal: controller.signal,
      });
      if (agentGeneration.value !== generation) {
        // A cancel bumps the generation before this reply lands; keep the panel
        // honest instead of leaving it on “designing…”.
        if (agentCancelRequested.value) agentPlanStatus.value = '设计计划已取消。';
        return;
      }
      if (!planned.ok) {
        if (agentCancelRequested.value || planned.error.code === 'CANCELLED') {
          agentPlanStatus.value = '设计计划已取消。';
          agentNotice.value = '已取消设计计划，工程未改变。';
          return;
        }
        agentPlanStatus.value = `设计计划不可用：${planned.error.message}`;
        agentPlanFallback.value = true;
        pushChat('system', agentPlanStatus.value);
        pushChat('system', '计划失败，已回退普通建图；本次不计入计划驱动。');
      } else {
        agentPlan.value = { ...planned.value, graphId: current.graphId, revision: current.revision };
        if (planned.value.usage !== undefined) agentUsage.value = { ...agentUsage.value, plan: planned.value.usage };
        agentPlanStatus.value = '';
        pushChat('assistant', planChatText(planned.value.plan));
      }
    } else if (flow === 'old') {
      agentPlanStatus.value = '旧流程：跳过了声层计划。';
    } else if (flow === 'prompt') {
      agentPlanStatus.value = '提示词对照：只使用建图提示。';
    } else {
      agentPlanStatus.value = '当前后端不提供设计计划，直接生成。';
    }
    const planForBuild = flow === 'plan' ? agentPlan.value?.plan : undefined;
    let modelInstruction = instruction;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!replyStillValid(baseline)) {
        agentNotice.value = '工程已变化，请按当前工程重新发送。';
        return;
      }
      const terminal = await requestAgentTask(client, {
        instruction: modelInstruction,
        summary,
        ...(planForBuild === undefined ? {} : { plan: planForBuild }),
        ...(endpoint.endsWith(localAgentPath) ? { promptVersion: flow === 'old' ? 'legacy' as const : 'features' as const } : {}),
      }, baseline, serial);
      if (terminal === undefined) return;
      const built = terminal.status === 'succeeded'
        ? await buildDraftFromProposal(engine, current.graphId, { tools: terminal.result?.tools })
        : { ok: false as const, error: terminal.error ?? { code: 'INTERNAL' as const, message: '模型任务未完成。' } };
      if (agentGeneration.value !== generation) return;
      if (!replyStillValid(baseline)) {
        agentNotice.value = '草稿构建完成时工程已变化，未采用。';
        return;
      }
      if (!built.ok) {
        const correction = attempt === 0 && terminal.source === 'real'
          ? repairDraftInstruction(instruction, built.error)
          : null;
        if (correction !== null) {
          modelInstruction = correction;
          agentNotice.value = '模型建议没有通过校验，正在重新规划一次。';
          agentProgress.value = undefined;
          pushChat('system', agentNotice.value);
          continue;
        }
        agentError.value = terminal.status === 'succeeded'
          ? `${sourceLabel(terminal.source)} 建议未通过校验：${built.error.code} · ${built.error.message}`
          : `${sourceLabel(terminal.source)} 任务结束于 ${terminal.status}（${built.error.code}）：${built.error.message}`;
        return;
      }
      const checked = await checkDraftRender(built.value, instruction);
      if (!replyStillValid(baseline)) {
        agentNotice.value = '渲染检查期间工程已变化，草稿未采用。';
        return;
      }
      agentCoverage.value = checked.coverage;
      agentRhythm.value = checked.rhythm;
      const compensated = await compensateDraftLevel(checked.draft);
      if (!replyStillValid(baseline)) {
        agentNotice.value = '电平补偿期间工程已变化，草稿未采用。';
        return;
      }
      const notes = [compensated.note, checked.note].filter(part => part.length > 0).join('；');
      setAgentDraft(compensated.draft, terminal.source, terminal.taskId, terminal.result?.model ?? 'unknown', instruction, notes);
      return;
    }
  } catch (error) {
    if (agentGeneration.value === generation) {
      agentError.value = `生成草稿失败：${error instanceof Error ? error.message : String(error)}`;
    }
  } finally {
    if (agentController === controller) agentController = undefined;
    if (agentGeneration.value === generation) {
      agentBusy.value = false;
      agentRequesting.value = false;
      if (agentError.value !== '') pushChat('assistant', `没有生成草稿：${agentError.value}`);
    }
  }
}
function cancelAgentRequest() {
  const endpoint = agentEndpoint.value.trim();
  const taskId = agentTaskId.value;
  const client = agentClient;
  const serial = agentSerial.value;
  abortAgentRequest();
  agentBusy.value = false;
  agentBackendStatus.value = '';
  pushChat('system', '已请求取消，等待后端确认。');
  if (endpoint === '') {
    agentNotice.value = '已取消建议请求，工程未改变。';
    return;
  }
  if (taskId !== '' && client !== undefined) {
    agentNotice.value = `正在取消 ${taskId}…`;
    void settleCancelled(client, taskId, serial, true);
    return;
  }
  agentNotice.value = '正在取消请求；任务编号尚未返回，返回后会立即取消原任务。';
}
async function toggleAgentPreview() {
  if (agentDraft.value === undefined) return;
  if (agentPreviewing.value) {
    stopAgentPreview();
    agentNotice.value = '已停止试听草稿。';
    return;
  }
  if (staleActionBlocked('试听')) return;
  const pending = agentDraft.value;
  const generation = agentGeneration.value;
  const built = previewEngineFor(pending.draft);
  if (!built.ok) { agentError.value = `${built.error.code} · ${built.error.message}`; return; }
  const started = await built.value.startPreview({
    render: {
      graph: pending.draft, durationSeconds: agentDraftSeconds.value,
      sampleRateHz: audioSampleRate.value, channels: audioChannels.value,
    },
    gain: 1,
  });
  if (!started.ok) { agentError.value = `${started.error.code} · ${started.error.message}`; return; }
  if (!draftStillCurrent(pending, generation)) {
    started.value.stop();
    agentNotice.value = '草稿已失效，试听已停止。';
    return;
  }
  const session = started.value;
  agentPreviewSession = session;
  agentPreviewing.value = true;
  agentNotice.value = '正在试听草稿，原工程未改变。';
  void session.finished.then(() => {
    if (agentPreviewSession === session) {
      agentPreviewSession = undefined;
      agentPreviewing.value = false;
    }
  });
}
async function exportAgentDraftWav() {
  const pending = agentDraft.value;
  if (pending === undefined) return;
  if (staleActionBlocked('导出')) return;
  const generation = agentGeneration.value;
  const built = previewEngineFor(pending.draft);
  if (!built.ok) { agentError.value = `${built.error.code} · ${built.error.message}`; return; }
  const rendered = await built.value.render({
    // Same plan and settings as the formal export: finite sounds include their
    // tail, and the draft is written at the sample rate and channel count the
    // export dialog would use.
    graph: pending.draft, durationSeconds: agentDraftSeconds.value,
    sampleRateHz: audioSampleRate.value, channels: audioChannels.value,
  });
  if (!rendered.ok) { agentError.value = `${rendered.error.code} · ${rendered.error.message}`; return; }
  // Take the blob out of the engine store even when the draft went stale, so a
  // superseded render does not leak; it is never downloaded in that case.
  const wav = takeWav(rendered.value.artifact.id);
  if (!draftStillCurrent(pending, generation)) {
    agentError.value = '草稿已失效，导出已取消。';
    return;
  }
  if (wav === undefined) { agentError.value = '找不到草稿 WAV。'; return; }
  downloadBlob(wav, `${pending.baseGraphId}-agent-draft.wav`);
  agentNotice.value = '已导出未应用草稿 WAV，原工程未改变。';
}
/** Render a snapshot to PCM16 WAV bytes without touching the project engine. */
async function renderGraphWav(
  graph: SoundGraph, seconds: number, rate: WavSampleRate, channels: 1 | 2,
): Promise<ArrayBuffer | undefined> {
  const built = previewEngineFor(graph);
  if (!built.ok) return undefined;
  const rendered = await built.value.render({ graph, durationSeconds: seconds, sampleRateHz: rate, channels });
  if (!rendered.ok) return undefined;
  const blob = takeWav(rendered.value.artifact.id);
  return blob === undefined ? undefined : await blob.arrayBuffer();
}
/**
 * M4-06d: a reverb crossfades dry and wet, so inserting one attenuates the dry
 * path and `anae.gain` cannot raise it back (its registry maximum is 1). Rebuild
 * the draft with a parallel dry branch and pick that branch's gain from the
 * measured render, then report the measured difference and peak.
 */
async function compensateDraftLevel(
  built: {
    summary: string; operations: readonly GraphOperation[]; draft: SoundGraph;
    source: SoundGraph; calls: readonly DraftToolCall[];
  },
): Promise<{ draft: typeof built; note: string }> {
  const added = built.operations.flatMap(operation => operation.type === 'node.add' ? [operation.node.id] : []);
  const plan = planReverbLevelCompensation(built.draft, added, built.source.output);
  if (plan === null) return { draft: built, note: '' };
  const rate = audioSampleRate.value;
  const channels = audioChannels.value;
  const originalWav = await renderGraphWav(built.source, levelRenderSeconds, rate, channels);
  if (originalWav === undefined) return { draft: built, note: '电平补偿未应用：原稿渲染失败。' };
  const reference = rmsWindow(decodePcm16Wav(originalWav), levelWindowFromSeconds, levelWindowToSeconds);
  let chosen = built;
  let peak: number | null = null;
  let delta: number | null = null;
  let usedGain = plan.wet;
  const measurements: LevelMeasurement[] = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const rebuilt = await buildDraft(engine, built.source.graphId, [...built.calls, ...compensationCalls(plan, usedGain)]);
    if (!rebuilt.ok) return { draft: built, note: `电平补偿未应用：${rebuilt.error.code} · ${rebuilt.error.message}` };
    const rendered = await renderGraphWav(rebuilt.value.draft, levelRenderSeconds, rate, channels);
    if (rendered === undefined) return { draft: built, note: '电平补偿未应用：补偿草稿渲染失败。' };
    const decoded = decodePcm16Wav(rendered);
    delta = levelDeltaDb(reference, rmsWindow(decoded, levelWindowFromSeconds, levelWindowToSeconds));
    peak = peakOf(decoded);
    chosen = rebuilt.value;
    if (delta === null) break;
    measurements.push({ gain: usedGain, deltaDb: delta });
    if (Math.abs(delta) <= 0.5) break;
    const next = nextDryGain(measurements, plan.wet);
    if (next === null || next === usedGain) break;
    usedGain = next;
  }
  const note = compensationSummary(plan, usedGain, delta, peak);
  const summary = `在 ${plan.input.nodeId} 后加入混响 ${plan.reverbId}（wet ${plan.wet}）；并联干路 ${plan.dryNodeId} 补回干声电平，经 ${plan.mixNodeId} 混合输出`;
  return { draft: { ...chosen, summary }, note };
}
/** Capture the shared comparison window from the pending draft, once. */
function ensureCompareWindow(): boolean {
  if (agentCompare.value !== undefined) return true;
  const pending = agentDraft.value;
  if (pending === undefined) return false;
  agentCompare.value = {
    seconds: agentDraftSeconds.value,
    sampleRateHz: audioSampleRate.value,
    channels: audioChannels.value,
    graphId: pending.baseGraphId,
    baseRevision: pending.baseRevision,
    source: pending.sourceGraph,
    draft: pending.draft,
    applied: false,
    appliedRevision: undefined,
  };
  return true;
}
function compareWindowLabel(window: NonNullable<typeof agentCompare.value>): string {
  return `比较窗 ${window.seconds.toFixed(3)} 秒 · ${window.sampleRateHz / 1000} kHz · ${window.channels === 2 ? '立体声' : '单声道'}`;
}
/** True after the applied revision was undone, so the window can show the restore. */
const agentCompareUndone = computed<boolean>(() => {
  const window = agentCompare.value;
  if (window?.appliedRevision === undefined) return false;
  return (graph.value?.revision ?? 0) > window.appliedRevision;
});
/**
 * Export one member of the comparison set. All three render at the captured
 * window, so the files line up sample for sample; a stale draft is refused, and
 * the applied file only appears after one apply.
 */
async function exportAgentCompare(kind: 'original' | 'draft' | 'applied' | 'undone') {
  if (kind === 'draft' && agentDraftStale.value !== null) {
    staleActionBlocked('导出草稿');
    return;
  }
  const existing = agentCompare.value;
  if (existing === undefined && !ensureCompareWindow()) {
    agentCompareStatus.value = '先让 Agent 生成草稿，比较窗才能建立。';
    return;
  }
  const window = agentCompare.value;
  if (window === undefined) return;
  if (kind === 'applied' && (!window.applied || graph.value?.revision !== window.appliedRevision)) {
    agentCompareStatus.value = window.applied ? '当前不是应用后的修订，请用「导出撤销后」。' : '应用草稿后才能导出应用后的结果。';
    return;
  }
  if (kind === 'undone' && !agentCompareUndone.value) {
    agentCompareStatus.value = '撤销应用后的草稿，才能导出撤销后的结果。';
    return;
  }
  const target = kind === 'original' ? window.source : kind === 'draft' ? window.draft : graph.value;
  if (target === undefined) { agentCompareStatus.value = '没有可渲染的工程快照。'; return; }
  const label = kind === 'original' ? '原稿' : kind === 'draft' ? '草稿' : kind === 'applied' ? '应用后工程' : '撤销后工程';
  agentCompareStatus.value = `正在渲染${label}…`;
  const wav = await renderGraphWav(target, window.seconds, window.sampleRateHz, window.channels);
  if (wav === undefined) { agentCompareStatus.value = '渲染失败，未导出。'; return; }
  downloadBlob(new Blob([wav], { type: 'audio/wav' }), `${window.graphId}-compare-${kind}.wav`);
  agentCompareStatus.value = `已导出 ${window.graphId}-compare-${kind}.wav · 修订 ${graph.value?.revision ?? '—'} · ${compareWindowLabel(window)}。`;
}
async function applyAgentDraft() {
  const pending = agentDraft.value;
  const current = graph.value;
  if (pending === undefined || current === undefined || agentApplying.value) return;
  const stale = agentDraftStale.value;
  if (stale !== null) {
    if (current.graphId !== pending.baseGraphId) clearAgentDraft();
    agentError.value = `${stale}（应用已阻止）`;
    return;
  }
  agentApplying.value = true;
  agentBusy.value = true;
  agentError.value = '';
  stopAgentPreview();
  try {
    const newPositions = agentDraftNewPositions.value;
    const ok = await commit(
      pending.operations as [GraphOperation, ...GraphOperation[]],
      '应用 Agent 草稿',
      () => {
        positions.value = { ...positions.value, ...newPositions };
        agentDraft.value = undefined;
        // The applied export keeps the total length the instruction asked for.
        if (pending.explicitSeconds !== undefined) explicitExportDuration.value = pending.explicitSeconds;
        revealAgentCards(newPositions);
        if (agentCompare.value !== undefined) {
          agentCompare.value = { ...agentCompare.value, applied: true, appliedRevision: graph.value?.revision };
        }
        agentNotice.value = `已应用草稿（来源：${sourceLabel(pending.source)}）${pending.explicitSeconds === undefined ? '' : `，导出时长 ${pending.explicitSeconds.toFixed(3)} 秒`}；可用 Ctrl+Z 撤销。`;
      },
      graph => agentDraft.value !== pending || graph.graphId !== pending.baseGraphId || graph.revision !== pending.baseRevision
        ? '工程已修改，草稿已过期。' : null,
    );
    if (!ok) agentError.value = message.value;
  } finally {
    agentApplying.value = false;
    agentBusy.value = false;
  }
}
function discardAgentDraft() {
  if (agentDraft.value === undefined) return;
  stopAgentPreview();
  agentSerial.value += 1;
  abortAgentRequest();
  agentDraft.value = undefined;
  agentCompare.value = undefined;
  agentCompareStatus.value = '';
  agentError.value = '';
  agentBackendStatus.value = '';
  agentNotice.value = '已丢弃草稿，工程未改变。';
}
function snapshotNames(): NodeNames { return { ...nodeNames.value }; }
function restoreNames(names: NodeNames) { nodeNames.value = { ...names }; }
function snapshotBindings(): SampleBindingSnapshot { return snapshotSampleBindings(sampleBindings.value); }
function restoreBindings(snapshot: SampleBindingSnapshot) {
  sampleBindings.value = snapshotSampleBindings(snapshot);
  replaceSampleBindings(resolveSampleBindings(snapshot, findSampleByAssetId));
}
function recordLayout(before: LayoutSnapshot, label: string) {
  const after = snapshotPositions();
  if (samePositions(before, after)) return;
  const names = snapshotNames();
  const bindings = snapshotBindings();
  undoStack.value.push({
    undo: [], redo: [], positionsBefore: before, positionsAfter: after, namesBefore: names, namesAfter: names,
    bindingsBefore: bindings, bindingsAfter: bindings, label,
  });
  redoStack.value = [];
}
function restoreHistory(direction: 'undo' | 'redo') {
  return queueEdit(async current => {
    const undoing = direction === 'undo';
    const source = undoing ? undoStack.value : redoStack.value;
    const destination = undoing ? redoStack.value : undoStack.value;
    const action = undoing ? '撤销' : '重做';
    const entry = source.at(-1);
    if (!entry) { message.value = `没有可${action}的修改。`; return false; }

    const bindings = undoing ? entry.bindingsBefore : entry.bindingsAfter;
    const lockedNodeId = lockedSampleBindingChange(current, sampleBindings.value, bindings);
    if (lockedNodeId !== undefined) {
      message.value = `无法${action}：LOCKED_SCOPE · ${label(lockedNodeId)}已锁定，素材保持原样。`;
      return false;
    }

    // M2-R-10: a catalog-changing action restores the exact-version catalog and
    // the graph together. The order depends on the direction: undo first removes
    // the graph references while the current (larger) catalog still resolves
    // them, then rebuilds with the older catalog; redo rebuilds with the larger
    // catalog first, then re-adds the references. Any failure refuses the whole
    // entry and keeps the current project untouched.
    let active = current;
    const operations = entry[direction];
    const targetCatalog = entry.catalog === undefined ? undefined : (undoing ? entry.catalog.before : entry.catalog.after);
    const applyOperations = async (graphSnapshot: SoundGraph): Promise<boolean> => {
      const [operation, ...remaining] = operations;
      if (!operation) return true;
      return apply(graphSnapshot, [operation, ...remaining]);
    };
    if (targetCatalog !== undefined) {
      if (undoing) {
        if (!await applyOperations(active)) return false;
        const graphAfterOperations = graph.value ?? current;
        const rebuilt = rebuildEditorEngine({
          graph: graphAfterOperations, catalog: targetCatalog,
          bindings: currentSampleBindings(), sampleAssets: currentTrialSampleAssets(),
        });
        if (!rebuilt.ok) {
          message.value = `无法${action}：目录重建失败（${rebuilt.error.code} · ${rebuilt.error.message}），工程保持当前状态。`;
          return false;
        }
        trialDefinitions.value = targetCatalog;
        catalogRevision.value += 1;
        const listed = await engine.listModules();
        if (listed.ok) modules.value = listed.value;
        await refresh();
      } else {
        const rebuilt = rebuildEditorEngine({
          graph: active, catalog: targetCatalog,
          bindings: currentSampleBindings(), sampleAssets: currentTrialSampleAssets(),
        });
        if (!rebuilt.ok) {
          message.value = `无法${action}：目录重建失败（${rebuilt.error.code} · ${rebuilt.error.message}），工程保持当前状态。`;
          return false;
        }
        trialDefinitions.value = targetCatalog;
        catalogRevision.value += 1;
        const listed = await engine.listModules();
        if (listed.ok) modules.value = listed.value;
        await refresh();
        active = graph.value ?? active;
        if (!await applyOperations(active)) return false;
      }
    } else if (!await applyOperations(active)) {
      return false;
    }
    restorePositions(undoing ? entry.positionsBefore : entry.positionsAfter);
    restoreNames(undoing ? entry.namesBefore : entry.namesAfter);
    restoreBindings(bindings);
    if (entry.explicitDuration !== undefined) {
      explicitExportDuration.value = undoing ? entry.explicitDuration.before : entry.explicitDuration.after;
    }
    pruneSelection();
    source.pop();
    destination.push(entry);
    message.value = `已${action}：${entry.label}。`;
    return true;
  });
}
function visibleWorldCenter(): Point {
  const element = viewport.value;
  if (!element) return { x: 480, y: 260 };
  const rect = element.getBoundingClientRect();
  return screenToWorld({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, viewportOrigin(), viewState.value);
}
function copySelection() {
  if (!graph.value) return;
  const snapshot = copyNodes(graph.value, selectedIds.value, positions.value, nodeNames.value);
  if (!snapshot) { message.value = '没有可复制的节点。'; return; }
  clipboard.value = snapshot;
  message.value = `已复制 ${snapshot.nodes.length} 个节点。`;
}
async function pasteSelection() {
  const snapshot = clipboard.value;
  if (!snapshot || !graph.value) return;
  const lockedLayers = new Set(graph.value.layers.filter(layer => layer.locked).map(layer => layer.id));
  if (snapshot.nodes.some(node => node.layerId !== undefined && lockedLayers.has(node.layerId))) {
    message.value = '粘贴已取消：选区包含锁定声层中的节点。';
    return;
  }
  const plan = planPaste(
    snapshot,
    visibleWorldCenter(),
    node => `${moduleIdPrefix(node.moduleId)}-${crypto.randomUUID()}`,
    () => crypto.randomUUID(),
    nodeCardHeight,
  );
  if (!plan) return;
  const ok = await commit(plan.operations, `粘贴${plan.nodeIds.length}个节点`, () => {
    for (const [id, point] of Object.entries(plan.positions)) positions.value[id] = point;
    if (Object.keys(plan.names).length > 0) nodeNames.value = { ...nodeNames.value, ...plan.names };
    for (const [sourceId, copyId] of Object.entries(plan.nodeIdMap)) {
      const asset = sampleForNode(sourceId);
      if (asset !== undefined) rememberSampleBinding(copyId, asset);
    }
    setSelection(plan.nodeIds);
  });
  if (ok) message.value = `已粘贴 ${plan.nodeIds.length} 个节点，按 Ctrl+Z 可撤销。`;
}
function deletionBlockers(ids: readonly string[]): string[] {
  if (!graph.value) return [];
  const selected = new Set(ids);
  const blockers = new Set<string>();
  const locked = (node: NodeInstance) => node.locked === true || layerLocked(node);
  for (const node of graph.value.nodes) {
    if (!selected.has(node.id)) continue;
    if (locked(node)) blockers.add(label(node.id));
    for (const connection of graph.value.connections) {
      if (connection.from.nodeId !== node.id && connection.to.nodeId !== node.id) continue;
      const otherId = connection.from.nodeId === node.id ? connection.to.nodeId : connection.from.nodeId;
      const other = graph.value.nodes.find(item => item.id === otherId);
      if (other !== undefined && locked(other)) blockers.add(label(otherId));
    }
  }
  return [...blockers];
}
function removeLocalNodes(ids: readonly string[]) {
  forgetSampleBindings(ids);
  for (const id of ids) {
    delete positions.value[id];
    delete nodeNames.value[id];
    const prefix = `${id}:`;
    for (const key of Object.keys(drafts.value)) if (key.startsWith(prefix)) { delete drafts.value[key]; draftVersions.delete(key); }
    for (const key of Object.keys(errors.value)) if (key.startsWith(prefix)) delete errors.value[key];
  }
  setSelection(selectedIds.value.filter(id => !ids.includes(id)));
  if (detailsNodeId.value !== undefined && ids.includes(detailsNodeId.value)) detailsOpen.value = false;
}
async function deleteSelection() {
  const ids = [...selectedIds.value];
  if (ids.length === 0) return;
  const blockers = deletionBlockers(ids);
  if (blockers.length > 0) {
    message.value = `整批删除已取消：${blockers.join('、')} 处于锁定状态。请先解锁相关节点或声层。`;
    return;
  }
  const names = ids.map(label).join('、');
  const operations = ids.map(id => ({ type: 'node.remove' as const, nodeId: id })) as unknown as [GraphOperation, ...GraphOperation[]];
  const ok = await commit(operations, `删除${ids.length}个节点`, () => removeLocalNodes(ids));
  if (ok) message.value = `已删除 ${names}。`;
}
async function clearCanvas() {
  if (!graph.value || graph.value.nodes.length === 0) return;
  const ids = graph.value.nodes.map(node => node.id);
  const blockers = deletionBlockers(ids);
  if (blockers.length > 0) {
    message.value = `清空已取消：${blockers.join('、')} 处于锁定状态。请先解锁。`;
    return;
  }
  const operations = ids.map(id => ({ type: 'node.remove' as const, nodeId: id })) as unknown as [GraphOperation, ...GraphOperation[]];
  const ok = await commit(operations, '清空画布', () => {
    explicitExportDuration.value = undefined;
    forgetSampleBindings(ids);
    positions.value = { $output: positions.value['$output'] ?? { x: 1010, y: 110 } };
    nodeNames.value = {};
    drafts.value = {};
    draftVersions.clear();
    errors.value = {};
    clearSelection();
    detailsOpen.value = false;
  });
  if (ok) stopMonitor("idle");
  if (ok) message.value = '画布已清空，按 Ctrl+Z 可恢复整张图。';
}
function confirmClear() { clearConfirmOpen.value = false; void clearCanvas(); }
function onViewportPointerDown(event: PointerEvent) {
  beginPan(event);
  beginSelection(event);
}
function beginSelection(event: PointerEvent) {
  if (event.button !== 0 || pendingModule.value) return;
  if (!isBlankCanvasTarget(event.target)) return;
  blurActiveInput();
  const point = canvasPoint(event);
  marquee.value = { anchor: point, current: point, startClient: { x: event.clientX, y: event.clientY }, moved: false };
}
function updateMarquee(event: PointerEvent) {
  const current = marquee.value;
  if (!current) return;
  current.current = canvasPoint(event);
  if (!current.moved && Math.hypot(event.clientX - current.startClient.x, event.clientY - current.startClient.y) > 4) current.moved = true;
}
function finishSelection() {
  const current = marquee.value;
  if (!current) return;
  marquee.value = undefined;
  if (!current.moved) { clearSelection(); return; }
  setSelection(nodesInRect(rectFromPoints(current.anchor, current.current), nodeBoxes.value));
}
function openNodeMenu(event: MouseEvent, id: string) {
  event.preventDefault();
  event.stopPropagation();
  if (suppressContextMenu) { suppressContextMenu = false; return; }
  if (!selectedIds.value.includes(id)) setSelection([id]);
  contextMenu.value = {
    nodeId: id,
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - 230)),
  };
}
function closeContextMenu() { contextMenu.value = undefined; }
function openDetailsFromMenu() {
  const id = contextMenu.value?.nodeId;
  closeContextMenu();
  if (id === undefined) return;
  detailsNodeId.value = id;
  detailsOpen.value = true;
}
function startRenameFromMenu() {
  const id = contextMenu.value?.nodeId;
  closeContextMenu();
  if (id === undefined) return;
  renaming.value = { nodeId: id, name: nodeNames.value[id] ?? '' };
}
function copyFromMenu() {
  const id = contextMenu.value?.nodeId;
  if (id === undefined) return;
  if (!selectedIds.value.includes(id)) setSelection([id]);
  closeContextMenu();
  copySelection();
}
function deleteFromMenu() {
  if (contextMenu.value === undefined) return;
  closeContextMenu();
  void deleteSelection();
}
function lockFromMenu() {
  const node = menuNode.value;
  closeContextMenu();
  if (node) void toggleNodeLock(node);
}
function applyRename() {
  const current = renaming.value;
  if (!current) return;
  renaming.value = undefined;
  if (!graph.value?.nodes.some(node => node.id === current.nodeId)) return;
  const name = current.name.trim();
  const before = snapshotNames();
  const after: NodeNames = { ...before };
  if (name.length > 0) after[current.nodeId] = name; else delete after[current.nodeId];
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  nodeNames.value = after;
  const bindings = snapshotBindings();
  undoStack.value.push({
    undo: [], redo: [], positionsBefore: snapshotPositions(), positionsAfter: snapshotPositions(),
    namesBefore: before, namesAfter: after, bindingsBefore: bindings, bindingsAfter: bindings,
    label: `重命名${defaultLabel(current.nodeId)}`,
  });
  redoStack.value = [];
  message.value = name.length > 0 ? `已重命名为「${name}」。` : `已恢复默认名称「${defaultLabel(current.nodeId)}」。`;
}
function onWindowPointerdown(event: PointerEvent) {
  closeExport(event);
  const target = event.target as Element | null;
  if (contextMenu.value !== undefined && !target?.closest('.context-menu')) closeContextMenu();
}
function onKeydown(event: KeyboardEvent) {
  if (event.repeat) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
  if (event.key === 'Escape') {
    closeContextMenu();
    renaming.value = undefined;
    clearConfirmOpen.value = false;
    return;
  }
  const action = shortcutAction(event, {
    renameOpen: renaming.value !== undefined,
    clearOpen: clearConfirmOpen.value,
    exportOpen: audioExportOpen.value,
    selectionSize: selectedIds.value.length,
    hasClipboard: clipboard.value !== undefined,
  });
  if (action === null) return;
  event.preventDefault();
  if (action === "undo" || action === "redo") void restoreHistory(action);
  else if (action === "copy") copySelection();
  else if (action === "paste") void pasteSelection();
  else void deleteSelection();
}
function viewportOrigin() {
  const element = viewport.value!;
  const rect = element.getBoundingClientRect();
  return { left: rect.left + element.clientLeft, top: rect.top + element.clientTop };
}
function isBlankCanvasTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('article.node, button, .wire-hit, .connection-list, .details-panel, .context-menu') === null;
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
async function addModule(moduleId: string, version: string, point: Point) {
  const def = defFor(moduleId, version) ?? modules.value.find(m => m.id === moduleId); if (!def) return;
  // M2-R-10: nested creation is blocked when it would make the catalog recursive.
  const editing = editingDefinition.value;
  if (editing !== undefined && def.id.startsWith('anae.subgraph.')) {
    const blocker = cycleBlocker(
      trialDefinitions.value,
      { id: editing.id, version: editing.version },
      { id: def.id, version: def.version },
    );
    if (blocker !== null) { message.value = blocker; return; }
  }
  const id = `${moduleIdPrefix(def.id)}-${crypto.randomUUID()}`;
  positions.value[id] = { x: point.x - 110, y: point.y - 40 };
  const ok = await commit([{ type: 'node.add', node: { id, moduleId: def.id, moduleVersion: def.version, layerId: activeLayerId.value, parameters: Object.fromEntries(def.parameters.map(p => [p.id, p.default])) } }], `添加${moduleLabel(def)}`);
  if (ok) message.value = `${label(id)} 已添加，拖动标题可移动节点。`;
  else delete positions.value[id];
}
async function removeNode(id: string) {
  const name = label(id);
  const ok = await commit([{ type: 'node.remove', nodeId: id }], `删除${name}`, () => removeLocalNodes([id]));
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
/**
 * M2-R-10: the palette drag carries the definition version as well as the ID.
 * Older drags sent the bare module ID; they still fall back to the first
 * registered definition of that module.
 */
function draggedModule(raw: string | undefined) {
  if (raw === undefined || raw.length === 0) return undefined;
  try {
    const value = JSON.parse(raw) as { id?: unknown; version?: unknown };
    if (typeof value.id === 'string' && typeof value.version === 'string') {
      return { id: value.id, version: value.version };
    }
  } catch {
    // Not JSON: a legacy bare module ID.
  }
  const separator = raw.lastIndexOf('@');
  if (separator > 0) {
    return { id: raw.slice(0, separator), version: raw.slice(separator + 1) };
  }
  return { id: raw, version: modules.value.find(module => module.id === raw)?.version ?? '0.1.0' };
}
function dropModule(event: DragEvent) {
  event.preventDefault();
  const picked = draggedModule(event.dataTransfer?.getData('text/plain'));
  if (picked && isBlankCanvasTarget(event.target)) void addModule(picked.id, picked.version, canvasPoint(event));
  pendingModule.value = undefined;
}
function placeModule(event: MouseEvent) {
  if (!pendingModule.value || !isBlankCanvasTarget(event.target)) return;
  const picked = pendingModule.value;
  pendingModule.value = undefined;
  void addModule(picked.id, picked.version, canvasPoint(event));
}
function beginNode(event: PointerEvent, id: string) {
  if (event.button !== 0) return;
  event.preventDefault();
  const pointer = canvasPoint(event);
  const position = positions.value[id] ?? { x: 20, y: 20 };
  nodeDrag.value = { id, offset: { x: pointer.x - position.x, y: pointer.y - position.y }, beforePositions: snapshotPositions() };
}
function beginWire(event: PointerEvent, nodeId: string, portId: string) { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); wireDrag.value = { from: { nodeId, portId }, point: coords(nodeId, 'out', portId) }; message.value = '拖到输入端口，松开空白处可取消。'; }
function move(event: PointerEvent) {
  if (envelopeDrag.value) { moveEnvelopeDrag(event); return; }
  if (panning.value?.pointerId === event.pointerId) {
    const next = panAt(panning.value.origin, panning.value.start, { x: event.clientX, y: event.clientY });
    pan.value = next;
    if (!panning.value.moved && Math.hypot(event.clientX - panning.value.start.x, event.clientY - panning.value.start.y) > 5) {
      panning.value.moved = true;
      closeContextMenu();
    }
    return;
  }
  if (marquee.value) updateMarquee(event);
  if (!canvas.value) return; const p = canvasPoint(event);
  if (nodeDrag.value) positions.value[nodeDrag.value.id] = { x: p.x - nodeDrag.value.offset.x, y: p.y - nodeDrag.value.offset.y };
  if (wireDrag.value) wireDrag.value.point = p;
}
async function end(event: PointerEvent) {
  if (envelopeDrag.value) { await endEnvelopeDrag(event); return; }
  if (marquee.value) { finishSelection(); return; }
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
  const node = graph.value?.nodes.find(item => item.id === nodeId);
  const action = node ? parameterLabel(node, paramId) : paramId;
  const ok = await commit([{ type: 'parameter.set', nodeId, parameterId: paramId, value }], `调整${label(nodeId)}${action}`);
  if (draftVersions.get(key) !== version) return;
  delete drafts.value[key];
  if (!ok) errors.value[key] = '保存失败，已恢复保存的值。';
  input.value = String(saved() ?? '');
}

async function setGainEnvelope(nodeId: string, points: Envelope | null, description: string) {
  const node = graph.value?.nodes.find(item => item.id === nodeId);
  if (!node) return false;
  if (envelopeLocked(node)) {
    message.value = `${label(nodeId)}处于锁定状态，请先解锁再修改包络。`;
    return false;
  }
  return commit([{ type: 'envelope.set', nodeId, parameterId: 'gain', points }], description);
}
async function addGainEnvelope(node: NodeInstance) {
  const level = node.parameters.gain ?? 0.5;
  const ok = await setGainEnvelope(node.id, createGainEnvelope(level), `为${label(node.id)}添加增益包络`);
  if (ok) message.value = `${label(node.id)}已添加增益包络，可拖动曲线右端改变归零时间。`;
}
async function clearGainEnvelope(node: NodeInstance) {
  const ok = await setGainEnvelope(node.id, null, `清除${label(node.id)}的增益包络`);
  if (ok) message.value = `${label(node.id)}的增益包络已清除，按 Ctrl+Z 可恢复。`;
}
function envelopeSecondsFromEvent(clientX: number, rect: { left: number; width: number }): number | null {
  if (rect.width <= 0) return null;
  return envelopeSecondsAtRatio((clientX - rect.left) / rect.width);
}
function beginEnvelopeDrag(event: PointerEvent, node: NodeInstance) {
  if (event.button !== 0 || envelopeLocked(node)) return;
  event.preventDefault();
  event.stopPropagation();
  const strip = (event.currentTarget as Element | null)?.closest<SVGSVGElement>('svg.envelope-plot');
  if (!strip) return;
  const rect = strip.getBoundingClientRect();
  const seconds = envelopeSecondsFromEvent(event.clientX, rect);
  if (seconds === null) return;
  if (envelopeSilenceSeconds(gainEnvelope(node), node.parameters.gain) === null) return;
  envelopeDrag.value = { nodeId: node.id, pointerId: event.pointerId, seconds, left: rect.left, width: rect.width };
  (event.currentTarget as Element).setPointerCapture(event.pointerId);
}
function moveEnvelopeDrag(event: PointerEvent) {
  const drag = envelopeDrag.value;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const seconds = envelopeSecondsFromEvent(event.clientX, drag);
  if (seconds !== null) drag.seconds = seconds;
}
async function endEnvelopeDrag(event: PointerEvent) {
  const drag = envelopeDrag.value;
  if (!drag || drag.pointerId !== event.pointerId) return;
  envelopeDrag.value = undefined;
  const node = graph.value?.nodes.find(item => item.id === drag.nodeId);
  if (!node) return;
  const points = moveEnvelopeEnd(gainEnvelope(node), drag.seconds);
  const committed = points[points.length - 1]!.timeSeconds;
  const ok = await setGainEnvelope(node.id, points, `调整${label(node.id)}包络归零时间`);
  if (ok) message.value = `${label(node.id)}的包络${envelopeLabel(committed)}。`;
}
function cancelEnvelopeDrag() { envelopeDrag.value = undefined; }
async function nudgeEnvelope(event: KeyboardEvent, node: NodeInstance, direction: 1 | -1) {
  if (envelopeLocked(node)) return;
  const current = envelopeSilenceSeconds(gainEnvelope(node), node.parameters.gain);
  if (current === null) return;
  event.preventDefault();
  event.stopPropagation();
  const step = event.shiftKey ? 0.1 : 0.01;
  const points = moveEnvelopeEnd(gainEnvelope(node), current + direction * step);
  const committed = points[points.length - 1]!.timeSeconds;
  const ok = await setGainEnvelope(node.id, points, `调整${label(node.id)}包络归零时间`);
  if (ok) message.value = `${label(node.id)}的包络${envelopeLabel(committed)}。`;
}

function renderError(text: string) {
  const exact = /^Connect exactly one audio source to (.+)\.(?:audioIn|in[1-8])\.$/.exec(text);
  if (exact) return `请将一个声音输出连接到${label(exact[1]!)}的输入端口。`;
  const hidden = /^Mixer input (.+)\.(in[1-8]) is outside the active input count\.$/.exec(text);
  if (hidden) return `${label(hidden[1]!)}的 ${hidden[2]} 未启用，请先增加输入路数。`;
  const any = /^Connect at least one audio source to (.+)\.$/.exec(text);
  return any ? `请至少将一个声音输出连接到${label(any[1]!)}。` : text;
}
function stop() { ++playGeneration; controller?.abort(); controller = undefined; session?.stop(); session = undefined; playing.value = false; stopMonitor("idle"); message.value = '试听已停止。'; }
async function play(previewGraph?: SoundGraph) {
  const source = previewGraph ?? graph.value;
  if (!source) return; stop(); const run = playGeneration; const abort = new AbortController(); controller = abort; playing.value = true;
  await queue; if (abort.signal.aborted) return;
  const preview = soloLayerId.value === undefined
    ? { ok: true as const, value: source }
    : soloPreviewGraph(source, soloLayerId.value);
  if (!preview.ok) {
    playing.value = false; controller = undefined; stopMonitor("idle");
    message.value = `无法独奏：${preview.error.message}`;
    return;
  }
  const analysis = analyzeDuration(preview.value);
  const savedDuration = previewGraph === undefined ? explicitExportDuration.value : undefined;
  const previewSeconds = savedDuration ?? (analysis.ok && analysis.value.kind === 'finite'
    ? Math.min(2, Math.max(0.5, analysis.value.seconds))
    : 0.5);
  let previewEngine = engine;
  if (soloLayerId.value !== undefined || previewGraph !== undefined) {
    const built = previewEngineFor(preview.value);
    if (!built.ok) {
      playing.value = false; controller = undefined; stopMonitor("idle");
      message.value = `无法独奏：${built.error.code} · ${built.error.message}`;
      return;
    }
    previewEngine = built.value;
  }
  const result = await previewEngine.startPreview({
    render: { graph: preview.value, durationSeconds: previewSeconds, sampleRateHz: 48000, channels: 1 },
    gain: 1,
  }, abort.signal);
  if (run !== playGeneration) { if (result.ok) result.value.stop(); return; }
  if (!result.ok) { playing.value = false; controller = undefined; stopMonitor("idle"); message.value = `无法试听：${renderError(result.error.message)}`; return; }
  session = result.value;
  const observation = takePreviewObservation(result.value);
  if (observation !== undefined) attachMonitor(observation.output); else stopMonitor("unavailable");
  message.value = '正在试听当前工程。';
  void result.value.finished.then(() => { if (run === playGeneration) { playing.value = false; session = undefined; controller = undefined; stopMonitor("idle"); message.value = '试听已结束。'; } });
}
function refreshAudioAnalysis(resetManual: boolean) {
  if (!graph.value) return;
  const wasManual = durationMode.value === 'manual';
  exportSnapshot.value = JSON.parse(JSON.stringify(graph.value)) as SoundGraph;
  exportRevision.value = graph.value.revision;
  const plan = planExportDuration(analyzeExport(exportSnapshot.value, audioSampleRate.value), audioSampleRate.value);
  autoDuration.value = plan.mode === 'auto' ? plan.seconds : undefined;
  durationError.value = plan.mode === 'silent' || plan.mode === 'error' ? plan.message : '';
  const explicit = explicitExportDuration.value;
  if (explicit !== undefined && (plan.mode === 'auto' || plan.mode === 'manual')) {
    durationMode.value = 'manual';
    if (resetManual || !wasManual) exportDuration.value = explicit;
    if (resetManual) lockedSampleRate.value = audioSampleRate.value;
    return;
  }
  durationMode.value = plan.mode;
  if (plan.mode === 'auto') exportDuration.value = plan.seconds;
  else if (plan.mode === 'manual' && (resetManual || !wasManual)) exportDuration.value = defaultManualDuration;
  if (resetManual) lockedSampleRate.value = audioSampleRate.value;
}
function changeSampleRate(event: Event) {
  audioSampleRate.value = Number((event.target as HTMLSelectElement).value) as WavSampleRate;
  lockedSampleRate.value = audioSampleRate.value;
  refreshAudioAnalysis(false);
}
function openAudioExport() {
  if (!graph.value) return;
  audioExportOpen.value = true;
  exportOpen.value = false;
  exportStatus.value = '';
  refreshAudioAnalysis(true);
  // A length named in the Agent instruction is the applied total length, so the
  // dialog opens on it instead of the default manual value.
  if (explicitExportDuration.value !== undefined
    && durationMode.value !== 'silent' && durationMode.value !== 'error') {
    exportStatus.value = `本次工程按文字要求的 ${explicitExportDuration.value.toFixed(3)} 秒导出。`;
  }
}
async function exportAudio() {
  if (exporting.value) return;
  if (durationMode.value === 'silent') {
    exportStatus.value = durationError.value;
    message.value = exportStatus.value;
    return;
  }
  const snapshot = exportSnapshot.value;
  if (!snapshot) {
    exportStatus.value = '无法导出：没有已提交的工程快照。';
    return;
  }
  // Re-plan from the locked snapshot and the sample rate in effect right now,
  // so a sample-rate change made just before clicking export is included.
  const format = audioFormat.value;
  const rate = audioSampleRate.value;
  const bitrate = audioBitrate.value;
  const plan = planExportDuration(analyzeExport(snapshot, rate), rate);
  if (plan.mode === 'auto') autoDuration.value = plan.seconds;
  if (plan.mode === 'silent' || plan.mode === 'error') {
    durationMode.value = plan.mode;
    durationError.value = plan.message;
    exportStatus.value = plan.mode === 'silent' ? plan.message : `无法导出：${plan.message}`;
    message.value = exportStatus.value;
    return;
  }
  const duration = plan.mode === 'manual' ? Number(exportDuration.value) : plan.seconds;
  if (duration === undefined || !Number.isFinite(duration) || duration < exportDurationMinimum || duration > exportDurationMaximum) {
    exportStatus.value = `请填写 ${exportDurationMinimum}–${exportDurationMaximum} 秒的导出时长。`;
    return;
  }
  const activeEngine = engine;
  exporting.value = true;
  exportStatus.value = '正在渲染当前修订…';
  try {
    await queue;
    const channels: 1 | 2 = effectiveChannels.value;
    const result = await activeEngine.render({ graph: snapshot, durationSeconds: duration, sampleRateHz: rate, channels });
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
      blob = await encodeMonoMp3(pcm, rate, bitrate);
      extension = 'mp3';
    }
    downloadBlob(blob, `anae-revision-${result.value.revision}.${extension}`);
    exportStatus.value = format === 'wav'
      ? `已导出修订 ${result.value.revision} 的 WAV · ${rate / 1000} kHz · 16 位${channels === 2 ? `立体声` : `单声道`}。`
      : `已导出修订 ${result.value.revision} 的 MP3 · ${bitrate} kbps。`;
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
function saveStateForProject(): Parameters<typeof serializeProjectForSave>[0] {
  const current = graph.value!;
  const nodeIds = new Set(current.nodes.map(node => node.id));
  nodeIds.add('$output');
  const layout = Object.fromEntries(Object.entries(positions.value).filter(([nodeId]) => nodeIds.has(nodeId)));
  const names = Object.fromEntries(Object.entries(nodeNames.value).filter(([nodeId]) => nodeIds.has(nodeId)));
  return {
    graph: current,
    definitions: editingDefinition.value === undefined ? trialDefinitions.value : (mainSnapshot.value?.catalog ?? trialDefinitions.value),
    layout,
    nodeNames: names,
    sampleBindings: { ...sampleBindings.value },
    definitionLayouts: pruneDefinitionLayouts(definitionLayouts.value, trialDefinitions.value),
    ...(definitionFormats.value === undefined ? {} : { definitionFormats: definitionFormats.value }),
    lookupAsset: assetId => findSampleByAssetId(assetId),
  };
}

/** Every project that carries definitions, sample material or a v4 origin saves as v4. */
function saveProject() {
  if (!graph.value) return;
  if (editingDefinition.value !== undefined) {
    message.value = '正在内部编辑定义：请先「退出并保存」或「放弃修改」，再保存工程。';
    return;
  }
  const mustSaveV4 = formalMode.value || trialMode.value || trialDefinitions.value.length > 0
    || Object.keys(sampleBindings.value).length > 0;
  if (mustSaveV4) {
    const serialized = serializeProjectForSave(saveStateForProject(), modules.value);
    if (!serialized.ok) {
      message.value = `无法保存 v4：${serialized.error.code} · ${serialized.error.message}；当前工程与文件保持不变。`;
      return;
    }
    const name = `${graph.value.graphId}-revision-${graph.value.revision}-v4.soundgraph.json`;
    downloadBlob(new Blob([serialized.value], { type: "application/json" }), name);
    exportOpen.value = false;
    const definitionCount = trialDefinitions.value.length;
    const assetCount = Object.keys(sampleBindings.value).length;
    message.value = `已另存为 v4 工程 ${name}（${definitionCount} 份定义、${assetCount} 个宿主素材绑定，素材字节随文件内嵌）。`;
    return;
  }
  // Plain v1/v2 functionality projects keep the historical 0.2.0 .soundgraph format.
  const assets: ProjectAsset[] = [];
  const seen = new Set<string>();
  const nodeIds = new Set(graph.value.nodes.map(node => node.id));
  let total = 0;
  for (const [nodeId, binding] of Object.entries(sampleBindings.value)) {
    if (!nodeIds.has(nodeId) || seen.has(binding.assetId)) continue;
    const asset = findSampleByAssetId(binding.assetId);
    if (asset === undefined) continue;
    total += asset.bytes.byteLength;
    if (total > MAX_PROJECT_ASSET_BYTES) {
      message.value = '工程素材超过 16 MB 上限，未保存。';
      return;
    }
    seen.add(binding.assetId);
    assets.push({ assetId: asset.assetId, name: asset.name, mimeType: asset.mimeType, bytes: encodeBase64(asset.bytes) });
  }
  let text: string;
  try {
    text = serializeProject(graph.value, positions.value, nodeNames.value, sampleBindings.value, assets);
  } catch (error) {
    message.value = error instanceof Error ? error.message : '工程保存失败。';
    return;
  }
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${graph.value.graphId}-revision-${graph.value.revision}.soundgraph`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  exportOpen.value = false;
  message.value = assets.length > 0
    ? `已保存 ${anchor.download}，内含 ${assets.length} 个素材。`
    : `已保存 ${anchor.download}。`;
}

/**
 * Explicit legacy v3 candidate export. It stays available only for old-format
 * regression evidence; projects with definitions/material save as v4.
 */
function saveTrialCandidate() {
  if (!graph.value) return;
  const blocker = trialSaveBlocker({
    graph: graph.value,
    sampleBindings: sampleBindings.value,
    nodeNames: nodeNames.value,
  });
  if (blocker !== null) {
    message.value = `未导出 v3 候选：${blocker}。画布和未保存的编辑仍保留。`;
    return;
  }
  const serialized = serializeCandidateProject(graph.value, positions.value, trialDefinitions.value);
  if (!serialized.ok) {
    message.value = `v3 候选导出失败：${serialized.error.code} · ${serialized.error.message}`;
    return;
  }
  const blob = new Blob([serialized.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${graph.value.graphId}-revision-${graph.value.revision}-subgraph-trial.soundgraph.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  exportOpen.value = false;
  message.value = `已导出旧格式 v3 候选 ${anchor.download}（不含素材字节，只用于旧格式回归）。`;
}function chooseFile() { fileInput.value?.click(); }
function chooseTrialFile() {
  trialEntryRequested.value = true;
  message.value = '打开 v3 子图试用工程。';
  fileInput.value?.click();
}
function clearVariantState() {
  variantsOpen.value = false;
  variantCandidates.value = [];
  variantError.value = '';
  variantParentSession.value = undefined;
  variantAdoptionInFlight.value = false;
}
// ------------------------------------------------- M2-R-10 subgraph entry ----
// The ordinary canvas has one catalog state; buttons are always visible. Every
// wrap/import/edit installs the new catalog through the adapter's four-argument
// rebuild entry and records a catalog snapshot with the graph operation.

function bindingsFromRecord(record: Record<string, SampleBinding>): Map<string, SampleAsset> {
  const map = new Map<string, SampleAsset>();
  for (const [nodeId, binding] of Object.entries(record)) {
    const asset = findSampleByAssetId(binding.assetId);
    if (asset !== undefined) map.set(nodeId, asset);
  }
  return map;
}

function definitionAssetsWith(assets: Iterable<SampleAsset | undefined>): ReadonlyMap<string, SampleAsset> {
  const map = new Map<string, SampleAsset>(currentTrialSampleAssets());
  for (const asset of assets) if (asset !== undefined) map.set(asset.assetId, asset);
  return map;
}

function samplePlayerAssetOf(nodeId: string): SampleAsset | undefined {
  return sampleForNode(nodeId) ?? (sampleBindings.value[nodeId] === undefined
    ? undefined
    : findSampleByAssetId(sampleBindings.value[nodeId]!.assetId));
}

/** Install an exact-version catalog and rebuild the engine atomically. */
async function installCatalog(catalog: readonly SubgraphDefinition[], sampleAssets?: ReadonlyMap<string, SampleAsset>): Promise<boolean> {
  const rebuilt = rebuildEditorEngine({
    catalog,
    bindings: currentSampleBindings(),
    sampleAssets: sampleAssets ?? currentTrialSampleAssets(),
  });
  if (!rebuilt.ok) {
    message.value = `无法重建子图目录：${rebuilt.error.code} · ${rebuilt.error.message}；当前工程保留。`;
    return false;
  }
  trialDefinitions.value = catalog;
  catalogRevision.value += 1;
  const listed = await engine.listModules();
  if (listed.ok) modules.value = listed.value;
  await refresh();
  return true;
}

/**
 * Record a catalog-only change (for example deleting an unused definition) as
 * one undo step. The rebuild happens first; on failure nothing is recorded.
 */
async function recordCatalogOnly(
  before: readonly SubgraphDefinition[], after: readonly SubgraphDefinition[], label: string,
): Promise<boolean> {
  if (!await installCatalog(after)) return false;
  const snapshot = snapshotPositions();
  undoStack.value.push({
    undo: [], redo: [], positionsBefore: snapshot, positionsAfter: snapshot,
    namesBefore: snapshotNames(), namesAfter: snapshotNames(),
    bindingsBefore: snapshotBindings(), bindingsAfter: snapshotBindings(),
    catalog: { before, after }, label,
  });
  redoStack.value = [];
  message.value = `已${label}，按 Ctrl+Z 可连同目录一起撤销。`;
  return true;
}

async function wrapSelectedSubgraph() {
  if (!graph.value) return;
  if (editingDefinition.value !== undefined) {
    message.value = '正在内部编辑定义；请先退出内部视图，再在主图封装。';
    return;
  }
  if (selectedIds.value.length === 0) {
    message.value = '请先在画布上框选要封装的节点。';
    return;
  }
  stop();
  const selected = [...selectedIds.value];
  const sampleBindingsForWrap: Record<string, string> = {};
  for (const nodeId of selected) {
    const asset = samplePlayerAssetOf(nodeId);
    if (asset !== undefined) sampleBindingsForWrap[nodeId] = asset.assetId;
  }
  const wrapped = wrapSelectionForEditor({
    graph: graph.value, selectedIds: selected, modules: modules.value,
    definitions: trialDefinitions.value, sampleBindings: sampleBindingsForWrap,
  });
  if (!wrapped.ok) {
    message.value = `无法封装：${wrapped.error.code} · ${wrapped.error.message}；工程没有改变。`;
    return;
  }
  const definition = wrapped.value.definition;
  const before = trialDefinitions.value;
  const next = [...before, definition];
  const sampleAssets = definitionAssetsWith(selected.map(nodeId => samplePlayerAssetOf(nodeId)));
  const rebuilt = rebuildEditorEngine({ catalog: next, bindings: currentSampleBindings(), sampleAssets });
  if (!rebuilt.ok) {
    message.value = `无法封装：${rebuilt.error.code} · ${rebuilt.error.message}；工程没有改变。`;
    return;
  }
  trialDefinitions.value = next;
  catalogRevision.value += 1;
  const listed = await engine.listModules();
  if (listed.ok) modules.value = listed.value;
  await refresh();
  const callNodeId = wrapped.value.callNodeId;
  const selectedPositions = selected.map(nodeId => positions.value[nodeId] ?? { x: 20, y: 20 });
  const left = Math.min(...selectedPositions.map(point => point.x));
  const top = Math.min(...selectedPositions.map(point => point.y));
  const ok = await commit(
    wrapped.value.operations as [GraphOperation, ...GraphOperation[]],
    `封装子图 ${definition.id}@${definition.version}`,
    () => {
      forgetSampleBindings(selected);
      positions.value[callNodeId] = { x: left, y: top };
      setSelection([callNodeId]);
    },
    undefined,
    { before, after: next },
  );
  if (!ok) {
    const rolledBack = rebuildEditorEngine({ catalog: before, bindings: currentSampleBindings(), sampleAssets: currentTrialSampleAssets() });
    if (rolledBack.ok) {
      trialDefinitions.value = before;
      catalogRevision.value += 1;
      const modulesAfterRollback = await engine.listModules();
      if (modulesAfterRollback.ok) modules.value = modulesAfterRollback.value;
      await refresh();
    }
    message.value = '封装失败：目录已回退，原工程保留。';
    return;
  }
  trialMode.value = true;
  subgraphPanelOpen.value = true;
  subgraphPanelTab.value = 'definitions';
  const callLabel = label(callNodeId);
  message.value = `已封装 ${selected.length} 个节点为 ${definition.id}@${definition.version}，放置实例「${callLabel}」。按 Ctrl+Z 可连同目录一起撤销。`;
}

function openDefinitionDialog() {
  definitionText.value = '';
  definitionOpen.value = true;
}
function chooseDefinitionFile() { definitionInput.value?.click(); }
async function importDefinitionFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !graph.value) return;
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    message.value = `无法导入子图：读取文件 ${file.name} 失败（${error instanceof Error ? error.message : String(error)}），当前工程保留。`;
    return;
  }
  await importDefinitionText(text, file.name);
}
async function importPastedDefinition() {
  await importDefinitionText(definitionText.value, '粘贴内容');
}
async function importDefinitionText(text: string, source = '子图定义') {
  if (!graph.value) return;
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      message.value = `无法导入子图：${source} 不是有效的 JSON，当前工程保留。`;
      return;
    }
    const valid = importDefinitionValue(parsed, {
      graph: graph.value, existing: trialDefinitions.value, modules: modules.value,
    });
    if (!valid.ok) {
      message.value = `无法导入子图：${valid.error.code} · ${valid.error.message}（当前工程保留）`;
      return;
    }
    const candidate = valid.value;
    const catalogWithCandidate = [...trialDefinitions.value, candidate];
    const neededAssetIds = definitionSampleAssetIds(catalogWithCandidate, { id: candidate.id, version: candidate.version });
    const missing = neededAssetIds.filter(assetId => findSampleByAssetId(assetId) === undefined);
    if (missing.length > 0) {
      message.value = `无法导入子图：定义内部素材不在当前会话（${missing.map(assetId => `${assetId.slice(0, 12)}…`).join('、')}），导入会丢失声音；当前工程保留。`;
      return;
    }
    const sampleAssets = definitionAssetsWith(neededAssetIds.map(assetId => findSampleByAssetId(assetId)));
    const previousCatalog = trialDefinitions.value;
    const nextCatalog = [...previousCatalog, candidate];
    if (!await installCatalog(nextCatalog, sampleAssets)) return;
    const center = visibleWorldCenter();
    const existingCalls = graph.value?.nodes.filter(node => node.moduleId.startsWith('anae.subgraph.')).length ?? 0;
    const rowOffset = Math.min(existingCalls, 6) * 170;
    const parameters = Object.fromEntries(candidate.parameters.map(parameter => [parameter.id, parameter.default]));
    const ids = [0, 1].map(() => `call-${crypto.randomUUID()}`);
    const operations = ids.map(id => ({
      type: 'node.add' as const,
      node: {
        id, moduleId: candidate.id, moduleVersion: candidate.version,
        layerId: activeLayerId.value, parameters,
      },
    }));
    const placed = await commit(operations as [GraphOperation, ...GraphOperation[]], `放置用户子图 ${candidate.id}`, () => {
      ids.forEach((id, index) => { positions.value[id] = { x: center.x - 130 + index * 300, y: center.y - 80 + rowOffset }; });
      setSelection(ids);
    }, undefined, { before: previousCatalog, after: nextCatalog });
    if (!placed) {
      if (await installCatalog(previousCatalog)) message.value = '无法放置子图实例：导入已回退，原工程保留。';
      return;
    }
    definitionOpen.value = false;
    definitionText.value = '';
    trialMode.value = true;
    subgraphPanelOpen.value = true;
    subgraphPanelTab.value = 'definitions';
    message.value = `已导入 ${candidate.id}@${candidate.version} 并放置两份实例。按 Ctrl+Z 可连同目录一起撤销。`;
  } catch (error) {
    message.value = `无法导入子图：处理 ${source} 时出错（${error instanceof Error ? error.message : String(error)}），当前工程保留。`;
  }
}

// --------------------------------------------- definition panel and editing ----

const panelFacts = computed(() => catalogFacts(trialDefinitions.value).facts);
const panelInstances = computed(() => (graph.value === undefined || editingDefinition.value !== undefined
  ? []
  : instanceViews(graph.value, trialDefinitions.value, modules.value)));
const visibleDefinition = computed<SubgraphDefinition | undefined>(() => {
  const editing = editingDefinition.value;
  if (editing !== undefined) return editing.draft;
  return trialDefinitions.value.at(-1);
});
const panelTargets = computed(() => (graph.value?.nodes ?? []).flatMap(node => {
  const definition = defFor(node.moduleId, node.moduleVersion);
  if (definition === undefined) return [];
  return definition.inputs.map(port => ({
    value: `${node.id}:${port.id}`,
    label: `${label(node.id)} · 输入 ${port.id}（${port.kind}）`,
    kind: port.kind,
  }));
}));
const panelOutputTargets = computed(() => (graph.value?.nodes ?? []).flatMap(node => {
  const definition = defFor(node.moduleId, node.moduleVersion);
  if (definition === undefined) return [];
  return definition.outputs.map(port => ({
    value: `${node.id}:${port.id}`,
    label: `${label(node.id)} · 输出 ${port.id}（${port.kind}）`,
    kind: port.kind,
  }));
}));
const panelParameterTargets = computed(() => (graph.value?.nodes ?? []).flatMap(node => {
  const definition = defFor(node.moduleId, node.moduleVersion);
  if (definition === undefined) return [];
  return definition.parameters
    .filter(parameter => parameter.id !== 'sampleId' && parameter.id !== 'inputs')
    .map(parameter => ({
      value: `${node.id}:${parameter.id}`,
      label: `${label(node.id)} · ${parameter.id}`,
      parameter,
    }));
}));
const internalSampleNodes = computed(() => (graph.value?.nodes ?? []).filter(node => node.moduleId === 'anae.sample-player'));

function openSubgraphPanel(tab: 'definitions' | 'instances' | 'edit' = 'definitions') {
  subgraphPanelOpen.value = true;
  subgraphPanelTab.value = tab;
}
function selectInstance(nodeId: string) {
  setSelection([nodeId]);
  detailsNodeId.value = nodeId;
  detailsOpen.value = true;
  message.value = `已选中实例 ${label(nodeId)}。`;
}
function exportDefinitionFile(definition: SubgraphDefinition) {
  downloadBlob(
    new Blob([JSON.stringify(definition, null, 2)], { type: 'application/json' }),
    `${definition.id}@${definition.version}.subgraph.json`,
  );
  message.value = `已导出定义文件 ${definition.id}@${definition.version}.subgraph.json。`;
}
async function deleteDefinition(id: string, version: string) {
  if (!graph.value) return;
  const blocker = definitionDeleteBlocker(graph.value, trialDefinitions.value, modules.value, id, version);
  if (blocker !== null) { panelMessage.value = blocker; message.value = `无法删除定义：${blocker}`; return; }
  const before = trialDefinitions.value;
  const after = before.filter(definition => !(definition.id === id && definition.version === version));
  if (await recordCatalogOnly(before, after, `删除定义 ${id}@${version}`)) {
    panelMessage.value = `已删除定义 ${id}@${version}；没有实例或嵌套引用。`;
  }
}

function mainSnapshotBindings(snapshot: MainSnapshot): Map<string, SampleAsset> {
  return bindingsFromRecord(snapshot.sampleBindings);
}

function enterSubgraph(id: string, version: string) {
  if (editingDefinition.value !== undefined) { panelMessage.value = '已经在内部编辑中。'; return; }
  const definition = trialDefinitions.value.find(item => item.id === id && item.version === version);
  if (definition === undefined || graph.value === undefined) { panelMessage.value = `找不到定义 ${id}@${version}。`; return; }
  stop();
  cancel();
  mainSnapshot.value = {
    graphId: graphId.value,
    graph: JSON.parse(JSON.stringify(graph.value)) as SoundGraph,
    positions: snapshotPositions(),
    nodeNames: snapshotNames(),
    sampleBindings: JSON.parse(JSON.stringify(sampleBindings.value)) as Record<string, SampleBinding>,
    activeLayerId: activeLayerId.value,
    soloLayerId: soloLayerId.value,
    undoStack: [...undoStack.value],
    redoStack: [...redoStack.value],
    explicitExportDuration: explicitExportDuration.value,
    catalog: trialDefinitions.value,
    formalMode: formalMode.value,
    trialEntryRequested: trialEntryRequested.value,
  };
  const internalGraph = definitionToGraph(definition);
  const internalBindings = definitionSampleBindings(definition, currentTrialSampleAssets());
  const opened = rebuildDefinitionEditorEngine({
    graph: internalGraph,
    catalog: trialDefinitions.value,
    definitionBindings: internalBindings,
    definitionAssets: currentTrialSampleAssets(),
  });
  if (!opened.ok) {
    mainSnapshot.value = undefined;
    panelMessage.value = `无法进入内部编辑：${opened.error.code} · ${opened.error.message}`;
    return;
  }
  void engine.listModules().then(listed => { if (listed.ok) modules.value = listed.value; });
  graphId.value = internalGraph.graphId;
  // A definition layout stores only internal local nodes; merge the deterministic
  // grid for nodes a hand-edited/partial map does not mention, and always provide
  // the $output card position the template requires.
  const savedLayout = layoutForDefinition(definitionLayouts.value, definition);
  const fallbackGrid = gridLayout(internalGraph);
  positions.value = savedLayout === undefined
    ? fallbackGrid
    : { ...fallbackGrid, ...savedLayout, $output: savedLayout.$output ?? fallbackGrid.$output ?? { x: 1010, y: 110 } };
  nodeNames.value = {};
  sampleBindings.value = Object.fromEntries([...internalBindings].map(([nodeId, asset]) => [nodeId, bindingFor(asset)]));
  activeLayerId.value = internalGraph.layers[0]?.id ?? 'main';
  soloLayerId.value = undefined;
  undoStack.value = [];
  redoStack.value = [];
  selectedIds.value = [];
  detailsOpen.value = false;
  detailsNodeId.value = undefined;
  exportOpen.value = false;
  projectSession.value += 1;
  trialMode.value = true;
  editingDefinition.value = {
    id: definition.id,
    version: definition.version,
    draft: JSON.parse(JSON.stringify(definition)) as SubgraphDefinition,
  };
  subgraphPanelOpen.value = true;
  subgraphPanelTab.value = 'edit';
  pendingModule.value = undefined;
  void refresh();
  panelMessage.value = `正在编辑 ${definition.id}@${definition.version}；画布是定义内部图，退出保存会生成新版本并显式升级实例。`;
  message.value = panelMessage.value;
}

async function restoreMainFromSnapshot(
  snapshot: MainSnapshot, keepCatalog: readonly SubgraphDefinition[],
  definitionAssets: ReadonlyMap<string, SampleAsset> = currentTrialSampleAssets(),
): Promise<boolean> {
  const rebuilt = rebuildEditorEngine({
    graph: snapshot.graph,
    catalog: keepCatalog,
    bindings: mainSnapshotBindings(snapshot),
    sampleAssets: definitionAssets,
  });
  if (!rebuilt.ok) {
    panelMessage.value = `无法返回主图：${rebuilt.error.code} · ${rebuilt.error.message}；仍停留在内部视图。`;
    return false;
  }
  const listed = await engine.listModules();
  if (listed.ok) modules.value = listed.value;
  graphId.value = snapshot.graphId;
  await refresh();
  positions.value = snapshot.positions;
  nodeNames.value = snapshot.nodeNames;
  sampleBindings.value = snapshot.sampleBindings;
  activeLayerId.value = snapshot.activeLayerId;
  soloLayerId.value = snapshot.soloLayerId;
  explicitExportDuration.value = snapshot.explicitExportDuration;
  undoStack.value = snapshot.undoStack;
  redoStack.value = snapshot.redoStack;
  projectSession.value += 1;
  trialDefinitions.value = keepCatalog;
  catalogRevision.value += 1;
  formalMode.value = snapshot.formalMode;
  trialEntryRequested.value = snapshot.trialEntryRequested;
  trialMode.value = true;
  editingDefinition.value = undefined;
  mainSnapshot.value = undefined;
  selectedIds.value = [];
  detailsOpen.value = false;
  pendingModule.value = undefined;
  return true;
}

async function exitSubgraph(save: boolean): Promise<boolean> {
  const editing = editingDefinition.value;
  const snapshot = mainSnapshot.value;
  if (editing === undefined || snapshot === undefined) return false;
  if (!save) {
    if (await restoreMainFromSnapshot(snapshot, snapshot.catalog)) {
      panelMessage.value = '已放弃定义修改；主图与目录保持不变。';
      message.value = panelMessage.value;
      subgraphPanelTab.value = 'definitions';
      return true;
    }
    return false;
  }
  if (graph.value === undefined) return false;
  const slots = definitionSampleSlots(graph.value, nodeId => sampleForNode(nodeId));
  const internalAssets = new Map<string, SampleAsset>(currentTrialSampleAssets());
  for (const nodeId of Object.keys(slots)) {
    const asset = sampleForNode(nodeId);
    if (asset !== undefined) internalAssets.set(asset.assetId, asset);
  }
  const saved = saveEditedDefinition({
    base: editing.draft,
    internalGraph: graph.value,
    sampleSlots: slots,
    mainGraph: snapshot.graph,
    catalog: snapshot.catalog,
    modules: modules.value,
  });
  if (!saved.ok) {
    panelMessage.value = `无法保存定义：${saved.error.code} · ${saved.error.message}；仍停留在内部视图，可修正后重试或放弃修改。`;
    message.value = panelMessage.value;
    return false;
  }
  const breaking = saved.value.plan.impact.breaking;
  if (breaking.length > 0) {
    panelMessage.value = `无法升级主图实例：${breaking.slice(0, 2).map(problem => problem.message).join('；')}${breaking.length > 2 ? ` 等 ${breaking.length} 项` : ''}。仍停留在内部视图。`;
    message.value = panelMessage.value;
    return false;
  }
  const savedInternalLayout = snapshotPositions();
  const next = saved.value.nextDefinition;
  const upgradedIds = saved.value.plan.impact.affectedCallNodeIds;
  const operations = saved.value.plan.operations as [GraphOperation, ...GraphOperation[]];
  if (operations.length > 0) {
    if (!await restoreMainFromSnapshot(snapshot, saved.value.nextCatalog, internalAssets)) return false;
    const labelText = `保存定义 ${editing.id}@${editing.version} 为 @${next.version}`;
    const committed = await commit(operations, labelText, () => {
      setSelection(upgradedIds);
    }, undefined, { before: snapshot.catalog, after: saved.value.nextCatalog });
    if (!committed) {
      panelMessage.value = '实例升级失败：目录与实例已回退到保存前状态。';
      await restoreMainFromSnapshot(snapshot, snapshot.catalog, internalAssets);
      return false;
    }
    definitionLayouts.value = withDefinitionLayout(definitionLayouts.value, next, savedInternalLayout);
    subgraphPanelTab.value = 'definitions';
    panelMessage.value = `已保存为 ${next.id}@${next.version}，并升级 ${upgradedIds.length} 个实例；定义内部布局已保存到新版本；Ctrl+Z 可连同目录一起撤销。`;
  } else {
    if (!await restoreMainFromSnapshot(snapshot, saved.value.nextCatalog, internalAssets)) return false;
    await recordCatalogOnly(snapshot.catalog, saved.value.nextCatalog, `保存定义 ${editing.id}@${editing.version} 为 @${next.version}`);
    definitionLayouts.value = withDefinitionLayout(definitionLayouts.value, next, savedInternalLayout);
    panelMessage.value = `已保存为 ${next.id}@${next.version}；主图没有该定义的实例，目录变更可撤销；定义内部布局已保存到新版本。`;
  }
  message.value = panelMessage.value;
  return true;
}

function definitionEditCatalog(editing: EditingDefinitionState): readonly SubgraphDefinition[] {
  // The definition being edited is not part of its own validation catalog.
  return trialDefinitions.value.filter(definition => !(definition.id === editing.id && definition.version === editing.version));
}
/**
 * The panel's declaration draft can lag behind the internal canvas while the
 * author adds nodes or wires. Structural edits (ports/parameters/samples) must
 * validate against the current internal graph, so synchronize the body first.
 */
function syncedEditingDraft(editing: EditingDefinitionState): SubgraphDefinition {
  if (graph.value === undefined) return editing.draft;
  const slots = definitionSampleSlots(graph.value, nodeId => sampleForNode(nodeId));
  const synced = graphToDefinition(editing.draft, graph.value, slots);
  return synced.ok ? synced.value : editing.draft;
}
function addInputPort() {
  const editing = editingDefinition.value;
  if (editing === undefined) { panelMessage.value = '只在内部编辑视图中可编辑端口。'; return; }
  const [nodeId, portId] = portDraft.value.target.split(':');
  if (!nodeId || !portId) { panelMessage.value = '请选择内部目标输入端口。'; return; }
  const target = panelTargets.value.find(item => item.value === portDraft.value.target);
  if (target === undefined || target.kind !== portDraft.value.kind) { panelMessage.value = '内部目标端口的类型与所选类型不一致。'; return; }
  const existing = new Set(editing.draft.inputs.map(port => port.id));
  let index = 1;
  while (existing.has(`${portDraft.value.kind}In${index}`)) index += 1;
  const port = {
    id: `${portDraft.value.kind}In${index}`,
    kind: portDraft.value.kind,
    displayName: portDraft.value.name.trim().length > 0 ? portDraft.value.name.trim() : `${label(nodeId)}.${portId}`,
    ...(portDraft.value.kind === 'audio' ? {} : { required: false }),
    targets: [{ nodeId, portId }],
  };
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'port.add', direction: 'input', port }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法新增输入端口：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已新增输入端口 ${port.id}（${portDraft.value.kind}）→ ${target.label}；退出保存后生效。`;
}
function addOutputPort() {
  const editing = editingDefinition.value;
  if (editing === undefined) { panelMessage.value = '只在内部编辑视图中可编辑端口。'; return; }
  const [nodeId, portId] = portDraft.value.target.split(':');
  if (!nodeId || !portId) { panelMessage.value = '请选择内部来源输出端口。'; return; }
  const target = panelOutputTargets.value.find(item => item.value === portDraft.value.target);
  if (target === undefined || target.kind !== portDraft.value.kind) { panelMessage.value = '内部来源端口的类型与所选类型不一致。'; return; }
  const existing = new Set(editing.draft.outputs.map(port => port.id));
  let index = 1;
  while (existing.has(`${portDraft.value.kind}Out${index}`)) index += 1;
  const port = {
    id: `${portDraft.value.kind}Out${index}`,
    kind: portDraft.value.kind,
    displayName: portDraft.value.name.trim().length > 0 ? portDraft.value.name.trim() : `${label(nodeId)}.${portId}`,
    source: { nodeId, portId },
  };
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'port.add', direction: 'output', port }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法新增输出端口：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已新增输出端口 ${port.id}（${portDraft.value.kind}）← ${target.label}；退出保存后生效。`;
}
function removeDefinitionPort(direction: 'input' | 'output', portId: string) {
  const editing = editingDefinition.value;
  if (editing === undefined) return;
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'port.remove', direction, portId }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法删除端口：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已删除${direction === 'input' ? '输入' : '输出'}端口 ${portId}；退出保存会作为新版本并显式升级实例。`;
}
function addPublicParameter() {
  const editing = editingDefinition.value;
  if (editing === undefined) { panelMessage.value = '只在内部编辑视图中可编辑公开参数。'; return; }
  const target = panelParameterTargets.value.find(item => item.value === parameterDraft.value.target);
  if (target === undefined) { panelMessage.value = '请选择内部节点参数作为公开参数目标。'; return; }
  const [nodeId] = parameterDraft.value.target.split(':');
  if (!nodeId) { panelMessage.value = '目标参数路径无效。'; return; }
  const parameter = target.parameter;
  const existing = new Set(editing.draft.parameters.map(item => item.id));
  let id = parameterDraft.value.id.trim().length > 0 ? parameterDraft.value.id.trim() : parameter.id;
  if (existing.has(id)) id = `${nodeId.slice(0, 8)}_${parameter.id}`;
  if (existing.has(id)) { panelMessage.value = `公开参数 ${id} 已存在。`; return; }
  const publicParameter = {
    id,
    description: `${nodeId}.${parameter.id}`,
    unit: parameter.unit,
    minimum: parameter.minimum,
    maximum: parameter.maximum,
    default: parameter.default,
    automatable: true,
    targets: [{ nodeId, parameterId: parameter.id, kind: 'parameter' as const, offset: 0, scale: 1 }],
  };
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'parameter.add', parameter: publicParameter }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法新增公开参数：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已新增公开参数 ${id} → ${target.label}；退出保存后生效。`;
}
function removePublicParameter(parameterId: string) {
  const editing = editingDefinition.value;
  if (editing === undefined) return;
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'parameter.remove', parameterId }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法删除公开参数：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已删除公开参数 ${parameterId}；退出保存会作为新版本并显式升级实例。`;
}
function chooseDefinitionSample(localNodeId: string) {
  if (editingDefinition.value === undefined) { panelMessage.value = '只在内部编辑视图中可绑定素材。'; return; }
  pendingSlotNodeId.value = localNodeId;
  slotInput.value?.click();
}
async function definitionSampleFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const localNodeId = pendingSlotNodeId.value;
  pendingSlotNodeId.value = undefined;
  const editing = editingDefinition.value;
  if (!file || localNodeId === undefined || editing === undefined) return;
  const result = await importSample(file);
  if (!result.ok) { panelMessage.value = `无法导入素材：${result.error}`; return; }
  const asset = result.asset;
  const node = graph.value?.nodes.find(item => item.id === localNodeId);
  if (node !== undefined) {
    const ok = await commit(
      [{ type: 'parameter.set', nodeId: localNodeId, parameterId: 'sampleId', value: asset.handle }],
      `绑定内部素材 ${asset.name}`,
      () => rememberSampleBinding(localNodeId, asset),
    );
    if (!ok) return;
  } else {
    rememberSampleBinding(localNodeId, asset);
  }
  let draft = syncedEditingDraft(editing);
  if (draft.schemaVersion !== '0.3.0') draft = { ...draft, schemaVersion: '0.3.0' } as SubgraphDefinition;
  const edited = applyDefinitionEdits(
    draft, [{ type: 'sample.set', sample: { localNodeId, assetId: asset.assetId, name: asset.name } }],
    modules.value, definitionEditCatalog(editing),
  );
  if (!edited.ok) { panelMessage.value = `素材已导入但绑定失败：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已把 ${asset.name} 绑定到内部节点 ${localNodeId}；定义保存为 0.3.0 并写入 samples 槽位。`;
}
function clearDefinitionSample(localNodeId: string) {
  const editing = editingDefinition.value;
  if (editing === undefined) return;
  forgetSampleBindings([localNodeId]);
  const edited = applyDefinitionEdits(syncedEditingDraft(editing), [{ type: 'sample.remove', localNodeId }], modules.value, definitionEditCatalog(editing));
  if (!edited.ok) { panelMessage.value = `无法移除素材槽位：${edited.error.message}`; return; }
  editingDefinition.value = { ...editing, draft: edited.value };
  panelMessage.value = `已移除内部节点 ${localNodeId} 的素材槽位。`;
}
function internalModuleLabel(nodeId: string): string {
  return label(nodeId);
}
const panelSampleRows = computed(() => internalSampleNodes.value.map(node => ({
  localNodeId: node.id,
  nodeLabel: label(node.id),
  boundName: sampleForNode(node.id)?.name,
})));
function handlePanelPort(payload: { kind: 'audio' | 'control' | 'event'; direction: 'input' | 'output'; target: string; name: string }) {
  portDraft.value = { kind: payload.kind, direction: payload.direction, target: payload.target, name: payload.name };
  if (payload.direction === 'input') addInputPort();
  else addOutputPort();
}
function handlePanelParameter(payload: { target: string; id: string }) {
  parameterDraft.value = { target: payload.target, id: payload.id };
  addPublicParameter();
}
function openVariants() {
  if (!trialMode.value) {
    message.value = '声音变体先在子图试用入口提供。';
    return;
  }
  variantsOpen.value = true;
  variantCandidates.value = [];
  variantError.value = '';
  variantParentSession.value = undefined;
}
function generateVariantSet() {
  if (!graph.value) return;
  const result = generateVariants(graph.value, modules.value, Number(variantSeed.value), 3);
  if (!result.ok) {
    variantCandidates.value = [];
    variantError.value = result.error.message;
    return;
  }
  variantCandidates.value = result.value;
  variantError.value = '';
  variantParentSession.value = projectSession.value;
}
function variantSummary(candidate: VariantCandidate): string {
  if (!graph.value) return '';
  return candidate.changes.map(change => {
    const node = graph.value!.nodes.find(item => item.id === change.nodeId);
    const parameter = node ? parameterLabel(node, change.parameterId) : change.parameterId;
    return `${label(change.nodeId)} ${parameter} ${change.value}`;
  }).join(' · ');
}
async function previewVariant(candidate: VariantCandidate) {
  if (!graph.value) return;
  const preview = variantGraph(graph.value, candidate);
  if (!preview.ok) {
    variantError.value = '候选已过期，请重新生成。';
    return;
  }
  await play(preview.value);
}
async function adoptVariant(candidate: VariantCandidate) {
  if (!graph.value || variantAdoptionInFlight.value) return;
  const parentSession = variantParentSession.value;
  const blockedNow = variantAdoptionBlocker(candidate, graph.value, projectSession.value, parentSession);
  if (blockedNow !== null) {
    variantError.value = blockedNow;
    return;
  }
  variantAdoptionInFlight.value = true;
  let guardMessage: string | null = null;
  try {
    stop();
    const operations = variantOperations(candidate) as [GraphOperation, ...GraphOperation[]];
    const ok = await commit(
      operations,
      `采纳声音变体 ${candidate.index + 1}`,
      undefined,
      current => {
        guardMessage = variantAdoptionBlocker(candidate, current, projectSession.value, parentSession);
        return guardMessage;
      },
    );
    if (!ok) {
      variantError.value = guardMessage ?? '采纳失败，请重试。';
      return;
    }
    clearVariantState();
    message.value = `已采纳候选 ${candidate.index + 1}，可用 Ctrl+Z 一次撤销。`;
  } finally {
    variantAdoptionInFlight.value = false;
  }
}
function closeVariants() {
  stop();
  variantsOpen.value = false;
  variantCandidates.value = [];
  variantError.value = '';
  message.value = '已关闭声音变体；原工程未修改。';
}
function chooseSample() {
  sampleInput.value?.click();
}
function rememberSampleBinding(nodeId: string, asset: SampleAsset) {
  sampleBindings.value = { ...sampleBindings.value, [nodeId]: bindingFor(asset) };
  bindSampleNode(nodeId, asset);
}
function forgetSampleBindings(nodeIds: readonly string[]) {
  if (nodeIds.length === 0) return;
  const next = { ...sampleBindings.value };
  for (const nodeId of nodeIds) delete next[nodeId];
  sampleBindings.value = next;
  unbindSampleNodes(nodeIds);
}
async function importSampleFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const result = await importSample(file);
  if (!result.ok) {
    message.value = `无法导入素材：${result.error}`;
    return;
  }
  const asset = result.asset;
  const center = visibleWorldCenter();
  const id = `sample-${crypto.randomUUID()}`;
  const ok = await commit(
    [{ type: 'node.add', node: { id, moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: activeLayerId.value, parameters: { sampleId: asset.handle } } }],
    `导入素材 ${asset.name}`,
    () => {
      positions.value[id] = { x: center.x, y: center.y };
      rememberSampleBinding(id, asset);
    },
  );
  if (!ok) return;
  message.value = `已导入 ${asset.name}：${asset.durationSeconds.toFixed(2)} 秒、${asset.sampleRate / 1000} kHz、${asset.channels.length} 声道。`;
}
function chooseRebind(nodeId: string) {
  pendingRebindId.value = nodeId;
  rebindInput.value?.click();
}
async function rebindSampleFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const nodeId = pendingRebindId.value;
  pendingRebindId.value = undefined;
  if (!file || nodeId === undefined) return;
  if (!graph.value?.nodes.some(node => node.id === nodeId)) {
    message.value = '无法绑定素材：节点已不存在。';
    return;
  }
  const result = await importSample(file);
  if (!result.ok) {
    message.value = `无法绑定素材：${result.error}`;
    return;
  }
  const asset = result.asset;
  const ok = await commit(
    [{ type: 'parameter.set', nodeId, parameterId: 'sampleId', value: asset.handle }],
    `绑定素材 ${asset.name}`,
    () => rememberSampleBinding(nodeId, asset),
  );
  if (!ok) return;
  message.value = `已把 ${asset.name} 显式绑定到${label(nodeId)}。`;
}
function sampleLabel(node: NodeInstance) {
  const handle = node.parameters.sampleId;
  const asset = sampleForNode(node.id);
  if (asset !== undefined) return `${asset.name} · ${asset.durationSeconds.toFixed(2)} 秒`;
  const binding = sampleBindings.value[node.id];
  if (binding !== undefined) return `素材 ${handle}（缺失：${binding.name}）`;
  return `素材 ${handle}（未绑定）`;
}

﻿/** Shared tail of every project open: install the engine, then the editor state. */
async function applyOpenedProject(
  state: OpenedProjectState,
  fileName: string,
  mode: 'v4' | 'v3',
  note: string,
): Promise<boolean> {
  const opened = rebuildEditorEngine({
    graph: state.graph,
    catalog: state.definitions,
    bindings: state.bindings,
    sampleAssets: state.definitionAssets,
  });
  if (!opened.ok) {
    message.value = `无法打开 ${fileName}：${opened.error.code} · ${opened.error.message}。当前工程保持不变。`;
    return false;
  }
  const modulesResult = await engine.listModules();
  if (modulesResult.ok) modules.value = modulesResult.value;
  explicitExportDuration.value = undefined;
  stop();
  closePreviewContext();
  graphId.value = state.graph.graphId;
  await refresh();
  positions.value = layoutForGraph(state.graph, state.layout as Record<string, { x: number; y: number }>);
  nodeNames.value = { ...state.nodeNames };
  activeLayerId.value = state.graph.layers[0]?.id ?? 'main';
  soloLayerId.value = undefined;
  newLayerName.value = '';
  sampleBindings.value = { ...state.resolvedBindings };
  undoStack.value = [];
  redoStack.value = [];
  pendingModule.value = undefined;
  selectedIds.value = [];
  clipboard.value = undefined;
  marquee.value = undefined;
  contextMenu.value = undefined;
  renaming.value = undefined;
  clearConfirmOpen.value = false;
  detailsOpen.value = false;
  detailsNodeId.value = undefined;
  editingDefinition.value = undefined;
  mainSnapshot.value = undefined;
  definitionLayouts.value = sanitizeDefinitionLayouts(state.definitionLayouts);
  definitionFormats.value = state.definitionFormats;
  cancel();
  exportOpen.value = false;
  projectSession.value += 1;
  trialMode.value = true;
  formalMode.value = mode === 'v4';
  trialDefinitions.value = state.definitions;
  catalogRevision.value += 1;
  clearVariantState();
  clearAgentDraft();
  const missingSampleNote = state.missingInternalSamples.length > 0
    ? ` 注意：${state.missingInternalSamples.length} 个定义内部素材不在文件中，播放会给出缺素材诊断。`
    : '';
  const remappedNote = state.remapped.length > 0
    ? ` 素材按内容重新登记：${state.remapped.map(entry => `${entry.name} → ${entry.to.slice(0, 12)}…`).join("、")}。`
    : '';
  message.value = `${note} 修订 ${graph.value?.revision ?? '—'}。${remappedNote}${missingSampleNote}`;
  return true;
}

/**
 * v3 trial project: parse with the app's legacy reader, reject lossy files with
 * the existing located messages, then migrate to an in-memory v4 project (the
 * migration never writes the source file). From then on the session saves v4.
 */
async function openTrialFile(fileName: string, text: string): Promise<boolean> {
  const parsed = parseCandidateProject(text, baseNodeDefinitions());
  if (!parsed.ok) {
    message.value = `无法打开试用工程：${parsed.error.code} · ${parsed.error.message}`;
    return false;
  }
  if (parsed.value.source.graph.nodes.some(node => node.moduleId === 'anae.sample-player')) {
    message.value = '无法打开试用工程：候选格式不支持素材采样节点。';
    return false;
  }
  if (parsed.value.definitions.some(definition => definition.nodes.some(node => node.moduleId === 'anae.sample-player'))) {
    message.value = '无法打开试用工程：v3 试用格式不携带素材字节，定义内的采样节点会静默丢失；请改用 v4 工程格式。';
    return false;
  }
  const migrated = migrateTrialToFormal(parsed.value.source);
  if (!migrated.ok) {
    message.value = `无法打开试用工程：${migrated.error.message} 当前工程保持不变。`;
    return false;
  }
  const opened = await openV4ProjectObject(migrated.value as unknown as OpenableProject, baseNodeDefinitions());
  if (!opened.ok) {
    message.value = `无法打开试用工程：${opened.error.code} · ${opened.error.message}`;
    return false;
  }
  trialEntryRequested.value = true;
  return applyOpenedProject(opened.value, fileName, 'v3', `已打开 ${fileName} 并迁移为 v4 内存工程（原文件未改写，保存时写 v4）`);
}

/** v4 project: the public SDK reader resolves structure and sample usage. */
async function openFormalFile(fileName: string, text: string): Promise<boolean> {
  const opened = await openV4ProjectText(text, baseNodeDefinitions());
  if (!opened.ok) {
    message.value = `无法打开 v4 工程：${opened.error.code} · ${opened.error.message}。当前工程保持不变。`;
    return false;
  }
  return applyOpenedProject(opened.value, fileName, 'v4', `已打开 v4 工程 ${fileName}。`);
}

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
  if (isFormalProjectText(text)) {
    await openFormalFile(file.name, text);
    return;
  }
  if (isCandidateProjectText(text)) {
    if (!trialEntryRequested.value) {
      message.value = '这是 v3 子图试用工程，请从「子图试用」入口打开。';
      return;
    }
    await openTrialFile(file.name, text);
    return;
  }
  const parsed = parseProject(text, modules.value);
  if (!parsed.ok) {
    message.value = `无法打开：${parsed.error}`;
    return;
  }
  const embedded = parsed.project.assets.map(asset => ({
    assetId: asset.assetId,
    name: asset.name,
    mimeType: asset.mimeType,
    bytes: decodeBase64(asset.bytes),
  }));
  if (embedded.length > 0) {
    const loaded = await loadProjectAssets(embedded);
    if (!loaded.ok) {
      message.value = `无法打开：${loaded.error}`;
      return;
    }
  }
  const bindings = new Map<string, SampleAsset>();
  const nodes = parsed.project.graph.nodes.map(node => {
    if (node.moduleId !== 'anae.sample-player') return node;
    const binding = parsed.project.sampleBindings[node.id];
    if (binding === undefined) return node;
    const asset = findSampleByAssetId(binding.assetId);
    if (asset === undefined) return node;
    bindings.set(node.id, asset);
    return { ...node, parameters: { ...node.parameters, sampleId: asset.handle } };
  });
  const openedGraph = { ...parsed.project.graph, nodes };
  const opened = openEngine(openedGraph, bindings);
  if (!opened.ok) {
    message.value = `无法打开：${opened.error.code} · ${opened.error.message}`;
    return;
  }
  const modulesResult = await engine.listModules();
  if (modulesResult.ok) modules.value = modulesResult.value;
  trialMode.value = false;
  formalMode.value = false;
  trialDefinitions.value = [];
  trialEntryRequested.value = false;
  editingDefinition.value = undefined;
  mainSnapshot.value = undefined;
  definitionLayouts.value = {};
  definitionFormats.value = undefined;
  clearVariantState();
  explicitExportDuration.value = undefined;
  stop();
  closePreviewContext();
  graphId.value = openedGraph.graphId;
  await refresh();
  positions.value = layoutForGraph(openedGraph, parsed.project.layout);
  nodeNames.value = { ...parsed.project.nodeNames };
  activeLayerId.value = openedGraph.layers[0]?.id ?? 'main';
  soloLayerId.value = undefined;
  newLayerName.value = '';
  sampleBindings.value = { ...parsed.project.sampleBindings };
  undoStack.value = [];
  redoStack.value = [];
  pendingModule.value = undefined;
  selectedIds.value = [];
  clipboard.value = undefined;
  marquee.value = undefined;
  contextMenu.value = undefined;
  renaming.value = undefined;
  clearConfirmOpen.value = false;
  detailsOpen.value = false;
  detailsNodeId.value = undefined;
  cancel();
  exportOpen.value = false;
  projectSession.value += 1;
  clearAgentDraft();
  message.value = `已打开 ${file.name}，修订 ${graph.value?.revision ?? '—'}。`;
}

function closeExport(event: PointerEvent) {
  const target = event.target as Element | null;
  if (exportOpen.value && !target?.closest('.export-menu')) exportOpen.value = false;
}
function cancel() { stopPan(); nodeDrag.value = undefined; marquee.value = undefined; envelopeDrag.value = undefined; if (wireDrag.value) { wireDrag.value = undefined; message.value = '已取消接线，工程没有改变。'; } }
watch(projectSession, () => {
  if (audioExportOpen.value) refreshAudioAnalysis(true);
});
watch(() => graph.value?.revision, () => {
  if (audioExportOpen.value) refreshAudioAnalysis(false);
});
watch(() => graph.value, () => pruneSelection());
installEditorStateAccessors({
  currentBindings: () => currentSampleBindings(),
  currentDefinitionAssets: () => currentTrialSampleAssets(),
  currentGraph: () => graph.value,
});
onMounted(async () => { const list = await engine.listModules(); if (list.ok) modules.value = list.value; await refresh(); void loadThinkingPreference(); window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cancel); window.addEventListener('keydown', onKeydown); window.addEventListener('pointerdown', onWindowPointerdown); });
onBeforeUnmount(() => { stop(); stopAgentPreview(); closePreviewContext(); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', onKeydown); window.removeEventListener('pointerdown', onWindowPointerdown); });
</script>
<template>
<div class="app">
  <header><div><div class="eyebrow">ANAE / AUDIO EDITOR</div><h1>声音画布</h1><p>添加模块，拖动节点并连接声音。<span v-if="editingDefinition" class="badge trial-badge editing-badge">正在编辑 {{ editingDefinition.id }}@{{ editingDefinition.version }}</span><span v-else-if="formalMode" class="badge trial-badge">v4 工程</span><span v-else-if="trialDefinitions.length > 0" class="badge trial-badge">子图工程</span><span v-else-if="trialEntryRequested || trialMode" class="badge trial-badge">子图试用入口</span></p></div><div class="actions"><span class="revision">修订 {{ graph?.revision ?? '—' }}</span><button class="play" @click="play()">▶ 试听</button><button @click="stop" :disabled="!playing">停止</button><button class="clear-canvas" :disabled="!graph?.nodes.length" @click="clearConfirmOpen = true">清空画布</button><button class="open-button" @click="chooseFile">打开</button><button class="trial-open" @click="chooseTrialFile">子图试用</button><button v-if="trialMode && !editingDefinition" class="variant-open" @click="openVariants">声音变体</button><button v-if="!editingDefinition" class="subgraph-export" @click="wrapSelectedSubgraph">封装子图</button><button v-if="!editingDefinition" class="subgraph-import" @click="openDefinitionDialog">导入子图</button><button class="subgraph-panel-toggle" :aria-expanded="subgraphPanelOpen" @click="openSubgraphPanel()">子图</button><button v-if="editingDefinition" class="exit-subgraph" @click="exitSubgraph(true)">退出并保存</button><button v-if="editingDefinition" class="exit-subgraph-discard" @click="exitSubgraph(false)">放弃修改</button><button class="sample-button" @click="chooseSample">导入素材</button><LocalModelSettings :disabled="agentBusy" @connect="connectLocalModel" /><div class="export-menu"><button class="export-toggle" :aria-expanded="exportOpen" aria-haspopup="menu" @click="exportOpen = !exportOpen">导出</button><div v-if="exportOpen" class="export-popover" role="menu"><button type="button" role="menuitem" @click="saveProject">导出 SoundGraph</button><button v-if="trialDefinitions.length > 0 || trialMode" type="button" role="menuitem" class="export-v3" @click="saveTrialCandidate">导出 v3 候选（旧格式，不含素材）</button><button type="button" role="menuitem" @click="openAudioExport">导出音频文件</button><button type="button" role="menuitem" disabled>导出 DAW · FL Studio（待实现）</button></div></div><input ref="fileInput" class="open-input" type="file" accept=".soundgraph,.json,application/json" @change="openFile"><input ref="sampleInput" class="open-input" type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" @change="importSampleFile"><input ref="rebindInput" class="open-input" type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" @change="rebindSampleFile"><input ref="slotInput" class="slot-input" type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" @change="definitionSampleFile"><input ref="definitionInput" class="definition-input" type="file" accept=".json,application/json" @change="importDefinitionFile"></div></header>
  <main class="editor-workbench">
  <aside class="node-library">
    <h2 id="node-library-title">添加模块</h2>
    <p>拖到画布，或点击模块后点击空白处。</p>
    <div class="node-library-list" role="region" aria-labelledby="node-library-title" tabindex="0">
      <div v-for="group in moduleGroups" :key="group.title" class="module-group"><h3>{{ group.title }}</h3><button v-for="m in group.modules" :key="`${m.id}@${m.version}`" class="module" :data-module-id="m.id" :data-module-version="m.version" :title="moduleVersionLabel(m)" draggable="true" @dragstart="e => e.dataTransfer?.setData('text/plain', JSON.stringify({ id: m.id, version: m.version }))" @click="pendingModule = { id: m.id, version: m.version }; message = '点击画布空白处放置模块。'"><span class="module-icon">＋</span><span><strong>{{ moduleLabel(m) }}</strong><small>{{ moduleHint(m.id, m.version) }} · {{ m.version }}</small></span></button></div>
    </div>
    <div class="node-library-tools" role="region" aria-label="声层与操作提示" tabindex="0">
      <div class="layer-panel"><div class="section-label">声层</div><p class="layer-hint">新节点放入「{{ activeLayerLabel }}」。</p><ul class="layer-list"><li v-for="layer in layers" :key="layer.id" :data-layer-id="layer.id" :data-layer-locked="layer.locked" :class="{ active: layer.id === activeLayerId, solo: layer.id === soloLayerId }"><button type="button" class="layer-pick" :aria-pressed="layer.id === activeLayerId" @click="activeLayerId = layer.id"><strong>{{ layer.name }}</strong><small>{{ layerNodeCount(layer.id) }} 个节点</small></button><button type="button" class="layer-solo" :class="{ active: layer.id === soloLayerId }" :aria-pressed="layer.id === soloLayerId" @click="toggleSolo(layer.id)">{{ layer.id === soloLayerId ? '独奏中' : '独奏' }}</button><button type="button" class="layer-lock" :class="{ active: layer.locked }" :aria-pressed="layer.locked" @click="toggleLayerLock(layer)">{{ layer.locked ? '解锁' : '锁定' }}</button></li></ul><div class="layer-add"><input v-model="newLayerName" type="text" maxlength="40" placeholder="新声层名称" aria-label="新声层名称" @keydown.enter.prevent="addLayer"><button type="button" @click="addLayer">添加声层</button></div><p class="layer-note">独奏只改变试听，不修改工程、修订或导出。</p></div><div class="tip"><b>操作提示</b><p>按住右键拖动画布；滚轮以鼠标位置为中心缩放。左键点节点选中，空白处拖动框选。右键节点打开菜单；Ctrl+C 复制、Ctrl+V 粘贴、Del 删除选区。拖动标题移动节点，拖动圆点连接端口。Ctrl+Z 撤销，Ctrl+Y 重做；焦点在输入框时使用系统撤销。</p></div>
    </div>
  </aside>
  <section class="workspace"><div class="workspace-head"><div><div class="section-label">PATCH / 01</div><h2>声音路径</h2></div><span class="badge" :class="{ warning: !graph?.output }">{{ graph?.output ? '输出已选择' : '输出未连接' }} · {{ zoomLabel }}</span></div>
  <div ref="viewport" class="canvas-scroll" :class="{ panning }" :style="canvasBackground" @pointerdown="onViewportPointerDown" @contextmenu.prevent @wheel.prevent="onWheel" @lostpointercapture="stopPan" @dragover.prevent @drop="dropModule" @click="placeModule"><div ref="canvas" class="canvas" :style="{ transform: canvasTransform }"><svg class="wires" width="100%" height="100%"><g v-for="c in connections" :key="c.id"><path :d="path(coords(c.from.nodeId, 'out', c.from.portId), coords(c.to.nodeId, 'in', c.to.portId))"/><path class="wire-hit" :d="path(coords(c.from.nodeId, 'out', c.from.portId), coords(c.to.nodeId, 'in', c.to.portId))" @click.stop="disconnect(c.id)"/></g><g v-if="graph?.output"><path :d="path(coords(graph.output.nodeId, 'out', graph.output.portId), coords('$output', 'in', 'audioIn'))"/><path class="wire-hit" :d="path(coords(graph.output.nodeId, 'out', graph.output.portId), coords('$output', 'in', 'audioIn'))" @click.stop="disconnect('$output')"/></g><g v-if="agentDraft" class="draft-wires"><path v-for="c in agentDraftConnections" :key="`draft-${c.id}`" class="draft-wire" :class="{ 'replay-active': agentReplayActive?.connectionId === c.id }" :d="path(draftCoords(c.from.nodeId, 'out'), draftCoords(c.to.nodeId, 'in'))"/><path v-if="agentDraft.draft.output" class="draft-wire draft-output" :class="{ 'replay-active': agentReplayActive?.kind === 'output' }" :d="path(draftCoords(agentDraft.draft.output.nodeId, 'out'), draftCoords('$output', 'in'))"/></g><path v-if="wireDrag" class="drag-wire" :d="path(coords(wireDrag.from.nodeId, 'out', wireDrag.from.portId), wireDrag.point)"/><rect v-if="marqueeRect" class="marquee" :x="marqueeRect.x" :y="marqueeRect.y" :width="marqueeRect.width" :height="marqueeRect.height"/></svg>
    <article v-for="node in graph?.nodes" :key="node.id" class="node" :data-node-id="node.id" :data-module-id="node.moduleId" :data-module-version="node.moduleVersion" :data-layer-id="node.layerId" :class="{ locked: node.locked === true, 'layer-locked': layerLocked(node), 'call-node': node.moduleId.startsWith('anae.subgraph.'), selected: selectedSet.has(node.id), 'draft-changed': agentDraftChangedNodeIds.has(node.id), 'replay-parameter': agentReplayActive?.kind === 'parameter' && agentReplayActive.nodeId === node.id }" :style="{ left: `${positions[node.id]?.x ?? 20}px`, top: `${positions[node.id]?.y ?? 20}px`, minHeight: `${nodeCardHeight(node)}px` }" @pointerdown="selectNode($event, node.id)" @contextmenu="openNodeMenu($event, node.id)">
      <div class="node-top" @pointerdown="beginNode($event, node.id)"><span>{{ label(node.id) }}</span><span v-if="agentDraftChangedNodeIds.has(node.id)" class="draft-change-badge" title="草稿会修改此节点的参数">草稿改参</span><span class="node-tools"><button class="node-lock" type="button" :class="{ active: node.locked === true }" :disabled="layerLocked(node)" :aria-label="`${node.locked === true ? '解锁' : '锁定'} ${label(node.id)}`" :aria-pressed="node.locked === true" :title="layerLocked(node) ? '声层已锁定' : ''" @pointerdown.stop @click.stop="toggleNodeLock(node)">{{ node.locked === true ? '解锁' : '锁定' }}</button><button class="node-delete" type="button" :aria-label="`删除 ${label(node.id)}`" @pointerdown.stop @click.stop="removeNode(node.id)">删除</button><span>⋮⋮</span></span></div>
      <small v-if="node.moduleId === 'anae.sample-player'" class="sample-label">{{ sampleLabel(node) }} <button type="button" class="sample-rebind" :disabled="node.locked === true || layerLocked(node)" @pointerdown.stop @click.stop="chooseRebind(node.id)">绑定素材</button></small><small class="node-id">{{ nodeModuleName(node) }} · {{ node.id }} · {{ nodeLayerLabel(node) }}声层{{ node.locked === true ? ' · 已锁定' : '' }}{{ layerLocked(node) ? ' · 声层锁定' : '' }}</small>
      <template v-if="defFor(node.moduleId, node.moduleVersion)">
        <div class="ports" :style="{ top: `${portBlockTopFor(node.moduleId)}px` }" :class="{ mixer: node.moduleId === 'anae.mixer', rows: node.moduleId !== 'anae.mixer' }">
          <template v-if="node.moduleId === 'anae.mixer'">
            <span v-for="(port, index) in nodeInputs(node)" :key="port.id" class="mixer-port" :style="{ top: `${index * 22}px` }"><button class="port in" :data-input-node="node.id" :data-input-port="port.id" :aria-label="`${label(node.id)} 输入 ${port.id}`"></button><span class="port-text">{{ port.id }}</span></span>
            <span class="mixer-control" :style="{ top: `${inputCount(node) * 22}px` }">
              <button v-if="inputCount(node) < mixerMaxInputs" type="button" class="mixer-button" :aria-label="`为${label(node.id)}添加输入`" @pointerdown.stop @click.stop="addMixerInput(node.id)">＋ 添加输入</button>
              <button v-if="inputCount(node) > 1" type="button" class="mixer-button remove" :aria-label="`减少${label(node.id)}的输入`" @pointerdown.stop @click.stop="removeMixerInput(node.id)">− 减少输入</button>
              <span class="mixer-count">{{ inputCount(node) }}/{{ mixerMaxInputs }}</span>
            </span>
            <span v-for="row in outputPortRows(node)" :key="`out-${row.port.id}`" class="out-label">输出<button class="port out" :aria-label="`${label(node.id)} 输出 ${row.port.id}`" @pointerdown="beginWire($event, node.id, row.port.id)"></button></span>
          </template>
          <template v-else>
            <span v-for="row in inputPortRows(node)" :key="`in-${row.port.id}`" class="port-row" :class="`port-row-${row.port.kind}`" :style="{ top: `${row.row * 22}px` }">
              <button class="port in" :class="{ control: row.port.kind === 'control', event: row.port.kind === 'event' }" :data-input-node="node.id" :data-input-port="row.port.id" :aria-label="`${label(node.id)} ${row.port.kind === 'audio' ? '输入' : row.port.kind === 'control' ? '控制输入' : '事件输入'} ${row.port.id}`"></button>
              <span v-if="row.port.kind === 'audio'" class="port-text">输入</span>
              <span v-else-if="row.port.kind === 'control'" class="control-text">{{ controlPortLabel(row.port.id) }}</span>
              <span v-else class="event-port" :data-event-node="node.id" :data-event-port="row.port.id">{{ eventAction(row.port.id) }}</span>
            </span>
            <span v-for="row in outputPortRows(node)" :key="`out-${row.port.id}`" class="port-row out-row" :style="{ top: `${row.row * 22}px` }">
              <span class="out-text">输出</span>
              <button class="port out" :aria-label="`${label(node.id)} 输出 ${row.port.id}`" @pointerdown="beginWire($event, node.id, row.port.id)"></button>
            </span>
          </template>
        </div>
        <label v-for="(p, index) in nodeParameters(node)" :key="p.id" class="parameter" :style="firstParameterStyle(node, index)"><span>{{ parameterLabel(node, p.id) }} <small>{{ parameterUnit(node, p) }}</small></span><div class="param-controls"><input type="range" :aria-label="`${label(node.id)} ${parameterLabel(node, p.id)}滑杆`" :min="p.minimum" :max="p.maximum" :step="parameterStep(node, p)" :value="displayed(node.id, p.id, node.parameters[p.id])" :disabled="node.locked === true || layerLocked(node)" @input="sliderInput($event, node.id, p.id)" @change="parameter($event, node.id, p.id, p)"><input type="number" :aria-label="`${label(node.id)} ${parameterLabel(node, p.id)}数值`" :min="p.minimum" :max="p.maximum" :step="parameterStep(node, p)" :value="displayed(node.id, p.id, node.parameters[p.id])" :disabled="node.locked === true || layerLocked(node)" @change="parameter($event, node.id, p.id, p)"></div><small v-if="errors[`${node.id}:${p.id}`]" class="error">{{ errors[`${node.id}:${p.id}`] }}</small></label>
        <div v-if="node.moduleId === 'anae.gain'" class="envelope-editor" :class="{ locked: envelopeLocked(node) }">
          <div class="envelope-head"><span>增益包络 <small>{{ envelopeSummary(node) }}</small></span>
            <button v-if="gainEnvelope(node) === undefined" type="button" class="envelope-add" :aria-label="`为${label(node.id)}添加增益包络`" :disabled="envelopeLocked(node)" @pointerdown.stop @click.stop="addGainEnvelope(node)">加包络</button>
            <button v-else type="button" class="envelope-clear" :aria-label="`清除${label(node.id)}的增益包络`" :disabled="envelopeLocked(node)" @pointerdown.stop @click.stop="clearGainEnvelope(node)">清除包络</button>
          </div>
          <svg v-if="gainEnvelope(node) !== undefined" class="envelope-plot" :viewBox="`0 0 ${envelopeWidth} ${envelopeHeight}`" preserveAspectRatio="none" role="group" :aria-label="`${label(node.id)}增益包络`" @pointermove="moveEnvelopeDrag" @pointerup="endEnvelopeDrag" @pointercancel="cancelEnvelopeDrag">
            <line class="envelope-zero" x1="0" :y1="envelopeHeight" :x2="envelopeWidth" :y2="envelopeHeight" />
            <polyline class="envelope-curve" :points="envelopeCurve(node)" />
            <circle v-if="envelopeHandle(node) !== undefined" class="envelope-handle" :cx="envelopeHandle(node)!.x" :cy="envelopeHandle(node)!.y" r="6" role="slider" tabindex="0"
              :aria-label="`${label(node.id)}包络归零时间`" aria-valuemin="0.02" aria-valuemax="2" :aria-valuenow="envelopeDraftSeconds(node) ?? 0" :aria-valuetext="envelopeSummary(node)"
              :aria-disabled="envelopeLocked(node)" @pointerdown="beginEnvelopeDrag($event, node)" @keydown.left.prevent="nudgeEnvelope($event, node, -1)" @keydown.right.prevent="nudgeEnvelope($event, node, 1)" />
          </svg>
          <small v-if="envelopeLocked(node)" class="envelope-note">已锁定，解锁后可拖动</small>
        </div>
      </template>
    </article>
    <article v-for="node in agentDraftNodes" :key="`draft-${node.id}`" class="node draft-node" :class="{ 'replay-active': agentReplayActive?.nodeId === node.id, 'layer-active': agentLayerHighlight?.nodeIds.includes(node.id) === true }" :data-draft-node-id="node.id" :style="{ left: `${agentDraftPositions[node.id]?.x ?? 120}px`, top: `${agentDraftPositions[node.id]?.y ?? 340}px`, minHeight: '110px' }"><div class="node-top"><span>{{ node.id }}</span><span class="draft-badge">草稿</span></div><small class="node-id">{{ moduleName(node.moduleId) }} · 未应用</small><small class="draft-parameters">{{ draftParameterText(node) }}</small></article><article class="node output" data-node-id="$output" :style="{ left: `${positions['$output']!.x}px`, top: `${positions['$output']!.y}px` }"><div class="node-top" @pointerdown="beginNode($event, '$output')"><span>输出</span><span>⋮⋮</span></div><p>最终声音</p><div class="ports"><span><button class="port in" data-input-node="$output" data-input-port="audioIn" aria-label="输出 输入"></button>输入</span></div></article>
  </div></div>
  <p class="status" role="status">{{ message }}</p>
  <div ref="workspaceInspector" class="workspace-inspector" role="region" aria-label="试听与工程信息" tabindex="0">
  <section v-if="agentOpen" class="agent-panel agent-dock" aria-label="Agent 对话">
    <div class="agent-head"><strong>Agent 对话</strong><span class="agent-source">来源：{{ sourceLabel(agentSource) }}{{ agentProvider === '' ? '' : ` · ${agentProvider}` }}{{ agentTaskId === '' ? '' : ` · ${agentTaskId}` }}{{ agentModel === '' ? '' : ` · ${agentModel}` }}{{ agentBackendStatus === '' ? '' : ` · 后端 ${agentBackendStatus}` }}{{ usageLine === '' ? '' : ` · ${usageLine}` }}</span></div>
    <div class="agent-chat" role="log" aria-label="Agent 消息记录">
      <div v-for="(message, index) in agentChat" :key="index" class="agent-message" :class="message.role"><span class="agent-message-time">{{ message.at }}</span><p>{{ message.text }}</p></div>
      <p v-if="!agentChat.length" class="agent-chat-empty">输入一句声音需求，例如「做一个半秒的科幻激光声，音高从高到低，尾部淡出」。</p>
    </div>
    <ol v-if="agentProgress && agentProgress.steps.length" class="agent-progress" aria-label="任务进度">
      <li v-for="step in agentProgress.steps" :key="step.sequence" :class="step.status"><strong>{{ step.title }}</strong><small v-if="step.detail">{{ step.detail }}</small></li>
    </ol>
    <p v-if="agentDraft" class="agent-replay">草稿回放 {{ agentReplayCount }}/{{ agentDraft.operations.length }} · {{ agentReplayCount === 0 ? '准备（尚未高亮）' : agentReplayActive?.label ?? '' }}（按操作顺序）</p>
    <p v-if="agentError" class="agent-error" role="alert">{{ agentError }}</p>
    <p v-else-if="agentNotice" class="agent-note">{{ agentNotice }}</p>
    <p v-if="agentDraftStale" class="agent-error agent-stale" role="status">{{ agentDraftStale }}（试听、导出和应用已停用；请重新生成草稿）</p>
    <div v-if="agentPlan || agentPlanStatus" class="agent-plan" aria-label="声音设计计划">
      <strong>设计计划</strong>
      <template v-if="agentPlan">
        <small class="agent-plan-summary">总时长 {{ agentPlan.plan.durationSeconds.toFixed(3) }} 秒 · {{ agentPlan.plan.layers.length }} 层 · {{ agentPlan.model }} · {{ (agentPlan.latencyMs / 1000).toFixed(1) }} 秒{{ agentUsage.plan === undefined ? '' : ` · ${agentUsage.plan.totalTokens} tokens` }}{{ agentPlan.mode === undefined ? '' : ` · ${agentPlan.mode}` }}</small>
        <ol class="agent-plan-layers">
          <li v-for="layer in agentPlan.plan.layers" :key="layer.id"><b>{{ layer.name }}</b>：{{ layer.role }}，{{ layer.motion }}<small v-if="layer.sharesRhythmWith">（与 {{ agentPlan.plan.layers.find(item => item.id === layer.sharesRhythmWith)?.name ?? layer.sharesRhythmWith }} 共用节奏）</small></li>
        </ol>
        <small class="agent-plan-summary">{{ agentPlan.plan.summary }}</small>
      </template>
      <small v-else class="agent-plan-status">{{ agentPlanStatus }}</small>
      <small v-if="agentPlanFallback" class="agent-plan-fallback" role="status">计划失败：本次已回退普通建图，不计入计划驱动。</small>
    </div>
    <div v-if="agentLayers.length" class="agent-layers" aria-label="声层制作进度">
      <strong>制作进度</strong>
      <ol>
        <li v-for="layer in agentLayers" :key="layer.id" :class="layer.status"><b>{{ layer.name }}</b><small>{{ layer.detail }}</small></li>
      </ol>
    </div>
    <div v-if="agentCoverage.length" class="agent-coverage" aria-label="声层对应">
      <strong>声层对应（按实际草稿）</strong>
      <ol>
        <li v-for="layer in agentCoverage" :key="layer.id" :class="layer.status"><b>{{ layer.name }}</b><small>{{ layer.status === 'complete' ? `完成 · ${layer.nodeIds.length} 个节点` : layer.status === 'missing' ? '缺口 · 没有节点' : '缺口 · 没有接到输出' }}</small></li>
      </ol>
    </div>
    <div v-if="agentRhythm" class="agent-rhythm" :class="agentRhythm.verdict" aria-label="节奏检查">
      <strong>节奏检查</strong>
      <small>{{ agentRhythm.detail }}</small>
    </div>
    <p v-if="agentDraft" class="agent-summary">{{ agentDraft.summary }}（基线修订 {{ agentDraft.baseRevision }}）</p>
    <p v-if="agentDraft?.recipe" class="agent-recipe">配方 {{ agentDraft.recipe.name }} · {{ recipeParameterText(agentDraft.recipe) }} · {{ agentDraft.recipe.mode === 'create' ? '新建' : '调整' }}</p>
    <p v-if="agentDraft && agentDraftDurationNote" class="agent-duration-note">{{ agentDraftDurationNote }}</p>
    <label class="agent-endpoint"><span>后端地址（留空使用内置模拟）</span><input v-model.trim="agentEndpoint" type="text" class="agent-endpoint-input" aria-label="Agent 后端地址" placeholder="http://127.0.0.1:8787" :disabled="agentBusy"></label>
    <div class="agent-compose"><input v-model.trim="agentInstruction" class="agent-instruction-input" type="text" maxlength="200" :disabled="agentBusy" aria-label="Agent 指令" @keydown.enter.prevent="generateAgentDraft"><button type="button" class="agent-generate" :disabled="agentBusy" @click="generateAgentDraft">发送</button></div>
    <div class="agent-thinking">
      <label class="agent-thinking-toggle"><input type="checkbox" class="agent-thinking-input" :checked="agentThinking" @change="setThinking(($event.target as HTMLInputElement).checked)"> 深度思考（只在规划阶段）</label>
      <small v-if="agentThinkingNote" class="agent-thinking-note">{{ agentThinkingNote }}</small>
      <small v-else class="agent-thinking-note">{{ agentThinking ? '开启：规划低档思考，建图常规。' : '关闭：沿用常规请求，与旧流程一致。' }}</small>
    </div>
    <div class="agent-actions">
      <button type="button" class="agent-cancel" :disabled="!agentRequesting" @click="cancelAgentRequest">取消请求</button>
      <button type="button" class="agent-preview" :disabled="agentDraft === undefined || agentDraftStale !== null" @click="toggleAgentPreview">{{ agentPreviewing ? '停止试听' : '试听草稿' }}</button>
      <button type="button" class="agent-export-draft" :disabled="agentDraft === undefined || agentDraftStale !== null" @click="exportAgentDraftWav">导出草稿 WAV</button>
      <button type="button" class="agent-apply" :disabled="agentDraft === undefined || agentBusy || agentDraftStale !== null" @click="applyAgentDraft">应用</button>
      <button type="button" class="agent-discard" :disabled="agentDraft === undefined" @click="discardAgentDraft">丢弃</button>
      <button type="button" class="agent-close" @click="agentOpen = false">收起</button>
    </div>
    <div v-if="agentDraft || agentCompare" class="agent-compare" aria-label="比较窗导出">
      <span class="agent-compare-window">{{ agentCompare === undefined ? '比较窗尚未建立：导出任一份时按当前草稿与导出设置建立。' : compareWindowLabel(agentCompare) }}</span>
      <div class="agent-compare-actions">
        <button type="button" class="agent-compare-original" :disabled="agentDraft === undefined && agentCompare === undefined" @click="exportAgentCompare('original')">导出原稿</button>
        <button type="button" class="agent-compare-draft" :disabled="agentDraft === undefined || agentDraftStale !== null" @click="exportAgentCompare('draft')">导出草稿</button>
        <button type="button" class="agent-compare-applied" :disabled="agentCompare === undefined || !agentCompare.applied || agentCompareUndone" @click="exportAgentCompare('applied')">导出应用后</button>
        <button type="button" class="agent-compare-undone" :disabled="!agentCompareUndone" @click="exportAgentCompare('undone')">导出撤销后</button>
      </div>
      <small v-if="agentCompareStatus" class="agent-compare-status">{{ agentCompareStatus }}</small>
    </div>
  </section>
  <button v-if="!agentOpen" type="button" class="agent-draft-button agent-dock-toggle" @click="openAgentDraft">Agent 对话</button>
  <AudioMonitor :state="monitorState" :frame="monitorFrame" />
  <div class="connection-list"><strong>当前连线</strong><span v-if="!connectionSummary.length">暂无连线</span><button v-for="c in connectionSummary" :key="c.id" @click="disconnect(c.id)" :aria-label="`拆除 ${c.text}`">{{ c.text }} ×</button></div>
  <div class="timeline-panel">
    <strong>工程时间线</strong>
    <span v-if="!timelineEvents.length" class="timeline-empty">暂无事件。门控节点靠开门与关门事件决定何时发声。</span>
    <ul v-else class="timeline-list"><li v-for="event in timelineEvents" :key="event.id"><span>{{ eventLabel(event) }}</span><button type="button" :aria-label="`删除事件 ${eventLabel(event)}`" @click="removeTimelineEvent(event)">删除</button></li></ul>
    <div v-if="eventTargets.length" class="timeline-add">
      <select v-model="timelineDraft.target" aria-label="事件目标"><option value="">选择目标…</option><option v-for="target in eventTargets" :key="`${target.nodeId}|${target.portId}`" :value="`${target.nodeId}|${target.portId}`">{{ target.label }}</option></select>
      <input v-model.number="timelineDraft.seconds" type="number" min="0" max="100" step="0.01" aria-label="事件时间（秒）">
      <button type="button" @click="addTimelineEvent">添加事件</button>
    </div>
    <span v-else class="timeline-empty">添加一个门控节点后即可安排开门与关门。</span>
  </div>
  </div></section></main>
  <footer><span>ANAE · AUDIO EDITOR</span><span>工程保存在当前页面会话中，可导出 .soundgraph 文件</span></footer>
  <div v-if="audioExportOpen" class="modal-backdrop" @pointerdown.self="!exporting && (audioExportOpen = false)">
    <section class="modal" role="dialog" aria-modal="true" aria-label="导出音频">
      <h2>导出音频</h2>
      <p class="modal-hint">使用当前已保存的工程修订 {{ exportRevision ?? '—' }}。WAV 为 16 位{{ effectiveChannels === 2 ? '立体声' : '单声道' }} PCM，MP3 为固定码率单声道。</p>
      <div v-if="durationMode === 'auto'" class="duration-field"><span>时长（秒）</span><strong>自动 · {{ autoDuration !== undefined ? autoDuration.toFixed(3) : '—' }} 秒</strong></div>
      <label v-else-if="durationMode === 'manual'" class="modal-field">时长（秒）<input v-model.number="exportDuration" type="number" min="0.08" :max="exportDurationMaximum" step="0.01" :disabled="exporting"></label>
      <p v-else-if="durationMode === 'silent'" class="duration-silent" role="alert">{{ durationError }}</p>
      <p v-else class="duration-error">{{ durationError }}</p>
      <label class="modal-field">格式<select v-model="audioFormat" :disabled="exporting"><option value="wav">WAV</option><option value="mp3">MP3</option></select></label>
      <label class="modal-field">采样率<select :value="audioSampleRate" :disabled="exporting" @change="changeSampleRate"><option :value="44100">44.1 kHz</option><option :value="48000">48 kHz</option></select></label>
      <label class="modal-field">声道<select :value="effectiveChannels" :disabled="exporting || audioFormat === 'mp3'" aria-label="声道" @change="changeChannels"><option :value="1">单声道</option><option :value="2">立体声</option></select></label>
      <p v-if="audioFormat === 'mp3'" class="modal-hint">MP3 暂时只提供已验证的单声道编码。</p>
      <label v-if="audioFormat === 'mp3'" class="modal-field">码率<select v-model.number="audioBitrate" :disabled="exporting"><option :value="128">128 kbps</option><option :value="192">192 kbps</option></select></label>
      <div class="modal-actions"><button type="button" class="confirm" :disabled="exporting || durationMode === 'error' || durationMode === 'silent'" @click="exportAudio">{{ exporting ? '导出中…' : '导出' }}</button><button type="button" :disabled="exporting" @click="audioExportOpen = false">关闭</button></div>
      <p class="export-status" role="status">{{ exportStatus }}</p>
    </section>
  </div>
  <div v-if="definitionOpen" class="modal-backdrop" @pointerdown.self="definitionOpen = false">
    <section class="modal definition-modal" role="dialog" aria-modal="true" aria-label="导入子图定义">
      <h2>导入子图定义</h2>
      <p class="modal-hint">首版只接受零输入、单音频输出、同一层、两个公开数值参数的纯 DSP 定义。导入后会放置两份实例。</p>
      <textarea v-model="definitionText" rows="12" style="width:100%;box-sizing:border-box;background:#111b1e;color:#e7efec;border:1px solid #40595a;border-radius:5px;padding:10px;font-family:ui-monospace,monospace" aria-label="子图定义 JSON"></textarea>
      <div class="modal-actions"><button type="button" class="confirm" @click="importPastedDefinition">导入并放置两份实例</button><button type="button" @click="chooseDefinitionFile">选择定义文件</button><button type="button" @click="definitionOpen = false">取消</button></div>
    </section>
  </div>
  <div v-if="variantsOpen" class="modal-backdrop" @pointerdown.self="closeVariants">
    <section class="modal variant-modal" role="dialog" aria-modal="true" aria-label="声音变体">
      <h2>声音变体（试用）</h2>
      <p class="modal-hint">只变化未锁定子图实例的公开数值参数；同一工程和种子生成同一组候选。试听不会修改原工程。</p>
      <label class="modal-field">种子<input v-model.number="variantSeed" type="number" min="0" max="4294967295" step="1"></label>
      <div class="modal-actions"><button type="button" class="confirm" @click="generateVariantSet">生成候选</button><button type="button" @click="closeVariants">丢弃并关闭</button></div>
      <p v-if="variantError" class="duration-error" role="alert">{{ variantError }}</p>
      <ul v-if="variantCandidates.length" class="variant-list">
        <li v-for="candidate in variantCandidates" :key="candidate.id">
          <strong>候选 {{ candidate.index + 1 }}</strong>
          <small>{{ variantSummary(candidate) }}</small>
          <button type="button" @click="previewVariant(candidate)">试听</button>
          <button type="button" class="confirm" :disabled="variantAdoptionInFlight" @click="adoptVariant(candidate)">采纳</button>
        </li>
      </ul>
      <p v-if="variantCandidates.length" class="modal-hint">父工程修订 {{ graph?.revision ?? '—' }}；手工编辑后旧候选会被拒绝。</p>
    </section>
  </div>
  <aside v-if="detailsOpen && detailsNode" class="details-panel" aria-label="节点详情" @pointerdown.stop>
    <header class="details-head"><div><div class="section-label">节点详情</div><h2>{{ label(detailsNode.id) }}</h2></div><button type="button" class="details-close" aria-label="关闭节点详情" @click="detailsOpen = false">关闭</button></header>
    <p class="details-module">{{ moduleName(detailsNode.moduleId) }} · {{ detailsNode.moduleId }}@{{ detailsNode.moduleVersion }}</p>
    <p class="details-description">{{ defFor(detailsNode.moduleId, detailsNode.moduleVersion)?.description }}</p>
    <label class="details-layer"><span>声层</span><select :value="detailsNode.layerId" :disabled="detailsLocked" @change="changeNodeLayer(detailsNode.id, $event)"><option v-for="layer in layers" :key="layer.id" :value="layer.id">{{ layer.name }}{{ layer.locked ? '（已锁定）' : '' }}</option></select></label>
    <div class="details-status"><span class="details-lock" :class="{ active: detailsLocked }">{{ detailsNode.locked === true ? '节点已锁定' : detailsLocked ? '声层已锁定' : '未锁定' }}</span><span class="details-id">{{ detailsNode.id }}</span></div>
    <div class="details-ports"><div><strong>输入</strong><span v-if="nodeInputs(detailsNode).length === 0">无</span><span v-for="port in nodeInputs(detailsNode)" :key="port.id">{{ port.id }}</span></div><div><strong>输出</strong><span v-for="port in (defFor(detailsNode.moduleId, detailsNode.moduleVersion)?.outputs ?? [])" :key="port.id">{{ port.id }}</span></div></div>
    <div v-for="p in nodeParameters(detailsNode)" :key="p.id" class="details-parameter">
      <div class="details-parameter-head"><strong>{{ parameterLabel(detailsNode, p.id) }}</strong><span>{{ p.minimum }}–{{ p.maximum }} {{ parameterUnit(detailsNode, p) }}</span></div>
      <small>{{ p.description }}</small>
      <div class="param-controls">
        <input type="range" :aria-label="`详情 ${label(detailsNode.id)} ${parameterLabel(detailsNode, p.id)}滑杆`" :min="p.minimum" :max="p.maximum" :step="parameterStep(detailsNode, p)" :value="displayed(detailsNode.id, p.id, detailsNode.parameters[p.id])" :disabled="detailsLocked" @input="sliderInput($event, detailsNode.id, p.id)" @change="parameter($event, detailsNode.id, p.id, p)">
        <input type="number" :aria-label="`详情 ${label(detailsNode.id)} ${parameterLabel(detailsNode, p.id)}数值`" :min="p.minimum" :max="p.maximum" :step="parameterStep(detailsNode, p)" :value="displayed(detailsNode.id, p.id, detailsNode.parameters[p.id])" :disabled="detailsLocked" @change="parameter($event, detailsNode.id, p.id, p)">
      </div>
      <small v-if="errors[`${detailsNode.id}:${p.id}`]" class="error">{{ errors[`${detailsNode.id}:${p.id}`] }}</small>
    </div>
    <div v-if="detailsNode.moduleId === 'anae.mixer'" class="details-parameter">
      <div class="details-parameter-head"><strong>输入路数</strong><span>1–{{ mixerMaxInputs }} 路</span></div>
      <div class="details-mixer"><button type="button" :disabled="detailsLocked || inputCount(detailsNode) >= mixerMaxInputs" @click="addMixerInput(detailsNode.id)">＋ 添加输入</button><button type="button" :disabled="detailsLocked || inputCount(detailsNode) <= 1" @click="removeMixerInput(detailsNode.id)">− 减少输入</button><span>{{ inputCount(detailsNode) }}/{{ mixerMaxInputs }}</span></div>
    </div>
    <p v-if="nodeParameters(detailsNode).length === 0 && detailsNode.moduleId !== 'anae.mixer'" class="details-empty">此模块没有可调参数，声音由模块类型和接线决定。</p>
  </aside>
  <SubgraphPanel v-if="subgraphPanelOpen" :tab="subgraphPanelTab" :definitions="trialDefinitions" :facts="panelFacts" :instances="panelInstances" :editing="editingDefinition" :input-targets="panelTargets" :output-targets="panelOutputTargets" :parameter-targets="panelParameterTargets" :sample-rows="panelSampleRows" :message="panelMessage" @update:tab="subgraphPanelTab = $event" @close="subgraphPanelOpen = false" @enter="enterSubgraph" @export-definition="exportDefinitionFile" @delete-definition="deleteDefinition" @select-instance="selectInstance" @save-definition="exitSubgraph(true)" @discard-definition="exitSubgraph(false)" @add-port="handlePanelPort" @remove-port="removeDefinitionPort" @add-parameter="handlePanelParameter" @remove-parameter="removePublicParameter" @bind-sample="chooseDefinitionSample" @clear-sample="clearDefinitionSample" />
  <div v-if="contextMenu" class="context-menu" role="menu" :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }" @pointerdown.stop @contextmenu.prevent>
    <div class="context-title">{{ label(contextMenu.nodeId) }}</div>
    <button type="button" role="menuitem" @click="openDetailsFromMenu">节点详情</button>
    <button type="button" role="menuitem" @click="startRenameFromMenu">重命名</button>
    <button type="button" role="menuitem" @click="copyFromMenu">复制{{ selectedIds.length > 1 ? ` ${selectedIds.length} 个节点` : '' }}</button>
    <button type="button" role="menuitem" @click="deleteFromMenu">删除{{ selectedIds.length > 1 ? ` ${selectedIds.length} 个节点` : '' }}</button>
    <button type="button" role="menuitem" @click="lockFromMenu">{{ menuNode?.locked === true ? '解锁' : '锁定' }}节点</button>
  </div>
  <div v-if="renaming" class="modal-backdrop" @pointerdown.self="renaming = undefined">
    <section class="modal rename-modal" role="dialog" aria-modal="true" aria-label="重命名节点">
      <h2>重命名节点</h2>
      <p class="modal-hint">名称只影响画布和详情中的显示。留空恢复默认标题。</p>
      <label class="modal-field">名称<input v-model="renaming.name" :placeholder="defaultLabel(renaming.nodeId)" @keydown.enter.prevent="applyRename" @keydown.esc.prevent="renaming = undefined"></label>
      <div class="modal-actions"><button type="button" class="confirm" @click="applyRename">保存名称</button><button type="button" @click="renaming = undefined">取消</button></div>
    </section>
  </div>
  <div v-if="clearConfirmOpen" class="modal-backdrop" @pointerdown.self="clearConfirmOpen = false">
    <section class="modal" role="dialog" aria-modal="true" aria-label="清空画布">
      <h2>清空画布</h2>
      <p class="modal-hint">将删除全部 {{ graph?.nodes.length ?? 0 }} 个声音节点和连线，保留输出卡。按一次 Ctrl+Z 可以恢复整张图、布局和名称。</p>
      <div class="modal-actions"><button type="button" class="confirm" @click="confirmClear">清空</button><button type="button" @click="clearConfirmOpen = false">取消</button></div>
    </section>
  </div>
</div>
</template>
