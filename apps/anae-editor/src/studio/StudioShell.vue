<script setup lang="ts">
import TransportStrip from "./TransportStrip.vue";
import { provide, computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import CanvasStage, { type CanvasViewMode } from "../canvas/CanvasStage.vue";
import BrandLogo from "../components/BrandLogo.vue";
import type { AuraOrigin } from "../fx/glass/AgentScreenAura.vue";
import type {
  ActionButtonClickPayload,
  ActionButtonStatus,
} from "../fx/glass/LiquidActionButton.vue";
import LiquidGlassMenu, { type LiquidMenuItem } from "../fx/glass/LiquidGlassMenu.vue";
import LiquidGlassTabs, { type LiquidGlassTabOption } from "../fx/glass/LiquidGlassTabs.vue";
import { SUPPORTED_LOCALES, type Locale } from "../i18n/index.ts";
import type {
  AgentProgressStep,
  AgentRunSummaryState,
} from "../panels/AgentProgressCard.vue";
import AgentRightPanel, { type RightAgentTab } from "../panels/AgentRightPanel.vue";
import EventsPanel from "../panels/EventsPanel.vue";
import ModuleCatalogPanel from "../panels/ModuleCatalogPanel.vue";
import SubgraphsPanel from "../panels/SubgraphsPanel.vue";
import SamplesPanel from "../panels/SamplesPanel.vue";
import LayersPanel from "../panels/LayersPanel.vue";
import MonitorPanel from "../panels/MonitorPanel.vue";
import TimelinePanel from "../panels/TimelinePanel.vue";
import StudioModals, { type ActiveModalKind } from "../panels/StudioModals.vue";
import {
  defaultAgentModelSettings,
  type AgentAttachment,
  type AgentHistoryEntry,
  type AgentModelSettings,
  type AgentThoughtItem,
} from "./agent/types.ts";
import {
  BOTTOM_DOCK_DEFAULT_HEIGHT,
  clampAllDockSizes,
  clampBottomDockHeight,
  clampLeftDockWidth,
  clampRightDockWidth,
  defaultDockLayoutSizes,
  LEFT_DOCK_DEFAULT_WIDTH,
  RIGHT_DOCK_DEFAULT_WIDTH,
  type DockLayoutSizes,
} from "./layout/dockResize.ts";
import { generateAgentPreviewPython } from "./script/soundGraphToPython.ts";
import { COMBINED_PROJECT_PATH, PLAIN_PROJECT_PATH } from "./store/projectStore.ts";
import { useStudio } from "./store/useStudio.ts";

type LeftTab = "modules" | "layers" | "subgraphs" | "samples";
type BottomTab = "events" | "monitor" | "timeline";

const canvasStageRef = ref<InstanceType<typeof CanvasStage> | null>(null);
const paletteAddCount = ref(0);

const RECENT_STORAGE_KEY = "anae.recentPaths";
const AGENT_SETTINGS_STORAGE_KEY = "anae.agentSettings";
const LAYOUT_SIZES_STORAGE_KEY = "anae.layoutSizes";
const DEFAULT_RECENT_PATHS: readonly string[] = [PLAIN_PROJECT_PATH, COMBINED_PROJECT_PATH];

const previewPlayer = ref<HTMLAudioElement | null>(null);
const importAudioInputRef = ref<HTMLInputElement | null>(null);
const leftTab = ref<LeftTab>("modules");
const rightTab = ref<RightAgentTab>("thinking");
const bottomTab = ref<BottomTab>("events");
const bottomExpanded = ref(true);
const activeModal = ref<ActiveModalKind>(null);

// Center stage mode: Liquid Glass Draw / Script switcher
const canvasMode = ref<CanvasViewMode>("draw");
const scriptViewSource = ref<"graph" | "agent">("graph");

const studio = useStudio(previewPlayer);
provide("scriptStudio", studio);
provide("scriptMode", canvasMode);
const transport = ref<InstanceType<typeof TransportStrip> | null>(null);
const seconds = ref(5);
const clearedThrough = ref(0);
const visibleEvents = computed(() => studio.snapshot.value.events.filter(e => e.sequence > clearedThrough.value));
const durationKey = (path: string) => "anae.duration:" + path;
function saveSeconds(path: string | null) {
  if (path) try { localStorage.setItem(durationKey(path), String(seconds.value)); } catch { /* session only */ }
}
function stopPlayback() {
  transport.value?.reset();
  studio.stopPreview();
}
watch(() => studio.snapshot.value.authoritative.sessionId, () => {
  clearedThrough.value = 0;
  seconds.value = 5;
  transport.value?.reset();
});
watch(() => studio.snapshot.value.authoritative.projectPath, path => {
  if (!path) return;
  try {
    const value = Number(localStorage.getItem(durationKey(path)));
    if (value >= 0.001 && value <= 60) seconds.value = value;
    else saveSeconds(path);
  } catch { /* session only */ }
});
watch(() => studio.snapshot.value.authoritative.revision?.graphRevision, () => {
  if (previewPlayer.value?.getAttribute("src") || studio.snapshot.value.animation.previewLoading) stopPlayback();
  else transport.value?.reset();
});
function changeDuration(value: number) {
  if (value === seconds.value) return;
  stopPlayback();
  seconds.value = value;
  saveSeconds(studio.snapshot.value.authoritative.projectPath);
}
function togglePreview() {
  void transport.value?.toggle(() => studio.previewProject(seconds.value));
}
const {
  snapshot,
  theme,
  t,
  moduleLabel,
  moduleDefinitionFor,
  setLocale,
  setTheme,
  toggleTheme,
  setStatusNote,
  selectNode,
  setSelection,
  toggleNodeSelection,
  selectAllNodes,
  clearSelection,
  updateLocalPositions,
  setAgentPhase,
  createPlainProject,
  openProjectPath,
  saveProject,
  saveProjectAs,
  saveProjectAsDialog,
  openProjectViaDialog,
  importAudioFile,
  addModule,
  addModuleAt,
  connectPorts,
  setOutput,
  addSamplePlayer,
  analyzeMix,
  addTrigger,
  removeTimelineEvent,
  addLayer,
  createSubgraphFromSelection,
  insertSubgraphCall,
  removeSubgraph,
  openDefinitionEditor,
  closeDefinitionEditor,
  saveDefinitionEditor,
  moveSelectionToLayer,
  setActiveLayer,
  setLayerLocked,
  toggleLayerVisibility,
  toggleSoloLayer,
  deleteNodes,
  selectConnection,
  deleteConnection,
  setNodesLocked,
  toggleNodeLock,
  copySelectedNodes,
  pasteClipboard,
  commitNodeParameter,
  undoLastCommand,
  redoLastCommand,
  exportProject,
} = studio;

/* ── Recent Projects & Persisted Agent Model Settings ── */
const recentPaths = ref<string[]>(
  (() => {
    try {
      const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
          for (const sample of DEFAULT_RECENT_PATHS) {
            if (!valid.includes(sample)) valid.push(sample);
          }
          return valid.slice(0, 6);
        }
      }
    } catch {
      // Ignore storage errors.
    }
    return [...DEFAULT_RECENT_PATHS];
  })(),
);

function rememberRecentPath(path: string): void {
  const trimmed = path.trim();
  if (trimmed === "") return;
  const next = [trimmed, ...recentPaths.value.filter((p) => p !== trimmed)].slice(0, 6);
  recentPaths.value = next;
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}

const agentSettings = ref<AgentModelSettings>(
  (() => {
    const fallback = defaultAgentModelSettings();
    try {
      const raw = window.localStorage.getItem(AGENT_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AgentModelSettings>;
        const mode =
          parsed.mode === "manual" || parsed.mode === "agent" || parsed.mode === "advanced"
            ? parsed.mode
            : fallback.mode;
        return {
          mode,
          provider: typeof parsed.provider === "string" ? (parsed.provider as AgentModelSettings["provider"]) : fallback.provider,
          modelName: typeof parsed.modelName === "string" ? parsed.modelName : fallback.modelName,
          apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
          baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
        };
      }
    } catch {
      // Ignore storage errors.
    }
    return fallback;
  })(),
);

function updateAgentSettings(patch: Partial<AgentModelSettings>): void {
  agentSettings.value = { ...agentSettings.value, ...patch };
  try {
    window.localStorage.setItem(AGENT_SETTINGS_STORAGE_KEY, JSON.stringify(agentSettings.value));
  } catch {
    // Ignore storage errors.
  }
}

// Keep recent list synced when authoritative projectPath updates
watch(
  () => snapshot.value.authoritative.projectPath,
  (path) => {
    if (path) rememberRecentPath(path);
  },
);

/* ── Desktop TopBar Liquid Glass Menus ── */
const fileMenuItems = computed<readonly LiquidMenuItem[]>(() => {
  const items: LiquidMenuItem[] = [
    { id: "new", label: t("menu.file.new") },
    { id: "open", label: t("menu.file.open") },
  ];

  recentPaths.value.forEach((path, idx) => {
    items.push({
      id: `recent:${path}`,
      label: path,
      active: snapshot.value.authoritative.projectPath === path,
      ...(idx === 0 ? { dividerBefore: true, sectionTitle: t("menu.file.recent") } : {}),
    });
  });

  items.push(
    { id: "save", label: t("menu.file.save"), dividerBefore: true, disabled: snapshot.value.authoritative.sessionId === null },
    { id: "saveAs", label: t("menu.file.saveAs"), disabled: snapshot.value.authoritative.sessionId === null },
    { id: "importAudio", label: t("menu.file.importAudio"), dividerBefore: true, disabled: snapshot.value.authoritative.sessionId === null },
  );
  return items;
});

/* Undo/redo live in one menu so the same history covers graph and document
   operations (M2.5-10f-02). */
const editMenuItems = computed<readonly LiquidMenuItem[]>(() => [
  {
    id: "undo",
    label: t("menu.edit.undo"),
    disabled: snapshot.value.ephemeral.undoDepth === 0,
  },
  {
    id: "redo",
    label: t("menu.edit.redo"),
    disabled: snapshot.value.ephemeral.redoDepth === 0,
  },
]);

function onEditMenuSelect(itemId: string): void {
  if (itemId === "undo") void undoLastCommand();
  if (itemId === "redo") void redoLastCommand();
}

async function openProjectEntry(): Promise<void> {
  const handled = await openProjectViaDialog();
  if (!handled) activeModal.value = "open";
}

function addModuleFromPalette(moduleId: string): void {
  const spot = canvasStageRef.value?.findFreeSpot() ?? { x: 320, y: 260 };
  paletteAddCount.value += 1;
  studio.addModuleAt(moduleId, { x: Math.round(spot.x), y: Math.round(spot.y) });
}

function onFileMenuSelect(itemId: string): void {
  if (studio.scriptDirty.value && (itemId === "save" || itemId === "saveAs")) {
    setStatusNote(t("edit.dirty"));
    canvasMode.value = "script";
    scriptViewSource.value = "graph";
    return;
  }
  if (itemId === "new") {
    createPlainProject();
  } else if (itemId === "open") {
    void openProjectEntry();
  } else if (itemId.startsWith("recent:")) {
    const path = itemId.slice("recent:".length);
    rememberRecentPath(path);
    openProjectPath(path);
  } else if (itemId === "save") {
    void saveProject();
  } else if (itemId === "saveAs") {
    void saveProjectAsDialog();
  } else if (itemId === "importAudio") {
    importAudioInputRef.value?.click();
  }
}

function handleOpenPathFromModal(path: string): void {
  rememberRecentPath(path);
  openProjectPath(path);
}

function handleSaveAsFromModal(path: string): void {
  rememberRecentPath(path);
  saveProjectAs(path);
}

function onImportAudioChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    importAudioFile(file);
  }
  input.value = "";
}

const exportMenuItems = computed<readonly LiquidMenuItem[]>(() => [
  { id: "wav", label: t("topbar.export.audio") },
  { id: "daw", label: t("topbar.export.daw"), badge: t("topbar.export.soon") },
  { id: "runtime", label: t("topbar.export.runtime"), badge: t("topbar.export.soon") },
]);

function onExportMenuSelect(itemId: string): void {
  if (itemId === "wav") {
    exportProject(seconds.value);
  } else if (itemId === "daw") {
    setStatusNote(t("status.action.exportSoon", { target: t("topbar.export.daw") }));
  } else if (itemId === "runtime") {
    setStatusNote(t("status.action.exportSoon", { target: t("topbar.export.runtime") }));
  }
}

const currentLocaleMeta = computed(
  () => SUPPORTED_LOCALES.find((item) => item.id === snapshot.value.locale) ?? SUPPORTED_LOCALES[0]!,
);

const languageMenuItems = computed<readonly LiquidMenuItem[]>(() =>
  SUPPORTED_LOCALES.map((loc) => ({
    id: loc.id,
    label: loc.label,
    active: loc.id === snapshot.value.locale,
  })),
);

function onLanguageSelect(itemId: string): void {
  if (itemId === "zh-CN" || itemId === "ja-JP" || itemId === "en-US") {
    setLocale(itemId as Locale);
  }
}

/* ── Agent Visual Choreography (Centered Canvas Sweep-to-Halo + Right Panel Thinking Stream) ── */
const agentButtonStatus = ref<ActionButtonStatus>("idle");
const agentRunState = ref<AgentRunSummaryState>("idle");
const agentPromptHistory = ref("");
const agentAttachmentsHistory = ref<AgentAttachment[]>([]);
const agentActiveStepIndex = ref(-1);
const agentThinkingSeconds = ref(0);
const agentGeneratedScript = ref("");
const agentHistory = ref<AgentHistoryEntry[]>([]);
const auraOrigin = ref<AuraOrigin | null>(null);

let historyCounter = 0;
let auraTimers: ReturnType<typeof setTimeout>[] = [];
let thinkingClock: ReturnType<typeof setInterval> | null = null;
let thinkingStartedAt = 0;

function revokeAttachments(items: readonly AgentAttachment[]): void {
  if (typeof URL === "undefined") return;
  for (const item of items) {
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }
}

function stopThinkingClock(): void {
  if (thinkingClock !== null) {
    clearInterval(thinkingClock);
    thinkingClock = null;
  }
}

const isAdvancedMode = computed(() => agentSettings.value.mode === "advanced");

const agentSteps = computed<readonly AgentProgressStep[]>(() => {
  const labels = isAdvancedMode.value
    ? [t("agent.step1"), t("agent.step2"), t("agent.step3"), t("agent.step4"), t("agent.stepAdvanced")]
    : [t("agent.step1"), t("agent.step2"), t("agent.step3"), t("agent.step4")];
  const idx = agentActiveStepIndex.value;
  const completedAll =
    agentRunState.value === "draft-ready" ||
    agentRunState.value === "approved" ||
    agentRunState.value === "discarded";
  return labels.map((label, i) => ({
    id: `step-${i}`,
    label,
    status: completedAll ? "done" : i < idx ? "done" : i === idx ? "in_progress" : "pending",
  }));
});

const agentThoughts = computed<readonly AgentThoughtItem[]>(() => {
  const idx = agentActiveStepIndex.value;
  if (idx < 0 || agentRunState.value === "idle") return [];

  const loc = snapshot.value.locale;
  const graph = snapshot.value.authoritative.graph;
  const nodeCount = graph?.nodes.length ?? 0;
  const graphName = graph?.graphId ?? "untitled";
  const images = agentAttachmentsHistory.value.filter((a) => a.kind === "image");
  const audios = agentAttachmentsHistory.value.filter((a) => a.kind === "audio");
  const completedAll =
    agentRunState.value === "draft-ready" ||
    agentRunState.value === "approved" ||
    agentRunState.value === "discarded";

  const statusFor = (stepIdx: number): "thinking" | "done" => {
    if (completedAll || idx > stepIdx || agentRunState.value === "cancelled") return "done";
    return "thinking";
  };

  const items: AgentThoughtItem[] = [];

  let detail0: string;
  if (loc === "zh-CN") {
    const parts = [`检查当前工程「${graphName}」（${nodeCount} 个节点）与模块库能力。`];
    if (images.length > 0) {
      parts.push(`解析图片 ${images.map((i) => i.name).join("、")} 的材质张力与高频瞬态。`);
    }
    if (audios.length > 0) {
      parts.push(`提取参考音频 ${audios.map((a) => a.name).join("、")} 的频谱重心与包络。`);
    }
    detail0 = parts.join(" ");
  } else if (loc === "ja-JP") {
    const parts = [`プロジェクト「${graphName}」（${nodeCount} ノード）とモジュール定義を確認しています。`];
    if (images.length > 0) {
      parts.push(`画像 ${images.map((i) => i.name).join("、")} の質感とトランジェント特徴を解析。`);
    }
    if (audios.length > 0) {
      parts.push(`参照音声 ${audios.map((a) => a.name).join("、")} のスペクトルとエンベロープを抽出。`);
    }
    detail0 = parts.join(" ");
  } else {
    const parts = [`Inspecting project "${graphName}" (${nodeCount} nodes) and active module catalog.`];
    if (images.length > 0) {
      parts.push(`Analyzing visual texture and transient cues from ${images.map((i) => i.name).join(", ")}.`);
    }
    if (audios.length > 0) {
      parts.push(`Extracting spectral centroid and envelope contour from ${audios.map((a) => a.name).join(", ")}.`);
    }
    detail0 = parts.join(" ");
  }

  items.push({
    id: "thought-0",
    title: loc === "zh-CN" ? "上下文与多模态感知" : loc === "ja-JP" ? "コンテキスト・マルチモーダル解析" : "Context & Multimodal Perception",
    detail: detail0,
    status: statusFor(0),
  });

  if (idx >= 1 || completedAll) {
    items.push({
      id: "thought-1",
      title: loc === "zh-CN" ? "声学分层与 SoundPlan 规划" : loc === "ja-JP" ? "音響レイヤーと SoundPlan 設計" : "SoundPlan & Layer Design",
      detail:
        loc === "zh-CN"
          ? "拆分白噪声空气感层与双算子 FM 金属核心层，通过 LFO 调制构建呼吸脉冲包络。"
          : loc === "ja-JP"
            ? "ホワイトノイズの空気感レイヤーと 2-op FM 金属コア層に分離し、LFO 変調でパルス感を設計します。"
            : "Splitting texture into filtered white-noise air layer + 2-op FM metallic core, modulated by a 1.4 Hz LFO.",
      status: statusFor(1),
    });
  }

  if (idx >= 2 || completedAll) {
    items.push({
      id: "thought-2",
      title: loc === "zh-CN" ? "编写 Python 合成脚本" : loc === "ja-JP" ? "Python 合成スクリプト生成" : "Authoring Python SDK Graph",
      detail:
        loc === "zh-CN"
          ? '构建 anae.white-noise / anae.lowpass / anae.fm / anae.mixer 节点链，可点击「查看脚本」检视代码。'
          : loc === "ja-JP"
            ? 'anae.white-noise / anae.lowpass / anae.fm / anae.mixer を接続。「スクリプトを見る」で確認できます。'
            : 'Constructing anae.white-noise, anae.lowpass, anae.fm, and anae.mixer routed to output.',
      status: statusFor(2),
    });
  }

  if (idx >= 3 || completedAll) {
    items.push({
      id: "thought-3",
      title: loc === "zh-CN" ? "草稿渲染与峰值安全校验" : loc === "ja-JP" ? "ドラフト試聴・ヘッドルーム検証" : "Draft Verification & Headroom Check",
      detail:
        loc === "zh-CN"
          ? "确认输出增益余量安全无削波，草稿图与脚本已就绪。"
          : loc === "ja-JP"
            ? "出力ゲインのクリッピング回避を確認しました。ドラフトが準備完了です。"
            : "Verified output headroom (gain 0.42, no clipping). Draft graph and script are ready.",
      status: statusFor(3),
    });
  }

  if (isAdvancedMode.value && (idx >= 4 || completedAll)) {
    items.push({
      id: "thought-4",
      title: loc === "zh-CN" ? "CLAP 听感评价与迭代优化" : loc === "ja-JP" ? "CLAP 音質評価・反復最適化" : "CLAP Evaluation & Optimizer Loop",
      detail:
        loc === "zh-CN"
          ? "已结合 CLAP 语义相似度微调滤波截止频率与 FM 调制深度，准备交回审批。"
          : loc === "ja-JP"
            ? "CLAP 類似度に基づきフィルターカットオフと FM 変調深度を微調整しました。"
            : "Refined cutoff frequency and FM index against CLAP audio-text similarity before handing back for approval.",
      status: statusFor(4),
    });
  }

  return items;
});

function statusLabelFor(state: AgentRunSummaryState): string {
  if (state === "approved") return t("agent.stateApproved");
  if (state === "discarded") return t("agent.stateDiscarded");
  if (state === "cancelled") return t("agent.stateCancelled");
  return t("agent.stateDraftReady");
}

function archiveCurrentTurnIfFinished(): void {
  if (
    agentRunState.value === "approved" ||
    agentRunState.value === "discarded" ||
    agentRunState.value === "cancelled"
  ) {
    historyCounter += 1;
    agentHistory.value = [
      ...agentHistory.value,
      {
        id: `turn-${historyCounter}`,
        prompt: agentPromptHistory.value,
        attachments: [...agentAttachmentsHistory.value],
        mode: agentSettings.value.mode,
        thoughts: agentThoughts.value.map((item) => ({ ...item, status: "done" })),
        elapsedSeconds: agentThinkingSeconds.value,
        statusLabel: statusLabelFor(agentRunState.value),
      },
    ];
    agentAttachmentsHistory.value = [];
  } else {
    revokeAttachments(agentAttachmentsHistory.value);
    agentAttachmentsHistory.value = [];
  }
}

function clearAuraTimers(): void {
  for (const timer of auraTimers) clearTimeout(timer);
  auraTimers = [];
  stopThinkingClock();
}

function stopAgentFxPreview(): void {
  clearAuraTimers();
  agentButtonStatus.value = "idle";
  agentRunState.value = "cancelled";
  setAgentPhase("cancelled");
  auraTimers.push(
    setTimeout(() => {
      setAgentPhase("idle");
    }, 260),
  );
}

function approveAgentFxPreview(): void {
  clearAuraTimers();
  agentButtonStatus.value = "idle";
  agentRunState.value = "approved";
  setAgentPhase("idle");
}

function discardAgentFxPreview(): void {
  clearAuraTimers();
  agentButtonStatus.value = "idle";
  agentRunState.value = "discarded";
  setAgentPhase("idle");
}

function clearAgentPanel(): void {
  clearAuraTimers();
  for (const entry of agentHistory.value) {
    revokeAttachments(entry.attachments);
  }
  revokeAttachments(agentAttachmentsHistory.value);
  agentHistory.value = [];
  agentAttachmentsHistory.value = [];
  agentPromptHistory.value = "";
  agentGeneratedScript.value = "";
  agentActiveStepIndex.value = -1;
  agentRunState.value = "idle";
  agentButtonStatus.value = "idle";
  setAgentPhase("idle");
}

function onCanvasModeChange(mode: CanvasViewMode): void {
  if (mode === "script") {
    scriptViewSource.value = "graph";
  }
  canvasMode.value = mode;
}

function openAgentScriptView(): void {
  scriptViewSource.value = "agent";
  canvasMode.value = "script";
}

function triggerAgentFxPreview(payload?: {
  prompt?: string;
  attachments?: readonly AgentAttachment[];
  origin?: ActionButtonClickPayload;
}): void {
  if (agentRunState.value === "working") {
    stopAgentFxPreview();
    return;
  }

  clearAuraTimers();
  archiveCurrentTurnIfFinished();

  const nextAttachments = payload?.attachments ? [...payload.attachments] : [];
  agentAttachmentsHistory.value = nextAttachments;

  auraOrigin.value = payload?.origin ?? null;
  const trimmedPrompt = payload?.prompt?.trim() ?? "";
  agentPromptHistory.value =
    trimmedPrompt.length > 0
      ? trimmedPrompt
      : nextAttachments.length > 0
        ? t("agent.attachDefaultPrompt")
        : t("agent.defaultPrompt");

  // Surface live thinking stream immediately in the Right Panel while Canvas plays Sweep-to-Halo unobstructed
  rightTab.value = "thinking";

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const advanced = isAdvancedMode.value;
  agentRunState.value = "working";
  agentButtonStatus.value = "pending";
  agentActiveStepIndex.value = 0;
  agentThinkingSeconds.value = 0.1;
  agentGeneratedScript.value = "";
  setAgentPhase("activating");

  thinkingStartedAt = performance.now();
  thinkingClock = setInterval(() => {
    agentThinkingSeconds.value = Math.max(0.1, (performance.now() - thinkingStartedAt) / 1000);
  }, 120);

  auraTimers.push(
    setTimeout(() => {
      setAgentPhase("working");
    }, reducedMotion ? 20 : 240),
  );

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 1;
    }, 1200),
  );

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 2;
      agentGeneratedScript.value = generateAgentPreviewPython(
        agentPromptHistory.value,
        agentAttachmentsHistory.value,
        snapshot.value.authoritative.graph,
      );
    }, 2350),
  );

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 3;
    }, 3500),
  );

  if (advanced) {
    auraTimers.push(
      setTimeout(() => {
        agentActiveStepIndex.value = 4;
      }, 4500),
    );
  }

  auraTimers.push(
    setTimeout(() => {
      stopThinkingClock();
      agentThinkingSeconds.value = Math.max(0.1, (performance.now() - thinkingStartedAt) / 1000);
      agentActiveStepIndex.value = advanced ? 5 : 4;
      agentRunState.value = "draft-ready";
      agentButtonStatus.value = "success";
      setAgentPhase("draft-ready");
    }, advanced ? 5600 : 4600),
  );
}

/* ── Resizable Docks (Clamped to Baseline Minimums: Left >= 248, Right >= 316, Bottom >= 190) ── */
type ActiveResizer = "left" | "right" | "bottom" | null;

const dockSizes = ref<DockLayoutSizes>(
  (() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
    const vh = typeof window !== "undefined" ? window.innerHeight : 900;
    try {
      const raw = window.localStorage.getItem(LAYOUT_SIZES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DockLayoutSizes>;
        return clampAllDockSizes(parsed, vw, vh);
      }
    } catch {
      // Ignore storage errors.
    }
    return defaultDockLayoutSizes();
  })(),
);

const activeResizer = ref<ActiveResizer>(null);
let resizeDrag: {
  axis: Exclude<ActiveResizer, null>;
  pointerId: number;
  startCoord: number;
  startSize: number;
} | null = null;

function persistDockSizes(): void {
  try {
    window.localStorage.setItem(LAYOUT_SIZES_STORAGE_KEY, JSON.stringify(dockSizes.value));
  } catch {
    // Ignore storage errors.
  }
}

function startDockResize(axis: Exclude<ActiveResizer, null>, event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement | null;
  handle?.setPointerCapture(event.pointerId);
  activeResizer.value = axis;
  resizeDrag = {
    axis,
    pointerId: event.pointerId,
    startCoord: axis === "bottom" ? event.clientY : event.clientX,
    startSize:
      axis === "left"
        ? dockSizes.value.leftWidth
        : axis === "right"
          ? dockSizes.value.rightWidth
          : dockSizes.value.bottomHeight,
  };
}

function moveDockResize(event: PointerEvent): void {
  if (resizeDrag === null || event.pointerId !== resizeDrag.pointerId) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (resizeDrag.axis === "left") {
    const delta = event.clientX - resizeDrag.startCoord;
    const nextLeft = clampLeftDockWidth(resizeDrag.startSize + delta, vw, dockSizes.value.rightWidth);
    dockSizes.value = { ...dockSizes.value, leftWidth: nextLeft };
  } else if (resizeDrag.axis === "right") {
    const delta = resizeDrag.startCoord - event.clientX;
    const nextRight = clampRightDockWidth(resizeDrag.startSize + delta, vw, dockSizes.value.leftWidth);
    dockSizes.value = { ...dockSizes.value, rightWidth: nextRight };
  } else {
    const delta = resizeDrag.startCoord - event.clientY;
    const nextBottom = clampBottomDockHeight(resizeDrag.startSize + delta, vh);
    dockSizes.value = { ...dockSizes.value, bottomHeight: nextBottom };
  }
}

function finishDockResize(event: PointerEvent): void {
  if (resizeDrag === null || event.pointerId !== resizeDrag.pointerId) return;
  const handle = event.currentTarget as HTMLElement | null;
  if (handle !== null && handle.hasPointerCapture(event.pointerId)) {
    handle.releasePointerCapture(event.pointerId);
  }
  resizeDrag = null;
  activeResizer.value = null;
  persistDockSizes();
}

function resetDockSize(axis: Exclude<ActiveResizer, null>): void {
  if (axis === "left") {
    dockSizes.value = { ...dockSizes.value, leftWidth: LEFT_DOCK_DEFAULT_WIDTH };
  } else if (axis === "right") {
    dockSizes.value = { ...dockSizes.value, rightWidth: RIGHT_DOCK_DEFAULT_WIDTH };
  } else {
    dockSizes.value = { ...dockSizes.value, bottomHeight: BOTTOM_DOCK_DEFAULT_HEIGHT };
  }
  persistDockSizes();
}

function onWindowResize(): void {
  dockSizes.value = clampAllDockSizes(dockSizes.value, window.innerWidth, window.innerHeight);
}

const mainGridStyle = computed(() => ({
  gridTemplateColumns: `${dockSizes.value.leftWidth}px minmax(0, 1fr) ${dockSizes.value.rightWidth}px`,
}));

const bottomDockStyle = computed(() =>
  bottomExpanded.value ? { height: `${dockSizes.value.bottomHeight}px` } : undefined,
);

function onGlobalKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape" && activeModal.value !== null) {
    activeModal.value = null;
  }
}

/* ── Samples / Layers / Timeline projections from the authoritative graph ── */
const samples = computed(() => snapshot.value.authoritative.samples);
const subgraphDefinitions = computed(() => snapshot.value.authoritative.subgraphDefinitions);
const definitionEditor = computed(() => snapshot.value.ephemeral.definitionEditor);
const canvasGraph = computed(() =>
  definitionEditor.value?.graph ?? snapshot.value.authoritative.graph,
);
const canvasPositions = computed(() =>
  definitionEditor.value?.positions ?? snapshot.value.ephemeral.localPositions,
);
const layers = computed(() => snapshot.value.authoritative.graph?.layers ?? []);
const nodeCounts = computed<Readonly<Record<string, number>>>(() => {
  const counts: Record<string, number> = {};
  for (const node of snapshot.value.authoritative.graph?.nodes ?? []) {
    const layerId = node.layerId ?? "main";
    counts[layerId] = (counts[layerId] ?? 0) + 1;
  }
  return counts;
});
const timelineEvents = computed(() =>
  (snapshot.value.authoritative.graph?.timeline ?? []).flatMap((event) =>
    event.type === "trigger"
      ? [{ id: event.id, type: event.type, timeSeconds: event.timeSeconds, target: event.target }]
      : [],
  ),
);
const eventTargets = computed(() => {
  const graph = snapshot.value.authoritative.graph;
  const modules = snapshot.value.authoritative.modules;
  if (graph === null) return [];
  const targets: { nodeId: string; portId: string; label: string }[] = [];
  for (const node of graph.nodes) {
    const definition = modules.find((mod) => mod.id === node.moduleId && mod.version === node.moduleVersion)
      ?? modules.find((mod) => mod.id === node.moduleId);
    for (const port of definition?.inputs ?? []) {
      if (port.kind === "event") targets.push({ nodeId: node.id, portId: port.id, label: node.id });
    }
  }
  return targets;
});

function addSampleAt(payload: { readonly assetId: string; readonly x: number; readonly y: number }): void {
  const sample = samples.value.find((item) => item.assetId === payload.assetId);
  addSamplePlayer(payload.assetId, sample?.name ?? "sample.wav", { x: payload.x, y: payload.y });
}

function addSampleFromLibrary(assetId: string): void {
  const sample = samples.value.find((item) => item.assetId === assetId);
  const base = canvasStageRef.value?.findFreeSpot() ?? { x: 320, y: 260 };
  addSamplePlayer(assetId, sample?.name ?? "sample.wav", { x: Math.round(base.x), y: Math.round(base.y) });
}

onMounted(() => {
  window.addEventListener("keydown", onGlobalKeyDown);
  window.addEventListener("resize", onWindowResize);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeyDown);
  window.removeEventListener("resize", onWindowResize);
  clearAuraTimers();
  for (const entry of agentHistory.value) {
    revokeAttachments(entry.attachments);
  }
  revokeAttachments(agentAttachmentsHistory.value);
});

const leftTabOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "modules", label: t("dock.left.modules") },
  { id: "layers", label: t("dock.left.layers") },
  { id: "subgraphs", label: t("dock.left.subgraphs") },
  { id: "samples", label: t("dock.left.samples") },
]);

const bottomTabOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "events", label: t("dock.bottom.events"), badge: String(visibleEvents.value.length) },
  { id: "monitor", label: t("dock.bottom.monitor") },
  { id: "timeline", label: t("dock.bottom.timeline") },
]);

function onBottomTabSelect(id: string): void {
  bottomTab.value = id as BottomTab;
  bottomExpanded.value = true;
}
</script>

<template>
  <div
    class="studio-shell"
    :class="{
      'is-resizing-col': activeResizer === 'left' || activeResizer === 'right',
      'is-resizing-row': activeResizer === 'bottom',
    }"
  >
    <!-- Zone 1: Desktop TopBar (File / Settings / Plugins / About | Transport + Export | Theme | Language) -->
    <header class="studio-topbar">
      <div class="topbar-left">
        <a href="/" class="brand-group" :aria-label="t('app.title')">
          <BrandLogo :height="23" />
        </a>

        <nav class="menu-bar" aria-label="Application menu">
          <LiquidGlassMenu
            variant="dropdown"
            align="left"
            :min-width="216"
            :label="t('menu.file')"
            :items="fileMenuItems"
            :disabled="snapshot.ephemeral.busy"
            @select="onFileMenuSelect"
          />
          <LiquidGlassMenu
            variant="dropdown"
            align="left"
            :min-width="216"
            :label="t('menu.edit')"
            :items="editMenuItems"
            :disabled="snapshot.ephemeral.busy"
            @select="onEditMenuSelect"
          />
          <button id="menu-settings" type="button" class="menu-btn" @click="activeModal = 'settings'">
            {{ t("menu.settings") }}
          </button>
          <button id="menu-plugins" type="button" class="menu-btn" @click="activeModal = 'plugins'">
            {{ t("menu.plugins") }}
          </button>
          <a
            id="menu-docs"
            href="/python-sdk.html"
            target="_blank"
            rel="noopener noreferrer"
            class="menu-btn menu-link"
          >
            {{ t("menu.docs") }}
          </a>
          <button id="menu-about" type="button" class="menu-btn" @click="activeModal = 'about'">
            {{ t("menu.about") }}
          </button>
        </nav>
      </div>

      <div class="topbar-cluster transport-cluster">
        <button id="preview" type="button" class="btn-play" @click="togglePreview">
          <span class="play-icon" aria-hidden="true">{{ transport?.playing ? 'Ⅱ' : '▶' }}</span>
          {{ transport?.playing ? t("edit.pause") : t("topbar.preview") }}
        </button>
        <button id="stop" type="button" @click="stopPlayback">
          ■ {{ t("topbar.stop") }}
        </button>
        <span class="topbar-divider" aria-hidden="true"></span>
        <LiquidGlassMenu
          variant="select"
          align="left"
          :min-width="206"
          :label="t('topbar.export')"
          :items="exportMenuItems"
          :disabled="snapshot.ephemeral.busy"
          @select="onExportMenuSelect"
        />
      </div>

      <!-- Independent Utility Controls: Theme Toggle + Globe Language Liquid Glass Dropdown -->
      <div class="topbar-right">
        <button id="theme-toggle" type="button" class="util-btn" @click="toggleTheme">
          <svg v-if="theme === 'light'" class="util-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="3" stroke="currentColor" stroke-width="1.4" />
            <path
              d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"
              stroke="currentColor"
              stroke-width="1.35"
              stroke-linecap="round"
            />
          </svg>
          <svg v-else class="util-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M12.9 10.2A5.2 5.2 0 0 1 5.8 3.1a5.3 5.3 0 1 0 7.1 7.1Z"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linejoin="round"
            />
          </svg>
          <span>{{ theme === "dark" ? t("topbar.themeDark") : t("topbar.themeLight") }}</span>
        </button>

        <LiquidGlassMenu
          variant="dropdown"
          align="right"
          :min-width="148"
          :label="currentLocaleMeta.shortLabel"
          :aria-label="t('topbar.languageAria')"
          :items="languageMenuItems"
          @select="onLanguageSelect"
        >
          <template #icon>
            <svg class="util-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.35" />
              <ellipse cx="8" cy="8" rx="2.8" ry="6" stroke="currentColor" stroke-width="1.25" />
              <path d="M2.4 6h11.2M2.4 10h11.2" stroke="currentColor" stroke-width="1.2" />
            </svg>
          </template>
        </LiquidGlassMenu>
      </div>
    </header>
    <TransportStrip ref="transport" :seconds="seconds" :player="previewPlayer" :dark="theme === 'dark'" :t="t" @duration="changeDuration" />

    <!-- Hidden Audio File Input for File -> Import Audio -->
    <input
      ref="importAudioInputRef"
      type="file"
      accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
      class="sr-hidden"
      @change="onImportAudioChange"
    />

    <!-- Balanced 3-Column Resizable Workbench: Categorized Left Dock | Centered Canvas | Right Agent Dock -->
    <div class="studio-main" :style="mainGridStyle">
      <!-- Zone 2: Left Dock -->
      <aside class="studio-dock dock-left">
        <div class="dock-header">
          <LiquidGlassTabs
            compact
            :model-value="leftTab"
            :options="leftTabOptions"
            :dark="theme === 'dark'"
            :surface-hex="theme === 'dark' ? '#13151b' : '#f1f3f8'"
            :max-width="dockSizes.leftWidth - 20"
            aria-label="Left workspace panels"
            @update:model-value="(id) => (leftTab = id as LeftTab)"
          />
        </div>

        <div class="dock-body">
          <ModuleCatalogPanel
            v-if="leftTab === 'modules'"
            :modules="snapshot.authoritative.modules"
            :disabled="snapshot.ephemeral.busy"
            :t="t"
            :module-label="moduleLabel"
            @add="addModuleFromPalette"
          />
          <LayersPanel
            v-else-if="leftTab === 'layers'"
            :layers="layers"
            :node-counts="nodeCounts"
            :selected-count="snapshot.ephemeral.selectedNodeIds.length"
            :active-layer-id="snapshot.ephemeral.activeLayerId"
            :hidden-layer-ids="snapshot.ephemeral.hiddenLayerIds"
            :solo-layer-id="snapshot.ephemeral.soloLayerId"
            :busy="snapshot.ephemeral.busy"
            :t="t"
            @add-layer="addLayer"
            @assign-selection="moveSelectionToLayer"
            @set-active="setActiveLayer"
            @toggle-lock="setLayerLocked"
            @toggle-visibility="toggleLayerVisibility"
            @toggle-solo="toggleSoloLayer"
          />
          <SubgraphsPanel
            v-else-if="leftTab === 'subgraphs'"
            :definitions="subgraphDefinitions"
            :selected-count="snapshot.ephemeral.selectedNodeIds.length"
            :busy="snapshot.ephemeral.busy"
            :t="t"
            @create-subgraph="createSubgraphFromSelection"
            @insert-call="(id, version) => insertSubgraphCall(id, version)"
            @remove-definition="removeSubgraph"
            @edit-definition="(id, version) => openDefinitionEditor(id, version)"
          />
          <SamplesPanel
            v-else
            :samples="samples"
            :busy="snapshot.ephemeral.busy"
            :t="t"
            @import-file="importAudioFile"
            @add-to-canvas="addSampleFromLibrary"
          />
        </div>
      </aside>

      <!-- Zone 3: Centered Canvas & Script Stage -->
      <main class="studio-center">
        <div v-if="definitionEditor" class="definition-editor-bar" role="status">
          <span class="definition-editor-label">
            {{ t("subgraphs.editing") }}：{{ definitionEditor.label }} @{{ definitionEditor.version }}
            <span v-if="definitionEditor.dirty" class="definition-editor-dirty">●</span>
          </span>
          <span class="definition-editor-actions">
            <button type="button" class="definition-editor-btn primary" :disabled="snapshot.ephemeral.busy" @click="saveDefinitionEditor">
              {{ t("subgraphs.saveVersion") }}
            </button>
            <button type="button" class="definition-editor-btn" @click="closeDefinitionEditor">
              {{ t("subgraphs.exitEditor") }}
            </button>
          </span>
        </div>
        <CanvasStage
          ref="canvasStageRef"
          :graph="canvasGraph"
          :modules="snapshot.authoritative.modules"
          :selected-node-id="snapshot.ephemeral.selectedNodeId"
          :selected-node-ids="snapshot.ephemeral.selectedNodeIds"
          :selected-connection-id="snapshot.ephemeral.selectedConnectionId"
          :local-positions="canvasPositions"
          :pinned-node-ids="snapshot.ephemeral.pinnedNodeIds"
          :local-locked-ids="snapshot.ephemeral.localLockedIds"
          :hidden-layer-ids="snapshot.ephemeral.hiddenLayerIds"
          :solo-layer-id="snapshot.ephemeral.soloLayerId"
          :has-clipboard="snapshot.ephemeral.hasClipboard"
          :busy="snapshot.ephemeral.busy"
          :playing="transport?.playing ?? false"
          :dark="theme === 'dark'"
          :canvas-mode="canvasMode"
          :show-agent-bar="agentSettings.mode !== 'manual'"
          :script-view-source="scriptViewSource"
          :agent-phase="snapshot.animation.agentPhase"
          :aura-origin="auraOrigin"
          :agent-button-status="agentButtonStatus"
          :agent-generated-script="agentGeneratedScript"
          :t="t"
          :module-label="moduleLabel"
          :module-definition-for="moduleDefinitionFor"
          @select-node="selectNode"
          @set-selection="setSelection"
          @toggle-node-selection="toggleNodeSelection"
          @select-all="selectAllNodes"
          @clear-selection="clearSelection"
          @update-positions="updateLocalPositions"
          @commit-parameter="commitNodeParameter"
          @delete-nodes="deleteNodes"
          @select-connection="selectConnection"
          @delete-connection="deleteConnection"
          @set-nodes-locked="setNodesLocked"
          @toggle-node-lock="toggleNodeLock"
          @copy-selection="copySelectedNodes"
          @paste-selection="pasteClipboard"
          @undo="undoLastCommand"
          @redo="redoLastCommand"
          @connect-ports="(payload) => studio.connectPorts(payload.from, payload.to)"
          @add-node-at="(payload) => studio.addModuleAt(payload.moduleId, { x: payload.x, y: payload.y })"
          @add-sample-at="(payload) => addSampleAt(payload)"
          @set-output="(payload) => studio.setOutput(payload.source)"
          @update:canvas-mode="onCanvasModeChange"
          @trigger-agent-preview="triggerAgentFxPreview"
        />
      </main>

      <!-- Zone 4: Right Dock (2 Tabs: Thinking Process & Chat History | Model Settings) -->
      <AgentRightPanel
        :active-tab="rightTab"
        :dark="theme === 'dark'"
        :max-tab-width="dockSizes.rightWidth - 20"
        :settings="agentSettings"
        :history="agentHistory"
        :prompt="agentPromptHistory"
        :attachments="agentAttachmentsHistory"
        :thoughts="agentThoughts"
        :thinking-seconds="agentThinkingSeconds"
        :has-agent-script="agentGeneratedScript.length > 0"
        :run-state="agentRunState"
        :steps="agentSteps"
        :t="t"
        @update:active-tab="(tab) => (rightTab = tab)"
        @update-settings="updateAgentSettings"
        @stop="stopAgentFxPreview"
        @approve="approveAgentFxPreview"
        @discard="discardAgentFxPreview"
        @clear="clearAgentPanel"
        @view-agent-script="openAgentScriptView"
      />

      <!-- Draggable Vertical Splitters (Left & Right Docks) -->
      <div
        class="dock-resizer dock-resizer-col"
        :class="{ active: activeResizer === 'left' }"
        data-resizer="left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize left dock"
        :style="{ left: `${dockSizes.leftWidth - 4}px` }"
        @pointerdown="startDockResize('left', $event)"
        @pointermove="moveDockResize"
        @pointerup="finishDockResize"
        @pointercancel="finishDockResize"
        @dblclick="resetDockSize('left')"
      ></div>

      <div
        class="dock-resizer dock-resizer-col"
        :class="{ active: activeResizer === 'right' }"
        data-resizer="right"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize right dock"
        :style="{ right: `${dockSizes.rightWidth - 4}px` }"
        @pointerdown="startDockResize('right', $event)"
        @pointermove="moveDockResize"
        @pointerup="finishDockResize"
        @pointercancel="finishDockResize"
        @dblclick="resetDockSize('right')"
      ></div>
    </div>

    <!-- Zone 5: Collapsible & Resizable Bottom Dock -->
    <section
      class="studio-bottom-dock"
      :class="{ collapsed: !bottomExpanded }"
      :style="bottomDockStyle"
    >
      <div
        v-if="bottomExpanded"
        class="dock-resizer dock-resizer-row"
        :class="{ active: activeResizer === 'bottom' }"
        data-resizer="bottom"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom dock"
        @pointerdown="startDockResize('bottom', $event)"
        @pointermove="moveDockResize"
        @pointerup="finishDockResize"
        @pointercancel="finishDockResize"
        @dblclick="resetDockSize('bottom')"
      ></div>

      <div class="bottom-dock-bar">
        <LiquidGlassTabs
          compact
          :model-value="bottomTab"
          :options="bottomTabOptions"
          :dark="theme === 'dark'"
          :surface-hex="theme === 'dark' ? '#13151b' : '#f1f3f8'"
          aria-label="Bottom diagnostic and audio panels"
          @update:model-value="onBottomTabSelect"
        />

        <button type="button" class="btn-collapse" @click="bottomExpanded = !bottomExpanded">
          {{ bottomExpanded ? t("dock.bottom.collapse") : t("dock.bottom.expand") }}
        </button>
      </div>

      <div v-if="bottomExpanded" class="bottom-dock-body">
        <EventsPanel
          v-if="bottomTab === 'events'"
          :events="visibleEvents" @clear="clearedThrough = snapshot.cursor"
          :cursor="snapshot.cursor"
          :t="t"
        />
        <MonitorPanel
          v-else-if="bottomTab === 'monitor'"
          :wav="snapshot.monitor.wav"
          :sha256="snapshot.monitor.sha256"
          :frames="snapshot.monitor.frames"
          :loading="snapshot.monitor.loading"
          :duration-seconds="seconds"
          :t="t"
          @analyze="analyzeMix"
        />
        <TimelinePanel
          v-else
          :duration="seconds" :timeline="timelineEvents"
          :event-targets="eventTargets"
          :t="t"
          @add-trigger="(payload) => addTrigger(payload.nodeId, payload.portId, payload.timeSeconds)"
          @remove-event="removeTimelineEvent"
        />
      </div>
    </section>

    <!-- Slim Bottom Status Bar -->
    <footer class="studio-statusbar">
      <span class="status-item status-main">
        <span class="status-label">{{ t("status.label.status") }}</span>
        <span id="status">{{ snapshot.ephemeral.status }}</span>
      </span>
      <span class="status-item">
        <span class="status-label">{{ t("status.label.revision") }}</span>
        <strong id="revision" :data-revision="snapshot.authoritative.revision?.graphRevision ?? ''">
          {{ snapshot.authoritative.revision?.graphRevision ?? "–" }}
        </strong>
      </span>
      <span class="status-item">
        <span class="status-label">{{ t("status.label.cursor") }}</span>
        <span id="cursor">{{ snapshot.cursor }}</span>
      </span>
      <span class="status-item">
        <span class="status-label">{{ t("status.label.session") }}</span>
        <code id="session-id">{{ snapshot.authoritative.sessionId ?? "–" }}</code>
      </span>
      <span class="status-item sha-item">
        <span class="status-label">{{ t("status.label.sha") }}</span>
        <code id="wav-sha">{{ snapshot.ephemeral.lastWavSha === "" ? "–" : snapshot.ephemeral.lastWavSha }}</code>
      </span>
      <button
        v-if="snapshot.ephemeral.syncState === 'outOfSync'"
        id="resync"
        class="status-resync"
        type="button"
        @click="studio.resyncProject()"
      >
        {{ t("action.resync") }}
      </button>
      <span v-if="snapshot.ephemeral.error" id="error" class="status-error">
        {{ snapshot.ephemeral.error }}
      </span>
      <span v-else id="error" class="status-error-empty"></span>
    </footer>

    <!-- Studio Modals (Open / Save As / General+Model Settings / Plugins / About) -->
    <StudioModals
      :kind="activeModal"
      :recent-paths="recentPaths"
      :current-path="snapshot.authoritative.projectPath"
      :module-count="snapshot.authoritative.modules.length"
      :theme="theme"
      :locale="snapshot.locale"
      :model-settings="agentSettings"
      :t="t"
      @close="activeModal = null"
      @open-path="handleOpenPathFromModal"
      @save-as="handleSaveAsFromModal"
      @set-theme="setTheme"
      @set-locale="setLocale"
      @update-model-settings="updateAgentSettings"
    />

    <!-- Hidden browser audio element managed exclusively by PreviewController -->
    <audio id="preview-player" ref="previewPlayer" preload="none"></audio>
  </div>
</template>

<style scoped>
.studio-shell {
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--anae-bg-app);
  color: var(--anae-text-primary);
}

.sr-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* Zone 1: Desktop TopBar (3-column grid so Transport+Export sits at exact 50% horizontal center) */
.studio-topbar {
  position: relative;
  z-index: 40;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  min-height: var(--anae-topbar-height);
  padding: 6px 14px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-topbar);
  box-shadow: var(--anae-glass-rim-subtle);
  backdrop-filter: var(--anae-glass-blur);
  flex: 0 0 auto;
  overflow: visible;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  justify-self: start;
}

.brand-group {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
  flex-shrink: 0;
}

.menu-bar {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.topbar-cluster {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 4px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.08);
  flex-shrink: 0;
}

.transport-cluster {
  justify-self: center;
}

.topbar-divider {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: var(--anae-border-subtle);
}

.topbar-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  justify-self: end;
}

.menu-btn,
.topbar-cluster > button,
.util-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border: 1px solid transparent;
  border-radius: var(--anae-radius-pill);
  background: transparent;
  color: var(--anae-text-secondary);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.menu-link,
.menu-link:visited {
  color: var(--anae-text-secondary);
  text-decoration: none;
}

.util-btn {
  border-color: var(--anae-border-subtle);
  background: var(--anae-bg-control);
}

.menu-btn:hover:not(:disabled),
.topbar-cluster > button:hover:not(:disabled),
.util-btn:hover:not(:disabled) {
  color: var(--anae-text-primary);
  background: var(--anae-bg-control-hover);
  border-color: var(--anae-glass-pill-border);
  box-shadow: var(--anae-glass-rim-subtle);
}

.util-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  opacity: 0.85;
}

.topbar-cluster > .btn-play {
  border-color: color-mix(in srgb, var(--anae-accent-play) 65%, transparent);
  background: linear-gradient(180deg, var(--anae-accent-play-hover) 0%, var(--anae-accent-play) 100%);
  color: var(--anae-text-inverse);
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 12px rgba(40, 167, 69, 0.25);
}

.topbar-cluster > .btn-play:hover:not(:disabled) {
  color: var(--anae-text-inverse);
  background: var(--anae-accent-play-hover);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 6px 18px rgba(40, 167, 69, 0.34);
}

.play-icon {
  font-size: 10px;
}

.studio-shell.is-resizing-col {
  user-select: none;
  cursor: col-resize;
}

.studio-shell.is-resizing-row {
  user-select: none;
  cursor: row-resize;
}

/* Balanced 3-Column Resizable Workbench: Left Categorized Catalog | Centered Canvas | Right Agent Panel */
.studio-main {
  position: relative;
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr) 316px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.studio-center {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.studio-dock {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--anae-bg-panel);
  backdrop-filter: var(--anae-glass-blur);
  overflow: hidden;
}

.dock-left {
  border-right: 1px solid var(--anae-border-subtle);
}

.dock-header {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  flex: 0 0 auto;
  overflow: visible;
}

.dock-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 12px;
  overflow: hidden;
}

/* Interactive Resize Splitters */
.dock-resizer {
  position: absolute;
  z-index: 30;
  touch-action: none;
}

.dock-resizer::after {
  content: "";
  position: absolute;
  border-radius: 9999px;
  background: transparent;
  transition: background-color 0.16s ease, box-shadow 0.16s ease;
}

.dock-resizer-col {
  top: 0;
  bottom: 0;
  width: 9px;
  cursor: col-resize;
}

.dock-resizer-col::after {
  top: 0;
  bottom: 0;
  left: 3.5px;
  width: 2px;
}

.dock-resizer-row {
  left: 0;
  right: 0;
  top: -5px;
  height: 9px;
  cursor: row-resize;
}

.dock-resizer-row::after {
  left: 0;
  right: 0;
  top: 3.5px;
  height: 2px;
}

.dock-resizer:hover::after,
.dock-resizer.active::after {
  background: color-mix(in srgb, var(--anae-accent-primary) 75%, transparent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--anae-accent-primary) 45%, transparent);
}

/* Collapsible & Resizable Bottom Dock */
.studio-bottom-dock {
  position: relative;
  display: flex;
  flex-direction: column;
  height: var(--anae-bottom-dock-height);
  border-top: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel);
  backdrop-filter: var(--anae-glass-blur);
  flex: 0 0 auto;
  overflow: visible;
}

.studio-bottom-dock.collapsed {
  height: auto;
}

.bottom-dock-bar {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  flex: 0 0 auto;
  overflow: visible;
}

.btn-collapse {
  padding: 4px 10px;
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 11px;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.btn-collapse:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

.bottom-dock-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 8px 14px;
  overflow: hidden;
}

/* Status Bar */
.studio-statusbar {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: var(--anae-statusbar-height);
  padding: 3px 14px;
  border-top: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-statusbar);
  font-size: 11px;
  color: var(--anae-text-secondary);
  flex: 0 0 auto;
  overflow-x: auto;
}

.status-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.status-main {
  max-width: 40vw;
  overflow: hidden;
  text-overflow: ellipsis;
}

.status-label {
  color: var(--anae-text-muted);
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

#revision {
  font-family: var(--anae-font-mono);
  color: var(--anae-text-primary);
}

#cursor,
#session-id {
  font-family: var(--anae-font-mono);
}

.sha-item code {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--anae-signal-audio);
}

.status-error {
  margin-left: auto;
  padding: 1px 9px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-accent-danger-bg);
  color: var(--anae-accent-danger);
  font-weight: 600;
  white-space: nowrap;
}

.status-error-empty {
  display: none;
}

.status-resync {
  margin-left: auto;
  padding: 2px 10px;
  border: 1px solid var(--anae-accent-danger);
  border-radius: var(--anae-radius-pill);
  background: var(--anae-accent-danger-bg);
  color: var(--anae-accent-danger);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.status-resync:hover {
  background: var(--anae-accent-danger);
  color: var(--anae-text-inverse);
}

@media (max-width: 1280px) {
  .studio-topbar {
    gap: 8px;
    padding: 6px 10px;
  }
}
.definition-editor-bar { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; margin: 0 12px 8px; padding: 8px 12px; border: 1px solid var(--anae-accent-primary); border-radius: var(--anae-radius-md); background: var(--anae-accent-primary-soft); }
.definition-editor-label { display: flex; align-items: center; gap: 6px; color: var(--anae-accent-primary); font-size: 11.5px; font-weight: 600; }
.definition-editor-dirty { font-size: 9px; }
.definition-editor-actions { display: flex; gap: 8px; }
.definition-editor-btn { height: 28px; padding: 0 12px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-secondary); font-size: 11px; font-weight: 600; cursor: pointer; }
.definition-editor-btn.primary { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary); color: var(--anae-text-inverse); }
.definition-editor-btn:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
