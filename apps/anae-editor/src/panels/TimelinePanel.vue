<script setup lang="ts">
import { computed, ref } from "vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  duration: number;
  timeline: readonly {
    readonly id: string;
    readonly type: string;
    readonly timeSeconds: number;
    readonly target: { readonly nodeId: string; readonly portId: string };
  }[];
  eventTargets: readonly {
    readonly nodeId: string;
    readonly portId: string;
    readonly label: string;
  }[];
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "add-trigger", payload: { nodeId: string; portId: string; timeSeconds: number }): void;
  (e: "remove-event", eventId: string): void;
}>();

/** NUL keeps nodeId/portId joins unambiguous inside `<select>` option values. */
function targetKey(nodeId: string, portId: string): string {
  return `${nodeId}\u0000${portId}`;
}

const orderedEvents = computed(() =>
  [...props.timeline].sort((a, b) => a.timeSeconds - b.timeSeconds),
);
const selectedTargetKey = ref("");
const selectedTarget = computed(() =>
  props.eventTargets.find((target) => targetKey(target.nodeId, target.portId) === selectedTargetKey.value),
);
// <input type="number"> makes Vue coerce v-model to a number, so accept both.
const timeInput = ref<string | number>("0.1");
const parsedTime = computed<number | undefined>(() => {
  const raw = timeInput.value;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : undefined;
  }
  const text = raw.trim();
  if (text === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
});
const canAdd = computed(() => selectedTarget.value !== undefined && parsedTime.value !== undefined);

function formatTime(seconds: number): string {
  return props.t("timeline.seconds", { seconds: seconds.toFixed(3) });
}

function addTrigger(): void {
  const target = selectedTarget.value;
  const timeSeconds = parsedTime.value;
  if (target === undefined || timeSeconds === undefined) return;
  emit("add-trigger", { nodeId: target.nodeId, portId: target.portId, timeSeconds });
  timeInput.value = "0.1";
}
</script>

<template>
  <div class="timeline-panel">
    <div class="panel-head">
      <span class="panel-label">{{ t("dock.bottom.timeline") }}</span>
      <span class="panel-count">{{ timeline.length }} · {{ formatTime(duration) }}</span>
    </div>

    <div v-if="timeline.length === 0" class="timeline-empty">{{ t("timeline.empty") }}</div>

    <ol v-else class="timeline-list">
      <li v-for="event in orderedEvents" :key="event.id" class="timeline-row">
        <span class="row-time">{{ formatTime(event.timeSeconds) }} {{ event.timeSeconds >= duration ? t("edit.outside") : "" }}</span>
        <code class="row-target">{{ event.target.nodeId }}.{{ event.target.portId }}</code>
        <button type="button" class="row-remove" @click="emit('remove-event', event.id)">
          {{ t("timeline.remove") }}
        </button>
      </li>
    </ol>

    <form class="trigger-form" @submit.prevent="addTrigger">
      <label class="field">
        <span class="field-label">{{ t("timeline.target") }}</span>
        <select v-model="selectedTargetKey" class="field-control">
          <option value="">—</option>
          <option
            v-for="target in eventTargets"
            :key="targetKey(target.nodeId, target.portId)"
            :value="targetKey(target.nodeId, target.portId)"
          >{{ target.label }}.{{ target.portId }}</option>
        </select>
      </label>
      <label class="field">
        <span class="field-label">{{ t("timeline.time") }}</span>
        <input v-model="timeInput" class="field-control" type="number" min="0" step="0.01" />
      </label>
      <button type="submit" class="add-button" :disabled="!canAdd">{{ t("timeline.add") }}</button>
    </form>
  </div>
</template>

<style scoped>
.timeline-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.panel-head { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; }
.panel-label { color: var(--anae-text-secondary); font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.panel-count { padding: 1px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }
.timeline-empty { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; padding: 12px; border: 1px dashed var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 11.5px; text-align: center; }

.timeline-list { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-height: 0; margin: 0; padding: 6px 8px; overflow-y: auto; list-style: none; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-well); font-family: var(--anae-font-mono); font-size: 11px; }
.timeline-row { display: flex; align-items: center; gap: 10px; padding: 3px 6px; border-radius: var(--anae-radius-xs); background: var(--anae-bg-control); }
.row-time { min-width: 92px; color: var(--anae-text-secondary); font-variant-numeric: tabular-nums; }
.row-target { flex: 1 1 auto; min-width: 0; overflow: hidden; color: var(--anae-signal-event); text-overflow: ellipsis; white-space: nowrap; }
.row-remove { padding: 2px 8px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: transparent; color: var(--anae-text-muted); font-family: var(--anae-font-sans); font-size: 10px; cursor: pointer; transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease; }
.row-remove:hover { border-color: var(--anae-accent-danger); background: var(--anae-accent-danger-bg); color: var(--anae-accent-danger); }

.trigger-form { display: grid; flex: 0 0 auto; grid-template-columns: minmax(0, 1.7fr) minmax(0, 0.7fr) auto; align-items: end; gap: 6px; }
.field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.field-label { color: var(--anae-text-muted); font-size: 10px; }
.field-control { width: 100%; min-width: 0; padding: 4px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-xs); outline: none; background: var(--anae-bg-input); color: var(--anae-text-primary); font-family: var(--anae-font-mono); font-size: 11px; }
.field-control:focus { border-color: var(--anae-border-focus); }
.add-button { padding: 5px 11px; border: 1px solid var(--anae-border-default); border-radius: var(--anae-radius-pill); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); font-size: 11px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: color 0.14s ease, background-color 0.14s ease, opacity 0.14s ease; }
.add-button:hover:not(:disabled) { background: var(--anae-accent-primary); color: var(--anae-text-inverse); }
.add-button:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
