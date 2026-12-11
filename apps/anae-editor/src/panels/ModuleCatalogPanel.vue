<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import type { ModuleDefinition } from "../../../../packages/anae-api-client/src/index.ts";
import type { MessageKey } from "../i18n/index.ts";
import {
  categorizeModules,
  primarySignalKindForModule,
  type ModuleCategoryId,
} from "../studio/catalog/categorizeModules.ts";

const props = defineProps<{
  modules: readonly ModuleDefinition[];
  disabled: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
  moduleLabel: (moduleId: string) => string;
}>();

const emit = defineEmits<{
  (e: "add", moduleId: string): void;
}>();

const query = ref("");
const collapsed = reactive<Partial<Record<ModuleCategoryId, boolean>>>({});

const CATEGORY_LABEL_KEY: Readonly<Record<ModuleCategoryId, MessageKey>> = {
  sources: "modules.category.sources",
  filters: "modules.category.filters",
  effects: "modules.category.effects",
  dynamics: "modules.category.dynamics",
  modulation: "modules.category.modulation",
  subgraphs: "modules.category.subgraphs",
  other: "modules.category.other",
};

const groupedModules = computed(() => {
  const q = query.value.trim().toLowerCase();
  const rawGroups = categorizeModules(props.modules);

  return rawGroups
    .map((group) => {
      const items = group.modules
        .map((mod) => ({
          key: `${mod.id}@${mod.version}`,
          id: mod.id,
          version: mod.version,
          label: props.moduleLabel(mod.id),
          signalKind: primarySignalKindForModule(mod),
        }))
        .filter((item) => {
          if (q === "") return true;
          return item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q);
        });
      return {
        id: group.id,
        title: props.t(CATEGORY_LABEL_KEY[group.id]),
        items,
      };
    })
    .filter((group) => group.items.length > 0);
});

const totalVisibleCount = computed(() =>
  groupedModules.value.reduce((acc, g) => acc + g.items.length, 0),
);

function toggleCategory(id: ModuleCategoryId): void {
  collapsed[id] = !collapsed[id];
}

/** Expose the module id so the canvas drop target can add the node at the drop position. */
function onModuleDragStart(moduleId: string, event: DragEvent): void {
  const transfer = event.dataTransfer;
  if (transfer === null) return;
  transfer.setData("text/x-anae-module", moduleId);
  transfer.effectAllowed = "copy";
}
</script>

<template>
  <div class="module-panel">
    <div class="panel-head">
      <span class="panel-label">{{ t("modules.sectionTitle") }}</span>
      <span class="panel-meta">{{ t("modules.sectionMeta", { count: totalVisibleCount }) }}</span>
    </div>

    <div class="search-box">
      <svg class="search-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.4" />
        <path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>
      <input
        v-model="query"
        type="search"
        class="search-input"
        :placeholder="t('modules.searchPlaceholder')"
        :aria-label="t('modules.searchPlaceholder')"
      />
    </div>

    <div v-if="modules.length === 0" class="empty-state">
      {{ t("modules.loading") }}
    </div>

    <div v-else-if="groupedModules.length === 0" class="empty-state">
      {{ t("modules.noMatch") }}
    </div>

    <div v-else class="category-list">
      <section v-for="group in groupedModules" :key="group.id" class="category-group" :data-category="group.id">
        <button
          type="button"
          class="category-header"
          :aria-expanded="!collapsed[group.id]"
          @click="toggleCategory(group.id)"
        >
          <span class="category-chevron" :class="{ collapsed: collapsed[group.id] }" aria-hidden="true">▾</span>
          <span class="category-title">{{ group.title }}</span>
          <span class="category-count">{{ group.items.length }}</span>
        </button>

        <div v-if="!collapsed[group.id]" class="module-list">
          <button
            v-for="item in group.items"
            :key="item.key"
            type="button"
            class="module-item"
            :data-module-id="item.id"
            :title="item.label"
            :disabled="disabled"
            draggable="true"
            @dragstart="onModuleDragStart(item.id, $event)"
            @click="emit('add', item.id)"
          >
            <span class="signal-dot" :class="`kind-${item.signalKind}`" aria-hidden="true"></span>
            <span class="module-name">{{ item.label }}</span>
            <span class="module-add-plus" aria-hidden="true">+</span>
          </button>
        </div>
      </section>
    </div>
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
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--anae-text-secondary);
}

.panel-meta {
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  font-family: var(--anae-font-mono);
  font-size: 10px;
  color: var(--anae-text-muted);
  font-variant-numeric: tabular-nums;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 10px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-input);
  transition: border-color 0.15s ease;
}

.search-box:focus-within {
  border-color: var(--anae-border-focus);
}

.search-icon {
  width: 13px;
  height: 13px;
  color: var(--anae-text-muted);
  flex-shrink: 0;
}

.search-input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  font-size: 12px;
  outline: none;
}

.search-input::placeholder {
  color: var(--anae-text-muted);
}

.empty-state {
  padding: 14px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  color: var(--anae-text-muted);
  font-size: 12px;
}

.category-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  min-height: 0;
  padding-right: 2px;
}

.category-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.category-header {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--anae-radius-xs);
  background: transparent;
  color: var(--anae-text-secondary);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.category-header:hover {
  background: var(--anae-bg-control);
  color: var(--anae-text-primary);
}

.category-chevron {
  font-size: 10px;
  color: var(--anae-text-muted);
  transition: transform 0.18s ease;
}

.category-chevron.collapsed {
  transform: rotate(-90deg);
}

.category-title {
  flex: 1;
}

.category-count {
  font-family: var(--anae-font-mono);
  font-size: 10px;
  color: var(--anae-text-muted);
  font-variant-numeric: tabular-nums;
}

.module-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.module-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-sm);
  background: var(--anae-bg-control);
  box-shadow: var(--anae-glass-rim-subtle);
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease, transform 0.12s ease;
}

.module-item:hover:not(:disabled) {
  border-color: var(--anae-border-strong);
  background: var(--anae-bg-control-hover);
}

.module-item:active:not(:disabled) {
  transform: scale(0.985);
}

.signal-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--anae-signal-audio);
  box-shadow: 0 0 7px color-mix(in srgb, var(--anae-signal-audio) 75%, transparent);
}

.signal-dot.kind-control {
  background: var(--anae-signal-control);
  box-shadow: 0 0 7px color-mix(in srgb, var(--anae-signal-control) 75%, transparent);
}

.signal-dot.kind-event {
  background: var(--anae-signal-event);
  box-shadow: 0 0 7px color-mix(in srgb, var(--anae-signal-event) 75%, transparent);
}

.module-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--anae-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.module-add-plus {
  font-size: 13px;
  line-height: 1;
  color: var(--anae-text-muted);
  opacity: 0;
  transition: opacity 0.14s ease;
}

.module-item:hover:not(:disabled) .module-add-plus {
  opacity: 1;
  color: var(--anae-accent-primary);
}
</style>
