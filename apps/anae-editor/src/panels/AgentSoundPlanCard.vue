<script setup lang="ts">
/**
 * M3-04: host-validated SoundPlan card.
 *
 * The plan is a *proposal* produced before any SDK graph operation: it is never
 * the project source of truth. This card renders only what the host really
 * validated (design intent, acoustic targets, logical layers, timeline,
 * controls, constraints and the host's capability statement) plus, when it
 * exists, the host-computed mapping from each planned layer to the candidate
 * graph. Unknown or unsupported capability is stated honestly instead of
 * being hidden; `unsupported` always reads as “not implemented yet”.
 *
 * The card is display-only: it never modifies the project, never offers a
 * canvas focus action (an unapplied draft’s nodes are not current content) and
 * never re-shows the user’s prompt. Expanding is local UI state; nothing here
 * scrolls the surrounding panel or moves focus.
 */
import { computed, ref } from "vue";
import type { MessageKey } from "../i18n/index.ts";
import type {
  SoundPlan,
  SoundPlanControl,
  SoundPlanLayer,
  SoundPlanLayerMapping,
  SoundPlanMappingStatus,
  SoundPlanSupportLevel,
  SoundPlanTargets,
  SoundPlanTimelineStage,
} from "../../../../packages/anae-api-client/src/index.ts";
import {
  planConstraintLists,
  planMappingControl,
  type SoundPlanMappingView,
} from "../studio/agent/sound-plan-ui.ts";

const props = withDefaults(defineProps<{
  plan: SoundPlan;
  mapping?: SoundPlanMappingView | null;
  /** True when the card renders a saved record restored from project history. */
  restored?: boolean;
  t: (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
}>(), {
  mapping: null,
  restored: false,
});

interface PlanFact {
  readonly labelKey: MessageKey;
  readonly value: string;
}

interface ConstraintLine {
  readonly text: string;
  readonly sourceText: string | null;
}

interface AssumptionLine {
  readonly line: string;
  readonly reason: string | null;
}

interface LayerView {
  readonly layerId: string;
  readonly name: string;
  readonly role: string;
  readonly badgeText: string;
  readonly badgeClass: string;
  readonly designNote: string | null;
  readonly featureFacts: readonly PlanFact[];
  readonly nodeLines: readonly string[];
  readonly sharedLine: string | null;
  readonly relationLines: readonly string[];
  readonly mappingStatusText: string | null;
  readonly mappingStatusClass: string;
  readonly mappingNodes: string | null;
  readonly mappingReason: string | null;
  readonly mismatchedLines: readonly string[];
}

interface ControlView {
  readonly controlId: string;
  readonly label: string;
  readonly kindText: string;
  readonly metaLines: readonly string[];
  readonly supportText: string | null;
  readonly supportClass: string;
  readonly supportReason: string | null;
}

interface TimelineView {
  readonly stageId: string;
  readonly label: string;
  readonly rangeText: string;
  readonly layersText: string | null;
}

interface UnimplementedItem {
  readonly title: string;
  readonly reason: string | null;
}

const expanded = ref(false);

/* -- small locale-independent formatters ------------------------------ */

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function formatSeconds(value: number): string {
  return formatNumber(value);
}

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function formatTargetValue(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return formatNumber(value);
  if (value === "envelope") return props.t("agent.planEnvelopeValue");
  return "—";
}

const MOTION_KEYS: Readonly<Record<string, MessageKey>> = {
  steady: "agent.planMotionSteady",
  rising: "agent.planMotionRising",
  falling: "agent.planMotionFalling",
  oscillating: "agent.planMotionOscillating",
  random: "agent.planMotionRandom",
};

const SPACE_KEYS: Readonly<Record<string, MessageKey>> = {
  dry: "agent.planSpaceDry",
  room: "agent.planSpaceRoom",
  hall: "agent.planSpaceHall",
  outdoor: "agent.planSpaceOutdoor",
  custom: "agent.planSpaceCustom",
};

const RANDOM_KEYS: Readonly<Record<string, MessageKey>> = {
  none: "agent.planRandomNone",
  seeded: "agent.planRandomSeeded",
};

const ENVELOPE_KEYS: Readonly<Record<string, MessageKey>> = {
  percussive: "agent.planEnvelopePercussive",
  sustained: "agent.planEnvelopeSustained",
  swell: "agent.planEnvelopeSwell",
  gate: "agent.planEnvelopeGate",
  custom: "agent.planEnvelopeCustom",
};

const RELATION_KEYS: Readonly<Record<string, MessageKey>> = {
  feeds: "agent.planRelationFeeds",
  layers: "agent.planRelationLayers",
  modulates: "agent.planRelationModulates",
  decorates: "agent.planRelationDecorates",
  "shares-bus": "agent.planRelationSharesBus",
};

const CONTROL_KIND_KEYS: Readonly<Record<string, MessageKey>> = {
  continuous: "agent.planControlKindContinuous",
  event: "agent.planControlKindEvent",
  state: "agent.planControlKindState",
};

const FEATURE_KEYS: Readonly<Record<string, MessageKey>> = {
  nodeAndConnectionGraph: "agent.planFeatureNodeGraph",
  staticParameters: "agent.planFeatureStaticParameters",
  parameterEnvelopes: "agent.planFeatureEnvelopes",
  scheduledEvents: "agent.planFeatureScheduledEvents",
  internalModulation: "agent.planFeatureInternalModulation",
  externalContinuousControls: "agent.planFeatureExternalControls",
  externalEvents: "agent.planFeatureExternalEvents",
  stateTransitions: "agent.planFeatureStateTransitions",
  deterministicSeed: "agent.planFeatureDeterministicSeed",
};

const MAPPING_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  implemented: "agent.planStatusImplemented",
  partial: "agent.planStatusPartial",
  missing: "agent.planStatusMissing",
  unsupported: "agent.planStatusUnsupported",
};

const SUPPORT_KEYS: Readonly<Record<string, MessageKey>> = {
  wired: "agent.planSupportWired",
  partial: "agent.planSupportPartial",
  unsupported: "agent.planSupportUnsupported",
};

function mappedLabel(map: Readonly<Record<string, MessageKey>>, value: string): string {
  const key = map[value];
  return key === undefined ? value : props.t(key);
}

function mappingStatusText(status: string | null | undefined): string {
  const key = status === null || status === undefined ? undefined : MAPPING_STATUS_KEYS[status];
  return props.t(key ?? "agent.planStatusUnmapped");
}

function mappingStatusClass(status: string | null | undefined): string {
  return `status-${status ?? "unmapped"}`;
}

function supportLevelOf(level: string): SoundPlanSupportLevel | null {
  if (level === "wired") return "wired";
  if (level === "partial") return "partial";
  if (level === "unsupported" || level === "missing") return "unsupported";
  if (level === "implemented") return "wired";
  return null;
}

/* -- collapsed summary ------------------------------------------------- */

const intent = computed(() => props.plan.intent);
const summary = computed(() => intent.value.summary);
const designTypeKey = computed<MessageKey>(() =>
  intent.value.designType === "procedural"
    ? "agent.planDesignTypeProcedural"
    : "agent.planDesignTypeOneshot");
const layerCount = computed(() => props.plan.layers.length);

const durationText = computed<string | null>(() => {
  const duration = intent.value.durationSeconds;
  if (typeof duration === "number" && Number.isFinite(duration)) {
    return props.t("agent.planDuration", { seconds: formatSeconds(duration) });
  }
  // “持续运行” is only true for procedural plans; a one-shot plan that did not
  // declare a length makes no duration claim at all.
  return intent.value.designType === "procedural"
    ? props.t("agent.planContinuous")
    : null;
});

const mapping = computed<SoundPlanMappingView | null>(() => props.mapping ?? null);
const mappingLayers = computed<readonly SoundPlanLayerMapping[]>(() => mapping.value?.layers ?? []);
const hasMapping = computed(() => mappingLayers.value.length > 0);

function layerMapping(layerId: string): SoundPlanLayerMapping | null {
  return mappingLayers.value.find((entry) => entry.layerId === layerId) ?? null;
}

/* -- intent / targets facts -------------------------------------------- */

const intentFacts = computed<readonly PlanFact[]>(() => {
  const facts: PlanFact[] = [];
  const value = intent.value;
  if (value.material !== undefined && value.material !== "") {
    facts.push({ labelKey: "agent.planMaterial", value: value.material });
  }
  if (value.useCase !== undefined && value.useCase !== "") {
    facts.push({ labelKey: "agent.planUseCase", value: value.useCase });
  }
  if (value.style !== undefined && value.style !== "") {
    facts.push({ labelKey: "agent.planStyle", value: value.style });
  }
  if (value.spatial !== undefined && value.spatial !== "") {
    facts.push({ labelKey: "agent.planSpatial", value: value.spatial });
  }
  return facts;
});

const targets = computed<SoundPlanTargets | null>(() => props.plan.targets ?? null);

const targetFacts = computed<readonly PlanFact[]>(() => {
  const facts: PlanFact[] = [];
  const value = targets.value;
  if (value === null) return facts;
  const hz = () => props.t("agent.planUnitHz");
  const ms = () => props.t("agent.planUnitMs");
  if (typeof value.fundamentalHz === "number" && Number.isFinite(value.fundamentalHz)) {
    facts.push({
      labelKey: "agent.planTargetFundamental",
      value: `${formatNumber(value.fundamentalHz)} ${hz()}`,
    });
  }
  if (value.pitchMotion !== undefined) {
    facts.push({ labelKey: "agent.planTargetPitchMotion", value: mappedLabel(MOTION_KEYS, value.pitchMotion) });
  }
  if (typeof value.pitchRangeSemitones === "number" && Number.isFinite(value.pitchRangeSemitones)) {
    facts.push({
      labelKey: "agent.planTargetPitchRange",
      value: `${formatNumber(value.pitchRangeSemitones)} ${props.t("agent.planUnitSemitones")}`,
    });
  }
  const spectrum = value.spectrum;
  if (spectrum !== undefined) {
    const low = spectrum.lowHz;
    const high = spectrum.highHz;
    if (typeof low === "number" && typeof high === "number") {
      facts.push({
        labelKey: "agent.planTargetSpectrum",
        value: `${formatNumber(low)}–${formatNumber(high)} ${hz()}`,
      });
    }
    const start = spectrum.centroidStartHz;
    const end = spectrum.centroidEndHz;
    if (typeof start === "number" && typeof end === "number") {
      facts.push({
        labelKey: "agent.planTargetCentroid",
        value: `${formatNumber(start)} → ${formatNumber(end)} ${hz()}`,
      });
    } else if (typeof start === "number" || typeof end === "number") {
      const only = typeof start === "number" ? start : end;
      if (typeof only === "number") {
        facts.push({
          labelKey: "agent.planTargetCentroid",
          value: `${formatNumber(only)} ${hz()}`,
        });
      }
    }
  }
  if (typeof value.noiseRatio === "number" && Number.isFinite(value.noiseRatio)) {
    facts.push({ labelKey: "agent.planTargetNoiseRatio", value: formatPercent(value.noiseRatio) });
  }
  if (typeof value.inharmonicity === "number" && Number.isFinite(value.inharmonicity)) {
    facts.push({ labelKey: "agent.planTargetInharmonicity", value: formatPercent(value.inharmonicity) });
  }
  const transient: readonly [MessageKey, number | undefined][] = [
    ["agent.planTargetAttack", value.attackMs],
    ["agent.planTargetDecay", value.decayMs],
    ["agent.planTargetSustain", value.sustainMs],
    ["agent.planTargetRelease", value.releaseMs],
  ];
  for (const [labelKey, milliseconds] of transient) {
    if (typeof milliseconds === "number" && Number.isFinite(milliseconds)) {
      facts.push({ labelKey, value: `${formatNumber(milliseconds)} ${ms()}` });
    }
  }
  if (typeof value.peakDbfs === "number" && Number.isFinite(value.peakDbfs)) {
    facts.push({
      labelKey: "agent.planTargetPeak",
      value: `${formatNumber(value.peakDbfs)} ${props.t("agent.planUnitDbfs")}`,
    });
  }
  if (typeof value.distanceMeters === "number" && Number.isFinite(value.distanceMeters)) {
    facts.push({
      labelKey: "agent.planTargetDistance",
      value: `${formatNumber(value.distanceMeters)} ${props.t("agent.planUnitMeters")}`,
    });
  }
  const space = value.space;
  if (space !== undefined) {
    const parts: string[] = [];
    if (space.kind !== undefined) parts.push(mappedLabel(SPACE_KEYS, space.kind));
    if (typeof space.wetRatio === "number" && Number.isFinite(space.wetRatio)) {
      parts.push(props.t("agent.planWetRatio", { percent: formatPercent(space.wetRatio) }));
    }
    if (parts.length > 0) {
      facts.push({ labelKey: "agent.planTargetSpace", value: parts.join(" · ") });
    }
  }
  const randomness = value.randomness;
  if (randomness !== undefined) {
    const parts: string[] = [mappedLabel(RANDOM_KEYS, randomness.kind)];
    if (typeof randomness.seed === "number" && Number.isFinite(randomness.seed)) {
      parts.push(props.t("agent.planRandomSeed", { seed: randomness.seed }));
    }
    facts.push({ labelKey: "agent.planTargetRandomness", value: parts.join(" · ") });
    if (typeof randomness.timingJitterMs === "number" && Number.isFinite(randomness.timingJitterMs)) {
      facts.push({
        labelKey: "agent.planJitterTiming",
        value: `${formatNumber(randomness.timingJitterMs)} ${ms()}`,
      });
    }
    if (typeof randomness.levelJitterDb === "number" && Number.isFinite(randomness.levelJitterDb)) {
      facts.push({
        labelKey: "agent.planJitterLevel",
        value: `${formatNumber(randomness.levelJitterDb)} ${props.t("agent.planUnitDb")}`,
      });
    }
    if (typeof randomness.pitchJitterSemitones === "number"
      && Number.isFinite(randomness.pitchJitterSemitones)) {
      facts.push({
        labelKey: "agent.planJitterPitch",
        value: `${formatNumber(randomness.pitchJitterSemitones)} ${props.t("agent.planUnitSemitones")}`,
      });
    }
  }
  return facts;
});

/* -- layer views ------------------------------------------------------- */

function layerFeatureFacts(layer: SoundPlanLayer): readonly PlanFact[] {
  const facts: PlanFact[] = [];
  const pitch = layer.pitch;
  if (pitch !== undefined) {
    const parts: string[] = [];
    if (typeof pitch.fundamentalHz === "number" && Number.isFinite(pitch.fundamentalHz)) {
      parts.push(`${formatNumber(pitch.fundamentalHz)} ${props.t("agent.planUnitHz")}`);
    }
    if (pitch.motion !== undefined) parts.push(mappedLabel(MOTION_KEYS, pitch.motion));
    if (typeof pitch.rangeSemitones === "number" && Number.isFinite(pitch.rangeSemitones)) {
      parts.push(`${formatNumber(pitch.rangeSemitones)} ${props.t("agent.planUnitSemitones")}`);
    }
    if (parts.length > 0) facts.push({ labelKey: "agent.planLayerPitch", value: parts.join(" · ") });
  }
  const band = layer.spectrumHz;
  if (band !== undefined
    && typeof band.lowHz === "number" && typeof band.highHz === "number") {
    facts.push({
      labelKey: "agent.planLayerSpectrum",
      value: `${formatNumber(band.lowHz)}–${formatNumber(band.highHz)} ${props.t("agent.planUnitHz")}`,
    });
  }
  const transient = layer.transientMs;
  if (transient !== undefined) {
    const parts: string[] = [];
    const labels: readonly [MessageKey, number | undefined][] = [
      ["agent.planTargetAttack", transient.attackMs],
      ["agent.planTargetDecay", transient.decayMs],
      ["agent.planTargetSustain", transient.sustainMs],
      ["agent.planTargetRelease", transient.releaseMs],
    ];
    for (const [labelKey, milliseconds] of labels) {
      if (typeof milliseconds === "number" && Number.isFinite(milliseconds)) {
        parts.push(`${props.t(labelKey)} ${formatNumber(milliseconds)} ${props.t("agent.planUnitMs")}`);
      }
    }
    if (parts.length > 0) {
      facts.push({ labelKey: "agent.planLayerTransient", value: parts.join(" · ") });
    }
  }
  const amplitude = layer.amplitude;
  if (amplitude !== undefined) {
    const parts: string[] = [];
    if (typeof amplitude.peakDbfs === "number" && Number.isFinite(amplitude.peakDbfs)) {
      parts.push(`${formatNumber(amplitude.peakDbfs)} ${props.t("agent.planUnitDbfs")}`);
    }
    if (amplitude.envelope !== undefined) parts.push(mappedLabel(ENVELOPE_KEYS, amplitude.envelope));
    if (parts.length > 0) {
      facts.push({ labelKey: "agent.planLayerAmplitude", value: parts.join(" · ") });
    }
  }
  return facts;
}

function mappedLayerValues(entry: SoundPlanLayerMapping): readonly string[] {
  return entry.parameterTargets
    .filter((target) => target.status === "mismatched")
    .map((target) => `${target.nodeId}.${target.parameterId}: `
      + `${props.t("agent.planPlannedValue")} ${formatTargetValue(target.plannedValue)}`
      + ` → ${props.t("agent.planActualValue")} ${formatTargetValue(target.actualValue)}`);
}

const layerViews = computed<readonly LayerView[]>(() => props.plan.layers.map((layer) => {
  const entry = layerMapping(layer.layerId);
  const badgeStatus = entry?.status ?? layer.support ?? null;
  const nodeIds = entry?.nodeIds ?? [];
  return {
    layerId: layer.layerId,
    name: layer.name,
    role: layer.role,
    badgeText: entry !== null
      ? mappingStatusText(entry.status)
      : (layer.support !== undefined ? mappedLabel(SUPPORT_KEYS, layer.support) : ""),
    badgeClass: entry !== null ? mappingStatusClass(entry.status) : `status-support-${layer.support ?? "unmapped"}`,
    designNote: layer.designNote !== undefined && layer.designNote !== "" ? layer.designNote : null,
    featureFacts: layerFeatureFacts(layer),
    nodeLines: (layer.nodes ?? []).map((node) => `${node.nodeId} · ${node.moduleId}@${node.moduleVersion}`),
    sharedLine: (layer.sharedNodeIds ?? []).length > 0
      ? (layer.sharedNodeIds ?? []).join(", ")
      : null,
    relationLines: (layer.relations ?? []).map((relation) =>
      `${relation.layerId} · ${mappedLabel(RELATION_KEYS, relation.kind)}`),
    mappingStatusText: entry !== null ? mappingStatusText(entry.status) : null,
    mappingStatusClass: mappingStatusClass(entry?.status ?? badgeStatus),
    mappingNodes: nodeIds.length > 0 ? nodeIds.join(", ") : null,
    mappingReason: entry !== null && entry.reason !== "" ? entry.reason : null,
    mismatchedLines: entry !== null ? mappedLayerValues(entry) : [],
  };
}));

/* -- timeline ---------------------------------------------------------- */

const timelineViews = computed<readonly TimelineView[]>(() =>
  (props.plan.timeline ?? []).map((stage: SoundPlanTimelineStage) => {
    const start = formatSeconds(stage.startSeconds);
    const rangeText = typeof stage.endSeconds === "number"
      ? props.t("agent.planTimelineRange", { start, end: formatSeconds(stage.endSeconds) })
      : props.t("agent.planTimelineFrom", { start });
    const layerIds = stage.layerIds ?? [];
    return {
      stageId: stage.stageId,
      label: stage.label !== undefined && stage.label !== "" ? stage.label : stage.stageId,
      rangeText,
      layersText: layerIds.length > 0
        ? props.t("agent.planTimelineLayers", { layers: layerIds.join(", ") })
        : null,
    };
  }));

/* -- controls / procedural --------------------------------------------- */

const controls = computed<readonly SoundPlanControl[]>(() => props.plan.controls ?? []);
const procedural = computed(() => props.plan.procedural ?? null);
const hasDynamic = computed(() => controls.value.length > 0 || procedural.value !== null);

const controlViews = computed<readonly ControlView[]>(() => controls.value.map((control) => {
  const mapped = planMappingControl(mapping.value, control.controlId);
  const level = control.support ?? (mapped === null ? null : supportLevelOf(mapped.status));
  const normalized = level === null ? null : supportLevelOf(level);
  const metaLines: string[] = [];
  const unit = control.unit !== undefined && control.unit !== "" ? ` ${control.unit}` : "";
  if (typeof control.minimum === "number" && typeof control.maximum === "number") {
    metaLines.push(`${props.t("agent.planControlRange", {
      minimum: formatNumber(control.minimum),
      maximum: formatNumber(control.maximum),
    })}${unit}`);
  }
  if (typeof control.default === "number" && Number.isFinite(control.default)) {
    metaLines.push(`${props.t("agent.planControlDefault", {
      value: formatNumber(control.default),
    })}${unit}`);
  }
  if (typeof control.smoothingMs === "number" && Number.isFinite(control.smoothingMs)) {
    metaLines.push(props.t("agent.planControlSmoothing", {
      milliseconds: formatNumber(control.smoothingMs),
    }));
  }
  const affects = control.affectsLayerIds ?? [];
  if (affects.length > 0) {
    metaLines.push(props.t("agent.planControlAffects", { layers: affects.join(", ") }));
  }
  if (control.mappingText !== undefined && control.mappingText !== "") {
    metaLines.push(props.t("agent.planControlMapping", { text: control.mappingText }));
  }
  const reason = control.supportReason ?? mapped?.reason ?? "";
  return {
    controlId: control.controlId,
    label: control.label !== undefined && control.label !== "" ? control.label : control.controlId,
    kindText: control.unit !== undefined && control.unit !== ""
      ? `${mappedLabel(CONTROL_KIND_KEYS, control.kind)} · ${control.unit}`
      : mappedLabel(CONTROL_KIND_KEYS, control.kind),
    metaLines,
    supportText: normalized === null ? null : props.t(SUPPORT_KEYS[normalized] ?? "agent.planSupportUnsupported"),
    supportClass: `support-${normalized ?? "unknown"}`,
    supportReason: reason === "" ? null : reason,
  };
}));

const previewText = computed<string | null>(() => {
  const seconds = procedural.value?.previewSeconds;
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  return props.t("agent.planPreviewWindow", { seconds: formatSeconds(seconds) });
});

const stateLines = computed<readonly string[]>(() =>
  (procedural.value?.states ?? []).map((state) =>
    state.label !== "" ? state.label : state.stateId));

const transitionLines = computed<readonly string[]>(() =>
  (procedural.value?.transitions ?? []).map((transition) =>
    props.t("agent.planTransition", {
      from: transition.from,
      to: transition.to,
      seconds: formatSeconds(transition.seconds),
    })));

const eventLines = computed<readonly string[]>(() =>
  (procedural.value?.events ?? []).map((event) => {
    const parts: string[] = [event.label];
    if (event.description !== "") parts.push(event.description);
    if (event.controlId !== null && event.controlId !== undefined) {
      parts.push(props.t("agent.planEventControl", { controlId: event.controlId }));
    }
    return parts.join(" · ");
  }));

/* -- constraints / assumptions ----------------------------------------- */

const constraintViews = computed<{ readonly hard: readonly ConstraintLine[]; readonly soft: readonly ConstraintLine[] }>(() => {
  const intentConstraints = intent.value.constraints ?? [];
  const buckets = planConstraintLists(props.plan);
  const lines = (kind: "hard" | "soft"): readonly ConstraintLine[] => {
    const fromIntent = intentConstraints.filter((item) => item.kind === kind);
    if (fromIntent.length > 0) {
      return fromIntent.map((item) => ({
        text: item.text,
        sourceText: item.source === "user"
          ? props.t("agent.planConstraintSourceUser")
          : item.source === "model"
            ? props.t("agent.planConstraintSourceModel")
            : null,
      }));
    }
    const texts = kind === "hard" ? buckets.hard : buckets.soft;
    return texts.map((text) => ({ text, sourceText: null }));
  };
  return { hard: lines("hard"), soft: lines("soft") };
});

const assumptionViews = computed<readonly AssumptionLine[]>(() =>
  (intent.value.assumptions ?? []).map((assumption) => ({
    line: props.t("agent.planAssumptionLine", {
      field: assumption.field,
      value: assumption.value,
    }),
    reason: assumption.reason !== "" ? assumption.reason : null,
  })));

/* -- unimplemented parts ----------------------------------------------- */

const unimplementedViews = computed<readonly UnimplementedItem[]>(() => {
  const items: UnimplementedItem[] = [];
  const seen = new Set<string>();
  const add = (title: string, reason: string | null): void => {
    if (seen.has(title)) return;
    seen.add(title);
    items.push({ title, reason: reason === "" ? null : reason });
  };
  const featureLabel = (feature: string): string => mappedLabel(FEATURE_KEYS, feature);
  for (const entry of props.plan.support?.unsupported ?? []) {
    add(props.t("agent.planUnimplementedFeature", { feature: featureLabel(entry.feature) }),
      entry.reason);
  }
  for (const entry of mappingLayers.value) {
    if (entry.status === "implemented") continue;
    const layer = props.plan.layers.find((candidate) => candidate.layerId === entry.layerId);
    add(props.t("agent.planUnimplementedLayer", {
      layer: layer?.name ?? entry.layerId,
      status: mappingStatusText(entry.status),
    }), entry.reason);
  }
  // M3-04a: a shared bus/输出 path that does not match the plan degrades the
  // layers that route through it, so it is reported once with its own reason
  // (parameter, envelope, connection endpoints or output endpoint).
  const sharedMapping = mapping.value?.shared ?? null;
  if (sharedMapping !== null && sharedMapping.status !== "implemented"
    && sharedMapping.status !== "unsupported") {
    add(props.t("agent.planUnimplementedShared", {
      status: mappingStatusText(sharedMapping.status),
    }), sharedMapping.reason ?? "");
  }
  const mappedControlIds = new Set((mapping.value?.controls ?? []).map((entry) => entry.controlId));
  for (const entry of mapping.value?.controls ?? []) {
    if (entry.status === "implemented") continue;
    const control = controls.value.find((candidate) => candidate.controlId === entry.controlId);
    add(props.t("agent.planUnimplementedControl", {
      control: control?.label ?? entry.controlId,
      status: mappingStatusText(entry.status),
    }), entry.reason);
  }
  for (const control of controls.value) {
    if (control.support !== "unsupported" || mappedControlIds.has(control.controlId)) continue;
    add(props.t("agent.planUnimplementedControl", {
      control: control.label,
      status: props.t("agent.planStatusUnsupported"),
    }), control.supportReason ?? "");
  }
  for (const layer of props.plan.layers) {
    if (layer.support !== "unsupported" || layerMapping(layer.layerId) !== null) continue;
    add(props.t("agent.planUnimplementedLayer", {
      layer: layer.name,
      status: props.t("agent.planStatusUnsupported"),
    }), layer.supportReason ?? "");
  }
  return items;
});

const layerCountText = computed(() =>
  props.t("agent.planLayerCount", { count: layerCount.value }));

function layerDotClass(layerId: string): string {
  return `dot-${layerMapping(layerId)?.status ?? "unmapped"}`;
}

function layerDotTitle(layer: SoundPlanLayer): string {
  const entry = layerMapping(layer.layerId);
  return `${layer.name} · ${mappingStatusText(entry?.status ?? null)}`;
}
</script>

<template>
  <section class="plan-card" :class="{ restored }" data-sound-plan :data-plan-id="plan.planId">
    <button
      type="button"
      class="plan-head"
      :aria-expanded="expanded"
      aria-controls="agent-sound-plan-body"
      :aria-label="t('agent.planToggleAria')"
      data-plan-toggle
      @click="expanded = !expanded"
    >
      <span class="plan-chip" :class="`type-${plan.intent.designType}`">{{ t(designTypeKey) }}</span>
      <span class="plan-head-text">
        <span class="plan-summary">{{ summary }}</span>
        <span v-if="restored" class="plan-restored">{{ t("agent.planRestored") }}</span>
      </span>
      <span class="plan-meta">
        <span class="plan-meta-item">{{ layerCountText }}</span>
        <span v-if="durationText" class="plan-meta-item">{{ durationText }}</span>
        <span v-if="hasMapping" class="plan-dots" aria-hidden="true">
          <span
            v-for="layer in plan.layers"
            :key="layer.layerId"
            class="plan-dot"
            :class="layerDotClass(layer.layerId)"
            :title="layerDotTitle(layer)"
          ></span>
        </span>
        <span class="plan-chevron" :class="{ open: expanded }" aria-hidden="true">▾</span>
      </span>
    </button>

    <div v-if="expanded" id="agent-sound-plan-body" class="plan-body" data-plan-body>
      <!-- 1. design summary -->
      <section class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionIntent") }}</h3>
        <p class="plan-prose">{{ summary }}</p>
        <dl v-if="intentFacts.length > 0" class="plan-facts">
          <div v-for="fact in intentFacts" :key="fact.labelKey" class="plan-fact">
            <dt>{{ t(fact.labelKey) }}</dt>
            <dd>{{ fact.value }}</dd>
          </div>
        </dl>
      </section>

      <!-- 2. only the declared acoustic targets -->
      <section v-if="targetFacts.length > 0" class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionTargets") }}</h3>
        <dl class="plan-facts">
          <div v-for="fact in targetFacts" :key="fact.labelKey" class="plan-fact">
            <dt>{{ t(fact.labelKey) }}</dt>
            <dd>{{ fact.value }}</dd>
          </div>
        </dl>
      </section>

      <!-- 3. logical layers, one collapsible row each -->
      <section class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionLayers") }}</h3>
        <div class="plan-layers">
          <details v-for="item in layerViews" :key="item.layerId" class="layer-row" :data-layer-id="item.layerId">
            <summary class="layer-summary">
              <span v-if="item.badgeText" class="status-badge" :class="item.badgeClass">{{ item.badgeText }}</span>
              <strong class="layer-name">{{ item.name }}</strong>
              <span class="layer-role">{{ item.role }}</span>
            </summary>
            <div class="layer-body">
              <p v-if="item.designNote" class="plan-prose">{{ item.designNote }}</p>

              <div v-if="item.featureFacts.length > 0" class="layer-block">
                <span class="layer-block-title">{{ t("agent.planLayerFeatures") }}</span>
                <dl class="plan-facts">
                  <div v-for="fact in item.featureFacts" :key="fact.labelKey" class="plan-fact">
                    <dt>{{ t(fact.labelKey) }}</dt>
                    <dd>{{ fact.value }}</dd>
                  </div>
                </dl>
              </div>

              <div v-if="item.nodeLines.length > 0" class="layer-block">
                <span class="layer-block-title">{{ t("agent.planLayerNodes") }}</span>
                <ul class="plan-list">
                  <li v-for="node in item.nodeLines" :key="node">{{ node }}</li>
                </ul>
              </div>

              <div v-if="item.sharedLine" class="layer-block">
                <span class="layer-block-title">{{ t("agent.planLayerShared") }}</span>
                <p class="plan-prose">{{ item.sharedLine }}</p>
              </div>

              <div v-if="item.relationLines.length > 0" class="layer-block">
                <span class="layer-block-title">{{ t("agent.planLayerRelations") }}</span>
                <ul class="plan-list">
                  <li v-for="relation in item.relationLines" :key="relation">{{ relation }}</li>
                </ul>
              </div>

              <div v-if="item.mappingStatusText" class="layer-block mapping-block">
                <span class="layer-block-title">{{ t("agent.planLayerMapping") }}</span>
                <span class="status-badge" :class="item.mappingStatusClass">{{ item.mappingStatusText }}</span>
                <p v-if="item.mappingNodes" class="plan-prose">
                  {{ t("agent.planLayerMappingNodes") }} · {{ item.mappingNodes }}
                </p>
                <p v-if="item.mappingReason" class="plan-prose">
                  {{ t("agent.planLayerMappingReason") }} · {{ item.mappingReason }}
                </p>
                <template v-if="item.mismatchedLines.length > 0">
                  <span class="layer-block-title">{{ t("agent.planLayerMismatch") }}</span>
                  <ul class="plan-list mismatch-list">
                    <li v-for="line in item.mismatchedLines" :key="line">{{ line }}</li>
                  </ul>
                </template>
              </div>
            </div>
          </details>
        </div>
      </section>

      <!-- 4. time behaviour -->
      <section v-if="timelineViews.length > 0" class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionTimeline") }}</h3>
        <ol class="plan-timeline">
          <li v-for="stage in timelineViews" :key="stage.stageId" class="timeline-row">
            <span class="timeline-label">{{ stage.label }}</span>
            <span class="timeline-range">{{ stage.rangeText }}</span>
            <small v-if="stage.layersText" class="timeline-layers">{{ stage.layersText }}</small>
          </li>
        </ol>
      </section>

      <!-- 5. dynamic controls, states and events (only when present) -->
      <section v-if="hasDynamic" class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionDynamic") }}</h3>

        <div v-if="previewText" class="preview-window">
          <span class="preview-label">{{ previewText }}</span>
          <span class="preview-hint">{{ t("agent.planPreviewWindowHint") }}</span>
        </div>

        <div v-for="control in controlViews" :key="control.controlId" class="control-row" :data-control-id="control.controlId">
          <div class="control-head">
            <strong class="control-label">{{ control.label }}</strong>
            <span class="control-kind">{{ control.kindText }}</span>
            <span
              v-if="control.supportText"
              class="support-badge"
              :class="control.supportClass"
            >{{ control.supportText }}</span>
          </div>
          <p v-if="control.supportReason" class="support-reason">
            {{ t("agent.planReason", { reason: control.supportReason }) }}
          </p>
          <p v-for="line in control.metaLines" :key="line" class="control-meta">{{ line }}</p>
        </div>

        <div v-if="stateLines.length > 0" class="layer-block">
          <span class="layer-block-title">{{ t("agent.planStates") }}</span>
          <ul class="plan-list">
            <li v-for="state in stateLines" :key="state">{{ state }}</li>
          </ul>
        </div>

        <div v-if="transitionLines.length > 0" class="layer-block">
          <span class="layer-block-title">{{ t("agent.planTransitions") }}</span>
          <ul class="plan-list">
            <li v-for="line in transitionLines" :key="line">{{ line }}</li>
          </ul>
        </div>

        <div v-if="eventLines.length > 0" class="layer-block">
          <span class="layer-block-title">{{ t("agent.planEvents") }}</span>
          <ul class="plan-list">
            <li v-for="line in eventLines" :key="line">{{ line }}</li>
          </ul>
        </div>
      </section>

      <!-- 6. hard constraints and soft goals are visually distinct -->
      <section
        v-if="constraintViews.hard.length > 0 || constraintViews.soft.length > 0 || assumptionViews.length > 0"
        class="plan-section"
      >
        <h3 class="plan-section-title">{{ t("agent.planSectionConstraints") }}</h3>
        <div v-if="constraintViews.hard.length > 0" class="constraint-block hard">
          <span class="layer-block-title">{{ t("agent.planConstraintsHard") }}</span>
          <ul class="plan-list">
            <li v-for="line in constraintViews.hard" :key="line.text">
              {{ line.text }}<small v-if="line.sourceText" class="constraint-source">{{ line.sourceText }}</small>
            </li>
          </ul>
        </div>
        <div v-if="constraintViews.soft.length > 0" class="constraint-block soft">
          <span class="layer-block-title">{{ t("agent.planConstraintsSoft") }}</span>
          <ul class="plan-list">
            <li v-for="line in constraintViews.soft" :key="line.text">
              {{ line.text }}<small v-if="line.sourceText" class="constraint-source">{{ line.sourceText }}</small>
            </li>
          </ul>
        </div>
        <div v-if="assumptionViews.length > 0" class="constraint-block assumptions">
          <span class="layer-block-title">{{ t("agent.planAssumptions") }}</span>
          <ul class="plan-list">
            <li v-for="line in assumptionViews" :key="line.line">
              {{ line.line }}
              <small v-if="line.reason" class="assumption-reason">
                {{ t("agent.planAssumptionReason", { reason: line.reason }) }}
              </small>
            </li>
          </ul>
        </div>
      </section>

      <!-- 7. what this build cannot wire yet, with the host's reason -->
      <section v-if="unimplementedViews.length > 0" class="plan-section">
        <h3 class="plan-section-title">{{ t("agent.planSectionUnimplemented") }}</h3>
        <ul class="plan-list unimplemented-list">
          <li v-for="item in unimplementedViews" :key="item.title">
            <span class="unimplemented-title">{{ item.title }}</span>
            <small v-if="item.reason" class="unimplemented-reason">{{ item.reason }}</small>
          </li>
        </ul>
      </section>

      <p class="plan-footer">{{ t("agent.planPlanId", { planId: plan.planId }) }}</p>
    </div>
  </section>
</template>

<style scoped>
.plan-card {
  border-radius: var(--anae-radius-md);
  border: 1px solid var(--anae-glass-pill-border);
  background: var(--anae-glass-pill-active);
  box-shadow: var(--anae-glass-rim-top);
  overflow: hidden;
}

.plan-card.restored {
  border-color: color-mix(in srgb, var(--anae-border-default) 80%, transparent);
}

.plan-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  background: transparent;
  color: var(--anae-text-primary);
  text-align: start;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.plan-head:hover {
  background: color-mix(in srgb, var(--anae-text-primary) 4%, transparent);
}

.plan-head:focus-visible {
  outline: 1px solid var(--anae-border-focus);
  outline-offset: -1px;
}

.plan-chip {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: var(--anae-radius-pill);
  background: var(--anae-accent-primary-soft);
  color: var(--anae-accent-primary);
  font-size: 9.5px;
  font-weight: 600;
  white-space: nowrap;
}

.plan-chip.type-procedural {
  background: color-mix(in srgb, var(--anae-signal-control) 16%, transparent);
  color: var(--anae-signal-control);
}

.plan-head-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1 1 auto;
  min-width: 0;
}

.plan-summary {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.45;
  color: var(--anae-text-secondary);
}

.plan-restored {
  font-size: 9px;
  color: var(--anae-text-muted);
}

.plan-meta {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
  padding-top: 1px;
}

.plan-meta-item {
  font-family: var(--anae-font-mono);
  font-size: 9px;
  color: var(--anae-text-muted);
  white-space: nowrap;
}

.plan-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.plan-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--anae-text-muted);
}

.plan-dot.dot-implemented { background: var(--anae-accent-play); }
.plan-dot.dot-partial { background: var(--anae-accent-warn); }
.plan-dot.dot-missing { background: var(--anae-accent-danger); }
.plan-dot.dot-unsupported {
  background: transparent;
  border: 1px solid var(--anae-text-muted);
}
.plan-dot.dot-unmapped {
  background: transparent;
  border: 1px dashed var(--anae-text-muted);
}

.plan-chevron {
  font-size: 10px;
  color: var(--anae-text-muted);
  transition: transform 0.2s ease;
}

.plan-chevron.open {
  transform: rotate(180deg);
}

.plan-body {
  display: grid;
  gap: 10px;
  max-height: min(52vh, 460px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 10px 10px;
  border-top: 1px solid var(--anae-border-subtle);
}

.plan-section {
  display: grid;
  gap: 5px;
}

.plan-section-title {
  margin: 0;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--anae-text-muted);
}

.plan-prose {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--anae-text-secondary);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.plan-facts {
  display: grid;
  gap: 3px;
  margin: 0;
}

.plan-fact {
  display: flex;
  gap: 8px;
  font-size: 10px;
  line-height: 1.45;
}

.plan-fact dt {
  flex: 0 0 72px;
  color: var(--anae-text-muted);
}

.plan-fact dd {
  margin: 0;
  min-width: 0;
  color: var(--anae-text-primary);
  overflow-wrap: anywhere;
}

.plan-layers {
  display: grid;
  gap: 4px;
}

.layer-row {
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: color-mix(in srgb, var(--anae-bg-well) 82%, transparent);
  overflow: hidden;
}

.layer-summary {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 5px 8px;
  cursor: pointer;
  list-style: none;
  font-size: 10.5px;
}

.layer-summary::-webkit-details-marker {
  display: none;
}

.layer-name {
  color: var(--anae-text-primary);
  font-weight: 600;
  white-space: nowrap;
}

.layer-role {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--anae-text-muted);
  font-size: 9.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layer-body {
  display: grid;
  gap: 7px;
  padding: 0 8px 8px;
}

.layer-block {
  display: grid;
  gap: 3px;
}

.layer-block-title {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--anae-text-secondary);
}

.status-badge {
  flex: 0 0 auto;
  align-self: center;
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  font-size: 9px;
  font-weight: 600;
  white-space: nowrap;
  background: var(--anae-bg-control);
  color: var(--anae-text-secondary);
}

.status-badge.status-implemented,
.status-badge.status-support-wired {
  background: color-mix(in srgb, var(--anae-accent-play) 18%, transparent);
  color: var(--anae-accent-play);
}

.status-badge.status-partial,
.status-badge.status-support-partial {
  background: color-mix(in srgb, var(--anae-accent-warn) 18%, transparent);
  color: var(--anae-accent-warn);
}

.status-badge.status-missing {
  background: color-mix(in srgb, var(--anae-accent-danger) 16%, transparent);
  color: var(--anae-accent-danger);
}

.status-badge.status-unsupported,
.status-badge.status-support-unsupported {
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
  border: 1px dashed var(--anae-border-default);
}

.status-badge.status-unmapped,
.status-badge.status-support-unmapped {
  background: transparent;
  color: var(--anae-text-muted);
  border: 1px dashed var(--anae-border-subtle);
}

.mapping-block {
  padding: 6px 7px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: color-mix(in srgb, var(--anae-bg-control) 55%, transparent);
}

.mismatch-list li {
  color: var(--anae-accent-warn);
}

.plan-list {
  margin: 0;
  padding-inline-start: 14px;
  display: grid;
  gap: 2px;
  font-size: 10px;
  line-height: 1.5;
  color: var(--anae-text-secondary);
  overflow-wrap: anywhere;
}

.plan-timeline {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 3px;
}

.timeline-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 10px;
}

.timeline-label {
  color: var(--anae-text-primary);
  font-weight: 500;
}

.timeline-range {
  font-family: var(--anae-font-mono);
  font-size: 9px;
  color: var(--anae-text-muted);
}

.timeline-layers {
  flex-basis: 100%;
  color: var(--anae-text-muted);
  font-size: 9px;
}

.preview-window {
  display: grid;
  gap: 1px;
  padding: 5px 7px;
  border-radius: var(--anae-radius-sm);
  border: 1px dashed color-mix(in srgb, var(--anae-signal-control) 40%, transparent);
  background: color-mix(in srgb, var(--anae-signal-control) 8%, transparent);
}

.preview-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.preview-hint {
  font-size: 9px;
  color: var(--anae-text-muted);
}

.control-row {
  display: grid;
  gap: 2px;
  padding: 6px 7px;
  border-radius: var(--anae-radius-sm);
  border: 1px solid var(--anae-border-subtle);
  background: color-mix(in srgb, var(--anae-bg-well) 82%, transparent);
}

.control-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.control-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--anae-text-primary);
}

.control-kind {
  font-size: 9px;
  color: var(--anae-text-muted);
}

.support-badge {
  margin-inline-start: auto;
  padding: 1px 6px;
  border-radius: var(--anae-radius-pill);
  font-size: 9px;
  font-weight: 600;
  background: var(--anae-bg-control);
  color: var(--anae-text-muted);
}

.support-badge.support-wired {
  background: color-mix(in srgb, var(--anae-accent-play) 18%, transparent);
  color: var(--anae-accent-play);
}

.support-badge.support-partial {
  background: color-mix(in srgb, var(--anae-accent-warn) 18%, transparent);
  color: var(--anae-accent-warn);
}

.support-badge.support-unsupported {
  border: 1px dashed var(--anae-border-default);
}

.support-reason {
  margin: 0;
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--anae-accent-warn);
  overflow-wrap: anywhere;
}

.control-meta {
  margin: 0;
  font-size: 9.5px;
  line-height: 1.45;
  color: var(--anae-text-muted);
  overflow-wrap: anywhere;
}

.constraint-block {
  display: grid;
  gap: 3px;
  padding: 5px 7px;
  border-radius: var(--anae-radius-sm);
  border-inline-start: 2px solid var(--anae-border-strong);
  background: color-mix(in srgb, var(--anae-bg-well) 72%, transparent);
}

.constraint-block.hard {
  border-inline-start-color: var(--anae-accent-danger);
}

.constraint-block.soft {
  border-inline-start-color: var(--anae-border-strong);
}

.constraint-block.assumptions {
  border-inline-start-color: var(--anae-signal-control);
}

.constraint-source {
  margin-inline-start: 6px;
  color: var(--anae-text-muted);
  font-size: 9px;
}

.assumption-reason {
  display: block;
  color: var(--anae-text-muted);
  font-size: 9px;
}

.unimplemented-list {
  padding: 6px 8px;
  border-radius: var(--anae-radius-sm);
  border: 1px dashed color-mix(in srgb, var(--anae-accent-warn) 40%, transparent);
  background: color-mix(in srgb, var(--anae-accent-warn) 6%, transparent);
  list-style: none;
  padding-inline-start: 8px;
}

.unimplemented-title {
  color: var(--anae-text-primary);
  font-weight: 500;
}

.unimplemented-reason {
  display: block;
  color: var(--anae-text-muted);
  font-size: 9px;
}

.plan-footer {
  margin: 2px 0 0;
  font-family: var(--anae-font-mono);
  font-size: 8.5px;
  color: var(--anae-text-muted);
  overflow-wrap: anywhere;
}
</style>
