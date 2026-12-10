<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ModuleDefinition, SoundGraph } from "../../../../packages/anae-api-client/src/index.ts";
import LiquidSegmentedTabs, { type SegmentedTabOption } from "../fx/glass/LiquidSegmentedTabs.vue";
import type { MessageKey } from "../i18n/index.ts";
import { generateProjectPython, tokenizePythonLine } from "../studio/script/soundGraphToPython.ts";

export type ScriptSubView = "generated" | "user" | "agent";

const props = defineProps<{
  graph: SoundGraph | null;
  modules: readonly ModuleDefinition[];
  agentCode: string;
  activeView: ScriptSubView;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const emit = defineEmits<{
  (e: "update:activeView", view: ScriptSubView): void;
  (e: "switch-to-draw"): void;
}>();

const copied = ref(false);
const userScript = ref("");
const userEdited = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const generatedCode = computed(() => generateProjectPython(props.graph, props.modules));

// Seed User Script from current graph until the user edits it; thereafter preserve user's own script.
watch(
  generatedCode,
  (code) => {
    if (!userEdited.value) {
      userScript.value = code;
    }
  },
  { immediate: true },
);

const subViewOptions = computed<readonly SegmentedTabOption[]>(() => [
  { id: "generated", label: props.t("placeholder.code.tabGenerated") },
  { id: "user", label: props.t("placeholder.code.tabUser") },
  {
    id: "agent",
    label: props.t("placeholder.code.tabAgent"),
    ...(props.agentCode.length > 0 ? { badge: "AI" } : {}),
  },
]);

const displayCode = computed(() => {
  if (props.activeView === "generated") return generatedCode.value;
  if (props.activeView === "user") return userScript.value;
  return props.agentCode || props.t("script.agentEmpty");
});

const highlightedLines = computed(() =>
  displayCode.value.split("\n").map((line, index) => ({
    num: index + 1,
    tokens: tokenizePythonLine(line),
  })),
);

const userLineCount = computed(() => Math.max(1, userScript.value.split("\n").length));

async function copyCurrentCode(): Promise<void> {
  try {
    await navigator.clipboard?.writeText(displayCode.value);
    copied.value = true;
    if (copyTimer !== null) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    copied.value = false;
  }
}

function resetUserFromGraph(): void {
  userScript.value = generatedCode.value;
  userEdited.value = false;
}

function onUserInput(e: Event): void {
  userScript.value = (e.target as HTMLTextAreaElement).value;
  userEdited.value = true;
}

function onUserKeyDown(e: KeyboardEvent): void {
  if (e.key !== "Tab") return;
  e.preventDefault();
  const el = e.target as HTMLTextAreaElement;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  userScript.value = `${userScript.value.slice(0, start)}    ${userScript.value.slice(end)}`;
  userEdited.value = true;
  requestAnimationFrame(() => {
    el.selectionStart = start + 4;
    el.selectionEnd = start + 4;
  });
}
</script>

<template>
  <div class="script-stage">
    <div class="script-toolbar">
      <LiquidSegmentedTabs
        :model-value="activeView"
        :options="subViewOptions"
        :aria-label="t('script.subTabsAria')"
        @update:model-value="(id) => emit('update:activeView', id as ScriptSubView)"
      />

      <div class="script-actions">
        <span class="sync-pill" :class="{ live: activeView === 'generated' && graph !== null }">
          <span class="sync-dot" aria-hidden="true"></span>
          {{
            activeView === "generated"
              ? graph !== null
                ? t("script.liveSynced", { rev: graph.revision })
                : t("script.noProject")
              : activeView === "user"
                ? t("script.userPreserved")
                : t("script.agentPreviewTag")
          }}
        </span>

        <button
          v-if="activeView === 'user' && userEdited"
          type="button"
          class="script-btn"
          @click="resetUserFromGraph"
        >
          {{ t("script.resetFromGraph") }}
        </button>

        <button type="button" class="script-btn" @click="copyCurrentCode">
          {{ copied ? t("script.copied") : t("script.copy") }}
        </button>
      </div>
    </div>

    <div class="script-notice">
      <span class="notice-badge">Python SDK</span>
      <span class="notice-text">
        {{
          activeView === "generated"
            ? t("script.hintGenerated")
            : activeView === "user"
              ? t("script.hintUser")
              : t("script.hintAgent")
        }}
      </span>
      <button type="button" class="notice-link" @click="emit('switch-to-draw')">
        {{ t("script.backToDraw") }}
      </button>
    </div>

    <!-- Read-only syntax-highlighted live code view (Project Code & Agent Code) -->
    <div v-if="activeView !== 'user'" class="code-viewer" data-script-view="readonly">
      <pre class="code-pre"><code><span
        v-for="line in highlightedLines"
        :key="line.num"
        class="code-line"
      ><span class="line-no">{{ line.num }}</span><span class="line-body"><template
        v-for="(tok, tIdx) in line.tokens"
        :key="tIdx"
      ><span :class="`tok-${tok.kind}`">{{ tok.text }}</span></template></span></span></code></pre>
    </div>

    <!-- Editable User Script scratchpad (preserved separately from generated code) -->
    <div v-else class="code-editor-wrap" data-script-view="editor">
      <div class="editor-gutter" aria-hidden="true">
        <span v-for="n in userLineCount" :key="n">{{ n }}</span>
      </div>
      <textarea
        class="code-textarea"
        :value="userScript"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        :aria-label="t('placeholder.code.tabUser')"
        @input="onUserInput"
        @keydown="onUserKeyDown"
      ></textarea>
    </div>
  </div>
</template>

<style scoped>
.script-stage {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 14px 18px 92px;
  gap: 10px;
  background-color: var(--anae-bg-canvas);
  background-image:
    radial-gradient(circle at 15% 18%, var(--anae-ambient-1), transparent 44%),
    radial-gradient(circle at 85% 78%, var(--anae-ambient-2), transparent 46%);
  overflow: hidden;
}

.script-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}

.script-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-family: var(--anae-font-mono);
  font-size: 10.5px;
}

.sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--anae-text-muted);
}

.sync-pill.live .sync-dot {
  background: var(--anae-accent-play);
  box-shadow: 0 0 8px var(--anae-accent-play);
}

.script-btn {
  padding: 4px 11px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 11px;
  font-weight: 500;
  transition: color 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}

.script-btn:hover {
  color: var(--anae-text-primary);
  border-color: var(--anae-border-strong);
  background: var(--anae-bg-control-hover);
}

.script-notice {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-panel-alt);
  font-size: 11.5px;
  color: var(--anae-text-secondary);
  flex: 0 0 auto;
}

.notice-badge {
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid color-mix(in srgb, var(--anae-accent-primary) 42%, transparent);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
  font-family: var(--anae-font-mono);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.notice-text {
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.45;
}

.notice-link {
  padding: 3px 9px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-primary);
  font-size: 11px;
  white-space: nowrap;
  flex-shrink: 0;
}

.notice-link:hover {
  border-color: var(--anae-border-strong);
}

.code-viewer,
.code-editor-wrap {
  flex: 1 1 auto;
  min-height: 0;
  border-radius: var(--anae-radius-md);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-card);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-card);
  overflow: auto;
}

.code-pre {
  margin: 0;
  padding: 14px 0;
  font-family: var(--anae-font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  tab-size: 4;
}

.code-line {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  padding: 0 16px 0 0;
}

.code-line:hover {
  background: var(--anae-bg-control);
}

.line-no {
  padding-right: 12px;
  text-align: right;
  color: var(--anae-text-muted);
  user-select: none;
  font-variant-numeric: tabular-nums;
  opacity: 0.65;
}

.line-body {
  white-space: pre;
}

.tok-keyword {
  color: #c084fc;
  font-weight: 500;
}

.tok-string {
  color: #34d399;
}

.tok-number {
  color: #fbbf24;
}

.tok-comment {
  color: var(--anae-text-muted);
  font-style: italic;
}

.tok-call {
  color: #38bdf8;
}

.tok-ident {
  color: var(--anae-text-primary);
}

.tok-punct {
  color: var(--anae-text-secondary);
}

:global([data-theme="light"]) .tok-keyword {
  color: #7c3aed;
}

:global([data-theme="light"]) .tok-string {
  color: #059669;
}

:global([data-theme="light"]) .tok-number {
  color: #b45309;
}

:global([data-theme="light"]) .tok-call {
  color: #0284c7;
}

.code-editor-wrap {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: stretch;
}

.editor-gutter {
  display: flex;
  flex-direction: column;
  padding: 14px 12px 14px 0;
  border-right: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-card-header);
  color: var(--anae-text-muted);
  font-family: var(--anae-font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  text-align: right;
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.code-textarea {
  width: 100%;
  min-height: 100%;
  padding: 14px 16px;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  resize: none;
  outline: none;
  white-space: pre;
  overflow-x: auto;
}
</style>
