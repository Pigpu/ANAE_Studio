<script setup lang="ts">
import type { EventRecord } from "../../../../packages/anae-api-client/src/index.ts";
import type { MessageKey } from "../i18n/index.ts";

const emit = defineEmits<{ clear: [] }>();
defineProps<{
  events: readonly EventRecord[];
  cursor: number;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();
</script>

<template>
  <div class="events-panel">
    <div class="events-head">
      <div class="events-title-group">
        <span class="events-label">{{ t("events.title") }}</span>
        <code class="events-cursor">{{ t("events.cursor", { cursor }) }}</code>
      </div>
      <button type="button" id="clear-events" :disabled="!events.length" @click="emit('clear')">{{ t("edit.clear") }}</button>
    </div>

    <ol id="event-log" class="event-log">
      <li v-if="events.length === 0" class="event-empty">{{ t("events.empty") }}</li>
      <li v-for="event in events" :key="event.sequence" :data-sequence="event.sequence" class="event-row">
        <span class="event-seq">#{{ event.sequence }}</span>
        <span class="event-type">{{ event.type }}</span>
        <span class="event-rev">{{ t("events.revisionTag", { rev: event.revision.graphRevision }) }}</span>
      </li>
    </ol>
  </div>
</template>

<style scoped>
#clear-events {border:1px solid var(--anae-border-subtle);border-radius:var(--anae-radius-pill);background:var(--anae-bg-control);color:var(--anae-text-secondary);padding:4px 10px;cursor:pointer;font-size:11px}
#clear-events:disabled {opacity:.45;cursor:default}
.events-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
}

.events-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.events-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.events-label {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--anae-text-secondary);
}

.events-cursor {
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  font-size: 10.5px;
  color: var(--anae-accent-primary);
}

.event-log {
  list-style: none;
  padding: 7px 10px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-sm);
  background: var(--anae-bg-well);
  font-family: var(--anae-font-mono);
  font-size: 11px;
}

.event-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.event-seq {
  color: var(--anae-text-muted);
  min-width: 34px;
  font-variant-numeric: tabular-nums;
}

.event-type {
  color: var(--anae-signal-audio);
  font-weight: 500;
}

.event-rev {
  margin-left: auto;
  color: var(--anae-text-muted);
}

.event-empty {
  color: var(--anae-text-muted);
  font-family: var(--anae-font-sans);
}
</style>
