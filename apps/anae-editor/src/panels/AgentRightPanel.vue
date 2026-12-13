<script setup lang="ts">
/**
 * Right dock: the existing Agent chat surface, now backed by real model runs.
 *
 * The layout, bubbles and thinking accordion are the M2.5 design; what changed
 * is the data. Every line shown here comes from a real agent event or from a
 * saved conversation on the backend, and the panel says "unknown" rather than
 * inventing token counts or reasoning.
 */
import { computed, nextTick, ref, watch } from "vue";
import LiquidGlassTabs, { type LiquidGlassTabOption } from "../fx/glass/LiquidGlassTabs.vue";
import type { MessageKey } from "../i18n/index.ts";
import { agentErrorKey } from "../studio/agent/error-keys.ts";
import {
  elapsedSeconds,
  formatUsage,
  shouldAutoScroll,
  type AgentTurn,
} from "../studio/agent/chat-model.ts";
import { formatAttachmentSize, type AgentAttachment } from "../studio/agent/types.ts";
import type { AgentChat } from "../studio/agent/useAgentChat.ts";
import ModelSettingsPanel from "./ModelSettingsPanel.vue";

export type RightAgentTab = "thinking" | "model";

const props = defineProps<{
  activeTab: RightAgentTab;
  dark: boolean;
  maxTabWidth?: number;
  agent: AgentChat;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "update:activeTab", tab: RightAgentTab): void;
}>();

const scrollBox = ref<HTMLElement | null>(null);
const nearBottom = ref(true);

const tabOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "thinking", label: props.t("dock.right.thinking") },
  { id: "model", label: props.t("dock.right.model") },
]);

const working = computed(() => props.agent.working.value);

const run = computed(() => props.agent.run.value);
const turns = computed<readonly AgentTurn[]>(() => props.agent.turns.value);
const mode = computed(() => props.agent.mode.value);
const settingsReady = computed(() => props.agent.settings.value !== null);
const configured = computed(() => props.agent.configured.value);

const pendingPrompt = computed(() => {
  if (!working.value) return "";
  return props.agent.lastSend.value?.text ?? "";
});

const pendingAttachments = computed<readonly AgentAttachment[]>(() => {
  if (!working.value) return [];
  return props.agent.lastSend.value?.attachments ?? [];
});

const streamingText = computed(() => (working.value ? run.value.text : ""));
const streamingReasoning = computed(() => (working.value ? run.value.reasoning : ""));

const errorText = computed(() => {
  const error = props.agent.agentError.value;
  if (error === null) return null;
  const key = agentErrorKey(error.code);
  return key === null ? error.message : props.t(key);
});

const thinkingSeconds = computed(() => elapsedSeconds(run.value));

const elapsedLabel = computed(() => thinkingSeconds.value.toFixed(1));

function statusLabel(turn: AgentTurn): string | null {
  if (turn.status === "cancelled") return props.t("agent.turnCancelled");
  if (turn.status === "failed") return props.t("agent.turnFailed");
  return null;
}

function turnUsage(turn: AgentTurn): string | null {
  return formatUsage(turn.usage);
}

function onScroll(): void {
  const element = scrollBox.value;
  if (element === null) return;
  nearBottom.value = shouldAutoScroll({
    scrollTop: element.scrollTop,
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  });
}

function scrollToBottom(behavior: ScrollBehavior = "auto"): void {
  const element = scrollBox.value;
  if (element === null) return;
  element.scrollTo({ top: element.scrollHeight, behavior });
  nearBottom.value = true;
}

watch(
  () => [turns.value.length, turns.value[turns.value.length - 1]?.reply.length ?? 0,
         streamingText.value.length, streamingReasoning.value.length,
         working.value, props.activeTab] as const,
  async () => {
    if (props.activeTab !== "thinking") return;
    if (!nearBottom.value) return;
    await nextTick();
    scrollToBottom(working.value ? "auto" : "smooth");
  },
);

async function newConversation(): Promise<void> {
  await props.agent.newConversation();
  nearBottom.value = true;
  await nextTick();
  scrollToBottom("auto");
}

function openModelTab(): void {
  emit("update:activeTab", "model");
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
      <button
        v-if="activeTab === 'thinking'"
        type="button"
        class="new-chat-btn"
        :aria-label="t('agent.newConversation')"
        :disabled="working"
        @click="newConversation"
      >
        ＋
      </button>
    </div>

    <div class="dock-body">
      <div v-if="activeTab === 'thinking'" ref="scrollBox" class="thinking-stream" @scroll="onScroll">
        <div v-if="mode === 'manual'" class="manual-banner">{{ t("agent.manualNotice") }}</div>

        <div v-if="!configured && settingsReady" class="config-banner" role="status">
          <strong>{{ t("agent.notConfiguredTitle") }}</strong>
          <p>{{ t("agent.notConfiguredHint") }}</p>
          <button type="button" class="mini-btn" @click="openModelTab">{{ t("agent.openModelSettings") }}</button>
        </div>

        <div v-for="turn in turns" :key="turn.id" class="chat-turn">
          <div class="user-row">
            <div class="user-bubble">
              <div v-if="turn.attachments.length > 0" class="turn-attachments">
                <span v-for="item in turn.attachments" :key="`${turn.id}-${item.name}`" class="turn-att-chip">
                  {{ item.kind === "image" ? "🖼" : "♪" }} {{ item.name }}
                </span>
              </div>
              <span>{{ turn.prompt }}</span>
            </div>
          </div>
          <div v-if="turn.reply || turn.status !== 'pending'" class="assistant-row">
            <div class="assistant-bubble" :class="`turn-${turn.status}`">
              <details v-if="turn.reasoning" class="reasoning-box">
                <summary class="reasoning-summary">
                  <span class="reasoning-title">{{ t("agent.reasoningTitle") }}</span>
                  <span class="reasoning-hint">{{ t("agent.reasoningHint") }}</span>
                </summary>
                <div class="reasoning-text">{{ turn.reasoning }}</div>
              </details>
              <div v-if="turn.reply" class="assistant-text">{{ turn.reply }}</div>
              <div v-else class="assistant-empty">{{ t("agent.emptyReply") }}</div>
              <div class="assistant-meta">
                <span v-if="statusLabel(turn)" class="meta-warn">{{ statusLabel(turn) }}</span>
                <span v-if="turn.model" class="meta-item">{{ turn.model }}</span>
                <span v-if="turnUsage(turn)" class="meta-item">{{ turnUsage(turn) }}</span>
              </div>
              <div v-if="turn.error" class="turn-error">{{ turn.error.message }}</div>
            </div>
          </div>
        </div>

        <div v-if="working" class="chat-turn active-turn">
          <div class="user-row">
            <div class="user-bubble">
              <div v-if="pendingAttachments.length > 0" class="turn-attachments">
                <span v-for="item in pendingAttachments" :key="item.id" class="turn-att-chip">
                  <img v-if="item.previewUrl" :src="item.previewUrl" :alt="item.name" class="att-thumb" />
                  <span v-else>{{ item.kind === "image" ? "🖼" : "♪" }}</span>
                  {{ item.name }}
                  <small>{{ formatAttachmentSize(item.sizeBytes) }}</small>
                </span>
              </div>
              <span v-if="pendingPrompt">{{ pendingPrompt }}</span>
            </div>
          </div>
          <div class="assistant-row">
            <div class="assistant-bubble streaming">
              <details v-if="streamingReasoning" class="reasoning-box active">
                <summary class="reasoning-summary">
                  <span class="reasoning-title">{{ t(streamingText ? "agent.reasoningTitle" : "agent.reasoningActive") }}</span>
                </summary>
                <div class="reasoning-text">{{ streamingReasoning }}</div>
              </details>
              <div v-if="streamingText || !streamingReasoning" class="assistant-text">
                <template v-if="streamingText">{{ streamingText }}</template>
                <span v-else class="thinking-placeholder">{{ t("agent.waitingFirstToken") }}</span>
                <span v-if="streamingText" class="stream-cursor" aria-hidden="true"></span>
              </div>
              <div class="assistant-meta">
                <span class="meta-item">{{ run.model ?? "—" }}</span>
                <span class="meta-item">{{ elapsedLabel }}s</span>
                <button v-if="run.runId !== null" type="button" class="mini-btn stop-run" @click="agent.cancel">{{ t("agent.stop") }}</button>
              </div>
            </div>
          </div>
        </div>

        <div v-if="!working && errorText" class="error-banner" role="alert">{{ errorText }}</div>

        <div v-if="!working && turns.length === 0 && mode !== 'manual'" class="agent-empty">
          <span class="empty-orb" aria-hidden="true"></span>
          <strong>{{ t("agent.emptyTitle") }}</strong>
          <p>{{ t("agent.emptyHint") }}</p>
        </div>

        <button
          v-if="!nearBottom && (working || turns.length > 0)"
          type="button"
          class="scroll-bottom-btn"
          @click="scrollToBottom('smooth')"
        >
          ↓ {{ t("agent.scrollToBottom") }}
        </button>
      </div>

      <div v-else class="model-scroll">
        <ModelSettingsPanel :agent="agent" :t="t" />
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
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  flex: 0 0 auto;
  overflow: visible;
}

.new-chat-btn {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 13px;
  line-height: 1;
}

.new-chat-btn:hover:not(:disabled) {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

.new-chat-btn:disabled {
  opacity: 0.45;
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

.config-banner {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px dashed color-mix(in srgb, var(--anae-accent-primary) 45%, transparent);
  background: var(--anae-accent-primary-soft);
}

.config-banner strong {
  font-size: 12px;
  color: var(--anae-text-primary);
}

.config-banner p {
  font-size: 11px;
  line-height: 1.5;
  color: var(--anae-text-secondary);
}

.config-banner .mini-btn {
  align-self: flex-start;
}

.chat-turn {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.user-row {
  display: flex;
  justify-content: flex-end;
}

.user-bubble {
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
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.turn-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.turn-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--anae-bg-well);
  font-size: 10px;
  color: var(--anae-text-secondary);
}

.att-thumb {
  width: 18px;
  height: 18px;
  border-radius: 3px;
  object-fit: cover;
}

.assistant-row {
  display: flex;
}

.assistant-bubble {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 8px 11px;
  border-radius: 12px 12px 12px 4px;
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-card);
  color: var(--anae-text-primary);
  font-size: 11.5px;
  line-height: 1.55;
}

.assistant-bubble.turn-cancelled {
  border-color: rgba(255, 159, 10, 0.35);
}

.assistant-bubble.turn-failed {
  border-color: rgba(255, 69, 58, 0.4);
}

.assistant-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.reasoning-box {
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: color-mix(in srgb, var(--anae-bg-well) 82%, transparent);
  overflow: hidden;
}

.reasoning-box.active {
  border-color: color-mix(in srgb, var(--anae-signal-control) 36%, var(--anae-border-subtle));
}

.reasoning-summary {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 9px;
  cursor: pointer;
  color: var(--anae-text-secondary);
  font-size: 10.5px;
  list-style: none;
}

.reasoning-summary::-webkit-details-marker {
  display: none;
}

.reasoning-title {
  font-weight: 600;
  color: var(--anae-text-primary);
}

.reasoning-hint {
  font-size: 9.5px;
  color: var(--anae-text-muted);
}

.reasoning-text {
  max-height: 220px;
  overflow-y: auto;
  padding: 0 9px 7px;
  border-top: 1px solid var(--anae-border-subtle);
  color: var(--anae-text-muted);
  font-size: 10.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.assistant-empty {
  color: var(--anae-text-muted);
  font-style: italic;
}

.thinking-placeholder {
  color: var(--anae-text-muted);
}

.stream-cursor {
  display: inline-block;
  width: 5px;
  height: 11px;
  margin-left: 3px;
  vertical-align: -1px;
  border-radius: 1px;
  background: var(--anae-accent-primary);
  animation: cursor-blink 0.9s steps(2, start) infinite;
}

.assistant-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  color: var(--anae-text-muted);
}

.meta-warn {
  color: var(--anae-accent-warning, #ff9f0a);
  font-weight: 600;
}

.turn-error {
  font-size: 10.5px;
  color: var(--anae-accent-danger);
}

.error-banner {
  padding: 8px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid rgba(255, 69, 58, 0.4);
  background: rgba(255, 69, 58, 0.08);
  color: var(--anae-text-secondary);
  font-size: 11px;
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

.scroll-bottom-btn {
  position: sticky;
  bottom: 4px;
  align-self: center;
  padding: 4px 12px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-topbar);
  color: var(--anae-text-secondary);
  font-size: 10.5px;
  box-shadow: var(--anae-shadow-card);
}

.mini-btn {
  padding: 4px 10px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 10.5px;
}

.stop-run { margin-inline-start: auto; }
.mini-btn:hover {
  color: var(--anae-text-primary);
}

@keyframes cursor-blink {
  to {
    opacity: 0;
  }
}
</style>
