import type {
  ContractError, NodeDefinition, NodeInstance, ParameterDefinition, Result, SoundGraph,
} from "../../contracts/src/index.ts";

function invalid(message: string, code: ContractError["code"] = "INVALID_GRAPH"): Result<never> {
  return { ok: false, error: { code, message } };
}

function inRange(value: unknown, definition: ParameterDefinition): boolean {
  return typeof value === "number" && Number.isFinite(value)
    && value >= definition.minimum && value <= definition.maximum;
}

function validateNode(node: NodeInstance, definition: NodeDefinition): Result<void> {
  for (const [id, value] of Object.entries(node.parameters)) {
    const parameter = definition.parameters.find((item) => item.id === id);
    if (parameter === undefined || !inRange(value, parameter)) {
      return invalid(`Parameter ${node.id}.${id} is invalid or outside its range.`);
    }
  }

  for (const [id, points] of Object.entries(node.envelopes ?? {})) {
    const parameter = definition.parameters.find((item) => item.id === id);
    if (parameter === undefined || !parameter.automatable || !Array.isArray(points) || points.length === 0) {
      return invalid(`Envelope ${node.id}.${id} is not supported or is empty.`);
    }
    let previousTime = -1;
    for (const point of points) {
      if (point === null || typeof point !== "object" || !Number.isFinite(point.timeSeconds)
        || point.timeSeconds < 0 || point.timeSeconds <= previousTime || !inRange(point.value, parameter)) {
        return invalid(`Envelope ${node.id}.${id} has an invalid point or time order.`);
      }
      previousTime = point.timeSeconds;
    }
  }
  return { ok: true, value: undefined };
}

export function validateSoundGraph(graph: SoundGraph, definitions: readonly NodeDefinition[]): Result<void> {
  if ((graph.schemaVersion !== "0.1.0" && graph.schemaVersion !== "0.2.0")
    || !Number.isSafeInteger(graph.revision) || graph.revision < 0) {
    return invalid("Unsupported SoundGraph version or revision.", "INVALID_SCHEMA");
  }
  const layers = new Set(graph.layers.map((layer) => layer.id));
  if (layers.size !== graph.layers.length) return invalid("Layer identifiers must be unique.");
  const modulesByNode = new Map<string, NodeDefinition>();
  for (const node of graph.nodes) {
    if (modulesByNode.has(node.id)) return invalid(`Duplicate node ${node.id}.`);
    if (node.layerId !== undefined && !layers.has(node.layerId)) return invalid(`Unknown layer ${node.layerId}.`);
    if (node.locked !== undefined && typeof node.locked !== "boolean") {
      return invalid(`Node ${node.id} has a non-boolean lock state.`);
    }
    if (graph.schemaVersion === "0.1.0" && node.locked !== undefined) {
      return invalid(`Node ${node.id} cannot carry a lock in schema 0.1.0.`, "INVALID_SCHEMA");
    }
    const definition = definitions.find((item) => item.id === node.moduleId && item.version === node.moduleVersion);
    if (definition === undefined) return invalid(`Unknown module ${node.moduleId}@${node.moduleVersion}.`, "UNKNOWN_MODULE");
    const validation = validateNode(node, definition);
    if (!validation.ok) return validation;
    modulesByNode.set(node.id, definition);
  }

  const connectionIds = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map(graph.nodes.map((node) => [node.id, 0]));
  for (const { id, from, to } of graph.connections) {
    const output = modulesByNode.get(from.nodeId)?.outputs.find((port) => port.id === from.portId);
    const input = modulesByNode.get(to.nodeId)?.inputs.find((port) => port.id === to.portId);
    if (connectionIds.has(id) || output === undefined || input === undefined || output.kind !== input.kind) {
      return invalid(`Invalid connection ${id}.`);
    }
    connectionIds.add(id);
    const neighbors = outgoing.get(from.nodeId) ?? [];
    neighbors.push(to.nodeId);
    outgoing.set(from.nodeId, neighbors);
    incoming.set(to.nodeId, (incoming.get(to.nodeId) ?? 0) + 1);
  }
  const ready = graph.nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  let visited = 0;
  for (const nodeId of ready) {
    visited += 1;
    for (const next of outgoing.get(nodeId) ?? []) {
      const remaining = (incoming.get(next) ?? 0) - 1;
      incoming.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }
  if (visited !== graph.nodes.length) return invalid("The graph contains a cycle.");

  const output = graph.output;
  if (output !== null && !modulesByNode.get(output.nodeId)?.outputs.some((port) => (
    port.id === output.portId && port.kind === "audio"
  ))) {
    return invalid("The graph output must reference an audio output port.");
  }
  if (graph.timeline.length > 0) {
    return invalid("This engine slice does not accept timeline events yet.", "UNSUPPORTED_CAPABILITY");
  }
  return { ok: true, value: undefined };
}
