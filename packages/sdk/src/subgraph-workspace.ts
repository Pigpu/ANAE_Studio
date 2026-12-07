// M2-R-14 candidate: the atomic, optimistic authoring workspace for a subgraph
// document (call graph + exact definition catalog + optional v4 assets and
// editor metadata).
//
// Rules:
//   * graph edits are ordinary Core `graph.apply` commands and keep Core's
//     revision, lock, idempotency and all-or-nothing checks;
//   * definition/asset/metadata operations are staged first, then one graph
//     command runs against the staged catalog, and the combined document is
//     validated before anything is published; a failure leaves every value
//     unchanged;
//   * editing a definition in place may only change presentation metadata when
//     instances already use that exact version; execution-relevant changes
//     need a new definition version (explicit upgrade), so no instance is ever
//     silently changed;
//   * one-step undo and edit-id replay are supported, and every read returns a
//     detached frozen snapshot.

import type {
  EngineCommand, EngineEvent, GraphOperation, Id, NodeDefinition, Result, SoundGraph, Version,
} from "../../contracts/src/index.ts";
import { createAnaeCore } from "../../anae-core/src/index.ts";
import { isSubgraphModuleId, normalizeSubgraphDefinition, type SubgraphDefinition } from "../../soundgraph/src/index.ts";
import {
  clone, definitionEditsAreStructural, editSubgraphDefinition, failure, modulesWithDefinitions,
  planDefinitionUpgrade,
} from "./subgraph-authoring.ts";
import {
  documentMetadataDiagnostics, validateSubgraphDocument,
} from "./subgraph-document.ts";
import type {
  DefinitionLayouts, SubgraphCommitReceipt, SubgraphCommitResult, SubgraphDefinitionEdit,
  SubgraphDefinitionFormats, SubgraphDocument, SubgraphDocumentEdit, SubgraphDocumentOperation,
  SubgraphPreflightResult, SubgraphProjectMetadata, SubgraphWorkspace, SubgraphWorkspaceOptions,
  SubgraphWorkspaceRevision, SubgraphWorkspaceSnapshot, V4ProjectAsset, V4SampleBinding,
} from "./subgraph-types.ts";

interface State {
  readonly graph: SoundGraph;
  readonly definitions: readonly SubgraphDefinition[];
  readonly assets: readonly V4ProjectAsset[];
  readonly metadata: SubgraphProjectMetadata;
  readonly definitionLayouts: DefinitionLayouts;
  readonly definitionFormats?: SubgraphDefinitionFormats;
  readonly definitionRevision: number;
}

interface StoredCommit {
  readonly signature: string;
  readonly state: State;
  readonly receipt: SubgraphCommitReceipt;
  readonly commit: SubgraphCommitResult;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  return value;
}

function snapshot<T>(value: T): T {
  return deepFreeze(clone(value));
}

function currentRevision(state: State): SubgraphWorkspaceRevision {
  return snapshot({
    graphId: state.graph.graphId,
    graphRevision: state.graph.revision,
    definitionRevision: state.definitionRevision,
  });
}

function signatureOf(edit: SubgraphDocumentEdit): string {
  return JSON.stringify(edit);
}

function documentOf(state: State): SubgraphDocument {
  return {
    graph: state.graph,
    subgraphDefinitions: state.definitions,
    assets: state.assets,
    layout: state.metadata.layout,
    nodeNames: state.metadata.nodeNames,
    sampleBindings: state.metadata.sampleBindings,
    definitionLayouts: state.definitionLayouts,
    ...(state.definitionFormats === undefined ? {} : { definitionFormats: state.definitionFormats }),
  };
}

/** Execution-relevant part of a definition, used to detect silent structure changes. */
function structuralForm(definition: SubgraphDefinition): string {
  const copy = clone(definition) as unknown as Record<string, unknown>;
  copy.description = "";
  for (const port of (copy.inputs as Record<string, unknown>[] | undefined) ?? []) {
    delete port.displayName;
    delete port.description;
  }
  for (const port of (copy.outputs as Record<string, unknown>[] | undefined) ?? []) {
    delete port.displayName;
    delete port.description;
  }
  return JSON.stringify(copy);
}

function definitionKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

interface DefinitionUsage {
  /** Call node ids in the host graph that use this exact definition version. */
  readonly directCallIds: readonly Id[];
  /** Parent definition keys whose internal graph calls this exact version. */
  readonly parentKeys: readonly string[];
}

/**
 * M2-R-14b: exact-version usage, including nested definitions.
 *
 * A definition version is protected when it is reachable from any host call:
 * either directly, or through the internal graph of a definition that is itself
 * reachable. The host graph alone is not enough, because Outer@0.1.0 may call
 * Inner@0.1.0 and only the outer call is visible at the host level.
 */
function definitionUsage(
  graph: SoundGraph, definitions: readonly SubgraphDefinition[],
): ReadonlyMap<string, DefinitionUsage> {
  const byKey = new Map<string, SubgraphDefinition>();
  for (const definition of definitions) {
    const normalized = normalizeSubgraphDefinition(definition);
    byKey.set(definitionKey(normalized.id, normalized.version), normalized);
  }
  const used = new Map<string, { directCallIds: Id[]; parentKeys: string[] }>();
  const ensure = (key: string) => {
    const existing = used.get(key);
    if (existing !== undefined) return existing;
    const created = { directCallIds: [] as Id[], parentKeys: [] as string[] };
    used.set(key, created);
    return created;
  };
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    ensure(definitionKey(node.moduleId, node.moduleVersion)).directCallIds.push(node.id);
  }
  const queue = [...used.keys()];
  while (queue.length > 0) {
    const key = queue.shift()!;
    const definition = byKey.get(key);
    if (definition === undefined) continue;
    const parent = ensure(key);
    for (const node of definition.nodes) {
      if (!isSubgraphModuleId(node.moduleId)) continue;
      const childKey = definitionKey(node.moduleId, node.moduleVersion);
      if (!byKey.has(childKey)) continue;
      const child = ensure(childKey);
      if (!child.parentKeys.includes(key)) {
        child.parentKeys.push(key);
        queue.push(childKey);
      }
    }
    void parent;
  }
  return used;
}

function usageText(usage: DefinitionUsage | undefined): string {
  if (usage === undefined) return "no call";
  const parts: string[] = [];
  if (usage.directCallIds.length > 0) {
    parts.push(`${usage.directCallIds.length} host call(s) (${usage.directCallIds.slice(0, 3).join(", ")})`);
  }
  if (usage.parentKeys.length > 0) {
    parts.push(`nested reference(s) from ${usage.parentKeys.slice(0, 3).join(", ")}`);
  }
  return parts.length === 0 ? "no reachable call" : parts.join(" and ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const editIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

interface Stage {
  graph: SoundGraph;
  definitions: SubgraphDefinition[];
  assets: V4ProjectAsset[];
  metadata: SubgraphProjectMetadata;
  definitionLayouts: DefinitionLayouts;
  definitionFormats?: SubgraphDefinitionFormats;
  definitionRevision: number;
  readonly definitionChanges: string[];
  readonly extraGraphOperations: GraphOperation[];
  graphCommand: EngineCommand | null;
  readonly removedDefinitions: { id: Id; version: Version }[];
}

/** Stage one document edit without publishing it. */
function stageEdit(
  state: State, modules: readonly NodeDefinition[], options: SubgraphWorkspaceOptions,
  edit: SubgraphDocumentEdit,
): Result<{ stage: Stage; graphCommit: Extract<EngineEvent, { type: "graph.committed" }> | undefined }> {
  if (!isRecord(edit)) return failure("INVALID_SCHEMA", "A document edit must be an object.");
  if (typeof edit.editId !== "string" || !editIdPattern.test(edit.editId)) {
    return failure("INVALID_SCHEMA", "A document edit needs a legal editId.", "editId");
  }
  if (!Number.isSafeInteger(edit.expectedGraphRevision) || edit.expectedGraphRevision < 0) {
    return failure("INVALID_SCHEMA", "expectedGraphRevision must be a non-negative integer.", "expectedGraphRevision");
  }
  if (!Number.isSafeInteger(edit.expectedDefinitionRevision) || edit.expectedDefinitionRevision < 0) {
    return failure("INVALID_SCHEMA", "expectedDefinitionRevision must be a non-negative integer.", "expectedDefinitionRevision");
  }
  if (!Array.isArray(edit.operations) || edit.operations.length === 0) {
    return failure("INVALID_SCHEMA", "A document edit needs at least one operation.", "operations");
  }
  if (edit.expectedGraphRevision !== state.graph.revision) {
    return failure(
      "REVISION_CONFLICT",
      `The current graph revision is ${state.graph.revision}.`,
      "expectedGraphRevision",
    );
  }
  if (edit.expectedDefinitionRevision !== state.definitionRevision) {
    return failure(
      "REVISION_CONFLICT",
      `The current definition revision is ${state.definitionRevision}.`,
      "expectedDefinitionRevision",
    );
  }

  const stage: Stage = {
    graph: state.graph,
    definitions: clone(state.definitions) as SubgraphDefinition[],
    assets: clone(state.assets) as V4ProjectAsset[],
    metadata: clone(state.metadata),
    definitionLayouts: clone(state.definitionLayouts),
    ...(state.definitionFormats === undefined ? {} : { definitionFormats: clone(state.definitionFormats) }),
    definitionRevision: state.definitionRevision,
    definitionChanges: [],
    extraGraphOperations: [],
    graphCommand: null,
    removedDefinitions: [],
  };

  const catalog = (): readonly SubgraphDefinition[] => stage.definitions;
  const registerDefinition = (definition: SubgraphDefinition, change: string): Result<void> => {
    const existingIndex = stage.definitions.findIndex((item) => (
      item.id === definition.id && item.version === definition.version
    ));
    if (existingIndex >= 0) {
      const previous = stage.definitions[existingIndex]!;
      const usage = definitionUsage(stage.graph, stage.definitions);
      const used = usage.get(definitionKey(definition.id, definition.version));
      if (used !== undefined && structuralForm(previous) !== structuralForm(definition)) {
        return failure(
          "LOCKED_SCOPE",
          `Subgraph definition ${definition.id}@${definition.version} is used by ${usageText(used)}; structural edits need a new definition version (only description and port display text may change in place).`,
          `subgraphDefinitions.${definition.id}@${definition.version}`,
        );
      }
      stage.definitions = stage.definitions.map((item, index) => (index === existingIndex ? clone(definition) : item));
    } else {
      stage.definitions = [...stage.definitions, clone(definition)];
    }
    stage.definitionChanges.push(change);
    return { ok: true, value: undefined };
  };

  // Pass 1: stage every catalog/asset/metadata operation in declared order.
  for (const [index, raw] of edit.operations.entries()) {
    if (!isRecord(raw)) return failure("INVALID_SCHEMA", `operations[${index}] is not an object.`, `operations[${index}]`);
    const operation = raw as unknown as SubgraphDocumentOperation;
    switch (operation.type) {
      case "graph.apply":
        if (stage.graphCommand !== null) {
          return failure("INVALID_GRAPH", "A document edit can contain at most one graph.apply command.", `operations[${index}]`);
        }
        if (!isRecord(operation.command) || operation.command.type !== "graph.apply") {
          return failure("INVALID_SCHEMA", "graph.apply needs a graph.apply command.", `operations[${index}].command`);
        }
        stage.graphCommand = clone(operation.command);
        break;
      case "definition.put": {
        const definition = operation.definition;
        if (!isRecord(definition)) {
          return failure("INVALID_SCHEMA", "definition.put needs a definition object.", `operations[${index}].definition`);
        }
        try {
          normalizeSubgraphDefinition(definition as SubgraphDefinition);
        } catch (error) {
          return failure("INVALID_SCHEMA", `Definition is malformed: ${error instanceof Error ? error.message : "unreadable"}.`, `operations[${index}].definition`);
        }
        const staged = { ok: true as const, value: definition as SubgraphDefinition };
        const registered = registerDefinition(staged.value, `put ${definition.id}@${definition.version}`);
        if (!registered.ok) return registered;
        break;
      }
      case "definition.edit": {
        const existingIndex = stage.definitions.findIndex((item) => item.id === operation.id && item.version === operation.version);
        if (existingIndex < 0) {
          return failure("NOT_FOUND", `Definition ${operation.id}@${operation.version} is not in the catalog.`, `operations[${index}]`);
        }
        const previous = stage.definitions[existingIndex]!;
        const usage = definitionUsage(stage.graph, stage.definitions);
        const used = usage.get(definitionKey(previous.id, previous.version));
        const edits = operation.edits;
        if (!Array.isArray(edits) || edits.length === 0) {
          return failure("INVALID_SCHEMA", "definition.edit needs at least one edit.", `operations[${index}].edits`);
        }
        if (used !== undefined && definitionEditsAreStructural(edits)) {
          return failure(
            "LOCKED_SCOPE",
            `Subgraph definition ${previous.id}@${previous.version} is used by ${usageText(used)}; structural edits need a new definition version (only description and port display text may change in place).`,
            `subgraphDefinitions.${previous.id}@${previous.version}`,
          );
        }
        const edited = editSubgraphDefinition(previous, edits as readonly SubgraphDefinitionEdit[], modules, catalog());
        if (!edited.ok) return edited;
        stage.definitions = stage.definitions.map((item, itemIndex) => (
          itemIndex === existingIndex ? clone(edited.value) : item
        ));
        stage.definitionChanges.push(`edit ${previous.id}@${previous.version}`);
        break;
      }
      case "definition.remove": {
        const index = stage.definitions.findIndex((item) => item.id === operation.id && item.version === operation.version);
        if (index < 0) {
          return failure("NOT_FOUND", `Definition ${operation.id}@${operation.version} is not in the catalog.`, `operations[${index}]`);
        }
        stage.definitions = stage.definitions.filter((_item, itemIndex) => itemIndex !== index);
        stage.removedDefinitions.push({ id: operation.id, version: operation.version });
        stage.definitionChanges.push(`remove ${operation.id}@${operation.version}`);
        break;
      }
      case "call.upgrade": {
        const target = stage.definitions.find((item) => item.id === operation.to.id && item.version === operation.to.version);
        if (target === undefined) {
          return failure(
            "NOT_FOUND",
            `call.upgrade needs ${operation.to.id}@${operation.to.version} in the staged catalog; add a definition.put in the same edit.`,
            `operations[${index}].to`,
          );
        }
        const plan = planDefinitionUpgrade(stage.graph, stage.definitions, modules, target, {
          callNodeIds: operation.callNodeIds,
          ...(operation.parameterValues === undefined ? {} : { parameterValues: operation.parameterValues }),
        });
        if (!plan.ok) return plan;
        if (plan.value.impact.affectedCallNodeIds.length === 0) {
          return failure(
            "NOT_FOUND",
            `call.upgrade named no call of an earlier ${operation.to.id} version.`,
            `operations[${index}]`,
          );
        }
        if (plan.value.impact.breaking.length > 0) {
          const first = plan.value.impact.breaking[0]!;
          return failure(first.code, first.message, first.path ?? `operations[${index}]`);
        }
        stage.extraGraphOperations.push(...plan.value.operations);
        stage.definitionChanges.push(`upgrade calls to ${operation.to.id}@${operation.to.version}`);
        break;
      }
      case "asset.put": {
        const asset = operation.asset;
        if (!isRecord(asset) || typeof asset.assetId !== "string" || typeof asset.bytes !== "string") {
          return failure("INVALID_SCHEMA", "asset.put needs a v4 asset object.", `operations[${index}].asset`);
        }
        const existing = stage.assets.find((item) => item.assetId === asset.assetId);
        if (existing !== undefined) {
          if (JSON.stringify(existing) === JSON.stringify(asset)) break;
          return failure(
            "INVALID_GRAPH",
            `Asset ${asset.assetId} already exists with different bytes; content identities cannot be replaced.`,
            `operations[${index}].asset.assetId`,
          );
        }
        stage.assets = [...stage.assets, clone(asset)];
        stage.definitionChanges.push(`asset ${asset.assetId}`);
        break;
      }
      case "asset.remove": {
        const referenced = stage.definitions.some((definition) => (
          ((definition as { samples?: readonly { assetId?: Id }[] }).samples ?? []).some((sample) => sample.assetId === operation.assetId)
        )) || Object.values(stage.metadata.sampleBindings).some((binding) => binding.assetId === operation.assetId);
        if (referenced) {
          return failure(
            "LOCKED_SCOPE",
            `Asset ${operation.assetId} is still referenced by a sample binding or definition slot.`,
            `operations[${index}]`,
          );
        }
        stage.assets = stage.assets.filter((asset) => asset.assetId !== operation.assetId);
        stage.definitionChanges.push(`remove asset ${operation.assetId}`);
        break;
      }
      case "metadata.set": {
        const layout = operation.layout === undefined ? stage.metadata.layout : clone(operation.layout);
        const nodeNames = operation.nodeNames === undefined ? stage.metadata.nodeNames : clone(operation.nodeNames);
        const sampleBindings = operation.sampleBindings === undefined
          ? stage.metadata.sampleBindings
          : clone(operation.sampleBindings);
        const candidateDocument: SubgraphDocument = {
          ...documentOf(stage),
          layout,
          nodeNames,
          sampleBindings,
        };
        const problems = documentMetadataDiagnostics(candidateDocument);
        if (problems.length > 0) {
          const first = problems[0]!;
          return failure(first.code, first.message, first.path);
        }
        stage.metadata = { layout, nodeNames, sampleBindings };
        stage.definitionChanges.push("metadata");
        break;
      }
      default:
        return failure("UNSUPPORTED_CAPABILITY", `Unsupported document operation ${String((raw as { type?: unknown }).type)}.`, `operations[${index}]`);
    }
  }

  // Removed definitions may be referenced by host calls or nested definitions
  // staged in the same edit. Resolve both shapes before publishing anything.
  if (stage.removedDefinitions.length > 0) {
    const usage = definitionUsage(stage.graph, stage.definitions.length === 0
      ? state.definitions
      : [...stage.definitions, ...state.definitions.filter((definition) => (
        !stage.definitions.some((item) => item.id === definition.id && item.version === definition.version)
      ))]);
    for (const removed of stage.removedDefinitions) {
      const used = usage.get(definitionKey(removed.id, removed.version));
      if (used !== undefined) {
        return failure(
          "LOCKED_SCOPE",
          `Definition ${removed.id}@${removed.version} is still used by ${usageText(used)}; remove or upgrade the calls in the same edit before removing the definition.`,
          `subgraphDefinitions.${removed.id}@${removed.version}`,
        );
      }
    }
  }

  // Pass 2: one Core graph command against the staged catalog.
  const graphOperations = [...stage.extraGraphOperations, ...(stage.graphCommand?.operations ?? [])];
  let graphCommit: Extract<EngineEvent, { type: "graph.committed" }> | undefined;
  if (graphOperations.length > 0) {
    const expectedRevision = stage.graph.revision;
    const command: EngineCommand = stage.graphCommand === null
      ? {
        schemaVersion: "0.2.0",
        type: "graph.apply",
        commandId: `doc-${edit.editId}`.slice(0, 128),
        graphId: stage.graph.graphId,
        expectedRevision,
        operations: graphOperations as unknown as EngineCommand["operations"],
      }
      : {
        ...stage.graphCommand,
        operations: graphOperations as unknown as EngineCommand["operations"],
      };
    if (command.graphId !== stage.graph.graphId) {
      return failure("NOT_FOUND", "The graph.apply command targets another graph.", "operations");
    }
    if (command.expectedRevision !== expectedRevision) {
      return failure(
        "REVISION_CONFLICT",
        `The graph.apply command expects revision ${command.expectedRevision}, but the staged graph is at ${expectedRevision}.`,
        "expectedGraphRevision",
      );
    }
    const allModules = modulesWithDefinitions(modules, stage.definitions);
    const core = createAnaeCore(stage.graph, allModules, {
      ...(options.allowNodeLock === undefined ? {} : { allowNodeLock: options.allowNodeLock }),
      ...(options.allowLayerLock === undefined ? {} : { allowLayerLock: options.allowLayerLock }),
    });
    if (!core.ok) return core;
    const applied = core.value.apply(command);
    if (!applied.ok) return applied;
    stage.graph = applied.value as SoundGraph;
    graphCommit = core.value.lastCommit();
  }

  const combined = validateSubgraphDocument(documentOf(stage), modules);
  if (!combined.ok) return combined;
  return { ok: true, value: { stage, graphCommit } };
}

interface StageMaterial {
  readonly graph: SoundGraph;
  readonly definitions: readonly SubgraphDefinition[];
  readonly assets: readonly V4ProjectAsset[];
  readonly metadata: SubgraphProjectMetadata;
  readonly definitionRevision: number;
}

/** Create the in-memory authoring workspace. */
export function createSubgraphWorkspace(
  document: SubgraphDocument,
  options: SubgraphWorkspaceOptions,
): Result<SubgraphWorkspace> {
  const modules = clone(options.modules) as readonly NodeDefinition[];
  const initialValidation = validateSubgraphDocument(document, modules);
  if (!initialValidation.ok) return initialValidation;
  let state: State = {
    graph: clone(document.graph),
    definitions: clone(document.subgraphDefinitions),
    assets: clone(document.assets ?? []),
    metadata: {
      layout: clone(document.layout ?? {}),
      nodeNames: clone(document.nodeNames ?? {}),
      sampleBindings: clone(document.sampleBindings ?? {}),
    },
    definitionLayouts: clone(document.definitionLayouts ?? {}),
    ...(document.definitionFormats === undefined ? {} : { definitionFormats: clone(document.definitionFormats) }),
    definitionRevision: 0,
  };
  let previous: State | null = null;
  const receipts = new Map<string, StoredCommit>();
  const graphReceipts = new Map<string, { signature: string; snapshot: SoundGraph }>();
  // M2-R-14b: after undo the old revisions and request ids must never write
  // again. The revisions advance monotonically, so stale expected revisions
  // conflict; these sets additionally reject a reused id even if the caller
  // guessed the new revisions.
  const voidedEditIds = new Set<string>();
  const voidedCommandIds = new Set<string>();
  const documentCommandIds = new Set<string>();
  const hasVoidedCommand = (edit: Record<string, unknown>): boolean =>
    Array.isArray(edit.operations) && edit.operations.some((operation: unknown) =>
      isRecord(operation) && operation.type === "graph.apply" && isRecord(operation.command)
      && typeof operation.command.commandId === "string" && voidedCommandIds.has(operation.command.commandId));
  let undoSerial = 0;
  let lastGraphCommit: Extract<EngineEvent, { type: "graph.committed" }> | undefined;
  let lastReceipt: SubgraphCommitReceipt | undefined;

  const allModules = (): readonly NodeDefinition[] => modulesWithDefinitions(modules, state.definitions);

  const workspace: SubgraphWorkspace = {
    revision() {
      return currentRevision(state);
    },
    readGraph() {
      return snapshot(state.graph);
    },
    readDocument() {
      return snapshot(documentOf(state));
    },
    definitions() {
      return snapshot(state.definitions);
    },
    assets() {
      return snapshot(state.assets);
    },
    metadata() {
      return snapshot(state.metadata);
    },
    modules() {
      return snapshot(modulesWithDefinitions(modules, state.definitions));
    },
    applyGraph(command) {
      if (isRecord(command)) {
        if (typeof command.commandId !== "string" || command.commandId.length === 0) {
          return failure("INVALID_SCHEMA", "A graph command needs a commandId.");
        }
        if (voidedCommandIds.has(command.commandId)) {
          return failure("INVALID_GRAPH", "This command ID was undone and cannot be replayed; submit a new command.");
        }
        const signature = JSON.stringify(command);
        const receipt = graphReceipts.get(command.commandId);
        if (receipt !== undefined) {
          return receipt.signature === signature
            ? { ok: true, value: snapshot(receipt.snapshot) }
            : failure("INVALID_GRAPH", "The command ID was already used for a different edit.");
        }
        const core = createAnaeCore(state.graph, allModules(), {
          ...(options.allowNodeLock === undefined ? {} : { allowNodeLock: options.allowNodeLock }),
          ...(options.allowLayerLock === undefined ? {} : { allowLayerLock: options.allowLayerLock }),
        });
        if (!core.ok) return core;
        const applied = core.value.apply(command);
        if (!applied.ok) return applied;
        previous = state;
        state = { ...state, graph: applied.value as SoundGraph };
        const commit = core.value.lastCommit();
        if (commit !== undefined) lastGraphCommit = commit;
        graphReceipts.set(command.commandId, { signature, snapshot: applied.value as SoundGraph });
        return { ok: true, value: snapshot(applied.value as SoundGraph) };
      }
      return failure("INVALID_SCHEMA", "A graph command must be an object.");
    },
    lastCommit() {
      return lastGraphCommit === undefined ? undefined : snapshot(lastGraphCommit);
    },
    preflight(edit) {
      if (!isRecord(edit)) return failure("INVALID_SCHEMA", "A document edit must be an object.");
      if (hasVoidedCommand(edit)) return failure("INVALID_GRAPH", "This command ID was undone and cannot be replayed; submit a new command.");
      const editId = typeof edit.editId === "string" ? edit.editId : "";
      if (voidedEditIds.has(editId)) {
        return failure("INVALID_GRAPH", "This edit ID was undone and cannot be replayed; submit a new edit.");
      }
      const signature = signatureOf(edit as SubgraphDocumentEdit);
      const receipt = receipts.get(editId);
      if (receipt !== undefined) {
        return receipt.signature === signature
          ? {
            ok: true,
            value: {
              graph: snapshot(receipt.state.graph),
              definitions: snapshot(receipt.state.definitions),
              revision: currentRevision(receipt.state),
              receipt: snapshot(receipt.receipt),
              diagnostics: [],
            },
          }
          : failure("INVALID_GRAPH", "The edit ID was already used for a different edit.", "editId");
      }
      const staged = stageEdit(state, modules, options, edit as SubgraphDocumentEdit);
      if (!staged.ok) return staged;
      const { stage, graphCommit } = staged.value;
      const nextState: State = {
        graph: stage.graph,
        definitions: stage.definitions,
        assets: stage.assets,
        metadata: stage.metadata,
        definitionLayouts: state.definitionLayouts,
        ...(state.definitionFormats === undefined ? {} : { definitionFormats: state.definitionFormats }),
        definitionRevision: stage.definitionChanges.length > 0 ? stage.definitionRevision + 1 : stage.definitionRevision,
      };
      const receiptValue: SubgraphCommitReceipt = {
        editId: editId as Id,
        revision: currentRevision(nextState),
        graphOperations: graphCommit?.payload.operations ?? [],
        definitionChanges: stage.definitionChanges,
        commandId: graphCommit?.payload.commandId ?? null,
      };
      const result: SubgraphPreflightResult = {
        graph: snapshot(nextState.graph),
        definitions: snapshot(nextState.definitions),
        revision: currentRevision(nextState),
        receipt: snapshot(receiptValue),
        diagnostics: [],
      };
      return { ok: true, value: result };
    },
    commit(edit) {
      if (!isRecord(edit)) return failure("INVALID_SCHEMA", "A document edit must be an object.");
      if (hasVoidedCommand(edit)) return failure("INVALID_GRAPH", "This command ID was undone and cannot be replayed; submit a new command.");
      const editId = typeof edit.editId === "string" ? edit.editId : "";
      if (voidedEditIds.has(editId)) {
        return failure("INVALID_GRAPH", "This edit ID was undone and cannot be replayed; submit a new edit.", "editId");
      }
      const signature = signatureOf(edit as SubgraphDocumentEdit);
      const replay = receipts.get(editId);
      if (replay !== undefined) {
        if (replay.signature !== signature) {
          return failure("INVALID_GRAPH", "The edit ID was already used for a different edit.", "editId");
        }
        return { ok: true, value: snapshot({ ...replay.commit, replayed: true }) };
      }
      const staged = stageEdit(state, modules, options, edit as SubgraphDocumentEdit);
      if (!staged.ok) return staged;
      const { stage, graphCommit } = staged.value;
      const nextState: State = {
        graph: stage.graph,
        definitions: stage.definitions,
        assets: stage.assets,
        metadata: stage.metadata,
        definitionLayouts: state.definitionLayouts,
        ...(state.definitionFormats === undefined ? {} : { definitionFormats: state.definitionFormats }),
        definitionRevision: stage.definitionChanges.length > 0 ? stage.definitionRevision + 1 : stage.definitionRevision,
      };
      const receiptValue: SubgraphCommitReceipt = {
        editId: editId as Id,
        revision: currentRevision(nextState),
        graphOperations: graphCommit?.payload.operations ?? [],
        definitionChanges: stage.definitionChanges,
        commandId: graphCommit?.payload.commandId ?? null,
      };
      const commit: SubgraphCommitResult = {
        graph: snapshot(nextState.graph),
        definitions: snapshot(nextState.definitions),
        revision: currentRevision(nextState),
        receipt: snapshot(receiptValue),
        replayed: false,
      };
      previous = state;
      state = nextState;
      if (graphCommit !== undefined) lastGraphCommit = graphCommit;
      lastReceipt = receiptValue;
      receipts.set(editId, { signature, state: nextState, receipt: receiptValue, commit });
      if (stage.graphCommand !== null) documentCommandIds.add(stage.graphCommand.commandId);
      return { ok: true, value: snapshot(commit) };
    },
    snapshot() {
      const value: SubgraphWorkspaceSnapshot = {
        graph: snapshot(state.graph),
        subgraphDefinitions: snapshot(state.definitions),
        assets: snapshot(state.assets),
        metadata: snapshot(state.metadata),
        definitionLayouts: snapshot(state.definitionLayouts),
        ...(state.definitionFormats === undefined ? {} : { definitionFormats: snapshot(state.definitionFormats) }),
        revision: currentRevision(state),
      };
      return value;
    },
    undo() {
      if (previous === null) return failure("NOT_FOUND", "There is no earlier workspace state to undo.");
      const undoneFrom = currentRevision(state);
      const restored = clone(previous) as State;
      // Revisions are monotonic across undo: the restored content is a new
      // revision, so requests written before the undo cannot commit or replay.
      const nextGraphRevision = Math.max(undoneFrom.graphRevision, restored.graph.revision) + 1;
      const nextDefinitionRevision = Math.max(undoneFrom.definitionRevision, restored.definitionRevision) + 1;
      state = {
        ...restored,
        graph: { ...restored.graph, revision: nextGraphRevision },
        definitionRevision: nextDefinitionRevision,
      };
      previous = null;
      for (const id of receipts.keys()) voidedEditIds.add(id);
      for (const id of graphReceipts.keys()) voidedCommandIds.add(id);
      for (const id of documentCommandIds) voidedCommandIds.add(id);
      documentCommandIds.clear();
      graphReceipts.clear();
      receipts.clear();
      undoSerial += 1;
      lastGraphCommit = undefined;
      const commit: SubgraphCommitResult = {
        graph: snapshot(state.graph),
        definitions: snapshot(state.definitions),
        revision: currentRevision(state),
        receipt: snapshot({
          editId: `undo-${undoSerial}-${undoneFrom.graphRevision}-${undoneFrom.definitionRevision}`,
          revision: currentRevision(state),
          graphOperations: [],
          definitionChanges: [],
          commandId: null,
        }),
        replayed: false,
      };
      lastReceipt = commit.receipt;
      return { ok: true, value: commit };
    },
    lastDocumentCommit() {
      return lastReceipt === undefined ? undefined : snapshot(lastReceipt);
    },
  };
  return { ok: true, value: workspace };
}

/** Convenience: build a workspace from an in-memory v4 project value. */
export function createSubgraphWorkspaceFromProject(
  project: import("./subgraph-types.ts").V4Project, options: SubgraphWorkspaceOptions,
): Result<SubgraphWorkspace> {
  return createSubgraphWorkspace({
    graph: clone(project.graph),
    subgraphDefinitions: clone(project.subgraphDefinitions),
    assets: clone(project.assets),
    layout: clone(project.layout),
    nodeNames: clone(project.nodeNames),
    sampleBindings: clone(project.sampleBindings),
    ...(project.definitionLayouts === undefined ? {} : { definitionLayouts: clone(project.definitionLayouts) }),
    ...(() => {
      const formats = (project as unknown as { readonly definitionFormats?: SubgraphDefinitionFormats }).definitionFormats;
      return formats === undefined ? {} : { definitionFormats: clone(formats) };
    })(),
  }, options);
}
