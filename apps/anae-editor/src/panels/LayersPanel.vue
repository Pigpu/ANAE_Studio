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
const canAdd = computed(() => draftName.value.trim().length > 0 && !props.busy);
const activeLayer = computed(
  () => props.layers.find((layer) => layer.id === props.activeLayerId) ?? props.layers[0],
);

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
        <span class="layer-text">
          <span class="layer-name">
            {{ layer.name }}
            <span v-if="index === 0" class="layer-badge">{{ t("layers.default") }}</span>
          </span>
          <span class="layer-sub">
            <code class="layer-id">{{ layer.id }}</code>
            <span class="layer-dot">·</span>
            <span class="layer-count">{{ t("layers.nodeCount", { count: nodeCountFor(layer.id) }) }}</span>
          </span>
        </span>
        <span class="layer-actions">
          <button
            type="button"
            class="icon-btn"
            :class="{ on: layer.locked }"
            :aria-label="layer.locked ? t('layers.unlock') : t('layers.lock')"
            :title="layer.locked ? t('layers.unlock') : t('layers.lock')"
            :aria-pressed="layer.locked"
            :disabled="busy"
            @click.stop="emit('toggle-lock', layer.id, !layer.locked)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 7V5.5a3.5 3.5 0 0 1 7 0V7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><rect x="3" y="7" width="10" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
          </button>
          <button
            type="button"
            class="icon-btn"
            :class="{ on: isHidden(layer.id) }"
            :aria-label="isHidden(layer.id) ? t('layers.show') : t('layers.hide')"
            :title="isHidden(layer.id) ? t('layers.show') : t('layers.hide')"
            :aria-pressed="isHidden(layer.id)"
            @click.stop="emit('toggle-visibility', layer.id)"
          >
            <svg v-if="isHidden(layer.id)" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 3l10 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            <svg v-else viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/></svg>
          </button>
          <button
            type="button"
            class="icon-btn"
            :class="{ on: layer.id === soloLayerId }"
            :aria-label="t('layers.solo')"
            :title="t('layers.soloHint')"
            :aria-pressed="layer.id === soloLayerId"
            @click.stop="emit('toggle-solo', layer.id)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><rect x="2.5" y="9" width="3" height="4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="10.5" y="9" width="3" height="4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
          </button>
        </span>
      </li>
    </ul>

    <div class="layer-footer">
      <button
        type="button"
        class="glass-button block"
        :disabled="selectedCount === 0 || busy || activeLayer === undefined"
        @click="activeLayer && emit('assign-selection', activeLayer.id)"
      >{{ t("layers.assign", { count: selectedCount }) }}</button>

      <form class="add-form" @submit.prevent="addLayer">
        <input
          v-model="draftName"
          class="glass-input"
          type="text"
          :placeholder="t('layers.name')"
          :aria-label="t('layers.name')"
        />
        <button type="submit" class="glass-button" :disabled="!canAdd">{{ t("layers.add") }}</button>
      </form>
    </div>
  </div>
</template>

<style scoped>
/* Liquid Glass screen rules: plain panel, glass controls, 48px rows, 8px gap scale. */
.layers-panel { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.panel-head { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; }
.panel-label { color: var(--anae-text-secondary); font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.panel-count { padding: 1px 7px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }

.layers-empty { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; padding: 16px; border: 1px dashed var(--anae-border-subtle); border-radius: var(--anae-radius-md); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 11.5px; text-align: center; }

.layer-list { display: flex; flex: 1 1 auto; flex-direction: column; gap: 8px; min-height: 0; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.layer-row { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; min-height: 48px; padding: 0 8px 0 10px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-md); background: var(--anae-bg-control); cursor: pointer; transition: border-color 0.16s ease, background-color 0.16s ease, opacity 0.16s ease; }
.layer-row:hover { border-color: var(--anae-border-strong); }
.layer-row.active { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); }
.layer-row.hidden .layer-text { opacity: 0.55; }
.layer-row.solo { box-shadow: inset 0 0 0 1px var(--anae-signal-control); }

.layer-radio { flex: 0 0 auto; width: 9px; height: 9px; border: 1px solid var(--anae-border-strong); border-radius: 50%; transition: border-color 0.16s ease, background-color 0.16s ease; }
.layer-radio.on { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary); box-shadow: 0 0 0 3px var(--anae-accent-primary-soft); }

.layer-text { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.layer-name { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; color: var(--anae-text-primary); font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.layer-badge { flex: 0 0 auto; padding: 0 5px; border-radius: var(--anae-radius-pill); background: var(--anae-bg-well); color: var(--anae-text-muted); font-size: 9px; font-weight: 500; }
.layer-sub { display: flex; align-items: center; gap: 5px; min-width: 0; }
.layer-id { overflow: hidden; color: var(--anae-text-muted); font-family: var(--anae-font-mono); font-size: 9.5px; text-overflow: ellipsis; white-space: nowrap; }
.layer-dot { color: var(--anae-text-muted); font-size: 9px; }
.layer-count { flex: 0 0 auto; color: var(--anae-text-muted); font-size: 9.5px; }

/* Icon-only controls: 28px glass targets, 8px apart, aria-labelled. */
.layer-actions { display: flex; flex: 0 0 auto; gap: 8px; }
.icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm); background: var(--anae-bg-control); color: var(--anae-text-secondary); cursor: pointer; transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease; }
.icon-btn svg { width: 14px; height: 14px; }
.icon-btn:hover:not(:disabled) { border-color: var(--anae-border-strong); background: var(--anae-bg-control-hover); color: var(--anae-text-primary); }
.icon-btn.on { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); }
.icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.layer-footer { display: flex; flex: 0 0 auto; flex-direction: column; gap: 8px; }
.add-form { display: flex; gap: 8px; }
.glass-input { flex: 1 1 auto; min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--anae-border-subtle); border-radius: var(--anae-radius-sm); outline: none; background: var(--anae-bg-input); color: var(--anae-text-primary); font-size: 11.5px; transition: border-color 0.16s ease; }
.glass-input:focus { border-color: var(--anae-border-focus); }
.glass-button { height: 32px; padding: 0 12px; border: 1px solid var(--anae-border-default); border-radius: var(--anae-radius-pill); background: var(--anae-bg-control); color: var(--anae-text-secondary); font-family: var(--anae-font-sans); font-size: 11px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease; }
.glass-button:hover:not(:disabled) { border-color: var(--anae-accent-primary); background: var(--anae-accent-primary-soft); color: var(--anae-accent-primary); }
.glass-button.block { width: 100%; }
.glass-button:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
