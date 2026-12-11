<script setup lang="ts">
import { ref } from "vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  samples: readonly {
    readonly assetId: string;
    readonly name: string;
    readonly sampleRate: number | null;
    readonly durationSeconds: number | null;
    readonly channels: number | null;
  }[];
  busy: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "import-file", file: File): void;
  (e: "add-to-canvas", assetId: string): void;
}>();

const fileInput = ref<HTMLInputElement | null>(null);

function onSampleDragStart(assetId: string, event: DragEvent): void {
  const transfer = event.dataTransfer;
  if (transfer === null) return;
  transfer.setData("text/x-anae-sample", assetId);
  transfer.effectAllowed = "copy";
}

function openFilePicker(): void {
  fileInput.value?.click();
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file !== undefined) emit("import-file", file);
  // Reset so picking the same file again still fires a change event.
  input.value = "";
}

function formatSampleRate(sampleRate: number): string {
  return `${(sampleRate / 1000).toFixed(1).replace(/\.0$/, "")} kHz`;
}

function metaFor(sample: {
  readonly sampleRate: number | null;
  readonly durationSeconds: number | null;
  readonly channels: number | null;
}): string {
  const parts: string[] = [];
  if (sample.durationSeconds !== null) {
    parts.push(props.t("samples.duration", { seconds: sample.durationSeconds.toFixed(2) }));
  }
  if (sample.sampleRate !== null) parts.push(formatSampleRate(sample.sampleRate));
  if (sample.channels !== null) parts.push(`${sample.channels} ch`);
  return parts.join(" · ");
}
</script>

<template>
  <div class="samples-panel">
    <div class="samples-head">
      <span class="samples-label">{{ t("dock.left.samples") }}</span>
      <span class="samples-count">{{ samples.length }}</span>
      <button type="button" class="samples-import" :disabled="busy" @click="openFilePicker">
        {{ t("samples.import") }}
      </button>
      <input
        ref="fileInput"
        type="file"
        class="samples-file"
        accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
        tabindex="-1"
        aria-hidden="true"
        @change="onFileChange"
      />
    </div>

    <p v-if="samples.length === 0" class="samples-empty">{{ t("samples.empty") }}</p>

    <ul v-else class="sample-list">
      <li
        v-for="sample in samples"
        :key="sample.assetId"
        class="sample-row"
        :data-asset-id="sample.assetId"
        draggable="true"
        :title="t('samples.dragHint')"
        @dragstart="onSampleDragStart(sample.assetId, $event)"
        @dblclick="emit('add-to-canvas', sample.assetId)"
      >
        <span class="sample-grip" aria-hidden="true">⠿</span>
        <span class="sample-body">
          <span class="sample-name" :title="sample.name">{{ sample.name }}</span>
          <span class="sample-meta">{{ metaFor(sample) }}</span>
          <span class="sample-drag-hint">{{ t("samples.dragHint") }}</span>
        </span>
        <button
          type="button"
          class="sample-add"
          :disabled="busy"
          :title="t('samples.addedAsNode')"
          :aria-label="t('samples.addedAsNode')"
          @click="emit('add-to-canvas', sample.assetId)"
        >
          +
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.samples-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.samples-head { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.samples-label {
  font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--anae-text-secondary); white-space: nowrap;
}
.samples-count {
  padding: 1px 7px; border-radius: var(--anae-radius-pill); border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control); font-family: var(--anae-font-mono); font-size: 10px;
  color: var(--anae-text-muted); font-variant-numeric: tabular-nums;
}
.samples-import {
  margin-left: auto; padding: 3px 10px; border: 1px solid var(--anae-border-default);
  border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-accent-primary);
  font-size: 10.5px; font-weight: 600; white-space: nowrap; box-shadow: var(--anae-glass-rim-subtle);
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.samples-import:hover:not(:disabled) {
  border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-text-primary);
}
.samples-file { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.samples-empty {
  padding: 14px 12px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm);
  background: var(--anae-bg-panel-alt); color: var(--anae-text-muted); font-size: 11.5px; line-height: 1.6;
}
.sample-list {
  list-style: none; margin: 0; padding: 4px; flex: 1 1 auto; min-height: 0; overflow-y: auto;
  display: flex; flex-direction: column; gap: 4px; border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-sm); background: var(--anae-bg-well);
}
.sample-row {
  display: flex; align-items: center; gap: 8px; padding: 5px 7px; border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-xs); background: var(--anae-bg-control);
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.sample-row { cursor: grab; }
.sample-row:active { cursor: grabbing; }
.sample-row:hover { border-color: var(--anae-border-strong); background: var(--anae-bg-control-hover); }
.sample-grip { flex: 0 0 auto; color: var(--anae-text-muted); font-size: 12px; line-height: 1; letter-spacing: -1px; }
.sample-drag-hint { font-size: 9.5px; color: var(--anae-accent-primary); opacity: 0.85; }
.sample-body { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1 1 auto; }
.sample-name {
  font-size: 11.5px; font-weight: 500; color: var(--anae-text-primary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sample-meta {
  font-family: var(--anae-font-mono); font-size: 10px; color: var(--anae-text-muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sample-add {
  flex: 0 0 auto; display: grid; place-items: center; width: 19px; height: 19px; padding: 0;
  border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-xs);
  background: var(--anae-bg-control); color: var(--anae-text-muted); font-family: var(--anae-font-mono);
  font-size: 13px; line-height: 1; transition: color 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.sample-add:hover:not(:disabled) {
  border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary);
}
</style>
