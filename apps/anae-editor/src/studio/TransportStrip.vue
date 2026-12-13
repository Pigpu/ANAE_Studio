<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import LiquidGlassSlider from "../fx/glass/LiquidGlassSlider.vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  seconds: number; player: HTMLAudioElement | null; dark: boolean;
  t: (key: MessageKey) => string;
}>();
const emit = defineEmits<{ duration: [value: number] }>();
const position = ref(0);
const loop = ref(false);
const playing = ref(false);
let scrubbing = false;
let frame = 0;
let loading = false;
let paused = false;
let epoch = 0;
function tick() {
  const audio = props.player;
  if (!audio || audio.paused) return;
  if (!scrubbing) position.value = audio.currentTime;
  frame = requestAnimationFrame(tick);
}
function reset() {
  epoch++;
  loading = paused = playing.value = scrubbing = false;
  position.value = 0;
  cancelAnimationFrame(frame);
}
watch(() => props.player, (audio, _, clean) => {
  if (!audio) return;
  function start() {
    playing.value = true;
    cancelAnimationFrame(frame);
    tick();
  }
  function pause() {
    playing.value = false;
    cancelAnimationFrame(frame);
  }
  function ready() {
    if (audio && position.value > 0 && position.value < props.seconds) audio.currentTime = position.value;
  }
  audio.addEventListener("loadedmetadata", ready);
  audio.addEventListener("playing", start);
  audio.addEventListener("pause", pause);
  audio.addEventListener("ended", reset);
  clean(() => {
    audio.removeEventListener("loadedmetadata", ready);
    audio.removeEventListener("playing", start);
    audio.removeEventListener("pause", pause);
    audio.removeEventListener("ended", reset);
  });
}, { immediate: true });
onBeforeUnmount(reset);
async function toggle(render: () => Promise<void>) {
  const audio = props.player;
  if (!audio || loading) return;
  if (!audio.paused) { audio.pause(); paused = true; return; }
  audio.loop = loop.value;
  if (position.value >= props.seconds) position.value = 0;
  if (paused && audio.getAttribute("src")) {
    paused = false;
    try { await audio.play(); return; } catch { /* render again */ }
  }
  const id = ++epoch;
  loading = true;
  try { await render(); } finally { if (epoch === id) loading = false; }
}
function seek(value: number) {
  position.value = value;
  const audio = props.player;
  if (audio && audio.readyState >= 1 && (paused || !audio.paused)) audio.currentTime = value;
}
function setDuration(event: Event) {
  const field = event.target as HTMLInputElement;
  const n = field.valueAsNumber;
  const valid = n >= 0.001 && n <= 60 ? Math.round(n * 1000) / 1000 : props.seconds;
  field.value = String(valid);
  emit("duration", valid);
}
function toggleLoop() {
  loop.value = !loop.value;
  if (props.player) props.player.loop = loop.value;
}
defineExpose({ toggle, reset, playing });
</script>

<template>
  <div class="transport-strip">
    <button id="loop" type="button" :aria-label="t('edit.loop')" :title="t('edit.loop')" :aria-pressed="loop" @click="toggleLoop">↻</button>
    <output>{{ position.toFixed(3) }}</output>
    <div id="seek" @pointerdown.capture="scrubbing = true" @lostpointercapture="scrubbing = false" @pointercancel="scrubbing = false">
      <LiquidGlassSlider compact :dark="dark" :min="0" :max="seconds" :model-value="position"
        :aria-label="t('edit.seek')" @update:model-value="seek" />
    </div>
    <label :title="t('edit.duration')">
      <input id="duration" type="number" min="0.001" max="60" step="0.001" :value="seconds"
        :aria-label="t('edit.duration')" @change="setDuration" @keydown.enter="($event.target as HTMLInputElement).blur()" /> s
    </label>
  </div>
</template>
<style scoped>
.transport-strip {display:flex;align-items:center;justify-content:center;gap:12px;flex:none;padding:3px 14px;background:var(--anae-bg-topbar);border-bottom:1px solid var(--anae-border-subtle);color:var(--anae-text-secondary);font:12px ui-monospace,monospace}
#seek {flex:1;max-width:820px;min-width:60px}
output {width:6ch;text-align:right}
button,input {height:26px;border-radius:var(--anae-radius-pill);border:1px solid var(--anae-border-subtle);background:var(--anae-bg-well);box-shadow:var(--anae-glass-rim-top);color:inherit}
input {width:86px;padding:0 7px;font:inherit;text-align:right}
button {width:30px;font-size:17px;cursor:pointer}
button[aria-pressed=true] {color:var(--anae-accent-primary);background:var(--anae-accent-primary-soft)}
</style>
