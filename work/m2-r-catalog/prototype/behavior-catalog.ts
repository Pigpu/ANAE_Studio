/**
 * M2-R-02b: module behaviour records with scoped evidence.
 *
 * This is an isolated prototype for review. Nothing here is wired into
 * `packages/*`; the field names, the query states and the compatibility rules
 * are what reviewers A and B are asked to approve before this moves into
 * `packages/contracts` and `packages/sdk`.
 *
 * The record answers, for one exact `moduleId@moduleVersion`, one backend and
 * one set of run conditions: whether the output is continuous or transient,
 * what starts and stops it, the nominal output range or its limit, and the
 * evidence. A backend only answers `verified` when a measurement for that same
 * backend and run mode covers the requested conditions.
 *
 * The query keeps five outcomes apart: unknown module, unknown version,
 * unverified capability, backend-limited capability, verified capability.
 * `unverified` carries one of four reasons so a caller can tell a missing
 * record from a missing backend declaration, a missing measurement and a
 * measurement that does not cover the requested conditions.
 */

import type { Id, NodeDefinition, Version } from "../../../packages/contracts/src/index.ts";

/** Offline rendering or live playback; a measurement only covers its own mode. */
export type RunMode = "offline" | "realtime";

/** Conditions a measurement was taken under. */
export interface MeasurementScope {
  readonly mode: RunMode;
  readonly sampleRateHz: number;
  readonly channels: 1 | 2;
}

/** Evidence that a claim comes from the implementation itself. */
export interface SourceEvidence {
  readonly kind: "source";
  /** Repository-relative path, for example `packages/renderer-webaudio/src/index.ts`. */
  readonly path: string;
  /** Function or constant that implements the claim. */
  readonly symbol: string;
  /** One-based line span at the commit the record was written against. */
  readonly lines?: readonly [number, number];
}

/**
 * Evidence that a claim was measured.
 *
 * `backendId`, `mode`, `sampleRateHz` and `channels` are the conditions the
 * measurement actually ran under, so a Web Audio offline render cannot certify
 * another backend or live playback. `id` is the stable handle a public result
 * may cite; `artifact`, `caseId`, `field`, `value` and `tolerance` keep the
 * test-side detail that the record is checked against.
 */
export interface MeasuredEvidence extends MeasurementScope {
  readonly kind: "measured";
  /** Stable evidence id, unique inside one record. */
  readonly id: Id;
  /** Backend that produced the measurement. */
  readonly backendId: Id;
  /** Repository-relative result file. */
  readonly artifact: string;
  readonly caseId: string;
  /** Dotted path inside one case record, for example `peak` or `rmsWindows[1]`. */
  readonly field: string;
  readonly value: number;
  readonly tolerance: number;
}

export type BehaviorEvidence = SourceEvidence | MeasuredEvidence;

/** Where the sound starts. */
export type StartCondition =
  | { readonly at: "render-start" }
  | { readonly at: "event"; readonly portId: Id };

/**
 * Where the sound stops. `render-end` means the module has no internal stop:
 * the caller's render or export window ends it.
 */
export type StopCondition =
  | { readonly at: "render-end" }
  | {
    readonly at: "parameter";
    readonly parameterId: Id;
    /** The instance must carry a value; the renderer does not read the module default. */
    readonly required: boolean;
    /** `none` records that the renderer has no fallback for a missing value. */
    readonly fallback: "none";
    /** The value an editor or author should write; equal to the module default. */
    readonly suggestedDefault: number;
    readonly minimum: number;
    readonly maximum: number;
    /** `sample` means the value is rounded up to a whole frame of the render. */
    readonly rounding: "sample";
  }
  | { readonly at: "event"; readonly portId: Id }
  | { readonly at: "input-end" };

export interface TimingDescription {
  readonly continuity: "continuous" | "one-shot" | "gated" | "input";
  readonly start: StartCondition;
  readonly stop: StopCondition;
}

export interface OutputDescription {
  readonly signal: "audio" | "control";
  readonly channels: "mono" | "stereo" | "input";
  readonly unit: "linear";
  /** Absolute bounds of the module's own output at unit gain, before the render fade. */
  readonly range: readonly [number, number];
  /** Root-mean-square level over the audible part, when it is a fixed number. */
  readonly rms?: number;
  /** Sample distribution of the carrier. */
  readonly distribution: "uniform" | "none";
  /** Amplitude envelope applied to the carrier. */
  readonly envelope: "none" | "quadratic-decay";
}

export interface DeterminismDescription {
  readonly seeded: boolean;
  /** Values hashed, in order, to derive the generator state. */
  readonly seedInputs: readonly ("graph.seed" | "node.id" | "noise.color")[];
  /** Hash construction, described in words because it is an implementation detail. */
  readonly note?: string;
}

export interface BackendDescription {
  readonly id: Id;
  /**
   * The host's declaration. A query reports `verified` only when a measurement
   * for this backend and the requested conditions backs the declaration.
   */
  readonly status: "verified" | "limited";
  readonly limitations?: readonly string[];
}

export interface ModuleBehavior {
  /** Version of the behaviour record shape, not of the module. */
  readonly schemaVersion: "0.1.0";
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly role: "source" | "processor" | "modulator" | "router";
  readonly output: OutputDescription;
  readonly timing: TimingDescription;
  readonly determinism: DeterminismDescription;
  readonly backends: readonly BackendDescription[];
  readonly evidence: readonly BehaviorEvidence[];
}

export interface BehaviorRegistry {
  readonly schemaVersion: "0.1.0";
  readonly records: readonly ModuleBehavior[];
}

/** Conditions the caller is asking about. Omitted fields are not constrained. */
export interface BehaviorQueryRequest {
  readonly mode?: RunMode;
  readonly sampleRateHz?: number;
  readonly channels?: 1 | 2;
}

export type UnverifiedReason =
  | "no-record"
  | "backend-not-listed"
  | "no-matching-measurement"
  | "scope-not-covered";

export type BehaviorQuery =
  | {
    readonly status: "verified";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly behavior: ModuleBehavior;
    /** Conditions the matching measurements were taken under. */
    readonly scope: readonly MeasurementScope[];
    readonly evidenceIds: readonly string[];
  }
  | {
    readonly status: "limited";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly behavior: ModuleBehavior;
    readonly limitations: readonly string[];
  }
  | {
    readonly status: "unverified";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly knownVersions: readonly Version[];
    readonly reason: UnverifiedReason;
    readonly behavior?: ModuleBehavior;
    /** What the record does cover, when the reason is about missing measurements. */
    readonly measuredScopes?: readonly MeasurementScope[];
  }
  | {
    readonly status: "unknown-version";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly knownVersions: readonly Version[];
  }
  | { readonly status: "unknown-module"; readonly moduleId: Id; readonly moduleVersion: Version; readonly backendId: Id };

export interface RegistryError {
  readonly code: "INVALID_BEHAVIOR" | "UNKNOWN_MODULE" | "DUPLICATE_BEHAVIOR";
  readonly message: string;
}

export type RegistryResult = { readonly ok: true; readonly value: BehaviorRegistry }
  | { readonly ok: false; readonly error: RegistryError };

const moduleKey = (id: Id, version: Version): string => `${id}@${version}`;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const modes: readonly RunMode[] = ["offline", "realtime"];

function registryError(code: RegistryError["code"], message: string): RegistryResult {
  return { ok: false, error: { code, message } };
}

function measured(record: ModuleBehavior): readonly MeasuredEvidence[] {
  return record.evidence.filter((item): item is MeasuredEvidence => item.kind === "measured");
}

function validScope(evidence: MeasuredEvidence): boolean {
  return modes.includes(evidence.mode)
    && Number.isFinite(evidence.sampleRateHz) && evidence.sampleRateHz > 0
    && (evidence.channels === 1 || evidence.channels === 2);
}

/**
 * Check one record against the definition it describes. A record may only
 * describe a module that is actually registered, every parameter it points at
 * must exist with the same bounds, and a measurement must belong to a backend
 * the record declares.
 */
export function validateBehaviorRecord(
  record: ModuleBehavior, definition: NodeDefinition | undefined,
): RegistryError | undefined {
  if (!idPattern.test(record.moduleId) || !versionPattern.test(record.moduleVersion)) {
    return { code: "INVALID_BEHAVIOR", message: `Invalid module reference ${record.moduleId}@${record.moduleVersion}.` };
  }
  if (definition === undefined) {
    return { code: "UNKNOWN_MODULE", message: `No registered module ${record.moduleId}@${record.moduleVersion}.` };
  }
  if (definition.id !== record.moduleId || definition.version !== record.moduleVersion) {
    return {
      code: "UNKNOWN_MODULE",
      message: `Record for ${record.moduleId}@${record.moduleVersion} was checked against ${definition.id}@${definition.version}.`,
    };
  }
  const [low, high] = record.output.range;
  if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) {
    return { code: "INVALID_BEHAVIOR", message: `Output range of ${record.moduleId} is not an ordered pair.` };
  }
  if (record.output.rms !== undefined && !(record.output.rms >= 0 && record.output.rms <= Math.max(-low, high))) {
    return { code: "INVALID_BEHAVIOR", message: `Output RMS of ${record.moduleId} is outside its range.` };
  }
  if (record.timing.stop.at === "parameter") {
    const stop = record.timing.stop;
    const parameter = definition.parameters.find((item) => item.id === stop.parameterId);
    if (parameter === undefined) {
      return { code: "INVALID_BEHAVIOR", message: `Stop parameter ${stop.parameterId} is not on ${record.moduleId}.` };
    }
    if (parameter.minimum !== stop.minimum || parameter.maximum !== stop.maximum) {
      return { code: "INVALID_BEHAVIOR", message: `Stop parameter ${stop.parameterId} bounds differ from the definition.` };
    }
    if (stop.suggestedDefault !== parameter.default) {
      return { code: "INVALID_BEHAVIOR", message: `Stop parameter ${stop.parameterId} suggested default differs from the definition.` };
    }
    if (stop.fallback !== "none") {
      return { code: "INVALID_BEHAVIOR", message: `Stop parameter ${stop.parameterId} must state that the renderer has no fallback.` };
    }
  }
  if (record.backends.length === 0) {
    return { code: "INVALID_BEHAVIOR", message: `No backend listed for ${record.moduleId}.` };
  }
  if (!record.evidence.some((item) => item.kind === "source")) {
    return { code: "INVALID_BEHAVIOR", message: `No source evidence for ${record.moduleId}.` };
  }
  const backendIds = new Set(record.backends.map((backend) => backend.id));
  const evidenceIds = new Set<string>();
  for (const item of measured(record)) {
    if (!idPattern.test(item.id) || evidenceIds.has(item.id)) {
      return { code: "INVALID_BEHAVIOR", message: `Measured evidence ids of ${record.moduleId} must be unique stable ids.` };
    }
    evidenceIds.add(item.id);
    if (!backendIds.has(item.backendId)) {
      return { code: "INVALID_BEHAVIOR", message: `Evidence ${item.id} names backend ${item.backendId}, which the record does not declare.` };
    }
    if (!validScope(item)) {
      return { code: "INVALID_BEHAVIOR", message: `Evidence ${item.id} has an invalid run mode, sample rate or channel count.` };
    }
  }
  return undefined;
}

/** Build a registry, refusing records that describe missing modules or repeat a module. */
export function createBehaviorRegistry(
  definitions: readonly NodeDefinition[], records: readonly ModuleBehavior[],
): RegistryResult {
  const byKey = new Map(definitions.map((definition) => [moduleKey(definition.id, definition.version), definition]));
  const seen = new Set<string>();
  for (const record of records) {
    const key = moduleKey(record.moduleId, record.moduleVersion);
    if (seen.has(key)) return registryError("DUPLICATE_BEHAVIOR", `Duplicate behaviour record for ${key}.`);
    const failure = validateBehaviorRecord(record, byKey.get(key));
    if (failure !== undefined) return { ok: false, error: failure };
    seen.add(key);
  }
  return { ok: true, value: { schemaVersion: "0.1.0", records: records.map((record) => structuredClone(record)) } };
}

function knownVersions(definitions: readonly NodeDefinition[], moduleId: Id): readonly Version[] {
  return definitions.filter((definition) => definition.id === moduleId)
    .map((definition) => definition.version)
    .sort();
}

function scopesOf(evidence: readonly MeasuredEvidence[]): readonly MeasurementScope[] {
  const seen = new Set<string>();
  const scopes: MeasurementScope[] = [];
  for (const item of evidence) {
    const key = `${item.mode}:${item.sampleRateHz}:${item.channels}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push({ mode: item.mode, sampleRateHz: item.sampleRateHz, channels: item.channels });
  }
  return scopes;
}

function covers(evidence: MeasuredEvidence, request: BehaviorQueryRequest): boolean {
  if (request.mode !== undefined && evidence.mode !== request.mode) return false;
  if (request.sampleRateHz !== undefined && evidence.sampleRateHz !== request.sampleRateHz) return false;
  if (request.channels !== undefined && evidence.channels !== request.channels) return false;
  return true;
}

/**
 * Answer one exact `moduleId@moduleVersion` for one backend and, when the
 * caller states them, the run conditions it cares about.
 *
 * The definition list is the existing discovery result (`listModules`), so an
 * old catalog with no behaviour records still answers: every known module
 * reports `unverified` instead of failing the query. Omitting a condition
 * leaves it unconstrained, and the answer lists the scopes the measurements
 * actually cover.
 */
export function queryModuleBehavior(
  definitions: readonly NodeDefinition[],
  registry: BehaviorRegistry,
  moduleId: Id,
  moduleVersion: Version,
  backendId: Id,
  request: BehaviorQueryRequest = {},
): BehaviorQuery {
  const definition = definitions.find((item) => item.id === moduleId && item.version === moduleVersion);
  if (definition === undefined) {
    if (!definitions.some((item) => item.id === moduleId)) return { status: "unknown-module", moduleId, moduleVersion, backendId };
    return {
      status: "unknown-version", moduleId, moduleVersion, backendId,
      knownVersions: knownVersions(definitions, moduleId),
    };
  }
  const behavior = registry.records.find(
    (record) => record.moduleId === moduleId && record.moduleVersion === moduleVersion,
  );
  if (behavior === undefined) {
    return {
      status: "unverified", moduleId, moduleVersion, backendId,
      knownVersions: knownVersions(definitions, moduleId), reason: "no-record",
    };
  }
  const backend = behavior.backends.find((item) => item.id === backendId);
  if (backend === undefined) {
    return {
      status: "unverified", moduleId, moduleVersion, backendId, behavior,
      knownVersions: knownVersions(definitions, moduleId), reason: "backend-not-listed",
    };
  }
  const forBackend = measured(behavior).filter((item) => item.backendId === backendId);
  if (backend.status === "limited") {
    return {
      status: "limited", moduleId, moduleVersion, backendId, behavior,
      limitations: backend.limitations ?? [],
    };
  }
  if (forBackend.length === 0) {
    return {
      status: "unverified", moduleId, moduleVersion, backendId, behavior,
      knownVersions: knownVersions(definitions, moduleId), reason: "no-matching-measurement",
      measuredScopes: [],
    };
  }
  const matching = forBackend.filter((item) => covers(item, request));
  if (matching.length === 0) {
    return {
      status: "unverified", moduleId, moduleVersion, backendId, behavior,
      knownVersions: knownVersions(definitions, moduleId), reason: "scope-not-covered",
      measuredScopes: scopesOf(forBackend),
    };
  }
  return {
    status: "verified", moduleId, moduleVersion, backendId, behavior,
    scope: scopesOf(matching),
    evidenceIds: matching.map((item) => item.id),
  };
}