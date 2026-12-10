<script setup lang="ts">
import { reactive, watch } from "vue";
import type {
  ModuleDefinition,
  NodeInstance,
  ParameterDefinition,
} from "../../../../packages/anae-api-client/src/index.ts";
import LiquidGlassSlider from "../fx/glass/LiquidGlassSlider.vue";
import {
  isBipolarParameter,
  isLogarithmicParameter,
  roundForDisplay,
} from "../fx/glass/liquidSliderEngine.ts";
import type { MessageKey } from "../i18n/index.ts";

const props = defineProps<{
  node: NodeInstance | null;
  definition: ModuleDefinition | null;
  parameters: readonly ParameterDefinition[];
  selectedParameter: ParameterDefinition | null;
  selectedParameterId: string;
  paramInput: string;
  busy: boolean;
  dark: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
  moduleLabel: (moduleId: string) => string;
}>();

const emit = defineEmits<{
  (e: "select-parameter", parameterId: string): void;
  (e: "update-input", value: string): void;
  (e: "apply"): void;
  (e: "commit-parameter", nodeId: string, parameterId: string, value: number): void;
}>();

/** Layer 2 ephemeral live slider values so dragging stays 60fps without server round-trips. */
const liveValues = reactive<Record<string, number>>({});
const numericDrafts = reactive<Record<string, string>>({});

function syncFromNode(): void {
  for (const key of Object.keys(liveValues)) delete liveValues[key];
  for (const key of Object.keys(numericDrafts)) delete numericDrafts[key];
  if (props.node === null) return;
  for (const param of props.parameters) {
    const val = props.node.parameters[param.id] ?? param.default;
    liveValues[param.id] = val;
    numericDrafts[param.id] = String(val);
  }
}

watch(
  () => [props.node, props.parameters] as const,
  () => {
    syncFromNode();
  },
  { immediate: true, deep: true },
);

function valueFor(param: ParameterDefinition): number {
  return liveValues[param.id] ?? props.node?.parameters[param.id] ?? param.default;
}

function draftFor(param: ParameterDefinition): string {
  return numericDrafts[param.id] ?? String(valueFor(param));
}

function isPanLike(param: ParameterDefinition): boolean {
  return param.id === "pan" && param.minimum === -1 && param.maximum === 1;
}

function formatPanLabel(val: number): string {
  if (Math.abs(val) < 0.015) return props.t("inspector.panCenter");
  const pct = Math.round(Math.abs(val) * 100);
  return val < 0 ? `${props.t("inspector.panLeft")} ${pct}%` : `${props.t("inspector.panRight")} ${pct}%`;
}

function onSliderLive(param: ParameterDefinition, value: number): void {
  liveValues[param.id] = value;
  numericDrafts[param.id] = String(value);
  if (param.id === props.selectedParameterId) {
    emit("update-input", String(value));
  }
}

function onSliderCommit(param: ParameterDefinition, value: number): void {
  if (props.node === null) return;
  liveValues[param.id] = value;
  numericDrafts[param.id] = String(value);
  emit("commit-parameter", props.node.id, param.id, value);
}

function onDraftInput(param: ParameterDefinition, event: Event): void {
  const target = event.target as HTMLInputElement;
  numericDrafts[param.id] = target.value;
  const parsed = Number(target.value);
  if (Number.isFinite(parsed)) {
    liveValues[param.id] = Math.min(param.maximum, Math.max(param.minimum, parsed));
  }
  if (param.id === props.selectedParameterId) {
    emit("update-input", target.value);
  }
}

function commitDraft(param: ParameterDefinition): void {
  if (props.node === null) return;
  const parsed = Number(draftFor(param));
  if (!Number.isFinite(parsed)) {
    const fallback = props.node.parameters[param.id] ?? param.default;
    liveValues[param.id] = fallback;
    numericDrafts[param.id] = String(fallback);
    return;
  }
  const clamped = roundForDisplay(
    Math.min(param.maximum, Math.max(param.minimum, parsed)),
    param.minimum,
    param.maximum,
    param.unit,
  );
  const current = props.node.parameters[param.id] ?? param.default;
  if (clamped === current) {
    numericDrafts[param.id] = String(current);
    return;
  }
  liveValues[param.id] = clamped;
  numericDrafts[param.id] = String(clamped);
  emit("commit-parameter", props.node.id, param.id, clamped);
}

function accentFor(param: ParameterDefinition): string {
  if (isBipolarParameter(param.minimum, param.maximum)) return "#bf5af2";
  if (param.unit === "Hz") return "#3291ff";
  if (param.unit === "dB" || param.unit === "ratio") return "#ff9f0a";
  return "#38bdf8";
}
</script>

<template>
  <div class="inspector-panel">
    <div class="inspector-head">
      <div class="head-titles">
        <span class="eyebrow">{{ t("inspector.sectionTitle") }}</span>
        <h2 class="node-title">
          {{ node === null ? t("inspector.noNode") : moduleLabel(node.moduleId) }}
        </h2>
      </div>
      <code v-if="node !== null" class="node-ref">{{ node.id }}</code>
    </div>

    <div v-if="node !== null && definition !== null" class="glass-card meta-card">
      <div class="meta-top">
        <code class="module-id-line">{{ node.moduleId }}@{{ node.moduleVersion }}</code>
      </div>
      <p v-if="definition.description" class="module-desc">{{ definition.description }}</p>

      <div class="ports-summary">
        <div class="ports-col">
          <span class="ports-heading">{{ t("inspector.inputsLabel") }}</span>
          <div v-if="definition.inputs.length > 0" class="port-chips">
            <span
              v-for="port in definition.inputs"
              :key="`in-${port.id}`"
              class="port-chip"
              :class="`kind-${port.kind}`"
            >
              <span class="chip-dot"></span>
              {{ port.id }}
            </span>
          </div>
          <span v-else class="muted-text">{{ t("inspector.none") }}</span>
        </div>

        <div class="ports-col">
          <span class="ports-heading">{{ t("inspector.outputsLabel") }}</span>
          <div v-if="definition.outputs.length > 0" class="port-chips">
            <span
              v-for="port in definition.outputs"
              :key="`out-${port.id}`"
              class="port-chip"
              :class="`kind-${port.kind}`"
            >
              <span class="chip-dot"></span>
              {{ port.id }}
            </span>
          </div>
          <span v-else class="muted-text">{{ t("inspector.none") }}</span>
        </div>
      </div>
    </div>

    <!-- All node parameters rendered as tactile Liquid Glass Slider cards -->
    <div v-if="node !== null && parameters.length > 0" class="sliders-stack">
      <div
        v-for="(param, idx) in parameters"
        :key="`${node.id}-${param.id}`"
        class="glass-card param-card"
        :class="{ active: param.id === selectedParameterId }"
        @pointerdown="emit('select-parameter', param.id)"
      >
        <div class="param-card-head">
          <div class="param-name-group">
            <span class="param-name">{{ param.id }}</span>
            <span
              v-if="isLogarithmicParameter(param.minimum, param.maximum, param.unit)"
              class="scale-pill"
            >
              {{ t("inspector.logScale") }}
            </span>
            <span
              v-else-if="isBipolarParameter(param.minimum, param.maximum)"
              class="scale-pill bipolar"
            >
              {{ isPanLike(param) ? formatPanLabel(valueFor(param)) : t("inspector.bipolarScale") }}
            </span>
          </div>

          <div class="param-readout">
            <input
              :id="idx === 0 ? 'param-input' : undefined"
              type="number"
              step="any"
              class="readout-input"
              :min="param.minimum"
              :max="param.maximum"
              :value="draftFor(param)"
              :disabled="busy"
              :aria-label="param.id"
              @input="(e) => onDraftInput(param, e)"
              @change="commitDraft(param)"
              @keydown.enter.prevent="commitDraft(param)"
            />
            <span v-if="param.unit && param.unit !== 'unitless'" class="readout-unit">{{ param.unit }}</span>
          </div>
        </div>

        <LiquidGlassSlider
          :model-value="valueFor(param)"
          :min="param.minimum"
          :max="param.maximum"
          :default-value="param.default"
          :unit="param.unit"
          :disabled="busy"
          :dark="dark"
          :accent-color="accentFor(param)"
          :aria-label="`${param.id} (${param.unit})`"
          @update:model-value="(val) => onSliderLive(param, val)"
          @commit="(val) => onSliderCommit(param, val)"
        />

        <div class="param-ticks">
          <span>{{ isPanLike(param) ? t("inspector.panLeft") : param.minimum }}</span>
          <span v-if="isBipolarParameter(param.minimum, param.maximum)" class="tick-center">
            {{ isPanLike(param) ? t("inspector.panCenter") : "0" }}
          </span>
          <span v-else class="tick-default">{{ t("inspector.defaultTag", { value: param.default }) }}</span>
          <span>{{ isPanLike(param) ? t("inspector.panRight") : param.maximum }}</span>
        </div>
      </div>

      <p class="slider-tip">{{ t("inspector.sliderHint") }}</p>
    </div>

    <div v-else-if="node !== null" class="glass-card empty-card">
      <p class="hint-text">{{ t("inspector.noParams") }}</p>
    </div>

    <div v-else class="glass-card empty-card">
      <p class="hint-text">{{ t("inspector.emptyHint") }}</p>
    </div>

    <p class="rule-note">{{ t("inspector.previewRule") }}</p>
  </div>
</template>

<style scoped>
.inspector-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.inspector-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.head-titles {
  min-width: 0;
}

.eyebrow {
  display: block;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--anae-accent-primary);
}

.node-title {
  margin-top: 2px;
  font-size: 16px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.node-ref {
  padding: 3px 9px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-default);
  background: var(--anae-bg-control);
  box-shadow: var(--anae-glass-rim-subtle);
  color: var(--anae-text-secondary);
  font-size: 11px;
  flex-shrink: 0;
}

.glass-card {
  border: 1px solid var(--anae-border-subtle);
  border-radius: var(--anae-radius-md);
  background: var(--anae-bg-card);
  box-shadow: var(--anae-glass-rim-subtle), 0 6px 20px rgba(0, 0, 0, 0.16);
  backdrop-filter: var(--anae-glass-blur);
}

.meta-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
}

.module-id-line {
  font-size: 11px;
  color: var(--anae-text-secondary);
}

.module-desc {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--anae-text-muted);
}

.ports-summary {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  padding-top: 9px;
  border-top: 1px solid var(--anae-border-subtle);
}

.ports-col {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ports-heading {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--anae-text-muted);
}

.port-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.port-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--anae-radius-pill);
  font-size: 10.5px;
  font-family: var(--anae-font-mono);
  border: 1px solid color-mix(in srgb, var(--anae-signal-audio) 38%, transparent);
  color: var(--anae-text-primary);
  background: color-mix(in srgb, var(--anae-signal-audio) 10%, transparent);
}

.chip-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--anae-signal-audio);
  box-shadow: 0 0 6px var(--anae-signal-audio);
}

.port-chip.kind-control {
  border-color: color-mix(in srgb, var(--anae-signal-control) 42%, transparent);
  background: color-mix(in srgb, var(--anae-signal-control) 12%, transparent);
}

.port-chip.kind-control .chip-dot {
  background: var(--anae-signal-control);
  box-shadow: 0 0 6px var(--anae-signal-control);
}

.port-chip.kind-event {
  border-color: color-mix(in srgb, var(--anae-signal-event) 42%, transparent);
  background: color-mix(in srgb, var(--anae-signal-event) 12%, transparent);
}

.port-chip.kind-event .chip-dot {
  background: var(--anae-signal-event);
  box-shadow: 0 0 6px var(--anae-signal-event);
}

.muted-text {
  font-size: 11px;
  color: var(--anae-text-muted);
}

.sliders-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.param-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 12px 9px;
  background: var(--anae-glass-control-surface);
  overflow: visible;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.param-card:hover {
  border-color: var(--anae-border-default);
}

.param-card.active {
  border-color: color-mix(in srgb, var(--anae-accent-primary) 45%, var(--anae-border-default));
  box-shadow: var(--anae-glass-rim-top), 0 8px 24px rgba(0, 0, 0, 0.22);
}

.param-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.param-name-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.param-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--anae-text-primary);
  letter-spacing: -0.01em;
}

.scale-pill {
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
  font-size: 9.5px;
  font-family: var(--anae-font-mono);
  font-weight: 600;
}

.scale-pill.bipolar {
  color: var(--anae-signal-control);
  border-color: color-mix(in srgb, var(--anae-signal-control) 36%, transparent);
}

.param-readout {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--anae-radius-xs);
  border: 1px solid var(--anae-border-subtle);
  background: var(--anae-bg-input);
}

.param-readout:focus-within {
  border-color: var(--anae-border-focus);
}

.readout-input {
  width: 68px;
  padding: 1px 0;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  font-family: var(--anae-font-mono);
  font-size: 12px;
  font-weight: 500;
  text-align: right;
  font-variant-numeric: tabular-nums;
  outline: none;
}

.readout-input::-webkit-inner-spin-button,
.readout-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.readout-unit {
  font-family: var(--anae-font-mono);
  font-size: 10px;
  color: var(--anae-text-muted);
}

.param-ticks {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  font-family: var(--anae-font-mono);
  font-size: 10px;
  color: var(--anae-text-muted);
  font-variant-numeric: tabular-nums;
}

.tick-center {
  color: var(--anae-text-secondary);
  font-weight: 600;
}

.tick-default {
  opacity: 0.72;
}

.slider-tip {
  font-size: 11px;
  line-height: 1.5;
  color: var(--anae-text-muted);
  padding: 0 2px;
}

.empty-card {
  padding: 16px 14px;
}

.hint-text,
.rule-note {
  font-size: 11px;
  line-height: 1.55;
  color: var(--anae-text-muted);
}

.rule-note {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--anae-border-subtle);
}
</style>
