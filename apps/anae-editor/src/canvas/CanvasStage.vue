<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type {
  ModuleDefinition,
  NodeInstance,
  PortDefinition,
  SoundGraph,
} from "../../../../packages/anae-api-client/src/index.ts";
import AgentScreenAura, { type AuraOrigin } from "../fx/glass/AgentScreenAura.vue";
import LiquidActionButton, {
  type ActionButtonClickPayload,
  type ActionButtonStatus,
} from "../fx/glass/LiquidActionButton.vue";
import LiquidGlassTabs, { type LiquidGlassTabOption } from "../fx/glass/LiquidGlassTabs.vue";
import type { MessageKey } from "../i18n/index.ts";
import AgentProgressCard, {
  type AgentProgressStep,
  type AgentRunSummaryState,
} from "../panels/AgentProgressCard.vue";
import {
  formatAttachmentSize,
  type AgentAttachment,
  type AgentAttachmentKind,
  type AgentThoughtItem,
} from "../studio/agent/types.ts";
import type { AgentVisualPhase } from "../studio/store/projectStore.ts";
import {
  buildBezierWirePath,
  CANVAS_MARGIN,
  computeAutoLayout,
  NODE_MIN_HEIGHT,
  NODE_WIDTH,
  PORT_GAP,
  PORT_TOP,
  portCenter,
  portTop,
} from "./layout.ts";
import ScriptStage, { type ScriptSubView } from "./ScriptStage.vue";

export type CanvasViewMode = "draw" | "script";

const props = defineProps<{
  graph: SoundGraph | null;
  modules: readonly ModuleDefinition[];
  selectedNodeId: string;
  playing: boolean;
  dark: boolean;
  canvasMode: CanvasViewMode;
  scriptSubView: ScriptSubView;
  agentPhase: AgentVisualPhase;
  auraOrigin: AuraOrigin | null;
  agentButtonStatus: ActionButtonStatus;
  agentRunState: AgentRunSummaryState;
  agentPromptHistory: string;
  agentAttachmentsHistory: readonly AgentAttachment[];
  agentThoughts: readonly AgentThoughtItem[];
  agentThinkingSeconds: number;
  agentGeneratedScript: string;
  agentSteps: readonly AgentProgressStep[];
  agentChatOpen: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
  moduleLabel: (moduleId: string) => string;
  moduleDefinitionFor: (node: NodeInstance) => ModuleDefinition | undefined;
}>();

const emit = defineEmits<{
  (e: "select-node", nodeId: string): void;
  (e: "update:canvasMode", mode: CanvasViewMode): void;
  (e: "update:scriptSubView", view: ScriptSubView): void;
  (
    e: "trigger-agent-preview",
    payload: { prompt: string; attachments: readonly AgentAttachment[]; origin?: ActionButtonClickPayload },
  ): void;
  (e: "stop-agent-preview"): void;
  (e: "approve-agent-preview"): void;
  (e: "discard-agent-preview"): void;
  (e: "close-agent-chat"): void;
  (e: "view-agent-script"): void;
}>();

const promptDraft = ref("");
const bodyShellRef = ref<HTMLDivElement | null>(null);
const capsuleRef = ref<HTMLDivElement | null>(null);
const attachWrapRef = ref<HTMLDivElement | null>(null);
const imageInputRef = ref<HTMLInputElement | null>(null);
const audioInputRef = ref<HTMLInputElement | null>(null);
const attachMenuOpen = ref(false);
const pendingAttachments = ref<AgentAttachment[]>([]);
let attachmentCounter = 0;

const leanOriginStyle = computed(() => {
  const origin = props.auraOrigin;
  const host = bodyShellRef.value;
  if (origin === null || host === null) {
    return { transformOrigin: "50% 92%" };
  }
  const rect = host.getBoundingClientRect();
  if (rect.width <= 1 || rect.height <= 1) {
    return { transformOrigin: "50% 92%" };
  }
  const lx = Math.max(0, Math.min(rect.width, origin.x - rect.left));
  const ly = Math.max(0, Math.min(rect.height, origin.y - rect.top));
  return { transformOrigin: `${lx.toFixed(1)}px ${ly.toFixed(1)}px` };
});

interface NodeParameterView {
  readonly id: string;
  readonly value: number;
  readonly unit: string;
}

interface NodeView {
  readonly id: string;
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly parameters: readonly NodeParameterView[];
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly selected: boolean;
  readonly isOutput: boolean;
  readonly accentKind: "audio" | "control" | "event";
}

interface WireView {
  readonly id: string;
  readonly d: string;
  readonly kind: "audio" | "control" | "event";
}

const canvasModeOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "draw", label: props.t("canvas.mode.draw") },
  { id: "script", label: props.t("canvas.mode.script") },
]);

const nodes = computed<readonly NodeInstance[]>(() => props.graph?.nodes ?? []);
const connections = computed(() => props.graph?.connections ?? []);

const graphSummary = computed(() =>
  props.graph === null
    ? props.t("canvas.context.empty")
    : props.t("canvas.context.summary", {
        graphId: props.graph.graphId,
        nodes: nodes.value.length,
        connections: connections.value.length,
      }),
);

const layout = computed(() => computeAutoLayout(props.graph));

function accentKindFor(
  inputs: readonly PortDefinition[],
  outputs: readonly PortDefinition[],
): "audio" | "control" | "event" {
  if (outputs.some((p) => p.kind === "control")) return "control";
  if (outputs.some((p) => p.kind === "event")) return "event";
  if (inputs.some((p) => p.kind === "event") && !outputs.some((p) => p.kind === "audio")) return "event";
  return "audio";
}

const nodeViews = computed<readonly NodeView[]>(() => {
  const current = props.graph;
  if (current === null) return [];
  const positions = layout.value;
  return current.nodes.map((node) => {
    const definition = props.moduleDefinitionFor(node);
    const position = positions[node.id] ?? { x: CANVAS_MARGIN, y: CANVAS_MARGIN };
    const inputs = definition?.inputs ?? [];
    const outputs = definition?.outputs ?? [];
    const rows = Math.max(inputs.length, outputs.length, 1);
    const params = (definition?.parameters ?? []).map((parameter) => ({
      id: parameter.id,
      value: node.parameters[parameter.id] ?? parameter.default,
      unit: parameter.unit,
    }));
    const bodyHeight = PORT_TOP + Math.max(rows * PORT_GAP, params.length * 19 + 22) + 16;
    return {
      id: node.id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
      label: props.moduleLabel(node.moduleId),
      x: position.x,
      y: position.y,
      height: Math.max(NODE_MIN_HEIGHT, bodyHeight),
      parameters: params,
      inputs,
      outputs,
      selected: node.id === props.selectedNodeId,
      isOutput: current.output?.nodeId === node.id,
      accentKind: accentKindFor(inputs, outputs),
    };
  });
});

const canvasSize = computed<{ width: number; height: number }>(() => {
  if (props.graph === null || nodeViews.value.length === 0) {
    return { width: 880, height: 460 };
  }
  let width = 0;
  let height = 0;
  for (const view of nodeViews.value) {
    width = Math.max(width, view.x + NODE_WIDTH);
    height = Math.max(height, view.y + view.height);
  }
  return { width: width + CANVAS_MARGIN * 2, height: height + CANVAS_MARGIN * 2 + 96 };
});

const wires = computed<readonly WireView[]>(() => {
  const current = props.graph;
  if (current === null) return [];
  const viewMap = new Map(nodeViews.value.map((view) => [view.id, view] as const));
  const result: WireView[] = [];
  for (const connection of current.connections) {
    const from = viewMap.get(connection.from.nodeId);
    const to = viewMap.get(connection.to.nodeId);
    if (from === undefined || to === undefined) continue;
    const fromIndex = Math.max(0, from.outputs.findIndex((port) => port.id === connection.from.portId));
    const toIndex = Math.max(0, to.inputs.findIndex((port) => port.id === connection.to.portId));
    const sourcePort = from.outputs[fromIndex];
    const kind = sourcePort?.kind ?? "audio";
    const x1 = from.x + NODE_WIDTH;
    const y1 = from.y + portCenter(fromIndex);
    const x2 = to.x;
    const y2 = to.y + portCenter(toIndex);
    result.push({
      id: connection.id,
      d: buildBezierWirePath(x1, y1, x2, y2),
      kind,
    });
  }
  return result;
});

function onSelectChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  emit("select-node", target.value);
}

function classifyFile(file: File, forcedKind?: AgentAttachmentKind): AgentAttachmentKind | null {
  if (forcedKind !== undefined) return forcedKind;
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("audio/") || /\.(wav|mp3|ogg|flac|m4a|aac|aif|aiff)$/i.test(file.name)) {
    return "audio";
  }
  return null;
}

function addFiles(files: FileList | File[], forcedKind?: AgentAttachmentKind): void {
  const list = Array.from(files);
  for (const file of list) {
    const kind = classifyFile(file, forcedKind);
    if (kind === null) continue;
    attachmentCounter += 1;
    const previewUrl =
      kind === "image" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(file)
        : undefined;
    pendingAttachments.value.push({
      id: `att-${attachmentCounter}`,
      kind,
      name: file.name || (kind === "image" ? `image-${attachmentCounter}.png` : `reference-${attachmentCounter}.wav`),
      mimeType: file.type || (kind === "image" ? "image/png" : "audio/wav"),
      sizeBytes: file.size,
      ...(previewUrl === undefined ? {} : { previewUrl }),
    });
  }
}

function openPicker(kind: AgentAttachmentKind): void {
  attachMenuOpen.value = false;
  if (kind === "image") {
    imageInputRef.value?.click();
  } else {
    audioInputRef.value?.click();
  }
}

function onFileInputChange(kind: AgentAttachmentKind, event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    addFiles(input.files, kind);
  }
  input.value = "";
}

function removePendingAttachment(id: string): void {
  const idx = pendingAttachments.value.findIndex((item) => item.id === id);
  if (idx < 0) return;
  const removed = pendingAttachments.value[idx];
  if (removed?.previewUrl && typeof URL !== "undefined") {
    URL.revokeObjectURL(removed.previewUrl);
  }
  pendingAttachments.value.splice(idx, 1);
}

function onCapsulePaste(event: ClipboardEvent): void {
  const files = event.clipboardData?.files;
  if (files && files.length > 0) {
    addFiles(files);
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!attachMenuOpen.value) return;
  const target = event.target as Node | null;
  if (attachWrapRef.value !== null && target !== null && !attachWrapRef.value.contains(target)) {
    attachMenuOpen.value = false;
  }
}

function submitAgentPreview(origin?: ActionButtonClickPayload): void {
  attachMenuOpen.value = false;
  let resolvedOrigin = origin;
  if (resolvedOrigin === undefined && capsuleRef.value !== null) {
    const rect = capsuleRef.value.getBoundingClientRect();
    resolvedOrigin = { x: rect.right - 56, y: rect.top + rect.height / 2 };
  }
  const text = promptDraft.value.trim();
  const handedOver = pendingAttachments.value.slice();
  // Ownership of previewUrl transfers to StudioShell history; clear local queue without revoking!
  pendingAttachments.value = [];
  promptDraft.value = "";
  emit("trigger-agent-preview", {
    prompt: text,
    attachments: handedOver,
    ...(resolvedOrigin === undefined ? {} : { origin: resolvedOrigin }),
  });
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  for (const item of pendingAttachments.value) {
    if (item.previewUrl && typeof URL !== "undefined") {
      URL.revokeObjectURL(item.previewUrl);
    }
  }
});
</script>

<template>
  <section class="canvas-stage">
    <!-- Top Context Bar with Centered Liquid Glass Draw / Script Tabs -->
    <div class="canvas-context-bar">
      <div class="breadcrumb-group">
        <span class="fig-tag">{{ canvasMode === "draw" ? "GRAPH" : "SDK" }}</span>
        <span class="breadcrumb-root">{{ t("canvas.context.breadcrumbRoot") }}</span>
        <span class="breadcrumb-sep">/</span>
        <span class="graph-summary">{{ graphSummary }}</span>
      </div>

      <div class="canvas-mode-switch">
        <LiquidGlassTabs
          :model-value="canvasMode"
          :options="canvasModeOptions"
          :dark="dark"
          :aria-label="t('canvas.mode.aria')"
          @update:model-value="(id) => emit('update:canvasMode', id as CanvasViewMode)"
        />
      </div>

      <div class="context-right">
        <label class="node-picker">
          <span>{{ t("canvas.context.selectNode") }}</span>
          <select id="node-select" :value="selectedNodeId" @change="onSelectChange">
            <option v-if="nodes.length === 0" value="">{{ t("canvas.context.noNodes") }}</option>
            <option v-for="node in nodes" :key="node.id" :value="node.id">
              {{ node.id }} · {{ node.moduleId }}
            </option>
          </select>
        </label>
      </div>
    </div>

    <!-- Canvas Workspace Frame (Host for Draw View, Script View, Canvas-Scoped Sweep-to-Halo Aura, and Agent Bar) -->
    <div ref="bodyShellRef" class="canvas-body-shell">
      <div
        class="canvas-lean-wrap"
        :class="{ 'gather-lean': agentPhase === 'activating' }"
        :style="leanOriginStyle"
      >
        <div
          v-show="canvasMode === 'draw'"
          class="canvas-viewport"
          :class="{ playing, 'agent-active': agentPhase === 'working' || agentPhase === 'activating' }"
        >
        <div class="canvas-host">
          <div class="canvas-surface" :style="{ width: `${canvasSize.width}px`, height: `${canvasSize.height}px` }">
            <svg
              class="wire-layer"
              :width="canvasSize.width"
              :height="canvasSize.height"
              :viewBox="`0 0 ${canvasSize.width} ${canvasSize.height}`"
              aria-hidden="true"
            >
              <!-- Base subtle rail -->
              <path
                v-for="wire in wires"
                :key="`rail-${wire.id}`"
                :d="wire.d"
                class="wire-rail"
                :class="`kind-${wire.kind}`"
              />
              <!-- Crisp luminous core wire -->
              <path
                v-for="wire in wires"
                :key="wire.id"
                :data-connection-id="wire.id"
                :d="wire.d"
                class="wire-path"
                :class="`kind-${wire.kind}`"
              />
            </svg>

            <article
              v-for="nodeView in nodeViews"
              :key="nodeView.id"
              class="node-card"
              :class="[`accent-${nodeView.accentKind}`, { selected: nodeView.selected, output: nodeView.isOutput }]"
              :data-node-id="nodeView.id"
              :style="{
                left: `${nodeView.x}px`,
                top: `${nodeView.y}px`,
                width: `${NODE_WIDTH}px`,
                height: `${nodeView.height}px`,
              }"
              @click="emit('select-node', nodeView.id)"
            >
              <div class="node-accent-bar"></div>
              <div class="node-header">
                <span class="node-label">{{ nodeView.label }}</span>
                <span class="node-ver">{{ nodeView.moduleVersion }}</span>
              </div>
              <div class="node-subrow">
                <code class="node-module-id">{{ nodeView.moduleId }}</code>
                <span v-if="nodeView.isOutput" class="output-pill">OUT</span>
              </div>
              <ul class="node-params">
                <li v-for="parameter in nodeView.parameters" :key="parameter.id">
                  <span class="param-key">{{ parameter.id }}</span>
                  <span class="param-val">
                    <strong>{{ parameter.value }}</strong>
                    <small v-if="parameter.unit && parameter.unit !== 'unitless'">{{ parameter.unit }}</small>
                  </span>
                </li>
              </ul>

              <span
                v-for="(port, index) in nodeView.inputs"
                :key="`in-${port.id}`"
                class="node-port in"
                :class="`kind-${port.kind}`"
                :style="{ top: `${portTop(index)}px` }"
                :title="t('canvas.portIn', { portId: port.id, kind: port.kind })"
              ></span>

              <span
                v-for="(port, index) in nodeView.outputs"
                :key="`out-${port.id}`"
                class="node-port out"
                :class="`kind-${port.kind}`"
                :style="{ top: `${portTop(index)}px` }"
                :title="t('canvas.portOut', { portId: port.id, kind: port.kind })"
              ></span>
            </article>

            <p v-if="nodes.length === 0" class="canvas-empty-hint">{{ t("canvas.emptyHint") }}</p>
          </div>
        </div>
      </div>

      <!-- Synchronized Python SDK Script Stage -->
        <ScriptStage
          v-show="canvasMode === 'script'"
          :graph="graph"
          :modules="modules"
          :agent-code="agentGeneratedScript"
          :active-view="scriptSubView"
          :t="t"
          @update:active-view="(view) => emit('update:scriptSubView', view)"
          @switch-to-draw="emit('update:canvasMode', 'draw')"
        />
      </div>

      <!-- Canvas-Scoped Sweep-to-Halo WebGL2 Overlay -->
      <AgentScreenAura
        scope="container"
        :phase="agentPhase"
        :origin="auraOrigin"
        :dark="dark"
      />

      <!-- Floating Liquid Glass Agent Command Capsule + Thinking/Progress Stack -->
      <div class="agent-capsule-wrap">
        <div class="agent-dock-stack">
          <Transition name="chat-rise">
            <AgentProgressCard
              v-if="agentChatOpen && agentRunState !== 'idle'"
              :prompt="agentPromptHistory"
              :attachments="agentAttachmentsHistory"
              :thoughts="agentThoughts"
              :thinking-seconds="agentThinkingSeconds"
              :has-agent-script="agentGeneratedScript.length > 0"
              :run-state="agentRunState"
              :steps="agentSteps"
              :t="t"
              @stop="emit('stop-agent-preview')"
              @approve="emit('approve-agent-preview')"
              @discard="emit('discard-agent-preview')"
              @close="emit('close-agent-chat')"
              @view-agent-script="emit('view-agent-script')"
            />
          </Transition>

          <div
            ref="capsuleRef"
            class="agent-composer"
            :class="{ 'has-attachments': pendingAttachments.length > 0 }"
            @paste="onCapsulePaste"
          >
            <!-- Pending Multimodal Reference Attachments Tray -->
            <div v-if="pendingAttachments.length > 0" class="pending-attachments-tray">
              <span
                v-for="item in pendingAttachments"
                :key="item.id"
                class="pending-att-chip"
                :class="`att-${item.kind}`"
              >
                <img
                  v-if="item.kind === 'image' && item.previewUrl"
                  :src="item.previewUrl"
                  :alt="item.name"
                  class="pending-thumb"
                />
                <span v-else class="pending-icon" aria-hidden="true">
                  <svg v-if="item.kind === 'image'" viewBox="0 0 16 16" fill="none">
                    <rect x="2" y="3" width="12" height="10" rx="2" stroke="currentColor" stroke-width="1.3" />
                    <circle cx="6" cy="6.6" r="1.1" fill="currentColor" />
                    <path d="M3.5 11.5 6.8 8.3 9.4 10.6 11.2 9 13 11.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <svg v-else viewBox="0 0 16 16" fill="none">
                    <path d="M3 9.5v-3M5.5 12V4M8 10.5v-5M10.5 13V3M13 9.5v-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
                  </svg>
                </span>
                <span class="pending-meta">
                  <span class="pending-name">{{ item.name }}</span>
                  <small class="pending-size">{{ formatAttachmentSize(item.sizeBytes) }}</small>
                </span>
                <button
                  type="button"
                  class="pending-remove"
                  :aria-label="t('agent.attachRemove', { name: item.name })"
                  @click="removePendingAttachment(item.id)"
                >
                  ×
                </button>
              </span>
            </div>

            <div class="agent-capsule">
              <!-- Multimodal + Attachment Button & Popover -->
              <div ref="attachWrapRef" class="attach-wrap">
                <button
                  id="agent-attach-btn"
                  type="button"
                  class="attach-plus-btn"
                  :class="{ open: attachMenuOpen }"
                  :aria-label="t('agent.attachAria')"
                  :aria-expanded="attachMenuOpen"
                  @click="attachMenuOpen = !attachMenuOpen"
                >
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
                  </svg>
                </button>

                <Transition name="popover-pop">
                  <div v-if="attachMenuOpen" class="attach-popover" role="menu">
                    <button
                      id="attach-image-option"
                      type="button"
                      class="attach-option"
                      role="menuitem"
                      @click="openPicker('image')"
                    >
                      <span class="attach-opt-icon opt-image" aria-hidden="true">
                        <svg viewBox="0 0 18 18" fill="none">
                          <rect x="2.2" y="3.2" width="13.6" height="11.6" rx="2.4" stroke="currentColor" stroke-width="1.4" />
                          <circle cx="6.7" cy="7.2" r="1.25" fill="currentColor" />
                          <path d="M4 13l3.6-3.6 2.7 2.5 2-1.8 2 2.9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                      </span>
                      <span class="attach-opt-copy">
                        <strong>{{ t("agent.attachImage") }}</strong>
                        <small>{{ t("agent.attachImageDesc") }}</small>
                      </span>
                    </button>

                    <button
                      id="attach-audio-option"
                      type="button"
                      class="attach-option"
                      role="menuitem"
                      @click="openPicker('audio')"
                    >
                      <span class="attach-opt-icon opt-audio" aria-hidden="true">
                        <svg viewBox="0 0 18 18" fill="none">
                          <path d="M3 10.5v-3M6 13.5v-9M9 11.8V6.2M12 14.5v-11M15 10.5v-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                        </svg>
                      </span>
                      <span class="attach-opt-copy">
                        <strong>{{ t("agent.attachAudio") }}</strong>
                        <small>{{ t("agent.attachAudioDesc") }}</small>
                      </span>
                    </button>
                  </div>
                </Transition>

                <input
                  ref="imageInputRef"
                  type="file"
                  accept="image/*"
                  multiple
                  class="sr-file-input"
                  @change="onFileInputChange('image', $event)"
                />
                <input
                  ref="audioInputRef"
                  type="file"
                  accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
                  multiple
                  class="sr-file-input"
                  @change="onFileInputChange('audio', $event)"
                />
              </div>

              <input
                v-model="promptDraft"
                type="text"
                class="capsule-input"
                :placeholder="t('agent.capsulePlaceholder')"
                @keydown.enter.prevent="submitAgentPreview()"
              />
              <span class="capsule-tag">{{ t("agent.uiPreviewBadge") }}</span>
              <LiquidActionButton
                compact
                :label="t('agent.send')"
                :pending-label="t('agent.working')"
                :success-label="t('agent.ready')"
                :status="agentButtonStatus"
                @click="(origin) => submitAgentPreview(origin)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.canvas-stage {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--anae-bg-canvas);
}

.canvas-context-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-glass-bar-surface);
  flex: 0 0 auto;
  overflow: visible;
  z-index: 4;
}

.breadcrumb-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12px;
}

.fig-tag {
  padding: 1px 6px;
  border-radius: var(--anae-radius-xs);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  letter-spacing: 0.08em;
  flex-shrink: 0;
}

.breadcrumb-root {
  color: var(--anae-text-primary);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.breadcrumb-sep {
  color: var(--anae-text-muted);
  flex-shrink: 0;
}

.graph-summary {
  color: var(--anae-text-secondary);
  font-family: var(--anae-font-mono);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.canvas-mode-switch {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

.context-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.node-picker {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: var(--anae-text-muted);
  white-space: nowrap;
  min-width: 0;
}

.node-picker select {
  min-width: 120px;
  max-width: 178px;
  padding: 4px 9px;
  border: 1px solid var(--anae-border-default);
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-input);
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 11px;
  outline: none;
}

.node-picker select:focus {
  border-color: var(--anae-border-focus);
}

/* Host shell for Draw / Script / Canvas-Scoped Sweep-to-Halo Aura / Floating Agent Dock */
.canvas-body-shell {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  background: var(--anae-bg-canvas);
}

.canvas-lean-wrap {
  width: 100%;
  height: 100%;
  min-height: 0;
  transform: scale(1);
  transition: transform 0.56s cubic-bezier(0.16, 1, 0.3, 1);
  will-change: transform;
}

.canvas-lean-wrap.gather-lean {
  transform: scale(0.982);
  transition: transform 0.24s cubic-bezier(0.32, 0, 0.2, 1);
}

@media (prefers-reduced-motion: reduce) {
  .canvas-lean-wrap,
  .canvas-lean-wrap.gather-lean {
    transform: none;
    transition: none;
  }
}

.canvas-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: auto;
  background-color: var(--anae-bg-canvas);
  background-image:
    radial-gradient(circle at 18% 22%, var(--anae-ambient-1), transparent 44%),
    radial-gradient(circle at 82% 76%, var(--anae-ambient-2), transparent 46%),
    radial-gradient(circle at 52% 48%, var(--anae-ambient-3), transparent 52%),
    radial-gradient(var(--anae-canvas-dot) 1px, transparent 1px);
  background-size: 100% 100%, 100% 100%, 100% 100%, 22px 22px;
}

.canvas-host {
  display: block;
  position: relative;
  min-width: 100%;
  min-height: 100%;
}

.canvas-surface {
  position: relative;
  min-width: 100%;
  min-height: 100%;
}

.wire-layer {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
}

.wire-rail {
  fill: none;
  stroke: var(--anae-signal-audio);
  stroke-width: 6;
  stroke-opacity: 0.12;
}

.wire-rail.kind-control {
  stroke: var(--anae-signal-control);
}

.wire-rail.kind-event {
  stroke: var(--anae-signal-event);
}

.wire-path {
  fill: none;
  stroke: var(--anae-signal-audio);
  stroke-width: 2;
  stroke-opacity: 0.82;
  transition: stroke-opacity 0.2s ease, stroke-width 0.2s ease;
}

.wire-path.kind-control {
  stroke: var(--anae-signal-control);
}

.wire-path.kind-event {
  stroke: var(--anae-signal-event);
}

.canvas-viewport.playing .wire-path {
  stroke-opacity: 1;
  stroke-width: 2.5;
}

.node-card {
  position: absolute;
  border: 1px solid var(--anae-border-default);
  border-radius: var(--anae-radius-md);
  background: var(--anae-bg-card);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-card);
  backdrop-filter: var(--anae-glass-blur);
  cursor: pointer;
  overflow: visible;
  transition: border-color 0.18s ease, box-shadow 0.22s ease, transform 0.16s ease;
}

.node-card:hover {
  border-color: var(--anae-border-strong);
  transform: translateY(-1px);
}

.node-card.selected {
  border-color: var(--anae-selected-ring);
  box-shadow:
    var(--anae-glass-rim-top),
    0 0 0 1px var(--anae-selected-ring),
    0 0 28px var(--anae-selected-glow),
    var(--anae-shadow-card);
}

.canvas-viewport.agent-active .node-card {
  box-shadow:
    var(--anae-glass-rim-top),
    0 0 22px rgba(168, 85, 247, 0.18),
    var(--anae-shadow-card);
}

.node-accent-bar {
  height: 2.5px;
  margin: 0 12px;
  border-radius: 0 0 4px 4px;
  background: linear-gradient(90deg, var(--anae-signal-audio), var(--anae-signal-audio-end));
  opacity: 0.92;
}

.node-card.accent-control .node-accent-bar {
  background: linear-gradient(90deg, var(--anae-signal-control), var(--anae-signal-control-end));
}

.node-card.accent-event .node-accent-bar {
  background: linear-gradient(90deg, var(--anae-signal-event), var(--anae-signal-event-end));
}

.node-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 13px 6px;
  background: var(--anae-bg-card-header);
  border-bottom: 1px solid var(--anae-border-subtle);
}

.node-label {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--anae-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-ver {
  font-size: 10px;
  font-family: var(--anae-font-mono);
  color: var(--anae-text-muted);
}

.node-subrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 13px 4px;
}

.node-module-id {
  font-size: 10px;
  color: var(--anae-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.output-pill {
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid color-mix(in srgb, var(--anae-accent-play) 55%, transparent);
  background: color-mix(in srgb, var(--anae-accent-play) 14%, transparent);
  color: var(--anae-accent-play);
  font-family: var(--anae-font-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.node-params {
  list-style: none;
  padding: 4px 13px 10px;
  display: grid;
  gap: 3px;
  font-size: 11px;
}

.node-params li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.param-key {
  color: var(--anae-text-secondary);
}

.param-val {
  display: flex;
  align-items: baseline;
  gap: 4px;
  font-family: var(--anae-font-mono);
  font-variant-numeric: tabular-nums;
}

.param-val strong {
  color: var(--anae-text-primary);
  font-weight: 500;
}

.param-val small {
  color: var(--anae-text-muted);
  font-size: 9.5px;
}

.node-port {
  position: absolute;
  left: -6px;
  width: 12px;
  height: 12px;
  border: 2px solid var(--anae-bg-card-solid);
  border-radius: 50%;
  background: var(--anae-signal-audio);
  box-shadow: 0 0 10px color-mix(in srgb, var(--anae-signal-audio) 75%, transparent);
  pointer-events: none;
}

.node-port.out {
  left: auto;
  right: -6px;
}

.node-port.kind-control {
  background: var(--anae-signal-control);
  box-shadow: 0 0 10px color-mix(in srgb, var(--anae-signal-control) 75%, transparent);
}

.node-port.kind-event {
  background: var(--anae-signal-event);
  box-shadow: 0 0 10px color-mix(in srgb, var(--anae-signal-event) 75%, transparent);
}

.canvas-empty-hint {
  position: absolute;
  left: 44px;
  top: 44px;
  font-size: 13px;
  color: var(--anae-text-muted);
}

/* Floating Liquid Glass Agent Command Capsule + Progress Stack (stays pinned inside Canvas) */
.agent-capsule-wrap {
  position: absolute;
  bottom: 14px;
  left: 0;
  right: 0;
  z-index: 35;
  display: flex;
  justify-content: center;
  padding: 0 16px;
  pointer-events: none;
}

.agent-dock-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(636px, 100%);
  pointer-events: none;
}

.agent-dock-stack > * {
  pointer-events: auto;
}

.chat-rise-enter-active,
.chat-rise-leave-active {
  transition: opacity 0.28s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.chat-rise-enter-from,
.chat-rise-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.985);
}

.agent-composer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 26px;
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-bg-topbar);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-elevated);
  backdrop-filter: blur(26px) saturate(180%);
  transition: border-color 0.2s ease, box-shadow 0.25s ease, border-radius 0.2s ease;
}

.agent-composer.has-attachments {
  border-radius: 20px;
  padding: 8px 8px 6px;
}

.agent-composer:focus-within {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 55%, var(--anae-glass-pill-border));
  box-shadow:
    var(--anae-glass-rim-top),
    0 0 0 1px color-mix(in srgb, var(--anae-accent-primary) 28%, transparent),
    var(--anae-shadow-elevated);
}

.pending-attachments-tray {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 4px 4px;
  border-bottom: 1px solid var(--anae-border-subtle);
}

.pending-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 210px;
  padding: 3px 6px 3px 4px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
}

.pending-thumb {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  object-fit: cover;
  flex-shrink: 0;
}

.pending-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  flex-shrink: 0;
}

.pending-att-chip.att-audio .pending-icon {
  background: color-mix(in srgb, var(--anae-signal-audio) 18%, transparent);
  color: var(--anae-signal-audio);
}

.pending-att-chip.att-image .pending-icon {
  background: color-mix(in srgb, var(--anae-signal-control) 18%, transparent);
  color: var(--anae-signal-control);
}

.pending-icon svg {
  width: 14px;
  height: 14px;
}

.pending-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.2;
}

.pending-name {
  font-size: 11px;
  font-weight: 500;
  color: var(--anae-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pending-size {
  font-size: 9.5px;
  font-family: var(--anae-font-mono);
  color: var(--anae-text-muted);
}

.pending-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--anae-text-muted);
  font-size: 13px;
  line-height: 1;
  flex-shrink: 0;
}

.pending-remove:hover {
  background: var(--anae-bg-control-hover);
  color: var(--anae-text-primary);
}

.agent-capsule {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
}

/* Circular Liquid Glass + Attachment Trigger & Popover */
.attach-wrap {
  position: relative;
  flex: 0 0 auto;
}

.attach-plus-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-glass-pill-active);
  color: var(--anae-text-primary);
  box-shadow: var(--anae-glass-rim-top), 0 2px 8px rgba(0, 0, 0, 0.22);
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), border-color 0.16s ease, background-color 0.16s ease;
}

.attach-plus-btn svg {
  width: 15px;
  height: 15px;
  transition: transform 0.22s cubic-bezier(0.2, 0.85, 0.25, 1);
}

.attach-plus-btn:hover {
  border-color: var(--anae-border-strong);
  transform: scale(1.04);
}

.attach-plus-btn.open {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 60%, transparent);
  color: var(--anae-accent-primary);
}

.attach-plus-btn.open svg {
  transform: rotate(45deg);
}

.attach-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 12px);
  min-width: 230px;
  padding: 6px;
  border-radius: var(--anae-radius-md);
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-bg-topbar);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-elevated);
  backdrop-filter: blur(28px) saturate(180%);
  display: flex;
  flex-direction: column;
  gap: 4px;
  z-index: 45;
}

.attach-option {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--anae-radius-sm);
  background: transparent;
  color: var(--anae-text-primary);
  text-align: left;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.attach-option:hover {
  background: var(--anae-bg-control-hover);
  border-color: var(--anae-border-subtle);
}

.attach-opt-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  flex-shrink: 0;
}

.attach-opt-icon.opt-image {
  background: color-mix(in srgb, var(--anae-signal-control) 18%, transparent);
  color: var(--anae-signal-control);
}

.attach-opt-icon.opt-audio {
  background: color-mix(in srgb, var(--anae-signal-audio) 18%, transparent);
  color: var(--anae-signal-audio);
}

.attach-opt-icon svg {
  width: 16px;
  height: 16px;
}

.attach-opt-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.attach-opt-copy strong {
  font-size: 12px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.attach-opt-copy small {
  font-size: 10.5px;
  color: var(--anae-text-muted);
}

.popover-pop-enter-active,
.popover-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.2s cubic-bezier(0.2, 0.85, 0.25, 1);
}

.popover-pop-enter-from,
.popover-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}

.sr-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.capsule-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  font-size: 12.5px;
  outline: none;
}

.capsule-input::placeholder {
  color: var(--anae-text-muted);
}

.capsule-tag {
  padding: 2px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  white-space: nowrap;
}

@media (max-width: 1200px) {
  .node-picker span,
  .breadcrumb-sep,
  .graph-summary,
  .capsule-tag {
    display: none;
  }
}
</style>
