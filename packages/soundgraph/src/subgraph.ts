import type {
  ChannelPolicy, Connection, ContractError, Endpoint, Envelope, GraphOperation, Id, NodeDefinition,
  NodeInstance, ParameterDefinition, PortDefinition, Result, SoundGraph, TimelineEvent, Version,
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

/**
 * M2-R-13: one internal sample slot of a definition. `localNodeId` names a
 * local `anae.sample-player` node; `assetId` is the content identity (SHA-256
 * of the original bytes, see the editor's sample registry) and is optional so
 * an authoring definition can keep an intentionally unbound slot. No session
 * handle is ever persisted: expansion injects it at execution preparation.
 */
export interface SubgraphSampleBinding {
  readonly localNodeId: Id;
  readonly assetId?: Id;
  readonly name?: string;
}

/**
 * M2-R-13: definitions may carry their own sample dependencies. Schema 0.3.0 is
 * additive over 0.2.0 (same ports, parameters, nodes and connections) plus the
 * optional `samples` array; project wrappers stay at `fileVersion: 4`.
 */
export interface SubgraphDefinitionV3 {
  readonly schemaVersion: "0.3.0";
  readonly id: Id;
  readonly version: Version;
  readonly description: string;
  readonly inputs: readonly SubgraphInputPort[];
  readonly outputs: readonly SubgraphOutputPort[];
  readonly parameters: readonly SubgraphParameterDefinition[];
  readonly nodes: readonly NodeInstance[];
  readonly connections: readonly Connection[];
  readonly samples?: readonly SubgraphSampleBinding[];
}

export type SubgraphDefinition = SubgraphDefinitionV1 | SubgraphDefinitionV2 | SubgraphDefinitionV3;

/**
 * A definition adapted to the current structural shape (never 0.1.0). 0.3.0 is
 * normalized to the 0.2.0 port model while keeping its sample slots, because the
 * only 0.3.0 difference is the additive `samples` array.
 */
export interface NormalizedSubgraphDefinition extends SubgraphDefinitionV2 {
  readonly samples?: readonly SubgraphSampleBinding[];
}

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
  /** M2-R-12: exact-version nesting limits (depth, per-definition and overall node counts). */
  readonly limits?: SubgraphExpansionLimits;
  /**
   * M2-R-13: definition-local sample slot (see `subgraphSampleHandleKey`) to the
   * current session handle. The handle is injected into the expanded node's
   * `sampleId`; it is never persisted.
   */
  readonly sampleHandles?: ReadonlyMap<string, number>;
  /**
   * M2-R-13: true (default) for execution preparation: a sample slot without a
   * resolvable handle is an error. False for authoring/read paths, which keep an
   * unbound sample node so the project can still be opened and edited.
   */
  readonly requireSamplesBound?: boolean;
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

/**
 * M2-R-11: a host timeline event that targets a subgraph event input can map to
 * several internal event inputs. Each target gets a stable event id so repeated
 * expansion and save/reopen keep the same schedule.
 */
export function subgraphTimelineEventId(instanceId: Id, eventId: Id, index: number): Id {
  return `sge-${sanitizeIdPart(instanceId, 30)}-${sanitizeIdPart(eventId, 30)}-${stableHash(`${instanceId}\u0000${eventId}\u0000${index}`)}`;
}

function definitionKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

/**
 * Adapt the legacy single-output definition to the current port model. The
 * 0.3.0 shape differs from 0.2.0 only in the additive `samples` array, so it is
 * normalized to 0.2.0 with the slots kept; the caller decides whether that array
 * is legal for the version it read.
 */
export function normalizeSubgraphDefinition(definition: SubgraphDefinition): NormalizedSubgraphDefinition {
  if (definition.schemaVersion === "0.2.0") return definition;
  if (definition.schemaVersion === "0.3.0") {
    return {
      schemaVersion: "0.2.0",
      id: definition.id,
      version: definition.version,
      description: definition.description,
      inputs: definition.inputs,
      outputs: definition.outputs,
      parameters: definition.parameters,
      nodes: definition.nodes,
      connections: definition.connections,
      ...(definition.samples === undefined ? {} : { samples: definition.samples }),
    };
  }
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

/** M2-R-13: declared internal sample slots; empty for 0.1.0/0.2.0 definitions. */
export function subgraphSampleBindings(
  definition: SubgraphDefinition | NormalizedSubgraphDefinition,
): readonly SubgraphSampleBinding[] {
  return (definition as { samples?: readonly SubgraphSampleBinding[] }).samples ?? [];
}

/**
 * M2-R-13: key of one definition-local sample slot. `definitionId@version`
 * stays exact so a nested instance can never resolve a slot against another
 * version of the same definition.
 */
export function subgraphSampleHandleKey(
  definitionId: Id, definitionVersion: Version, localNodeId: Id,
): string {
  return `${definitionId}@${definitionVersion}\u0000${localNodeId}`;
}

/**
 * Content identities accepted in a definition. The editor computes the SHA-256
 * of the original bytes; when SubtleCrypto is unavailable it falls back to the
 * deterministic `local-…` fingerprint, which must stay loadable too.
 */
const sampleAssetIdPattern = /^(?:[0-9a-f]{64}|local-[0-9a-f]{16,64})$/;

function isSampleAssetId(value: unknown): value is string {
  return typeof value === "string" && sampleAssetIdPattern.test(value);
}

/** M2-R-13: whether a value is a content identity accepted in a sample slot. */
export function isSubgraphSampleAssetId(value: unknown): value is string {
  return isSampleAssetId(value);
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
  catalog?: readonly SubgraphDefinition[],
): Result<void> {
  const checked = checkDefinition(definition, definitions, catalog);
  return checked.ok ? { ok: true, value: undefined } : checked;
}

function checkDefinition(
  definition: SubgraphDefinition, definitions?: readonly NodeDefinition[],
  nestedCatalog?: readonly SubgraphDefinition[],
): Result<NormalizedSubgraphDefinition> {
  if (definition.schemaVersion !== "0.1.0" && definition.schemaVersion !== "0.2.0"
    && definition.schemaVersion !== "0.3.0") {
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
      if (nestedCatalog === undefined) {
        return failure(
          "UNSUPPORTED_CAPABILITY",
          `Subgraph ${key} node ${node.id} is a nested subgraph call; pass the definition catalog to validate nested calls.`,
        );
      }
      const nested = nestedCatalog.find(candidate => candidate.id === node.moduleId && candidate.version === node.moduleVersion);
      if (nested === undefined) {
        const sameId = nestedCatalog.some(candidate => candidate.id === node.moduleId);
        return failure(
          sameId ? "UNKNOWN_MODULE" : "UNKNOWN_MODULE",
          sameId
            ? `Subgraph ${key} node ${node.id} needs ${node.moduleId}@${node.moduleVersion}, but that exact version is not available.`
            : `Subgraph ${key} node ${node.id} references unknown subgraph ${node.moduleId}@${node.moduleVersion}.`,
        );
      }
    }
  }
  const withCalls = nestedCatalog === undefined || definitions === undefined
    ? definitions
    : [...definitions, ...subgraphCallDefinitions(nestedCatalog)];
  const catalog = withCalls === undefined ? undefined : portCatalog(nodeById, withCalls);

  // M2-R-13: internal sample slots. The rules keep a definition self-describing:
  // every sample-player node needs exactly one slot entry, every entry points at
  // a sample-player node, and an asset id is the content identity (or absent for
  // an intentionally unbound slot that execution preparation must reject).
  const declaredSamples = subgraphSampleBindings(normalized);
  if (definition.schemaVersion !== "0.3.0") {
    for (const node of normalized.nodes) {
      // Accept the module version that is registered for now; the slot itself is
      // what this layer validates.
      if (node.moduleId === "anae.sample-player") {
        return failure(
          "INVALID_GRAPH",
          `Subgraph ${key} local node ${node.id} is an anae.sample-player; schemaVersion ${definition.schemaVersion} cannot carry internal sample bindings. Upgrade the definition to schemaVersion 0.3.0 and declare its samples.`,
        );
      }
    }
    if ((definition as { samples?: unknown }).samples !== undefined) {
      return failure(
        "INVALID_SCHEMA",
        `Subgraph ${key} declares samples but schemaVersion is ${definition.schemaVersion}; internal samples require schemaVersion 0.3.0.`,
      );
    }
  } else {
    const sampleNodeIds = new Set<Id>();
    for (const [index, sample] of declaredSamples.entries()) {
      if (typeof sample.localNodeId !== "string" || sample.localNodeId.length === 0) {
        return failure("INVALID_SCHEMA", `Subgraph ${key} samples[${index}].localNodeId is missing.`);
      }
      if (sample.assetId !== undefined && !isSampleAssetId(sample.assetId)) {
        return failure(
          "INVALID_SCHEMA",
          `Subgraph ${key} samples[${index}].assetId is not a content identity (expected a 64-character lowercase SHA-256 or the local- fingerprint).`,
        );
      }
      if (sample.name !== undefined && typeof sample.name !== "string") {
        return failure("INVALID_SCHEMA", `Subgraph ${key} samples[${index}].name is invalid.`);
      }
      if (sampleNodeIds.has(sample.localNodeId)) {
        return failure("INVALID_GRAPH", `Subgraph ${key} declares samples for node ${sample.localNodeId} twice.`);
      }
      sampleNodeIds.add(sample.localNodeId);
      const node = nodeById.get(sample.localNodeId);
      if (node === undefined) {
        return failure("INVALID_GRAPH", `Subgraph ${key} sample entry references missing local node ${sample.localNodeId}.`);
      }
      if (node.moduleId !== "anae.sample-player") {
        return failure("INVALID_GRAPH", `Subgraph ${key} sample entry points at local node ${sample.localNodeId} (${node.moduleId}), which is not an anae.sample-player.`);
      }
    }
    for (const node of normalized.nodes) {
      if (node.moduleId === "anae.sample-player" && !sampleNodeIds.has(node.id)) {
        return failure(
          "INVALID_GRAPH",
          `Subgraph ${key} local sample-player node ${node.id} has no samples entry; declare the slot even when it is intentionally unbound.`,
        );
      }
    }
  }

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
  readonly definition: NormalizedSubgraphDefinition;
}


/** M2-R-12: limits for exact-version nested expansion. */
export interface SubgraphExpansionLimits {
  readonly maxDepth: number;
  readonly maxNodesPerDefinition: number;
  readonly maxExpandedNodes: number;
}

export const defaultSubgraphExpansionLimits: SubgraphExpansionLimits = {
  maxDepth: 8,
  maxNodesPerDefinition: 400,
  maxExpandedNodes: 2000,
};

/**
 * Reverse lookup for an expanded node: which definition version produced it,
 * the instance path (host call id followed by each nested call id) and the
 * original local node id. M2-R-12 uses this to locate diagnostics and query an
 * expanded graph by instance without changing the SoundGraph format.
 */
export interface SubgraphNodeSource {
  readonly expandedNodeId: Id;
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly instancePath: readonly Id[];
  readonly localNodeId: Id;
  /**
   * M2-R-13: present when the expanded node came from a definition-local sample
   * slot. It exposes the declared content identity and, when the expansion was
   * given a handle, the session handle injected into the expanded node. Handles
   * are session data and are never part of the persisted graph.
   */
  readonly sample?: {
    readonly assetId?: Id;
    readonly name?: string;
    readonly handle?: number;
  };
}

export interface SubgraphExpansion {
  readonly graph: SoundGraph;
  readonly sources: readonly SubgraphNodeSource[];
}

interface FlatOrigin {
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly localNodeId: Id;
  readonly instancePath: readonly Id[];
}

interface FlatDefinition {
  readonly definition: NormalizedSubgraphDefinition;
  readonly origins: ReadonlyMap<Id, FlatOrigin>;
  /**
   * M2-R-12a: maximum nested-subgraph depth below this definition (0 for a
   * leaf). The depth limit is checked against the current instance depth plus
   * this height, so a cached subtree cannot bypass the limit just because it
   * was materialised earlier at a shallower path.
   */
  readonly height: number;
}

function flattenResolveFailure(
  key: string, nodeId: Id, what: string,
): ContractError {
  return { code: "INVALID_GRAPH", message: `Subgraph ${key} node ${nodeId} ${what}.` };
}

/**
 * M2-R-12: replace every nested call with its own flattened content, bottom-up,
 * keeping exact id@version resolution. The result is a catalog whose definitions
 * contain only plain nodes, so the existing single-level expansion (port
 * mapping, public parameters, events) can instantiate any depth without a
 * second code path. Node ids inside a flattened definition encode the nested
 * instance path (`call/inner-node`), and `origins` keeps the definition version
 * and original local id for reverse lookup.
 */
function flattenNestedCatalog(
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
  limits: SubgraphExpansionLimits,
): Result<ReadonlyMap<string, FlatDefinition>> {
  const byKey = new Map<string, SubgraphDefinition>();
  for (const raw of catalog) {
    const key = definitionKey(raw.id, raw.version);
    if (byKey.has(key)) return failure("INVALID_GRAPH", `Subgraph definition ${key} is duplicated.`);
    byKey.set(key, raw);
  }
  const flattened = new Map<string, FlatDefinition>();
  const visiting: string[] = [];

  const embedChild = (
    parentKey: string, call: NodeInstance, child: FlatDefinition,
  ): Result<{ nodes: NodeInstance[]; connections: Connection[]; origins: Array<[Id, FlatOrigin]>; samples: SubgraphSampleBinding[]; inputs: Map<Id, Endpoint[]>; outputs: Map<Id, Endpoint> }> => {
    const nodes: NodeInstance[] = [];
    const connections: Connection[] = [];
    const origins: Array<[Id, FlatOrigin]> = [];
    const samples: SubgraphSampleBinding[] = [];
    const inputs = new Map<Id, Endpoint[]>();
    const outputs = new Map<Id, Endpoint>();
    const prefixed = (id: Id) => `${call.id}/${id}`;
    for (const childNode of child.definition.nodes) {
      const flatId = prefixed(childNode.id);
      const origin = child.origins.get(childNode.id);
      if (origin === undefined) return failure("INVALID_GRAPH", `Nested definition ${parentKey} lost origin for node ${childNode.id}.`);
      nodes.push(cloneNode(childNode, flatId, undefined));
      origins.push([flatId, {
        definitionId: origin.definitionId,
        definitionVersion: origin.definitionVersion,
        localNodeId: origin.localNodeId,
        instancePath: [call.id, ...origin.instancePath],
      }]);
    }
    for (const sample of subgraphSampleBindings(child.definition)) {
      samples.push({ ...sample, localNodeId: prefixed(sample.localNodeId) });
    }
    const nodeIndex = new Map<Id, number>(nodes.map((node, index) => [node.id, index]));
    for (const connection of child.definition.connections) {
      connections.push({
        id: prefixed(connection.id),
        from: { nodeId: prefixed(connection.from.nodeId), portId: connection.from.portId },
        to: { nodeId: prefixed(connection.to.nodeId), portId: connection.to.portId },
      });
    }
    for (const port of child.definition.inputs) {
      inputs.set(port.id, port.targets.map(target => ({ nodeId: prefixed(target.nodeId), portId: target.portId })));
    }
    for (const port of child.definition.outputs) {
      outputs.set(port.id, { nodeId: prefixed(port.source.nodeId), portId: port.source.portId });
    }
    // Apply the values written on the nested call node (or each public
    // parameter's default) to the flattened child targets.
    for (const parameter of child.definition.parameters) {
      const value = call.parameters[parameter.id] ?? parameter.default;
      if (!Number.isFinite(value)) {
        return failure("INVALID_GRAPH", `Subgraph ${parentKey} node ${call.id} parameter ${parameter.id} is not finite.`);
      }
      for (const target of parameter.targets) {
        const flatId = prefixed(target.nodeId);
        const index = nodeIndex.get(flatId);
        if (index === undefined) return failure("INVALID_GRAPH", `Subgraph ${parentKey} parameter ${parameter.id} targets missing node ${flatId}.`);
        const flatNode = nodes[index]!;
        const module = moduleDefinition(definitions, flatNode);
        if (module === undefined) return failure("UNKNOWN_MODULE", `Target module ${flatNode.moduleId}@${flatNode.moduleVersion} is not registered.`);
        const targetParameter = module.parameters.find(candidate => candidate.id === target.parameterId);
        if (targetParameter === undefined) return failure("INVALID_GRAPH", `Target parameter ${flatId}.${target.parameterId} is not declared.`);
        const kind = target.kind ?? "parameter";
        const scale = target.scale ?? 1;
        const offset = target.offset ?? 0;
        const internal = offset + scale * value;
        if (!Number.isFinite(internal) || internal < targetParameter.minimum || internal > targetParameter.maximum) {
          return failure("INVALID_GRAPH", `Mapped value for ${flatId}.${target.parameterId} is outside its range.`);
        }
        if (kind === "envelope-start") {
          const existing = flatNode.envelopes?.[target.parameterId];
          if (existing === undefined) return failure("INVALID_GRAPH", `Target envelope ${flatId}.${target.parameterId} is missing.`);
          const updated = existing.map((point, pointIndex) => (
            pointIndex === 0 ? { timeSeconds: point.timeSeconds, value: internal } : point
          )) as unknown as Envelope;
          nodes[index] = { ...flatNode, envelopes: { ...flatNode.envelopes, [target.parameterId]: updated } };
        } else {
          nodes[index] = { ...flatNode, parameters: { ...flatNode.parameters, [target.parameterId]: internal } };
        }
      }
    }
    // Automation written on the nested call node overrides the child's value
    // mapping for the same public parameter.
    for (const [parameterId, points] of Object.entries(call.envelopes ?? {})) {
      const parameter = child.definition.parameters.find(candidate => candidate.id === parameterId);
      if (parameter === undefined) return failure("INVALID_GRAPH", `Subgraph ${parentKey} node ${call.id} has an envelope for unknown parameter ${parameterId}.`);
      let previousTime = -1;
      for (const point of points) {
        if (!Number.isFinite(point.timeSeconds) || point.timeSeconds < 0 || point.timeSeconds <= previousTime
          || !Number.isFinite(point.value) || point.value < parameter.minimum || point.value > parameter.maximum) {
          return failure("INVALID_GRAPH", `Subgraph ${parentKey} node ${call.id} envelope ${parameterId} has an invalid point.`);
        }
        previousTime = point.timeSeconds;
      }
      for (const target of parameter.targets) {
        const flatId = prefixed(target.nodeId);
        const index = nodeIndex.get(flatId);
        if (index === undefined) return failure("INVALID_GRAPH", `Subgraph ${parentKey} envelope ${parameterId} targets missing node ${flatId}.`);
        const flatNode = nodes[index]!;
        const module = moduleDefinition(definitions, flatNode);
        const targetParameter = module?.parameters.find(candidate => candidate.id === target.parameterId);
        if (targetParameter === undefined) return failure("INVALID_GRAPH", `Target parameter ${flatId}.${target.parameterId} is not declared.`);
        const kind = target.kind ?? "parameter";
        const scale = target.scale ?? 1;
        const offset = target.offset ?? 0;
        const mappedPoints = points.map(point => ({ timeSeconds: point.timeSeconds, value: offset + scale * point.value }));
        for (const point of mappedPoints) {
          if (!Number.isFinite(point.value) || point.value < targetParameter.minimum || point.value > targetParameter.maximum) {
            return failure("INVALID_GRAPH", `Mapped envelope value for ${flatId}.${target.parameterId} is outside its range.`);
          }
        }
        if (kind === "envelope-start") {
          const existing = flatNode.envelopes?.[target.parameterId];
          if (existing === undefined) return failure("INVALID_GRAPH", `Target envelope ${flatId}.${target.parameterId} is missing.`);
          const first = mappedPoints[0]!;
          const updated = existing.map((point, pointIndex) => (
            pointIndex === 0 ? { timeSeconds: point.timeSeconds, value: first.value } : point
          )) as unknown as Envelope;
          nodes[index] = { ...flatNode, envelopes: { ...flatNode.envelopes, [target.parameterId]: updated } };
        } else {
          nodes[index] = { ...flatNode, envelopes: { ...flatNode.envelopes, [target.parameterId]: mappedPoints as unknown as Envelope } };
        }
      }
    }
    return { ok: true, value: { nodes, connections, origins, samples, inputs, outputs } };
  };

  const visit = (raw: SubgraphDefinition, depth: number): Result<FlatDefinition> => {
    const key = definitionKey(raw.id, raw.version);
    const cycleStart = visiting.indexOf(key);
    if (cycleStart >= 0) {
      return failure("INVALID_GRAPH", `Recursive subgraph dependency: ${[...visiting.slice(cycleStart), key].join(" -> ")}.`);
    }
    if (depth > limits.maxDepth) {
      return failure("UNSUPPORTED_CAPABILITY", `Subgraph nesting depth exceeds ${limits.maxDepth}: ${[...visiting, key].join(" -> ")}.`);
    }
    const cached = flattened.get(key);
    if (cached !== undefined) {
      // Recheck the whole cached subtree against the depth at this use site.
      if (depth + cached.height > limits.maxDepth) {
        return failure(
          "UNSUPPORTED_CAPABILITY",
          `Subgraph nesting depth exceeds ${limits.maxDepth}: ${[...visiting, key].join(" -> ")} reaches ${depth + cached.height} levels.`,
        );
      }
      return { ok: true, value: cached };
    }
    const checked = checkDefinition(raw, definitions, catalog);
    if (!checked.ok) return checked;
    const normalized = checked.value;
    visiting.push(key);
    const children = new Map<Id, FlatDefinition>();
    for (const node of normalized.nodes) {
      if (!isSubgraphModuleId(node.moduleId)) continue;
      const childRaw = byKey.get(definitionKey(node.moduleId, node.moduleVersion));
      if (childRaw === undefined) {
        visiting.pop();
        const sameId = catalog.some(candidate => candidate.id === node.moduleId);
        return failure(
          "UNKNOWN_MODULE",
          sameId
            ? `Subgraph ${key} node ${node.id} needs ${node.moduleId}@${node.moduleVersion}, but that exact version is not available.`
            : `Subgraph ${key} node ${node.id} references unknown subgraph ${node.moduleId}@${node.moduleVersion}.`,
        );
      }
      const child = visit(childRaw, depth + 1);
      if (!child.ok) { visiting.pop(); return child; }
      children.set(node.id, child.value);
    }

    const nodes: NodeInstance[] = [];
    const connections: Connection[] = [];
    const origins = new Map<Id, FlatOrigin>();
    const samples: SubgraphSampleBinding[] = [];
    const childInputs = new Map<Id, Map<Id, Endpoint[]>>();
    const childOutputs = new Map<Id, Map<Id, Endpoint>>();
    for (const node of normalized.nodes) {
      const child = children.get(node.id);
      if (child === undefined) {
        nodes.push(node);
        origins.set(node.id, {
          definitionId: normalized.id, definitionVersion: normalized.version,
          localNodeId: node.id, instancePath: [],
        });
        const localSample = subgraphSampleBindings(normalized).find(candidate => candidate.localNodeId === node.id);
        if (localSample !== undefined) samples.push({ ...localSample });
        continue;
      }
      const embedded = embedChild(key, node, child);
      if (!embedded.ok) { visiting.pop(); return embedded; }
      nodes.push(...embedded.value.nodes);
      connections.push(...embedded.value.connections);
      samples.push(...embedded.value.samples);
      for (const [id, origin] of embedded.value.origins) origins.set(id, origin);
      childInputs.set(node.id, embedded.value.inputs);
      childOutputs.set(node.id, embedded.value.outputs);
    }

    const resolveOutput = (endpoint: Endpoint, nodeId: Id): Result<Endpoint> => {
      const child = childOutputs.get(endpoint.nodeId);
      if (child === undefined) return { ok: true, value: endpoint };
      const mapped = child.get(endpoint.portId);
      return mapped === undefined
        ? failure("INVALID_GRAPH", `Subgraph ${key} node ${nodeId} uses missing nested output ${endpoint.nodeId}.${endpoint.portId}.`)
        : { ok: true, value: mapped };
    };

    for (const connection of normalized.connections) {
      const from = resolveOutput(connection.from, connection.to.nodeId);
      if (!from.ok) { visiting.pop(); return from; }
      const targets = childInputs.get(connection.to.nodeId)?.get(connection.to.portId);
      if (targets === undefined) {
        connections.push({ ...connection, from: from.value });
        continue;
      }
      for (const [index, to] of targets.entries()) {
        connections.push({
          id: targets.length === 1 ? connection.id : `${connection.id}~${index}`,
          from: from.value,
          to,
        });
      }
    }

    const inputs = normalized.inputs.map(port => ({
      ...port,
      targets: port.targets.flatMap(target => {
        const nested = childInputs.get(target.nodeId)?.get(target.portId);
        return nested === undefined ? [target] : nested;
      }),
    }));

    const outputs: SubgraphOutputPort[] = [];
    for (const port of normalized.outputs) {
      const mapped = resolveOutput(port.source, port.source.nodeId);
      if (!mapped.ok) { visiting.pop(); return mapped; }
      outputs.push({ ...port, source: mapped.value });
    }

    const parameters: SubgraphParameterDefinition[] = [];
    for (const parameter of normalized.parameters) {
      const targets: SubgraphParameterTarget[] = [];
      for (const target of parameter.targets) {
        const child = children.get(target.nodeId);
        if (child === undefined) {
          targets.push(target);
          continue;
        }
        const childParameter = child.definition.parameters.find(candidate => candidate.id === target.parameterId);
        if (childParameter === undefined) {
          visiting.pop();
          return failure("INVALID_GRAPH", `Subgraph ${key} parameter ${parameter.id} targets missing public parameter ${target.nodeId}.${target.parameterId}.`);
        }
        const outerScale = target.scale ?? 1;
        const outerOffset = target.offset ?? 0;
        const outerKind = target.kind ?? "parameter";
        for (const inner of childParameter.targets) {
          const innerScale = inner.scale ?? 1;
          const innerOffset = inner.offset ?? 0;
          const innerKind = inner.kind ?? "parameter";
          const kind = outerKind === "parameter" && innerKind === "parameter" ? "parameter" : "envelope-start";
          targets.push({
            nodeId: `${target.nodeId}/${inner.nodeId}`,
            parameterId: inner.parameterId,
            kind,
            scale: outerScale * innerScale,
            offset: innerOffset + innerScale * outerOffset,
          });
        }
      }
      parameters.push({ ...parameter, targets });
    }

    if (nodes.length > limits.maxNodesPerDefinition) {
      visiting.pop();
      return failure("UNSUPPORTED_CAPABILITY", `Subgraph ${key} expands to ${nodes.length} nodes, above the ${limits.maxNodesPerDefinition} node limit.`);
    }

    const flatDefinition: SubgraphDefinitionV2 | SubgraphDefinitionV3 = samples.length === 0
      ? {
        schemaVersion: "0.2.0",
        id: normalized.id,
        version: normalized.version,
        description: normalized.description,
        inputs,
        outputs,
        parameters,
        nodes,
        connections,
      }
      : {
        schemaVersion: "0.3.0",
        id: normalized.id,
        version: normalized.version,
        description: normalized.description,
        inputs,
        outputs,
        parameters,
        nodes,
        connections,
        samples,
      };
    const height = children.size === 0
      ? 0
      : 1 + Math.max(...[...children.values()].map((child) => child.height));
    if (depth + height > limits.maxDepth) {
      visiting.pop();
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Subgraph nesting depth exceeds ${limits.maxDepth}: ${[...visiting, key].join(" -> ")} reaches ${depth + height} levels.`,
      );
    }
    const flatChecked = checkDefinition(flatDefinition, definitions);
    if (!flatChecked.ok) { visiting.pop(); return flatChecked; }
    const result: FlatDefinition = { definition: flatChecked.value, origins, height };
    flattened.set(key, result);
    visiting.pop();
    return { ok: true, value: result };
  };

  for (const raw of catalog) {
    const result = visit(raw, 0);
    if (!result.ok) return result;
  }
  return { ok: true, value: flattened };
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
function expandSubgraphsCore(
  graph: SoundGraph,
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
  options: ExpandSubgraphOptions = {},
): Result<SubgraphExpansion> {
  const requireConnected = options.requireInputsConnected !== false;
  const rawByKey = new Map<string, SubgraphDefinition>();
  for (const raw of catalog) {
    const key = definitionKey(raw.id, raw.version);
    if (rawByKey.has(key)) return failure("INVALID_GRAPH", `Subgraph definition ${key} is duplicated.`);
    rawByKey.set(key, raw);
  }

  // Sample-bearing definitions are validated by flattenNestedCatalog: their
  // 0.3.0 samples array is checked against the local nodes and lifted into the
  // flattened definition, so expansion can inject session handles below.
  // Legacy definitions (0.1.0/0.2.0) cannot describe the asset dependency, so a
  // call that uses one is rejected with the call and local node named here
  // before the deeper per-definition diagnostic.
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    const raw = rawByKey.get(definitionKey(node.moduleId, node.moduleVersion));
    if (raw === undefined || raw.schemaVersion === "0.3.0") continue;
    const sampleNode = raw.nodes.find(local => local.moduleId === "anae.sample-player");
    if (sampleNode !== undefined) {
      return failure(
        "INVALID_GRAPH",
        `Subgraph definition ${raw.id}@${raw.version} local node ${sampleNode.id} is an anae.sample-player; call ${node.id} uses a definition version that cannot carry internal sample bindings. Upgrade the definition to schemaVersion 0.3.0 and declare its samples.`,
      );
    }
  }

  const limits = options.limits ?? defaultSubgraphExpansionLimits;
  const augmentedDefinitions = [...definitions, ...subgraphCallDefinitions(catalog)];
  const flattenedResult = flattenNestedCatalog(catalog, definitions, limits);
  if (!flattenedResult.ok) return flattenedResult;
  const flattened = flattenedResult.value;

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
    callCache.push({ node, key });
  }

  const definitionsByKey = new Map<string, NormalizedSubgraphDefinition>();
  for (const [key, flat] of flattened) definitionsByKey.set(key, flat.definition);

  const calls: SubgraphCall[] = callCache.map(call => ({
    node: call.node,
    definition: definitionsByKey.get(call.key)!,
  }));
  if (calls.length === 0) return { ok: true, value: { graph, sources: [] } };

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
  const requireSamplesBound = options.requireSamplesBound !== false;
  const sampleHandles = options.sampleHandles;

  for (const call of calls) {
    const { node: hostCall, definition } = call;
    const flat = flattened.get(definitionKey(definition.id, definition.version));
    if (flat === undefined) {
      return failure("INVALID_GRAPH", `Subgraph definition ${definition.id}@${definition.version} was not flattened.`);
    }
    const publicValues = hostCall.parameters;
    const mappings = mapSubgraphParameters(definition, hostCall.id, publicValues, augmentedDefinitions);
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
      let expandedNode = cloneNode(localNode, expandedId, hostCall.layerId ?? localNode.layerId);
      if (localNode.moduleId === "anae.sample-player") {
        const origin = flat.origins.get(localNode.id);
        const binding = subgraphSampleBindings(flat.definition).find(candidate => candidate.localNodeId === localNode.id);
        if (origin === undefined || binding === undefined) {
          return failure(
            "INVALID_GRAPH",
            `Subgraph call ${hostCall.id} internal sample node ${localNode.id} has no declared sample slot; definition ${definition.id}@${definition.version}.`,
          );
        }
        const instancePath = [hostCall.id, ...origin.instancePath].join("/");
        const located = `Subgraph call ${hostCall.id} internal sample node ${localNode.id} (definition ${origin.definitionId}@${origin.definitionVersion}, instance path ${instancePath})`;
        if (binding.assetId === undefined) {
          if (requireSamplesBound) {
            return failure("INVALID_GRAPH", `${located} has no asset binding; declare a samples[].assetId before rendering.`);
          }
        } else {
          const handle = sampleHandles?.get(
            subgraphSampleHandleKey(origin.definitionId, origin.definitionVersion, origin.localNodeId),
          );
          if (handle === undefined) {
            if (requireSamplesBound) {
              return failure(
                "INVALID_GRAPH",
                `${located} needs content ${binding.assetId}, which is not available in this session; embed the asset in the project or import the same bytes first.`,
              );
            }
          } else {
            expandedNode = { ...expandedNode, parameters: { ...expandedNode.parameters, sampleId: handle } };
          }
        }
      }
      expandedNodes.push(expandedNode);
    }
    localMaps.set(hostCall.id, localToExpanded);
    const applied = applyMappings(expandedNodes, hostCall.id, mappings.value);
    if (!applied.ok) return applied;
    const hostEnvelopes = hostCall.envelopes ?? {};
    if (Object.keys(hostEnvelopes).length > 0) {
      const mappedEnvelopes = mapSubgraphPublicEnvelopes(definition, hostCall.id, hostEnvelopes, augmentedDefinitions);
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

  // M2-R-11: timeline events that target a subgraph event input become plain
  // timeline events on the mapped internal event inputs. The host event keeps
  // its time; a port that fans out to several internal inputs produces one
  // event per target in target order, with stable ids. Events targeting audio
  // or control inputs, and parameter automation across the boundary, stay
  // unsupported in this slice.
  const expandedTimeline: TimelineEvent[] = [];
  for (const event of graph.timeline) {
    const targetNodeId = event.type === "trigger" ? event.target.nodeId : event.nodeId;
    const called = callByNodeId.get(targetNodeId);
    if (called === undefined) {
      expandedTimeline.push(event);
      continue;
    }
    if (event.type !== "trigger") {
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Timeline event ${event.id} targets subgraph call ${targetNodeId}; subgraph parameter automation is not executable until M2-R-12.`,
      );
    }
    const port = called.definition.inputs.find(candidate => candidate.id === event.target.portId);
    if (port === undefined) {
      return failure("INVALID_GRAPH", `Timeline event ${event.id} targets subgraph call ${targetNodeId}, which has no input port ${event.target.portId}.`);
    }
    if (port.kind !== "event") {
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Timeline event ${event.id} targets subgraph call ${targetNodeId} input ${event.target.portId} of kind ${port.kind}; timeline triggers can only target event inputs.`,
      );
    }
    const localToExpanded = localMaps.get(called.node.id)!;
    for (const [index, target] of port.targets.entries()) {
      const mappedTarget = { nodeId: localToExpanded.get(target.nodeId)!, portId: target.portId };
      const id = port.targets.length === 1
        ? event.id
        : subgraphTimelineEventId(called.node.id, event.id, index);
      expandedTimeline.push({ ...event, id, target: mappedTarget });
    }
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
    timeline: expandedTimeline,
    output: expandedOutput,
  };
  const validation = validateGraphWithOrder(expanded, definitions);
  if (!validation.ok) return validation;

  const sources: SubgraphNodeSource[] = [];
  for (const call of calls) {
    const flat = flattened.get(definitionKey(call.definition.id, call.definition.version));
    if (flat === undefined) continue;
    for (const node of call.definition.nodes) {
      const origin = flat.origins.get(node.id);
      if (origin === undefined) continue;
      const sampleBinding = node.moduleId === "anae.sample-player"
        ? subgraphSampleBindings(flat.definition).find(candidate => candidate.localNodeId === node.id)
        : undefined;
      const handle = sampleBinding?.assetId === undefined
        ? undefined
        : sampleHandles?.get(subgraphSampleHandleKey(origin.definitionId, origin.definitionVersion, origin.localNodeId));
      sources.push({
        expandedNodeId: subgraphNodeId(call.node.id, node.id),
        definitionId: origin.definitionId,
        definitionVersion: origin.definitionVersion,
        instancePath: [call.node.id, ...origin.instancePath],
        localNodeId: origin.localNodeId,
        ...(sampleBinding === undefined ? {} : {
          sample: {
            ...(sampleBinding.assetId === undefined ? {} : { assetId: sampleBinding.assetId }),
            ...(sampleBinding.name === undefined ? {} : { name: sampleBinding.name }),
            ...(handle === undefined ? {} : { handle }),
          },
        }),
      });
    }
  }
  if (sources.length > limits.maxExpandedNodes) {
    return failure("UNSUPPORTED_CAPABILITY", `Expanded graph has ${sources.length} nodes, above the ${limits.maxExpandedNodes} node limit.`);
  }
  return { ok: true, value: { graph: expanded, sources } };
}

/**
 * Expand every versioned subgraph call into plain nodes and connections (see
 * expandSubgraphsCore) and return the graph only. Kept as the compatibility
 * entry point for callers that do not need instance sources.
 */
export function expandSubgraphs(
  graph: SoundGraph,
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
  options: ExpandSubgraphOptions = {},
): Result<SoundGraph> {
  const expanded = expandSubgraphsCore(graph, catalog, definitions, options);
  return expanded.ok ? { ok: true, value: expanded.value.graph } : expanded;
}

/**
 * M2-R-12: same expansion plus a reverse lookup from every expanded node to its
 * definition version, instance path and original local id.
 */
export function expandSubgraphsWithSources(
  graph: SoundGraph,
  catalog: readonly SubgraphDefinition[],
  definitions: readonly NodeDefinition[],
  options: ExpandSubgraphOptions = {},
): Result<SubgraphExpansion> {
  return expandSubgraphsCore(graph, catalog, definitions, options);
}