import type {
  Connection, Endpoint, Envelope, GraphOperation, Id, NodeDefinition, NodeInstance,
  ParameterDefinition, PortDefinition, Result, SoundGraph, Version,
} from "../../contracts/src/index.ts";
import { validateGraphWithOrder } from "./validation.ts";

const subgraphPrefix = "anae.subgraph.";
const parameterTargetKinds = ["parameter", "envelope-start"] as const;

export type SubgraphParameterTargetKind = (typeof parameterTargetKinds)[number];

export interface SubgraphParameterTarget {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly kind?: SubgraphParameterTargetKind;
  readonly scale?: number;
  readonly offset?: number;
}

export interface SubgraphParameterDefinition extends ParameterDefinition {
  readonly targets: readonly SubgraphParameterTarget[];
}

/**
 * A versioned, zero-input source prototype. Its local node and connection IDs
 * are only meaningful inside the definition; expansion prefixes them with the
 * host call ID.
 */
export interface SubgraphDefinition {
  readonly schemaVersion: "0.1.0";
  readonly id: Id;
  readonly version: Version;
  readonly description: string;
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly parameters: readonly SubgraphParameterDefinition[];
  readonly nodes: readonly NodeInstance[];
  readonly connections: readonly Connection[];
  readonly output: Endpoint;
}

export interface SubgraphParameterMapping {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly kind: SubgraphParameterTargetKind;
  readonly value: number;
}

function failure(code: "INVALID_GRAPH" | "UNKNOWN_MODULE" | "UNSUPPORTED_CAPABILITY", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

export function isSubgraphModuleId(id: Id): boolean {
  return id.startsWith(subgraphPrefix);
}

/** Reuse the package's definition validation for the trial authoring UI. */
export function validateSubgraphDefinition(definition: SubgraphDefinition): Result<void> {
  return validateDefinition(definition);
}

function sanitizeIdPart(value: Id, maximum: number): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[^A-Za-z0-9]+/, "");
  return (safe.length === 0 ? "x" : safe).slice(0, maximum);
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

/**
 * One stable mapping for expanded nodes, connections, macro targets and the
 * host output. IDs are legal under the 0.2.0 Schema regex and stay below its
 * 128-character limit even when host call or local IDs are long.
 */
export function subgraphNodeId(instanceId: Id, localNodeId: Id): Id {
  return `sg-${sanitizeIdPart(instanceId, 40)}-${sanitizeIdPart(localNodeId, 40)}-${stableHash(`${instanceId}\u0000${localNodeId}`)}`;
}

export function subgraphConnectionId(instanceId: Id, localConnectionId: Id): Id {
  return `sgc-${sanitizeIdPart(instanceId, 36)}-${sanitizeIdPart(localConnectionId, 36)}-${stableHash(`${instanceId}\u0000${localConnectionId}`)}`;
}

function definitionKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

function cloneNode(node: NodeInstance, id: Id, layerId: Id | undefined): NodeInstance {
  const parameters = Object.fromEntries(Object.entries(node.parameters));
  const envelopes = node.envelopes === undefined
    ? undefined
    : Object.fromEntries(Object.entries(node.envelopes).map(([key, points]) => [
      key,
      points.map(point => ({ timeSeconds: point.timeSeconds, value: point.value })) as unknown as Envelope,
    ]));
  return {
    ...node,
    id,
    ...(layerId === undefined ? {} : { layerId }),
    parameters,
    ...(envelopes === undefined ? {} : { envelopes }),
  };
}

function moduleDefinition(
  definitions: readonly NodeDefinition[], node: NodeInstance,
): NodeDefinition | undefined {
  return definitions.find(definition => definition.id === node.moduleId && definition.version === node.moduleVersion);
}

function validateDefinition(definition: SubgraphDefinition): Result<void> {
  if (definition.inputs.length !== 0) {
    return failure("UNSUPPORTED_CAPABILITY", `Subgraph ${definition.id}@${definition.version} must be a zero-input source.`);
  }
  if (definition.outputs.length !== 1 || definition.outputs[0]!.kind !== "audio") {
    return failure("INVALID_GRAPH", `Subgraph ${definition.id}@${definition.version} needs exactly one audio output.`);
  }
  const localIds = new Set<Id>();
  for (const node of definition.nodes) {
    if (localIds.has(node.id)) {
      return failure("INVALID_GRAPH", `Subgraph ${definition.id}@${definition.version} has duplicate node ${node.id}.`);
    }
    localIds.add(node.id);
    if (isSubgraphModuleId(node.moduleId)) {
      return failure("UNSUPPORTED_CAPABILITY", "Nested subgraphs are outside this prototype.");
    }
  }
  const outputNode = definition.nodes.find(node => node.id === definition.output.nodeId);
  if (outputNode === undefined) {
    return failure("INVALID_GRAPH", `Subgraph output node ${definition.output.nodeId} is missing.`);
  }
  if (definition.output.portId !== definition.outputs[0]!.id) {
    return failure("INVALID_GRAPH", `Subgraph output port ${definition.output.portId} is not the declared output.`);
  }
  for (const connection of definition.connections) {
    if (!localIds.has(connection.from.nodeId) || !localIds.has(connection.to.nodeId)) {
      return failure("INVALID_GRAPH", `Subgraph connection ${connection.id} references a missing local node.`);
    }
  }
  const parameterIds = new Set<Id>();
  for (const parameter of definition.parameters) {
    if (parameterIds.has(parameter.id)) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} is duplicated.`);
    }
    parameterIds.add(parameter.id);
    if (parameter.targets.length === 0) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} has no target.`);
    }
  }
  return { ok: true, value: undefined };
}

/**
 * Map public parameter values onto internal parameters. The mapping is linear:
 * `internal = offset + scale * public`. A target can set a node parameter or
 * the first value of a parameter envelope, so one public control can drive more
 * than one internal parameter.
 */
export interface SubgraphMappingOptions {
  /** Initial expansion fills missing public values; an edit maps only the keys supplied. */
  readonly defaults?: boolean;
}

export function mapSubgraphParameters(
  definition: SubgraphDefinition, instanceId: Id, values: Readonly<Record<Id, number>>,
  definitions: readonly NodeDefinition[], options: SubgraphMappingOptions = {},
): Result<readonly SubgraphParameterMapping[]> {
  const known = new Set(definition.parameters.map(parameter => parameter.id));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) return failure("INVALID_GRAPH", `Unknown subgraph parameter ${key} on ${instanceId}.`);
  }
  const mapped: SubgraphParameterMapping[] = [];
  const seenTargets = new Set<string>();
  for (const parameter of definition.parameters) {
    if (options.defaults === false && !Object.prototype.hasOwnProperty.call(values, parameter.id)) continue;
    const value = values[parameter.id] ?? parameter.default;
    if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} on ${instanceId} is outside its range.`);
    }
    for (const target of parameter.targets) {
      const kind = target.kind ?? "parameter";
      if (!parameterTargetKinds.includes(kind)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} has an unknown kind.`);
      }
      const targetKey = `${target.nodeId}|${target.parameterId}|${kind}`;
      if (seenTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} is mapped twice.`);
      }
      seenTargets.add(targetKey);
      const node = definition.nodes.find(candidate => candidate.id === target.nodeId);
      if (node === undefined) {
        return failure("INVALID_GRAPH", `Subgraph target node ${target.nodeId} is missing.`);
      }
      const module = moduleDefinition(definitions, node);
      if (module === undefined) {
        return failure("UNKNOWN_MODULE", `Target module ${node.moduleId}@${node.moduleVersion} is not registered.`);
      }
      const internal = module.parameters.find(candidate => candidate.id === target.parameterId);
      if (internal === undefined) {
        return failure("INVALID_GRAPH", `Target parameter ${target.nodeId}.${target.parameterId} is not declared.`);
      }
      const mappedValue = (target.offset ?? 0) + (target.scale ?? 1) * value;
      if (!Number.isFinite(mappedValue) || mappedValue < internal.minimum || mappedValue > internal.maximum) {
        return failure("INVALID_GRAPH", `Mapped value for ${target.nodeId}.${target.parameterId} is outside its range.`);
      }
      if (kind === "envelope-start" && node.envelopes?.[target.parameterId] === undefined) {
        return failure("INVALID_GRAPH", `Target envelope ${target.nodeId}.${target.parameterId} is missing.`);
      }
      mapped.push({ nodeId: target.nodeId, parameterId: target.parameterId, kind, value: mappedValue });
    }
  }
  return { ok: true, value: mapped };
}

/** Graph operations for one instance's public parameter values, for batch apply. */
export function subgraphParameterOperations(
  definition: SubgraphDefinition, instanceId: Id, values: Readonly<Record<Id, number>>,
  definitions: readonly NodeDefinition[],
): Result<readonly GraphOperation[]> {
  const allocations = mapSubgraphParameters(definition, instanceId, values, definitions, { defaults: false });
  if (!allocations.ok) return allocations;
  const operations: GraphOperation[] = [];
  for (const mapping of allocations.value) {
    const nodeId = subgraphNodeId(instanceId, mapping.nodeId);
    if (mapping.kind === "parameter") {
      operations.push({ type: "parameter.set", nodeId, parameterId: mapping.parameterId, value: mapping.value });
    } else {
      const source = definition.nodes.find(node => node.id === mapping.nodeId);
      const points = source?.envelopes?.[mapping.parameterId];
      if (points === undefined) return failure("INVALID_GRAPH", `Target envelope ${mapping.nodeId}.${mapping.parameterId} is missing.`);
      const envelopes = points.map((point, index) => ({
        timeSeconds: point.timeSeconds,
        value: index === 0 ? mapping.value : point.value,
      })) as unknown as Envelope;
      operations.push({ type: "envelope.set", nodeId, parameterId: mapping.parameterId, points: envelopes });
    }
  }
  return { ok: true, value: operations };
}

function applyMappings(
  nodes: NodeInstance[], instanceId: Id, mappings: readonly SubgraphParameterMapping[],
): Result<void> {
  for (const mapping of mappings) {
    const index = nodes.findIndex(node => node.id === subgraphNodeId(instanceId, mapping.nodeId));
    if (index < 0) return failure("INVALID_GRAPH", `Expanded target node ${mapping.nodeId} is missing.`);
    const node = nodes[index]!;
    if (mapping.kind === "parameter") {
      nodes[index] = { ...node, parameters: { ...node.parameters, [mapping.parameterId]: mapping.value } };
    } else {
      const points = node.envelopes?.[mapping.parameterId];
      if (points === undefined) return failure("INVALID_GRAPH", `Expanded target envelope ${mapping.parameterId} is missing.`);
      const envelopes = {
        ...node.envelopes,
        [mapping.parameterId]: points.map((point, pointIndex) => ({
          timeSeconds: point.timeSeconds,
          value: pointIndex === 0 ? mapping.value : point.value,
        })) as unknown as Envelope,
      };
      nodes[index] = { ...node, envelopes };
    }
  }
  return { ok: true, value: undefined };
}

/**
 * Expand every versioned subgraph call into plain nodes and connections. Host
 * and definition objects are never mutated; generated node and connection IDs
 * are prefixed by the call ID and are stable across repeated expansion.
 */
export function expandSubgraphs(
  graph: SoundGraph,
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
): Result<SoundGraph> {
  const definitionsByKey = new Map<string, SubgraphDefinition>();
  for (const definition of catalog) {
    const key = definitionKey(definition.id, definition.version);
    if (definitionsByKey.has(key)) return failure("INVALID_GRAPH", `Subgraph definition ${key} is duplicated.`);
    const valid = validateDefinition(definition);
    if (!valid.ok) return valid;
    definitionsByKey.set(key, definition);
  }

  const calls: Array<{ node: NodeInstance; definition: SubgraphDefinition }> = [];
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    const definition = definitionsByKey.get(definitionKey(node.moduleId, node.moduleVersion));
    if (definition === undefined) {
      const sameId = catalog.some(candidate => candidate.id === node.moduleId);
      return failure(
        "UNKNOWN_MODULE",
        sameId
          ? `Subgraph ${node.moduleId}@${node.moduleVersion} is not available.`
          : `Unknown subgraph ${node.moduleId}.`,
      );
    }
    const sampleNode = definition.nodes.find(local => local.moduleId === "anae.sample-player");
    if (sampleNode !== undefined) {
      return failure(
        "INVALID_GRAPH",
        `Subgraph definition ${definition.id}@${definition.version} local node ${sampleNode.id} is an anae.sample-player; call ${node.id} cannot be expanded because the first subgraph scope does not support sample nodes inside a definition.`,
      );
    }
    calls.push({ node, definition });
  }
  if (calls.length === 0) return { ok: true, value: graph };

  const callIds = new Set(calls.map(call => call.node.id));
  const usedNodeIds = new Set(graph.nodes.filter(node => !callIds.has(node.id)).map(node => node.id));
  const usedConnectionIds = new Set(graph.connections.map(connection => connection.id));
  const expandedNodes: NodeInstance[] = graph.nodes.filter(node => !callIds.has(node.id)).map(node => cloneNode(node, node.id, node.layerId));
  const expandedConnections: Connection[] = [];
  const callOutputs = new Map<Id, { nodeId: Id; portId: Id }>();

  for (const call of calls) {
    const { node: hostCall, definition } = call;
    const publicValues = hostCall.parameters;
    const mappings = mapSubgraphParameters(definition, hostCall.id, publicValues, definitions);
    if (!mappings.ok) return mappings;

    const localToExpanded = new Map<Id, Id>();
    for (const localNode of definition.nodes) {
      const expandedId = subgraphNodeId(hostCall.id, localNode.id);
      if (usedNodeIds.has(expandedId)) {
        return failure("INVALID_GRAPH", `Expanded node ${expandedId} collides with another node.`);
      }
      usedNodeIds.add(expandedId);
      localToExpanded.set(localNode.id, expandedId);
      expandedNodes.push(cloneNode(localNode, expandedId, hostCall.layerId ?? localNode.layerId));
    }
    const applied = applyMappings(expandedNodes, hostCall.id, mappings.value);
    if (!applied.ok) return applied;

    for (const localConnection of definition.connections) {
      const connectionId = subgraphConnectionId(hostCall.id, localConnection.id);
      if (usedConnectionIds.has(connectionId)) {
        return failure("INVALID_GRAPH", `Expanded connection ${connectionId} collides with another connection.`);
      }
      usedConnectionIds.add(connectionId);
      expandedConnections.push({
        id: connectionId,
        from: {
          nodeId: localToExpanded.get(localConnection.from.nodeId)!,
          portId: localConnection.from.portId,
        },
        to: {
          nodeId: localToExpanded.get(localConnection.to.nodeId)!,
          portId: localConnection.to.portId,
        },
      });
    }
    const outputNode = localToExpanded.get(definition.output.nodeId);
    if (outputNode === undefined) return failure("INVALID_GRAPH", `Subgraph output node ${definition.output.nodeId} is missing.`);
    callOutputs.set(hostCall.id, { nodeId: outputNode, portId: definition.output.portId });
  }

  for (const connection of graph.connections) {
    if (callIds.has(connection.to.nodeId)) {
      return failure("UNSUPPORTED_CAPABILITY", "Subgraph calls in this prototype have no inputs.");
    }
    if (!callIds.has(connection.from.nodeId)) {
      expandedConnections.push(connection);
      continue;
    }
    const output = callOutputs.get(connection.from.nodeId)!;
    if (connection.from.portId !== output.portId) {
      return failure("INVALID_GRAPH", `Subgraph call ${connection.from.nodeId} has no output port ${connection.from.portId}.`);
    }
    expandedConnections.push({
      ...connection,
      from: { nodeId: output.nodeId, portId: output.portId },
    });
  }

  let expandedOutput = graph.output;
  if (expandedOutput !== null && callIds.has(expandedOutput.nodeId)) {
    const output = callOutputs.get(expandedOutput.nodeId)!;
    if (expandedOutput.portId !== output.portId) {
      return failure("INVALID_GRAPH", `Subgraph call ${expandedOutput.nodeId} has no output port ${expandedOutput.portId}.`);
    }
    expandedOutput = { nodeId: output.nodeId, portId: output.portId };
  }

  const expanded: SoundGraph = {
    ...graph,
    nodes: expandedNodes,
    connections: expandedConnections,
    output: expandedOutput,
  };
  const validation = validateGraphWithOrder(expanded, definitions);
  if (!validation.ok) return validation;
  return { ok: true, value: expanded };
}