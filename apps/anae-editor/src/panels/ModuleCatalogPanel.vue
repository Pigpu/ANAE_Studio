<script setup lang="ts">
import { computed } from "vue";
import type { ModuleDefinition } from "../../../../packages/anae-api-client/src/index.ts";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  modules: readonly ModuleDefinition[];
  disabled: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
  moduleLabel: (moduleId: string) => string;
}>();

const emit = defineEmits<{
  (e: "add", moduleId: string): void;
}>();

interface CatalogItem {
  readonly key: string;
  readonly id: string;
  readonly version: string;
  readonly label: string;
  readonly paramHint: string;
  readonly signalKind: "audio" | "control" | "event";
}

function primarySignalKind(def: ModuleDefinition): "audio" | "control" | "event" {
  const outputKinds = def.outputs.map((p) => p.kind);
  if (outputKinds.includes("control")) return "control";
  if (outputKinds.includes("event")) return "event";
  const inputKinds = def.inputs.map((p) => p.kind);
  if (inputKinds.includes("event") && !outputKinds.includes("audio")) return "event";
  return "audio";
}

const catalogItems = computed<readonly CatalogItem[]>(() => {
  const byId = new Map<string, ModuleDefinition>();
  for (const mod of props.modules) {
    byId.set(mod.id, mod);
  }
  return [...byId.values()].map((mod) => ({
    key: `${mod.id}@${mod.version}`,
    id: mod.id,
    version: mod.version,
    label: props.moduleLabel(mod.id),
    paramHint: mod.parameters.map((p) => p.id).join(" · ") || mod.description,
    signalKind: primarySignalKind(mod),
  }));
});
</script>

<template>
  <div class="module-panel">
    <div class="panel-head">
      <span class="panel-label">{{ t("modules.sectionTitle") }}</span>
      <span class="panel-meta">{{ t("modules.sectionMeta", { count: modules.length }) }}</span>
    </div>
    <p class="panel-hint">{{ t("modules.hint") }}</p>

    <div v-if="catalogItems.length === 0" class="empty-state">
      {{ t("modules.loading") }}
    </div>

    <div v-else class="module-list">
      <button
        v-for="item in catalogItems"
        :key="item.key"
        type="button"
        class="module-item"
        :data-module-id="item.id"
        :title="`${item.id}@${item.version}`"
        :disabled="disabled"
        @click="emit('add', item.id)"
      >
        <span class="signal-dot" :class="`kind-${item.signalKind}`" aria-hidden="true"></span>
        <span class="module-body">
          <span class="module-top">
            <strong>{{ item.label }}</strong>
            <small class="module-ver">{{ item.version }}</small>
          </span>
          <small class="module-sub">{{ item.id }} · {{ item.paramHint }}</small>
        </span>
      </button>
    </div>

    <p class="panel-footnote">{{ t("modules.p1Note") }}</p>
  </div>
</template>

<style scoped>
.module-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.panel-label {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--anae-text-secondary);
}

.panel-meta {
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  font-family: var(--anae-font-mono);
  font-size: 10px;
  color: var(--anae-text-secondary);
  font-variant-numeric: tabular-nums;
}

.panel-hint,
.panel-footnote {
  font-size: 11px;
  line-height: 1.5;
  color: var(--anae-text-muted);
}

.panel-footnote {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--anae-border-subtle);
}

.empty-state {
  padding: 14px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  color: var(--anae-text-muted);
  font-size: 12px;
}

.module-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  min-height: 0;
  padding-right: 2px;
}

.module-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-sm);
  background: var(--anae-bg-control);
  box-shadow: var(--anae-glass-rim-subtle);
  text-align: left;
  transition: border-color 0.16s ease, background-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
}

.module-item:hover:not(:disabled) {
  border-color: var(--anae-border-strong);
  background: var(--anae-bg-control-hover);
  box-shadow: var(--anae-glass-rim-top), 0 4px 14px rgba(0, 0, 0, 0.22);
}

.module-item:active:not(:disabled) {
  transform: scale(0.985);
}

.signal-dot {
  width: 7px;
  height: 7px;
  margin-top: 5px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--anae-signal-audio);
  box-shadow: 0 0 8px var(--anae-signal-audio);
}

.signal-dot.kind-control {
  background: var(--anae-signal-control);
  box-shadow: 0 0 8px var(--anae-signal-control);
}

.signal-dot.kind-event {
  background: var(--anae-signal-event);
  box-shadow: 0 0 8px var(--anae-signal-event);
}

.module-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.module-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.module-top strong {
  font-size: 12px;
  font-weight: 500;
  color: var(--anae-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.module-ver {
  font-size: 9.5px;
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
}

.module-sub {
  font-size: 10px;
  font-family: var(--anae-font-mono);
  color: var(--anae-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
