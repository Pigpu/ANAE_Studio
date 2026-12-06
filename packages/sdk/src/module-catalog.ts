// M2-R-09 public module catalog, extended by M2-R-09a with execution paths.
//
// listModuleCatalog() projects a registered NodeDefinition list (for example the
// list the Studio registry returns) onto the public behaviour catalog. Every
// registered module and every declared execution path is answered by the same
// queryModuleBehavior() call a consumer would make directly, so the catalog
// cannot report a state the per-module query would not report.
//
// A module with no measurement stays `unverified`; it is never promoted to
// `verified` because a record exists. A measurement on one execution path never
// satisfies a query for another path: the catalog keeps each path's answer, its
// evidence IDs, its measurement scope and its limitations separate.
//
// The result is a detached deep-frozen copy, matching the other public queries
// in packages/sdk/src/query.ts.

import type {
  Id, MeasurementScope, ModuleBehavior, ModuleBehaviorQuery, NodeDefinition, ParameterDefinition,
  PortDefinition, UnverifiedReason, Version,
} from "../../contracts/src/index.ts";
import { builtinModuleBehaviors } from "./module-behaviors.ts";
import { controlTargets, queryModuleBehavior, type GraphQueryConditions } from "./query.ts";

export interface ModuleCatalogPorts {
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
}

/** One execution path of one module: its own state, evidence and limitations. */
export interface ModuleCatalogPathEntry {
  readonly id: Id;
  readonly familyId: Id;
  readonly backendId: Id;
  readonly status: ModuleBehaviorQuery["status"];
  readonly unverifiedReason: UnverifiedReason | null;
  readonly evidenceIds: readonly Id[];
  readonly measuredScopes: readonly MeasurementScope[];
  readonly limitations: readonly string[];
}

/** One registered module, projected through the public behaviour query. */
export interface ModuleCatalogEntry {
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly backendId: Id;
  /** Same state the direct queryModuleBehavior() call returns. */
  readonly status: ModuleBehaviorQuery["status"];
  readonly unverifiedReason: UnverifiedReason | null;
  /** Extra location text for diagnostics that need it (for example a path conflict). */
  readonly diagnostic: string | null;
  /** Port list from the registered NodeDefinition, unchanged. */
  readonly ports: ModuleCatalogPorts;
  readonly parameters: readonly ParameterDefinition[];
  /** Input ports with kind control / kind event, in definition order. */
  readonly controlInputs: readonly Id[];
  readonly eventInputs: readonly Id[];
  /** Control input -> parameter ids, from the reviewed controlTargets table. */
  readonly controlTargets: Readonly<Record<Id, readonly Id[]>>;
  /** Behaviour summary (null when the catalog has no record for the module). */
  readonly role: ModuleBehavior["role"] | null;
  readonly signal: ModuleBehavior["output"]["signal"] | null;
  readonly channels: ModuleBehavior["output"]["channels"] | null;
  readonly continuity: ModuleBehavior["timing"]["continuity"] | null;
  readonly seeded: boolean | null;
  readonly sourceEvidenceCount: number;
  readonly measuredEvidenceCount: number;
  readonly evidenceIds: readonly string[];
  /** Measurement conditions that support the reported evidence, if any. */
  readonly measuredScopes: readonly MeasurementScope[];
  readonly limitations: readonly string[];
  /** M2-R-09a: one answer per declared execution path. */
  readonly executionPaths: readonly ModuleCatalogPathEntry[];
  readonly behavior: ModuleBehavior | null;
}

export interface ModuleCatalogPathSummary {
  readonly id: Id;
  readonly backendId: Id;
  readonly verified: number;
  readonly limited: number;
  readonly unverified: number;
}

export interface ModuleCatalogSummary {
  readonly total: number;
  readonly verified: number;
  readonly limited: number;
  readonly unverified: number;
  readonly measured: number;
  /** M2-R-09a: per execution path counts across the catalog. */
  readonly paths: readonly ModuleCatalogPathSummary[];
}

export interface ModuleCatalog {
  readonly backendId: Id;
  readonly conditions: GraphQueryConditions;
  readonly entries: readonly ModuleCatalogEntry[];
  readonly summary: ModuleCatalogSummary;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  return value;
}

function snapshot<T>(value: T): T {
  return deepFreeze(structuredClone(value));
}

function behaviorOf(answer: ModuleBehaviorQuery): ModuleBehavior | null {
  if (answer.status === "unknown-module" || answer.status === "unknown-version") return null;
  return answer.behavior ?? null;
}

function limitationsOf(answer: ModuleBehaviorQuery, behavior: ModuleBehavior | null, backendId: Id): readonly string[] {
  if (answer.status === "limited") return answer.limitations;
  const backend = behavior?.backends.find((item) => item.id === backendId);
  return backend?.limitations ?? [];
}

function scopesOfAnswer(answer: ModuleBehaviorQuery): readonly MeasurementScope[] {
  if (answer.status === "verified" || answer.status === "limited") return answer.scope;
  if (answer.status === "unverified") return answer.measuredScopes ?? [];
  return [];
}

function evidenceIdsOfAnswer(answer: ModuleBehaviorQuery): readonly Id[] {
  if (answer.status === "verified" || answer.status === "limited") return answer.evidenceIds;
  return [];
}

/** Conditions for one path answer: mode/rate/channels only; the path is the backend id. */
function conditionsForPath(conditions: GraphQueryConditions): GraphQueryConditions {
  return {
    ...(conditions.mode === undefined ? {} : { mode: conditions.mode }),
    ...(conditions.sampleRateHz === undefined ? {} : { sampleRateHz: conditions.sampleRateHz }),
    ...(conditions.channels === undefined ? {} : { channels: conditions.channels }),
  };
}

function controlTargetsOf(definition: NodeDefinition): Record<Id, readonly Id[]> {
  const moduleTargets = controlTargets[definition.id];
  if (moduleTargets === undefined) return {};
  const filtered: Record<Id, readonly Id[]> = {};
  for (const port of definition.inputs) {
    if (port.kind !== "control") continue;
    const targets = moduleTargets[port.id];
    if (targets !== undefined) filtered[port.id] = [...targets];
  }
  return filtered;
}

/**
 * One catalog entry per registered module, in the order the caller supplied the
 * definitions. `backendId` and `conditions` are passed to queryModuleBehavior()
 * unchanged for the primary answer; each declared execution path gets its own
 * answer through the path's runtime backend id.
 */
export function listModuleCatalog(
  definitions: readonly NodeDefinition[],
  backendId: Id,
  conditions: GraphQueryConditions = {},
  records: readonly ModuleBehavior[] = builtinModuleBehaviors,
): ModuleCatalog {
  const pathConditions = conditionsForPath(conditions);
  const entries: ModuleCatalogEntry[] = definitions.map((definition) => {
    const answer = queryModuleBehavior(records, definitions, definition.id, definition.version, backendId, conditions);
    const behavior = behaviorOf(answer);
    const evidence = behavior?.evidence ?? [];
    const measuredEvidence = evidence.filter((item) => item.kind === "measured");
    const executionPaths: ModuleCatalogPathEntry[] = (behavior?.executionPaths ?? []).map((path) => {
      const pathAnswer = queryModuleBehavior(
        records, definitions, definition.id, definition.version, path.familyId,
        { ...pathConditions, path: path.id },
      );
      return snapshot({
        id: path.id,
        familyId: path.familyId,
        backendId: path.backendId,
        status: pathAnswer.status,
        unverifiedReason: pathAnswer.status === "unverified" ? pathAnswer.reason : null,
        evidenceIds: [...evidenceIdsOfAnswer(pathAnswer)],
        measuredScopes: [...scopesOfAnswer(pathAnswer)],
        limitations: pathAnswer.status === "limited" ? [...pathAnswer.limitations] : [...(path.limitations ?? [])],
      });
    });
    return {
      moduleId: definition.id,
      moduleVersion: definition.version,
      backendId,
      status: answer.status,
      unverifiedReason: answer.status === "unverified" ? answer.reason : null,
      diagnostic: answer.status === "unverified" ? (answer.diagnostic ?? null) : null,
      ports: { inputs: definition.inputs, outputs: definition.outputs },
      parameters: definition.parameters,
      controlInputs: definition.inputs.filter((port) => port.kind === "control").map((port) => port.id),
      eventInputs: definition.inputs.filter((port) => port.kind === "event").map((port) => port.id),
      controlTargets: controlTargetsOf(definition),
      role: behavior?.role ?? null,
      signal: behavior?.output.signal ?? null,
      channels: behavior?.output.channels ?? null,
      continuity: behavior?.timing.continuity ?? null,
      seeded: behavior?.determinism.seeded ?? null,
      sourceEvidenceCount: evidence.filter((item) => item.kind === "source").length,
      measuredEvidenceCount: measuredEvidence.length,
      evidenceIds: [...evidenceIdsOfAnswer(answer)],
      measuredScopes: [...scopesOfAnswer(answer)],
      limitations: limitationsOf(answer, behavior, behavior?.backends[0]?.id ?? backendId),
      executionPaths,
      behavior,
    };
  });

  const pathIds = new Map<Id, { id: Id; backendId: Id }>();
  for (const entry of entries) {
    for (const path of entry.executionPaths) {
      pathIds.set(`${path.familyId}\u0000${path.id}`, { id: path.id, backendId: path.backendId });
    }
  }
  const pathSummary: ModuleCatalogPathSummary[] = [...pathIds.values()].map((path) => ({
    id: path.id,
    backendId: path.backendId,
    verified: entries.filter((entry) => entry.executionPaths.some((item) => (
      item.id === path.id && item.status === "verified"
    ))).length,
    limited: entries.filter((entry) => entry.executionPaths.some((item) => (
      item.id === path.id && item.status === "limited"
    ))).length,
    unverified: entries.filter((entry) => {
      const match = entry.executionPaths.find((item) => item.id === path.id);
      return match !== undefined && match.status === "unverified";
    }).length,
  }));

  const summary: ModuleCatalogSummary = {
    total: entries.length,
    verified: entries.filter((entry) => entry.status === "verified").length,
    limited: entries.filter((entry) => entry.status === "limited").length,
    unverified: entries.filter((entry) => entry.status === "unverified").length,
    measured: entries.filter((entry) => entry.measuredEvidenceCount > 0).length,
    paths: pathSummary,
  };

  return snapshot({ backendId, conditions, entries, summary });
}