/**
 * Graph diff → atomic GraphOperation list.
 *
 * The Studio keeps a client-side redo stack. Core undo only walks backwards
 * (monotonic revisions, no redo), so "redo" replays the difference between the
 * current graph and the snapshot taken before the last undo as ONE graph
 * command. This module is that diff, kept pure so it is easy to test.
 *
 * Operation order follows Core's dependencies: layers, connection removals,
 * node removals, node additions, parameter/envelope edits, connection additions,
 * timeline edits, then the project output.
 */

import type {
  Connection,
  Envelope,
  GraphOperation,
  Id,
  Layer,
  NodeInstance,
  SoundGraph,
  TimelineEvent,
} from "../../../../packages/anae-api-client/src/index.ts";

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function nodeIdentity(node: NodeInstance): string {
  return `${node.moduleId}\u0000${node.moduleVersion}\u0000${node.layerId ?? ""}`;
}

function envelopeEntries(node: NodeInstance): readonly (readonly [string, Envelope])[] {
  return Object.entries(node.envelopes ?? {}) as (readonly [string, Envelope])[];
}

function endpointsSame(before: Connection | undefined, after: Connection): boolean {
  if (before === undefined) return false;
  return before.from.nodeId === after.from.nodeId
    && before.from.portId === after.from.portId
    && before.to.nodeId === after.to.nodeId
    && before.to.portId === after.to.portId;
}

/** Operations that turn `current` into `target`; empty when they already match. */
export function diffGraphOperations(current: SoundGraph, target: SoundGraph): GraphOperation[] {
  const layerOps: GraphOperation[] = [];
  const connectionRemovals: GraphOperation[] = [];
  const nodeRemovals: GraphOperation[] = [];
  const nodeAdditions: GraphOperation[] = [];
  const parameterEdits: GraphOperation[] = [];
  const connectionAdditions: GraphOperation[] = [];
  const timelineOps: GraphOperation[] = [];
  const outputOps: GraphOperation[] = [];

  // -- layers ---------------------------------------------------------------
  const currentLayers = new Map<Id, Layer>(current.layers.map((layer) => [layer.id, layer]));
  for (const layer of target.layers) {
    const before = currentLayers.get(layer.id);
    if (before === undefined) {
      layerOps.push({ type: "layer.add", layer });
    } else if (before.locked !== layer.locked) {
      layerOps.push({ type: "layer.lock.set", layerId: layer.id, locked: layer.locked });
    }
  }

  // -- nodes: classify ------------------------------------------------------
  const currentNodes = new Map<Id, NodeInstance>(current.nodes.map((node) => [node.id, node]));
  const targetNodes = new Map<Id, NodeInstance>(target.nodes.map((node) => [node.id, node]));

  for (const node of current.nodes) {
    const after = targetNodes.get(node.id);
    if (after === undefined || nodeIdentity(node) !== nodeIdentity(after)) {
      nodeRemovals.push({ type: "node.remove", nodeId: node.id });
      continue;
    }
    if ((node.locked ?? false) !== (after.locked ?? false)) {
      parameterEdits.push({ type: "node.lock.set", nodeId: node.id, locked: after.locked ?? false });
    }
    const parameterIds = new Set<Id>([
      ...Object.keys(node.parameters ?? {}),
      ...Object.keys(after.parameters ?? {}),
    ]);
    for (const parameterId of parameterIds) {
      const previous = (node.parameters ?? {})[parameterId];
      const next = (after.parameters ?? {})[parameterId];
      if (next !== undefined && previous !== next) {
        parameterEdits.push({ type: "parameter.set", nodeId: node.id, parameterId, value: next });
      }
    }
    const beforeEnvelopes = new Map(envelopeEntries(node));
    const afterEnvelopes = new Map(envelopeEntries(after));
    for (const [parameterId, points] of afterEnvelopes) {
      if (!sameJson(beforeEnvelopes.get(parameterId), points)) {
        parameterEdits.push({ type: "envelope.set", nodeId: node.id, parameterId, points });
      }
    }
    for (const parameterId of beforeEnvelopes.keys()) {
      if (!afterEnvelopes.has(parameterId)) {
        parameterEdits.push({ type: "envelope.set", nodeId: node.id, parameterId, points: null });
      }
    }
  }

  for (const node of target.nodes) {
    const before = currentNodes.get(node.id);
    if (before !== undefined && nodeIdentity(before) === nodeIdentity(node)) continue;
    nodeAdditions.push({ type: "node.add", node });
    for (const [parameterId, points] of envelopeEntries(node)) {
      parameterEdits.push({ type: "envelope.set", nodeId: node.id, parameterId, points });
    }
  }

  // -- connections ----------------------------------------------------------
  const currentConnections = new Map<Id, Connection>(
    current.connections.map((connection) => [connection.id, connection]),
  );
  const targetConnections = new Map<Id, Connection>(
    target.connections.map((connection) => [connection.id, connection]),
  );
  for (const connection of current.connections) {
    const after = targetConnections.get(connection.id);
    if (after === undefined || !endpointsSame(connection, after)) {
      connectionRemovals.push({ type: "connection.remove", connectionId: connection.id });
    }
  }
  for (const connection of target.connections) {
    const before = currentConnections.get(connection.id);
    if (before === undefined || !endpointsSame(before, connection)) {
      connectionAdditions.push({ type: "connection.add", connection });
    }
  }

  // -- timeline -------------------------------------------------------------
  const currentTimeline = new Map<Id, TimelineEvent>(
    current.timeline.map((event) => [event.id, event]),
  );
  const targetTimeline = new Map<Id, TimelineEvent>(
    target.timeline.map((event) => [event.id, event]),
  );
  for (const event of current.timeline) {
    const after = targetTimeline.get(event.id);
    if (after === undefined || !sameJson(event, after)) {
      timelineOps.push({ type: "timeline.remove", eventId: event.id });
    }
  }
  for (const event of target.timeline) {
    const before = currentTimeline.get(event.id);
    if (before === undefined || !sameJson(before, event)) {
      timelineOps.push({ type: "timeline.add", event });
    }
  }

  // -- project output -------------------------------------------------------
  if (!sameJson(current.output, target.output)) {
    outputOps.push({ type: "output.set", output: target.output });
  }

  return [
    ...layerOps,
    ...connectionRemovals,
    ...nodeRemovals,
    ...nodeAdditions,
    ...parameterEdits,
    ...connectionAdditions,
    ...timelineOps,
    ...outputOps,
  ];
}
