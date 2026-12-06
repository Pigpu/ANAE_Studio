import type {
  ChannelPolicy, Connection, ContractError, Endpoint, Envelope, GraphOperation, Id, NodeDefinition,
  NodeInstance, ParameterDefinition, PortDefinition, Result, SoundGraph, Version,
} from "../../contracts/src/index.ts";
import { inputAcceptsAbsentSource } from "./input-capabilities.ts";
import { channelIncompatibility, effectiveInputPorts, validateGraphWithOrder } from "./validation.ts";

const subgraphPrefix = "anae.subgraph.";
const parameterTargetKinds = ["parameter", "envelope-start"] as const;
const portKinds = ["audio", "control", "event"] as const;
const channelPolicies: readonly ChannelPolicy[] = ["mono", "stereo", "input"];

export type SubgraphParameterTargetKind = (typeof parameterTargetKinds)[number];
export type SubgraphPortKind = (typeof portKinds)[number];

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
 * M2-R-07: one external input port. `targets` is the explicit internal mapping;
 * a single external input may feed several internal inputs, which is how a
 * shared microphone or bus is fanned into an encapsulated chain. Port IDs are
 * stable: a display-name edit never changes a connection, because connections
 * address `id`, not `displayName`.
 */
export interface SubgraphInputPort {
  readonly id: Id;
  readonly kind: SubgraphPortKind;
  readonly displayName?: string;
  readonly description?: string;
  /** Missing means default: audio inputs are required, control and event inputs are optional. */
  readonly required?: boolean;
  readonly channels?: ChannelPolicy;
  /** At least one internal input endpoint. */
  readonly targets: readonly Endpoint[];
}

/** M2-R-07: one external output port with a unique internal source endpoint. */
export interface SubgraphOutputPort {
  readonly id: Id;
  readonly kind: SubgraphPortKind;
  readonly displayName?: string;
  readonly description?: string;
  readonly channels?: ChannelPolicy;
  readonly source: Endpoint;
}

/**
 * Current subgraph definition version. Its schemaVersion is independent of the
 * SoundGraph 0.2.0 execution format: SoundGraph stays 0.2.0 while definitions
 * gain the unified multi-port model.
 */
export interface SubgraphDefinitionV2 {
  readonly schemaVersion: "0.2.0";
  readonly id: Id;
  readonly version: Version;
  readonly description: string;
  readonly inputs: readonly SubgraphInputPort[];
  readonly outputs: readonly SubgraphOutputPort[];
  readonly parameters: readonly SubgraphParameterDefinition[];
  readonly nodes: readonly NodeInstance[];
  readonly connections: readonly Connection[];
}

/**
 * Frozen legacy definition: zero external inputs, exactly one audio output and
 * a single internal `output` endpoint. Read-only compatibility baseline; new
 * edits use 0.2.0.
 */
export interface SubgraphDefinitionV1 {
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

export type SubgraphDefinition = SubgraphDefinitionV1 | SubgraphDefinitionV2;

export interface SubgraphParameterMapping {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly kind: SubgraphParameterTargetKind;
  readonly value: number;
}

/** Execution preparation replaces required-but-unconnected inputs with this error. */
export interface ExpandSubgraphOptions {
  /**
   * True (default) for an execution request: every required external input must
   * have a source. False for an authoring/read path, which keeps a temporarily
   * unconnected call loadable but never renders it without saying why.
   */
  readonly requireInputsConnected?: boolean;
}

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

export function isSubgraphModuleId(id: Id): boolean {
  return id.startsWith(subgraphPrefix);
}

/** Default requiredness: an audio input must be driven; control and event inputs are optional. */
export function subgraphInputIsRequired(port: SubgraphInputPort): boolean {
  return port.required ?? port.kind === "audio";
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

/**
 * Stable ID for one expanded copy of a host connection when an external input
 * fans out to several internal inputs. The first copy keeps the host
 * connection ID; every additional copy gets an indexed ID.
 */
export function subgraphInputConnectionId(instanceId: Id, connectionId: Id, index: number): Id {
  return `sgi-${sanitizeIdPart(instanceId, 30)}-${sanitizeIdPart(connectionId, 30)}-${stableHash(`${instanceId}\u0000${connectionId}\u0000${index}`)}`;
}

function definitionKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

/** Adapt the legacy single-output definition to the current port model. */
export function normalizeSubgraphDefinition(definition: SubgraphDefinition): SubgraphDefinitionV2 {
  if (definition.schemaVersion === "0.2.0") return definition;
  const source = definition.output;
  return {
    schemaVersion: "0.2.0",
    id: definition.id,
    version: definition.version,
    description: definition.description,
    inputs: definition.inputs.map(port => ({
      id: port.id,
      kind: port.kind,
      ...(port.channels === undefined ? {} : { channels: port.channels }),
      targets: [],
    })),
    outputs: definition.outputs.map(port => ({
      id: port.id,
      kind: port.kind,
      ...(port.channels === undefined ? {} : { channels: port.channels }),
      source,
    })),
    parameters: definition.parameters,
    nodes: definition.nodes,
    connections: definition.connections,
  };
}

/**
 * The call-site module description for one definition: external ports become
 * the call node's ports and public parameters become its parameters. The host
 * graph is validated against this description before expansion, so a wrong
 * port, a cross-kind link or an out-of-range public value is located at the
 * call node rather than at an internal node that the author cannot see.
 */
export function subgraphCallDefinition(definition: SubgraphDefinition): NodeDefinition {
  const normalized = normalizeSubgraphDefinition(definition);
  const toPort = (port: SubgraphInputPort | SubgraphOutputPort): PortDefinition => ({
    id: port.id,
    kind: port.kind,
    ...(port.channels === undefined ? {} : { channels: port.channels }),
  });
  return {
    id: normalized.id,
    version: normalized.version,
    description: normalized.description,
    inputs: normalized.inputs.map(toPort),
    outputs: normalized.outputs.map(toPort),
    parameters: normalized.parameters.map(parameter => ({
      id: parameter.id,
      description: parameter.description,
      unit: parameter.unit,
      minimum: parameter.minimum,
      maximum: parameter.maximum,
      default: parameter.default,
      // M2-R-08: a public parameter carries automation only when the definition
      // declares it. Host envelopes are mapped onto internal targets at expansion.
      automatable: parameter.automatable,
    })),
  };
}

export function subgraphCallDefinitions(catalog: readonly SubgraphDefinition[]): NodeDefinition[] {
  return catalog.map(subgraphCallDefinition);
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

function isChannelPolicy(value: unknown): value is ChannelPolicy {
  return typeof value === "string" && (channelPolicies as readonly string[]).includes(value);
}

function hasCycle(nodeIds: readonly Id[], connections: readonly Connection[]): boolean {
  const outgoing = new Map<Id, Id[]>(nodeIds.map(id => [id, []]));
  for (const connection of connections) {
    outgoing.get(connection.from.nodeId)?.push(connection.to.nodeId);
  }
  const state = new Map<Id, "visiting" | "done">();
  const visit = (id: Id): boolean => {
    const current = state.get(id);
    if (current === "visiting") return true;
    if (current === "done") return false;
    state.set(id, "visiting");
    for (const next of outgoing.get(id) ?? []) {
      if (visit(next)) return true;
    }
    state.set(id, "done");
    return false;
  };
  return nodeIds.some(id => visit(id));
}

interface PortCatalog {
  input(nodeId: Id, portId: Id): PortDefinition | undefined;
  output(nodeId: Id, portId: Id): PortDefinition | undefined;
}

function portCatalog(
  nodesById: ReadonlyMap<Id, NodeInstance>, definitions: readonly NodeDefinition[],
): PortCatalog {
  const moduleOf = (nodeId: Id): NodeDefinition | undefined => {
    const node = nodesById.get(nodeId);
    return node === undefined ? undefined : moduleDefinition(definitions, node);
  };
  return {
    input(nodeId, portId) { return moduleOf(nodeId)?.inputs.find(port => port.id === portId); },
    output(nodeId, portId) { return moduleOf(nodeId)?.outputs.find(port => port.id === portId); },
  };
}

/**
 * Structural validation shared by the authoring UI, project readers and
 * execution preparation. When the module catalog is supplied, bindings and
 * connections are checked against the real internal ports too; without it only
 * definition-internal references can be checked.
 */
export function validateSubgraphDefinition(
  definition: SubgraphDefinition, definitions?: readonly NodeDefinition[],
): Result<void> {
  const checked = checkDefinition(definition, definitions);
  return checked.ok ? { ok: true, value: undefined } : checked;
}

function checkDefinition(
  definition: SubgraphDefinition, definitions?: readonly NodeDefinition[],
): Result<SubgraphDefinitionV2> {
  if (definition.schemaVersion !== "0.1.0" && definition.schemaVersion !== "0.2.0") {
    return failure("INVALID_SCHEMA", `Subgraph definition schemaVersion ${String((definition as { schemaVersion?: unknown }).schemaVersion)} is not supported.`);
  }
  if (typeof definition.id !== "string" || definition.id.length === 0
    || typeof definition.version !== "string" || definition.version.length === 0) {
    return failure("INVALID_SCHEMA", "A subgraph definition needs an id and a version.");
  }
  const key = definitionKey(definition.id, definition.version);
  if (definition.schemaVersion === "0.1.0") {
    if (definition.inputs.length !== 0) {
      return failure("UNSUPPORTED_CAPABILITY", `Subgraph ${key} must be a zero-input source.`);
    }
    if (definition.outputs.length !== 1 || definition.outputs[0]!.kind !== "audio") {
      return failure("INVALID_GRAPH", `Subgraph ${key} needs exactly one audio output.`);
    }
  }
  const normalized = normalizeSubgraphDefinition(definition);
  if (typeof normalized.description !== "string") {
    return failure("INVALID_SCHEMA", `Subgraph ${key} needs a string description.`);
  }

  const nodeById = new Map<Id, NodeInstance>();
  for (const node of normalized.nodes) {
    if (nodeById.has(node.id)) return failure("INVALID_GRAPH", `Subgraph ${key} has duplicate node ${node.id}.`);
    nodeById.set(node.id, node);
    if (isSubgraphModuleId(node.moduleId)) {
      return failure("UNSUPPORTED_CAPABILITY", "Nested subgraphs are outside this prototype.");
    }
  }
  const catalog = definitions === undefined ? undefined : portCatalog(nodeById, definitions);

  const portIds = new Set<Id>();
  /**
   * M2-R-07a: an internal input takes one source. Two external inputs must not
   * bind the same internal input: that cannot be executed, and reporting it at
   * definition validation names both external ports instead of failing later
   * inside the expanded graph. One external input may still target several
   * distinct internal inputs.
   */
  const inputTargetOwners = new Map<string, Id>();
  for (const port of normalized.inputs) {
    if (typeof port.id !== "string" || port.id.length === 0) {
      return failure("INVALID_SCHEMA", `Subgraph ${key} has an input port without an id.`);
    }
    if (!(portKinds as readonly string[]).includes(port.kind)) {
      return failure("INVALID_SCHEMA", `Subgraph ${key} input ${port.id} has an invalid kind.`);
    }
    if (port.channels !== undefined && (port.kind !== "audio" || !isChannelPolicy(port.channels))) {
      return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} declares a channel policy that is not valid for its kind.`);
    }
    if (portIds.has(port.id)) return failure("INVALID_GRAPH", `Subgraph ${key} has duplicate port ${port.id}.`);
    portIds.add(port.id);
    if (port.targets.length === 0) {
      return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} has no internal target.`);
    }
    const seenTargets = new Set<string>();
    const optionalAudio = port.kind === "audio" && port.required === false;
    for (const target of port.targets) {
      const targetKey = `${target.nodeId}\u0000${target.portId}`;
      if (seenTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} maps target ${target.nodeId}.${target.portId} twice.`);
      }
      seenTargets.add(targetKey);
      const previousOwner = inputTargetOwners.get(targetKey);
      if (previousOwner !== undefined) {
        return failure(
          "INVALID_GRAPH",
          `Subgraph ${key} input ports ${previousOwner} and ${port.id} both target ${target.nodeId}.${target.portId}, which accepts a single source.`,
        );
      }
      inputTargetOwners.set(targetKey, port.id);
      if (!nodeById.has(target.nodeId)) {
        return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} targets missing node ${target.nodeId}.`);
      }
      if (normalized.connections.some(connection => (
        connection.to.nodeId === target.nodeId && connection.to.portId === target.portId
      ))) {
        return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} targets ${target.nodeId}.${target.portId}, which already has an internal connection.`);
      }
      const internal = catalog?.input(target.nodeId, target.portId);
      if (catalog !== undefined && internal === undefined) {
        return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} targets ${target.nodeId}.${target.portId}, which is not an input port.`);
      }
      if (internal !== undefined && internal.kind !== port.kind) {
        return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} is ${port.kind} but target ${target.nodeId}.${target.portId} is ${internal.kind}.`);
      }
      if (internal !== undefined) {
        const channelError = channelIncompatibility(
          { id: port.id, kind: port.kind, ...(port.channels === undefined ? {} : { channels: port.channels }) },
          internal,
        );
        if (channelError !== null) {
          return failure("INVALID_GRAPH", `Subgraph ${key} input ${port.id} is channel-incompatible with target ${target.nodeId}.${target.portId}: ${channelError}.`);
        }
      }
      if (optionalAudio && internal !== undefined && definitions !== undefined) {
        const internalNode = nodeById.get(target.nodeId)!;
        const internalModule = moduleDefinition(definitions, internalNode);
        if (internalModule !== undefined
          && !inputAcceptsAbsentSource(internalModule.id, internalModule.version, target.portId)) {
          return failure(
            "INVALID_GRAPH",
            `Subgraph ${key} input ${port.id} is optional but target ${target.nodeId}.${target.portId} requires a source; make the input required or target an input that accepts an empty slot.`,
          );
        }
      }
    }
  }

  for (const port of normalized.outputs) {
    if (typeof port.id !== "string" || port.id.length === 0) {
      return failure("INVALID_SCHEMA", `Subgraph ${key} has an output port without an id.`);
    }
    if (!(portKinds as readonly string[]).includes(port.kind)) {
      return failure("INVALID_SCHEMA", `Subgraph ${key} output ${port.id} has an invalid kind.`);
    }
    if (port.channels !== undefined && (port.kind !== "audio" || !isChannelPolicy(port.channels))) {
      return failure("INVALID_GRAPH", `Subgraph ${key} output ${port.id} declares a channel policy that is not valid for its kind.`);
    }
    if (portIds.has(port.id)) return failure("INVALID_GRAPH", `Subgraph ${key} has duplicate port ${port.id}.`);
    portIds.add(port.id);
    if (!nodeById.has(port.source.nodeId)) {
      return failure("INVALID_GRAPH", `Subgraph output node ${port.source.nodeId} is missing.`);
    }
    const internal = catalog?.output(port.source.nodeId, port.source.portId);
    if (catalog !== undefined && internal === undefined) {
      return failure("INVALID_GRAPH", `Subgraph ${key} output ${port.id} sources ${port.source.nodeId}.${port.source.portId}, which is not an output port.`);
    }
    if (internal !== undefined && internal.kind !== port.kind) {
      return failure("INVALID_GRAPH", `Subgraph ${key} output ${port.id} is ${port.kind} but source ${port.source.nodeId}.${port.source.portId} is ${internal.kind}.`);
    }
    if (internal !== undefined) {
      const channelError = channelIncompatibility(
        internal,
        { id: port.id, kind: port.kind, ...(port.channels === undefined ? {} : { channels: port.channels }) },
      );
      if (channelError !== null) {
        return failure("INVALID_GRAPH", `Subgraph ${key} output ${port.id} is channel-incompatible with source ${port.source.nodeId}.${port.source.portId}: ${channelError}.`);
      }
    }
  }

  const connectionIds = new Set<Id>();
  const occupiedInputs = new Set<string>();
  for (const connection of normalized.connections) {
    if (connectionIds.has(connection.id)) {
      return failure("INVALID_GRAPH", `Subgraph ${key} has duplicate connection ${connection.id}.`);
    }
    connectionIds.add(connection.id);
    if (!nodeById.has(connection.from.nodeId) || !nodeById.has(connection.to.nodeId)) {
      return failure("INVALID_GRAPH", `Subgraph connection ${connection.id} references a missing local node.`);
    }
    if (catalog !== undefined) {
      const from = catalog.output(connection.from.nodeId, connection.from.portId);
      const to = catalog.input(connection.to.nodeId, connection.to.portId);
      if (from === undefined || to === undefined || from.kind !== to.kind) {
        return failure("INVALID_GRAPH", `Subgraph ${key} connection ${connection.id} is not a same-kind port pair.`);
      }
      const channelError = channelIncompatibility(from, to);
      if (channelError !== null) {
        return failure("INVALID_GRAPH", `Subgraph ${key} connection ${connection.id} is channel-incompatible: ${channelError}.`);
      }
    }
    const inputKey = `${connection.to.nodeId}\u0000${connection.to.portId}`;
    if (occupiedInputs.has(inputKey)) {
      return failure("INVALID_GRAPH", `Input ${connection.to.nodeId}.${connection.to.portId} already has a source.`);
    }
    occupiedInputs.add(inputKey);
  }
  if (hasCycle(normalized.nodes.map(node => node.id), normalized.connections)) {
    return failure("INVALID_GRAPH", `Subgraph ${key} contains a cycle.`);
  }

  const parameterIds = new Set<Id>();
  const publicTargets = new Set<string>();
  for (const parameter of normalized.parameters) {
    if (parameterIds.has(parameter.id)) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} is duplicated.`);
    }
    parameterIds.add(parameter.id);
    if (parameter.targets.length === 0) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} has no target.`);
    }
    const seenTargets = new Set<string>();
    for (const target of parameter.targets) {
      const kind = target.kind ?? "parameter";
      if (!(parameterTargetKinds as readonly string[]).includes(kind)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} has an unknown kind.`);
      }
      const targetKey = `${target.nodeId}\u0000${target.parameterId}\u0000${kind}`;
      if (seenTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} is mapped twice.`);
      }
      seenTargets.add(targetKey);
      if (publicTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} is mapped by more than one public parameter.`);
      }
      publicTargets.add(targetKey);
      const node = nodeById.get(target.nodeId);
      if (node === undefined) {
        return failure("INVALID_GRAPH", `Subgraph target node ${target.nodeId} is missing.`);
      }
      const module = catalog === undefined ? undefined : moduleDefinition(definitions!, node);
      if (module !== undefined && !module.parameters.some(candidate => candidate.id === target.parameterId)) {
        return failure("INVALID_GRAPH", `Target parameter ${target.nodeId}.${target.parameterId} is not declared.`);
      }
    }
  }
  return { ok: true, value: normalized };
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
  const normalized = normalizeSubgraphDefinition(definition);
  const known = new Set(normalized.parameters.map(parameter => parameter.id));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) return failure("INVALID_GRAPH", `Unknown subgraph parameter ${key} on ${instanceId}.`);
  }
  const mapped: SubgraphParameterMapping[] = [];
  const seenTargets = new Set<string>();
  for (const parameter of normalized.parameters) {
    if (options.defaults === false && !Object.prototype.hasOwnProperty.call(values, parameter.id)) continue;
    const value = values[parameter.id] ?? parameter.default;
    if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameter.id} on ${instanceId} is outside its range.`);
    }
    for (const target of parameter.targets) {
      const kind = target.kind ?? "parameter";
      if (!(parameterTargetKinds as readonly string[]).includes(kind)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} has an unknown kind.`);
      }
      const targetKey = `${target.nodeId}|${target.parameterId}|${kind}`;
      if (seenTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} is mapped twice.`);
      }
      seenTargets.add(targetKey);
      const node = normalized.nodes.find(candidate => candidate.id === target.nodeId);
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
  const normalized = normalizeSubgraphDefinition(definition);
  const operations: GraphOperation[] = [];
  for (const mapping of allocations.value) {
    const nodeId = subgraphNodeId(instanceId, mapping.nodeId);
    if (mapping.kind === "parameter") {
      operations.push({ type: "parameter.set", nodeId, parameterId: mapping.parameterId, value: mapping.value });
    } else {
      const source = normalized.nodes.find(node => node.id === mapping.nodeId);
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

/** One host automation curve after it was mapped onto one internal target. */
export interface SubgraphPublicEnvelopeMapping {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly kind: SubgraphParameterTargetKind;
  readonly points: Envelope;
}

/**
 * M2-R-08: map host envelopes written on a call node's public parameters onto
 * the internal targets. The mapping is the same direct/linear one used for
 * values: `internal = offset + scale * public`. A target declared as
 * `envelope-start` only receives the first mapped point so the definition's
 * designed decay stays intact.
 */
export function mapSubgraphPublicEnvelopes(
  definition: SubgraphDefinition, instanceId: Id,
  envelopes: Readonly<Record<Id, Envelope>>, definitions: readonly NodeDefinition[],
): Result<readonly SubgraphPublicEnvelopeMapping[]> {
  const normalized = normalizeSubgraphDefinition(definition);
  const mapped: SubgraphPublicEnvelopeMapping[] = [];
  const seenTargets = new Set<string>();
  for (const [parameterId, points] of Object.entries(envelopes)) {
    const parameter = normalized.parameters.find(candidate => candidate.id === parameterId);
    if (parameter === undefined) {
      return failure("INVALID_GRAPH", `Unknown subgraph parameter envelope ${parameterId} on ${instanceId}.`);
    }
    if (!parameter.automatable) {
      return failure("INVALID_GRAPH", `Subgraph parameter ${parameterId} on ${instanceId} is not automatable.`);
    }
    if (!Array.isArray(points) || points.length === 0) {
      return failure("INVALID_GRAPH", `Subgraph parameter envelope ${parameterId} on ${instanceId} is empty.`);
    }
    let previousTime = -1;
    for (const point of points) {
      if (!Number.isFinite(point.timeSeconds) || point.timeSeconds < 0 || point.timeSeconds <= previousTime
        || !Number.isFinite(point.value) || point.value < parameter.minimum || point.value > parameter.maximum) {
        return failure("INVALID_GRAPH", `Subgraph parameter envelope ${parameterId} on ${instanceId} has an invalid point or is outside its range.`);
      }
      previousTime = point.timeSeconds;
    }
    for (const target of parameter.targets) {
      const kind = target.kind ?? "parameter";
      const targetKey = `${target.nodeId}\u0000${target.parameterId}\u0000${kind}`;
      if (seenTargets.has(targetKey)) {
        return failure("INVALID_GRAPH", `Subgraph target ${target.nodeId}.${target.parameterId} is mapped twice.`);
      }
      seenTargets.add(targetKey);
      const node = normalized.nodes.find(candidate => candidate.id === target.nodeId);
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
      if (kind === "envelope-start" && node.envelopes?.[target.parameterId] === undefined) {
        return failure("INVALID_GRAPH", `Target envelope ${target.nodeId}.${target.parameterId} is missing.`);
      }
      const scale = target.scale ?? 1;
      const offset = target.offset ?? 0;
      const mappedPoints: { timeSeconds: number; value: number }[] = [];
      for (const point of points) {
        const value = offset + scale * point.value;
        if (!Number.isFinite(value) || value < internal.minimum || value > internal.maximum) {
          return failure("INVALID_GRAPH", `Mapped envelope value for ${target.nodeId}.${target.parameterId} is outside its range.`);
        }
        mappedPoints.push({ timeSeconds: point.timeSeconds, value });
      }
      mapped.push({
        nodeId: target.nodeId,
        parameterId: target.parameterId,
        kind,
        points: mappedPoints as unknown as Envelope,
      });
    }
  }
  return { ok: true, value: mapped };
}

function applyPublicEnvelopes(
  nodes: NodeInstance[], instanceId: Id, mappings: readonly SubgraphPublicEnvelopeMapping[],
): Result<void> {
  for (const mapping of mappings) {
    const index = nodes.findIndex(node => node.id === subgraphNodeId(instanceId, mapping.nodeId));
    if (index < 0) return failure("INVALID_GRAPH", `Expanded target node ${mapping.nodeId} is missing.`);
    const node = nodes[index]!;
    if (mapping.kind === "envelope-start") {
      const existing = node.envelopes?.[mapping.parameterId];
      if (existing === undefined) {
        return failure("INVALID_GRAPH", `Expanded target envelope ${mapping.parameterId} is missing.`);
      }
      const first = mapping.points[0]!;
      const updated = existing.map((point, pointIndex) => (
        pointIndex === 0 ? { timeSeconds: point.timeSeconds, value: first.value } : point
      )) as unknown as Envelope;
      nodes[index] = { ...node, envelopes: { ...node.envelopes, [mapping.parameterId]: updated } };
      continue;
    }
    // Instance automation replaces a designed definition envelope for the same
    // internal parameter: the instance value is the more specific instruction.
    nodes[index] = { ...node, envelopes: { ...node.envelopes, [mapping.parameterId]: mapping.points } };
  }
  return { ok: true, value: undefined };
}

interface SubgraphCall {
  readonly node: NodeInstance;
  readonly definition: SubgraphDefinitionV2;
}

/**
 * Expand every versioned subgraph call into plain nodes and connections. Host
 * and definition objects are never mutated; generated node and connection IDs
 * are prefixed by the call ID and are stable across repeated expansion.
 *
 * External connections are rewritten against the definition's explicit port
 * mapping: a connection into `call.<input>` becomes a connection to each
 * internal target, and a connection out of `call.<output>` becomes a connection
 * from the mapped internal source. Timeline events targeting a call are
 * rejected for now: the event boundary belongs to M2-R-11.
 */
export function expandSubgraphs(
  graph: SoundGraph,
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
  options: ExpandSubgraphOptions = {},
): Result<SoundGraph> {
  const requireConnected = options.requireInputsConnected !== false;
  const rawByKey = new Map<string, SubgraphDefinition>();
  for (const raw of catalog) {
    const key = definitionKey(raw.id, raw.version);
    if (rawByKey.has(key)) return failure("INVALID_GRAPH", `Subgraph definition ${key} is duplicated.`);
    rawByKey.set(key, raw);
  }

  // Unknown calls and sample-bearing definitions are reported before the
  // deeper definition validation, so the diagnostic names the call that uses
  // the definition instead of an internal connection.
  const callCache: Array<{ node: NodeInstance; key: string }> = [];
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    const key = definitionKey(node.moduleId, node.moduleVersion);
    const raw = rawByKey.get(key);
    if (raw === undefined) {
      const sameId = catalog.some(candidate => candidate.id === node.moduleId);
      return failure(
        "UNKNOWN_MODULE",
        sameId
          ? `Subgraph ${node.moduleId}@${node.moduleVersion} is not available.`
          : `Unknown subgraph ${node.moduleId}.`,
      );
    }
    const sampleNode = raw.nodes.find(local => local.moduleId === "anae.sample-player");
    if (sampleNode !== undefined) {
      return failure(
        "INVALID_GRAPH",
        `Subgraph definition ${raw.id}@${raw.version} local node ${sampleNode.id} is an anae.sample-player; call ${node.id} cannot be expanded because the first subgraph scope does not support sample nodes inside a definition.`,
      );
    }
    callCache.push({ node, key });
  }

  const definitionsByKey = new Map<string, SubgraphDefinitionV2>();
  for (const raw of catalog) {
    const checked = checkDefinition(raw, definitions);
    if (!checked.ok) return checked;
    const definition = checked.value;
    definitionsByKey.set(definitionKey(definition.id, definition.version), definition);
  }

  const calls: SubgraphCall[] = callCache.map(call => ({
    node: call.node,
    definition: definitionsByKey.get(call.key)!,
  }));
  if (calls.length === 0) return { ok: true, value: graph };

  const callByNodeId = new Map(calls.map(call => [call.node.id, call]));
  const outputKindOf = (endpoint: Endpoint): Result<SubgraphPortKind> => {
    const called = callByNodeId.get(endpoint.nodeId);
    if (called !== undefined) {
      const port = called.definition.outputs.find(candidate => candidate.id === endpoint.portId);
      return port === undefined
        ? failure("INVALID_GRAPH", `Subgraph call ${endpoint.nodeId} has no output port ${endpoint.portId}.`)
        : { ok: true, value: port.kind };
    }
    const node = graph.nodes.find(candidate => candidate.id === endpoint.nodeId);
    const module = node === undefined ? undefined : moduleDefinition(definitions, node);
    const port = module?.outputs.find(candidate => candidate.id === endpoint.portId);
    return port === undefined
      ? failure("INVALID_GRAPH", `Connection endpoint ${endpoint.nodeId}.${endpoint.portId} is not an output port.`)
      : { ok: true, value: port.kind };
  };

  const hostIncoming = new Map<string, Connection[]>();
  for (const connection of graph.connections) {
    const called = callByNodeId.get(connection.to.nodeId);
    if (called === undefined) continue;
    const port = called.definition.inputs.find(candidate => candidate.id === connection.to.portId);
    if (port === undefined) {
      return failure("INVALID_GRAPH", `Subgraph call ${connection.to.nodeId} has no input port ${connection.to.portId}.`);
    }
    const kind = outputKindOf(connection.from);
    if (!kind.ok) return kind;
    if (kind.value !== port.kind) {
      return failure("INVALID_GRAPH", `Invalid connection ${connection.id}: ${connection.from.nodeId}.${connection.from.portId} is ${kind.value} but subgraph input ${connection.to.nodeId}.${connection.to.portId} is ${port.kind}.`);
    }
    const key = `${connection.to.nodeId}\u0000${connection.to.portId}`;
    const list = hostIncoming.get(key);
    if (list !== undefined) {
      return failure("INVALID_GRAPH", `Input ${connection.to.nodeId}.${connection.to.portId} already has a source.`);
    }
    hostIncoming.set(key, [connection]);
    if (port.kind === "event") {
      return failure("UNSUPPORTED_CAPABILITY", `Subgraph call ${connection.to.nodeId} event input ${connection.to.portId} is not executable until M2-R-11.`);
    }
  }

  if (requireConnected) {
    for (const call of calls) {
      for (const port of call.definition.inputs) {
        if (!subgraphInputIsRequired(port)) continue;
        if (hostIncoming.has(`${call.node.id}\u0000${port.id}`)) continue;
        return failure(
          "INVALID_GRAPH",
          `Subgraph call ${call.node.id} input port ${port.id} (${port.kind}) is required but has no source.`,
        );
      }
    }
  }

  for (const event of graph.timeline) {
    const targetNodeId = event.type === "trigger" ? event.target.nodeId : event.nodeId;
    if (!callByNodeId.has(targetNodeId)) continue;
    return failure(
      "UNSUPPORTED_CAPABILITY",
      `Timeline event ${event.id} targets subgraph call ${targetNodeId}; subgraph event and automation boundaries are not executable until M2-R-11.`,
    );
  }

  const callIds = new Set(calls.map(call => call.node.id));
  const usedNodeIds = new Set(graph.nodes.filter(node => !callIds.has(node.id)).map(node => node.id));
  const usedConnectionIds = new Set(graph.connections.map(connection => connection.id));
  const expandedNodes: NodeInstance[] = graph.nodes
    .filter(node => !callIds.has(node.id))
    .map(node => cloneNode(node, node.id, node.layerId));
  const expandedConnections: Connection[] = [];
  const callOutputs = new Map<Id, Map<Id, Endpoint>>();
  const localMaps = new Map<Id, Map<Id, Id>>();
  /** Internal expanded node -> the call and local node it came from (for diagnostics). */
  const expandedOrigins = new Map<Id, { call: SubgraphCall; localNode: NodeInstance }>();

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
      expandedOrigins.set(expandedId, { call, localNode });
      expandedNodes.push(cloneNode(localNode, expandedId, hostCall.layerId ?? localNode.layerId));
    }
    localMaps.set(hostCall.id, localToExpanded);
    const applied = applyMappings(expandedNodes, hostCall.id, mappings.value);
    if (!applied.ok) return applied;
    const hostEnvelopes = hostCall.envelopes ?? {};
    if (Object.keys(hostEnvelopes).length > 0) {
      const mappedEnvelopes = mapSubgraphPublicEnvelopes(definition, hostCall.id, hostEnvelopes, definitions);
      if (!mappedEnvelopes.ok) return mappedEnvelopes;
      const appliedEnvelopes = applyPublicEnvelopes(expandedNodes, hostCall.id, mappedEnvelopes.value);
      if (!appliedEnvelopes.ok) return appliedEnvelopes;
    }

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

    const outputs = new Map<Id, Endpoint>();
    for (const port of definition.outputs) {
      const nodeId = localToExpanded.get(port.source.nodeId);
      if (nodeId === undefined) {
        return failure("INVALID_GRAPH", `Subgraph output node ${port.source.nodeId} is missing.`);
      }
      outputs.set(port.id, { nodeId, portId: port.source.portId });
    }
    callOutputs.set(hostCall.id, outputs);
  }

  const mappedOutput = (call: SubgraphCall, portId: Id): Result<Endpoint> => {
    const endpoint = callOutputs.get(call.node.id)?.get(portId);
    return endpoint === undefined
      ? failure("INVALID_GRAPH", `Subgraph call ${call.node.id} has no output port ${portId}.`)
      : { ok: true, value: endpoint };
  };

  for (const connection of graph.connections) {
    const fromCall = callByNodeId.get(connection.from.nodeId);
    let from = connection.from;
    if (fromCall !== undefined) {
      const mapped = mappedOutput(fromCall, connection.from.portId);
      if (!mapped.ok) return mapped;
      from = mapped.value;
    }
    const toCall = callByNodeId.get(connection.to.nodeId);
    if (toCall === undefined) {
      expandedConnections.push(from === connection.from ? connection : { ...connection, from });
      continue;
    }
    const port = toCall.definition.inputs.find(candidate => candidate.id === connection.to.portId)!;
    const localToExpanded = localMaps.get(toCall.node.id)!;
    for (const [index, target] of port.targets.entries()) {
      const to = { nodeId: localToExpanded.get(target.nodeId)!, portId: target.portId };
      const id = port.targets.length === 1
        ? connection.id
        : subgraphInputConnectionId(toCall.node.id, connection.id, index);
      if (port.targets.length > 1 && usedConnectionIds.has(id)) {
        return failure("INVALID_GRAPH", `Expanded connection ${id} collides with another connection.`);
      }
      expandedConnections.push({ id, from, to });
    }
  }

  let expandedOutput = graph.output;
  if (expandedOutput !== null) {
    const called = callByNodeId.get(expandedOutput.nodeId);
    if (called !== undefined) {
      const mapped = mappedOutput(called, expandedOutput.portId);
      if (!mapped.ok) return mapped;
      expandedOutput = mapped.value;
    }
  }

  // M2-R-07b: execution preparation requires every mixer to have at least one
  // real source among its active lanes. Authoring keeps working (this block is
  // skipped when requireInputsConnected is false), but a render, preview or
  // duration request fails with the subgraph instance and the related external
  // input ports instead of surfacing an internal expanded-node id.
  if (requireConnected) {
    // Only nodes that actually feed the output are executed; a mixer left
    // unconnected elsewhere in the canvas is an authoring state, not a
    // preparation failure.
    const reachable = new Set<Id>();
    if (expandedOutput !== null) {
      const incomingByNode = new Map<Id, Connection[]>();
      for (const connection of expandedConnections) {
        incomingByNode.set(connection.to.nodeId, [...(incomingByNode.get(connection.to.nodeId) ?? []), connection]);
      }
      const pending: Id[] = [expandedOutput.nodeId];
      while (pending.length > 0) {
        const id = pending.pop()!;
        if (reachable.has(id)) continue;
        reachable.add(id);
        for (const connection of incomingByNode.get(id) ?? []) pending.push(connection.from.nodeId);
      }
    }
    for (const expandedNode of expandedNodes) {
      if (!reachable.has(expandedNode.id)) continue;
      if (expandedNode.moduleId !== "anae.mixer" || expandedNode.moduleVersion !== "0.1.0") continue;
      const module = moduleDefinition(definitions, expandedNode);
      if (module === undefined) continue;
      const activePorts = effectiveInputPorts(expandedNode, module);
      if (!activePorts.ok) continue; // the graph validation below reports the bad input count
      const activePortIds = new Set(activePorts.value.map(port => port.id));
      const hasSource = expandedConnections.some(connection => (
        connection.to.nodeId === expandedNode.id && activePortIds.has(connection.to.portId)
      ));
      if (hasSource) continue;
      const origin = expandedOrigins.get(expandedNode.id);
      if (origin !== undefined) {
        const relatedInputs = origin.call.definition.inputs.filter(port => (
          port.targets.some(target => target.nodeId === origin.localNode.id && activePortIds.has(target.portId))
        ));
        const related = relatedInputs.length === 0
          ? "no external input reaches this mixer"
          : `input port(s) ${relatedInputs.map(port => port.id).join(", ")} are unconnected`;
        return failure(
          "INVALID_GRAPH",
          `Subgraph call ${origin.call.node.id} internal mixer ${origin.localNode.id} has no connected audio source; ${related} and the definition has no fixed internal source.`,
        );
      }
      return failure(
        "INVALID_GRAPH",
        `Mixer ${expandedNode.id} has no connected audio source in the prepared graph.`,
      );
    }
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