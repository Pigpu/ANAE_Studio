<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { MessageKey } from "../i18n/index.ts";
import {
  formatAttachmentSize,
  type AgentAttachment,
  type AgentThoughtItem,
} from "../studio/agent/types.ts";

export type AgentStepStatus = "pending" | "in_progress" | "done";

export interface AgentProgressStep {
  readonly id: string;
  readonly label: string;
  readonly status: AgentStepStatus;
}

export type AgentRunSummaryState =
  | "idle"
  | "working"
  | "draft-ready"
  | "approved"
  | "discarded"
  | "cancelled";

const props = withDefaults(
  defineProps<{
    prompt: string;
    attachments?: readonly AgentAttachment[];
    thoughts?: readonly AgentThoughtItem[];
    thinkingSeconds?: number;
    hasAgentScript?: boolean;
    runState: AgentRunSummaryState;
    steps: readonly AgentProgressStep[];
    compact?: boolean;
    t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
  }>(),
  {
    attachments: () => [],
    thoughts: () => [],
    thinkingSeconds: 0,
    hasAgentScript: false,
    compact: false,
  },
);

const emit = defineEmits<{
  (e: "stop"): void;
  (e: "approve"): void;
  (e: "discard"): void;
  (e: "close"): void;
  (e: "view-agent-script"): void;
}>();

const thinkingExpanded = ref(true);

watch(
  () => props.runState,
  (next, prev) => {
    if (next === "working" && prev !== "working") {
      thinkingExpanded.value = true;
    }
  },
);

const elapsedLabel = computed(() =>
  props.t("agent.thinkingElapsed", { seconds: props.thinkingSeconds.toFixed(1) }),
);
</script>

<template>
  <div class="agent-chat-card" :class="[`run-${runState}`, { compact }]">
    <div class="chat-top">
      <div class="status-pill">
        <span class="status-orb" :class="`orb-${runState}`"></span>
        <span class="status-text">
          {{
            runState === "working"
              ? t("agent.stateWorking")
              : runState === "draft-ready"
                ? t("agent.stateDraftReady")
                : runState === "approved"
                  ? t("agent.stateApproved")
                  : runState === "discarded"
                    ? t("agent.stateDiscarded")
                    : t("agent.stateCancelled")
          }}
        </span>
      </div>

      <div class="chat-top-actions">
        <button
          v-if="hasAgentScript"
          type="button"
          class="mini-btn script-jump"
          @click="emit('view-agent-script')"
        >
          {{ t("agent.viewAgentScript") }} →
        </button>
        <button
          v-if="runState === 'working'"
          type="button"
          class="mini-btn danger"
          @click="emit('stop')"
        >
          ■ {{ t("agent.stop") }}
        </button>
        <button
          v-if="runState !== 'working'"
          type="button"
          class="mini-btn ghost"
          @click="emit('close')"
        >
          {{ t("agent.closeChat") }}
        </button>
      </div>
    </div>

    <div v-if="prompt || attachments.length > 0" class="user-turn">
      <div class="user-bubble">
        <div v-if="attachments.length > 0" class="turn-attachments">
          <span
            v-for="item in attachments"
            :key="item.id"
            class="turn-att-chip"
            :class="`att-${item.kind}`"
          >
            <img
              v-if="item.kind === 'image' && item.previewUrl"
              :src="item.previewUrl"
              :alt="item.name"
              class="att-thumb"
            />
            <span v-else class="att-icon" aria-hidden="true">
              <svg v-if="item.kind === 'image'" viewBox="0 0 16 16" fill="none">
                <rect x="2" y="3" width="12" height="10" rx="2" stroke="currentColor" stroke-width="1.3" />
                <circle cx="6" cy="6.6" r="1.1" fill="currentColor" />
                <path d="M3.5 11.5 6.8 8.3 9.4 10.6 11.2 9 13 11.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg v-else viewBox="0 0 16 16" fill="none">
                <path d="M3 9.5v-3M5.5 12V4M8 10.5v-5M10.5 13V3M13 9.5v-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
              </svg>
            </span>
            <span class="att-name">{{ item.name }}</span>
            <span class="att-size">{{ formatAttachmentSize(item.sizeBytes) }}</span>
          </span>
        </div>
        <span v-if="prompt" class="user-text">{{ prompt }}</span>
      </div>
    </div>

    <!-- Collapsible Agent Thinking / Reasoning Stream -->
    <section v-if="thoughts.length > 0" class="thinking-box" :class="{ active: runState === 'working' }">
      <button
        type="button"
        class="thinking-header"
        :aria-expanded="thinkingExpanded"
        :aria-label="t('agent.thinkingToggle')"
        @click="thinkingExpanded = !thinkingExpanded"
      >
        <span class="thinking-left">
          <span class="thinking-spark" :class="{ pulsing: runState === 'working' }" aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="none">
              <path
                d="M8 1.8 9.6 6.4 14.2 8 9.6 9.6 8 14.2 6.4 9.6 1.8 8 6.4 6.4 8 1.8Z"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linejoin="round"
              />
            </svg>
          </span>
          <span class="thinking-title">
            {{ runState === "working" ? t("agent.thinkingTitleActive") : t("agent.thinkingTitleDone") }}
          </span>
          <span class="thinking-time">{{ elapsedLabel }}</span>
        </span>
        <span class="thinking-chevron" :class="{ open: thinkingExpanded }" aria-hidden="true">▾</span>
      </button>

      <div v-if="thinkingExpanded" class="thinking-body">
        <div
          v-for="item in thoughts"
          :key="item.id"
          class="thought-item"
          :class="`thought-${item.status}`"
        >
          <span class="thought-rail-dot" aria-hidden="true"></span>
          <div class="thought-copy">
            <strong class="thought-title">{{ item.title }}</strong>
            <p class="thought-detail">
              {{ item.detail }}<span v-if="item.status === 'thinking' && runState === 'working'" class="think-cursor" aria-hidden="true"></span>
            </p>
          </div>
        </div>
      </div>
    </section>

    <ol class="step-list">
      <li
        v-for="step in steps"
        :key="step.id"
        class="step-row"
        :class="`step-${step.status}`"
      >
        <span class="step-icon" aria-hidden="true">
          <svg v-if="step.status === 'done'" viewBox="0 0 16 16" fill="none">
            <path
              d="M3.5 8.5 6.5 11.4 12.5 4.8"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <svg v-else-if="step.status === 'in_progress'" class="spin" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.8" />
            <path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <span v-else class="dot-pending"></span>
        </span>
        <span class="step-label">{{ step.label }}</span>
      </li>
    </ol>

    <div v-if="runState === 'draft-ready'" class="approval-bar">
      <button type="button" class="approve-btn" @click="emit('approve')">
        ✓ {{ t("agent.approve") }}
      </button>
      <button type="button" class="discard-btn" @click="emit('discard')">
        {{ t("agent.discard") }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.agent-chat-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
  width: 100%;
  padding: 13px 15px;
  border-radius: var(--anae-radius-lg);
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-bg-topbar);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-elevated);
  backdrop-filter: blur(28px) saturate(180%);
}

.agent-chat-card.compact {
  padding: 12px;
  box-shadow: var(--anae-glass-rim-top), var(--anae-shadow-card);
}

.agent-chat-card.compact .chat-top {
  flex-wrap: wrap;
  row-gap: 6px;
}

.agent-chat-card.compact .thinking-body {
  max-height: 180px;
}

.chat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.status-orb {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--anae-text-muted);
}

.status-orb.orb-working {
  background: conic-gradient(from 0deg, #60a5fa, #c084fc, #f472b6, #60a5fa);
  box-shadow: 0 0 12px rgba(168, 85, 247, 0.8);
  animation: orb-pulse 1.6s ease-in-out infinite;
}

.status-orb.orb-draft-ready {
  background: var(--anae-accent-primary);
  box-shadow: 0 0 10px rgba(50, 145, 255, 0.75);
}

.status-orb.orb-approved {
  background: var(--anae-accent-play);
}

.status-text {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--anae-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-top-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.mini-btn {
  padding: 3px 9px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
}

.mini-btn:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

.mini-btn.script-jump {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 42%, transparent);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
}

.mini-btn.danger {
  border-color: rgba(255, 69, 58, 0.42);
  background: rgba(255, 69, 58, 0.14);
  color: var(--anae-accent-danger);
}

.user-turn {
  display: flex;
  justify-content: flex-end;
}

.user-bubble {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 90%;
  padding: 7px 11px;
  border-radius: 13px 13px 4px 13px;
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control-hover);
  color: var(--anae-text-primary);
  font-size: 12px;
  line-height: 1.45;
}

.turn-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.turn-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 220px;
  padding: 3px 8px 3px 4px;
  border-radius: var(--anae-radius-xs);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-well);
  font-size: 10.5px;
}

.att-thumb {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
}

.att-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  flex-shrink: 0;
}

.turn-att-chip.att-audio .att-icon {
  background: color-mix(in srgb, var(--anae-signal-audio) 18%, transparent);
  color: var(--anae-signal-audio);
}

.turn-att-chip.att-image .att-icon {
  background: color-mix(in srgb, var(--anae-signal-control) 18%, transparent);
  color: var(--anae-signal-control);
}

.att-icon svg {
  width: 13px;
  height: 13px;
}

.att-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--anae-text-primary);
  font-weight: 500;
}

.att-size {
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  flex-shrink: 0;
}

/* Thinking / Reasoning accordion */
.thinking-box {
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: color-mix(in srgb, var(--anae-bg-well) 82%, transparent);
  overflow: hidden;
}

.thinking-box.active {
  border-color: color-mix(in srgb, var(--anae-signal-control) 36%, var(--anae-border-subtle));
}

.thinking-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: var(--anae-text-secondary);
  font-size: 11px;
  text-align: left;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.thinking-header:hover {
  background: var(--anae-bg-control);
  color: var(--anae-text-primary);
}

.thinking-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.thinking-spark {
  display: inline-flex;
  width: 13px;
  height: 13px;
  color: var(--anae-signal-control);
}

.thinking-spark.pulsing {
  animation: spark-breathe 1.6s ease-in-out infinite;
}

.thinking-spark svg {
  width: 13px;
  height: 13px;
}

.thinking-title {
  font-weight: 600;
  color: var(--anae-text-primary);
}

.thinking-time {
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.thinking-chevron {
  font-size: 11px;
  color: var(--anae-text-muted);
  transition: transform 0.2s ease;
}

.thinking-chevron.open {
  transform: rotate(180deg);
}

.thinking-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 92px;
  padding: 6px 11px 8px;
  border-top: 1px solid var(--anae-border-subtle);
  overflow-y: auto;
}

.thought-item {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr);
  gap: 7px;
  align-items: start;
}

.thought-rail-dot {
  width: 6px;
  height: 6px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--anae-text-muted);
}

.thought-item.thought-thinking .thought-rail-dot {
  background: var(--anae-signal-control);
  box-shadow: 0 0 8px var(--anae-signal-control);
}

.thought-item.thought-done .thought-rail-dot {
  background: color-mix(in srgb, var(--anae-signal-audio) 72%, transparent);
}

.thought-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.thought-title {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--anae-text-secondary);
}

.thought-item.thought-thinking .thought-title {
  color: var(--anae-text-primary);
}

.thought-detail {
  font-size: 11px;
  line-height: 1.45;
  color: var(--anae-text-muted);
}

.thought-item.thought-thinking .thought-detail {
  color: var(--anae-text-secondary);
}

.think-cursor {
  display: inline-block;
  width: 5px;
  height: 11px;
  margin-left: 3px;
  vertical-align: -1px;
  border-radius: 1px;
  background: var(--anae-signal-control);
  animation: cursor-blink 0.9s steps(2, start) infinite;
}

/* Step checklist */
.step-list {
  list-style: none;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
}

.step-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--anae-text-muted);
  transition: color 0.2s ease;
}

.step-row.step-in_progress {
  color: var(--anae-text-primary);
  font-weight: 500;
}

.step-row.step-done {
  color: var(--anae-text-secondary);
}

.step-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.step-row.step-done .step-icon {
  color: var(--anae-accent-play);
}

.step-row.step-in_progress .step-icon {
  color: var(--anae-accent-primary);
}

.step-icon svg {
  width: 14px;
  height: 14px;
}

.step-icon .spin {
  animation: step-spin 0.8s linear infinite;
}

.dot-pending {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  border: 1.5px solid var(--anae-border-strong);
}

.approval-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

.approve-btn {
  padding: 6px 14px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid color-mix(in srgb, var(--anae-accent-play) 65%, transparent);
  background: linear-gradient(180deg, var(--anae-accent-play-hover), var(--anae-accent-play));
  color: var(--anae-text-inverse);
  font-size: 12px;
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 14px rgba(48, 209, 88, 0.28);
}

.discard-btn {
  padding: 6px 12px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.discard-btn:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

@keyframes orb-pulse {
  0%,
  100% {
    transform: scale(0.92);
    opacity: 0.72;
  }
  50% {
    transform: scale(1.18);
    opacity: 1;
  }
}

@keyframes spark-breathe {
  0%,
  100% {
    opacity: 0.55;
    transform: scale(0.92);
  }
  50% {
    opacity: 1;
    transform: scale(1.14);
  }
}

@keyframes cursor-blink {
  to {
    opacity: 0;
  }
}

@keyframes step-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
