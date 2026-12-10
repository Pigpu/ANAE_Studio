<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

export interface SegmentedTabOption {
  readonly id: string;
  readonly label: string;
  readonly badge?: string;
}

const props = defineProps<{
  modelValue: string;
  options: readonly SegmentedTabOption[];
  ariaLabel?: string;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", id: string): void;
}>();

const railRef = ref<HTMLElement | null>(null);
const pillLeft = ref(0);
const pillWidth = ref(0);
const ready = ref(false);
let resizeObserver: ResizeObserver | null = null;

function syncIndicator(): void {
  const rail = railRef.value;
  if (rail === null) return;
  const activeBtn = rail.querySelector<HTMLButtonElement>(`button[data-tab-id="${CSS.escape(props.modelValue)}"]`);
  if (activeBtn === null) return;
  pillLeft.value = activeBtn.offsetLeft;
  pillWidth.value = activeBtn.offsetWidth;
  ready.value = true;
}

watch(
  () => [props.modelValue, props.options] as const,
  async () => {
    await nextTick();
    syncIndicator();
  },
  { deep: true },
);

onMounted(() => {
  syncIndicator();
  if (railRef.value !== null && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(syncIndicator);
    resizeObserver.observe(railRef.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});
</script>

<template>
  <nav ref="railRef" class="glass-segmented-rail" :aria-label="ariaLabel ?? 'Tabs'">
    <span
      v-if="ready"
      class="glass-segmented-lens"
      :style="{
        transform: `translateX(${pillLeft}px)`,
        width: `${pillWidth}px`,
      }"
      aria-hidden="true"
    ></span>

    <button
      v-for="opt in options"
      :key="opt.id"
      type="button"
      class="glass-segmented-btn"
      :class="{ active: opt.id === modelValue }"
      :data-tab-id="opt.id"
      @click="emit('update:modelValue', opt.id)"
    >
      <span>{{ opt.label }}</span>
      <span v-if="opt.badge" class="seg-badge">{{ opt.badge }}</span>
    </button>
  </nav>
</template>

<style scoped>
.glass-segmented-rail {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-well);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.22);
  max-width: 100%;
  overflow-x: auto;
}

.glass-segmented-lens {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 0;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-glass-pill-active);
  box-shadow: var(--anae-glass-rim-top), 0 3px 10px rgba(0, 0, 0, 0.24);
  transition: transform 0.28s cubic-bezier(0.2, 0.85, 0.25, 1), width 0.28s cubic-bezier(0.2, 0.85, 0.25, 1);
  pointer-events: none;
}

.glass-segmented-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 0;
  border-radius: var(--anae-radius-pill);
  background: transparent;
  color: var(--anae-text-muted);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  transition: color 0.18s ease;
}

.glass-segmented-btn:hover {
  color: var(--anae-text-secondary);
}

.glass-segmented-btn.active {
  color: var(--anae-text-primary);
  font-weight: 600;
}

.seg-badge {
  padding: 0 5px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 10px;
  font-family: var(--anae-font-mono);
  font-variant-numeric: tabular-nums;
}
</style>
