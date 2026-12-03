import type {
  ContractError, EngineCommand, EngineEvent, GraphOperation, NodeDefinition, NodeInstance, Result, SoundGraph, TimelineEvent,
} from "../../contracts/src/index.ts";
import { validateSoundGraph } from "../../soundgraph/src/index.ts";

type ParameterEdit = Extract<GraphOperation, { type: "parameter.set" | "envelope.set" }>;
type CommitEvent = Extract<EngineEvent, { type: "graph.committed" }>;

/** The node a timeline event acts on, for both event shapes in the contract. */
function timelineTargetNode(event: TimelineEvent): string {
  return event.type === "trigger" ? event.target.nodeId : event.nodeId;
}

/** The port a trigger targets, or undefined for parameter events. */
function timelineTargetPort(event: TimelineEvent): string | undefined {
  return event.type === "trigger" ? event.target.portId : undefined;
}

export interface AnaeCore {
  readGraph(graphId: string): Result<SoundGraph>;
  listModules(): Result<readonly NodeDefinition[]>;
  describeModule(id: string, version: string): Result<NodeDefinition>;
  apply(command: EngineCommand): Result<SoundGraph>;
  lastCommit(): CommitEvent | undefined;
}

export interface AnaeCoreOptions {
  allowNodeLock?: boolean;
  /** Only a trusted host may lock, unlock or add an already locked layer. */
  allowLayerLock?: boolean;
}

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function editNode(node: NodeInstance, edit: ParameterEdit): NodeInstance {
  if (edit.type === "parameter.set") {
    return { ...node, parameters: { ...node.parameters, [edit.parameterId]: edit.value } };
  }
  if (edit.points !== null) {
    return { ...node, envelopes: { ...node.envelopes, [edit.parameterId]: edit.points } };
  }
  const envelopes = { ...node.envelopes };
  delete envelopes[edit.parameterId];
  return { ...node, envelopes };
}

function migrateGraph(input: SoundGraph): SoundGraph {
  const graph = structuredClone(input);
  if (graph.schemaVersion === "0.1.0") graph.schemaVersion = "0.2.0";
  return graph;
}

export function createAnaeCore(
  initialGraph: SoundGraph, modules: readonly NodeDefinition[], options: AnaeCoreOptions = {},
): Result<AnaeCore> {
  const definitions = structuredClone(modules);
  const legacyWrites = initialGraph.schemaVersion === "0.1.0";
  const allowNodeLock = options.allowNodeLock === true;
  const allowLayerLock = options.allowLayerLock === true;
  let graph = migrateGraph(initialGraph);
  const initial = validateSoundGraph(graph, definitions);
  if (!initial.ok) return initial;

  let committed: CommitEvent | undefined;
  const receipts = new Map<string, { signature: string; snapshot: SoundGraph }>();

  const core: AnaeCore = {
    readGraph(graphId) {
      return graph.graphId === graphId ? { ok: true, value: structuredClone(graph) }
        : failure("NOT_FOUND", `Graph ${graphId} was not found.`);
    },
    listModules() {
      return { ok: true, value: structuredClone(definitions) };
    },
    describeModule(id, version) {
      const definition = definitions.find((item) => item.id === id && item.version === version);
      return definition === undefined ? failure("UNKNOWN_MODULE", `Unknown module ${id}@${version}.`)
        : { ok: true, value: structuredClone(definition) };
    },
    apply(command) {
      if (command === null || typeof command !== "object" || command.type !== "graph.apply"
        || (command.schemaVersion !== "0.1.0" && command.schemaVersion !== "0.2.0")
        || typeof command.commandId !== "string"
        || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.commandId)
        || !Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 0
        || !Array.isArray(command.operations) || command.operations.length === 0) {
        return failure("INVALID_SCHEMA", "Malformed graph.apply command.");
      }
      const legacyCommand = command.schemaVersion === "0.1.0";
      if (legacyCommand && !legacyWrites) {
        return failure("INVALID_SCHEMA", "This graph accepts only schemaVersion 0.2.0 commands.");
      }
      if (command.graphId !== graph.graphId) return failure("NOT_FOUND", "The graph was not found.");

      const edits: GraphOperation[] = [];
      const operations: readonly GraphOperation[] = command.operations;
      for (const operation of operations) {
        if (operation === null || typeof operation !== "object") return failure("INVALID_GRAPH", "Invalid operation.");
        if (legacyCommand && operation.type === "node.lock.set") {
          return failure("INVALID_SCHEMA", "node.lock.set requires schemaVersion 0.2.0.");
        }
        const obj = operation as unknown as Record<string, any>;
        const endpoint = (v: any) => v && typeof v === "object" && !Array.isArray(v) && typeof v.nodeId === "string" && typeof v.portId === "string";
        const record = (v: any) => v && typeof v === "object" && !Array.isArray(v);
        const only = (v: any, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
        const operationKeys: Record<string, string[]> = { "node.add": ["type", "node"], "node.remove": ["type", "nodeId"], "node.lock.set": ["type", "nodeId", "locked"], "connection.add": ["type", "connection"], "connection.remove": ["type", "connectionId"], "output.set": ["type", "output"], "parameter.set": ["type", "nodeId", "parameterId", "value"], "envelope.set": ["type", "nodeId", "parameterId", "points"], "layer.add": ["type", "layer"], "layer.lock.set": ["type", "layerId", "locked"], "timeline.add": ["type", "event"], "timeline.remove": ["type", "eventId"] };
        if (operationKeys[operation.type] && !only(obj, operationKeys[operation.type]!)) return failure("INVALID_GRAPH", "Unexpected operation field.");
        if (obj.layer && !only(obj.layer, ["id", "name", "locked"])) return failure("INVALID_GRAPH", "Unexpected layer field.");
        if (obj.node && !only(obj.node, ["id", "moduleId", "moduleVersion", "layerId", "parameters", "envelopes", "locked"])) return failure("INVALID_GRAPH", "Unexpected node field.");
        if (obj.connection && (!only(obj.connection, ["id", "from", "to"]) || (record(obj.connection.from) && !only(obj.connection.from, ["nodeId", "portId"])) || (record(obj.connection.to) && !only(obj.connection.to, ["nodeId", "portId"])))) return failure("INVALID_GRAPH", "Unexpected connection field.");
        if (record(obj.output) && !only(obj.output, ["nodeId", "portId"])) return failure("INVALID_GRAPH", "Unexpected output field.");
        switch (operation.type) {
          case "node.add": {
            const n = obj.node;
            if (!record(n) || typeof n.id !== "string" || typeof n.moduleId !== "string" || typeof n.moduleVersion !== "string" || (n.layerId !== undefined && typeof n.layerId !== "string") || (n.locked !== undefined && typeof n.locked !== "boolean") || !record(n.parameters) || Object.values(n.parameters).some(v => typeof v !== "number" || !Number.isFinite(v)) || (n.envelopes !== undefined && (!record(n.envelopes) || Object.values(n.envelopes).some((points: any) => !Array.isArray(points) || points.length === 0 || points.some((p: any) => !record(p) || !Number.isFinite(p.timeSeconds) || !Number.isFinite(p.value)))))) return failure("INVALID_GRAPH", "Invalid node.");
            if (legacyCommand && n.locked !== undefined) return failure("INVALID_SCHEMA", "Node locks require schemaVersion 0.2.0.");
            if (n.locked === true && !allowNodeLock) return failure("LOCKED_SCOPE", "Node locking is not allowed for this host.");
            break;
          }
          case "connection.add": if (!record(obj.connection) || typeof obj.connection.id !== "string" || !endpoint(obj.connection.from) || !endpoint(obj.connection.to)) return failure("INVALID_GRAPH", "Invalid connection."); break;
          case "node.remove": if (typeof obj.nodeId !== "string" || obj.nodeId.length === 0) return failure("INVALID_GRAPH", "Invalid node ID."); break;
          case "node.lock.set": if (typeof obj.nodeId !== "string" || obj.nodeId.length === 0 || typeof obj.locked !== "boolean") return failure("INVALID_GRAPH", "Invalid node lock."); break;
          case "connection.remove": if (typeof obj.connectionId !== "string") return failure("INVALID_GRAPH", "Invalid connection ID."); break;
          case "output.set": if (obj.output !== null && !endpoint(obj.output)) return failure("INVALID_GRAPH", "Invalid output."); break;
          case "parameter.set": if (typeof obj.nodeId !== "string" || typeof obj.parameterId !== "string" || !Number.isFinite(obj.value)) return failure("INVALID_GRAPH", "Invalid parameter."); break;
          case "envelope.set": if (typeof obj.nodeId !== "string" || typeof obj.parameterId !== "string" || (obj.points !== null && (!Array.isArray(obj.points) || obj.points.length === 0 || obj.points.some((p: any) => !record(p) || !Number.isFinite(p.timeSeconds) || !Number.isFinite(p.value))))) return failure("INVALID_GRAPH", "Invalid envelope."); break;
          case "timeline.add": {
            const e = obj.event;
            if (!record(e) || typeof e.id !== "string" || !Number.isFinite(e.timeSeconds) || e.timeSeconds < 0) return failure("INVALID_GRAPH", "Invalid timeline event.");
            if (e.type === "trigger") {
              if (!endpoint(e.target) || !only(e, ["id", "type", "timeSeconds", "target"])) return failure("INVALID_GRAPH", "Invalid timeline trigger.");
            } else if (e.type === "parameter.set") {
              if (typeof e.nodeId !== "string" || typeof e.parameterId !== "string" || !Number.isFinite(e.value) || !only(e, ["id", "type", "timeSeconds", "nodeId", "parameterId", "value"])) return failure("INVALID_GRAPH", "Invalid timeline parameter event.");
            } else return failure("UNSUPPORTED_CAPABILITY", "Unsupported timeline event.");
            break;
          }
          case "timeline.remove": if (typeof obj.eventId !== "string") return failure("INVALID_GRAPH", "Invalid timeline event ID."); break;
          case "layer.add": {
            const layer = obj.layer;
            if (!record(layer) || typeof layer.id !== "string" || layer.id.length === 0
              || typeof layer.name !== "string" || typeof layer.locked !== "boolean") {
              return failure("INVALID_GRAPH", "Invalid layer.");
            }
            if (legacyCommand) return failure("INVALID_SCHEMA", "Layers require schemaVersion 0.2.0.");
            if (layer.locked === true && !allowLayerLock) return failure("LOCKED_SCOPE", "Layer locking is not allowed for this host.");
            break;
          }
          case "layer.lock.set":
            if (typeof obj.layerId !== "string" || obj.layerId.length === 0 || typeof obj.locked !== "boolean") {
              return failure("INVALID_GRAPH", "Invalid layer lock.");
            }
            if (legacyCommand) return failure("INVALID_SCHEMA", "Layer locks require schemaVersion 0.2.0.");
            if (!allowLayerLock) return failure("LOCKED_SCOPE", "Layer locking is not allowed for this host.");
            break;
          default: return failure("UNSUPPORTED_CAPABILITY", "Unsupported graph operation.");
        }
        if (operation.type === "node.lock.set" && !allowNodeLock) {
          return failure("LOCKED_SCOPE", "Node locking is not allowed for this host.");
        }
        edits.push(structuredClone(operation));
      }

      const signature = JSON.stringify([command.schemaVersion, command.expectedRevision, edits]);
      const previous = receipts.get(command.commandId);
      if (previous !== undefined) {
        return previous.signature === signature ? { ok: true, value: structuredClone(previous.snapshot) }
          : failure("INVALID_GRAPH", "The command ID was already used for a different edit.");
      }
      if (command.expectedRevision !== graph.revision) {
        return failure("REVISION_CONFLICT", `The current graph revision is ${graph.revision}.`);
      }

      const nodes = [...graph.nodes];
      let connections = [...graph.connections];
      let output = graph.output;
      let timeline = [...graph.timeline];
      let layers = [...graph.layers];
      const lockedAtCommandStart = new Set(graph.layers.filter(layer => layer.locked).map(layer => layer.id));
      const lockedDuringCommand = new Set(lockedAtCommandStart);
      const layerLocked = (id: string | undefined) => {
        const node = nodes.find(n => n.id === id);
        if (node === undefined) return false;
        return lockedDuringCommand.has(node.layerId ?? "") || layers.some(l => l.id === node.layerId && l.locked);
      };
      const nodeLocked = (id: string | undefined) => nodes.some(node => node.id === id && node.locked === true);
      const blocked = (id: string | undefined) => layerLocked(id) || nodeLocked(id);
      const lockMessage = (id: string) => layerLocked(id) ? `The layer containing ${id} is locked.` : `The node ${id} is locked.`;
      for (const edit of edits) {
        if (edit.type === "node.add") {
          if (lockedDuringCommand.has(edit.node.layerId ?? "") || layers.some(l => l.id === edit.node.layerId && l.locked)) return failure("LOCKED_SCOPE", "The node layer is locked.");
          nodes.push(edit.node);
        } else if (edit.type === "layer.add") {
          if (layers.some(layer => layer.id === edit.layer.id)) return failure("INVALID_GRAPH", `Layer ${edit.layer.id} already exists.`);
          if (edit.layer.locked && !allowLayerLock) return failure("LOCKED_SCOPE", "Layer locking is not allowed for this host.");
          if (edit.layer.locked) lockedDuringCommand.add(edit.layer.id);
          layers.push(edit.layer);
        } else if (edit.type === "layer.lock.set") {
          if (!allowLayerLock) return failure("LOCKED_SCOPE", "Layer locking is not allowed for this host.");
          const index = layers.findIndex(layer => layer.id === edit.layerId);
          if (index < 0) return failure("NOT_FOUND", `Layer ${edit.layerId} was not found.`);
          if (edit.locked) lockedDuringCommand.add(edit.layerId);
          layers[index] = { ...layers[index]!, locked: edit.locked };
        } else if (edit.type === "node.lock.set") {
          const index = nodes.findIndex(node => node.id === edit.nodeId);
          const node = nodes[index];
          if (node === undefined) return failure("NOT_FOUND", `Node ${edit.nodeId} was not found.`);
          if (layerLocked(node.id)) return failure("LOCKED_SCOPE", `The layer containing ${node.id} is locked.`);
          if (!allowNodeLock) return failure("LOCKED_SCOPE", "Node locking is not allowed for this host.");
          nodes[index] = { ...node, locked: edit.locked };
        } else if (edit.type === "node.remove") {
          const index = nodes.findIndex(node => node.id === edit.nodeId);
          const node = nodes[index];
          if (node === undefined) return failure("NOT_FOUND", `Node ${edit.nodeId} was not found.`);
          if (blocked(node.id)) return failure("LOCKED_SCOPE", lockMessage(node.id));
          for (const connection of connections) {
            if (connection.from.nodeId !== edit.nodeId && connection.to.nodeId !== edit.nodeId) continue;
            if (blocked(connection.from.nodeId) || blocked(connection.to.nodeId)) {
              return failure("LOCKED_SCOPE", "A connection endpoint is locked.");
            }
          }
          nodes.splice(index, 1);
          connections = connections.filter(connection => connection.from.nodeId !== edit.nodeId && connection.to.nodeId !== edit.nodeId);
          timeline = timeline.filter(event => timelineTargetNode(event) !== edit.nodeId);
          if (output?.nodeId === edit.nodeId) output = null;
        } else if (edit.type === "connection.add") {
          if (blocked(edit.connection.from.nodeId) || blocked(edit.connection.to.nodeId)) return failure("LOCKED_SCOPE", "A connection endpoint is locked.");
          connections.push(edit.connection);
        } else if (edit.type === "connection.remove") {
          const connection = connections.find(c => c.id === edit.connectionId);
          if (!connection) return failure("NOT_FOUND", "Connection not found.");
          if (blocked(connection.from.nodeId) || blocked(connection.to.nodeId)) return failure("LOCKED_SCOPE", "A connection endpoint is locked.");
          connections = connections.filter(c => c.id !== edit.connectionId);
        } else if (edit.type === "output.set") {
          if (blocked(output?.nodeId) || blocked(edit.output?.nodeId)) return failure("LOCKED_SCOPE", "An output endpoint is locked.");
          output = edit.output;
        } else if (edit.type === "parameter.set" || edit.type === "envelope.set") {
          const index = nodes.findIndex(node => node.id === edit.nodeId);
          const node = nodes[index];
          if (!node) return failure("NOT_FOUND", `Node ${edit.nodeId} was not found.`);
          if (blocked(node.id)) return failure("LOCKED_SCOPE", lockMessage(node.id));
          const definition = definitions.find(item => item.id === node.moduleId && item.version === node.moduleVersion);
          if (!definition?.parameters.some(parameter => parameter.id === edit.parameterId)) return failure("INVALID_GRAPH", `Unknown parameter ${edit.parameterId}.`);
          nodes[index] = editNode(node, edit);
        } else if (edit.type === "timeline.add") {
          const targetNodeId = timelineTargetNode(edit.event);
          if (blocked(targetNodeId)) return failure("LOCKED_SCOPE", lockMessage(targetNodeId));
          timeline.push(edit.event);
        } else if (edit.type === "timeline.remove") {
          const event = timeline.find(item => item.id === edit.eventId);
          if (!event) return failure("NOT_FOUND", "Timeline event not found.");
          const targetNodeId = timelineTargetNode(event);
          if (blocked(targetNodeId)) return failure("LOCKED_SCOPE", lockMessage(targetNodeId));
          timeline = timeline.filter(item => item.id !== edit.eventId);
        }
      }
      const next = { ...graph, nodes, connections, output, timeline, layers, revision: graph.revision + 1 };
      const validation = validateSoundGraph(next, definitions);
      if (!validation.ok) return validation;

      graph = structuredClone(next);
      receipts.set(command.commandId, { signature, snapshot: graph });
      committed = {
        schemaVersion: "0.2.0",
        taskId: command.commandId,
        sequence: 1,
        type: "graph.committed",
        payload: {
          graphId: graph.graphId, revision: graph.revision,
          commandId: command.commandId, operations: [edits[0]!, ...edits.slice(1)],
        },
      };
      return { ok: true, value: structuredClone(graph) };
    },
    lastCommit() {
      return structuredClone(committed);
    },
  };
  return { ok: true, value: core };
}
