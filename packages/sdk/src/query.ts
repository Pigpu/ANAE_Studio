// M2-R-04c candidate public queries, extended by M2-R-08 for subgraph control
// and public-parameter routes.
//
// Two read-only surfaces over data the caller already holds:
//   * createGraphQuery(graph, definitions, options)   structure, control links,
//                                                     public parameters, paths
//   * queryModuleBehavior(records, ...)               module behaviour, scoped
//
// Every returned value is a deep clone that is also deeply frozen, so a caller
// can never mutate the graph, the module catalog or a behaviour record through
// a query result. Nothing is cached between calls.

import type {
  ExecutionCapabilities, GraphQueryControlLink, GraphQueryControlTargetRoute, GraphQueryLayer, GraphQueryNode,
  GraphQueryOutputs, GraphQueryPublicParameter, GraphQueryPublicParameterTarget, GraphQuerySubgraphRoute,
  Id, MeasurementScope, ModuleBehavior, ModuleBehaviorQuery, NodeDefinition, RunMode, SoundGraph,
  Version,
} from "../../contracts/src/index.ts";
import { normalizeSubgraphDefinition, type SubgraphDefinition, type SubgraphDefinitionV2 } from "../../soundgraph/src/index.ts";
import { builtinModuleBehaviors } from "./module-behaviors.ts";

/** Which parameter a control input modulates, per module. Verified entries only. */
export const controlTargets: Readonly<Record<Id, Readonly<Record<Id, readonly Id[]>>>> = Object.freeze({
  "anae.gain": Object.freeze({ modulationIn: Object.freeze(["gain"]) }),
});

/** M2-R-08 candidate: the optional subgraph catalog needed to look inside calls. */
export interface GraphQueryOptions {
  /**
   * Definitions referenced by subgraph calls in the graph. Without it the
   * query can still answer everything about plain nodes; call ports and
   * internal control/public-parameter targets are reported as unknown.
   */
  readonly subgraphCatalog?: readonly SubgraphDefinition[];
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

type MeasuredEvidence = Extract<import("../../contracts/src/index.ts").BehaviorEvidence, { kind: "measured" }>;
const isMeasured = (item: import("../../contracts/src/index.ts").BehaviorEvidence): item is MeasuredEvidence =>
  item.kind === "measured";

export interface GraphQueryConditions {
  readonly mode?: RunMode;
  readonly sampleRateHz?: number;
  readonly channels?: 1 | 2;
  /**
   * M2-R-09a: execution path id (`legacy` / `plan`). A measurement on another
   * path never satisfies the query; absent means "any measured path".
   */
  readonly path?: Id;
}

export interface GraphQuery {
  readonly graphId: Id;
  readonly revision: number;
  readonly seed: number;
  layers(): readonly GraphQueryLayer[];
  nodesInLayer(layerId: Id): readonly Id[];
  layerOf(nodeId: Id): GraphQueryLayer | null;
  node(nodeId: Id): GraphQueryNode | null;
  connection(connectionId: Id): { id: Id; from: { nodeId: Id; portId: Id }; to: { nodeId: Id; portId: Id } } | null;
  controlSources(): readonly GraphQueryControlLink[];
  controlTargets(nodeId: Id): readonly GraphQueryControlLink[];
  pathToOutput(nodeId: Id): readonly Id[] | null;
  outputs(): GraphQueryOutputs;
  /** M2-R-08: public parameters of every subgraph call, with mapped internal values. */
  publicParameters(): readonly GraphQueryPublicParameter[];
}

function definitionKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

export function createGraphQuery(
  graph: SoundGraph,
  definitions: readonly NodeDefinition[],
  options: GraphQueryOptions = {},
): GraphQuery {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const layerById = new Map(graph.layers.map((layer) => [layer.id, layer]));
  const connectionById = new Map(graph.connections.map((connection) => [connection.id, connection]));
  const definitionOf = (node: { moduleId: Id; moduleVersion: Version }) =>
    definitions.find((item) => item.id === node.moduleId && item.version === node.moduleVersion);
  const callDefinitions = new Map<string, SubgraphDefinitionV2>();
  for (const raw of options.subgraphCatalog ?? []) {
    const normalized = normalizeSubgraphDefinition(raw);
    callDefinitions.set(definitionKey(normalized.id, normalized.version), normalized);
  }
  const callDefinitionOf = (node: { moduleId: Id; moduleVersion: Version } | undefined) =>
    node === undefined ? undefined : callDefinitions.get(definitionKey(node.moduleId, node.moduleVersion));
  const incoming = new Map<Id, typeof graph.connections[number][]>();
  const outgoing = new Map<Id, typeof graph.connections[number][]>();
  for (const connection of graph.connections) {
    incoming.set(connection.to.nodeId, [...(incoming.get(connection.to.nodeId) ?? []), connection]);
    outgoing.set(connection.from.nodeId, [...(outgoing.get(connection.from.nodeId) ?? []), connection]);
  }

  function portKind(nodeId: Id, portId: Id, direction: "in" | "out") {
    const node = nodeById.get(nodeId);
    if (node === undefined) return undefined;
    const call = callDefinitionOf(node);
    if (call !== undefined) {
      const ports = direction === "in" ? call.inputs : call.outputs;
      return ports.find((port) => port.id === portId)?.kind;
    }
    const definition = definitionOf(node);
    const ports = direction === "in" ? definition?.inputs : definition?.outputs;
    return ports?.find((port) => port.id === portId)?.kind;
  }

  /**
   * M2-R-08a: every internal control target an external input reaches, each with
   * its own local node, local port and the parameter IDs that port modulates.
   * Two internal gains both modulate "gain"; keeping a per-target route is what
   * makes gainB visible instead of collapsing to one shared parameter name.
   */
  function internalControlTargets(
    call: SubgraphDefinitionV2, portId: Id, callNodeId: Id,
  ): { parameterIds: Id[]; routes: GraphQueryControlTargetRoute[] } | undefined {
    const port = call.inputs.find((candidate) => candidate.id === portId);
    if (port === undefined) return undefined;
    const routes: GraphQueryControlTargetRoute[] = [];
    const parameterIds: Id[] = [];
    for (const target of port.targets) {
      const internalNode = call.nodes.find((candidate) => candidate.id === target.nodeId);
      const module = internalNode === undefined ? undefined : definitionOf(internalNode);
      const targetParameterIds = module === undefined ? [] : [...(controlTargets[module.id]?.[target.portId] ?? [])];
      parameterIds.push(...targetParameterIds);
      routes.push(snapshot({
        callNodeId,
        definitionId: call.id,
        definitionVersion: call.version,
        localNodeId: target.nodeId,
        localPortId: target.portId,
        parameterIds: targetParameterIds,
      }));
    }
    return { parameterIds: [...new Set(parameterIds)], routes };
  }

  function layerOf(nodeId: Id): GraphQueryLayer | null {
    const node = nodeById.get(nodeId);
    if (node === undefined) return null;
    const layer = layerById.get(node.layerId ?? "");
    return snapshot(layer === undefined
      ? { id: node.layerId ?? "", name: "", locked: false, nodeIds: [] }
      : {
        id: layer.id, name: layer.name, locked: layer.locked,
        nodeIds: graph.nodes.filter((item) => item.layerId === layer.id).map((item) => item.id),
      });
  }

  function controlSources(): readonly GraphQueryControlLink[] {
    const links: GraphQueryControlLink[] = [];
    for (const connection of graph.connections) {
      if (portKind(connection.from.nodeId, connection.from.portId, "out") !== "control") continue;
      const targetNode = nodeById.get(connection.to.nodeId);
      const target = targetNode === undefined ? undefined : callDefinitionOf(targetNode);
      const sourceNode = nodeById.get(connection.from.nodeId);
      const source = sourceNode === undefined ? undefined : callDefinitionOf(sourceNode);
      let parameterIds: Id[] = [];
      let targetRoutes: readonly GraphQueryControlTargetRoute[] | undefined;
      let targetThrough: GraphQuerySubgraphRoute | undefined;
      if (target !== undefined) {
        const internal = internalControlTargets(target, connection.to.portId, connection.to.nodeId);
        parameterIds = internal?.parameterIds ?? [];
        if (internal !== undefined && internal.routes.length > 0) {
          targetRoutes = internal.routes;
          targetThrough = {
            callNodeId: connection.to.nodeId,
            definitionId: target.id,
            definitionVersion: target.version,
            localNodeId: internal.routes[0]!.localNodeId,
            localPortId: internal.routes[0]!.localPortId,
          };
        }
      } else if (targetNode !== undefined) {
        parameterIds = [...(controlTargets[targetNode.moduleId]?.[connection.to.portId] ?? [])];
      }
      let sourceThrough: GraphQuerySubgraphRoute | undefined;
      if (source !== undefined) {
        const port = source.outputs.find((candidate) => candidate.id === connection.from.portId);
        if (port !== undefined) {
          sourceThrough = {
            callNodeId: connection.from.nodeId,
            definitionId: source.id,
            definitionVersion: source.version,
            localNodeId: port.source.nodeId,
            localPortId: port.source.portId,
          };
        }
      }
      links.push(snapshot({
        connectionId: connection.id,
        source: { nodeId: connection.from.nodeId, portId: connection.from.portId },
        target: {
          nodeId: connection.to.nodeId,
          portId: connection.to.portId,
          layerId: targetNode?.layerId ?? null,
          parameterIds,
        },
        ...(sourceThrough === undefined ? {} : { sourceThrough }),
        ...(targetRoutes === undefined ? {} : { targetRoutes }),
        ...(targetThrough === undefined ? {} : { targetThrough }),
      }));
    }
    return links;
  }

  function publicParameters(): readonly GraphQueryPublicParameter[] {
    const entries: GraphQueryPublicParameter[] = [];
    for (const node of graph.nodes) {
      const call = callDefinitionOf(node);
      if (call === undefined) continue;
      for (const parameter of call.parameters) {
        const value = node.parameters[parameter.id] ?? parameter.default;
        const targets: GraphQueryPublicParameterTarget[] = parameter.targets.map((target) => ({
          nodeId: target.nodeId,
          parameterId: target.parameterId,
          kind: target.kind ?? "parameter",
          scale: target.scale ?? 1,
          offset: target.offset ?? 0,
          value: (target.offset ?? 0) + (target.scale ?? 1) * value,
        }));
        entries.push({
          callNodeId: node.id,
          moduleId: node.moduleId,
          moduleVersion: node.moduleVersion,
          id: parameter.id,
          value,
          automatable: parameter.automatable,
          targets,
        });
      }
    }
    return snapshot(entries);
  }

  function pathToOutput(nodeId: Id): readonly Id[] | null {
    if (graph.output === null) return null;
    if (graph.output.nodeId === nodeId) return snapshot([nodeId]);
    const audioOutgoing = (id: Id) => (outgoing.get(id) ?? []).filter((connection) => (
      portKind(connection.from.nodeId, connection.from.portId, "out") === "audio"
      && portKind(connection.to.nodeId, connection.to.portId, "in") === "audio"
    ));
    const queue: Id[][] = [[nodeId]];
    const seen = new Set<Id>([nodeId]);
    while (queue.length > 0) {
      const path = queue.shift()!;
      for (const connection of audioOutgoing(path[path.length - 1]!)) {
        if (seen.has(connection.to.nodeId)) continue;
        const next = [...path, connection.to.nodeId];
        if (connection.to.nodeId === graph.output.nodeId) return snapshot(next);
        seen.add(connection.to.nodeId);
        queue.push(next);
      }
    }
    return null;
  }

  return {
    graphId: graph.graphId,
    revision: graph.revision,
    seed: graph.seed,
    layers() {
      return snapshot(graph.layers.map((layer) => ({
        id: layer.id, name: layer.name, locked: layer.locked,
        nodeIds: graph.nodes.filter((node) => node.layerId === layer.id).map((node) => node.id),
      })));
    },
    nodesInLayer(layerId) {
      return snapshot(graph.nodes.filter((node) => node.layerId === layerId).map((node) => node.id));
    },
    layerOf,
    node(nodeId) {
      const node = nodeById.get(nodeId);
      if (node === undefined) return null;
      const definition = definitionOf(node);
      return snapshot({
        id: node.id,
        moduleId: node.moduleId,
        moduleVersion: node.moduleVersion,
        layerId: node.layerId ?? null,
        parameters: node.parameters,
        locked: node.locked === true,
        inputPorts: definition?.inputs ?? [],
        outputPorts: definition?.outputs ?? [],
        incomingConnections: (incoming.get(nodeId) ?? []).map((connection) => connection.id),
        outgoingConnections: (outgoing.get(nodeId) ?? []).map((connection) => connection.id),
      });
    },
    connection(connectionId) {
      const connection = connectionById.get(connectionId);
      return connection === undefined ? null : snapshot(connection);
    },
    controlSources,
    controlTargets(nodeId) {
      return snapshot(controlSources().filter((entry) => entry.target.nodeId === nodeId));
    },
    pathToOutput,
    outputs() {
      const reachable = graph.nodes.filter((node) => pathToOutput(node.id) !== null).map((node) => node.id);
      const reached = new Set(reachable);
      return snapshot({
        output: graph.output,
        reachable,
        unreachable: graph.nodes.filter((node) => !reached.has(node.id)).map((node) => node.id),
      });
    },
    publicParameters,
  };
}

function covers(evidence: MeasurementScope, conditions: GraphQueryConditions): boolean {
  if (conditions.mode !== undefined && evidence.mode !== conditions.mode) return false;
  if (conditions.sampleRateHz !== undefined && evidence.sampleRateHz !== conditions.sampleRateHz) return false;
  if (conditions.channels !== undefined && evidence.channels !== conditions.channels) return false;
  return true;
}

function scopesOf(evidenceList: readonly MeasurementScope[]): MeasurementScope[] {
  return evidenceList.map((item) => ({
    mode: item.mode,
    sampleRateHz: item.sampleRateHz,
    channels: item.channels,
    ...(item.path === undefined ? {} : { path: item.path }),
  }));
}

/**
 * M2-R-09a: resolve one query backend id to its catalog family and, when the id
 * names a runtime execution path (for example `webaudio-plan`), to that path.
 */
function resolveQueryBackend(
  behavior: ModuleBehavior, backendId: Id,
): { familyId: Id; pathId?: Id } | undefined {
  if (behavior.backends.some((item) => item.id === backendId)) return { familyId: backendId };
  const path = behavior.executionPaths?.find((item) => item.backendId === backendId);
  if (path !== undefined) return { familyId: path.familyId, pathId: path.id };
  return undefined;
}

/**
 * Answer one exact module version for one backend (or one runtime execution path
 * of that backend family) and, when given, one set of run conditions. A verified
 * answer needs a measurement for that same backend, on that same execution path
 * when one is requested, covering the requested mode, sample rate and channels.
 * A limited answer still names its evidence, measurement scope and limitations.
 */
export function queryModuleBehavior(
  records: readonly ModuleBehavior[],
  definitions: readonly NodeDefinition[],
  moduleId: Id,
  moduleVersion: Version,
  backendId: Id,
  conditions: GraphQueryConditions = {},
): ModuleBehaviorQuery {
  // Every answer is a detached, frozen copy: a caller can never reach the
  // input catalog through a query result, in any of the five states.
  const knownVersions = definitions.filter((item) => item.id === moduleId).map((item) => item.version).sort();
  const definition = definitions.find((item) => item.id === moduleId && item.version === moduleVersion);
  if (definition === undefined) {
    return snapshot(knownVersions.length === 0
      ? { status: "unknown-module" as const, moduleId, moduleVersion, backendId }
      : { status: "unknown-version" as const, moduleId, moduleVersion, backendId, knownVersions });
  }
  const behavior = records.find((record) => record.moduleId === moduleId && record.moduleVersion === moduleVersion);
  if (behavior === undefined) {
    return snapshot({ status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions, reason: "no-record" as const });
  }
  const resolved = resolveQueryBackend(behavior, backendId);
  if (resolved === undefined) {
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "backend-not-listed" as const, behavior,
    });
  }
  const backend = behavior.backends.find((item) => item.id === resolved.familyId);
  if (backend === undefined) {
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "backend-not-listed" as const, behavior,
    });
  }
  // M2-R-09b: when the runtime backend id already names an execution path, an
  // explicit path must agree with it. Returning the other path's measurement as
  // verified would mix two selectors; report the conflict instead.
  if (resolved.pathId !== undefined && conditions.path !== undefined && conditions.path !== resolved.pathId) {
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "path-conflict" as const, behavior,
      diagnostic: `Backend id ${backendId} selects execution path ${resolved.pathId}, but path ${conditions.path} was requested; omit one selector or use the matching path.`,
    });
  }
  const requestedPath = conditions.path ?? resolved.pathId;
  const pathClaim = requestedPath === undefined
    ? undefined
    : behavior.executionPaths?.find((item) => item.id === requestedPath);
  const familyMeasured = behavior.evidence
    .filter(isMeasured)
    .filter((item) => item.backendId === backend.id);
  if (familyMeasured.length === 0) {
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "no-matching-measurement" as const, behavior, measuredScopes: [],
    });
  }
  const measured = requestedPath === undefined
    ? familyMeasured
    : familyMeasured.filter((item) => item.path === requestedPath);
  if (measured.length === 0) {
    // Measurements exist for this backend family, but not on the requested
    // execution path. Never borrow the other path's evidence.
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "path-not-covered" as const, behavior, measuredScopes: scopesOf(familyMeasured),
    });
  }
  const matching = measured.filter((item) => covers(item, conditions));
  if (matching.length === 0) {
    return snapshot({
      status: "unverified" as const, moduleId, moduleVersion, backendId, knownVersions,
      reason: "scope-not-covered" as const, behavior, measuredScopes: scopesOf(measured),
    });
  }
  const scope = scopesOf(matching);
  const evidenceIds = matching.map((item) => item.id);
  const limitedByPath = pathClaim?.status === "limited";
  if (backend.status === "limited" || limitedByPath) {
    const limitations = [...(backend.limitations ?? [])];
    if (pathClaim?.limitations !== undefined) {
      for (const limitation of pathClaim.limitations) {
        if (!limitations.includes(limitation)) limitations.push(limitation);
      }
    }
    return snapshot({
      status: "limited" as const, moduleId, moduleVersion, backendId, behavior,
      limitations,
      scope,
      evidenceIds,
      ...(requestedPath === undefined ? {} : { path: requestedPath }),
      ...(behavior.executionPaths === undefined ? {} : { executionPaths: behavior.executionPaths }),
    });
  }
  return snapshot({
    status: "verified" as const, moduleId, moduleVersion, backendId, behavior,
    scope,
    evidenceIds,
    ...(requestedPath === undefined ? {} : { path: requestedPath }),
    ...(behavior.executionPaths === undefined ? {} : { executionPaths: behavior.executionPaths }),
  });
}

/**
 * M2-R-04d: the reviewed built-in catalog, so an external consumer can query
 * the two verified noise sources without importing application code. A host may
 * still call queryModuleBehavior with its own records.
 */
export function describeModuleBehavior(
  definitions: readonly NodeDefinition[],
  moduleId: Id,
  moduleVersion: Version,
  backendId: Id,
  conditions: GraphQueryConditions = {},
): ModuleBehaviorQuery {
  return queryModuleBehavior(builtinModuleBehaviors, definitions, moduleId, moduleVersion, backendId, conditions);
}

/**
 * What the execution slice can schedule today. The diagnostic text is the same
 * one graph validation returns, so documentation, capability queries and the
 * runtime answer agree.
 */
export function executionCapabilities(): ExecutionCapabilities {
  return {
    timelineEvents: {
      trigger: { status: "supported" },
      "parameter.set": {
        status: "unsupported",
        diagnostic: "Timeline parameter.set is not executable in this version; use an envelope or trigger events.",
      },
    },
    nodeEvents: {
      status: "supported",
      diagnostic: "Event outputs can drive event inputs through graph connections, including across subgraph boundaries. Event payload data is not executable in this version.",
      eventData: {
        status: "unsupported",
        diagnostic: "Event payload data is not executable in this version; triggers carry only a relative time and a per-source sequence.",
      },
    },
  };
}