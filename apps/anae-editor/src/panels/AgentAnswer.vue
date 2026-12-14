<script setup lang="ts">
import { computed } from "vue";
import { parsePlan } from "../plan-client.ts";
import MarkdownText from "./MarkdownText.vue";

const props = defineProps<{ text: string; complete: boolean }>();
const plan = computed(() => {
  if (!props.complete) return null;
  const raw = props.text.trim().replace(/^```(?:json|soundplan)?\s*([\s\S]*?)\s*```$/i, "$1");
  if (!raw.startsWith("{")) return null;
  try {
    const result = parsePlan(JSON.parse(raw));
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
});
</script>

<template>
  <section v-if="plan" class="sound-plan">
    <strong>SoundPlan · {{ plan.durationSeconds }} s</strong>
    <div>{{ plan.summary }}</div>
    <div v-for="layer in plan.layers" :key="layer.id" class="sound-layer">
      <b>{{ layer.name }}</b> · {{ layer.role }}
      <div>{{ layer.motion }}</div>
      <small>{{ layer.modules.join(" · ") }}</small>
    </div>
  </section>
  <MarkdownText v-else class="assistant-text" :text="text" />
</template>

<style scoped>
.sound-plan { display:grid; gap:8px; overflow-wrap:anywhere; line-height:1.55; }
.sound-layer { padding-inline-start:10px; border-inline-start:2px solid var(--accent, #16ad97); }
.sound-layer small { opacity:.68; }
</style>
