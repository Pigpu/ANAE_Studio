<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BrandLogo from "../components/BrandLogo.vue";
import LiquidGlassTabs, { type LiquidGlassTabOption } from "../fx/glass/LiquidGlassTabs.vue";
import { SUPPORTED_LOCALES, type Locale, type MessageKey } from "../i18n/index.ts";
import type { StudioTheme } from "../studio/store/useStudio.ts";

export type ActiveModalKind = "open" | "saveAs" | "settings" | "plugins" | "about" | null;

const props = defineProps<{
  kind: ActiveModalKind;
  recentPaths: readonly string[];
  currentPath: string | null;
  moduleCount: number;
  theme: StudioTheme;
  locale: Locale;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "open-path", path: string): void;
  (e: "save-as", path: string): void;
  (e: "set-theme", theme: StudioTheme): void;
  (e: "set-locale", locale: Locale): void;
  (e: "open-model-settings"): void;
}>();

const pathDraft = ref("");

const themeTabOptions = computed<readonly LiquidGlassTabOption[]>(() => [
  { id: "light", label: props.t("topbar.themeLight") },
  { id: "dark", label: props.t("topbar.themeDark") },
]);

const localeTabOptions = computed<readonly LiquidGlassTabOption[]>(() =>
  SUPPORTED_LOCALES.map((loc) => ({ id: loc.id, label: loc.label })),
);

watch(
  () => props.kind,
  (next) => {
    if (next === "open") {
      pathDraft.value = props.currentPath ?? props.recentPaths[0] ?? "combined.soundgraph.json";
    } else if (next === "saveAs") {
      pathDraft.value = props.currentPath ?? "untitled.soundgraph.json";
    }
  },
);

function submitOpen(): void {
  const trimmed = pathDraft.value.trim();
  if (trimmed === "") return;
  emit("open-path", trimmed);
  emit("close");
}

function submitSaveAs(): void {
  const trimmed = pathDraft.value.trim();
  if (trimmed === "") return;
  const finalPath = trimmed.endsWith(".soundgraph.json") ? trimmed : `${trimmed}.soundgraph.json`;
  emit("save-as", finalPath);
  emit("close");
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="kind !== null" class="modal-backdrop" @pointerdown.self="emit('close')">
        <div class="modal-sheet" :class="`modal-${kind}`" role="dialog" aria-modal="true">
          <header class="modal-head">
            <h3 class="modal-title">
              {{
                kind === "open"
                  ? t("modal.open.title")
                  : kind === "saveAs"
                    ? t("modal.saveAs.title")
                    : kind === "settings"
                      ? t("modal.settings.title")
                      : kind === "plugins"
                        ? t("modal.plugins.title")
                        : t("modal.about.title")
              }}
            </h3>
            <button type="button" class="modal-close" :aria-label="t('modal.close')" @click="emit('close')">×</button>
          </header>

          <!-- Open Project Modal -->
          <div v-if="kind === 'open'" class="modal-body">
            <input
              v-model="pathDraft"
              type="text"
              class="modal-input"
              :placeholder="t('modal.open.placeholder')"
              @keydown.enter.prevent="submitOpen"
            />
            <div v-if="recentPaths.length > 0" class="quick-list">
              <span class="quick-label">{{ t("modal.open.recentLabel") }}</span>
              <div class="quick-chips">
                <button
                  v-for="item in recentPaths"
                  :key="item"
                  type="button"
                  class="quick-chip"
                  @click="emit('open-path', item); emit('close')"
                >
                  {{ item }}
                </button>
              </div>
            </div>
            <footer class="modal-foot">
              <button type="button" class="btn-secondary" @click="emit('close')">{{ t("modal.cancel") }}</button>
              <button type="button" class="btn-primary" @click="submitOpen">{{ t("modal.confirm") }}</button>
            </footer>
          </div>

          <!-- Save As Modal -->
          <div v-else-if="kind === 'saveAs'" class="modal-body">
            <input
              v-model="pathDraft"
              type="text"
              class="modal-input"
              :placeholder="t('modal.saveAs.placeholder')"
              @keydown.enter.prevent="submitSaveAs"
            />
            <footer class="modal-foot">
              <button type="button" class="btn-secondary" @click="emit('close')">{{ t("modal.cancel") }}</button>
              <button type="button" class="btn-primary" @click="submitSaveAs">{{ t("modal.confirm") }}</button>
            </footer>
          </div>

          <!-- General + Model Settings Modal -->
          <div v-else-if="kind === 'settings'" class="modal-body settings-modal-body">
            <div class="pref-row">
              <span class="pref-label">{{ t("modal.settings.appearance") }}</span>
              <LiquidGlassTabs
                compact
                :model-value="theme"
                :options="themeTabOptions"
                :dark="theme === 'dark'"
                :surface-hex="theme === 'dark' ? '#16171d' : '#f7f8fb'"
                :aria-label="t('modal.settings.appearance')"
                @update:model-value="(id) => emit('set-theme', id as StudioTheme)"
              />
            </div>

            <div class="pref-row">
              <span class="pref-label">{{ t("modal.settings.language") }}</span>
              <LiquidGlassTabs
                compact
                :model-value="locale"
                :options="localeTabOptions"
                :dark="theme === 'dark'"
                :surface-hex="theme === 'dark' ? '#16171d' : '#f7f8fb'"
                :aria-label="t('modal.settings.language')"
                @update:model-value="(id) => emit('set-locale', id as Locale)"
              />
            </div>

            <div class="modal-divider"></div>

            <!-- Model settings live in the right dock (M3-01); this modal only
                 points there instead of duplicating a second settings surface. -->
            <div class="model-entry">
              <div class="model-entry-copy">
                <strong>{{ t("modal.settings.modelTitle") }}</strong>
                <p>{{ t("modal.settings.modelHint") }}</p>
              </div>
              <button type="button" class="btn-primary" @click="emit('open-model-settings')">
                {{ t("modal.settings.openModel") }}
              </button>
            </div>
          </div>

          <!-- Plugins Modal -->
          <div v-else-if="kind === 'plugins'" class="modal-body">
            <div class="plugin-card">
              <div class="plugin-row">
                <strong>{{ t("modal.plugins.loadedTitle") }}</strong>
                <span class="plugin-badge">{{ t("modal.plugins.loadedMeta", { count: moduleCount }) }}</span>
              </div>
            </div>
            <div class="plugin-card reserved">
              <strong>{{ t("modal.plugins.extTitle") }}</strong>
              <p>{{ t("modal.plugins.extReserved") }}</p>
            </div>
          </div>

          <!-- About ANAE Studio Modal -->
          <div v-else-if="kind === 'about'" class="modal-body about-body">
            <div class="about-hero">
              <BrandLogo :height="28" />
              <div>
                <h4 class="about-name">{{ t("app.title") }}</h4>
                <p class="about-tagline">{{ t("modal.about.tagline") }}</p>
              </div>
            </div>

            <dl class="about-meta">
              <div class="about-row">
                <dt>{{ t("modal.about.version") }}</dt>
                <dd><code>{{ t("app.version") }}</code></dd>
              </div>
              <div class="about-row">
                <dt>{{ t("modal.about.authors") }}</dt>
                <dd>{{ t("modal.about.authorsValue") }}</dd>
              </div>
              <div class="about-row">
                <dt>{{ t("modal.about.repo") }}</dt>
                <dd>
                  <a
                    href="https://github.com/cks-aoba/ANAE_Studio"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="about-link"
                  >
                    github.com/cks-aoba/ANAE_Studio ↗
                  </a>
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.36);
  backdrop-filter: blur(10px);
}

.modal-sheet {
  display: flex;
  flex-direction: column;
  width: min(460px, 100%);
  max-height: 82vh;
  border-radius: 20px;
  border: 1px solid var(--anae-glass-pill-border);
  background: color-mix(in srgb, var(--anae-bg-topbar) 95%, var(--anae-bg-card-solid));
  box-shadow: var(--anae-glass-rim-top), var(--anae-shadow-elevated);
  backdrop-filter: blur(28px) saturate(180%);
  overflow: hidden;
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--anae-border-subtle);
}

.modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.modal-close {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 16px;
  line-height: 1;
}

.modal-close:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
}

.modal-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px 18px;
  overflow-y: auto;
}

.modal-input {
  width: 100%;
  padding: 9px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-input);
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 12px;
  outline: none;
}

.modal-input:focus {
  border-color: var(--anae-border-focus);
}

.quick-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.quick-label {
  font-size: 11px;
  color: var(--anae-text-muted);
}

.quick-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quick-chip {
  padding: 5px 10px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 11px;
}

.quick-chip:hover {
  border-color: var(--anae-accent-primary);
  background: var(--anae-accent-primary-soft);
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.btn-secondary {
  padding: 6px 14px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.btn-primary {
  padding: 6px 16px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid color-mix(in srgb, var(--anae-accent-primary) 70%, transparent);
  background: var(--anae-accent-primary);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
}

.pref-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pref-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--anae-text-primary);
}

.modal-divider {
  height: 1px;
  background: var(--anae-border-subtle);
}

.model-entry {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
}

.model-entry-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.model-entry-copy strong {
  font-size: 12.5px;
  color: var(--anae-text-primary);
}

.model-entry-copy p {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--anae-text-muted);
}

.model-entry .btn-primary {
  align-self: flex-start;
}

.plugin-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
}

.plugin-card.reserved {
  border-style: dashed;
}

.plugin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.plugin-card strong {
  font-size: 12.5px;
  color: var(--anae-text-primary);
}

.plugin-card p {
  font-size: 11.5px;
  color: var(--anae-text-muted);
}

.plugin-badge {
  padding: 2px 8px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
  font-family: var(--anae-font-mono);
  font-size: 10.5px;
  font-weight: 600;
}

.about-hero {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.about-name {
  font-size: 16px;
  font-weight: 700;
  color: var(--anae-text-primary);
}

.about-tagline {
  font-size: 11.5px;
  color: var(--anae-text-muted);
}

.about-meta {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
}

.about-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.about-row dt {
  color: var(--anae-text-muted);
}

.about-row dd {
  color: var(--anae-text-primary);
  font-weight: 500;
}

.about-link {
  color: var(--anae-accent-primary);
  text-decoration: none;
  font-family: var(--anae-font-mono);
  font-size: 11.5px;
}

.about-link:hover {
  text-decoration: underline;
}

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.18s ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}
</style>
