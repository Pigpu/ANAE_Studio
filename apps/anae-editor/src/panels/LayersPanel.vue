<script setup lang="ts">
import { computed, ref } from "vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  layers: readonly { readonly id: string; readonly name: string; readonly locked: boolean }[];
  nodeCounts: Readonly<Record<string, number>>;
  selectedCount: number;
  activeLayerId: string;
  hiddenLayerIds: readonly string[];
  soloLayerId: string | null;
  busy: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "add-layer", name: string): void;
  (e: "assign-selection", layerId: string): void;
  (e: "set-active", layerId: string): void;
  (e: "toggle-lock", layerId: string, locked: boolean): void;
  (e: "toggle-visibility", layerId: string): void;
  (e: "toggle-solo", layerId: string): void;
}>();

const draftName = ref("");
const canAdd = computed(() => draftName.value.trim().length > 0);

function nodeCountFor(layerId: string): number {
  return props.nodeCounts[layerId] ?? 0;
}

function isHidden(layerId: string): boolean {
  return props.hiddenLayerIds.includes(layerId);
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
      <li
        v-for="(layer, index) in layers"
        :key="layer.id"
        class="layer-row"
        :class="{ active: layer.id === activeLayerId, hidden: isHidden(layer.id), solo: layer.id === soloLayerId }"
        @click="emit('set-active', layer.id)"
      >
        <span class="layer-radio" :class="{ on: layer.id === activeLayerId }" :title="t('layers.active')"></span>
        <span class="layer-name" :title="layer.name">{{ layer.name }}</span>
        <span v-if="index === 0" class="layer-badge">{{ t("layers.default") }}</span>
        <code class="layer-id">{{ layer.id }}</code>
        <span class="layer-count">{{ t("layers.nodeCount", { count: nodeCountFor(layer.id) }) }}</span>
        <div class="layer-actions">
          <button
            type="button"
            class="layer-chip"
            :class="{ on: layer.locked }"
            :title="layer.locked ? t('layers.unlock') : t('layers.lock')"
            :aria-pressed="layer.locked"
            @click.stop="emit('toggle-lock', layer.id, !layer.locked)"
          >{{ layer.locked ? t("layers.unlock") : t("layers.lock") }}</button>
          <button
            type="button"
            class="layer-chip"
            :class="{ on: isHidden(layer.id) }"
            :title="isHidden(layer.id) ? t('layers.show') : t('layers.hide')"
            :aria-pressed="isHidden(layer.id)"
            @click.stop="emit('toggle-visibility', layer.id)"
          >{{ isHidden(layer.id) ? t("layers.show") : t("layers.hide") }}</button>
          <button
            type="button"
            class="layer-chip"
            :class="{ on: layer.id === soloLayerId }"
            :title="t('layers.soloHint')"
            :aria-pressed="layer.id === soloLayerId"
            @click.stop="emit('toggle-solo', layer.id)"
          >{{ t("layers.solo") }}</button>
          <button
            type="button"
            class="layer-chip assign"
            :disabled="selectedCount === 0 || busy"
            :title="t('layers.assign', { count: selectedCount })"
            @click.stop="emit('assign-selection', layer.id)"
          >{{ t("layers.assign", { count: selectedCount }) }}</button>
        </div>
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
      <button type="submit" class="add-button" :disabled="!canAdd || busy">{{ t("layers.add") }}</button>
    </form>
  </div>
</template>

<style scoped>
.layers-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.panel-head { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; }
.panel-label { color: var(--anae-text-secondary); font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.panel-count { padding: 1px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }
.layers-empty { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; padding: 12px; border: 1px dashed var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 11.5px; text-align: center; }

.layer-list { display: flex; flex: 1 1 auto; flex-direction: column; gap: 5px; min-height: 0; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.layer-row { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; grid-template-areas: "radio name meta" ". actions actions"; gap: 4px 8px; padding: 7px 9px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-control); cursor: pointer; transition: border-color 0.14s ease, background-color 0.14s ease, opacity 0.14s ease; }
.layer-row:hover { border-color: var(--anae-border-strong); }
.layer-row.active { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); }
.layer-row.hidden { opacity: 0.55; }
.layer-row.solo { box-shadow: inset 0 0 0 1px var(--anae-signal-control); }
.layer-radio { grid-area: radio; align-self: center; width: 8px; height: 8px; border: 1px solid var(--anae-border-strong); border-radius: 50%; }
.layer-radio.on { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary); }
.layer-name { grid-area: name; min-width: 0; overflow: hidden; color: var(--anae-text-primary); font-size: 11.5px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.layer-badge { margin-left: 4px; padding: 0 5px; border-radius: var(--anae-radius-pill); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 9px; }
.layer-id { grid-area: meta; justify-self: end; color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 9.5px; }
.layer-count { grid-column: 2 / 3; color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 9.5px; }
.layer-actions { grid-area: actions; display: flex; flex-wrap: wrap; gap: 4px; }
.layer-chip { padding: 2px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: transparent; color: var(--anae-text-secondary); font-size: 9.5px; cursor: pointer; transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease; }
.layer-chip:hover:not(:disabled) { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); }
.layer-chip.on { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); }
.layer-chip:disabled { opacity: 0.4; cursor: not-allowed; }
.layer-chip.assign { margin-left: auto; }

.layer-form { display: flex; flex: 0 0 auto; gap: 6px; }
.layer-input { flex: 1 1 auto; min-width: 0; padding: 4px 8px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-xs); outline: none; background: var(--anae-bg-input); color: var(--anae-text-primary); font-size: 11px; }
.layer-input:focus { border-color: var(--anae-border-focus); }
.add-button { padding: 4px 10px; border: 1px solid var(--anae-border-default); border-radius: var(--anae-radius-pill); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); font-size: 11px; font-weight: 600; cursor: pointer; }
.add-button:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
