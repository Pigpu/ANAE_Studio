<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import LiquidGlassSlider from "../fx/glass/LiquidGlassSlider.vue";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  seconds: number; player: HTMLAudioElement | null; dark: boolean;
  t: (key: MessageKey) => string;
}>();
const emit = defineEmits<{ duration: [value: number]; toggle: []; stop: [] }>();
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
    <button id="preview" class="btn-play" type="button" :aria-label="playing ? t('edit.pause') : t('topbar.preview')" :title="playing ? t('edit.pause') : t('topbar.preview')" @click="emit('toggle')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path :d="playing ? 'M5 4h4v12H5zM11 4h4v12h-4z' : 'M5 3 17 10 5 17Z'"/></svg>
    </button>
    <button id="stop" type="button" :aria-label="t('topbar.stop')" :title="t('topbar.stop')" @click="emit('stop')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="4" width="12" height="12" rx="2"/></svg>
    </button>
    <button id="loop" type="button" :aria-label="t('edit.loop')" :title="t('edit.loop')" :aria-pressed="loop" @click="toggleLoop">
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10V8a3 3 0 0 1 3-3h10m-3-3 3 3-3 3M17 10v2a3 3 0 0 1-3 3H4m3 3-3-3 3-3"/></svg>
    </button>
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
.transport-strip {display:flex;align-items:center;gap:5px;justify-self:center;min-width:0;width:min(636px, calc(100% - 32px));color:var(--anae-text-secondary);font:12px var(--anae-font-mono);font-variant-numeric:tabular-nums}
#seek {flex:1;min-width:36px;margin:0 12px}
output {width:6ch;text-align:right;margin-left:9px;color:var(--anae-text-primary)}
button,label {display:flex;align-items:center;justify-content:center;border-radius:var(--anae-radius-pill);height:30px;flex:none}
button {width:30px;cursor:pointer;background:transparent;color:inherit;border:1px solid transparent}
button:hover,button[aria-pressed=true] {color:var(--anae-accent-primary);background:var(--anae-accent-primary-soft)}
svg {width:17px;height:17px}
#preview {background:var(--anae-accent-primary);color:var(--anae-text-inverse);box-shadow:var(--anae-glass-rim-top),var(--anae-shadow-card)}
#preview:hover {filter:brightness(1.12)}
#preview svg,#stop svg {fill:currentColor}
label {border:1px solid var(--anae-border-subtle);background:var(--anae-bg-well);padding:0 10px;gap:3px;height:26px}
label:focus-within {border-color:var(--anae-accent-primary)}
input {width:6ch;appearance:textfield;outline:none;border:0;background:transparent;font:inherit;color:var(--anae-text-primary);text-align:right;padding:0}
input::-webkit-inner-spin-button {appearance:none}
@media(max-width:900px){output {display:none} #seek {margin:0 4px}}
</style>
