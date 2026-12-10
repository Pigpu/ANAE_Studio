<script setup lang="ts">
/**
 * Liquid Glass Traveling Lens Tabs (WebGL2 + Analytic Spring Physics).
 *
 * Inspired by `GlassTabs` from `bilalgursen/liquid-glass` (MIT License):
 * "The selection travels as a lens that magnifies what it passes."
 *
 * Uses ANAE Studio's shared single-context WebGL2 UBO runtime (`getSharedGlassRuntime`)
 * so zero extra WebGL contexts are allocated. Supports click, drag-scrub across tabs,
 * keyboard arrow navigation, dark/light themes, and graceful CSS fallback.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  getSharedGlassRuntime,
  stepSpring,
  type LensDrawResult,
  type SharedGlassViewHandle,
} from "./liquidSliderEngine.ts";

export interface LiquidGlassTabOption {
  readonly id: string;
  readonly label: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: readonly LiquidGlassTabOption[];
    dark?: boolean;
    ariaLabel?: string;
    tabWidth?: number;
    height?: number;
  }>(),
  {
    dark: true,
    ariaLabel: "View mode",
    tabWidth: 74,
    height: 32,
  },
);

const emit = defineEmits<{
  (e: "update:modelValue", id: string): void;
}>();

const PAD = 3;
const MARGIN_X = 18;
const MARGIN_Y = 14;
const UNIT_SCALE = 0.28; // matches liquid-glass design-unit optics scaled to 32px pill height

const canvasRef = ref<HTMLCanvasElement | null>(null);
const rootRef = ref<HTMLDivElement | null>(null);
const useFallback = ref(false);
const dragging = ref(false);

const count = computed(() => Math.max(1, props.options.length));
const trackWidth = computed(() => props.tabWidth * count.value + PAD * 2);
const canvasWidth = computed(() => trackWidth.value + MARGIN_X * 2);
const canvasHeight = computed(() => props.height + MARGIN_Y * 2);

const activeIndex = computed(() => {
  const idx = props.options.findIndex((o) => o.id === props.modelValue);
  return idx >= 0 ? idx : 0;
});

function centerXForIndex(index: number): number {
  return MARGIN_X + PAD + (index + 0.5) * props.tabWidth;
}

const xSpring = { value: centerXForIndex(activeIndex.value), velocity: 0 };
const pressSpring = { value: 0, velocity: 0 };
let targetX = centerXForIndex(activeIndex.value);
let isPointerDown = false;
let dragStarted = false;
let pointerStartX = 0;
let travelBoost = 0;
let glassHandle: SharedGlassViewHandle | null = null;
let cachedFontFamily = "";

function getFontFamily(): string {
  if (cachedFontFamily === "" && typeof document !== "undefined") {
    cachedFontFamily = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  }
  return cachedFontFamily || "system-ui, sans-serif";
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clientXToIndex(clientX: number): number {
  const el = rootRef.value;
  if (el === null) return activeIndex.value;
  const rect = el.getBoundingClientRect();
  const rel = clientX - rect.left - PAD;
  return clamp(Math.floor(rel / props.tabWidth), 0, count.value - 1);
}

function clientXToTrackX(clientX: number): number {
  const el = rootRef.value;
  if (el === null) return targetX;
  const rect = el.getBoundingClientRect();
  const minX = centerXForIndex(0);
  const maxX = centerXForIndex(count.value - 1);
  return clamp(MARGIN_X + (clientX - rect.left), minX, maxX);
}

function selectByIndex(idx: number, withTravelKick = true): void {
  const opt = props.options[idx];
  if (opt === undefined) return;
  targetX = centerXForIndex(idx);
  if (withTravelKick && opt.id !== props.modelValue) {
    travelBoost = 1;
  }
  if (opt.id !== props.modelValue) {
    emit("update:modelValue", opt.id);
  }
  glassHandle?.invalidate();
}

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0 && e.pointerType === "mouse") return;
  const el = rootRef.value;
  if (el === null) return;
  el.setPointerCapture(e.pointerId);
  isPointerDown = true;
  dragStarted = false;
  dragging.value = true;
  pointerStartX = e.clientX;
  const clickedIdx = clientXToIndex(e.clientX);
  if (clickedIdx !== activeIndex.value) {
    selectByIndex(clickedIdx, true);
  }
  glassHandle?.invalidate();
}

function onPointerMove(e: PointerEvent): void {
  if (!isPointerDown) return;
  if (Math.abs(e.clientX - pointerStartX) > 4) {
    dragStarted = true;
  }
  if (dragStarted) {
    targetX = clientXToTrackX(e.clientX);
    const hoveredIdx = clientXToIndex(e.clientX);
    const opt = props.options[hoveredIdx];
    if (opt !== undefined && opt.id !== props.modelValue) {
      emit("update:modelValue", opt.id);
    }
    glassHandle?.invalidate();
  }
}

function finishPointer(e: PointerEvent): void {
  if (!isPointerDown) return;
  isPointerDown = false;
  dragging.value = false;
  const idx = clientXToIndex(e.clientX);
  selectByIndex(idx, false);
  targetX = centerXForIndex(idx);
  dragStarted = false;
  glassHandle?.invalidate();
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    e.preventDefault();
    selectByIndex(Math.max(0, activeIndex.value - 1), true);
  } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    e.preventDefault();
    selectByIndex(Math.min(count.value - 1, activeIndex.value + 1), true);
  }
}

watch(
  () => [props.modelValue, props.options.map((o) => o.label).join("|"), props.dark] as const,
  () => {
    const nextTarget = centerXForIndex(activeIndex.value);
    if (Math.abs(nextTarget - targetX) > 1 && !isPointerDown) {
      travelBoost = 1;
    }
    targetX = nextTarget;
    glassHandle?.invalidate();
  },
);

function buildSpec() {
  return {
    width: canvasWidth.value,
    height: canvasHeight.value,
    unit: UNIT_SCALE,
    step(dt: number, reducedMotion: boolean): boolean {
      const dist = Math.abs(targetX - xSpring.value);
      if (dist < 4 && !isPointerDown) {
        travelBoost = Math.max(0, travelBoost - dt * 5.2);
      } else if (dist >= 4) {
        travelBoost = Math.min(1, travelBoost + dt * 9);
      }
      const pressTarget = isPointerDown ? 1 : travelBoost > 0.08 ? 0.92 : 0;

      if (reducedMotion) {
        xSpring.value = targetX;
        xSpring.velocity = 0;
        pressSpring.value = 0;
        pressSpring.velocity = 0;
        travelBoost = 0;
        return false;
      }

      const xMoving = stepSpring(xSpring, targetX, isPointerDown ? 30 : 20, isPointerDown ? 0.92 : 0.76, dt);
      const pMoving = stepSpring(pressSpring, pressTarget, 17, 0.72, dt);
      return xMoving || pMoving || travelBoost > 0.004;
    },
    draw(bg: CanvasRenderingContext2D, fg: CanvasRenderingContext2D): LensDrawResult {
      const tw = trackWidth.value;
      const th = props.height;
      const dark = props.dark;
      const pillH = th - PAD * 2;
      const centerY = MARGIN_Y + th / 2;

      // 1) Draw recessed pill well on background texture
      bg.save();
      bg.beginPath();
      bg.roundRect(MARGIN_X, MARGIN_Y, tw, th, th / 2);
      bg.fillStyle = dark ? "rgba(255, 255, 255, 0.065)" : "rgba(15, 23, 42, 0.065)";
      bg.fill();
      bg.lineWidth = 1;
      bg.strokeStyle = dark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.085)";
      bg.stroke();
      bg.restore();

      // 2) Draw tab labels onto bg (magnified & refracted cleanly when the clear lens passes over!)
      const font = `600 12px ${getFontFamily()}`;
      bg.save();
      bg.font = font;
      bg.textAlign = "center";
      bg.textBaseline = "middle";
      const mutedColor = dark ? "#8e94a4" : "#646b7a";
      const activeColor = dark ? "#f5f6fa" : "#111318";

      for (let i = 0; i < props.options.length; i += 1) {
        const opt = props.options[i]!;
        const cx = centerXForIndex(i);
        const proximity = clamp(1 - Math.abs(xSpring.value - cx) / (props.tabWidth * 0.65), 0, 1);
        bg.fillStyle = proximity > 0.5 ? activeColor : mutedColor;
        bg.fillText(opt.label, cx, centerY + 0.5);
      }
      bg.restore();

      // 3) Draw crisp active resting label onto fg (hidden automatically inside lens while traveling via fgHide!)
      const activeOpt = props.options[activeIndex.value];
      if (activeOpt !== undefined) {
        fg.save();
        fg.font = font;
        fg.textAlign = "center";
        fg.textBaseline = "middle";
        fg.fillStyle = activeColor;
        fg.fillText(activeOpt.label, centerXForIndex(activeIndex.value), centerY + 0.5);
        fg.restore();
      }

      // 4) Optical glass lens parameters (smooth morph between frosted resting tab & clear magnifying traveling lens)
      const p = clamp(pressSpring.value, 0, 1.12);
      const pc = clamp(pressSpring.value, 0, 1);
      const frost = clamp(1 - pc * 0.96, 0.04, 1);
      const clear = 1 - frost;

      const restW = props.tabWidth;
      const restH = pillH;
      const heldW = props.tabWidth + 10;
      const heldH = pillH + 7;

      const hx = lerp(restW / 2, heldW / 2, p) / UNIT_SCALE;
      const hy = lerp(restH / 2, heldH / 2, p) / UNIT_SCALE;
      const velStretch = clamp(Math.abs(xSpring.velocity) / 1400, 0, 0.14);

      return {
        x: xSpring.value / UNIT_SCALE,
        y: centerY / UNIT_SCALE,
        hx,
        hy,
        radius: Math.min(hy - 1, hx - 1),
        bevel: Math.max(lerp(hy * 0.42, hy * 0.88, pc), 4),
        refract: lerp(4, 28, pc) * lerp(0.12, 1, clear),
        mag: lerp(0, 0.24, pc),
        disp: 0.16 * clear,
        blurCenter: lerp(0.2, 2.2, frost),
        blurEdge: lerp(1.6, 2.6, frost),
        frost,
        rim: lerp(0.28, 0.65, clear),
        caustic: 0.07 * clear,
        inner: lerp(0.04, 0.1, clear),
        topRefl: lerp(0.14, 0.34, clear),
        shadowOpacity: dark ? lerp(0.18, 0.24, pc) : lerp(0.09, 0.15, pc),
        shadowSoftness: lerp(14, 28, pc),
        shadowOffset: lerp(6, 16, pc),
        stretchX: 1 + velStretch,
        stretchY: 1 - velStretch * 0.42,
        shiftX: 0,
        surfaceHex: dark ? "#13151b" : "#e8ebf1",
        frostCenterHex: dark ? "#2f3340" : "#ffffff",
        frostEdgeHex: dark ? "#222530" : "#ebedf2",
        fgHide: 1,
      };
    },
  };
}

onMounted(() => {
  const runtime = getSharedGlassRuntime();
  const canvas = canvasRef.value;
  if (!runtime.supported || canvas === null) {
    useFallback.value = true;
    return;
  }
  xSpring.value = centerXForIndex(activeIndex.value);
  targetX = xSpring.value;
  glassHandle = runtime.mount(canvas, buildSpec);
});

onBeforeUnmount(() => {
  glassHandle?.dispose();
  glassHandle = null;
});
</script>

<template>
  <div
    ref="rootRef"
    class="liquid-glass-tabs"
    :class="{ dragging, fallback: useFallback }"
    role="tablist"
    :aria-label="ariaLabel"
    tabindex="0"
    :style="{ width: `${trackWidth}px`, height: `${height}px` }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="finishPointer"
    @pointercancel="finishPointer"
    @keydown="onKeyDown"
  >
    <canvas
      v-if="!useFallback"
      ref="canvasRef"
      class="liquid-tabs-canvas"
      :style="{
        width: `${canvasWidth}px`,
        height: `${canvasHeight}px`,
        left: `${-MARGIN_X}px`,
        top: `${-MARGIN_Y}px`,
      }"
      aria-hidden="true"
    ></canvas>

    <!-- Accessible tab buttons (transparent hit-targets over WebGL2 canvas, styled in CSS fallback) -->
    <div class="liquid-tabs-overlay" :class="{ visible: useFallback }">
      <span
        v-if="useFallback"
        class="fallback-pill"
        :style="{
          width: `${tabWidth}px`,
          transform: `translateX(${activeIndex * tabWidth}px)`,
        }"
        aria-hidden="true"
      ></span>
      <button
        v-for="(opt, idx) in options"
        :key="opt.id"
        type="button"
        role="tab"
        class="liquid-tab-hit"
        :class="{ active: opt.id === modelValue }"
        :aria-selected="opt.id === modelValue"
        :data-canvas-mode="opt.id"
        :style="{ width: `${tabWidth}px` }"
        @click="selectByIndex(idx, true)"
      >
        <span>{{ opt.label }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.liquid-glass-tabs {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  border-radius: var(--anae-radius-pill);
  cursor: pointer;
  user-select: none;
  touch-action: none;
  outline: none;
}

.liquid-glass-tabs.dragging {
  cursor: grabbing;
}

.liquid-glass-tabs:focus-visible {
  box-shadow: 0 0 0 2px var(--anae-accent-primary);
}

.liquid-tabs-canvas {
  position: absolute;
  pointer-events: none;
  z-index: 1;
}

.liquid-tabs-overlay {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  width: 100%;
  height: 100%;
  padding: 3px;
  border-radius: var(--anae-radius-pill);
}

.liquid-tabs-overlay.visible {
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
}

.fallback-pill {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-glass-pill-active);
  box-shadow: var(--anae-glass-rim-top), 0 3px 10px rgba(0, 0, 0, 0.22);
  transition: transform 0.28s cubic-bezier(0.2, 0.85, 0.25, 1);
  pointer-events: none;
}

.liquid-tab-hit {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  border: 0;
  border-radius: var(--anae-radius-pill);
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: transparent;
  cursor: inherit;
  pointer-events: auto;
}

.liquid-tabs-overlay.visible .liquid-tab-hit {
  color: var(--anae-text-muted);
}

.liquid-tabs-overlay.visible .liquid-tab-hit.active {
  color: var(--anae-text-primary);
}
</style>
