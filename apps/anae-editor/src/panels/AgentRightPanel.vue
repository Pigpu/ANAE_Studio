<script setup lang="ts">
import { computed, ref } from "vue";
import LiquidGlassTabs, { type LiquidGlassTabOption } from "../fx/glass/LiquidGlassTabs.vue";
import type { MessageKey } from "../i18n/index.ts";
import {
  formatAttachmentSize,
  type AgentAttachment,
  type AgentHistoryEntry,
  type AgentModelSettings,
  type AgentThoughtItem,
} from "../studio/agent/types.ts";
import AgentProgressCard, {
  type AgentProgressStep,
  type AgentRunSummaryState,
} from "./AgentProgressCard.vue";
import ModelSettingsPanel from "./ModelSettingsPanel.vue";

export type RightAgentTab = "thinking" | "model";

const props = defineProps<{
  activeTab: RightAgentTab;
  dark: boolean;
  maxTabWidth?: number;
  settings: AgentModelSettings;
  history: readonly AgentHistoryEntry[];
  prompt: string;
  attachments: readonly AgentAttachment[];
  thoughts: readonly AgentThoughtItem[];
  thinkingSeconds: number;
  hasAgentScript: boolean;
  runState: AgentRunSummaryState;
  steps: readonly AgentProgressStep[];
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "update:activeTab", tab: RightAgentTab): void;
  (e: "update-settings", patch: Partial<AgentModelSettings>): void;
  (e: "stop"): void;
  (e: "approve"): void;
  (e: "discard"): void;
  (e: "clear"): void;
  (e: "view-agent-script"): void;
}>();

const expandedHistory = ref<Record<string, boolean>>({});

const tabOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "thinking", label: props.t("dock.right.thinking") },
  { id: "model", label: props.t("dock.right.model") },
]);

function toggleHistoryThoughts(id: string): void {
  expandedHistory.value[id] = !expandedHistory.value[id];
}
</script>

<template>
  <aside class="studio-dock dock-right">
    <div class="dock-header">
      <LiquidGlassTabs
        compact
        :model-value="activeTab"
        :options="tabOptions"
        :dark="dark"
        :surface-hex="dark ? '#13151b' : '#f1f3f8'"
        :max-width="maxTabWidth"
        aria-label="Agent workspace panels"
        @update:model-value="(id) => emit('update:activeTab', id as RightAgentTab)"
      />
    </div>

    <div class="dock-body">
      <!-- Tab 1: Thinking Process & Chat History -->
      <div v-if="activeTab === 'thinking'" class="thinking-stream">
        <div v-if="settings.mode === 'manual'" class="manual-banner">
          {{ t("agent.manualNotice") }}
        </div>

        <!-- Prior turns history -->
        <div v-for="entry in history" :key="entry.id" class="history-turn">
          <div class="history-user">
            <div class="history-bubble">
              <div v-if="entry.attachments.length > 0" class="history-atts">
                <span v-for="att in entry.attachments" :key="att.id" class="history-att-chip">
                  <img v-if="att.kind === 'image' && att.previewUrl" :src="att.previewUrl" :alt="att.name" class="h-thumb" />
                  <span class="h-att-name">{{ att.name }}</span>
                  <small>{{ formatAttachmentSize(att.sizeBytes) }}</small>
                </span>
              </div>
              <span>{{ entry.prompt }}</span>
            </div>
          </div>

          <div class="history-reply">
            <button
              type="button"
              class="history-think-toggle"
              @click="toggleHistoryThoughts(entry.id)"
            >
              <span>{{ t("agent.thinkingTitleDone") }} · {{ entry.elapsedSeconds.toFixed(1) }}s</span>
              <span>{{ expandedHistory[entry.id] ? "▴" : "▾" }}</span>
            </button>

            <div v-if="expandedHistory[entry.id]" class="history-thoughts">
              <p v-for="th in entry.thoughts" :key="th.id">
                <strong>{{ th.title }}：</strong>{{ th.detail }}
              </p>
            </div>

            <div class="history-status">{{ entry.statusLabel }}</div>
          </div>
        </div>

        <!-- Current active / pending turn -->
        <AgentProgressCard
          v-if="runState !== 'idle'"
          compact
          :prompt="prompt"
          :attachments="attachments"
          :thoughts="thoughts"
          :thinking-seconds="thinkingSeconds"
          :has-agent-script="hasAgentScript"
          :run-state="runState"
          :steps="steps"
          :t="t"
          @stop="emit('stop')"
          @approve="emit('approve')"
          @discard="emit('discard')"
          @close="emit('clear')"
          @view-agent-script="emit('view-agent-script')"
        />

        <!-- Clean empty state -->
        <div v-if="runState === 'idle' && history.length === 0 && settings.mode !== 'manual'" class="agent-empty">
          <span class="empty-orb" aria-hidden="true"></span>
          <strong>{{ t("agent.emptyTitle") }}</strong>
          <p>{{ t("agent.emptyHint") }}</p>
        </div>
      </div>

      <!-- Tab 2: Model Mode & Provider / API Key Settings -->
      <div v-else class="model-scroll">
        <ModelSettingsPanel
          :settings="settings"
          :t="t"
          @update="(patch) => emit('update-settings', patch)"
        />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.studio-dock {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--anae-bg-panel);
  backdrop-filter: var(--anae-glass-blur);
  overflow: hidden;
  border-left: 1px solid var(--anae-border-subtle);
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

.thinking-stream,
.model-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.manual-banner {
  padding: 10px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 11.5px;
  line-height: 1.5;
}

.agent-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  margin: auto 0;
  padding: 24px 16px;
  border-radius: var(--anae-radius-md);
  border: 1px dashed var(--anae-border-default);
  background: var(--anae-bg-panel-alt);
}

.empty-orb {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: conic-gradient(from 0deg, #38bdf8, #818cf8, #f472b6, #38bdf8);
  opacity: 0.78;
  box-shadow: 0 0 18px rgba(99, 102, 241, 0.35);
}

.agent-empty strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.agent-empty p {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--anae-text-muted);
}

.history-turn {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--anae-border-subtle);
}

.history-user {
  display: flex;
  justify-content: flex-end;
}

.history-bubble {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 92%;
  padding: 6px 10px;
  border-radius: 12px 12px 4px 12px;
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control-hover);
  color: var(--anae-text-primary);
  font-size: 11.5px;
  line-height: 1.45;
}

.history-atts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.history-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--anae-bg-well);
  font-size: 10px;
  color: var(--anae-text-secondary);
}

.h-thumb {
  width: 16px;
  height: 16px;
  border-radius: 3px;
  object-fit: cover;
}

.h-att-name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-reply {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-card);
  font-size: 11px;
}

.history-think-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--anae-text-secondary);
  font-size: 11px;
  font-weight: 500;
}

.history-thoughts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 5px;
  border-top: 1px solid var(--anae-border-subtle);
  color: var(--anae-text-muted);
  line-height: 1.45;
}

.history-thoughts strong {
  color: var(--anae-text-secondary);
}

.history-status {
  font-size: 10.5px;
  color: var(--anae-text-muted);
}
</style>
