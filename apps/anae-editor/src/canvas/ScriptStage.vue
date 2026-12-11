<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ModuleDefinition, SoundGraph } from "../../../../packages/anae-api-client/src/index.ts";
import type { MessageKey } from "../i18n/index.ts";
import { generateProjectPython, tokenizePythonLine } from "../studio/script/soundGraphToPython.ts";

const props = defineProps<{
  graph: SoundGraph | null;
  modules: readonly ModuleDefinition[];
  agentCode: string;
  sourceMode: "graph" | "agent";
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();

const codeText = ref("");
const generatedCode = computed(() => generateProjectPython(props.graph, props.modules));

// Keep editor synced with authoritative SoundGraph changes or explicit Agent script preview
watch(
  [generatedCode, () => props.sourceMode, () => props.agentCode] as const,
  ([gen, mode, agent]) => {
    if (mode === "agent" && agent.length > 0) {
      codeText.value = agent;
    } else {
      codeText.value = gen;
    }
  },
  { immediate: true },
);

const lines = computed(() => codeText.value.split("\n"));

const highlightedLines = computed(() =>
  lines.value.map((line, index) => ({
    num: index + 1,
    tokens: tokenizePythonLine(line),
  })),
);

function onInput(event: Event): void {
  codeText.value = (event.target as HTMLTextAreaElement).value;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Tab") return;
  event.preventDefault();
  const el = event.target as HTMLTextAreaElement;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  codeText.value = `${codeText.value.slice(0, start)}    ${codeText.value.slice(end)}`;
  requestAnimationFrame(() => {
    el.selectionStart = start + 4;
    el.selectionEnd = start + 4;
  });
}
</script>

<template>
  <div class="script-stage">
    <div class="code-editor-card" data-script-view="editable-highlighted">
      <div class="editor-grid">
        <div class="editor-gutter" aria-hidden="true">
          <span v-for="line in highlightedLines" :key="line.num" class="line-no">{{ line.num }}</span>
        </div>

        <div class="editor-stack">
          <!-- Live syntax-highlighted visual layer matching Project Code style -->
          <pre class="code-highlight" aria-hidden="true"><code><span
            v-for="line in highlightedLines"
            :key="line.num"
            class="code-line"
          ><template
            v-for="(tok, tIdx) in line.tokens"
            :key="tIdx"
          ><span :class="`tok-${tok.kind}`">{{ tok.text }}</span></template>{{ line.tokens.length === 0 ? " " : "" }}</span></code></pre>

          <!-- Transparent editable textarea aligned 1:1 over highlight layer -->
          <textarea
            id="script-editor"
            class="code-textarea"
            :value="codeText"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :aria-label="t('canvas.mode.script')"
            @input="onInput"
            @keydown="onKeyDown"
          ></textarea>
        </div>
      </div>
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
  padding: 14px 16px 88px;
  background-color: var(--anae-bg-canvas);
  background-image:
    radial-gradient(circle at 15% 18%, var(--anae-ambient-1), transparent 44%),
    radial-gradient(circle at 85% 78%, var(--anae-ambient-2), transparent 46%);
  overflow: hidden;
}

.code-editor-card {
  flex: 1 1 auto;
  min-height: 0;
  border-radius: var(--anae-radius-md);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-card);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), var(--anae-shadow-card);
  overflow: auto;
}

.editor-grid {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr);
  min-height: 100%;
  align-items: stretch;
}

.editor-gutter {
  display: flex;
  flex-direction: column;
  padding: 14px 12px 14px 0;
  border-right: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-card-header);
  font-family: var(--anae-font-mono);
  font-size: 13px;
  line-height: 1.65;
  text-align: right;
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.line-no {
  color: var(--anae-text-muted);
  opacity: 0.65;
}

.editor-stack {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 100%;
}

.code-highlight,
.code-textarea {
  grid-area: 1 / 1;
  margin: 0;
  padding: 14px 18px;
  border: 0;
  font-family: var(--anae-font-mono);
  font-size: 13px;
  line-height: 1.65;
  letter-spacing: 0;
  tab-size: 4;
  white-space: pre;
  word-wrap: normal;
  overflow-wrap: normal;
}

.code-highlight {
  pointer-events: none;
  user-select: none;
  background: transparent;
}

.code-line {
  display: block;
  min-height: 1.65em;
}

.code-textarea {
  width: 100%;
  height: 100%;
  min-height: 100%;
  resize: none;
  outline: none;
  overflow: hidden;
  background: transparent;
  color: transparent;
  -webkit-text-fill-color: transparent;
  caret-color: var(--anae-text-primary);
}

.code-textarea::selection {
  background: color-mix(in srgb, var(--anae-accent-primary) 32%, transparent);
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
</style>
