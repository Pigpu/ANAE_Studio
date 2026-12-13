<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch, type Ref } from "vue";
import type { ModuleDefinition, SoundGraph } from "../../../../packages/anae-api-client/src/index.ts";
import type { MessageKey } from "../i18n/index.ts";
import type { useStudio } from "../studio/store/useStudio.ts";
import { tokenizePythonLine } from "../studio/script/soundGraphToPython.ts";

const props = defineProps<{
  graph: SoundGraph | null;
  modules: readonly ModuleDefinition[];
  agentCode: string;
  sourceMode: "graph" | "agent";
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>();


const studio = inject<ReturnType<typeof useStudio>>("scriptStudio")!;
const mode = inject<Ref<string>>("scriptMode")!;
const state = computed(() => studio.snapshot.value.authoritative);
const revision = computed(() => state.value.revision?.graphRevision);
const session = computed(() => state.value.sessionId);
const draft = ref("");
const original = ref("");
const base = ref<number>();
const dirty = computed(() => draft.value !== original.value);
const stale = computed(() => base.value !== revision.value);
const saving = ref(false);
const message = ref("");
const editing = computed(() => !studio.snapshot.value.ephemeral.definitionEditor && props.sourceMode === "graph" && base.value !== undefined && !saving.value);
const codeText = computed({
  get: () => props.sourceMode === "agent" ? props.agentCode : draft.value,
  set: (value: string) => { draft.value = value; message.value = ""; },
});
const auto = ref(false);
watch(dirty, value => { studio.scriptDirty.value = value; }, { flush: "sync" });
let generation = 0;
async function loadSource() {
  const id = session.value;
  if (!id) return;
  const token = ++generation;
  message.value = "";
  try {
    const result = await studio.readScript(id);
    if (token !== generation || id !== session.value || dirty.value) return;
    original.value = draft.value = result.source;
    base.value = result.revision.graphRevision;
  } catch (err) {
    if (token === generation) message.value = String(err);
  }
}
watch(session, () => {
  generation++;
  original.value = draft.value = "";
  base.value = undefined;
  message.value = "";
  auto.value = false;
});
watch([draft, auto, mode, () => props.sourceMode], (_, __, clean) => {
  if (!auto.value || !dirty.value || mode.value !== "script" || props.sourceMode !== "graph") return;
  const timer = window.setTimeout(() => void apply(), 900);
  clean(() => window.clearTimeout(timer));
});
watch([mode, session, revision, () => props.sourceMode], () => {
  if (mode.value === "script" && props.sourceMode === "graph" && !dirty.value && !saving.value && stale.value) void loadSource();
}, { immediate: true });
function reload() {
  if (dirty.value && !window.confirm(props.t("edit.discard"))) return;
  draft.value = original.value;
  void loadSource();
}
async function apply() {
  const id = session.value;
  if (!id || !editing.value || !dirty.value || stale.value || base.value === undefined || studio.snapshot.value.ephemeral.busy) return;
  saving.value = true;
  try {
    const ok = await studio.applyScript(id, base.value, draft.value);
    if (session.value !== id) return;
    if (ok) {
      original.value = draft.value;
      base.value = revision.value;
      message.value = props.t("edit.applied");
    } else message.value = studio.snapshot.value.ephemeral.error ?? props.t("edit.stale");
  } finally { saving.value = false; }
}
function guard(event: BeforeUnloadEvent) {
  if (dirty.value) { event.preventDefault(); event.returnValue = ""; }
}
window.addEventListener("beforeunload", guard);
onBeforeUnmount(() => window.removeEventListener("beforeunload", guard));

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
  if (!editing.value) return;
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    void apply();
    return;
  }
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
    <div v-if="studio.snapshot.value.ephemeral.definitionEditor" class="script-tools readonly">{{ t("edit.rootOnly") }}</div>
    <div v-else-if="sourceMode === 'graph'" class="script-tools">
      <label :title="t('edit.auto')">
        <input v-model="auto" type="checkbox" :aria-label="t('edit.auto')" />
        <svg viewBox="0 0 20 20"><path d="M11 2 4 11h5l-1 7 8-10h-6z"/></svg>
      </label>
      <button type="button" :aria-label="t('edit.reload')" :title="t('edit.reload')" :disabled="saving" @click="reload">
        <svg viewBox="0 0 20 20"><path d="M4 8a6.5 6.5 0 1 1 .5 5M4 3v5h5"/></svg>
      </button>
      <button id="apply-script" type="button" :title="t('edit.apply') + ' · Ctrl + Enter'" :aria-label="t('edit.apply')" :disabled="!editing || !dirty || stale || studio.snapshot.value.ephemeral.busy" @click="apply">
        <svg viewBox="0 0 20 20"><path d="m5 3 11 7-11 7z" fill="currentColor" stroke="none"/></svg>
      </button>
      <span v-if="dirty && (stale || message)" role="status">{{ stale ? t("edit.stale") : message }}</span>
      <i v-else-if="dirty" :title="t('edit.dirty')"></i>
    </div>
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
            id="script-editor" :readonly="!editing"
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
.script-tools {
  position:absolute;top:24px;right:32px;z-index:3;
  display:flex;align-items:center;gap:2px;padding:3px;
  font-size:11px;color:var(--anae-text-secondary);background:var(--anae-glass-bar-surface);
  border:1px solid var(--anae-border-subtle);border-radius:var(--anae-radius-pill);
  backdrop-filter:var(--anae-glass-blur);box-shadow:var(--anae-glass-rim-top),var(--anae-shadow-card);
}
.script-tools.readonly {padding:6px 12px}
.script-tools button,.script-tools label {
  position:relative;display:grid;place-items:center;width:27px;height:27px;
  cursor:pointer;border-radius:50%;color:inherit;background:transparent;border:0;padding:0;
}
.script-tools svg {width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.script-tools input {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;margin:0}
.script-tools label:has(:focus-visible) {outline:2px solid var(--anae-accent-primary)}
.script-tools button:hover,.script-tools label:hover,.script-tools label:has(:checked) {background:var(--anae-accent-primary-soft);color:var(--anae-accent-primary)}
#apply-script:enabled {background:var(--anae-accent-primary);color:var(--anae-text-inverse)}
.script-tools button:disabled {opacity:.45;cursor:default}
.script-tools i {position:absolute;right:3px;top:2px;width:6px;height:6px;border-radius:50%;background:var(--anae-accent-primary)}
.script-tools span {position:absolute;right:0;top:calc(100% + 6px);width:max-content;max-width:min(300px,45vw);overflow-wrap:anywhere;max-height:6em;overflow:auto;border:1px solid var(--anae-border-subtle);border-radius:var(--anae-radius-md);background:var(--anae-bg-card);box-shadow:var(--anae-shadow-card);padding:7px 10px}
.script-stage {
  position: relative;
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
