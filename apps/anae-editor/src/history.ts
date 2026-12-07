import type { Connection, GraphOperation, NodeDefinition, NodeInstance, SoundGraph, TimelineEvent } from "../../../packages/contracts/src/index.ts";
import type { SubgraphDefinition } from "../../../packages/soundgraph/src/index.ts";
import type { Point } from "./canvas-interaction.ts";
import type { NodeNames } from "./project-file.ts";
import type { SampleBindingSnapshot } from "./sample-history.ts";

export interface LayoutSnapshot {
  readonly [nodeId: string]: Point;
}

/**
 * M2-R-10: one catalog snapshot next to the graph operations. Wrapping,
 * importing, deleting a definition, or saving an internally edited definition
 * changes the exact-version catalog together with the graph; Ctrl+Z must undo
 * both halves or neither.
 */
export interface CatalogSnapshot {
  readonly before: readonly SubgraphDefinition[];
  readonly after: readonly SubgraphDefinition[];
}

export interface HistoryEntry {
  undo: GraphOperation[];
  redo: GraphOperation[];
  positionsBefore: LayoutSnapshot;
  positionsAfter: LayoutSnapshot;
  namesBefore: NodeNames;
  namesAfter: NodeNames;
  bindingsBefore: SampleBindingSnapshot;
  bindingsAfter: SampleBindingSnapshot;
  explicitDuration?: { before: number | undefined; after: number | undefined };
  catalog?: CatalogSnapshot;
  label: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function changedNodeId(source: SoundGraph, target: SoundGraph): Set<string> {
  const changed = new Set<string>();
  const targetNodes = new Map(target.nodes.map(node => [node.id, node]));
  for (const node of source.nodes) {
    const next = targetNodes.get(node.id);
    if (!next || next.moduleId !== node.moduleId || next.moduleVersion !== node.moduleVersion || next.layerId !== node.layerId) {
      changed.add(node.id);
    }
  }
  return changed;
}

function operationsFor(source: SoundGraph, target: SoundGraph, definitions: readonly NodeDefinition[]): GraphOperation[] {
  const operations: GraphOperation[] = [];
  const sourceNodes = new Map(source.nodes.map(node => [node.id, node]));
  const targetNodes = new Map(target.nodes.map(node => [node.id, node]));
  const sourceConnections = new Map(source.connections.map(connection => [connection.id, connection]));
  const targetConnections = new Map(target.connections.map(connection => [connection.id, connection]));
  const replaced = changedNodeId(source, target);

  for (const connection of source.connections) {
    const next = targetConnections.get(connection.id);
    if (!next || !same(connection, next) || replaced.has(connection.from.nodeId) || replaced.has(connection.to.nodeId)) {
      operations.push({ type: "connection.remove", connectionId: connection.id });
    }
  }
  for (const node of source.nodes) {
    if (!targetNodes.has(node.id) || replaced.has(node.id)) {
      operations.push({ type: "node.remove", nodeId: node.id });
    }
  }
  for (const node of target.nodes) {
    if (!sourceNodes.has(node.id) || replaced.has(node.id)) {
      operations.push({ type: "node.add", node: clone(node) });
    }
  }
  for (const connection of target.connections) {
    const previous = sourceConnections.get(connection.id);
    if (!previous || !same(connection, previous) || replaced.has(connection.from.nodeId) || replaced.has(connection.to.nodeId)) {
      operations.push({ type: "connection.add", connection: clone(connection) });
    }
  }

  for (const next of target.nodes) {
    const previous = sourceNodes.get(next.id);
    if (!previous || replaced.has(next.id)) continue;
    const parameterIds = new Set([...Object.keys(previous.parameters), ...Object.keys(next.parameters)]);
    for (const parameterId of parameterIds) {
      const beforeValue = previous.parameters[parameterId];
      const definition = definitions.find(item => item.id === next.moduleId && item.version === next.moduleVersion);
      const resolvedValue = next.parameters[parameterId] ?? definition?.parameters.find(item => item.id === parameterId)?.default;
      if (resolvedValue === undefined || same(beforeValue, resolvedValue)) continue;
      operations.push({ type: "parameter.set", nodeId: next.id, parameterId, value: resolvedValue });
    }
    const envelopeIds = new Set([...Object.keys(previous.envelopes ?? {}), ...Object.keys(next.envelopes ?? {})]);
    for (const parameterId of envelopeIds) {
      const before = previous.envelopes?.[parameterId];
      const after = next.envelopes?.[parameterId];
      if (!same(before, after)) {
        operations.push({ type: "envelope.set", nodeId: next.id, parameterId, points: after === undefined ? null : clone(after) });
      }
    }
  }
  if (!same(source.output, target.output)) {
    operations.push({ type: "output.set", output: target.output === null ? null : clone(target.output) });
  }
  for (const layer of target.layers) {
    const previous = source.layers.find(item => item.id === layer.id);
    if (previous !== undefined && previous.locked !== layer.locked) {
      operations.push({ type: "layer.lock.set", layerId: layer.id, locked: layer.locked });
    }
  }
  const sameOrder = source.timeline.length === target.timeline.length
    && source.timeline.every((event, index) => target.timeline[index]?.id === event.id);
  if (!sameOrder || source.timeline.some((event, index) => !same(event, target.timeline[index]))) {
    const ownerOf = (event: TimelineEvent) => event.type === "trigger" ? event.target.nodeId : event.nodeId;
    const byOwner = (timeline: readonly TimelineEvent[]) => {
      const result = new Map<string, TimelineEvent[]>();
      for (const event of timeline) {
        const owner = ownerOf(event);
        const events = result.get(owner) ?? [];
        events.push(event);
        result.set(owner, events);
      }
      return result;
    };
    const sourceByOwner = byOwner(source.timeline);
    const targetByOwner = byOwner(target.timeline);
    const owners = new Set([...sourceByOwner.keys(), ...targetByOwner.keys()]);
    const affected = new Set<string>();
    for (const owner of owners) {
      if (!same(sourceByOwner.get(owner) ?? [], targetByOwner.get(owner) ?? [])) affected.add(owner);
    }
    if (affected.size > 0) {
      // Rebuild only the affected targets. Removing and re-adding every event
      // would touch untouched locked gates and make an unrelated undo fail.
      const ordered = [...new Set([...target.timeline, ...source.timeline].map(ownerOf))].filter(owner => affected.has(owner));
      for (const owner of ordered) {
        for (const event of sourceByOwner.get(owner) ?? []) {
          operations.push({ type: "timeline.remove", eventId: event.id });
        }
      }
      for (const event of target.timeline) {
        if (affected.has(ownerOf(event))) operations.push({ type: "timeline.add", event: clone(event) });
      }
    }
  }
  return operations;
}

export function diffGraphs(
  source: SoundGraph, target: SoundGraph, definitions: readonly NodeDefinition[] = [],
): { undo: GraphOperation[]; redo: GraphOperation[] } {
  return { undo: operationsFor(target, source, definitions), redo: operationsFor(source, target, definitions) };
}
