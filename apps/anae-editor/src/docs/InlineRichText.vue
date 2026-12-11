<script setup lang="ts">
import { computed } from "vue";

interface Segment {
  readonly kind: "text" | "code" | "bold";
  readonly text: string;
}

const props = defineProps<{
  text: string;
}>();

const segments = computed<readonly Segment[]>(() => {
  const result: Segment[] = [];
  const regex = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(props.text)) !== null) {
    if (match.index > lastIndex) {
      result.push({ kind: "text", text: props.text.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      result.push({ kind: "code", text: match[1] });
    } else if (match[2] !== undefined) {
      result.push({ kind: "bold", text: match[2] });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < props.text.length) {
    result.push({ kind: "text", text: props.text.slice(lastIndex) });
  }
  return result;
});
</script>

<template>
  <template v-for="(seg, idx) in segments" :key="idx">
    <code v-if="seg.kind === 'code'" class="doc-inline-code">{{ seg.text }}</code>
    <strong v-else-if="seg.kind === 'bold'" class="doc-inline-bold">{{ seg.text }}</strong>
    <template v-else>{{ seg.text }}</template>
  </template>
</template>

<style scoped>
.doc-inline-code {
  padding: 1px 6px;
  border-radius: 6px;
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-accent-primary);
  font-family: var(--anae-font-mono);
  font-size: 0.88em;
  font-weight: 500;
  word-break: break-word;
}

.doc-inline-bold {
  font-weight: 600;
  color: var(--anae-text-primary);
}
</style>
