// M2-R-04c candidate public types: read-only structure queries and the module
// behaviour catalog. Additive; no existing type changes. Pending A、B review
// before this leaves the candidate state.

import type { Endpoint, Id, PortDefinition, Version } from "./index.ts";

/** Offline rendering or live playback; a measurement only covers its own mode. */
export type RunMode = "offline" | "realtime";

export interface MeasurementScope {
  readonly mode: RunMode;
  readonly sampleRateHz: number;
  readonly channels: 1 | 2;
  /** M2-R-09a: the execution path this measurement ran on, when known. */
  readonly path?: Id;
}

export type BehaviorEvidence =
  | { readonly kind: "source"; readonly path: string; readonly symbol: string; readonly lines?: readonly [number, number] }
  | ({
    readonly kind: "measured";
    readonly id: Id;
    readonly backendId: Id;
    /** M2-R-09a: execution path id ("plan" / "legacy"); missing means unspecified. */
    readonly path?: Id;
    readonly artifact: string;
    readonly caseId: string;
    readonly field: string;
    readonly value: number;
    readonly tolerance: number;
  } & MeasurementScope);

/**
 * M2-R-09a: one execution path of a backend family. A backend family such as
 * `webaudio` can be reached through several runtime entries (the legacy
 * renderer and the plan adapter); evidence and limitations are attached to the
 * path that actually produced them.
 */
export interface BehaviorExecutionPath {
  readonly id: Id;
  readonly familyId: Id;
  /** The backend id the runtime entry reports (e.g. `webaudio-plan`). */
  readonly backendId: Id;
  readonly status: "verified" | "limited" | "unverified";
  readonly limitations?: readonly string[];
}

export type BehaviorStart =
  | { readonly at: "render-start" }
  | { readonly at: "event"; readonly portId: Id };

export type BehaviorStop =
  | { readonly at: "render-end" }
  | {
    readonly at: "parameter";
    readonly parameterId: Id;
    readonly required: boolean;
    readonly fallback: "none";
    readonly suggestedDefault: number;
    readonly minimum: number;
    readonly maximum: number;
    readonly rounding: "sample";
  }
  | { readonly at: "event"; readonly portId: Id }
  | { readonly at: "input-end" };

export interface ModuleBehavior {
  readonly schemaVersion: "0.1.0";
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly role: "source" | "processor" | "modulator" | "router";
  readonly output: {
    readonly signal: "audio" | "control" | "event";
    readonly channels: "mono" | "stereo" | "input";
    readonly unit: "linear";
    readonly range: readonly [number, number];
    readonly rms?: number;
    readonly distribution: "uniform" | "none";
    readonly envelope: "none" | "quadratic-decay";
  };
  readonly timing: {
    readonly continuity: "continuous" | "one-shot" | "gated" | "input";
    readonly start: BehaviorStart;
    readonly stop: BehaviorStop;
  };
  readonly determinism: {
    readonly seeded: boolean;
    readonly seedInputs: readonly ("graph.seed" | "node.id" | "noise.color")[];
    readonly note?: string;
  };
  readonly backends: readonly {
    readonly id: Id;
    readonly status: "verified" | "limited";
    readonly limitations?: readonly string[];
  }[];
  /**
   * M2-R-09a: the execution paths this backend family was observed through.
   * A path without matching evidence stays `unverified`; only measured paths
   * may claim `verified` or `limited`.
   */
  readonly executionPaths?: readonly BehaviorExecutionPath[];
  readonly evidence: readonly BehaviorEvidence[];
}

export type UnverifiedReason =
  | "no-record"
  | "backend-not-listed"
  | "no-matching-measurement"
  | "scope-not-covered"
  /** M2-R-09a: the backend has measurements, but not on the requested execution path. */
  | "path-not-covered"
  /** M2-R-09b: a runtime backend id and an explicit path select different paths. */
  | "path-conflict";

export type ModuleBehaviorQuery =
  | {
    readonly status: "verified";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly behavior: ModuleBehavior;
    readonly scope: readonly MeasurementScope[];
    readonly evidenceIds: readonly string[];
    /** The path the answer covers; absent when the query did not select one. */
    readonly path?: Id;
    readonly executionPaths?: readonly BehaviorExecutionPath[];
  }
  | {
    readonly status: "limited";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly behavior: ModuleBehavior;
    readonly limitations: readonly string[];
    /** M2-R-09a: limited still has to name its measurement conditions and evidence. */
    readonly scope: readonly MeasurementScope[];
    readonly evidenceIds: readonly string[];
    readonly path?: Id;
    readonly executionPaths?: readonly BehaviorExecutionPath[];
  }
  | {
    readonly status: "unverified";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly knownVersions: readonly Version[];
    readonly reason: UnverifiedReason;
    readonly behavior?: ModuleBehavior;
    readonly measuredScopes?: readonly MeasurementScope[];
    /** Extra location text for reasons that need it (for example a path conflict). */
    readonly diagnostic?: string;
  }
  | {
    readonly status: "unknown-version";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
    readonly knownVersions: readonly Version[];
  }
  | {
    readonly status: "unknown-module";
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly backendId: Id;
  };

export interface GraphQueryLayer {
  readonly id: Id;
  readonly name: string;
  readonly locked: boolean;
  readonly nodeIds: readonly Id[];
}

export interface GraphQueryNode {
  readonly id: Id;
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly layerId: Id | null;
  readonly parameters: Readonly<Record<Id, number>>;
  readonly locked: boolean;
  readonly inputPorts: readonly PortDefinition[];
  readonly outputPorts: readonly PortDefinition[];
  readonly incomingConnections: readonly Id[];
  readonly outgoingConnections: readonly Id[];
}

export interface GraphQueryControlLink {
  readonly connectionId: Id;
  readonly source: Endpoint;
  readonly target: Endpoint & { readonly layerId: Id | null; readonly parameterIds: readonly Id[] };
  /** M2-R-08 candidate: the real internal node when one side is a subgraph call. */
  readonly sourceThrough?: GraphQuerySubgraphRoute;
  /**
   * M2-R-08a candidate: every internal target the external input reaches, each
   * with its own local node, local port and modulated parameter IDs. `targetThrough`
   * below stays as the first-target convenience for existing callers.
   */
  readonly targetRoutes?: readonly GraphQueryControlTargetRoute[];
  readonly targetThrough?: GraphQuerySubgraphRoute;
}

/** One subgraph-local node and port that a host-graph query reached through a call. */
export interface GraphQuerySubgraphRoute {
  readonly callNodeId: Id;
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly localNodeId: Id;
  readonly localPortId: Id;
}

/** M2-R-08a: one internal control target with the parameters that port modulates. */
export interface GraphQueryControlTargetRoute extends GraphQuerySubgraphRoute {
  readonly parameterIds: readonly Id[];
}

/** M2-R-08 candidate: one public parameter target with the effective internal value. */
export interface GraphQueryPublicParameterTarget {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly kind: "parameter" | "envelope-start";
  readonly scale: number;
  readonly offset: number;
  readonly value: number;
}

/** M2-R-08 candidate: an instance's public parameter and where it lands inside the definition. */
export interface GraphQueryPublicParameter {
  readonly callNodeId: Id;
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly id: Id;
  readonly value: number;
  readonly automatable: boolean;
  readonly targets: readonly GraphQueryPublicParameterTarget[];
}

export interface GraphQueryOutputs {
  readonly output: Endpoint | null;
  readonly reachable: readonly Id[];
  readonly unreachable: readonly Id[];
}

/** What this execution slice can schedule on the timeline. */
export interface ExecutionCapabilities {
  readonly timelineEvents: Readonly<Record<"trigger" | "parameter.set", {
    readonly status: "supported" | "unsupported";
    readonly diagnostic?: string;
  }>>;
  /**
   * M1-06 candidate: node-to-node event connections. Events carry a relative
   * time and a per-source sequence; payload data is not executable in this
   * slice. The same scheduling applies to offline render, duration analysis and
   * realtime preview.
   */
  readonly nodeEvents: {
    readonly status: "supported" | "unsupported";
    readonly diagnostic?: string;
    readonly eventData: {
      readonly status: "supported" | "unsupported";
      readonly diagnostic?: string;
    };
  };
}
