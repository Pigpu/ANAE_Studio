<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  computePressedLens,
  getSharedGlassRuntime,
  GLASS_SURFACE_TOKENS,
  isBipolarParameter,
  isLogarithmicParameter,
  normalizedToValue,
  roundForDisplay,
  SLIDER_DESIGN,
  stepSpring,
  valueToNormalized,
  type SharedGlassViewHandle,
  type SpringState,
} from "./liquidSliderEngine.ts";

const props = withDefaults(
  defineProps<{
    modelValue: number;
    min: number;
    max: number;
    defaultValue?: number;
    unit?: string;
    disabled?: boolean;
    dark?: boolean;
    compact?: boolean;
    accentColor?: string;
    ariaLabel?: string;
  }>(),
  {
    unit: "",
    disabled: false,
    dark: true,
    compact: false,
    accentColor: "#3291FF",
    ariaLabel: "Parameter slider",
  },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: number): void;
  (e: "commit", value: number): void;
}>();

const trackRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const webglReady = ref(false);
const dragging = ref(false);
const areaW = ref(160);

const trackPx = computed(() => (props.compact ? 7 : 9));
const unitScale = computed(() => trackPx.value / SLIDER_DESIGN.TRACK);
const lensScale = computed(() => (props.compact ? 0.64 : 0.78));
const areaH = computed(() => Math.round(SLIDER_DESIGN.REST.h * unitScale.value + (props.compact ? 8 : 10)));

const logarithmic = computed(() => isLogarithmicParameter(props.min, props.max, props.unit));
const bipolar = computed(() => isBipolarParameter(props.min, props.max));
const zeroNorm = computed(() => (bipolar.value ? valueToNormalized(0, props.min, props.max, false) : 0));

const targetNorm = ref(valueToNormalized(props.modelValue, props.min, props.max, logarithmic.value));
const springVal: SpringState = { value: targetNorm.value, velocity: 0 };
const springPress: SpringState = { value: 0, velocity: 0 };
let stretchVal = 0;

let viewHandle: SharedGlassViewHandle | null = null;
let resizeObserver: ResizeObserver | null = null;
let latestEmittedValue = props.modelValue;

const canvasStyle = computed(() => {
  const u = unitScale.value;
  return {
    left: `${-SLIDER_DESIGN.MARGIN.x * u}px`,
    top: `${areaH.value / 2 - SLIDER_DESIGN.MARGIN.top * u}px`,
    width: `${areaW.value + SLIDER_DESIGN.MARGIN.x * 2 * u}px`,
    height: `${(SLIDER_DESIGN.MARGIN.top + SLIDER_DESIGN.MARGIN.bottom) * u}px`,
  };
});

const fallbackFillStyle = computed(() => {
  const n = Math.min(1, Math.max(0, targetNorm.value));
  if (bipolar.value) {
    const left = Math.min(zeroNorm.value, n) * 100;
    const width = Math.abs(n - zeroNorm.value) * 100;
    return { left: `${left}%`, width: `${width}%` };
  }
  return { left: "0%", width: `${n * 100}%` };
});

const fallbackThumbStyle = computed(() => ({
  left: `${Math.min(1, Math.max(0, targetNorm.value)) * 100}%`,
}));

function buildSpec() {
  const u = unitScale.value;
  const ls = lensScale.value;
  const w = Math.max(40, areaW.value);
  const length = Math.max(w / u, 1);
  const palette = props.dark ? GLASS_SURFACE_TOKENS.dark : GLASS_SURFACE_TOKENS.light;

  return {
    width: w + SLIDER_DESIGN.MARGIN.x * 2 * u,
    height: (SLIDER_DESIGN.MARGIN.top + SLIDER_DESIGN.MARGIN.bottom) * u,
    unit: u,
    step(dt: number, reducedMotion: boolean): boolean {
      const pressTarget = dragging.value ? 1 : 0;
      if (reducedMotion) {
        springVal.value = targetNorm.value;
        springVal.velocity = 0;
        springPress.value = pressTarget;
        springPress.velocity = 0;
        stretchVal = 0;
        return false;
      }
      const moving = stepSpring(springVal, targetNorm.value, 30, 1, dt);
      const speed = springVal.velocity * length;
      const targetStretch = Math.max(-0.04, Math.min(0.04, speed * 3e-5 * 3));
      stretchVal += (targetStretch - stretchVal) * Math.min(1, dt * 18);
      const pressing = stepSpring(
        springPress,
        pressTarget,
        SLIDER_DESIGN.PRESS_SPRING.omega,
        SLIDER_DESIGN.PRESS_SPRING.zeta,
        dt,
      );
      return moving || pressing || Math.abs(stretchVal) > 1e-4;
    },
    draw(bg: CanvasRenderingContext2D) {
      const trackX = SLIDER_DESIGN.MARGIN.x * u;
      const trackY = SLIDER_DESIGN.MARGIN.top * u;
      const trackH = SLIDER_DESIGN.TRACK * u;
      const r = trackH / 2;

      // Inactive track pill (matching bilalgursen/liquid-glass exact look)
      bg.beginPath();
      bg.roundRect(trackX, trackY - r, w, trackH, r);
      bg.fillStyle = palette.track;
      bg.fill();

      // Bipolar center marker tick
      if (bipolar.value) {
        const cx = trackX + zeroNorm.value * w;
        bg.fillStyle = props.dark ? "rgba(255, 255, 255, 0.25)" : "rgba(0, 0, 0, 0.22)";
        bg.fillRect(cx - 0.75, trackY - r - 3, 1.5, trackH + 6);
      }

      // Active accent fill (bipolar expands symmetrically from zero; unipolar from left)
      const valPx = trackX + Math.min(1, Math.max(0, springVal.value)) * w;
      if (bipolar.value) {
        const startPx = trackX + zeroNorm.value * w;
        const left = Math.min(startPx, valPx);
        const fillW = Math.abs(valPx - startPx);
        if (fillW > 0.5) {
          bg.beginPath();
          bg.roundRect(left, trackY - r, fillW, trackH, r);
          bg.fillStyle = props.accentColor;
          bg.fill();
        }
      } else if (valPx > trackX + 0.5) {
        const endPx = Math.max(trackX + trackH, valPx);
        bg.beginPath();
        bg.roundRect(trackX, trackY - r, Math.min(w, endPx - trackX), trackH, r);
        bg.fillStyle = props.accentColor;
        bg.fill();
      }

      const lens = computePressedLens(springPress.value, ls);
      const pc = Math.max(0, Math.min(1, springPress.value));
      const inset = lens.hx * (1 - 0.44 * pc);
      const gx = Math.min(
        length - inset,
        Math.max(inset, springVal.value * length - SLIDER_DESIGN.PRESS_LEAD * ls * pc),
      );

      return {
        ...lens,
        x: SLIDER_DESIGN.MARGIN.x + gx,
        y: SLIDER_DESIGN.MARGIN.top,
        stretchX: 1 + Math.abs(stretchVal),
        stretchY: 1 - Math.abs(stretchVal) * 0.45,
        shiftX: stretchVal * -60,
        surfaceHex: palette.surface,
        frostCenterHex: palette.frostCenter,
        frostEdgeHex: palette.frostEdge,
      };
    },
  };
}

function updateFromClientX(clientX: number): number {
  const el = trackRef.value;
  if (el === null) return latestEmittedValue;
  const rect = el.getBoundingClientRect();
  let norm = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(12, rect.width)));

  if (bipolar.value && Math.abs(norm - zeroNorm.value) < 0.025) {
    norm = zeroNorm.value;
  }

  targetNorm.value = norm;
  let raw = normalizedToValue(norm, props.min, props.max, logarithmic.value);
  if (bipolar.value && norm === zeroNorm.value) raw = 0;
  const rounded = roundForDisplay(raw, props.min, props.max, props.unit);
  latestEmittedValue = rounded;
  emit("update:modelValue", rounded);
  viewHandle?.invalidate();
  return rounded;
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  event.stopPropagation();
  if (props.disabled) return;
  const el = trackRef.value;
  if (el === null) return;
  el.setPointerCapture(event.pointerId);
  dragging.value = true;
  updateFromClientX(event.clientX);
  viewHandle?.invalidate();
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value || props.disabled) return;
  updateFromClientX(event.clientX);
}

function finishDrag(event: PointerEvent, commitValue: boolean): void {
  if (!dragging.value) return;
  dragging.value = false;
  const el = trackRef.value;
  if (el !== null && el.hasPointerCapture(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
  viewHandle?.invalidate();
  if (commitValue) {
    emit("commit", latestEmittedValue);
  }
}

function onDoubleClick(): void {
  if (props.disabled || props.defaultValue === undefined) return;
  const clamped = Math.min(props.max, Math.max(props.min, props.defaultValue));
  targetNorm.value = valueToNormalized(clamped, props.min, props.max, logarithmic.value);
  latestEmittedValue = clamped;
  emit("update:modelValue", clamped);
  emit("commit", clamped);
  viewHandle?.invalidate();
}

function onKeyDown(event: KeyboardEvent): void {
  if (props.disabled) return;
  const step = event.shiftKey ? 0.1 : 0.02;
  let nextNorm: number | null = null;
  if (event.key === "ArrowRight" || event.key === "ArrowUp") nextNorm = Math.min(1, targetNorm.value + step);
  else if (event.key === "ArrowLeft" || event.key === "ArrowDown") nextNorm = Math.max(0, targetNorm.value - step);
  else if (event.key === "Home") nextNorm = 0;
  else if (event.key === "End") nextNorm = 1;
  if (nextNorm === null) return;

  event.preventDefault();
  targetNorm.value = nextNorm;
  const value = roundForDisplay(
    normalizedToValue(nextNorm, props.min, props.max, logarithmic.value),
    props.min,
    props.max,
    props.unit,
  );
  latestEmittedValue = value;
  emit("update:modelValue", value);
  emit("commit", value);
  viewHandle?.invalidate();
}

watch(
  () => [props.modelValue, props.min, props.max, props.unit] as const,
  ([val, min, max]) => {
    if (dragging.value) return;
    latestEmittedValue = val;
    targetNorm.value = valueToNormalized(val, min, max, logarithmic.value);
    viewHandle?.invalidate();
  },
);

watch(
  () => [props.dark, props.accentColor] as const,
  () => {
    viewHandle?.invalidate();
  },
);

onMounted(() => {
  const track = trackRef.value;
  const canvas = canvasRef.value;
  if (track === null || canvas === null) return;

  const measure = () => {
    // Use CSS layout clientWidth so parent canvas zoom transforms never double-scale the WebGL canvas.
    const layoutW = track.clientWidth;
    if (layoutW > 0 && layoutW !== areaW.value) {
      areaW.value = layoutW;
      viewHandle?.invalidate();
    }
  };
  measure();

  const runtime = getSharedGlassRuntime();
  webglReady.value = runtime.supported;
  if (runtime.supported) {
    viewHandle = runtime.mount(canvas, buildSpec);
  }

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(track);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  viewHandle?.dispose();
  viewHandle = null;
});
</script>

<template>
  <div class="liquid-slider-shell" :class="{ compact }">
    <div
      ref="trackRef"
      class="liquid-slider"
      :class="{ dragging, disabled, compact }"
      :style="{ height: `${areaH}px` }"
      role="slider"
      :tabindex="disabled ? -1 : 0"
      :aria-label="ariaLabel"
      :aria-valuemin="min"
      :aria-valuemax="max"
      :aria-valuenow="modelValue"
      :aria-disabled="disabled"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="(e) => finishDrag(e, true)"
      @pointercancel="(e) => finishDrag(e, false)"
      @dblclick.stop="onDoubleClick"
      @keydown="onKeyDown"
    >
      <canvas
        ref="canvasRef"
        class="liquid-slider-canvas"
        :style="canvasStyle"
        aria-hidden="true"
      ></canvas>

      <div v-if="!webglReady" class="fallback-track" aria-hidden="true">
        <div v-if="bipolar" class="fallback-zero-tick" :style="{ left: `${zeroNorm * 100}%` }"></div>
        <div class="fallback-fill" :style="fallbackFillStyle"></div>
        <div class="fallback-thumb" :style="fallbackThumbStyle"></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.liquid-slider-shell {
  padding: 2px 12px;
  overflow: visible;
}

.liquid-slider-shell.compact {
  padding: 0 5px;
}

.liquid-slider {
  position: relative;
  width: 100%;
  cursor: grab;
  user-select: none;
  touch-action: none;
  border-radius: 9999px;
  outline: none;
  overflow: visible;
}

.liquid-slider.dragging {
  cursor: grabbing;
  z-index: 4;
}

.liquid-slider.disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.liquid-slider:focus-visible {
  outline: 2px solid var(--anae-border-focus);
  outline-offset: 4px;
}

.liquid-slider-canvas {
  position: absolute;
  pointer-events: none;
  display: block;
}

.fallback-track {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 9px;
  transform: translateY(-50%);
  border-radius: 9999px;
  background: var(--anae-bg-control-hover);
}

.fallback-zero-tick {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 1.5px;
  background: var(--anae-border-strong);
  transform: translateX(-50%);
}

.fallback-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 9999px;
  background: var(--anae-accent-primary);
}

.fallback-thumb {
  position: absolute;
  top: 50%;
  width: 34px;
  height: 20px;
  transform: translate(-50%, -50%);
  border-radius: 9999px;
  background: #ffffff;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28);
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), background-color 0.2s ease;
}

.liquid-slider.dragging .fallback-thumb {
  transform: translate(-50%, -50%) scale(1.45, 1.35);
  background: rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(4px) saturate(180%);
}
</style>
