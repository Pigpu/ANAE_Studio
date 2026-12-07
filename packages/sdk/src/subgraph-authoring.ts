// M2-R-14 candidate: pure authoring helpers for versioned subgraph
// definitions and call instances.
//
// Composition style: small functions that return ordinary SoundGraph values,
// GraphOperation batches or validated definitions. The stateful transaction
// wrapper lives in subgraph-workspace.ts; nothing here mutates its inputs.
//
// The definition shape, port mapping rules and validation diagnostics are the
// approved M2-R-07/08/11/12/13 ones from packages/soundgraph. This module only
// adds the public authoring verbs (wrap a selection, edit ports/targets/copy a
// definition, plan an explicit version upgrade) on top of them.

import type {
  Connection, Endpoint, GraphOperation, Id, NodeDefinition, NodeInstance, PortDefinition, Result,
  SoundGraph, Version,
} from "../../contracts/src/index.ts";
import {
  isSubgraphModuleId, normalizeSubgraphDefinition, subgraphCallDefinition, subgraphCallDefinitions,
  validateSoundGraph, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphInputPort, type SubgraphOutputPort,
  type SubgraphParameterDefinition, type SubgraphSampleBinding,
} from "../../soundgraph/src/index.ts";
import type {
  CallUpgradeOptions, ProjectDiagnostic, SubgraphDefinitionEdit, SubgraphUpgradePlan, WrapSelectionOptions,
  WrapSelectionResult,
} from "./subgraph-types.ts";

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const definitionPrefix = "anae.subgraph.";
const contentIdPattern = /^(?:[0-9a-f]{64}|local-[0-9a-f]{16,64})$/;

export function moduleKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

export function definitionKey(definition: { readonly id: Id; readonly version: Version }): string {
  return moduleKey(definition.id, definition.version);
}

export function failure(code: ProjectDiagnostic["code"], message: string, path?: string): Result<never> {
  return { ok: false, error: { code, message, ...(path === undefined ? {} : { path }) } };
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableHash(text: string): string {
  let first = 2166136261;
  let second = 2166136261 ^ 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first ^= code;
    first = Math.imul(first, 16777619);
    second ^= code;
    second = Math.imul(second, 2246822519);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

function sanitizeIdPart(value: string, maximum = 40): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[^A-Za-z0-9]+/, "");
  return (safe.length === 0 ? "x" : safe).slice(0, maximum);
}

/** All call-site module descriptions for a definition catalog (exact versions). */
export function definitionCallModules(definitions: readonly SubgraphDefinition[]): NodeDefinition[] {
  return subgraphCallDefinitions(definitions);
}

/** The registered modules plus one call description per exact definition version. */
export function modulesWithDefinitions(
  modules: readonly NodeDefinition[], definitions: readonly SubgraphDefinition[],
): NodeDefinition[] {
  const byKey = new Map<string, NodeDefinition>();
  for (const definition of modules) byKey.set(moduleKey(definition.id, definition.version), definition);
  for (const call of definitionCallModules(definitions)) {
    const key = moduleKey(call.id, call.version);
    if (byKey.has(key)) continue;
    byKey.set(key, call);
  }
  return [...byKey.values()];
}

export function moduleFor(
  modules: readonly NodeDefinition[], id: Id, version: Version,
): NodeDefinition | undefined {
  return modules.find((definition) => definition.id === id && definition.version === version);
}

function endpointKey(endpoint: Endpoint): string {
  return `${endpoint.nodeId}\u0000${endpoint.portId}`;
}

function boundaryPortId(direction: "in" | "out", endpoint: Endpoint): Id {
  return `${direction}-${stableHash(endpointKey(endpoint))}`;
}

/**
 * Canonical material of a definition without its id, used for a deterministic
 * content id when the caller does not choose one. Unknown/extra fields never
 * enter because the input is normalized first and every field is listed.
 */
function definitionMaterial(definition: SubgraphDefinition): string {
  const normalized = normalizeSubgraphDefinition(definition);
  return JSON.stringify({
    schemaVersion: normalized.schemaVersion,
    version: normalized.version,
    description: normalized.description,
    inputs: normalized.inputs.map((port) => ({
      id: port.id,
      kind: port.kind,
      displayName: port.displayName ?? "",
      description: port.description ?? "",
      required: port.required ?? null,
      channels: port.channels ?? null,
      targets: port.targets.map((target) => ({ nodeId: target.nodeId, portId: target.portId })),
    })),
    outputs: normalized.outputs.map((port) => ({
      id: port.id,
      kind: port.kind,
      displayName: port.displayName ?? "",
      description: port.description ?? "",
      channels: port.channels ?? null,
      source: { nodeId: port.source.nodeId, portId: port.source.portId },
    })),
    parameters: normalized.parameters.map((parameter) => ({
      id: parameter.id,
      description: parameter.description,
      unit: parameter.unit,
      minimum: parameter.minimum,
      maximum: parameter.maximum,
      default: parameter.default,
      automatable: parameter.automatable,
      targets: parameter.targets.map((target) => ({
        nodeId: target.nodeId,
        parameterId: target.parameterId,
        kind: target.kind ?? "parameter",
        scale: target.scale ?? 1,
        offset: target.offset ?? 0,
      })),
    })),
    nodes: normalized.nodes.map((node) => ({
      id: node.id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
      parameters: Object.fromEntries(Object.entries(node.parameters).sort(([left], [right]) => (left < right ? -1 : 1))),
      envelopes: node.envelopes === undefined
        ? null
        : Object.fromEntries(Object.entries(node.envelopes).map(([key, points]) => [
          key,
          points.map((point) => ({ timeSeconds: point.timeSeconds, value: point.value })),
        ])),
      locked: node.locked ?? false,
    })),
    connections: normalized.connections.map((connection) => ({
      id: connection.id,
      from: { nodeId: connection.from.nodeId, portId: connection.from.portId },
      to: { nodeId: connection.to.nodeId, portId: connection.to.portId },
    })),
    samples: (normalized.samples ?? []).map((sample) => ({
      localNodeId: sample.localNodeId,
      assetId: sample.assetId ?? null,
      name: sample.name ?? "",
    })),
  });
}

/** Deterministic definition id for a caller that does not choose one. */
export function derivedDefinitionId(definition: SubgraphDefinition): Id {
  return `${definitionPrefix}user-${stableHash(definitionMaterial(definition))}`;
}

/**
 * Auto public controls when the caller does not supply them: the first two
 * automatable finite parameters of the selected nodes, mapped one-to-one. This
 * mirrors the legacy selection wrap while keeping the written definition fully
 * explicit and reviewable.
 */
export function derivePublicParameters(
  nodes: readonly NodeInstance[], modules: readonly NodeDefinition[],
): SubgraphParameterDefinition[] {
  const parameters: SubgraphParameterDefinition[] = [];
  const used = new Set<Id>();
  for (const node of nodes) {
    const module = moduleFor(modules, node.moduleId, node.moduleVersion);
    if (module === undefined) continue;
    for (const parameter of module.parameters) {
      if (!parameter.automatable) continue;
      if (parameter.id === "sampleId" || parameter.id === "inputs") continue;
      if (!Number.isFinite(parameter.minimum) || !Number.isFinite(parameter.maximum)) continue;
      const value = node.parameters[parameter.id] ?? parameter.default;
      if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) continue;
      let id = parameter.id;
      if (used.has(id)) id = `${sanitizeIdPart(node.id, 24)}_${parameter.id}`;
      if (used.has(id)) continue;
      used.add(id);
      parameters.push({
        id,
        description: `${node.id}.${parameter.id}`,
        unit: parameter.unit,
        minimum: parameter.minimum,
        maximum: parameter.maximum,
        default: value,
        automatable: true,
        targets: [{ nodeId: node.id, parameterId: parameter.id, kind: "parameter", offset: 0, scale: 1 }],
      });
      if (parameters.length >= 2) return parameters;
    }
  }
  return parameters;
}

interface BoundaryGroup {
  readonly endpoint: Endpoint;
  readonly targets: Endpoint[];
  readonly kind: "audio" | "control" | "event";
  readonly channels?: "mono" | "stereo" | "input";
}

function boundaryKind(
  node: NodeInstance | undefined, allModules: readonly NodeDefinition[], endpoint: Endpoint,
): BoundaryGroup {
  const module = node === undefined ? undefined : moduleFor(allModules, node.moduleId, node.moduleVersion);
  const port = module?.outputs.find((item) => item.id === endpoint.portId);
  if (port === undefined) return { endpoint, targets: [], kind: "audio" };
  return {
    endpoint,
    targets: [],
    kind: port.kind,
    ...(port.channels === undefined ? {} : { channels: port.channels }),
  };
}

/**
 * Wrap a graph selection into a reusable exact-version definition and (by
 * default) rewrite the host graph so the selection becomes one call node.
 *
 * Boundary rules reuse the approved port model: every external source endpoint
 * feeding the selection becomes one input port whose `targets` are the internal
 * input endpoints it fed; every selected output endpoint leaving the selection
 * (or feeding `graph.output`) becomes one output port with that internal
 * source. Timeline events that target selected nodes are rejected instead of
 * being silently dropped.
 */
export function wrapSelection(
  graph: SoundGraph,
  selectedIds: readonly Id[],
  modules: readonly NodeDefinition[],
  options: WrapSelectionOptions,
): Result<WrapSelectionResult> {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
    return failure("INVALID_GRAPH", "Wrap needs a non-empty node selection.");
  }
  if (typeof options.version !== "string" || options.version.length === 0) {
    return failure("INVALID_SCHEMA", "Wrap needs a definition version.");
  }
  const selected = new Set<Id>();
  for (const id of selectedIds) {
    if (typeof id !== "string" || id.length === 0) return failure("INVALID_GRAPH", "Selection contains an invalid node id.");
    if (selected.has(id)) return failure("INVALID_GRAPH", `Selection repeats node ${id}.`);
    selected.add(id);
  }

  const oldDefinitions = options.definitions ?? [];
  const allModules = modulesWithDefinitions(modules, oldDefinitions);
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const layerIds = new Set<Id>();
  const internalNodes: NodeInstance[] = [];
  const sampleNodes: NodeInstance[] = [];
  let selectedLayerId: Id | undefined;
  for (const id of selected) {
    const node = nodeById.get(id);
    if (node === undefined) return failure("INVALID_GRAPH", `Selected node ${id} is not in the graph.`, `graph.nodes.${id}`);
    if (node.locked === true) {
      return failure(
        "LOCKED_SCOPE",
        `Selected node ${id} is locked; unlock it before wrapping so the lock scope is not silently changed.`,
        `graph.nodes.${id}.locked`,
      );
    }
    const module = moduleFor(allModules, node.moduleId, node.moduleVersion);
    if (module === undefined) {
      return failure("UNKNOWN_MODULE", `Selected node ${id} uses unregistered module ${node.moduleId}@${node.moduleVersion}.`, `graph.nodes.${id}`);
    }
    if (node.moduleId === "anae.sample-player") sampleNodes.push(node);
    if (node.layerId !== undefined) {
      layerIds.add(node.layerId);
      selectedLayerId ??= node.layerId;
    }
    const { layerId: _discardedLayer, ...rest } = clone(node);
    internalNodes.push(rest);
  }
  if (layerIds.size > 1) {
    return failure("INVALID_GRAPH", "The selection spans several sound layers; a definition keeps one internal layer set.");
  }

  const schemaVersion = options.schemaVersion
    ?? (sampleNodes.length > 0 ? "0.3.0" as const : "0.2.0" as const);
  if (sampleNodes.length > 0 && schemaVersion !== "0.3.0") {
    return failure("INVALID_GRAPH", "A selection with sample players needs definition schemaVersion 0.3.0.");
  }
  const samples: SubgraphSampleBinding[] = [];
  for (const node of sampleNodes) {
    const assetId = options.sampleBindings?.[node.id];
    if (assetId === undefined) {
      return failure(
        "INVALID_GRAPH",
        `Selected sample player ${node.id} has no content asset id; pass sampleBindings.${node.id} so the definition can carry its material.`,
        `sampleBindings.${node.id}`,
      );
    }
    if (!contentIdPattern.test(assetId)) {
      return failure("INVALID_SCHEMA", `sampleBindings.${node.id} is not a content identity.`, `sampleBindings.${node.id}`);
    }
    samples.push({ localNodeId: node.id, assetId });
  }

  const incomingGroups = new Map<string, BoundaryGroup>();
  const outgoingGroups = new Map<string, BoundaryGroup>();
  const internalConnections: Connection[] = [];
  for (const connection of graph.connections) {
    const fromSelected = selected.has(connection.from.nodeId);
    const toSelected = selected.has(connection.to.nodeId);
    if (fromSelected && toSelected) {
      internalConnections.push(clone(connection));
      continue;
    }
    if (toSelected) {
      const key = endpointKey(connection.from);
      const base = incomingGroups.get(key) ?? boundaryKind(nodeById.get(connection.from.nodeId), allModules, connection.from);
      base.targets.push(connection.to);
      incomingGroups.set(key, base);
      continue;
    }
    if (fromSelected) {
      const key = endpointKey(connection.from);
      const base = outgoingGroups.get(key) ?? boundaryKind(nodeById.get(connection.from.nodeId), allModules, connection.from);
      base.targets.push(connection.to);
      outgoingGroups.set(key, base);
    }
  }
  if (graph.output !== null && selected.has(graph.output.nodeId)) {
    const key = endpointKey(graph.output);
    if (!outgoingGroups.has(key)) {
      outgoingGroups.set(key, boundaryKind(nodeById.get(graph.output.nodeId), allModules, graph.output));
    }
  }

  const inputs: SubgraphInputPort[] = [...incomingGroups.values()].map((group) => ({
    id: boundaryPortId("in", group.endpoint),
    kind: group.kind,
    displayName: `${group.endpoint.nodeId}.${group.endpoint.portId}`,
    ...(group.kind === "audio" ? {} : { required: false }),
    ...(group.channels === undefined ? {} : { channels: group.channels }),
    targets: group.targets.map((target) => ({ nodeId: target.nodeId, portId: target.portId })),
  }));
  const outputs: SubgraphOutputPort[] = [...outgoingGroups.values()].map((group) => ({
    id: boundaryPortId("out", group.endpoint),
    kind: group.kind,
    displayName: `${group.endpoint.nodeId}.${group.endpoint.portId}`,
    ...(group.channels === undefined ? {} : { channels: group.channels }),
    source: { nodeId: group.endpoint.nodeId, portId: group.endpoint.portId },
  }));

  const description = options.description ?? `Wrapped from ${internalNodes.length} node${internalNodes.length === 1 ? "" : "s"}`;
  const parameters = options.parameters ?? derivePublicParameters(internalNodes, allModules);
  const body = {
    schemaVersion,
    version: options.version,
    description,
    inputs,
    outputs,
    parameters,
    nodes: internalNodes,
    connections: internalConnections,
    ...(samples.length === 0 ? {} : { samples }),
  };
  const explicitId = options.id?.trim() ?? "";
  const id = explicitId.length > 0 ? explicitId : derivedDefinitionId({ ...body, id: "", schemaVersion } as unknown as SubgraphDefinition);
  if (!idPattern.test(id) || !isSubgraphModuleId(id)) {
    return failure("INVALID_SCHEMA", `Definition id ${id} is not an anae.subgraph.* identifier.`, "id");
  }
  const definition = { ...body, id } as unknown as SubgraphDefinition;
  if (oldDefinitions.some((item) => item.id === id && item.version === options.version)) {
    return failure(
      "INVALID_GRAPH",
      `Subgraph definition ${id}@${options.version} already exists; copy it to a new version instead of replacing it.`,
      "subgraphDefinitions",
    );
  }
  for (const event of graph.timeline) {
    const target = event.type === "trigger" ? event.target : { nodeId: event.nodeId, portId: "" };
    if (selected.has(target.nodeId)) {
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Timeline event ${event.id} targets selected node ${target.nodeId}; keep timeline events in the host graph or remove them before wrapping.`,
        `graph.timeline.${event.id}`,
      );
    }
  }
  const validation = validateSubgraphDefinition(definition, allModules, [...oldDefinitions, definition]);
  if (!validation.ok) return validation;

  const callLayerId = options.callLayerId ?? selectedLayerId;
  const requestedCallId = options.callNodeId?.trim() ?? "";
  const callNodeId = (requestedCallId.length > 0
    ? requestedCallId
    : `call-${stableHash(`${id}@${options.version}`)}`) as Id;
  if (!idPattern.test(callNodeId)) {
    return failure("INVALID_SCHEMA", `Call node id ${callNodeId} is not a legal identifier.`, "callNodeId");
  }
  if (nodeById.has(callNodeId) && !selected.has(callNodeId)) {
    return failure("INVALID_GRAPH", `Call node id ${callNodeId} already exists in the graph.`, `graph.nodes.${callNodeId}`);
  }
  const callNode: NodeInstance = {
    id: callNodeId,
    moduleId: id,
    moduleVersion: options.version,
    ...(callLayerId === undefined ? {} : { layerId: callLayerId }),
    parameters: Object.fromEntries(parameters.map((parameter) => [parameter.id, parameter.default])),
  };

  const inputPortBySource = new Map<string, Id>();
  for (const [index, group] of [...incomingGroups.values()].entries()) {
    inputPortBySource.set(endpointKey(group.endpoint), inputs[index]!.id);
  }
  const outputPortBySource = new Map<string, Id>();
  for (const [index, group] of [...outgoingGroups.values()].entries()) {
    outputPortBySource.set(endpointKey(group.endpoint), outputs[index]!.id);
  }
  const rewrittenConnections: Connection[] = [];
  const usedConnectionIds = new Set<Id>();
  const connectedInputSources = new Set<string>();
  for (const connection of graph.connections) {
    const fromSelected = selected.has(connection.from.nodeId);
    const toSelected = selected.has(connection.to.nodeId);
    if (fromSelected && toSelected) continue;
    if (fromSelected) {
      const portId = outputPortBySource.get(endpointKey(connection.from));
      if (portId === undefined) continue;
      rewrittenConnections.push({
        id: connection.id,
        from: { nodeId: callNodeId, portId },
        to: clone(connection.to),
      });
      usedConnectionIds.add(connection.id);
      continue;
    }
    if (toSelected) {
      const sourceKey = endpointKey(connection.from);
      const portId = inputPortBySource.get(sourceKey);
      if (portId === undefined) continue;
      if (connectedInputSources.has(sourceKey)) continue;
      connectedInputSources.add(sourceKey);
      rewrittenConnections.push({
        id: connection.id,
        from: clone(connection.from),
        to: { nodeId: callNodeId, portId },
      });
      usedConnectionIds.add(connection.id);
      continue;
    }
    rewrittenConnections.push(clone(connection));
    usedConnectionIds.add(connection.id);
  }

  let rewrittenOutput = graph.output;
  if (graph.output !== null && selected.has(graph.output.nodeId)) {
    const portId = outputPortBySource.get(endpointKey(graph.output));
    if (portId === undefined) {
      return failure("INVALID_GRAPH", "The host output endpoint could not be mapped to a definition output port.", "graph.output");
    }
    rewrittenOutput = { nodeId: callNodeId, portId };
  }

  const hostGraph: SoundGraph = {
    ...graph,
    nodes: [...graph.nodes.filter((node) => !selected.has(node.id)), callNode],
    connections: rewrittenConnections,
    output: rewrittenOutput,
  };
  const hostValidation = validateSoundGraph(
    hostGraph, modulesWithDefinitions(modules, [...oldDefinitions, definition]),
  );
  if (!hostValidation.ok) return hostValidation;

  const operations: GraphOperation[] = [];
  const removedConnectionIds = new Set<Id>();
  for (const connection of graph.connections) {
    if (!selected.has(connection.from.nodeId) && !selected.has(connection.to.nodeId)) continue;
    if (removedConnectionIds.has(connection.id)) continue;
    operations.push({ type: "connection.remove", connectionId: connection.id });
    removedConnectionIds.add(connection.id);
  }
  for (const id of selected) operations.push({ type: "node.remove", nodeId: id });
  operations.push({ type: "node.add", node: clone(callNode) });
  const addedConnectionIds = new Set<Id>();
  for (const connection of rewrittenConnections) {
    if (addedConnectionIds.has(connection.id) || !removedConnectionIds.has(connection.id)) continue;
    operations.push({ type: "connection.add", connection: clone(connection) });
    addedConnectionIds.add(connection.id);
  }
  if (JSON.stringify(rewrittenOutput) !== JSON.stringify(graph.output)) {
    operations.push({ type: "output.set", output: rewrittenOutput });
  }
  void usedConnectionIds;

  const rewrite = options.rewriteHost !== false;
  return {
    ok: true,
    value: {
      definition: clone(definition),
      hostGraph: rewrite ? clone(hostGraph) : clone(graph),
      callNodeId,
      operations: rewrite ? operations : [],
    },
  };
}

/** Whether one edit only changes presentation metadata and may keep a version. */
export function isMetadataDefinitionEdit(edit: SubgraphDefinitionEdit): boolean {
  return edit.type === "description.set" || edit.type === "port.displayName.set"
    || edit.type === "port.description.set";
}

/** True when the edit changes execution-relevant definition content. */
export function definitionEditsAreStructural(edits: readonly SubgraphDefinitionEdit[]): boolean {
  return edits.some((edit) => !isMetadataDefinitionEdit(edit));
}

interface EditableDefinition {
  schemaVersion: string;
  id: Id;
  version: Version;
  description: string;
  inputs: SubgraphInputPort[];
  outputs: SubgraphOutputPort[];
  parameters: SubgraphParameterDefinition[];
  nodes: NodeInstance[];
  connections: Connection[];
  samples?: SubgraphSampleBinding[];
}

function requirePort(
  definition: EditableDefinition, direction: "input" | "output", portId: Id,
): SubgraphInputPort | SubgraphOutputPort | undefined {
  return direction === "input"
    ? definition.inputs.find((port) => port.id === portId)
    : definition.outputs.find((port) => port.id === portId);
}

/**
 * Apply declaration edits to one definition. Validation runs against the
 * registered modules and the nested definition catalog when supplied, so a
 * broken internal target is reported at the edit rather than at render time.
 */
export function editSubgraphDefinition(
  definition: SubgraphDefinition,
  edits: readonly SubgraphDefinitionEdit[],
  modules?: readonly NodeDefinition[],
  catalog?: readonly SubgraphDefinition[],
): Result<SubgraphDefinition> {
  let source = definition;
  if (definition.schemaVersion === "0.1.0") {
    // Presentation text that the frozen 0.1.0 file shape can carry may be
    // edited in place: the v4 writer merges the description back into the raw
    // 0.1.0 object (M2-R-14c). Port display text and structural fields are not
    // representable in 0.1.0, so they still require an explicit new version.
    if (!edits.every((edit) => edit.type === "description.set")) {
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Subgraph definition ${definitionKey(definition)} is the frozen 0.1.0 shape; only description text may be edited in place (port display text or structure need an explicit 0.2.0 version).`,
      );
    }
    source = normalizeSubgraphDefinition(definition) as SubgraphDefinition;
  }
  if (edits.length === 0) return failure("INVALID_GRAPH", "A definition edit needs at least one operation.");
  const draft = clone(source) as unknown as EditableDefinition;
  for (const edit of edits) {
    switch (edit.type) {
      case "description.set":
        draft.description = edit.description;
        break;
      case "port.displayName.set": {
        const port = requirePort(draft, edit.direction, edit.portId);
        if (port === undefined) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no ${edit.direction} port ${edit.portId}.`);
        }
        if (edit.direction === "input") {
          draft.inputs = draft.inputs.map((item) => {
            if (item.id !== edit.portId) return item;
            const updated: SubgraphInputPort = { ...item };
            if (edit.displayName === undefined) delete (updated as { displayName?: string }).displayName;
            else (updated as { displayName?: string }).displayName = edit.displayName;
            return updated;
          });
        } else {
          draft.outputs = draft.outputs.map((item) => {
            if (item.id !== edit.portId) return item;
            const updated: SubgraphOutputPort = { ...item };
            if (edit.displayName === undefined) delete (updated as { displayName?: string }).displayName;
            else (updated as { displayName?: string }).displayName = edit.displayName;
            return updated;
          });
        }
        break;
      }
      case "port.description.set": {
        const port = requirePort(draft, edit.direction, edit.portId);
        if (port === undefined) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no ${edit.direction} port ${edit.portId}.`);
        }
        if (edit.direction === "input") {
          draft.inputs = draft.inputs.map((item) => {
            if (item.id !== edit.portId) return item;
            const updated: SubgraphInputPort = { ...item };
            if (edit.description === undefined) delete (updated as { description?: string }).description;
            else (updated as { description?: string }).description = edit.description;
            return updated;
          });
        } else {
          draft.outputs = draft.outputs.map((item) => {
            if (item.id !== edit.portId) return item;
            const updated: SubgraphOutputPort = { ...item };
            if (edit.description === undefined) delete (updated as { description?: string }).description;
            else (updated as { description?: string }).description = edit.description;
            return updated;
          });
        }
        break;
      }
      case "port.required.set": {
        const port = draft.inputs.find((item) => item.id === edit.portId);
        if (port === undefined) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no input port ${edit.portId}.`);
        }
        if (port.kind !== "audio" && edit.required) {
          return failure(
            "INVALID_GRAPH",
            `Definition ${definitionKey(definition)} input ${edit.portId} is ${port.kind}; only audio inputs can be required.`,
          );
        }
        draft.inputs = draft.inputs.map((item) => (
          item.id === edit.portId ? { ...item, required: edit.required } : item
        ));
        break;
      }
      case "input.targets.set": {
        const port = draft.inputs.find((item) => item.id === edit.portId);
        if (port === undefined) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no input port ${edit.portId}.`);
        }
        draft.inputs = draft.inputs.map((item) => (
          item.id === edit.portId
            ? { ...item, targets: edit.targets.map((target) => ({ nodeId: target.nodeId, portId: target.portId })) }
            : item
        ));
        break;
      }
      case "output.source.set": {
        const port = draft.outputs.find((item) => item.id === edit.portId);
        if (port === undefined) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no output port ${edit.portId}.`);
        }
        draft.outputs = draft.outputs.map((item) => (
          item.id === edit.portId
            ? { ...item, source: { nodeId: edit.source.nodeId, portId: edit.source.portId } }
            : item
        ));
        break;
      }
      case "port.add": {
        if (draft.inputs.some((port) => port.id === edit.port.id) || draft.outputs.some((port) => port.id === edit.port.id)) {
          return failure("INVALID_GRAPH", `Port ${edit.port.id} already exists in ${definitionKey(definition)}.`);
        }
        if (edit.direction === "input") draft.inputs = [...draft.inputs, clone(edit.port)];
        else draft.outputs = [...draft.outputs, clone(edit.port)];
        break;
      }
      case "port.remove": {
        const exists = edit.direction === "input"
          ? draft.inputs.some((port) => port.id === edit.portId)
          : draft.outputs.some((port) => port.id === edit.portId);
        if (!exists) {
          return failure(
            "NOT_FOUND",
            `Definition ${definitionKey(definition)} has no ${edit.direction} port ${edit.portId}.`,
            `subgraphDefinitions.${definitionKey(definition)}.${edit.direction}s.${edit.portId}`,
          );
        }
        if (edit.direction === "input") draft.inputs = draft.inputs.filter((port) => port.id !== edit.portId);
        else draft.outputs = draft.outputs.filter((port) => port.id !== edit.portId);
        break;
      }
      case "parameter.add": {
        if (draft.parameters.some((parameter) => parameter.id === edit.parameter.id)) {
          return failure("INVALID_GRAPH", `Public parameter ${edit.parameter.id} already exists in ${definitionKey(definition)}.`);
        }
        draft.parameters = [...draft.parameters, clone(edit.parameter)];
        break;
      }
      case "parameter.update": {
        if (!draft.parameters.some((parameter) => parameter.id === edit.parameter.id)) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no public parameter ${edit.parameter.id}.`);
        }
        draft.parameters = draft.parameters.map((parameter) => (
          parameter.id === edit.parameter.id ? clone(edit.parameter) : parameter
        ));
        break;
      }
      case "parameter.remove": {
        if (!draft.parameters.some((parameter) => parameter.id === edit.parameterId)) {
          return failure("NOT_FOUND", `Definition ${definitionKey(definition)} has no public parameter ${edit.parameterId}.`);
        }
        draft.parameters = draft.parameters.filter((parameter) => parameter.id !== edit.parameterId);
        break;
      }
      case "sample.set": {
        if (draft.schemaVersion !== "0.3.0") {
          return failure("INVALID_SCHEMA", `Definition ${definitionKey(definition)} needs schemaVersion 0.3.0 for internal samples.`);
        }
        const existing = draft.samples ?? [];
        draft.samples = existing.some((sample) => sample.localNodeId === edit.sample.localNodeId)
          ? existing.map((sample) => (sample.localNodeId === edit.sample.localNodeId ? clone(edit.sample) : sample))
          : [...existing, clone(edit.sample)];
        break;
      }
      case "sample.remove": {
        const remaining = (draft.samples ?? []).filter((sample) => sample.localNodeId !== edit.localNodeId);
        if (remaining.length === 0) delete draft.samples;
        else draft.samples = remaining;
        break;
      }
      default:
        return failure("UNSUPPORTED_CAPABILITY", `Unsupported definition edit ${String((edit as { type?: unknown }).type)}.`);
    }
  }
  const edited = draft as unknown as SubgraphDefinition;
  const allModules = modules === undefined ? undefined : modulesWithDefinitions(modules, catalog ?? []);
  const validation = validateSubgraphDefinition(edited, allModules, catalog === undefined ? undefined : [...catalog]);
  return validation.ok ? { ok: true, value: clone(edited) } : validation;
}

/** Copy a definition under a new identity; the body (and samples) is preserved. */
export function copySubgraphDefinition(
  definition: SubgraphDefinition,
  options: { readonly id?: Id; readonly version: Version; readonly description?: string },
): Result<SubgraphDefinition> {
  if (typeof options.version !== "string" || options.version.length === 0) {
    return failure("INVALID_SCHEMA", "A copied definition needs a version.");
  }
  const id = options.id?.trim() ?? definition.id;
  if (!idPattern.test(id) || !isSubgraphModuleId(id)) {
    return failure("INVALID_SCHEMA", `Copied definition id ${id} is not an anae.subgraph.* identifier.`);
  }
  if (id === definition.id && options.version === definition.version) {
    return failure("INVALID_GRAPH", `Copying ${definitionKey(definition)} would keep the same exact identity.`);
  }
  const copy = {
    ...clone(definition),
    id,
    version: options.version,
    ...(options.description === undefined ? {} : { description: options.description }),
  } as SubgraphDefinition;
  const validation = validateSubgraphDefinition(copy);
  return validation.ok ? { ok: true, value: copy } : validation;
}

interface PortLike {
  readonly id: Id;
  readonly kind: "audio" | "control" | "event";
}

function portDelta(from: { readonly inputs: readonly PortLike[]; readonly outputs: readonly PortLike[] },
  to: { readonly inputs: readonly PortLike[]; readonly outputs: readonly PortLike[] }): string[] {
  const problems: string[] = [];
  for (const port of from.inputs) {
    const next = to.inputs.find((item) => item.id === port.id);
    if (next === undefined) problems.push(`input port ${port.id} was removed`);
    else if (next.kind !== port.kind) problems.push(`input port ${port.id} changed kind ${port.kind} -> ${next.kind}`);
  }
  for (const port of from.outputs) {
    const next = to.outputs.find((item) => item.id === port.id);
    if (next === undefined) problems.push(`output port ${port.id} was removed`);
    else if (next.kind !== port.kind) problems.push(`output port ${port.id} changed kind ${port.kind} -> ${next.kind}`);
  }
  return problems;
}

function upgradeCallOperations(
  graph: SoundGraph,
  next: ReturnType<typeof normalizeSubgraphDefinition>,
  affected: readonly NodeInstance[],
  options: CallUpgradeOptions,
): Result<readonly GraphOperation[]> {
  const affectedIds = new Set(affected.map((node) => node.id));
  const operations: GraphOperation[] = [];
  const removedConnections = new Set<Id>();
  for (const connection of graph.connections) {
    if (!affectedIds.has(connection.from.nodeId) && !affectedIds.has(connection.to.nodeId)) continue;
    if (removedConnections.has(connection.id)) continue;
    operations.push({ type: "connection.remove", connectionId: connection.id });
    removedConnections.add(connection.id);
  }
  const removedEvents = new Set<Id>();
  for (const event of graph.timeline) {
    const target = event.type === "trigger" ? event.target.nodeId : event.nodeId;
    if (!affectedIds.has(target) || removedEvents.has(event.id)) continue;
    operations.push({ type: "timeline.remove", eventId: event.id });
    removedEvents.add(event.id);
  }
  for (const call of affected) operations.push({ type: "node.remove", nodeId: call.id });
  for (const call of affected) {
    const overrides = options.parameterValues?.[call.id];
    const parameters: Record<Id, number> = {};
    for (const parameter of next.parameters) {
      parameters[parameter.id] = overrides?.[parameter.id] ?? call.parameters[parameter.id] ?? parameter.default;
    }
    const envelopes = call.envelopes === undefined
      ? undefined
      : Object.fromEntries(Object.entries(call.envelopes).filter(([key]) => (
        next.parameters.some((parameter) => parameter.id === key)
      )));
    operations.push({
      type: "node.add",
      node: {
        id: call.id,
        moduleId: next.id,
        moduleVersion: next.version,
        ...(call.layerId === undefined ? {} : { layerId: call.layerId }),
        parameters,
        ...(envelopes === undefined || Object.keys(envelopes).length === 0 ? {} : { envelopes }),
        ...(call.locked === true ? { locked: true } : {}),
      },
    });
  }
  for (const connection of graph.connections) {
    if (!removedConnections.has(connection.id)) continue;
    if (affectedIds.has(connection.from.nodeId) && !next.outputs.some((port) => port.id === connection.from.portId)) continue;
    if (affectedIds.has(connection.to.nodeId) && !next.inputs.some((port) => port.id === connection.to.portId)) continue;
    operations.push({ type: "connection.add", connection: clone(connection) });
  }
  for (const event of graph.timeline) {
    if (!removedEvents.has(event.id)) continue;
    operations.push({ type: "timeline.add", event: clone(event) });
  }
  // Removing a call node clears the host output when it pointed at the call;
  // an explicit upgrade keeps the same output through the new version.
  if (graph.output !== null && affectedIds.has(graph.output.nodeId)) {
    operations.push({ type: "output.set", output: clone(graph.output) });
  }
  return { ok: true, value: operations };
}

/**
 * Answer "what would changing this definition version do to existing calls?"
 * Existing instances are never rewritten implicitly: the result names every
 * affected call, lists breaking diagnostics, and only then returns explicit
 * graph operations that a caller can commit.
 */
export function planDefinitionUpgrade(
  graph: SoundGraph,
  definitions: readonly SubgraphDefinition[],
  modules: readonly NodeDefinition[],
  toDefinition: SubgraphDefinition,
  options: CallUpgradeOptions = {},
): Result<SubgraphUpgradePlan> {
  const next = normalizeSubgraphDefinition(toDefinition);
  const fromVersion = options.fromVersion
    ?? [...new Set(definitions
      .filter((definition) => definition.id === next.id && definition.version !== next.version)
      .map((definition) => definition.version))].sort()
      .at(-1);
  if (fromVersion === undefined) {
    return failure(
      "NOT_FOUND",
      `No earlier definition version of ${next.id} exists; there is no instance to upgrade.`,
      "subgraphDefinitions",
    );
  }
  const fromDefinition = definitions.find((definition) => definition.id === next.id && definition.version === fromVersion);
  if (fromDefinition === undefined) {
    return failure("NOT_FOUND", `Definition ${next.id}@${fromVersion} is not in the catalog.`, "subgraphDefinitions");
  }
  const from = normalizeSubgraphDefinition(fromDefinition);
  const callNodeIds = options.callNodeIds;
  const affected = graph.nodes.filter((node) => (
    node.moduleId === next.id && node.moduleVersion === fromVersion
    && (callNodeIds === undefined || callNodeIds.includes(node.id))
  ));
  const breaking: ProjectDiagnostic[] = [];
  const warnings: ProjectDiagnostic[] = [];
  if (affected.length === 0) {
    for (const problem of portDelta(from, next)) {
      warnings.push({
        code: "INVALID_GRAPH",
        message: `Definition ${next.id}@${next.version} is not connection-compatible with @${fromVersion}: ${problem}.`,
        path: `subgraphDefinitions.${next.id}@${next.version}`,
      });
    }
  } else {
    for (const problem of portDelta(from, next)) {
      breaking.push({
        code: "INVALID_GRAPH",
        message: `Definition ${next.id}@${next.version} is not connection-compatible with @${fromVersion}: ${problem}.`,
        path: `subgraphDefinitions.${next.id}@${next.version}`,
      });
    }
  }
  const nextParameterIds = new Set(next.parameters.map((parameter) => parameter.id));
  for (const call of affected) {
    if (call.locked === true) {
      breaking.push({
        code: "LOCKED_SCOPE",
        message: `Call ${call.id} is locked; unlock it before switching its definition version.`,
        path: `graph.nodes.${call.id}.locked`,
      });
    }
    for (const key of Object.keys(call.parameters)) {
      if (!nextParameterIds.has(key)) {
        breaking.push({
          code: "INVALID_GRAPH",
          message: `Call ${call.id} stores public parameter ${key}, which ${next.id}@${next.version} no longer declares.`,
          path: `graph.nodes.${call.id}.parameters.${key}`,
        });
      }
    }
    for (const key of Object.keys(call.envelopes ?? {})) {
      if (!nextParameterIds.has(key)) {
        breaking.push({
          code: "INVALID_GRAPH",
          message: `Call ${call.id} automates public parameter ${key}, which ${next.id}@${next.version} no longer declares.`,
          path: `graph.nodes.${call.id}.envelopes.${key}`,
        });
      }
    }
    const overrides = options.parameterValues?.[call.id];
    for (const parameter of next.parameters) {
      const value = overrides?.[parameter.id] ?? call.parameters[parameter.id] ?? parameter.default;
      if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
        breaking.push({
          code: "INVALID_GRAPH",
          message: `Call ${call.id} public parameter ${parameter.id} value ${String(value)} is outside the new range ${parameter.minimum}–${parameter.maximum}.`,
          path: `graph.nodes.${call.id}.parameters.${parameter.id}`,
        });
      }
    }
    const previousInputs = new Set(from.inputs.map((port) => port.id));
    for (const port of next.inputs) {
      if (port.required === false || previousInputs.has(port.id)) continue;
      const connected = graph.connections.some((connection) => (
        connection.to.nodeId === call.id && connection.to.portId === port.id
      ));
      if (!connected) {
        warnings.push({
          code: "INVALID_GRAPH",
          message: `Call ${call.id} has no connection to the newly required input ${port.id}; execution preparation will reject it.`,
          path: `graph.nodes.${call.id}`,
        });
      }
    }
  }
  const to = { id: next.id, version: next.version } as const;
  const fromRef = { id: next.id, version: fromVersion } as const;
  if (breaking.length > 0) {
    return {
      ok: true,
      value: {
        impact: {
          from: fromRef, to,
          affectedCallNodeIds: affected.map((node) => node.id),
          breaking, warnings, operations: [],
        },
        operations: [],
      },
    };
  }
  const operations = upgradeCallOperations(graph, next, affected, options);
  if (!operations.ok) return operations;
  void modules;
  return {
    ok: true,
    value: {
      impact: {
        from: fromRef, to,
        affectedCallNodeIds: affected.map((node) => node.id),
        breaking: [], warnings, operations: operations.value,
      },
      operations: operations.value,
    },
  };
}

/** One call node for a definition, with its public parameter defaults. */
export function subgraphCallNode(
  definition: SubgraphDefinition,
  options: {
    readonly id: Id;
    readonly layerId?: Id;
    readonly parameters?: Readonly<Record<Id, number>>;
    readonly envelopes?: NodeInstance["envelopes"];
    readonly locked?: boolean;
  },
): Result<NodeInstance> {
  if (!idPattern.test(options.id)) return failure("INVALID_SCHEMA", `Call node id ${options.id} is not a legal identifier.`);
  const normalized = normalizeSubgraphDefinition(definition);
  const parameters: Record<Id, number> = {};
  for (const key of Object.keys(options.parameters ?? {})) {
    if (!normalized.parameters.some((parameter) => parameter.id === key)) {
      return failure("INVALID_GRAPH", `Call ${options.id} sets unknown public parameter ${key}.`, `call.parameters.${key}`);
    }
  }
  for (const parameter of normalized.parameters) {
    const value = options.parameters?.[parameter.id] ?? parameter.default;
    if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
      return failure(
        "INVALID_GRAPH",
        `Call ${options.id} public parameter ${parameter.id} value ${String(value)} is outside its range.`,
        `call.parameters.${parameter.id}`,
      );
    }
    parameters[parameter.id] = value;
  }
  return {
    ok: true,
    value: {
      id: options.id,
      moduleId: normalized.id,
      moduleVersion: normalized.version,
      ...(options.layerId === undefined ? {} : { layerId: options.layerId }),
      parameters,
      ...(options.envelopes === undefined ? {} : { envelopes: clone(options.envelopes) }),
      ...(options.locked === true ? { locked: true } : {}),
    },
  };
}

/** A definition call module description for one exact version. */
export function callDefinition(definition: SubgraphDefinition): NodeDefinition {
  return subgraphCallDefinition(definition);
}

export type { PortDefinition };