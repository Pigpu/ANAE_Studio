<script setup lang="ts">
import { computed, ref } from "vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  layers: readonly { readonly id: string; readonly name: string; readonly locked: boolean }[];
  nodeCounts: Readonly<Record<string, number>>;
  selectedCount: number;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "add-layer", name: string): void;
  (e: "assign-selection", layerId: string): void;
}>();

const draftName = ref("");
const canAdd = computed(() => draftName.value.trim().length > 0);

/** `nodeCounts` is a sparse map; unknown layers (e.g. "main") count as zero. */
function nodeCountFor(layerId: string): number {
  return props.nodeCounts[layerId] ?? 0;
}

function addLayer(): void {
  const name = draftName.value.trim();
  if (name === "") return;
  emit("add-layer", name);
  draftName.value = "";
}
</script>

<template>
  <div class="layers-panel">
    <div class="panel-head">
      <span class="panel-label">{{ t("dock.left.layers") }}</span>
      <span class="panel-count">{{ layers.length }}</span>
    </div>

    <div v-if="layers.length === 0" class="layers-empty">{{ t("layers.empty") }}</div>

    <ul v-else class="layer-list">
      <li v-for="(layer, index) in layers" :key="layer.id" class="layer-row">
        <span class="layer-name" :title="layer.name">{{ layer.name }}</span>
        <span v-if="index === 0" class="layer-badge">{{ t("layers.default") }}</span>
        <code class="layer-id">{{ layer.id }}</code>
        <span v-if="layer.locked" class="layer-lock">LOCK</span>
        <span class="layer-count">{{ t("layers.nodeCount", { count: nodeCountFor(layer.id) }) }}</span>
        <button
          type="button"
          class="layer-assign"
          :disabled="selectedCount === 0"
          :title="t('layers.assign', { count: selectedCount })"
          @click="emit('assign-selection', layer.id)"
        >{{ t("layers.assign", { count: selectedCount }) }}</button>
      </li>
    </ul>

    <form class="layer-form" @submit.prevent="addLayer">
      <input
        v-model="draftName"
        class="layer-input"
        type="text"
        :placeholder="t('layers.name')"
        :aria-label="t('layers.name')"
      />
      <button type="submit" class="add-button" :disabled="!canAdd">{{ t("layers.add") }}</button>
    </form>
  </div>
</template>

<style scoped>
.layers-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.panel-head { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; }
.panel-label { color: var(--anae-text-secondary); font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.panel-count { padding: 1px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }
.layers-empty { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; padding: 12px; border: 1px dashed var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 11.5px; text-align: center; }

.layer-list { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-height: 0; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.layer-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-control); box-shadow: var(--anae-glass-rim-subtle); }
.layer-name { flex: 1 1 auto; min-width: 0; overflow: hidden; color: var(--anae-text-primary); font-size: 12px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.layer-badge { padding: 1px 7px; border: 1px solid var(--anae-border-default); border-radius: var(--anae-radius-pill); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); font-size: 10px; font-weight: 600; white-space: nowrap; }
.layer-id { max-width: 84px; overflow: hidden; color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.layer-lock { padding: 1px 6px; border: 1px solid var(--anae-accent-warn); border-radius: var(--anae-radius-pill); color: var(--anae-accent-warn); font-family: var(--anae-font-mono); font-size: 9px; font-weight: 600; letter-spacing: 0.06em; }
.layer-count { color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }

.layer-form { display: flex; flex: 0 0 auto; gap: 6px; }
.layer-input { flex: 1 1 auto; min-width: 0; padding: 5px 9px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-xs); outline: none; background: var(--anae-bg-input); color: var(--anae-text-primary); font-size: 11.5px; }
.layer-input::placeholder { color: var(--anae-text-muted); }
.layer-input:focus { border-color: var(--anae-border-focus); }
.add-button { padding: 5px 11px; border: 1px solid var(--anae-border-default); border-radius: var(--anae-radius-pill); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); font-size: 11px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: color 0.14s ease, background-color 0.14s ease, opacity 0.14s ease; }
.add-button:hover:not(:disabled) { background: var(--anae-accent-primary); color: var(--anae-text-inverse); }
.add-button:disabled { opacity: 0.45; cursor: not-allowed; }
.layer-assign { padding: 2px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: transparent; color: var(--anae-text-secondary); font-size: 9.5px; cursor: pointer; white-space: nowrap; transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease; }
.layer-assign:hover:not(:disabled) { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); }
.layer-assign:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
