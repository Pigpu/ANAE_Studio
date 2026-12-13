<script setup lang="ts">
/**
 * Model settings, backed by the M3-01 provider API.
 *
 * The panel keeps the existing Liquid Glass styling and layout, but the data
 * source changed: profiles, providers, models, capabilities and connection
 * tests all come from `/api/anae/v1/agent`. No key is ever read back from the
 * backend — only `hasApiKey` and `maskedKey` — and the browser never stores one.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";
import type { MessageKey } from "../i18n/index.ts";
import LiquidGlassMenu, { type LiquidMenuItem } from "../fx/glass/LiquidGlassMenu.vue";
import { agentErrorKey } from "../studio/agent/error-keys.ts";
import {
  WORK_MODE_OPTIONS,
  draftFromPreset,
  draftFromProfile,
  draftNeedsKey,
  draftToInput,
  describeEndpoint,
  emptyDraft,
  endpointPreview,
  hasErrors,
  providerPresets,
  validateDraft,
  type DraftErrors,
  type ProfileDraft,
} from "../studio/agent/settings-model.ts";
import type { AgentChat } from "../studio/agent/useAgentChat.ts";

const props = defineProps<{
  agent: AgentChat;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const showKey = ref(false);
const advancedOpen = ref(false);
const editing = ref(false);
const draft = ref<ProfileDraft>(emptyDraft());
const fieldErrors = ref<DraftErrors>({});
const pendingDelete = ref<string | null>(null);
const editorRef = ref<HTMLElement | null>(null);
const nameInputRef = ref<HTMLInputElement | null>(null);
const profilesRef = ref<HTMLElement | null>(null);
const saveNotice = ref<string | null>(null);
const submitError = ref<string | null>(null);
const statusTestResult = ref<{ ok: boolean; text: string } | null>(null);

const modeOptions = computed(() => WORK_MODE_OPTIONS.map((option) => ({
  id: option.id,
  title: props.t(option.titleKey as MessageKey),
  desc: props.t(option.descKey as MessageKey),
  active: props.agent.mode.value === option.id,
})));

const activeProfile = computed(() => props.agent.activeProfile.value);
const settings = computed(() => props.agent.settings.value);
const profiles = computed(() => props.agent.settings.value?.profiles ?? []);
const providers = computed(() => providerPresets(props.agent.providers.value));

const presetItems = computed<readonly LiquidMenuItem[]>(() =>
  providers.value.map((preset) => ({
    id: preset.id,
    label: preset.label,
    active: preset.id === draft.value.preset,
  })));

const activePreset = computed(() =>
  providers.value.find((preset) => preset.id === draft.value.preset) ?? null);

const canTestSaved = computed(() =>
  editing.value && draft.value.id !== undefined && draft.value.apiKey === "");

const statusLine = computed(() => {
  const value = settings.value;
  if (value === null) return "";
  const storage = value.keyStorage === "protected"
    ? props.t("model.keyStorage.protected")
    : props.t("model.keyStorage.session");
  const persistence = value.settingsPersistent
    ? props.t("model.persistence.saved")
    : props.t("model.persistence.session");
  return `${storage} · ${persistence}`;
});

const errorText = computed(() => {
  const error = props.agent.agentError.value;
  if (error === null) return null;
  const key = agentErrorKey(error.code);
  return key === null ? error.message : props.t(key);
});

const testResultText = computed(() => {
  const result = props.agent.testResult.value;
  if (result === null) return null;
  return result.message;
});

const testOk = computed(() => props.agent.testResult.value?.ok === true);

const errorDetail = computed(() => {
  const error = props.agent.agentError.value;
  return error?.detail ?? null;
});

const testDetail = computed(() => props.agent.testResult.value?.detail ?? null);

const statusTestText = computed(() => {
  const result = statusTestResult.value;
  if (result === null) return null;
  return result.text;
});

const buildTag = typeof __ANAE_BUILD__ === "string" ? __ANAE_BUILD__.slice(0, 16).replace("T", " ") : "";

const endpointPreviewText = computed(() => endpointPreview(draft.value));

onMounted(() => {
  if (props.agent.providers.value.length === 0) {
    void props.agent.refreshProviders();
  }
});

async function revealEditor(): Promise<void> {
  await nextTick();
  // The form is inserted below the saved-profile list inside a narrow dock; the
  // user must see it open, otherwise the button looks like it did nothing.
  editorRef.value?.scrollIntoView({ block: "start", behavior: "smooth" });
  nameInputRef.value?.focus({ preventScroll: true });
}

function beginCreate(presetId: string): void {
  const preset = providers.value.find((item) => item.id === presetId);
  if (preset === undefined) {
    draft.value = { ...emptyDraft("cloud"), preset: "custom", name: "" };
  } else {
    draft.value = draftFromPreset(preset, profiles.value.length + 1);
  }
  fieldErrors.value = {};
  editing.value = true;
  advancedOpen.value = false;
  showKey.value = false;
  submitError.value = null;
  statusTestResult.value = null;
  props.agent.clearError();
  props.agent.clearTestResult();
  void revealEditor();
}

function beginEdit(profileId: string): void {
  const profile = profiles.value.find((item) => item.id === profileId);
  if (profile === undefined) return;
  draft.value = draftFromProfile(profile);
  fieldErrors.value = {};
  editing.value = true;
  advancedOpen.value = profile.options.temperature !== undefined
    || profile.options.top_p !== undefined
    || profile.options.max_output_tokens !== undefined
    || profile.options.timeout_ms !== undefined;
  showKey.value = false;
  submitError.value = null;
  statusTestResult.value = null;
  props.agent.clearError();
  props.agent.clearTestResult();
  void revealEditor();
}

function cancelEdit(): void {
  editing.value = false;
  fieldErrors.value = {};
  pendingDelete.value = null;
  submitError.value = null;
  props.agent.clearError();
  props.agent.clearTestResult();
}

function selectProvider(providerId: string): void {
  const preset = providers.value.find((item) => item.id === providerId);
  if (preset === undefined) return;
  draft.value = {
    ...draft.value,
    preset: preset.id,
    kind: preset.kind,
    ...(preset.defaultBaseUrl !== "" ? { baseUrl: preset.defaultBaseUrl } : {}),
    ...(preset.defaultModel !== "" ? { modelId: preset.defaultModel } : {}),
  };
}

async function submit(): Promise<void> {
  const errors = validateDraft(draft.value);
  const existing = draft.value.id === undefined
    ? undefined
    : profiles.value.find((item) => item.id === draft.value.id);
  if (draftNeedsKey(draft.value, existing)) errors.apiKey = "apiKeyRequired";
  fieldErrors.value = errors;
  if (hasErrors(errors)) {
    const missing: string[] = [];
    if (errors.baseUrl) missing.push(props.t("model.baseUrlLabel"));
    if (errors.modelId) missing.push(props.t("model.modelNameLabel"));
    if (errors.apiKey) missing.push(props.t("model.apiKeyLabel"));
    submitError.value = missing.length > 0
      ? props.t("model.saveBlocked", { fields: missing.join(" / ") })
      : props.t("model.validationFailed");
    await revealEditor();
    return;
  }
  const input = draftToInput(draft.value);
  const saved = await props.agent.saveProfile(input, draft.value.id);
  if (!saved) {
    submitError.value = errorText.value ?? props.t("model.saveFailed");
    return;
  }
  submitError.value = null;
  statusTestResult.value = null;
  props.agent.clearTestResult();
  editing.value = false;
  advancedOpen.value = false;
  showKey.value = false;
  saveNotice.value = props.t("model.savedNotice");
  await nextTick();
  profilesRef.value?.scrollIntoView({ block: "start", behavior: "smooth" });
  window.setTimeout(() => {
    saveNotice.value = null;
  }, 4000);
}

async function testConnection(): Promise<void> {
  submitError.value = null;
  props.agent.clearError();
  if (canTestSaved.value && draft.value.id !== undefined) {
    await props.agent.testConnection({ profileId: draft.value.id });
    return;
  }
  const existing = draft.value.id === undefined
    ? undefined
    : profiles.value.find((item) => item.id === draft.value.id);
  if (draftNeedsKey(draft.value, existing)) {
    fieldErrors.value = { ...fieldErrors.value, apiKey: "apiKeyRequired" };
    return;
  }
  const input = draftToInput(draft.value);
  await props.agent.testConnection(input);
}

async function testSavedProfile(): Promise<void> {
  const profile = activeProfile.value;
  if (profile === null) return;
  statusTestResult.value = null;
  const result = await props.agent.testConnection({ profileId: profile.id });
  if (result === null) return;
  statusTestResult.value = {
    ok: result.ok,
    text: result.detail ? `${result.message} · ${result.detail}` : result.message,
  };
}

async function fetchModels(): Promise<void> {
  // List models for the *draft* fields: no save required. When editing a saved
  // profile and the key field is blank, the backend reuses the stored key for
  // this explicit request (only while the endpoint is unchanged).
  const input = {
    ...draftToInput(draft.value),
    ...(draft.value.id === undefined ? {} : { profileId: draft.value.id }),
  };
  await props.agent.loadModelsForDraft(input);
}

function useModel(modelId: string): void {
  draft.value = { ...draft.value, modelId };
}

async function activate(profileId: string): Promise<void> {
  pendingDelete.value = null;
  await props.agent.activateProfile(profileId);
}

async function remove(profileId: string): Promise<void> {
  if (pendingDelete.value !== profileId) {
    pendingDelete.value = profileId;
    return;
  }
  const removed = await props.agent.deleteProfile(profileId);
  if (removed) pendingDelete.value = null;
  if (draft.value.id === profileId) cancelEdit();
}

function setMode(mode: "manual" | "agent" | "advanced"): void {
  props.agent.setMode(mode);
}

watch(() => props.agent.settings.value?.notice, (notice) => {
  if (notice !== null && notice !== undefined) props.agent.clearError();
});

watch(draft, () => {
  if (submitError.value !== null) submitError.value = null;
}, { deep: true });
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
          :class="{ active: opt.active }"
          :aria-checked="opt.active"
          :data-agent-mode="opt.id"
          @click="setMode(opt.id)"
        >
          <span class="mode-top">
            <span class="mode-dot" aria-hidden="true"></span>
            <strong class="mode-title">{{ opt.title }}</strong>
          </span>
          <span class="mode-desc">{{ opt.desc }}</span>
        </button>
      </div>
    </section>

    <section ref="profilesRef" class="settings-section">
      <div class="section-head">
        <h4 class="section-heading">{{ t("model.sectionProfiles") }}</h4>
        <span class="section-meta">{{ profiles.length }}</span>
      </div>

      <p v-if="saveNotice" class="save-notice" role="status">{{ saveNotice }}</p>

      <div v-if="profiles.length === 0" class="empty-profiles">
        <strong>{{ t("model.profile.emptyTitle") }}</strong>
        <p>{{ t("model.profile.emptyHint") }}</p>
      </div>

      <ul v-else class="profile-list">
        <li
          v-for="profile in profiles"
          :key="profile.id"
          class="profile-row"
          :class="{ active: profile.id === settings?.activeProfileId }"
        >
          <button type="button" class="profile-main" @click="beginEdit(profile.id)">
            <span class="profile-top">
              <span class="profile-name">{{ profile.name }}</span>
              <span class="profile-kind" :class="`kind-${profile.kind}`">
                {{ t(`model.kind.${profile.kind}` as MessageKey) }}
              </span>
            </span>
            <span class="profile-meta">
              {{ describeEndpoint(profile) }} · {{ profile.modelId || t("model.modelMissing") }}
            </span>
            <span class="profile-key">
              <template v-if="profile.kind === 'mock'">{{ t("model.profile.mockMode") }}</template>
              <template v-else-if="profile.hasApiKey">
                {{ t("model.profile.keySaved", { masked: profile.maskedKey ?? "…" }) }}
              </template>
              <template v-else-if="profile.kind === 'local'">{{ t("model.profile.noKeyLocal") }}</template>
              <template v-else>{{ t("model.profile.noKey") }}</template>
            </span>
          </button>
          <div class="profile-actions">
            <span v-if="profile.id === settings?.activeProfileId" class="active-chip">
              {{ t("model.profile.active") }}
            </span>
            <button
              v-else-if="!profile.readOnly"
              type="button"
              class="mini-btn"
              :disabled="agent.busy.value"
              @click="activate(profile.id)"
            >
              {{ t("model.profile.activate") }}
            </button>
            <button
              v-if="!profile.readOnly"
              type="button"
              class="mini-btn danger"
              :disabled="agent.busy.value"
              @click="remove(profile.id)"
            >
              {{ pendingDelete === profile.id ? t("model.profile.confirmDelete") : t("model.profile.delete") }}
            </button>
            <span v-else class="active-chip">{{ t("model.profile.envReadOnly") }}</span>
          </div>
        </li>
      </ul>

      <div class="profile-create-row">
        <LiquidGlassMenu
          variant="select"
          :label="activePreset?.label ?? t('model.presetLabel')"
          :items="presetItems"
          :aria-label="t('model.presetLabel')"
          @select="selectProvider"
        />
        <button type="button" class="mini-btn primary" :disabled="agent.busy.value" @click="beginCreate(draft.preset)">
          ＋ {{ t("model.profile.add") }}
        </button>
      </div>
    </section>

    <section v-if="editing" ref="editorRef" class="settings-section editor">
      <div class="section-head">
        <h4 class="section-heading">
          {{ draft.id === undefined ? t("model.createTitle") : t("model.editTitle") }}
        </h4>
        <button type="button" class="mini-btn ghost" @click="cancelEdit">{{ t("model.cancel") }}</button>
      </div>

      <label class="field-group">
        <span class="field-label">{{ t("model.profileNameLabel") }}</span>
        <input
          ref="nameInputRef"
          type="text"
          class="glass-field-input"
          :value="draft.name"
          :maxlength="60"
          :placeholder="t('model.profileNamePlaceholder')"
          @input="draft = { ...draft, name: ($event.target as HTMLInputElement).value }"
        />
        <span v-if="fieldErrors.name" class="field-error">{{ t('model.error.nameTooLong') }}</span>
      </label>

      <div class="field-group">
        <span class="field-label">{{ t("model.providerLabel") }}</span>
        <LiquidGlassMenu
          variant="select"
          :label="activePreset?.label ?? t('model.presetLabel')"
          :items="presetItems"
          :aria-label="t('model.providerLabel')"
          @select="selectProvider"
        />
        <span v-if="activePreset" class="field-hint">{{ activePreset.note }}</span>
      </div>

      <label v-if="draft.kind !== 'mock'" class="field-group">
        <span class="field-label">{{ t("model.baseUrlLabel") }}</span>
        <input
          type="text"
          class="glass-field-input"
          :value="draft.baseUrl"
          :placeholder="activePreset?.defaultBaseUrl || 'https://api.example.com/v1'"
          @input="draft = { ...draft, baseUrl: ($event.target as HTMLInputElement).value }"
        />
        <span v-if="fieldErrors.baseUrl" class="field-error">{{ t(`model.error.${fieldErrors.baseUrl}` as MessageKey) }}</span>
        <span v-if="endpointPreviewText" class="field-hint endpoint-preview">
          {{ t("model.endpointPreview") }}：{{ endpointPreviewText }}
        </span>
      </label>

      <label class="field-group">
        <span class="field-label">{{ t("model.modelNameLabel") }}</span>
        <div class="field-inline">
          <input
            type="text"
            class="glass-field-input"
            :value="draft.modelId"
            :placeholder="activePreset?.defaultModel || 'model-id'"
            @input="draft = { ...draft, modelId: ($event.target as HTMLInputElement).value }"
          />
          <button type="button" class="mini-btn" :disabled="agent.modelsLoading.value" @click="fetchModels">
            {{ agent.modelsLoading.value ? t("model.modelsLoading") : t("model.fetchModels") }}
          </button>
        </div>
        <span v-if="fieldErrors.modelId" class="field-error">{{ t(`model.error.${fieldErrors.modelId}` as MessageKey) }}</span>
        <select
          v-if="agent.models.value.length > 0"
          class="glass-field-input model-select"
          :value="draft.modelId"
          @change="useModel(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="model in agent.models.value" :key="model.id" :value="model.id">{{ model.id }}</option>
        </select>
        <span v-else-if="agent.modelsSupported.value === false" class="field-hint">
          {{ agent.modelsMessage.value || t("model.modelsUnsupported") }}
        </span>
        <span v-else-if="agent.modelsSupported.value === true && agent.models.value.length === 0" class="field-hint">{{ t("model.modelsEmpty") }}</span>
      </label>

      <div v-if="draft.kind !== 'mock'" class="field-group">
        <span class="field-label">{{ t("model.apiKeyLabel") }}</span>
        <div class="key-input-row">
          <input
            :type="showKey ? 'text' : 'password'"
            class="glass-field-input"
            autocomplete="off"
            :aria-label="t('model.apiKeyLabel')"
            :value="draft.apiKey"
            :placeholder="draft.id !== undefined && (profiles.find((p) => p.id === draft.id)?.hasApiKey)
              ? t('model.apiKeyKeepHint')
              : t('model.apiKeyPlaceholder')"
            @input="draft = { ...draft, apiKey: ($event.target as HTMLInputElement).value }"
          />
          <button type="button" class="toggle-key-btn" @click="showKey = !showKey">
            {{ showKey ? t("model.hideKey") : t("model.showKey") }}
          </button>
        </div>
        <span class="field-hint">{{ t("model.apiKeySecurityHint") }}</span>
        <span v-if="fieldErrors.apiKey" class="field-error">{{ t(`model.error.${fieldErrors.apiKey}` as MessageKey) }}</span>
      </div>

      <div class="field-group thinking-toggle">
        <span class="field-label">{{ t("model.thinkingLabel") }}</span>
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="draft.thinking"
            @change="draft = { ...draft, thinking: ($event.target as HTMLInputElement).checked }"
          />
          <span>{{ t("model.thinkingEnable") }}</span>
        </label>
        <span class="field-hint">{{ t("model.thinkingHint") }}</span>
      </div>

      <button type="button" class="advanced-toggle" :aria-expanded="advancedOpen" @click="advancedOpen = !advancedOpen">
        {{ advancedOpen ? "▾" : "▸" }} {{ t("model.advanced") }}
      </button>

      <div v-if="advancedOpen" class="advanced-grid">
        <label class="field-group">
          <span class="field-label">{{ t("model.temperature") }}</span>
          <input
            type="number" step="0.1" min="0" max="2" class="glass-field-input"
            :value="draft.temperature" placeholder="—"
            @input="draft = { ...draft, temperature: ($event.target as HTMLInputElement).value }"
          />
        </label>
        <label class="field-group">
          <span class="field-label">{{ t("model.topP") }}</span>
          <input
            type="number" step="0.05" min="0" max="1" class="glass-field-input"
            :value="draft.topP" placeholder="—"
            @input="draft = { ...draft, topP: ($event.target as HTMLInputElement).value }"
          />
        </label>
        <label class="field-group">
          <span class="field-label">{{ t("model.maxOutputTokens") }}</span>
          <input
            type="number" step="1" min="1" max="32768" class="glass-field-input"
            :value="draft.maxOutputTokens" placeholder="—"
            @input="draft = { ...draft, maxOutputTokens: ($event.target as HTMLInputElement).value }"
          />
        </label>
        <label class="field-group">
          <span class="field-label">{{ t("model.timeoutMs") }}</span>
          <input
            type="number" step="1000" min="1000" max="600000" class="glass-field-input"
            :value="draft.timeoutMs" placeholder="120000"
            @input="draft = { ...draft, timeoutMs: ($event.target as HTMLInputElement).value }"
          />
        </label>
        <span v-if="fieldErrors.options" class="field-error options-error">
          {{ t(`model.error.${fieldErrors.options}` as MessageKey) }}
        </span>
      </div>

      <p v-if="canTestSaved" class="field-hint">{{ t("model.testSavedHint") }}</p>

      <p v-if="submitError" class="submit-error" role="alert">{{ submitError }}</p>

      <div class="editor-actions">
        <button type="button" class="mini-btn" :disabled="agent.testing.value" @click="testConnection">
          {{ agent.testing.value ? t("model.testing") : t("model.testConnection") }}
        </button>
        <button type="button" class="mini-btn primary" :disabled="agent.busy.value" @click="submit">
          {{ t("model.saveProfile") }}
        </button>
      </div>

      <div v-if="testResultText" class="test-result" :class="{ ok: testOk }" role="status">
        <strong>{{ testOk ? t("model.testSuccess") : t("model.testFailed") }}</strong>
        <span>{{ testResultText }}</span>
        <code v-if="!testOk && testDetail" class="test-detail">{{ testDetail }}</code>
      </div>
    </section>

    <section class="settings-section status-section">
      <h4 class="section-heading">{{ t("model.sectionStatus") }}</h4>
      <p class="status-line">{{ statusLine }}</p>
      <p v-if="activeProfile" class="status-line">
        {{ t("model.currentModel", { name: activeProfile.name, model: activeProfile.modelId || "—" }) }}
      </p>
      <p v-if="activeProfile" class="status-line status-endpoint">{{ activeProfile.baseUrl }}</p>
      <div v-if="activeProfile" class="status-test-row">
        <button type="button" class="mini-btn" :disabled="agent.testing.value" @click="testSavedProfile">
          {{ agent.testing.value ? t("model.testing") : t("model.statusTest") }}
        </button>
        <span v-if="statusTestResult" class="status-test-result" :class="{ ok: statusTestResult.ok }" role="status">
          {{ statusTestResult.text }}
        </span>
      </div>
      <div v-if="agent.capabilities.value" class="capability-chips">
        <span class="capability-chip" :class="{ on: agent.capabilities.value.streaming }">
          {{ t("model.capability.streaming") }}
        </span>
        <span class="capability-chip" :class="{ on: agent.capabilities.value.tools }">
          {{ t("model.capability.tools") }}
        </span>
        <span class="capability-chip" :class="{ on: agent.capabilities.value.model_listing }">
          {{ t("model.capability.modelList") }}
        </span>
        <span class="capability-chip" :class="{ on: agent.capabilities.value.usage_reporting }">
          {{ t("model.capability.usage") }}
        </span>
        <span class="capability-chip" :class="{ on: agent.capabilities.value.reasoning }">
          {{ t("model.capability.reasoning") }}
        </span>
      </div>
      <p v-if="settings?.notice" class="notice-line" role="status">{{ settings.notice }}</p>
      <p v-if="errorText" class="error-line" role="alert">{{ errorText }}</p>
      <code v-if="errorDetail" class="error-detail">{{ errorDetail }}</code>
      <p class="build-tag">build {{ buildTag }}</p>
      <p class="field-hint">{{ agent.capabilityNote.value }}</p>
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

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.section-heading {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--anae-text-secondary);
}

.section-meta {
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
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

.empty-profiles {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px dashed var(--anae-border-default);
  background: var(--anae-bg-panel-alt);
}

.empty-profiles strong {
  font-size: 12px;
  color: var(--anae-text-primary);
}

.empty-profiles p {
  font-size: 11px;
  line-height: 1.5;
  color: var(--anae-text-muted);
}

.profile-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
}

.profile-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
}

.profile-row.active {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 50%, transparent);
  background: var(--anae-accent-primary-soft);
}

.profile-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
}

.profile-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.profile-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.profile-kind {
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-well);
  color: var(--anae-text-muted);
  font-size: 9.5px;
  font-family: var(--anae-font-mono);
}

.profile-kind.kind-local {
  color: var(--anae-signal-audio);
}

.profile-kind.kind-mock {
  color: var(--anae-accent-danger);
}

.profile-meta,
.profile-key {
  font-size: 10.5px;
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  word-break: break-all;
}

.profile-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.active-chip {
  font-size: 9.5px;
  color: var(--anae-accent-primary);
  font-weight: 600;
}

.profile-create-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.profile-create-row > :first-child {
  flex: 1 1 auto;
  min-width: 0;
}

.preset-select {
  cursor: pointer;
}

.endpoint-preview {
  font-family: var(--anae-font-mono);
  word-break: break-all;
}

.thinking-toggle {
  grid-column: 1 / -1;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  color: var(--anae-text-primary);
}

.checkbox-row input {
  width: 14px;
  height: 14px;
  accent-color: var(--anae-accent-primary);
}

.mini-btn {
  padding: 4px 9px;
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

.mini-btn.primary {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 60%, transparent);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
  font-weight: 600;
}

.mini-btn.danger {
  border-color: rgba(255, 69, 58, 0.42);
  background: rgba(255, 69, 58, 0.1);
  color: var(--anae-accent-danger);
}

.mini-btn.ghost {
  border-style: dashed;
}

.mini-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.editor {
  padding: 10px;
  border-radius: var(--anae-radius-md);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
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

.field-inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.field-inline > :first-child {
  flex: 1 1 auto;
  min-width: 0;
}

.field-hint {
  font-size: 10px;
  line-height: 1.45;
  color: var(--anae-text-muted);
}

.field-error {
  font-size: 10.5px;
  color: var(--anae-accent-danger);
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

.model-select {
  margin-top: 2px;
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

.advanced-toggle {
  align-self: flex-start;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--anae-text-secondary);
  font-size: 11px;
  font-weight: 500;
}

.advanced-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.options-error {
  grid-column: 1 / -1;
}

.editor-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

.submit-error {
  padding: 7px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid rgba(255, 69, 58, 0.4);
  background: rgba(255, 69, 58, 0.08);
  color: var(--anae-accent-danger);
  font-size: 11px;
  line-height: 1.45;
}

.status-endpoint {
  word-break: break-all;
}

.status-test-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex-wrap: wrap;
}

.status-test-result {
  flex: 1 1 140px;
  font-size: 10px;
  line-height: 1.45;
  color: var(--anae-accent-danger);
  word-break: break-word;
}

.status-test-result.ok {
  color: var(--anae-accent-play);
}

.build-tag {
  font-family: var(--anae-font-mono);
  font-size: 9px;
  color: var(--anae-text-muted);
  opacity: 0.7;
}

.test-result {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid rgba(255, 69, 58, 0.35);
  background: rgba(255, 69, 58, 0.08);
  font-size: 11px;
  color: var(--anae-text-secondary);
}

.test-result.ok {
  border-color: color-mix(in srgb, var(--anae-accent-play) 45%, transparent);
  background: color-mix(in srgb, var(--anae-accent-play) 10%, transparent);
}

.test-result strong {
  color: var(--anae-text-primary);
  font-size: 11px;
}

.test-detail,
.error-detail {
  display: block;
  font-family: var(--anae-font-mono);
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--anae-text-muted);
  word-break: break-all;
  white-space: pre-wrap;
}

.status-section {
  padding-top: 4px;
  border-top: 1px solid var(--anae-border-subtle);
}

.status-line {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  word-break: break-all;
}

.capability-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.capability-chip {
  padding: 2px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  color: var(--anae-text-muted);
  font-size: 9.5px;
  text-decoration: line-through;
}

.capability-chip.on {
  border-color: color-mix(in srgb, var(--anae-accent-play) 40%, transparent);
  color: var(--anae-text-secondary);
  text-decoration: none;
}

.notice-line {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--anae-text-secondary);
}

.save-notice {
  padding: 7px 10px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid color-mix(in srgb, var(--anae-accent-play) 45%, transparent);
  background: color-mix(in srgb, var(--anae-accent-play) 12%, transparent);
  color: var(--anae-text-primary);
  font-size: 11px;
}

.error-line {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--anae-accent-danger);
}
</style>
