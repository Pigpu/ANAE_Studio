<script setup lang="ts">
/**
 * Vue 3 port of `GlassActionButton` from `bilalgursen/liquid-glass` (MIT).
 *
 * States:
 * - idle    : [ Label ] ( → ) — separated circular glass droplet
 * - pending : [ Label  ◌ ]    — droplet melts smoothly into pill; spinner rotates; letters blur-fade in
 * - success : [ Label  ✓ ]    — merged pill swells with stroke-drawn checkmark
 *
 * Emits click origin `{ x, y }` so full-screen expanding waves launch directly from the button.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

export type ActionButtonStatus = "idle" | "pending" | "success";

export interface ActionButtonClickPayload {
  readonly x: number;
  readonly y: number;
}

const props = withDefaults(
  defineProps<{
    label: string;
    pendingLabel?: string;
    successLabel?: string;
    status?: ActionButtonStatus;
    disabled?: boolean;
    compact?: boolean;
  }>(),
  {
    pendingLabel: "Working…",
    successLabel: "Done",
    status: "idle",
    disabled: false,
    compact: false,
  },
);

const emit = defineEmits<{
  (e: "click", payload: ActionButtonClickPayload): void;
}>();

const sizerRef = ref<HTMLSpanElement | null>(null);
const labelWidth = ref<number | undefined>(undefined);
const touched = ref(false);
const pointerX = ref(50);
const pointerY = ref(50);
let resizeObserver: ResizeObserver | null = null;

const activeText = computed(() => {
  if (props.status === "pending") return props.pendingLabel;
  if (props.status === "success") return props.successLabel;
  return props.label;
});

const chars = computed(() => Array.from(activeText.value));
const merged = computed(() => props.status !== "idle");

function measureLabel(): void {
  if (sizerRef.value !== null) {
    labelWidth.value = sizerRef.value.offsetWidth;
  }
}

watch(activeText, async () => {
  await nextTick();
  measureLabel();
});

onMounted(() => {
  measureLabel();
  if (sizerRef.value !== null && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(measureLabel);
    resizeObserver.observe(sizerRef.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});

function onPointerMove(event: PointerEvent): void {
  const el = event.currentTarget as HTMLElement | null;
  if (el === null) return;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  pointerX.value = ((event.clientX - rect.left) / rect.width) * 100;
  pointerY.value = ((event.clientY - rect.top) / rect.height) * 100;
}

function onClick(event: MouseEvent): void {
  if (props.disabled) return;
  touched.value = true;
  const el = event.currentTarget as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  const x = rect ? rect.left + rect.width / 2 : event.clientX;
  const y = rect ? rect.top + rect.height / 2 : event.clientY;
  emit("click", { x, y });
}
</script>

<template>
  <button
    type="button"
    class="liquid-action-btn"
    :class="[`state-${status}`, { merged, compact }]"
    :disabled="disabled"
    :style="{
      '--mx': `${pointerX}%`,
      '--my': `${pointerY}%`,
    }"
    @pointermove="onPointerMove"
    @click="onClick"
  >
    <span class="action-body">
      <span
        class="label-window"
        :style="labelWidth !== undefined ? { width: `${labelWidth}px` } : undefined"
      >
        <span ref="sizerRef" class="label-sizer" aria-hidden="true">{{ activeText }}</span>
        <span :key="`${status}-${activeText}`" class="label-chars">
          <span
            v-for="(ch, idx) in chars"
            :key="`${idx}-${ch}`"
            class="action-char"
            :class="{ animate: touched }"
            :style="{ '--char-i': idx }"
          >{{ ch === " " ? "\u00A0" : ch }}</span>
        </span>
      </span>
    </span>

    <span class="droplet-spacer" aria-hidden="true"></span>

    <span class="action-droplet" aria-hidden="true">
      <svg v-if="status === 'idle'" class="icon-svg icon-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 12h14" />
        <path d="m11 5 7 7-7 7" />
      </svg>

      <svg v-else-if="status === 'pending'" class="icon-svg icon-spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
        <path d="M21 12a9 9 0 1 1-6.22-8.56" />
      </svg>

      <svg v-else class="icon-svg icon-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path class="check-path" d="M4.5 12.75l6 6 9-13.5" />
      </svg>
    </span>
  </button>
</template>

<style scoped>
.liquid-action-btn {
  --mx: 50%;
  --my: 50%;
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  outline: none;
  flex-shrink: 0;
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.liquid-action-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.liquid-action-btn.state-success {
  animation: glass-swell 0.6s cubic-bezier(0.2, 0.85, 0.25, 1);
}

.action-body,
.action-droplet {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  border: 1px solid var(--anae-glass-pill-border);
  background:
    radial-gradient(circle at var(--mx) var(--my), rgba(255, 255, 255, 0.18), transparent 62%),
    var(--anae-glass-pill-active);
  box-shadow: var(--anae-glass-rim-top), var(--anae-glass-inner-depth), 0 6px 18px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(20px) saturate(170%);
  transition:
    border-radius 0.3s cubic-bezier(0.2, 0.8, 0.2, 1),
    border-color 0.24s ease,
    padding 0.3s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.28s ease;
}

.liquid-action-btn.compact .action-body,
.liquid-action-btn.compact .action-droplet {
  height: 32px;
}

.action-body {
  padding: 0 16px;
  border-radius: 9999px;
  white-space: nowrap;
}

.liquid-action-btn.compact .action-body {
  padding: 0 14px;
}

.action-droplet {
  width: 36px;
  border-radius: 9999px;
  color: var(--anae-text-primary);
}

.liquid-action-btn.compact .action-droplet {
  width: 32px;
}

.droplet-spacer {
  width: 7px;
  height: 10px;
  transition: width 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.liquid-action-btn:hover:not(:disabled) .action-body,
.liquid-action-btn:hover:not(:disabled) .action-droplet {
  border-color: var(--anae-border-strong);
  box-shadow: var(--anae-glass-rim-top), 0 8px 24px rgba(50, 145, 255, 0.2);
}

/* Merged droplet state (bilalgursen/liquid-glass exact cubic-bezier) */
.liquid-action-btn.merged .droplet-spacer {
  width: 0;
}

.liquid-action-btn.merged .action-body {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  border-right-color: transparent;
  padding-right: 4px;
}

.liquid-action-btn.merged .action-droplet {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  border-left-color: transparent;
  width: 30px;
  padding-right: 4px;
}

.liquid-action-btn.state-pending .action-body,
.liquid-action-btn.state-pending .action-droplet {
  border-color: rgba(50, 145, 255, 0.52);
  box-shadow: var(--anae-glass-rim-top), 0 0 22px rgba(50, 145, 255, 0.26);
}

.liquid-action-btn.state-success .action-body,
.liquid-action-btn.state-success .action-droplet {
  border-color: rgba(48, 209, 88, 0.55);
  color: var(--anae-accent-play);
  box-shadow: var(--anae-glass-rim-top), 0 0 20px rgba(48, 209, 88, 0.22);
}

/* Soft edge mask so blurred letters are never hard-clipped (from GlassActionButton) */
.label-window {
  position: relative;
  display: inline-flex;
  align-items: center;
  box-sizing: content-box;
  margin: -10px;
  padding: 10px;
  overflow: hidden;
  transition: width 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
  mask-image: linear-gradient(to right, transparent, #000 8px, #000 calc(100% - 8px), transparent);
  -webkit-mask-image: linear-gradient(to right, transparent, #000 8px, #000 calc(100% - 8px), transparent);
}

.label-sizer {
  position: absolute;
  visibility: hidden;
  white-space: nowrap;
  pointer-events: none;
}

.label-chars {
  display: inline-flex;
  white-space: nowrap;
}

.action-char {
  display: inline-block;
}

.action-char.animate {
  animation: glass-letter 0.25s ease-out both;
  animation-delay: calc(var(--char-i, 0) * 10ms);
}

.icon-svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.icon-arrow {
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.liquid-action-btn:hover:not(:disabled) .icon-arrow {
  transform: translateX(1.5px);
}

.icon-spinner {
  animation: glass-spin 0.8s linear infinite;
}

.check-path {
  stroke-dasharray: 26;
  stroke-dashoffset: 26;
  animation: glass-draw 0.42s cubic-bezier(0.65, 0, 0.35, 1) 0.12s forwards;
}

@keyframes glass-letter {
  from {
    opacity: 0;
    filter: blur(10px) brightness(0.4);
  }
}

@keyframes glass-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes glass-draw {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes glass-swell {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(1.04);
  }
  100% {
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .action-char.animate,
  .liquid-action-btn.state-success {
    animation: none;
  }
}
</style>
