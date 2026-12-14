/**
 * SoundPlan v1 — public TypeScript view of the host-validated sound design plan
 * contract (`anae-sound-plan/1`, format version `schemaVersion: "1.0"`).
 *
 * The authoritative implementation is
 * `services/anae-api/anae_agent/soundplan.py`; the types here mirror what it
 * produces:
 *
 * - `validate_plan()` returns the canonical body (design intent, acoustic
 *   targets, logical layers, graph proposal, timeline, controls, procedural
 *   behaviour, constraints);
 * - `bind_host_identity()` adds the fields only the host may decide (`planId`,
 *   `planRevision`, `createdAt`, `project`, `status`, `model`, ...);
 * - `map_plan_to_graph()` produces {@link SoundPlanMapping} once the candidate
 *   graph exists;
 * - `capability_support()` produces {@link SoundPlanSupport}, the host's honest
 *   statement about what the current SDK can actually wire.
 *
 * A SoundPlan is a *proposal* bound to one base revision. It is not a second
 * source of truth: the project document and SoundGraph stay authoritative and
 * the host validator decides what may be built from a plan.
 *
 * Keep the limit constants below in sync with `soundplan.py`; they are exported
 * so the Studio can show budget warnings without hard-coding numbers.
 *
 * This module has no I/O and no dependencies beyond the shared `Result` /
 * `ApiFailure` types of {@link file://./index.ts}.
 */

import type { ApiFailure, Result } from "./index.ts";

/* ------------------------------------------------------------------ */
/* Version                                                             */
/* ------------------------------------------------------------------ */

/** Format version of the plan document. Only breaking shape changes bump it. */
export const SOUND_PLAN_SCHEMA_VERSION = "1.0" as const;

/** Contract codename reported by host support statements. */
export const SOUND_PLAN_CONTRACT = "anae-sound-plan/1" as const;

/* ------------------------------------------------------------------ */
/* Enumerations (mirror the tuples at the top of soundplan.py)        */
/* ------------------------------------------------------------------ */

/** Model-chosen kind of sound: a one-shot effect or a procedural asset. */
export type SoundPlanDesignType = "oneshot" | "procedural";

/** Plan lifecycle. Only the host advances it; it never starts a build from a
 * state other than `validated`. */
export type SoundPlanStatus = "validated" | "applied" | "discarded" | "expired";

/** Outcome of comparing one planned layer with the built candidate graph. */
export type SoundPlanMappingStatus = "implemented" | "partial" | "missing" | "unsupported";

/** What the host can really wire today, per dynamic-control feature. */
export type SoundPlanSupportLevel = "wired" | "partial" | "unsupported";

/** Constraint bucket: a hard requirement or a soft preference. */
export type SoundPlanConstraintKind = "hard" | "soft";

/** Who authored a constraint clause. */
export type SoundPlanConstraintSource = "user" | "model";

/** How a layer's pitch moves over time. */
export type SoundPlanPitchMotion = "steady" | "rising" | "falling" | "oscillating" | "random";

/** Envelope character of a layer's amplitude. */
export type SoundPlanEnvelopeShape = "percussive" | "sustained" | "swell" | "gate" | "custom";

/** Spatial character target. */
export type SoundPlanSpaceKind = "dry" | "room" | "hall" | "outdoor" | "custom";

/** Randomness policy: none, or a deterministic seeded generator. */
export type SoundPlanRandomKind = "none" | "seeded";

/** Kind of an external control exposed by a procedural sound. */
export type SoundPlanControlKind = "continuous" | "event" | "state";

/** How one logical layer relates to another. */
export type SoundPlanRelationKind = "feeds" | "layers" | "modulates" | "decorates" | "shares-bus";

/** Dynamic-control capability names reported in `support.features`. */
export type SoundPlanFeature =
  | "nodeAndConnectionGraph"
  | "staticParameters"
  | "parameterEnvelopes"
  | "scheduledEvents"
  | "internalModulation"
  | "externalContinuousControls"
  | "externalEvents"
  | "stateTransitions"
  | "deterministicSeed";

const SOUND_PLAN_STATUSES: readonly SoundPlanStatus[] = ["validated", "applied", "discarded", "expired"];
const SOUND_PLAN_DESIGN_TYPES: readonly SoundPlanDesignType[] = ["oneshot", "procedural"];
const SOUND_PLAN_MAPPING_STATUSES: readonly SoundPlanMappingStatus[] = [
  "implemented",
  "partial",
  "missing",
  "unsupported",
];
const SOUND_PLAN_SUPPORT_LEVELS: readonly SoundPlanSupportLevel[] = ["wired", "partial", "unsupported"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Narrow an unknown value to a known design type. */
export function isSoundPlanDesignType(value: unknown): value is SoundPlanDesignType {
  return typeof value === "string" && (SOUND_PLAN_DESIGN_TYPES as readonly string[]).includes(value);
}

/** Narrow an unknown value to a known plan lifecycle status. */
export function isSoundPlanStatus(value: unknown): value is SoundPlanStatus {
  return typeof value === "string" && (SOUND_PLAN_STATUSES as readonly string[]).includes(value);
}

/** Narrow an unknown value to a known mapping status. */
export function isSoundPlanMappingStatus(value: unknown): value is SoundPlanMappingStatus {
  return typeof value === "string" && (SOUND_PLAN_MAPPING_STATUSES as readonly string[]).includes(value);
}

/** Narrow an unknown value to a known capability support level. */
export function isSoundPlanSupportLevel(value: unknown): value is SoundPlanSupportLevel {
  return typeof value === "string" && (SOUND_PLAN_SUPPORT_LEVELS as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------ */
/* Budgets — keep in sync with soundplan.py                            */
/* ------------------------------------------------------------------ */

/** Maximum logical layers in one plan (`MAX_LAYERS`). */
export const MAX_PLAN_LAYERS = 8;
/** Maximum shared nodes in one plan (`MAX_SHARED_NODES`). */
export const MAX_PLAN_SHARED_NODES = 8;
/** Maximum candidate nodes per layer (`MAX_NODES_PER_LAYER`). */
export const MAX_PLAN_NODES_PER_LAYER = 12;
/** Maximum candidate nodes across layers and shared nodes (`MAX_NODES_TOTAL`). */
export const MAX_PLAN_NODES_TOTAL = 40;
/** Maximum connections in one plan (`MAX_CONNECTIONS`). */
export const MAX_PLAN_CONNECTIONS = 56;
/** Maximum envelopes across all nodes (`MAX_ENVELOPES`). */
export const MAX_PLAN_ENVELOPES = 24;
/** Maximum points per envelope (`MAX_ENVELOPE_POINTS`). */
export const MAX_ENVELOPE_POINTS = 32;
/** Maximum timeline stages (`MAX_TIMELINE_STAGES`). */
export const MAX_PLAN_TIMELINE_STAGES = 12;
/** Maximum dynamic controls (`MAX_CONTROLS`). */
export const MAX_PLAN_CONTROLS = 12;
/** Maximum layer links of one control (`MAX_CONTROL_LINKS`). */
export const MAX_PLAN_CONTROL_LINKS = 8;
/** Maximum layer relations of one layer (`MAX_RELATIONS`). */
export const MAX_PLAN_RELATIONS = 8;
/** Maximum intent constraints (`MAX_CONSTRAINTS`). */
export const MAX_PLAN_CONSTRAINTS = 12;
/** Maximum intent assumptions (`MAX_ASSUMPTIONS`). */
export const MAX_PLAN_ASSUMPTIONS = 8;
/** Maximum candidate modules per layer (`MAX_CANDIDATE_MODULES`). */
export const MAX_PLAN_CANDIDATE_MODULES = 12;
/** Maximum projected graph operations for one plan (`MAX_PROJECTED_OPERATIONS`). */
export const MAX_PLAN_PROJECTED_OPERATIONS = 128;
/** Maximum serialized plan size in bytes (`MAX_PLAN_BYTES` = 192 KiB). */
export const MAX_PLAN_BYTES = 192 * 1024;
/** Maximum length of one text field (`MAX_TEXT`). */
export const MAX_TEXT = 4_000;
/** Maximum length of `intent.requestText` (`MAX_REQUEST_TEXT`). */
export const MAX_REQUEST_TEXT = 4_000;

/* ------------------------------------------------------------------ */
/* Canonical body: intent, targets                                     */
/* ------------------------------------------------------------------ */

/** One explicit requirement clause the design must respect. */
export interface SoundPlanConstraint {
  readonly kind: SoundPlanConstraintKind;
  readonly text: string;
  /** `user` for the user's own words, `model` for a constraint the model added. */
  readonly source: SoundPlanConstraintSource;
}

/** One assumption the model filled in where the request was silent.
 *
 * Assumptions are explicitly *not* measured acoustic facts; numeric design
 * goals belong to {@link SoundPlanTargets}. */
export interface SoundPlanAssumption {
  readonly field: string;
  readonly value: string;
  /** Why the model assumed this value; empty string when it gave none. */
  readonly reason: string;
}

/** Design intent of a plan (`intent`). */
export interface SoundPlanIntent {
  /** One-line design summary; bounded by `MAX_TEXT`. */
  readonly summary: string;
  /** The user's own request, back-filled by the host; bounded by `MAX_REQUEST_TEXT`. */
  readonly requestText: string;
  readonly designType: SoundPlanDesignType;
  /** Requested length in seconds for one-shot sounds (0.02–60). */
  readonly durationSeconds?: number;
  /** Material/source keywords the request mentioned (≤6). */
  readonly sources?: readonly string[];
  readonly material?: string;
  readonly physicalBehavior?: string;
  readonly useCase?: string;
  readonly style?: string;
  readonly spatial?: string;
  readonly constraints?: readonly SoundPlanConstraint[];
  readonly assumptions?: readonly SoundPlanAssumption[];
}

/** Frequency region of a target spectrum (Hz). */
export interface SoundPlanSpectrum {
  readonly lowHz?: number;
  readonly highHz?: number;
  readonly centroidStartHz?: number;
  readonly centroidEndHz?: number;
}

/** Spatial target: character plus a wet ratio (0–1). */
export interface SoundPlanSpace {
  readonly kind?: SoundPlanSpaceKind;
  readonly wetRatio?: number;
}

/** Randomness target/policy. A `seeded` policy must carry a deterministic seed. */
export interface SoundPlanRandomness {
  readonly kind: SoundPlanRandomKind;
  readonly seed?: number;
  readonly timingJitterMs?: number;
  readonly levelJitterDb?: number;
  readonly pitchJitterSemitones?: number;
}

/** Acoustic design goals (`targets`). Every field is optional and describes a
 * design target, never a measurement. */
export interface SoundPlanTargets {
  readonly fundamentalHz?: number;
  readonly pitchMotion?: SoundPlanPitchMotion;
  readonly pitchRangeSemitones?: number;
  readonly spectrum?: SoundPlanSpectrum;
  readonly noiseRatio?: number;
  readonly inharmonicity?: number;
  readonly attackMs?: number;
  readonly decayMs?: number;
  readonly sustainMs?: number;
  readonly releaseMs?: number;
  readonly peakDbfs?: number;
  readonly distanceMeters?: number;
  readonly space?: SoundPlanSpace;
  readonly randomness?: SoundPlanRandomness;
}

/* ------------------------------------------------------------------ */
/* Canonical body: layers and graph proposal                           */
/* ------------------------------------------------------------------ */

/** One envelope point on an automatable parameter. */
export interface SoundPlanEnvelopePoint {
  readonly timeSeconds: number;
  readonly value: number;
}

/** A non-empty, strictly increasing envelope. */
export type SoundPlanEnvelope = readonly [SoundPlanEnvelopePoint, ...SoundPlanEnvelopePoint[]];

/** Pitch description of a logical layer. */
export interface SoundPlanPitch {
  readonly fundamentalHz?: number;
  readonly motion?: SoundPlanPitchMotion;
  readonly rangeSemitones?: number;
}

/** Frequency band (Hz) with `lowHz < highHz`. */
export interface SoundPlanBand {
  readonly lowHz?: number;
  readonly highHz?: number;
}

/** Attack/decay/sustain/release description in milliseconds. */
export interface SoundPlanTransient {
  readonly attackMs?: number;
  readonly decayMs?: number;
  readonly sustainMs?: number;
  readonly releaseMs?: number;
}

/** Amplitude description of a layer. */
export interface SoundPlanAmplitude {
  readonly peakDbfs?: number;
  readonly envelope?: SoundPlanEnvelopeShape;
}

/** Timing of a layer within the plan (seconds). */
export interface SoundPlanTime {
  readonly startSeconds?: number;
  readonly durationSeconds?: number;
  readonly loop?: boolean;
}

/** A relation from one logical layer to another. */
export interface SoundPlanRelation {
  readonly layerId: string;
  readonly kind: SoundPlanRelationKind;
}

/** A candidate node the plan proposes to add to the graph.
 *
 * `moduleId`/`moduleVersion` must come from the real host module catalog, and
 * `envelopes` may only target parameters with `automatable: true`. */
export interface SoundPlanNode {
  /** Stable, plan-unique node id. */
  readonly nodeId: string;
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly parameters: Readonly<Record<string, number>>;
  readonly envelopes: Readonly<Record<string, SoundPlanEnvelope>>;
  readonly label?: string;
}

/** One logical sound layer (`layers[]`). It does not have to map 1:1 onto a
 * project SoundGraph layer. */
export interface SoundPlanLayer {
  /** Plan-unique stable id matching `^[a-z][a-z0-9-]{1,31}$`. */
  readonly layerId: string;
  readonly name: string;
  readonly role: string;
  readonly designNote?: string;
  readonly sourceType?: string;
  readonly pitch?: SoundPlanPitch;
  readonly timbre?: string;
  readonly spectrumHz?: SoundPlanBand;
  readonly transientMs?: SoundPlanTransient;
  readonly amplitude?: SoundPlanAmplitude;
  readonly time?: SoundPlanTime;
  readonly relations?: readonly SoundPlanRelation[];
  /** Module keys (`id@version`) this layer draws on, from the real catalog. */
  readonly candidateModules?: readonly string[];
  /** Candidate nodes proposed for this layer (≤12). */
  readonly nodes?: readonly SoundPlanNode[];
  /** Ids of `sharedNodes` this layer uses (mixers, buses, post-processing). */
  readonly sharedNodeIds?: readonly string[];
  /** Host-written capability claim for this layer. */
  readonly support?: SoundPlanSupportLevel;
  readonly supportReason?: string;
}

/** One endpoint of a connection or of the plan output. */
export interface SoundPlanEndpoint {
  readonly nodeId: string;
  readonly portId: string;
}

/** A connection the plan proposes to add. */
export interface SoundPlanConnection {
  readonly connectionId: string;
  readonly from: SoundPlanEndpoint;
  readonly to: SoundPlanEndpoint;
}

/* ------------------------------------------------------------------ */
/* Canonical body: timeline, controls, procedural behaviour            */
/* ------------------------------------------------------------------ */

/** One labelled time range of a one-shot plan. */
export interface SoundPlanTimelineStage {
  readonly stageId: string;
  readonly startSeconds: number;
  readonly endSeconds?: number;
  readonly label?: string;
  readonly layerIds?: readonly string[];
}

/** One external control of a procedural plan. The SDK cannot wire external
 * controls yet; the plan still describes them as design goals and the host
 * marks them `unsupported`. */
export interface SoundPlanControl {
  readonly controlId: string;
  readonly label: string;
  readonly kind: SoundPlanControlKind;
  readonly unit?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly default?: number;
  readonly smoothingMs?: number;
  readonly mappingText?: string;
  readonly affectsLayerIds?: readonly string[];
  /** Host-written capability claim (`support` is never raised by the model). */
  readonly support?: SoundPlanSupportLevel;
  readonly supportReason?: string;
}

/** One preview condition: a control value the offline preview assumes. */
export interface SoundPlanPreviewCondition {
  readonly controlId: string;
  readonly value: number;
}

/** One named state of a procedural asset. */
export interface SoundPlanProceduralState {
  readonly stateId: string;
  readonly label: string;
}

/** One state transition of a procedural asset. */
export interface SoundPlanProceduralTransition {
  readonly from: string;
  readonly to: string;
  readonly seconds: number;
}

/** One external event a procedural asset reacts to. */
export interface SoundPlanProceduralEvent {
  readonly eventId: string;
  readonly label: string;
  readonly controlId: string | null;
  readonly description: string;
}

/** Dynamic behaviour (`procedural`), required for `designType: "procedural"`. */
export interface SoundPlanProcedural {
  /** Whether the sound keeps running after the preview window. */
  readonly continuous: boolean;
  /** Offline preview window in seconds (0.5–10); not the runtime length. */
  readonly previewSeconds?: number;
  readonly previewConditions?: readonly SoundPlanPreviewCondition[];
  readonly states?: readonly SoundPlanProceduralState[];
  readonly transitions?: readonly SoundPlanProceduralTransition[];
  readonly events?: readonly SoundPlanProceduralEvent[];
  readonly random?: SoundPlanRandomness;
}

/** The persisted top-level constraint buckets (`constraints`). */
export interface SoundPlanConstraintBuckets {
  readonly hard: readonly string[];
  readonly soft: readonly string[];
}

/* ------------------------------------------------------------------ */
/* Host-written capability support                                     */
/* ------------------------------------------------------------------ */

/** One entry of `support.features`. */
export interface SoundPlanFeatureSupport {
  readonly support: SoundPlanSupportLevel;
  readonly detail: string;
}

/** One capability the host explicitly cannot honour for this plan. */
export interface SoundPlanUnsupportedFeature {
  readonly feature: string;
  readonly reason: string;
}

/** The host's honest capability statement (`support`). */
export interface SoundPlanSupport {
  readonly host: string;
  readonly contract: string;
  readonly features: Readonly<Record<SoundPlanFeature, SoundPlanFeatureSupport>>;
  readonly unsupported: readonly SoundPlanUnsupportedFeature[];
}

/* ------------------------------------------------------------------ */
/* Host-written mapping (`mapping`)                                    */
/* ------------------------------------------------------------------ */

/** One parameter the plan declared and the candidate graph either matched or not. */
export interface SoundPlanParameterTarget {
  readonly nodeId: string;
  readonly parameterId: string;
  /** `"envelope"` when the plan declared an envelope instead of a static value. */
  readonly plannedValue: number | "envelope";
  readonly actualValue: number | "envelope" | null;
  readonly status: "matched" | "mismatched";
}

/** Structural verification of one planned layer against the built graph. */
export interface SoundPlanLayerMapping {
  readonly layerId: string;
  readonly status: SoundPlanMappingStatus;
  readonly nodeIds: readonly string[];
  /** Plan-declared connections this layer owns whose endpoints matched. */
  readonly connectionIds: readonly string[];
  /**
   * Connections the layer really uses to reach the output. Added in M3-04a;
   * absent on plans saved before it (read as "not reported").
   */
  readonly pathConnectionIds?: readonly string[];
  readonly parameterTargets: readonly SoundPlanParameterTarget[];
  /** Every present node sits on an audio path into the declared output. */
  readonly outputPath: boolean;
  readonly missingNodeIds: readonly string[];
  /** Plan-declared connections that are missing or whose endpoints changed. */
  readonly missingConnectionIds: readonly string[];
  readonly reason: string;
}

/** Verification of one dynamic control (the SDK currently cannot wire them). */
export interface SoundPlanControlMapping {
  readonly controlId: string;
  readonly layerIds: readonly string[];
  readonly status: SoundPlanMappingStatus;
  readonly wiredNodeIds: readonly string[];
  readonly reason: string;
}

/** Verification of the plan's shared nodes. */
export interface SoundPlanSharedMapping {
  readonly nodeIds: readonly string[];
  /**
   * `implemented` when every shared node, its parameters/envelopes, its
   * connections and the output path match the plan (or the plan declares no
   * shared nodes at all); `partial` when something differs; `missing` when the
   * shared nodes were not built. A broken shared path also degrades every layer
   * that routes through it.
   */
  readonly status: SoundPlanMappingStatus;
  /** Readable difference list; empty or absent means nothing was reported. */
  readonly reason?: string;
  /** Parameters/envelopes of the shared nodes, checked against the plan. */
  readonly parameterTargets?: readonly SoundPlanParameterTarget[];
}

/** Per-status layer counts of a mapping. */
export interface SoundPlanMappingSummary {
  readonly implemented: number;
  readonly partial: number;
  readonly missing: number;
  readonly unsupported: number;
  readonly total: number;
}

/** Plan ↔ candidate graph mapping written by the host after execution.
 *
 * A mapping proves structure, never audible quality. */
export interface SoundPlanMapping {
  readonly checkedAt: string | null;
  readonly graphRevision: number | null;
  readonly draftId: string | null;
  readonly layers: readonly SoundPlanLayerMapping[];
  readonly shared: SoundPlanSharedMapping;
  readonly controls: readonly SoundPlanControlMapping[];
  readonly summary: SoundPlanMappingSummary;
  /** Candidate nodes the plan never declared (helpers the model added). */
  readonly unmappedNodeIds: readonly string[];
  /**
   * The planned output endpoint next to the graph's real one. Added in M3-04a;
   * absent on older plans (read as "not reported").
   */
  readonly output?: {
    readonly planned: SoundPlanEndpoint | null;
    readonly actual: SoundPlanEndpoint | null;
    readonly matches: boolean;
  } | null;
}

/* ------------------------------------------------------------------ */
/* Host identity and the plan document                                 */
/* ------------------------------------------------------------------ */

/** One diagnostic attached to a rejected or inspected plan. */
export interface SoundPlanDiagnostic {
  readonly severity: "error" | "warning";
  readonly code: string;
  /** JSON path of the offending field, e.g. `$.layers[0].nodes[1].parameters.gain`. */
  readonly path: string;
  readonly message: string;
  readonly suggestion: string;
  readonly repairable: boolean;
}

/** Usage counters of the planning model call (camelCase, like the rest of the
 * draft execution record). `null` counters mean the provider did not report. */
export interface SoundPlanModelUsage {
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly totalTokens?: number | null;
  readonly reasoningTokens?: number | null;
}

/** Real model call that produced the plan. */
export interface SoundPlanModel {
  readonly model: string | null;
  readonly provider: string | null;
  /** Which call produced the plan: the route candidate (`route`) or the
   * dedicated planning call (`plan`). */
  readonly route: string | null;
  readonly latencyMs: number | null;
  /**
   * Canonical camelCase counters. Plans saved before M3-04a stored the provider
   * adapter's snake_case shape (`input_tokens`, `output_tokens`, `reported`,
   * `synthetic`); a reader must accept both.
   */
  readonly usage: SoundPlanModelUsage | null;
  /** `true` when the counters come from the deterministic mock provider. */
  readonly synthetic?: boolean | null;
}

/** Project identity the plan belongs to (`project`). */
export interface SoundPlanProject {
  readonly sessionId: string;
  readonly graphId: string;
  /** Project file name; `null` for a project that has not been saved yet. */
  readonly fileName: string | null;
}

/** The fields only the host may decide (`bind_host_identity`).
 *
 * A model-supplied value for any of these is dropped, not trusted. */
export interface SoundPlanIdentity {
  /** Host-generated, globally unique (`plan-[0-9a-f]{16}`). */
  readonly planId: string;
  /** Revision of this plan body for the same `planId`, starting at 1. */
  readonly planRevision: number;
  /** RFC 3339 / ISO-8601 UTC timestamp of the host write. */
  readonly createdAt: string;
  readonly status: SoundPlanStatus;
  readonly project: SoundPlanProject;
  readonly conversationId: string | null;
  readonly requestId: string | null;
  readonly taskId: string | null;
  readonly runId: string | null;
  readonly baseGraphRevision: number | null;
  readonly baseDefinitionRevision: number | null;
  readonly draftId: string | null;
  readonly appliedRevision: number | null;
  readonly appliedAt: string | null;
  readonly model: SoundPlanModel | null;
}

/**
 * One SoundPlan v1 document: canonical body plus host identity, capability
 * support, diagnostics and (once built) the candidate-graph mapping.
 */
export interface SoundPlan extends SoundPlanIdentity {
  readonly schemaVersion: typeof SOUND_PLAN_SCHEMA_VERSION;
  readonly intent: SoundPlanIntent;
  readonly targets: SoundPlanTargets;
  readonly layers: readonly SoundPlanLayer[];
  readonly sharedNodes: readonly SoundPlanNode[];
  readonly connections: readonly SoundPlanConnection[];
  /** Declared node graph output; `null` only when the plan declares no nodes. */
  readonly output: SoundPlanEndpoint | null;
  readonly timeline: readonly SoundPlanTimelineStage[];
  readonly controls: readonly SoundPlanControl[];
  readonly constraints: SoundPlanConstraintBuckets;
  readonly procedural: SoundPlanProcedural | null;
  /** Host-written capability statement; the model can never raise it. */
  readonly support: SoundPlanSupport;
  readonly diagnostics: readonly SoundPlanDiagnostic[];
  readonly mapping: SoundPlanMapping | null;
}

/* ------------------------------------------------------------------ */
/* Display-side readers (never a security boundary)                    */
/* ------------------------------------------------------------------ */

function parseFailure(code: string, message: string, path: string): Result<SoundPlan> {
  const error: ApiFailure = { code, message, path };
  return { ok: false, error };
}

/** Return the JSON path of the first non-finite number in `value`, if any. */
function firstNonFiniteNumberPath(value: unknown, path = "$", seen = new WeakSet<object>()): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : path;
  if (typeof value !== "object" || value === null) return null;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    for (let index = 0; index < items.length; index += 1) {
      const found = firstNonFiniteNumberPath(items[index], `${path}[${index}]`, seen);
      if (found !== null) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const found = firstNonFiniteNumberPath(record[key], `${path}.${key}`, seen);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Defensive reader for a SoundPlan document received from the host.
 *
 * This is a **display guard only**, not a security boundary: the Python host
 * validator (`validate_plan`) is authoritative about what a plan may contain and
 * what may be built from it. This reader just makes sure the Studio does not
 * render a document that is structurally unusable:
 *
 * - the value must be a JSON object;
 * - `schemaVersion` must be the supported `"1.0"` (unknown versions are
 *   rejected, never guessed);
 * - `planId` must be a non-empty string;
 * - `intent.designType` must be a known design type;
 * - `layers` must be an array of objects that each carry a non-empty
 *   `layerId` (so layer views and mapping lookups cannot fail);
 * - `status`, when present, must be a known lifecycle status;
 * - no number anywhere may be non-finite (`NaN`, `Infinity`).
 *
 * Unknown *field names* are tolerated so a newer host can add optional fields
 * without breaking the Studio. Semantic rules (duplicate ids, catalog modules,
 * parameter ranges, references, locks, budgets) are deliberately **not** checked
 * here; the host already rejected anything that violates them.
 */
export function parseSoundPlan(value: unknown): Result<SoundPlan> {
  if (!isRecord(value)) {
    return parseFailure("INVALID_SCHEMA", "SoundPlan 必须是 JSON 对象。", "$");
  }
  if (value["schemaVersion"] !== SOUND_PLAN_SCHEMA_VERSION) {
    return parseFailure(
      "PLAN_UNSUPPORTED_VERSION",
      `不支持的 SoundPlan schemaVersion：${JSON.stringify(value["schemaVersion"]) ?? "缺失"}；`
        + `当前 Studio 只读 ${SOUND_PLAN_SCHEMA_VERSION}。`,
      "$.schemaVersion",
    );
  }
  const planId = value["planId"];
  if (typeof planId !== "string" || planId.trim() === "") {
    return parseFailure("INVALID_SCHEMA", "SoundPlan 缺少宿主生成的 planId。", "$.planId");
  }
  const intent = value["intent"];
  if (!isRecord(intent)) {
    return parseFailure("INVALID_SCHEMA", "SoundPlan 缺少 intent（设计目标）。", "$.intent");
  }
  if (!isSoundPlanDesignType(intent["designType"])) {
    return parseFailure(
      "INVALID_SCHEMA",
      "SoundPlan 的 intent.designType 不是已知的设计类型（oneshot / procedural）。",
      "$.intent.designType",
    );
  }
  const rawLayers = value["layers"];
  if (!Array.isArray(rawLayers)) {
    return parseFailure("INVALID_SCHEMA", "SoundPlan 的 layers 必须是数组。", "$.layers");
  }
  const layers: readonly unknown[] = rawLayers;
  for (let index = 0; index < layers.length; index += 1) {
    const layer = layers[index];
    if (!isRecord(layer) || typeof layer["layerId"] !== "string" || layer["layerId"].trim() === "") {
      return parseFailure("INVALID_SCHEMA", "SoundPlan 的声层需要非空 layerId。", `$.layers[${index}].layerId`);
    }
  }
  const status = value["status"];
  if (status !== undefined && !isSoundPlanStatus(status)) {
    return parseFailure("INVALID_SCHEMA", "SoundPlan 的 status 不是已知的状态。", "$.status");
  }
  const nonFinitePath = firstNonFiniteNumberPath(value);
  if (nonFinitePath !== null) {
    return parseFailure("INVALID_SCHEMA", `SoundPlan 在 ${nonFinitePath} 处包含非有限数值。`, nonFinitePath);
  }
  return { ok: true, value: value as unknown as SoundPlan };
}

/**
 * Whether a plan version is not the supported `"1.0"`.
 *
 * Accepts either a `schemaVersion` string or a plan-like object (whose
 * `schemaVersion` is read). Anything that does not clearly identify a supported
 * v1 document counts as unknown, so callers can render it read-only instead of
 * guessing an upgrade.
 */
export function unknownPlanVersion(value: unknown): boolean {
  const version = typeof value === "string"
    ? value
    : isRecord(value)
      ? value["schemaVersion"]
      : undefined;
  return version !== SOUND_PLAN_SCHEMA_VERSION;
}

/**
 * Mapping status of one planned layer, or `"unmapped"` when no mapping is
 * available (the draft never got that far) or the id is not part of the plan.
 */
export function planLayerStatus(plan: SoundPlan, layerId: string): SoundPlanMappingStatus | "unmapped" {
  const mapping: SoundPlanMapping | null | undefined = plan.mapping;
  if (mapping === null || mapping === undefined || !Array.isArray(mapping.layers)) return "unmapped";
  const entry = mapping.layers.find((layer) => layer.layerId === layerId);
  if (entry === undefined) return "unmapped";
  return isSoundPlanMappingStatus(entry.status) ? entry.status : "unmapped";
}

function formatSeconds(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * One short user-facing line for a plan: design type, layer count and either the
 * declared duration (one-shot) or the continuous behaviour (procedural).
 * Only reads data the plan actually carries; missing values are reported as
 * such instead of being invented.
 */
export function planSummaryLine(plan: SoundPlan): string {
  const layerCount = plan.layers.length;
  if (plan.intent.designType === "procedural") {
    const preview = plan.procedural?.previewSeconds;
    const behaviour = preview !== undefined && Number.isFinite(preview)
      ? `持续运行（试听 ${formatSeconds(preview)} 秒）`
      : "持续运行";
    return `程序化动态声音 · ${layerCount} 个声层 · ${behaviour}`;
  }
  const duration = plan.intent.durationSeconds;
  const length = duration !== undefined && Number.isFinite(duration)
    ? `${formatSeconds(duration)} 秒`
    : "时长未声明";
  return `一次性音效 · ${layerCount} 个声层 · ${length}`;
}

function parsePlanOrNull(value: unknown): SoundPlan | null {
  const parsed = parseSoundPlan(value);
  return parsed.ok ? parsed.value : null;
}

/**
 * Extract the plan from a `plan.created` or `draft.created` event payload.
 *
 * Accepts the plan at `payload.plan` (both events) and at `payload.draft.plan`
 * (the draft record also carries it additively). Returns `null` when the payload
 * carries no plan or the plan is not usable for display; it never throws.
 */
export function soundPlanFromDraftPayload(payload: unknown): SoundPlan | null {
  if (!isRecord(payload)) return null;
  const direct = parsePlanOrNull(payload["plan"]);
  if (direct !== null) return direct;
  const draft = payload["draft"];
  if (isRecord(draft)) return parsePlanOrNull(draft["plan"]);
  return null;
}
