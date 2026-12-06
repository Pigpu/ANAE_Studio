import type {
  ContractError, NodeDefinition, NodeInstance, ParameterDefinition, PortDefinition, Result, SoundGraph,
} from "../../contracts/src/index.ts";

export const mixerDefaultInputs = 2;
export const mixerMaxInputs = 8;

function invalid(message: string, code: ContractError["code"] = "INVALID_GRAPH"): Result<never> {
  return { ok: false, error: { code, message } };
}

function inRange(value: unknown, definition: ParameterDefinition): boolean {
  return typeof value === "number" && Number.isFinite(value)
    && value >= definition.minimum && value <= definition.maximum;
}

/** Ports a mixer instance actually exposes; other modules keep their static ports. */
export function effectiveInputPorts(
  node: NodeInstance, definition: NodeDefinition,
): Result<readonly PortDefinition[]> {
  if (node.moduleId !== "anae.mixer" || node.moduleVersion !== "0.1.0") {
    return { ok: true, value: definition.inputs };
  }
  const raw = node.parameters.inputs;
  const count = raw === undefined ? mixerDefaultInputs : raw;
  if (!Number.isInteger(count) || count < 1 || count > mixerMaxInputs) {
    return invalid(`Mixer ${node.id}.inputs must be an integer from 1 to ${mixerMaxInputs}.`);
  }
  return { ok: true, value: definition.inputs.slice(0, count) };
}

function validateNode(node: NodeInstance, definition: NodeDefinition): Result<void> {
  const ports = effectiveInputPorts(node, definition);
  if (!ports.ok) return ports;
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

/**
 * M2-R-07 candidate: compare two declared audio channel policies.
 *
 * `undefined` or `input` means the port does not constrain its peers. A mono
 * source feeding a stereo input is the implicit up-mix the Web Audio graph
 * already performs. A stereo source into a declared mono input would need an
 * explicit down-mix and is rejected. Returns a diagnostic or null when the
 * pair is compatible.
 */
export function channelIncompatibility(source: PortDefinition, target: PortDefinition): string | null {
  if (source.kind !== "audio" || target.kind !== "audio") return null;
  const from = source.channels;
  const to = target.channels;
  if (from === undefined || from === "input" || to === undefined || to === "input") return null;
  if (to === "mono" && from === "stereo") {
    return "a stereo output cannot feed a mono input without an explicit down-mix";
  }
  return null;
}

export function validateGraphWithOrder(graph: SoundGraph, definitions: readonly NodeDefinition[]): Result<readonly string[]> {
  if ((graph.schemaVersion !== "0.1.0" && graph.schemaVersion !== "0.2.0")
    || !Number.isSafeInteger(graph.revision) || graph.revision < 0) {
    return invalid("Unsupported SoundGraph version or revision.", "INVALID_SCHEMA");
  }
  const layers = new Set(graph.layers.map((layer) => layer.id));
  if (layers.size !== graph.layers.length) return invalid("Layer identifiers must be unique.");
  const modulesByNode = new Map<string, NodeDefinition>();
  const nodesById = new Map<string, NodeInstance>();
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
    nodesById.set(node.id, node);
  }

  const connectionIds = new Set<string>();
  const occupied = new Map<string, Set<string>>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map(graph.nodes.map((node) => [node.id, 0]));
  for (const { id, from, to } of graph.connections) {
    const output = modulesByNode.get(from.nodeId)?.outputs.find((port) => port.id === from.portId);
    const targetNode = nodesById.get(to.nodeId);
    const targetDefinition = modulesByNode.get(to.nodeId);
    if (targetNode === undefined || targetDefinition === undefined) {
      return invalid(`Connection ${id} targets unknown node ${to.nodeId}.${to.portId}.`);
    }
    const targetPorts = effectiveInputPorts(targetNode, targetDefinition);
    if (!targetPorts.ok) return targetPorts;
    const input = targetPorts.value.find((port) => port.id === to.portId);
    if (connectionIds.has(id) || output === undefined || input === undefined || output.kind !== input.kind) {
      return invalid(`Invalid connection ${id} at ${to.nodeId}.${to.portId}.`);
    }
    const channelError = channelIncompatibility(output, input);
    if (channelError !== null) {
      return invalid(`Connection ${id} at ${to.nodeId}.${to.portId} is channel-incompatible: ${channelError}.`);
    }
    // An input port takes one source. A mixer spreads its lanes over separate
    // ports, so this still lets several signals meet in one mixer.
    const occupiedPorts = occupied.get(to.nodeId);
    if (occupiedPorts?.has(to.portId) === true) {
      return invalid(`Input ${to.nodeId}.${to.portId} already has a source.`);
    }
    if (occupiedPorts === undefined) occupied.set(to.nodeId, new Set([to.portId]));
    else occupiedPorts.add(to.portId);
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
    const eventIds = new Set<string>();
    for (const event of graph.timeline) {
      const eventId = event.id;
      if (eventIds.has(eventId)) return invalid(`Duplicate timeline event ${eventId}.`);
      eventIds.add(eventId);
      if (!Number.isFinite(event.timeSeconds) || event.timeSeconds < 0) {
        return invalid(`Timeline event ${eventId} needs a finite time at or after zero.`);
      }
      if (event.type !== "trigger") {
        // The 0.2.0 type and Schema can express a scheduled parameter change,
        // but this engine slice has no automation. Say so directly and name the
        // supported alternatives instead of a generic type error.
        return invalid(
          event.type === "parameter.set"
            ? "Timeline parameter.set is not executable in this version; use an envelope or trigger events."
            : `Timeline event ${eventId} has an unsupported type.`,
          "UNSUPPORTED_CAPABILITY",
        );
      }
      const rawEvent = event as unknown as Record<string, unknown>;
      if (rawEvent.payload !== undefined || rawEvent.data !== undefined) {
        return invalid(
          `Timeline event ${eventId} carries event data; event payloads are not executable in this version.`,
          "UNSUPPORTED_CAPABILITY",
        );
      }
      const target = modulesByNode.get(event.target.nodeId)?.inputs.find((port) => port.id === event.target.portId);
      if (target === undefined || target.kind !== "event") {
        return invalid(`Timeline event ${event.id} must target an event input.`);
      }
    }
  }
  return { ok: true, value: ready };
}
