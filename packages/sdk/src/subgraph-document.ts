// M2-R-14 candidate: document validation, dependency facts and the public
// execution boundary for one authored subgraph document.
//
// The document is the call graph plus its exact-version definition catalog.
// Nothing here persists or mutates it: validation returns structured
// diagnostics, preparation expands the calls, injects session sample handles,
// builds the public ExecutionPlan and hands it to the caller-owned renderer.

import type {
  Id, NodeDefinition, PreviewSession, RenderContext, RenderResult, Result, SoundGraph,
} from "../../contracts/src/index.ts";
import {
  buildExecutionPlan, defaultSubgraphExpansionLimits, expandSubgraphsWithSources,
  subgraphCallDefinitions, subgraphSampleHandleKey, validateSoundGraph, validateSubgraphDefinition,
  type ExecutionPlan, type SubgraphDefinition, type SubgraphExpansion, type SubgraphNodeSource,
  type SubgraphSampleBinding,
} from "../../soundgraph/src/index.ts";
import { clone, failure, moduleFor, modulesWithDefinitions } from "./subgraph-authoring.ts";
import type {
  ProjectDiagnostic, ResolvedSampleAsset, SubgraphDefinitionFacts, SubgraphDefinitionV2,
  SubgraphDependencyEdge, SubgraphDocument, SubgraphExecutionOptions, SubgraphExecutionPreparation,
  SubgraphPlanPreviewLike, SubgraphPlanRendererLike, SubgraphRenderRequest, VersionedDefinitionRef,
} from "./subgraph-types.ts";

const MAX_PROJECT_ASSET_BYTES = 16 * 1024 * 1024;

function diagnostic(code: ProjectDiagnostic["code"], message: string, path?: string): ProjectDiagnostic {
  return { code, message, ...(path === undefined ? {} : { path }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Structural check of the graph shape before deeper validation can run. */
export function graphShapeDiagnostics(graph: unknown): ProjectDiagnostic[] {
  const problems: ProjectDiagnostic[] = [];
  if (!isRecord(graph)) return [diagnostic("INVALID_SCHEMA", "The document has no graph object.", "graph")];
  if (graph.schemaVersion !== "0.1.0" && graph.schemaVersion !== "0.2.0") {
    problems.push(diagnostic("INVALID_SCHEMA", "Graph schemaVersion must be 0.1.0 or 0.2.0.", "graph.schemaVersion"));
  }
  if (typeof graph.graphId !== "string" || graph.graphId.length === 0) {
    problems.push(diagnostic("INVALID_SCHEMA", "Graph graphId is missing.", "graph.graphId"));
  }
  if (!Number.isSafeInteger(graph.revision) || (graph.revision as number) < 0) {
    problems.push(diagnostic("INVALID_SCHEMA", "Graph revision is invalid.", "graph.revision"));
  }
  if (!Array.isArray(graph.layers)) problems.push(diagnostic("INVALID_SCHEMA", "Graph layers are missing.", "graph.layers"));
  if (!Array.isArray(graph.nodes)) problems.push(diagnostic("INVALID_SCHEMA", "Graph nodes are missing.", "graph.nodes"));
  if (!Array.isArray(graph.connections)) problems.push(diagnostic("INVALID_SCHEMA", "Graph connections are missing.", "graph.connections"));
  if (!Array.isArray(graph.timeline)) problems.push(diagnostic("INVALID_SCHEMA", "Graph timeline is missing.", "graph.timeline"));
  return problems;
}

/** Structural facts of one definition, derived without executing anything. */
export function definitionFactsOf(definition: SubgraphDefinition): SubgraphDefinitionFacts {
  const dependencies: VersionedDefinitionRef[] = [];
  const seen = new Set<string>();
  for (const node of definition.nodes) {
    if (!node.moduleId.startsWith("anae.subgraph.")) continue;
    const key = `${node.moduleId}@${node.moduleVersion}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dependencies.push({ id: node.moduleId, version: node.moduleVersion });
  }
  const sampleAssetIds: Id[] = [];
  for (const sample of sampleBindingsOf(definition)) {
    if (sample.assetId === undefined || sampleAssetIds.includes(sample.assetId)) continue;
    sampleAssetIds.push(sample.assetId);
  }
  return {
    id: definition.id,
    version: definition.version,
    schemaVersion: definition.schemaVersion,
    internalNodeCount: definition.nodes.length,
    internalConnectionCount: definition.connections.length,
    inputPorts: definition.schemaVersion === "0.1.0"
      ? definition.inputs.map((port) => ({ ...port, targets: [] }))
      : (definition as SubgraphDefinitionV2).inputs,
    outputPorts: definition.schemaVersion === "0.1.0"
      ? definition.outputs.map((port) => ({ ...port, source: definition.output }))
      : (definition as SubgraphDefinitionV2).outputs,
    parameters: definition.parameters,
    dependencies,
    sampleAssetIds,
  };
}

function sampleBindingsOf(definition: SubgraphDefinition): readonly SubgraphSampleBinding[] {
  return (definition as { samples?: readonly SubgraphSampleBinding[] }).samples ?? [];
}

/** Definition catalog facts and exact-version dependency edges. */
export function definitionCatalogFacts(definitions: readonly SubgraphDefinition[]): {
  readonly facts: readonly SubgraphDefinitionFacts[];
  readonly edges: readonly SubgraphDependencyEdge[];
  readonly diagnostics: readonly ProjectDiagnostic[];
} {
  const facts = definitions.map(definitionFactsOf);
  const edges: SubgraphDependencyEdge[] = [];
  const diagnostics: ProjectDiagnostic[] = [];
  for (const definition of definitions) {
    const byKey = new Map<string, Id[]>();
    for (const node of definition.nodes) {
      if (!node.moduleId.startsWith("anae.subgraph.")) continue;
      const key = `${node.moduleId}@${node.moduleVersion}`;
      byKey.set(key, [...(byKey.get(key) ?? []), node.id]);
    }
    for (const [key, callNodeIds] of byKey) {
      const separator = key.lastIndexOf("@");
      const id = key.slice(0, separator);
      const version = key.slice(separator + 1);
      if (!definitions.some((candidate) => candidate.id === id && candidate.version === version)) {
        diagnostics.push(diagnostic(
          "UNKNOWN_MODULE",
          `Definition ${definition.id}@${definition.version} needs ${key}, which is not in the catalog.`,
          `subgraphDefinitions.${definition.id}@${definition.version}`,
        ));
      }
      edges.push({
        from: { id: definition.id, version: definition.version },
        to: { id, version },
        callNodeIds,
      });
    }
  }
  return { facts, edges, diagnostics };
}

/** Exact-version transitive closure of one definition (itself excluded). */
export function definitionDependencyClosure(
  definitions: readonly SubgraphDefinition[], id: Id, version: string,
): readonly VersionedDefinitionRef[] {
  const byKey = new Map(definitions.map((definition) => [`${definition.id}@${definition.version}`, definition]));
  const result: VersionedDefinitionRef[] = [];
  const seen = new Set<string>();
  const visit = (ref: VersionedDefinitionRef): void => {
    const definition = byKey.get(`${ref.id}@${ref.version}`);
    if (definition === undefined) return;
    for (const dependency of definitionFactsOf(definition).dependencies) {
      const key = `${dependency.id}@${dependency.version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(dependency);
      visit(dependency);
    }
  };
  visit({ id, version });
  return result;
}

/**
 * Exact-version dependency cycles across the definition catalog. A definition
 * that reaches itself (directly or through other exact versions) can never be
 * expanded; the diagnostic keeps the full reference path.
 */
export function definitionCycleDiagnostics(definitions: readonly SubgraphDefinition[]): readonly ProjectDiagnostic[] {
  const byKey = new Map(definitions.map((definition) => [
    `${definition.id}@${definition.version}`, definition,
  ]));
  const problems: ProjectDiagnostic[] = [];
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (key: string): void => {
    const current = state.get(key);
    if (current === "done") return;
    if (current === "visiting") {
      const cycleStart = stack.indexOf(key);
      const cycle = [...stack.slice(cycleStart), key];
      problems.push(diagnostic(
        "INVALID_GRAPH",
        `Subgraph definitions form a dependency cycle: ${cycle.join(" -> ")}.`,
        `subgraphDefinitions.${key}`,
      ));
      return;
    }
    const definition = byKey.get(key);
    if (definition === undefined) return;
    state.set(key, "visiting");
    stack.push(key);
    for (const node of definition.nodes) {
      if (!node.moduleId.startsWith("anae.subgraph.")) continue;
      visit(`${node.moduleId}@${node.moduleVersion}`);
    }
    stack.pop();
    state.set(key, "done");
  };
  for (const key of byKey.keys()) visit(key);
  return problems;
}

export interface DocumentValidationOptions {
  /** Require every referenced sample content id to be embedded in `document.assets`. */
  readonly requireEmbeddedAssets?: boolean;
}

/** Editor metadata cross-reference checks (layout, names, bindings, assets). */
export function documentMetadataDiagnostics(document: SubgraphDocument): readonly ProjectDiagnostic[] {
  return metadataDiagnostics(document, document.assets !== undefined);
}

function metadataDiagnostics(document: SubgraphDocument, assetsPresent: boolean): ProjectDiagnostic[] {
  const problems: ProjectDiagnostic[] = [];
  const nodeIds = new Set(document.graph.nodes.map((node) => node.id));
  for (const [id, point] of Object.entries(document.layout ?? {})) {
    if (id !== "$output" && !nodeIds.has(id)) {
      problems.push(diagnostic("INVALID_SCHEMA", `layout.${id} does not reference a node.`, `layout.${id}`));
    }
    if (!isRecord(point) || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
      problems.push(diagnostic("INVALID_SCHEMA", `layout.${id} is not a finite point.`, `layout.${id}`));
    }
  }
  for (const [id, name] of Object.entries(document.nodeNames ?? {})) {
    if (!nodeIds.has(id)) problems.push(diagnostic("INVALID_SCHEMA", `nodeNames.${id} does not reference a node.`, `nodeNames.${id}`));
    if (typeof name !== "string") problems.push(diagnostic("INVALID_SCHEMA", `nodeNames.${id} is not a string.`, `nodeNames.${id}`));
  }
  const samplePlayerIds = new Set(document.graph.nodes
    .filter((node) => node.moduleId === "anae.sample-player")
    .map((node) => node.id));
  const assets = document.assets ?? [];
  if (assetsPresent) {
    const ids = new Set<Id>();
    let totalBytes = 0;
    for (const [index, asset] of assets.entries()) {
      if (!isRecord(asset) || typeof asset.assetId !== "string" || asset.assetId.length === 0
        || typeof asset.name !== "string" || asset.name.trim().length === 0
        || typeof asset.mimeType !== "string" || typeof asset.bytes !== "string") {
        problems.push(diagnostic("INVALID_SCHEMA", `Assets entry ${index} is malformed.`, `assets[${index}]`));
        continue;
      }
      if (ids.has(asset.assetId)) {
        problems.push(diagnostic("INVALID_SCHEMA", `Asset ${asset.assetId} is repeated.`, `assets[${index}].assetId`));
      }
      ids.add(asset.assetId);
      totalBytes += Math.floor((asset.bytes.length / 4) * 3);
    }
    if (totalBytes > MAX_PROJECT_ASSET_BYTES) {
      problems.push(diagnostic("INVALID_SCHEMA", "Project assets exceed the 16 MB limit.", "assets"));
    }
  }
  for (const [id, binding] of Object.entries(document.sampleBindings ?? {})) {
    if (!samplePlayerIds.has(id)) {
      problems.push(diagnostic(
        "INVALID_SCHEMA",
        `sampleBindings.${id} does not reference a sample-player node.`,
        `sampleBindings.${id}`,
      ));
      continue;
    }
    if (!isRecord(binding) || typeof binding.assetId !== "string") {
      problems.push(diagnostic("INVALID_SCHEMA", `sampleBindings.${id} is invalid.`, `sampleBindings.${id}`));
      continue;
    }
    if (assetsPresent && !assets.some((asset) => asset.assetId === binding.assetId)) {
      problems.push(diagnostic(
        "INVALID_SCHEMA",
        `sampleBindings.${id}.assetId does not reference an embedded asset.`,
        `sampleBindings.${id}.assetId`,
      ));
    }
  }
  return problems;
}

/**
 * Validate one authored document: exact definition catalog, definition
 * structure, host graph (against registered modules plus call descriptions),
 * internal sample declarations and editor metadata references.
 */
export function subgraphDocumentDiagnostics(
  document: SubgraphDocument, modules: readonly NodeDefinition[], options: DocumentValidationOptions = {},
): readonly ProjectDiagnostic[] {
  const problems: ProjectDiagnostic[] = [...graphShapeDiagnostics(document.graph)];
  if (!Array.isArray(document.subgraphDefinitions)) {
    problems.push(diagnostic("INVALID_SCHEMA", "The document has no subgraphDefinitions array.", "subgraphDefinitions"));
    return problems;
  }
  if (problems.length > 0) return problems;

  const definitions = document.subgraphDefinitions;
  const keys = new Set<string>();
  for (const [index, definition] of definitions.entries()) {
    if (!isRecord(definition)) {
      problems.push(diagnostic("INVALID_SCHEMA", `subgraphDefinitions[${index}] is not an object.`, `subgraphDefinitions[${index}]`));
      continue;
    }
    const key = `${String(definition.id)}@${String(definition.version)}`;
    if (keys.has(key)) {
      problems.push(diagnostic("INVALID_SCHEMA", `subgraphDefinitions repeats ${key}.`, `subgraphDefinitions[${index}]`));
      continue;
    }
    keys.add(key);
  }
  if (problems.length > 0) return problems;

  const allCallModules = modulesWithDefinitions(modules, definitions);
  for (const [index, definition] of definitions.entries()) {
    let validation: Result<void>;
    try {
      validation = validateSubgraphDefinition(definition, allCallModules, definitions);
    } catch (error) {
      validation = {
        ok: false,
        error: {
          code: "INVALID_SCHEMA",
          message: `Definition ${String((definition as { id?: unknown }).id)} is malformed: ${error instanceof Error ? error.message : "unreadable"}.`,
        },
      };
    }
    if (!validation.ok) {
      problems.push(diagnostic(
        validation.error.code,
        validation.error.message,
        `subgraphDefinitions[${index}]`,
      ));
    }
  }
  problems.push(...definitionCycleDiagnostics(definitions));
  let graphValidation: Result<void>;
  try {
    graphValidation = validateSoundGraph(document.graph, allCallModules);
  } catch (error) {
    graphValidation = {
      ok: false,
      error: {
        code: "INVALID_SCHEMA",
        message: `The graph is malformed: ${error instanceof Error ? error.message : "unreadable"}.`,
      },
    };
  }
  if (!graphValidation.ok) {
    problems.push(diagnostic(graphValidation.error.code, graphValidation.error.message, "graph"));
  }
  problems.push(...metadataDiagnostics(document, document.assets !== undefined));

  if (options.requireEmbeddedAssets === true) {
    const embedded = new Set((document.assets ?? []).map((asset) => asset.assetId));
    for (const [index, definition] of definitions.entries()) {
      for (const [sampleIndex, sample] of sampleBindingsOf(definition).entries()) {
        if (sample.assetId === undefined) continue;
        if (!embedded.has(sample.assetId)) {
          problems.push(diagnostic(
            "INVALID_SCHEMA",
            `Definition ${definition.id}@${definition.version} sample ${sample.localNodeId} needs embedded asset ${sample.assetId}; saving without it would drop the material.`,
            `subgraphDefinitions[${index}].samples[${sampleIndex}].assetId`,
          ));
        }
      }
    }
  }
  return problems;
}

function diagnosticCode(code: ProjectDiagnostic["code"]): ProjectDiagnostic["code"] {
  return code;
}

/** Validate one document and return the first located failure. */
export function validateSubgraphDocument(
  document: SubgraphDocument, modules: readonly NodeDefinition[], options: DocumentValidationOptions = {},
): Result<void> {
  const problems = subgraphDocumentDiagnostics(document, modules, options);
  if (problems.length === 0) return { ok: true, value: undefined };
  const first = problems[0]!;
  return {
    ok: false,
    error: {
      code: diagnosticCode(first.code),
      message: problems.length > 1
        ? `${first.message} (${problems.length - 1} more document diagnostic${problems.length === 2 ? "" : "s"})`
        : first.message,
      ...(first.path === undefined ? {} : { path: first.path }),
    },
  };
}

/**
 * Plain authoring expansion: calls become plain nodes, required inputs may
 * still be unconnected (that is an execution failure, not a read failure).
 */
export function expandSubgraphDocument(
  document: SubgraphDocument, modules: readonly NodeDefinition[],
  options: { readonly requireInputsConnected?: boolean; readonly requireSamplesBound?: boolean } = {},
): Result<SubgraphExpansion> {
  return expandSubgraphsWithSources(
    document.graph,
    document.subgraphDefinitions,
    modulesWithDefinitions(modules, document.subgraphDefinitions),
    {
      requireInputsConnected: options.requireInputsConnected ?? false,
      requireSamplesBound: options.requireSamplesBound ?? false,
    },
  );
}

/**
 * Inject the resolved session handles into top-level sample bindings. The graph
 * that holds the authored data is never changed; the returned graph is a
 * prepared copy for execution.
 */
export function bindDocumentSamples(
  document: SubgraphDocument,
  assets: ReadonlyMap<Id, ResolvedSampleAsset>,
  requireBound: boolean,
): Result<{ graph: SoundGraph; handles: Readonly<Map<number, ResolvedSampleAsset>> }> {
  const handles = new Map<number, ResolvedSampleAsset>();
  for (const asset of assets.values()) handles.set(asset.handle, asset);
  const bindings = document.sampleBindings ?? {};
  const nodes: SoundGraph["nodes"][number][] = [];
  for (const [index, node] of document.graph.nodes.entries()) {
    if (node.moduleId !== "anae.sample-player") {
      nodes.push(node);
      continue;
    }
    const binding = bindings[node.id];
    if (binding !== undefined) {
      const asset = assets.get(binding.assetId);
      if (asset === undefined) {
        if (requireBound) {
          return failure(
            "INVALID_GRAPH",
            `Sample binding for node ${node.id} needs a resolved content asset.`,
            `sampleBindings.${node.id}.assetId`,
          );
        }
        nodes.push(node);
        continue;
      }
      nodes.push({ ...node, parameters: { ...node.parameters, sampleId: asset.handle } });
      continue;
    }
    if (!requireBound) {
      nodes.push(node);
      continue;
    }
    const handle = node.parameters.sampleId;
    if (handle === undefined || !handles.has(handle)) {
      return failure(
        "INVALID_GRAPH",
        `Top-level sample node ${node.id} has no project sample binding; execution cannot resolve its material.`,
        `graph.nodes.${index}.parameters.sampleId`,
      );
    }
    nodes.push(node);
  }
  return { ok: true, value: { graph: { ...document.graph, nodes }, handles } };
}

function prepareFailure(code: ProjectDiagnostic["code"], message: string, path?: string): Result<never> {
  return failure(code, message, path);
}

/** `definitionId@version\0localNodeId` -> session handle for every declared slot. */
export function documentSampleHandles(
  document: SubgraphDocument, assets: ReadonlyMap<Id, ResolvedSampleAsset>,
): ReadonlyMap<string, number> {
  const handles = new Map<string, number>();
  for (const definition of document.subgraphDefinitions) {
    for (const sample of sampleBindingsOf(definition)) {
      if (sample.assetId === undefined) continue;
      const asset = assets.get(sample.assetId);
      if (asset === undefined) continue;
      handles.set(subgraphSampleHandleKey(definition.id, definition.version, sample.localNodeId), asset.handle);
    }
  }
  return handles;
}

/**
 * Prepare one document for the public renderer: validate, bind samples, expand
 * calls (exact versions, strict required inputs), build the ExecutionPlan and
 * return the reverse expansion sources for diagnostics.
 */
export function prepareSubgraphDocumentExecution(
  document: SubgraphDocument,
  modules: readonly NodeDefinition[],
  options: SubgraphExecutionOptions = {},
): Result<SubgraphExecutionPreparation> {
  const validation = validateSubgraphDocument(document, modules);
  if (!validation.ok) return validation;
  const bound = bindDocumentSamples(
    document,
    options.sampleAssets ?? new Map<Id, ResolvedSampleAsset>(),
    options.sampleAssets !== undefined && options.requireSamplesBound !== false,
  );
  if (!bound.ok) return bound;
  const sampleHandles = options.sampleAssets === undefined
    ? new Map<string, number>()
    : documentSampleHandles(document, options.sampleAssets);
  const expanded = expandSubgraphsWithSources(
    bound.value.graph,
    document.subgraphDefinitions,
    modulesWithDefinitions(modules, document.subgraphDefinitions),
    {
      requireInputsConnected: options.requireInputsConnected ?? true,
      ...(options.requireSamplesBound === false ? {} : { requireSamplesBound: true }),
      ...(options.sampleAssets === undefined ? {} : { sampleHandles }),
      ...(options.limits === undefined ? {} : { limits: options.limits }),
    },
  );
  if (!expanded.ok) return expanded;
  const plan = buildExecutionPlan(expanded.value.graph, modules);
  if (!plan.ok) return plan;
  return {
    ok: true,
    value: {
      expandedGraph: expanded.value.graph,
      plan: plan.value,
      sources: expanded.value.sources,
      sampleHandles,
    },
  };
}

/** Offline render through any public plan renderer (for example createPlanWebAudioRenderer). */
export async function renderSubgraphDocument(
  document: SubgraphDocument,
  modules: readonly NodeDefinition[],
  renderer: SubgraphPlanRendererLike,
  request: SubgraphRenderRequest,
  options: SubgraphExecutionOptions = {},
  context?: RenderContext,
): Promise<Result<RenderResult>> {
  const prepared = prepareSubgraphDocumentExecution(document, modules, options);
  if (!prepared.ok) return prepared;
  if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) {
    return failure("INVALID_SCHEMA", "Render durationSeconds must be a positive finite number.");
  }
  return renderer.render({
    plan: prepared.value.plan,
    durationSeconds: request.durationSeconds,
    sampleRateHz: request.sampleRateHz,
    channels: request.channels,
  }, context);
}

/** Realtime preview through any public plan preview renderer. */
export async function startSubgraphDocumentPreview(
  document: SubgraphDocument,
  modules: readonly NodeDefinition[],
  preview: SubgraphPlanPreviewLike,
  request: SubgraphRenderRequest & { readonly gain: number },
  options: SubgraphExecutionOptions = {},
  signal?: AbortSignal,
): Promise<Result<PreviewSession>> {
  const prepared = prepareSubgraphDocumentExecution(document, modules, options);
  if (!prepared.ok) return prepared;
  if (!Number.isFinite(request.gain) || request.gain < 0 || request.gain > 1) {
    return failure("INVALID_SCHEMA", "Preview gain must be between 0 and 1.");
  }
  return preview.startPreview({
    render: {
      plan: prepared.value.plan,
      durationSeconds: request.durationSeconds,
      sampleRateHz: request.sampleRateHz,
      channels: request.channels,
    },
    gain: request.gain,
  }, signal);
}
