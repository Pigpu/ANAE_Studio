<script setup lang="ts">
/** Renders model output as safe Markdown (bold, lists, code, links…). */
import { computed } from "vue";
import { renderMarkdown } from "../studio/markdown.ts";

const props = defineProps<{ text: string }>();
const html = computed(() => renderMarkdown(props.text));
</script>

<template>
  <div class="md-body" v-html="html"></div>
</template>

<style scoped>
.md-body {
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.md-body :deep(p) { margin: 0 0 0.55em; }
.md-body :deep(p:last-child) { margin-bottom: 0; }
.md-body :deep(strong) { font-weight: 700; color: var(--anae-text-primary); }
.md-body :deep(em) { font-style: italic; }
.md-body :deep(del) { opacity: 0.7; }
.md-body :deep(ul),
.md-body :deep(ol) { margin: 0.3em 0 0.55em; padding-inline-start: 1.4em; }
.md-body :deep(li) { margin: 0.12em 0; }
.md-body :deep(h1),
.md-body :deep(h2),
.md-body :deep(h3),
.md-body :deep(h4) { margin: 0.5em 0 0.25em; font-size: 1.02em; font-weight: 700; }
.md-body :deep(blockquote) {
  margin: 0.4em 0;
  padding-inline-start: 0.75em;
  border-inline-start: 2px solid var(--anae-accent-primary);
  color: var(--anae-text-secondary);
}
.md-body :deep(code) {
  font-family: var(--anae-font-mono);
  font-size: 0.92em;
  padding: 0.1em 0.35em;
  border-radius: 4px;
  background: color-mix(in srgb, var(--anae-text-primary) 8%, transparent);
}
.md-body :deep(pre) {
  margin: 0.45em 0;
  padding: 0.6em 0.75em;
  overflow: auto;
  border-radius: var(--anae-radius-sm);
  background: color-mix(in srgb, var(--anae-text-primary) 8%, transparent);
}
.md-body :deep(pre code) { padding: 0; background: transparent; }
.md-body :deep(a) { color: var(--anae-accent-primary); text-decoration: underline; }
.md-body :deep(hr) { border: 0; border-top: 1px solid var(--anae-border-subtle); margin: 0.6em 0; }
.md-body :deep(table) { border-collapse: collapse; margin: 0.4em 0; font-size: 0.95em; }
.md-body :deep(th),
.md-body :deep(td) { border: 1px solid var(--anae-border-subtle); padding: 0.25em 0.5em; }
</style>
