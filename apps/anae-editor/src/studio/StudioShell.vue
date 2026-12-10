<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import CanvasStage, { type CanvasViewMode } from "../canvas/CanvasStage.vue";
import type { ScriptSubView } from "../canvas/ScriptStage.vue";
import type { AuraOrigin } from "../fx/glass/AgentScreenAura.vue";
import LiquidActionButton, {
  type ActionButtonClickPayload,
  type ActionButtonStatus,
} from "../fx/glass/LiquidActionButton.vue";
import LiquidSegmentedTabs, { type SegmentedTabOption } from "../fx/glass/LiquidSegmentedTabs.vue";
import AgentProgressCard, {
  type AgentProgressStep,
  type AgentRunSummaryState,
} from "../panels/AgentProgressCard.vue";
import EventsPanel from "../panels/EventsPanel.vue";
import InspectorPanel from "../panels/InspectorPanel.vue";
import ModuleCatalogPanel from "../panels/ModuleCatalogPanel.vue";
import ReservedPanel from "../panels/ReservedPanel.vue";
import type { AgentAttachment, AgentThoughtItem } from "./agent/types.ts";
import { generateAgentPreviewPython, generateProjectPython } from "./script/soundGraphToPython.ts";
import { useStudio } from "./store/useStudio.ts";

type LeftTab = "modules" | "layers" | "subgraphs" | "samples";
type RightTab = "inspector" | "code" | "agent";
type BottomTab = "events" | "monitor" | "timeline";

const previewPlayer = ref<HTMLAudioElement | null>(null);
const leftTab = ref<LeftTab>("modules");
const rightTab = ref<RightTab>("inspector");
const bottomTab = ref<BottomTab>("events");
const bottomExpanded = ref(true);

// Center stage mode: Liquid Glass Draw / Script switcher
const canvasMode = ref<CanvasViewMode>("draw");
const scriptSubView = ref<ScriptSubView>("generated");

const studio = useStudio(previewPlayer);
const {
  snapshot,
  theme,
  selectedNode,
  selectedDefinition,
  selectedParameters,
  selectedParameter,
  t,
  moduleLabel,
  moduleDefinitionFor,
  toggleLocale,
  toggleTheme,
  selectNode,
  selectParameter,
  setParamInput,
  setAgentPhase,
  createPlainProject,
  openPlainProject,
  openCombinedProject,
  saveProject,
  reopenProject,
  addModule,
  applyParameter,
  commitNodeParameter,
  undoLastCommand,
  previewProject,
  stopPreview,
  exportProject,
} = studio;

/* Pure frontend visual preview choreography:
 * 1) Click ActionButton at (x,y) -> canvas-scoped expanding wave -> breathing canvas halo
 *    + live Agent Thinking reasoning stream + 4-step workflow checklist
 * 2) Step 3 populates Agent's preview Python SDK script (`脚本 -> Agent 代码`)
 * 3) All steps done -> draft-ready (canvas halo stops breathing and holds steady awaiting approval)
 * 4) Human clicks Approve / Discard / Stop -> halo fades away completely (human takes over)
 */
const agentButtonStatus = ref<ActionButtonStatus>("idle");
const agentRunState = ref<AgentRunSummaryState>("idle");
const agentPromptHistory = ref("");
const agentAttachmentsHistory = ref<AgentAttachment[]>([]);
const agentActiveStepIndex = ref(-1);
const agentChatOpen = ref(false);
const agentThinkingSeconds = ref(0);
const agentGeneratedScript = ref("");
const auraOrigin = ref<AuraOrigin | null>(null);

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

const agentSteps = computed<readonly AgentProgressStep[]>(() => {
  const labels = [t("agent.step1"), t("agent.step2"), t("agent.step3"), t("agent.step4")];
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

  const isZh = snapshot.value.locale === "zh-CN";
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

  // Thought 1: Topology + Multimodal Input Analysis
  let detail0: string;
  if (isZh) {
    const parts = [`检查当前工程「${graphName}」（${nodeCount} 个节点）与服务端模块目录。`];
    if (images.length > 0) {
      parts.push(`解析上传图片 ${images.map((i) => i.name).join("、")} 的材质张力与高频瞬态特征。`);
    }
    if (audios.length > 0) {
      parts.push(`提取参考音频 ${audios.map((a) => a.name).join("、")} 的频谱重心与响度包络。`);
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
    title: isZh ? "上下文与多模态感知" : "Context & Multimodal Perception",
    detail: detail0,
    status: statusFor(0),
  });

  // Thought 2: SoundPlan Design
  if (idx >= 1 || completedAll) {
    items.push({
      id: "thought-1",
      title: isZh ? "声学分层与 SoundPlan 规划" : "SoundPlan & Layer Design",
      detail: isZh
        ? "拆分「白噪声滤波空气感层 + 双算子 FM 金属核心层」，通过 LFO 控制调制增益构建呼吸脉冲曲线。"
        : "Splitting texture into filtered white-noise air layer + 2-op FM metallic core, modulated by a 1.4 Hz LFO for breathing pulse.",
      status: statusFor(1),
    });
  }

  // Thought 3: Python SDK Synthesis Authoring
  if (idx >= 2 || completedAll) {
    items.push({
      id: "thought-2",
      title: isZh ? "编写 Python SDK 合成脚本" : "Authoring Python SDK Graph",
      detail: isZh
        ? '调用 graph.add("anae.white-noise") / anae.lowpass / anae.fm / anae.mixer 并连接至 output，可切换顶部「脚本」视图查看完整代码。'
        : 'Constructing graph.add("anae.white-noise"), anae.lowpass, anae.fm, and anae.mixer routed to output; inspect full script in the Script tab.',
      status: statusFor(2),
    });
  }

  // Thought 4: Draft Verification
  if (idx >= 3 || completedAll) {
    items.push({
      id: "thought-3",
      title: isZh ? "草稿试听与峰值安全校验" : "Draft Verification & Headroom Check",
      detail: isZh
        ? "确认主输出增益 ≤ 0.42 避免削波，草稿图与脚本已就绪，光环已静止并交回人工审批。"
        : "Verified output headroom (gain 0.42, no clipping). Draft graph and Python script are ready for human approval.",
      status: statusFor(3),
    });
  }

  return items;
});

const livePythonPreviewSnippet = computed(() =>
  generateProjectPython(snapshot.value.authoritative.graph, snapshot.value.authoritative.modules),
);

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

function openAgentScriptView(): void {
  scriptSubView.value = "agent";
  canvasMode.value = "script";
}

function openGeneratedScriptView(): void {
  scriptSubView.value = "generated";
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
  revokeAttachments(agentAttachmentsHistory.value);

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

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  // Brief unobstructed window so the user clearly sees the Sweep wave & stardust cross the Canvas into the halo
  agentChatOpen.value = reducedMotion;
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

  if (!reducedMotion) {
    auraTimers.push(
      setTimeout(() => {
        agentChatOpen.value = true;
      }, 860),
    );
  }

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 1;
    }, 1350),
  );

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 2;
      agentGeneratedScript.value = generateAgentPreviewPython(
        agentPromptHistory.value,
        agentAttachmentsHistory.value,
        snapshot.value.authoritative.graph,
      );
    }, 2500),
  );

  auraTimers.push(
    setTimeout(() => {
      agentActiveStepIndex.value = 3;
    }, 3700),
  );

  auraTimers.push(
    setTimeout(() => {
      stopThinkingClock();
      agentThinkingSeconds.value = Math.max(0.1, (performance.now() - thinkingStartedAt) / 1000);
      agentActiveStepIndex.value = 4;
      agentRunState.value = "draft-ready";
      agentButtonStatus.value = "success";
      setAgentPhase("draft-ready");
    }, 4900),
  );
}

onBeforeUnmount(() => {
  clearAuraTimers();
  revokeAttachments(agentAttachmentsHistory.value);
});

const leftTabOptions = computed<readonly SegmentedTabOption[]>(() => [
  { id: "modules", label: t("dock.left.modules") },
  { id: "layers", label: t("dock.left.layers") },
  { id: "subgraphs", label: t("dock.left.subgraphs") },
  { id: "samples", label: t("dock.left.samples") },
]);

const rightTabOptions = computed<readonly SegmentedTabOption[]>(() => [
  { id: "inspector", label: t("dock.right.inspector") },
  { id: "code", label: t("dock.right.code") },
  { id: "agent", label: t("dock.right.agent") },
]);

const bottomTabOptions = computed<readonly SegmentedTabOption[]>(() => [
  { id: "events", label: t("dock.bottom.events"), badge: String(snapshot.value.events.length) },
  { id: "monitor", label: t("dock.bottom.monitor") },
  { id: "timeline", label: t("dock.bottom.timeline") },
]);

function onBottomTabSelect(id: string): void {
  bottomTab.value = id as BottomTab;
  bottomExpanded.value = true;
}
</script>

<template>
  <div class="studio-shell">
    <!-- Zone 1: Floating Frosted TopBar -->
    <header class="studio-topbar">
      <div class="topbar-group brand-group">
        <span class="brand-mark" aria-hidden="true"></span>
        <strong class="brand-title">{{ t("app.title") }}</strong>
        <span class="brand-badge">{{ t("app.badge") }}</span>
      </div>

      <div class="topbar-cluster">
        <button id="new-plain" type="button" :disabled="snapshot.ephemeral.busy" @click="createPlainProject">
          {{ t("topbar.newPlain") }}
        </button>
        <button id="open-plain" type="button" :disabled="snapshot.ephemeral.busy" @click="openPlainProject">
          {{ t("topbar.openPlain") }}
        </button>
        <button id="open-combined" type="button" :disabled="snapshot.ephemeral.busy" @click="openCombinedProject">
          {{ t("topbar.openCombined") }}
        </button>
        <span class="topbar-divider" aria-hidden="true"></span>
        <button id="save" type="button" :disabled="snapshot.ephemeral.busy" @click="saveProject">
          {{ t("topbar.save") }}
        </button>
        <button id="reopen" type="button" :disabled="snapshot.ephemeral.busy" @click="reopenProject">
          {{ t("topbar.reopen") }}
        </button>
        <button id="undo" type="button" :disabled="snapshot.ephemeral.busy" @click="undoLastCommand">
          {{ t("topbar.undo") }}
        </button>
      </div>

      <div class="topbar-cluster transport-cluster">
        <button id="preview" type="button" class="btn-play" @click="previewProject">
          <span class="play-icon" aria-hidden="true">▶</span>
          {{ t("topbar.preview") }}
        </button>
        <button id="stop" type="button" @click="stopPreview">
          ■ {{ t("topbar.stop") }}
        </button>
        <button id="export" type="button" :disabled="snapshot.ephemeral.busy" @click="exportProject">
          {{ t("topbar.exportWav") }}
        </button>
      </div>

      <div class="topbar-cluster utility-cluster">
        <button type="button" class="btn-ghost" @click="toggleTheme">
          {{ theme === "dark" ? t("topbar.themeDark") : t("topbar.themeLight") }}
        </button>
        <button type="button" class="btn-ghost" @click="toggleLocale">
          {{ t("topbar.langToggle") }}
        </button>
      </div>
    </header>

    <!-- Middle Workbench: Left Dock / Center Canvas / Right Dock -->
    <div class="studio-main">
      <!-- Zone 2: Left Dock -->
      <aside class="studio-dock dock-left">
        <div class="dock-header">
          <LiquidSegmentedTabs
            :model-value="leftTab"
            :options="leftTabOptions"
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
            @add="addModule"
          />
          <ReservedPanel
            v-else-if="leftTab === 'layers'"
            phase="P3"
            :badge-text="t('placeholder.badge', { phase: 'P3' })"
            :title="t('placeholder.layers.title')"
            :description="t('placeholder.layers.desc')"
          />
          <ReservedPanel
            v-else-if="leftTab === 'subgraphs'"
            phase="P3"
            :badge-text="t('placeholder.badge', { phase: 'P3' })"
            :title="t('placeholder.subgraphs.title')"
            :description="t('placeholder.subgraphs.desc')"
          />
          <ReservedPanel
            v-else
            phase="P3"
            :badge-text="t('placeholder.badge', { phase: 'P3' })"
            :title="t('placeholder.samples.title')"
            :description="t('placeholder.samples.desc')"
          />
        </div>
      </aside>

      <!-- Zone 3: Center Canvas & Script Stage (hosts Canvas-Scoped Aura) -->
      <main class="studio-center">
        <CanvasStage
          :graph="snapshot.authoritative.graph"
          :modules="snapshot.authoritative.modules"
          :selected-node-id="snapshot.ephemeral.selectedNodeId"
          :playing="snapshot.animation.playing"
          :dark="theme === 'dark'"
          :canvas-mode="canvasMode"
          :script-sub-view="scriptSubView"
          :agent-phase="snapshot.animation.agentPhase"
          :aura-origin="auraOrigin"
          :agent-button-status="agentButtonStatus"
          :agent-run-state="agentRunState"
          :agent-prompt-history="agentPromptHistory"
          :agent-attachments-history="agentAttachmentsHistory"
          :agent-thoughts="agentThoughts"
          :agent-thinking-seconds="agentThinkingSeconds"
          :agent-generated-script="agentGeneratedScript"
          :agent-steps="agentSteps"
          :agent-chat-open="agentChatOpen"
          :t="t"
          :module-label="moduleLabel"
          :module-definition-for="moduleDefinitionFor"
          @select-node="selectNode"
          @update:canvas-mode="(mode) => (canvasMode = mode)"
          @update:script-sub-view="(view) => (scriptSubView = view)"
          @trigger-agent-preview="triggerAgentFxPreview"
          @stop-agent-preview="stopAgentFxPreview"
          @approve-agent-preview="approveAgentFxPreview"
          @discard-agent-preview="discardAgentFxPreview"
          @close-agent-chat="agentChatOpen = false"
          @view-agent-script="openAgentScriptView"
        />
      </main>

      <!-- Zone 4: Right Dock -->
      <aside class="studio-dock dock-right">
        <div class="dock-header">
          <LiquidSegmentedTabs
            :model-value="rightTab"
            :options="rightTabOptions"
            aria-label="Right inspector and collaboration panels"
            @update:model-value="(id) => (rightTab = id as RightTab)"
          />
        </div>

        <div class="dock-body">
          <InspectorPanel
            v-if="rightTab === 'inspector'"
            :node="selectedNode"
            :definition="selectedDefinition"
            :parameters="selectedParameters"
            :selected-parameter="selectedParameter"
            :selected-parameter-id="snapshot.ephemeral.selectedParameterId"
            :param-input="snapshot.ephemeral.paramInput"
            :busy="snapshot.ephemeral.busy"
            :dark="theme === 'dark'"
            :t="t"
            :module-label="moduleLabel"
            @select-parameter="selectParameter"
            @update-input="setParamInput"
            @apply="applyParameter"
            @commit-parameter="commitNodeParameter"
          />
          <ReservedPanel
            v-else-if="rightTab === 'code'"
            phase="P4"
            :badge-text="t('placeholder.badge', { phase: 'P4' })"
            :title="t('placeholder.code.title')"
            :description="t('placeholder.code.desc')"
            :preview-tabs="[
              t('placeholder.code.tabGenerated'),
              t('placeholder.code.tabUser'),
              t('placeholder.code.tabAgent'),
            ]"
          >
            <div class="code-mini-preview">
              <pre class="code-mini-pre"><code>{{ livePythonPreviewSnippet }}</code></pre>
              <button type="button" class="open-script-btn" @click="openGeneratedScriptView">
                {{ t("script.openInStage") }}
              </button>
            </div>
          </ReservedPanel>
          <ReservedPanel
            v-else
            phase="P4"
            :badge-text="t('placeholder.badge', { phase: 'P4' })"
            :title="t('placeholder.agent.title')"
            :description="t('placeholder.agent.desc')"
          >
            <div class="agent-fx-demo">
              <p class="agent-fx-note">{{ t("agent.previewHint") }}</p>
              <AgentProgressCard
                v-if="agentRunState !== 'idle'"
                compact
                :prompt="agentPromptHistory"
                :attachments="agentAttachmentsHistory"
                :thoughts="agentThoughts"
                :thinking-seconds="agentThinkingSeconds"
                :has-agent-script="agentGeneratedScript.length > 0"
                :run-state="agentRunState"
                :steps="agentSteps"
                :t="t"
                @stop="stopAgentFxPreview"
                @approve="approveAgentFxPreview"
                @discard="discardAgentFxPreview"
                @close="agentRunState = 'idle'"
                @view-agent-script="openAgentScriptView"
              />
              <LiquidActionButton
                :label="t('agent.send')"
                :pending-label="t('agent.working')"
                :success-label="t('agent.ready')"
                :status="agentButtonStatus"
                @click="(origin) => triggerAgentFxPreview({ origin })"
              />
            </div>
          </ReservedPanel>
        </div>
      </aside>
    </div>

    <!-- Zone 5: Collapsible Bottom Dock -->
    <section class="studio-bottom-dock" :class="{ collapsed: !bottomExpanded }">
      <div class="bottom-dock-bar">
        <LiquidSegmentedTabs
          :model-value="bottomTab"
          :options="bottomTabOptions"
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
          :events="snapshot.events"
          :cursor="snapshot.cursor"
          :t="t"
        />
        <ReservedPanel
          v-else-if="bottomTab === 'monitor'"
          phase="P2"
          :badge-text="t('placeholder.badge', { phase: 'P2' })"
          :title="t('placeholder.monitor.title')"
          :description="t('placeholder.monitor.desc')"
        />
        <ReservedPanel
          v-else
          phase="P3"
          :badge-text="t('placeholder.badge', { phase: 'P3' })"
          :title="t('placeholder.timeline.title')"
          :description="t('placeholder.timeline.desc')"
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
      <span v-if="snapshot.ephemeral.error" id="error" class="status-error">
        {{ snapshot.ephemeral.error }}
      </span>
      <span v-else id="error" class="status-error-empty"></span>
    </footer>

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

/* Zone 1: TopBar */
.studio-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: var(--anae-topbar-height);
  padding: 6px 14px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-topbar);
  box-shadow: var(--anae-glass-rim-subtle);
  backdrop-filter: var(--anae-glass-blur);
  flex: 0 0 auto;
  overflow-x: auto;
}

.topbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.brand-mark {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    var(--anae-signal-audio),
    var(--anae-signal-control),
    var(--anae-signal-event),
    var(--anae-signal-audio)
  );
  box-shadow: 0 0 12px rgba(50, 145, 255, 0.65);
}

.brand-title {
  font-family: var(--anae-font-display);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.brand-badge {
  padding: 2px 8px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 10px;
}

.topbar-cluster {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.18);
  flex-shrink: 0;
}

.topbar-divider {
  width: 1px;
  height: 14px;
  margin: 0 3px;
  background: var(--anae-border-subtle);
}

.studio-topbar button {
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
  white-space: nowrap;
  transition: color 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.studio-topbar button:hover:not(:disabled) {
  color: var(--anae-text-primary);
  background: var(--anae-bg-control-hover);
  border-color: var(--anae-border-subtle);
  box-shadow: var(--anae-glass-rim-subtle);
}

.studio-topbar .btn-play {
  border-color: color-mix(in srgb, var(--anae-accent-play) 65%, transparent);
  background: linear-gradient(180deg, var(--anae-accent-play-hover) 0%, var(--anae-accent-play) 100%);
  color: var(--anae-text-inverse);
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 14px rgba(48, 209, 88, 0.28);
}

.studio-topbar .btn-play:hover:not(:disabled) {
  color: var(--anae-text-inverse);
  background: var(--anae-accent-play-hover);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 6px 20px rgba(48, 209, 88, 0.38);
}

.play-icon {
  font-size: 10px;
}

/* Middle 3-column workbench */
.studio-main {
  display: grid;
  grid-template-columns: var(--anae-left-dock-width) minmax(0, 1fr) var(--anae-right-dock-width);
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

.dock-right {
  border-left: 1px solid var(--anae-border-subtle);
}

.dock-header {
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  flex: 0 0 auto;
}

.dock-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 12px;
  overflow: hidden;
}

.code-mini-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  margin-top: 6px;
}

.code-mini-pre {
  margin: 0;
  max-height: 220px;
  padding: 10px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  color: var(--anae-text-secondary);
  font-family: var(--anae-font-mono);
  font-size: 10.5px;
  line-height: 1.55;
  overflow: auto;
  text-align: left;
}

.open-script-btn {
  align-self: flex-start;
  padding: 6px 12px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid color-mix(in srgb, var(--anae-accent-primary) 50%, transparent);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
  font-size: 11.5px;
  font-weight: 600;
}

.open-script-btn:hover {
  background: color-mix(in srgb, var(--anae-accent-primary) 24%, transparent);
}

.agent-fx-demo {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--anae-border-subtle);
}

.agent-fx-note {
  font-size: 11px;
  line-height: 1.5;
  color: var(--anae-text-muted);
}

/* Zone 5: Bottom Dock */
.studio-bottom-dock {
  display: flex;
  flex-direction: column;
  height: var(--anae-bottom-dock-height);
  border-top: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel);
  backdrop-filter: var(--anae-glass-blur);
  flex: 0 0 auto;
}

.studio-bottom-dock.collapsed {
  height: auto;
}

.bottom-dock-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  flex: 0 0 auto;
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
  padding: 10px 14px;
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

@media (max-width: 1280px) {
  .studio-topbar {
    gap: 6px;
    padding: 6px 10px;
  }

  .studio-topbar button {
    padding: 4px 8px;
    font-size: 11.5px;
  }

  .brand-badge {
    display: none;
  }
}

@media (max-width: 1080px) {
  .studio-main {
    grid-template-columns: 224px minmax(0, 1fr) 280px;
  }
}
</style>
