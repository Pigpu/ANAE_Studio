<script setup lang="ts">
import { computed, ref } from "vue";
import LiquidGlassMenu, { type LiquidMenuItem } from "../fx/glass/LiquidGlassMenu.vue";
import type { MessageKey } from "../i18n/index.ts";
import {
  MODEL_PROVIDERS,
  type AgentMode,
  type AgentModelSettings,
  type ModelProviderId,
} from "../studio/agent/types.ts";

const props = defineProps<{
  settings: AgentModelSettings;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "update", patch: Partial<AgentModelSettings>): void;
}>();

const showKey = ref(false);

const modeOptions = computed<readonly { readonly id: AgentMode; readonly title: string; readonly desc: string }[]>(() => [
  { id: "manual", title: props.t("model.mode.manual"), desc: props.t("model.mode.manualDesc") },
  { id: "agent", title: props.t("model.mode.agent"), desc: props.t("model.mode.agentDesc") },
  { id: "advanced", title: props.t("model.mode.advanced"), desc: props.t("model.mode.advancedDesc") },
]);

const activeProvider = computed(
  () => MODEL_PROVIDERS.find((p) => p.id === props.settings.provider) ?? MODEL_PROVIDERS[0]!,
);

const providerMenuItems = computed<readonly LiquidMenuItem[]>(() =>
  MODEL_PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    active: p.id === props.settings.provider,
  })),
);

function selectMode(mode: AgentMode): void {
  emit("update", { mode });
}

function selectProvider(providerId: string): void {
  const next = MODEL_PROVIDERS.find((p) => p.id === providerId);
  if (next === undefined) return;
  emit("update", {
    provider: next.id as ModelProviderId,
    modelName: next.defaultModel,
  });
}
</script>

<template>
  <div class="model-settings">
    <section class="settings-section">
      <h4 class="section-heading">{{ t("model.sectionMode") }}</h4>
      <div class="mode-cards" role="radiogroup" :aria-label="t('model.sectionMode')">
        <button
          v-for="opt in modeOptions"
          :key="opt.id"
          type="button"
          role="radio"
          class="mode-card"
          :class="{ active: settings.mode === opt.id }"
          :aria-checked="settings.mode === opt.id"
          :data-agent-mode="opt.id"
          @click="selectMode(opt.id)"
        >
          <span class="mode-top">
            <span class="mode-dot" aria-hidden="true"></span>
            <strong class="mode-title">{{ opt.title }}</strong>
          </span>
          <span class="mode-desc">{{ opt.desc }}</span>
        </button>
      </div>
    </section>

    <section class="settings-section">
      <h4 class="section-heading">{{ t("model.sectionProvider") }}</h4>

      <div class="field-group">
        <label class="field-label">{{ t("model.providerLabel") }}</label>
        <LiquidGlassMenu
          variant="select"
          full-width
          :label="activeProvider.label"
          :items="providerMenuItems"
          :aria-label="t('model.providerLabel')"
          @select="selectProvider"
        />
      </div>

      <label class="field-group">
        <span class="field-label">{{ t("model.modelNameLabel") }}</span>
        <input
          type="text"
          class="glass-field-input"
          :value="settings.modelName"
          :placeholder="activeProvider.defaultModel || 'model-id'"
          @input="emit('update', { modelName: ($event.target as HTMLInputElement).value })"
        />
      </label>

      <div class="field-group">
        <span class="field-label">{{ t("model.apiKeyLabel") }}</span>
        <div class="key-input-row">
          <input
            :type="showKey ? 'text' : 'password'"
            class="glass-field-input"
            autocomplete="off"
            :aria-label="t('model.apiKeyLabel')"
            :value="settings.apiKey"
            :placeholder="t('model.apiKeyPlaceholder')"
            @input="emit('update', { apiKey: ($event.target as HTMLInputElement).value })"
          />
          <button type="button" class="toggle-key-btn" @click="showKey = !showKey">
            {{ showKey ? t("model.hideKey") : t("model.showKey") }}
          </button>
        </div>
      </div>

      <label class="field-group">
        <span class="field-label">{{ t("model.baseUrlLabel") }}</span>
        <input
          type="text"
          class="glass-field-input"
          :value="settings.baseUrl"
          :placeholder="activeProvider.defaultBaseUrl || t('model.baseUrlPlaceholder')"
          @input="emit('update', { baseUrl: ($event.target as HTMLInputElement).value })"
        />
      </label>

      <p class="saved-hint">{{ t("model.savedHint") }}</p>
    </section>
  </div>
</template>

<style scoped>
.model-settings {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 32px;
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-heading {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--anae-text-secondary);
}

.mode-cards {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mode-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 9px 11px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  text-align: left;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.mode-card:hover {
  border-color: var(--anae-border-strong);
  background: var(--anae-bg-control-hover);
}

.mode-card.active {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 65%, transparent);
  background: var(--anae-accent-primary-soft);
  box-shadow: var(--anae-glass-rim-subtle);
}

.mode-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.mode-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1.5px solid var(--anae-border-strong);
  flex-shrink: 0;
}

.mode-card.active .mode-dot {
  border-color: var(--anae-accent-primary);
  background: var(--anae-accent-primary);
  box-shadow: 0 0 8px color-mix(in srgb, var(--anae-accent-primary) 70%, transparent);
}

.mode-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.mode-desc {
  padding-left: 15px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--anae-text-muted);
}

.mode-card.active .mode-desc {
  color: var(--anae-text-secondary);
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--anae-text-secondary);
}

.glass-field-input {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-input);
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 11.5px;
  outline: none;
  transition: border-color 0.15s ease;
}

.glass-field-input:focus {
  border-color: var(--anae-border-focus);
}

.glass-field-input::placeholder {
  color: var(--anae-text-muted);
}

.key-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.toggle-key-btn {
  padding: 6px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 11px;
  white-space: nowrap;
  flex-shrink: 0;
}

.toggle-key-btn:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

.saved-hint {
  font-size: 10.5px;
  color: var(--anae-text-muted);
}
</style>
