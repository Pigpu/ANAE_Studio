// M2-R-14 candidate public types: the subgraph authoring/query/document SDK.
//
// The SoundGraph execution format and the versioned subgraph definition stay in
// packages/contracts and packages/soundgraph. Everything here is additive and
// lives in the SDK package so the contracts package keeps no dependency on the
// graph package. Every query result is a detached deep-frozen copy; workspace
// state only changes through validated, atomic commits.
//
// Candidate state: A review is required before these types leave the candidate
// set. See work/batch3-20261206/proposals/m2-r-14-public-subgraph-sdk.md.

import type {
  ContractError, EngineCommand, EngineEvent, GraphOperation, Id, MeasurementScope, ModuleBehavior,
  ModuleBehaviorQuery, NodeDefinition, ParameterDefinition, PortDefinition, SoundGraph, UnverifiedReason,
  Version,
} from "../../contracts/src/index.ts";
import type {
  ExecutionPlan, SubgraphDefinition, SubgraphDefinitionV2, SubgraphDefinitionV3, SubgraphInputPort,
  SubgraphNodeSource, SubgraphOutputPort, SubgraphParameterDefinition, SubgraphSampleBinding,
} from "../../soundgraph/src/index.ts";

/** One layout coordinate of the editor project wrapper (v4 `layout`). */
export interface SubgraphLayoutPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * One embedded v4 project asset. `bytes` is base64, exactly as the approved v4
 * wrapper stores it; `assetId` is the content identity (SHA-256 hex of the
 * original bytes or the documented `local-…` fallback).
 */
export interface V4ProjectAsset {
  readonly assetId: Id;
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: string;
}

/** Persisted v4 sample binding metadata; `sampleId` stays a session handle. */
export interface V4SampleBinding {
  readonly assetId: Id;
  readonly name: string;
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly channels: number;
}

/** Project-level metadata carried next to the authored graph. */
export interface SubgraphProjectMetadata {
  readonly layout: Readonly<Record<Id, SubgraphLayoutPoint>>;
  readonly nodeNames: Readonly<Record<Id, string>>;
  readonly sampleBindings: Readonly<Record<Id, V4SampleBinding>>;
}

/**
 * Per-definition node layout carried next to the project wrapper:
 * `definitionId@version` -> local node id -> canvas point. Read and written by
 * the public v4 SDK only when present; a file without it stays field-free.
 * Added for M2-R-10a so a canvas can persist subgraph-internal positions.
 */
export type DefinitionLayouts = Readonly<Record<string, Readonly<Record<Id, SubgraphLayoutPoint>>>>;

/**
 * Provenance of one definition whose file shape is not the canonical public
 * port view (today: frozen 0.1.0 definitions with a top-level `output`).
 * `rawDefinition` is exactly the object read from the file, JSON cloneable and
 * never written into the serialized project as-is: the writer only re-emits it
 * while the runtime definition still equals its normalized form.
 */
export interface SubgraphDefinitionFormat {
  readonly schemaVersion: "0.1.0" | "0.2.0" | "0.3.0";
  readonly rawDefinition: SubgraphDefinition;
}

/** Provenance map keyed by `${definition.id}@${definition.version}`. */
export type SubgraphDefinitionFormats = Readonly<Record<string, SubgraphDefinitionFormat>>;

/** The public authored document: call graph plus exact-version definitions. */
export interface SubgraphDocument {
  readonly graph: SoundGraph;
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
  readonly assets?: readonly V4ProjectAsset[];
  readonly layout?: Readonly<Record<Id, SubgraphLayoutPoint>>;
  readonly nodeNames?: Readonly<Record<Id, string>>;
  readonly sampleBindings?: Readonly<Record<Id, V4SampleBinding>>;
  /** M2-R-10a: optional subgraph-internal node layout, keyed `id@version`. */
  readonly definitionLayouts?: DefinitionLayouts;
  /**
   * M2-R-14c: original file shape of definitions the runtime normalized
   * (0.1.0 -> unified port view). Absent for canonical 0.2.0/0.3.0 entries.
   */
  readonly definitionFormats?: SubgraphDefinitionFormats;
}

/** The approved v4 formal project wrapper (`format: "anae-project"`, version 4). */
export interface V4Project {
  readonly format: "anae-project";
  readonly fileVersion: 4;
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, SubgraphLayoutPoint>>;
  readonly nodeNames: Readonly<Record<Id, string>>;
  readonly sampleBindings: Readonly<Record<Id, V4SampleBinding>>;
  readonly assets: readonly V4ProjectAsset[];
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
  /** M2-R-10a: optional subgraph-internal node layout (written only when non-empty). */
  readonly definitionLayouts?: DefinitionLayouts;
  /**
   * M2-R-14c in-memory provenance of definitions the reader normalized (0.1.0
   * -> unified port view). Carried on a parsed value so `v4ProjectToDocument`
   * can preserve the original file shape; `serializeV4Project` and
   * `documentToV4Project` never write this field into the v4 wrapper.
   */
  readonly definitionFormats?: SubgraphDefinitionFormats;
}

/** Project file families a public reader has to tell apart. */
export type ProjectFileKind = "v4" | "legacy-v1-v2" | "trial-v3" | "unknown";

export interface ProjectFileDetection {
  readonly kind: ProjectFileKind;
  readonly format: unknown;
  readonly fileVersion: unknown;
}

/** One structured diagnostic; `path` locates the exact field when known. */
export interface ProjectDiagnostic {
  readonly code: ContractError["code"];
  readonly message: string;
  readonly path?: string;
}

/** Non-fatal findings from a v4 read (for example an unembedded internal asset). */
export interface ProjectReadResult {
  readonly project: V4Project;
  readonly diagnostics: readonly ProjectDiagnostic[];
}

/** A decoded in-session material handle the project reader can inject. */
export interface ResolvedSampleAsset {
  readonly assetId: Id;
  readonly handle: number;
  readonly name: string;
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly channels: readonly Float32Array[];
}

/** Result of resolving one v4 project's sample usage from its own bytes. */
export interface ProjectSampleUsage {
  /** Host nodes with `sampleId` rewritten to the resolved session handle. */
  readonly nodes: SoundGraph["nodes"];
  readonly bindings: ReadonlyMap<Id, ResolvedSampleAsset>;
  readonly resolvedBindings: Readonly<Record<Id, V4SampleBinding>>;
  /** Definitions whose sample slots were normalized to the resolved content id. */
  readonly remappedDefinitions: readonly SubgraphDefinition[];
  /** Content id -> resolved asset for every asset the definitions reference. */
  readonly definitionSampleAssets: ReadonlyMap<Id, ResolvedSampleAsset>;
  /** `definitionId@version\0localNodeId` -> session handle for expansion. */
  readonly sampleHandles: ReadonlyMap<string, number>;
  readonly missingBinding?: string;
  readonly missingInternalSamples: readonly Id[];
}

/** One versioned definition reference used by dependencies and upgrades. */
export interface VersionedDefinitionRef {
  readonly id: Id;
  readonly version: Version;
}

/** One subgraph call instance as seen from the host graph. */
export interface SubgraphInstanceView {
  readonly callNodeId: Id;
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly layerId: Id | null;
  readonly locked: boolean;
  readonly publicParameters: Readonly<Record<Id, number>>;
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly incomingConnectionIds: readonly Id[];
  readonly outgoingConnectionIds: readonly Id[];
  readonly definitionAvailable: boolean;
}

/** Structural facts of one definition (ports, public API, internals, dependencies). */
export interface SubgraphDefinitionFacts {
  readonly id: Id;
  readonly version: Version;
  readonly schemaVersion: SubgraphDefinition["schemaVersion"];
  readonly internalNodeCount: number;
  readonly internalConnectionCount: number;
  readonly inputPorts: readonly SubgraphInputPort[];
  readonly outputPorts: readonly SubgraphOutputPort[];
  readonly parameters: readonly SubgraphParameterDefinition[];
  readonly dependencies: readonly VersionedDefinitionRef[];
  readonly sampleAssetIds: readonly Id[];
}

/** One exact-version dependency edge of the definition catalog. */
export interface SubgraphDependencyEdge {
  readonly from: VersionedDefinitionRef;
  readonly to: VersionedDefinitionRef;
  readonly callNodeIds: readonly Id[];
}

/** The layered, read-only subgraph query surface. */
export interface SubgraphQuery {
  readonly graphId: Id;
  readonly graphRevision: number;
  instances(): readonly SubgraphInstanceView[];
  instance(callNodeId: Id): SubgraphInstanceView | null;
  definitionUsage(id: Id, version?: Version): readonly SubgraphInstanceView[];
  definitions(): readonly SubgraphDefinitionFacts[];
  definitionFacts(id: Id, version: Version): SubgraphDefinitionFacts | null;
  dependencyEdges(): readonly SubgraphDependencyEdge[];
  /** Exact-version closure of one definition (direct and transitive dependencies). */
  dependencyClosure(id: Id, version: Version): readonly VersionedDefinitionRef[];
  /** Expanded node -> definition version, instance path and local node id. */
  expansionSources(): readonly SubgraphNodeSource[];
  instancePaths(callNodeId?: Id): readonly SubgraphNodeSource[];
  sourcesForExpandedNode(expandedNodeId: Id): SubgraphNodeSource | null;
  /** Public parameters of every call, including effective internal target values. */
  publicParameters(): readonly import("../../contracts/src/index.ts").GraphQueryPublicParameter[];
  controlSources(): readonly import("../../contracts/src/index.ts").GraphQueryControlLink[];
  controlTargets(callNodeId: Id): readonly import("../../contracts/src/index.ts").GraphQueryControlLink[];
  /** Plain authoring expansion (required inputs may still be unconnected). */
  expandedGraph(): SoundGraph;
  /** The diagnostic that keeps the expansion from being available, if any. */
  expansionDiagnostic(): ProjectDiagnostic | null;
}

/** One declared edit of a definition. Metadata edits keep an in-use version. */
export type SubgraphDefinitionEdit =
  | { readonly type: "description.set"; readonly description: string }
  | {
    readonly type: "port.displayName.set";
    readonly direction: "input" | "output";
    readonly portId: Id;
    readonly displayName?: string;
  }
  | {
    readonly type: "port.description.set";
    readonly direction: "input" | "output";
    readonly portId: Id;
    readonly description?: string;
  }
  | { readonly type: "port.required.set"; readonly portId: Id; readonly required: boolean }
  | { readonly type: "input.targets.set"; readonly portId: Id; readonly targets: readonly import("../../contracts/src/index.ts").Endpoint[] }
  | { readonly type: "output.source.set"; readonly portId: Id; readonly source: import("../../contracts/src/index.ts").Endpoint }
  | { readonly type: "port.add"; readonly direction: "input"; readonly port: SubgraphInputPort }
  | { readonly type: "port.add"; readonly direction: "output"; readonly port: SubgraphOutputPort }
  | { readonly type: "port.remove"; readonly direction: "input" | "output"; readonly portId: Id }
  | { readonly type: "parameter.add"; readonly parameter: SubgraphParameterDefinition }
  | { readonly type: "parameter.update"; readonly parameter: SubgraphParameterDefinition }
  | { readonly type: "parameter.remove"; readonly parameterId: Id }
  | { readonly type: "sample.set"; readonly sample: SubgraphSampleBinding }
  | { readonly type: "sample.remove"; readonly localNodeId: Id };

/** One atomic document operation committed through the workspace. */
export type SubgraphDocumentOperation =
  | { readonly type: "graph.apply"; readonly command: EngineCommand }
  | { readonly type: "definition.put"; readonly definition: SubgraphDefinition }
  | { readonly type: "definition.remove"; readonly id: Id; readonly version: Version }
  | { readonly type: "definition.edit"; readonly id: Id; readonly version: Version; readonly edits: readonly SubgraphDefinitionEdit[] }
  | {
    readonly type: "call.upgrade";
    readonly callNodeIds: readonly Id[];
    readonly to: VersionedDefinitionRef;
    /** Call-node public parameter values after the upgrade; missing keys keep the old value when declared. */
    readonly parameterValues?: Readonly<Record<Id, Readonly<Record<Id, number>>>>;
  }
  | { readonly type: "asset.put"; readonly asset: V4ProjectAsset }
  | { readonly type: "asset.remove"; readonly assetId: Id }
  | {
    readonly type: "metadata.set";
    readonly layout?: Readonly<Record<Id, SubgraphLayoutPoint>>;
    readonly nodeNames?: Readonly<Record<Id, string>>;
    readonly sampleBindings?: Readonly<Record<Id, V4SampleBinding>>;
    /** M2.5-10d: the approved v4 `definitionLayouts` field, written through the same edit. */
    readonly definitionLayouts?: DefinitionLayouts;
  };

/** One atomic, optimistic document commit. */
export interface SubgraphDocumentEdit {
  readonly editId: Id;
  readonly expectedGraphRevision: number;
  readonly expectedDefinitionRevision: number;
  readonly operations: readonly [SubgraphDocumentOperation, ...SubgraphDocumentOperation[]];
}

export interface SubgraphWorkspaceRevision {
  readonly graphId: Id;
  readonly graphRevision: number;
  readonly definitionRevision: number;
}

export interface SubgraphCommitReceipt {
  readonly editId: Id;
  readonly revision: SubgraphWorkspaceRevision;
  readonly graphOperations: readonly GraphOperation[];
  readonly definitionChanges: readonly string[];
  readonly commandId: Id | null;
}

export interface SubgraphCommitResult {
  readonly graph: SoundGraph;
  readonly definitions: readonly SubgraphDefinition[];
  readonly revision: SubgraphWorkspaceRevision;
  readonly receipt: SubgraphCommitReceipt;
  /** True when the edit id was replayed and nothing was committed twice. */
  readonly replayed: boolean;
  /** Usable history depth after this commit (M2.5-10h). */
  readonly history: SubgraphHistoryDepth;
}

export interface SubgraphPreflightResult {
  readonly graph: SoundGraph;
  readonly definitions: readonly SubgraphDefinition[];
  readonly revision: SubgraphWorkspaceRevision;
  readonly receipt: SubgraphCommitReceipt;
  readonly diagnostics: readonly ProjectDiagnostic[];
}

/** A detached document snapshot that can be restored with `undo()`. */
export interface SubgraphWorkspaceSnapshot {
  readonly graph: SoundGraph;
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
  readonly assets: readonly V4ProjectAsset[];
  readonly metadata: SubgraphProjectMetadata;
  readonly definitionLayouts?: DefinitionLayouts;
  readonly definitionFormats?: SubgraphDefinitionFormats;
  readonly revision: SubgraphWorkspaceRevision;
}

/** Options for an in-memory authoring workspace. */
export interface SubgraphWorkspaceOptions {
  /** Registered DSP modules. Missing keys make call nodes unknown modules. */
  readonly modules: readonly NodeDefinition[];
  /** Trusted host options forwarded to the Core command rules. */
  readonly allowNodeLock?: boolean;
  readonly allowLayerLock?: boolean;
}

/** The public authoring/transaction entry. */
export interface SubgraphWorkspace {
  revision(): SubgraphWorkspaceRevision;
  readGraph(): SoundGraph;
  readDocument(): SubgraphDocument;
  definitions(): readonly SubgraphDefinition[];
  assets(): readonly V4ProjectAsset[];
  metadata(): SubgraphProjectMetadata;
  modules(): readonly NodeDefinition[];
  applyGraph(command: EngineCommand, options?: SubgraphWriteOptions): import("../../contracts/src/index.ts").Result<SoundGraph>;
  lastCommit(): Extract<EngineEvent, { type: "graph.committed" }> | undefined;
  preflight(edit: SubgraphDocumentEdit): import("../../contracts/src/index.ts").Result<SubgraphPreflightResult>;
  commit(edit: SubgraphDocumentEdit, options?: SubgraphWriteOptions): import("../../contracts/src/index.ts").Result<SubgraphCommitResult>;
  snapshot(): SubgraphWorkspaceSnapshot;
  undo(options?: SubgraphHistoryExpectations): import("../../contracts/src/index.ts").Result<SubgraphCommitResult>;
  /** Re-apply the last undone state (M2.5-10f-02). */
  redo(options?: SubgraphHistoryExpectations): import("../../contracts/src/index.ts").Result<SubgraphCommitResult>;
  /** How many undo and redo steps the caller can take right now. */
  history(): import("../../contracts/src/index.ts").Result<SubgraphHistoryDepth>;
  lastDocumentCommit(): SubgraphCommitReceipt | undefined;
}

/** Usable undo/redo depth of one workspace session. */
export interface SubgraphHistoryDepth {
  readonly undoDepth: number;
  readonly redoDepth: number;
}

/** Per-write options: session-initialisation writes can skip history. */
export interface SubgraphWriteOptions {
  readonly recordHistory?: boolean;
}

/** Revision expectations for a history move (M2.5-10h). */
export interface SubgraphHistoryExpectations {
  readonly expectedGraphRevision?: number;
  readonly expectedDefinitionRevision?: number;
}

/** How a definition version change affects existing calls. */
export interface SubgraphUpgradeImpact {
  readonly from: VersionedDefinitionRef;
  readonly to: VersionedDefinitionRef;
  readonly affectedCallNodeIds: readonly Id[];
  readonly breaking: readonly ProjectDiagnostic[];
  readonly warnings: readonly ProjectDiagnostic[];
  /** Graph operations that would rewrite the affected calls; empty when breaking. */
  readonly operations: readonly GraphOperation[];
}

/** Structural execution request used by the public render/preview helpers. */
export interface SubgraphRenderRequest {
  readonly durationSeconds: number;
  readonly sampleRateHz: number;
  readonly channels: 1 | 2;
}

/** Minimal structural view of a plan renderer, so the SDK keeps no renderer import. */
export interface SubgraphPlanRendererLike {
  render(
    request: {
      readonly plan: ExecutionPlan;
      readonly durationSeconds: number;
      readonly sampleRateHz: number;
      readonly channels: 1 | 2;
    },
    context?: { readonly signal?: AbortSignal; onProgress?(fraction: number): void },
  ): Promise<import("../../contracts/src/index.ts").Result<import("../../contracts/src/index.ts").RenderResult>>;
}

/** Minimal structural view of a plan preview renderer. */
export interface SubgraphPlanPreviewLike {
  startPreview(
    request: {
      readonly render: {
        readonly plan: ExecutionPlan;
        readonly durationSeconds: number;
        readonly sampleRateHz: number;
        readonly channels: 1 | 2;
      };
      readonly gain: number;
    },
    signal?: AbortSignal,
  ): Promise<import("../../contracts/src/index.ts").Result<import("../../contracts/src/index.ts").PreviewSession>>;
}

/** An authenticated, expanded and planned document ready for a renderer. */
export interface SubgraphExecutionPreparation {
  readonly expandedGraph: SoundGraph;
  readonly plan: ExecutionPlan;
  readonly sources: readonly SubgraphNodeSource[];
  readonly sampleHandles: ReadonlyMap<string, number>;
}

/** Options for preparing one document execution. */
export interface SubgraphExecutionOptions {
  /** Content id -> resolved session asset. Handles are injected, never persisted. */
  readonly sampleAssets?: ReadonlyMap<Id, ResolvedSampleAsset>;
  readonly requireInputsConnected?: boolean;
  readonly requireSamplesBound?: boolean;
  readonly limits?: import("../../soundgraph/src/index.ts").SubgraphExpansionLimits;
}

/** One unified catalog entry: structure, declared capability, measurement, labels. */
export interface UnifiedModuleCatalogEntry {
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly source: "builtin" | "plugin" | "subgraph";
  readonly plugin: { readonly id: Id; readonly version: Version } | null;
  /** Layer 1: facts that can be read from the declaration itself. */
  readonly structure: {
    readonly ports: { readonly inputs: readonly PortDefinition[]; readonly outputs: readonly PortDefinition[] };
    readonly parameters: readonly ParameterDefinition[];
    readonly internal: {
      readonly nodeCount: number;
      readonly connectionCount: number;
      readonly dependencies: readonly VersionedDefinitionRef[];
      readonly sampleAssetIds: readonly Id[];
    } | null;
  };
  /** Layer 2: what the declaration claims it can do. */
  readonly declared: {
    readonly backendIds: readonly Id[];
    readonly realtime: boolean | null;
    readonly offline: boolean | null;
    readonly category: string | null;
    readonly automatableParameters: readonly Id[];
    readonly inputKinds: readonly PortDefinition["kind"][];
    readonly outputKinds: readonly PortDefinition["kind"][];
  };
  /** Layer 3: measured evidence state, never synthesized for subgraphs. */
  readonly measured: {
    readonly status: ModuleBehaviorQuery["status"] | "structural";
    readonly reason: UnverifiedReason | null;
    readonly diagnostic: string | null;
    readonly evidenceIds: readonly Id[];
    readonly measuredScopes: readonly MeasurementScope[];
    readonly limitations: readonly string[];
    readonly behavior: ModuleBehavior | null;
  };
  /** Layer 4: subjective/descriptive labels, not evidence. */
  readonly labels: {
    readonly description: string;
    readonly role: ModuleBehavior["role"] | null;
    readonly tags: readonly string[];
  };
}

export interface UnifiedModuleCatalog {
  readonly backendId: Id;
  readonly conditions: import("../../contracts/src/index.ts").RunMode | null;
  readonly entries: readonly UnifiedModuleCatalogEntry[];
  readonly summary: {
    readonly total: number;
    readonly builtin: number;
    readonly plugin: number;
    readonly subgraph: number;
    readonly verified: number;
    readonly limited: number;
    readonly unverified: number;
    readonly structural: number;
  };
}

export interface UnifiedModuleCatalogOptions {
  /** Registered DSP modules; defaults to the bundled built-in list. */
  readonly modules?: readonly NodeDefinition[];
  /** Plugin manifests whose declared modules should be discovered too. */
  readonly plugins?: readonly import("../../contracts/src/index.ts").PluginManifest[];
  readonly subgraphDefinitions?: readonly SubgraphDefinition[];
  readonly backendId?: Id;
  readonly conditions?: import("./query.ts").GraphQueryConditions;
  readonly behaviors?: readonly ModuleBehavior[];
}

/** Options for wrapping a graph selection into a reusable definition. */
export interface WrapSelectionOptions {
  readonly id?: Id;
  readonly version: Version;
  readonly description?: string;
  /** Defaults to 0.3.0 when the selection contains a sample player, else 0.2.0. */
  readonly schemaVersion?: "0.2.0" | "0.3.0";
  /** Public parameters of the written definition. */
  readonly parameters?: readonly SubgraphParameterDefinition[];
  /** Sample-player node id -> content identity, required for internal samples. */
  readonly sampleBindings?: Readonly<Record<Id, Id>>;
  /** Existing definition catalog for nested calls and duplicate checks. */
  readonly definitions?: readonly SubgraphDefinition[];
  /** Replace the selection with a call in the returned host graph. Defaults to true. */
  readonly rewriteHost?: boolean;
  /** Layer id for the call node; defaults to the layer of the first selected node. */
  readonly callLayerId?: Id;
  /** Host node id of the wrapping call; defaults to a derived unique id. */
  readonly callNodeId?: Id;
}

/** Result of a selection wrap: definition plus optional rewritten host graph. */
export interface WrapSelectionResult {
  readonly definition: SubgraphDefinition;
  readonly hostGraph: SoundGraph;
  readonly callNodeId: Id;
  /** Operations that turn the source graph into `hostGraph` through `graph.apply`. */
  readonly operations: readonly GraphOperation[];
}

/** Options for call-version upgrades. */
export interface CallUpgradeOptions {
  /** Explicit old version; omitted only when exactly one other version exists. */
  readonly fromVersion?: Version;
  /** Restrict the upgrade to these call nodes; defaults to every call of the old version. */
  readonly callNodeIds?: readonly Id[];
  readonly parameterValues?: Readonly<Record<Id, Readonly<Record<Id, number>>>>;
}

/** A plan for one explicit definition-version upgrade. */
export interface SubgraphUpgradePlan {
  readonly impact: SubgraphUpgradeImpact;
  readonly operations: readonly GraphOperation[];
}

export type { SubgraphDefinitionV2, SubgraphDefinitionV3 };