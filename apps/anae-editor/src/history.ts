import type { Connection, GraphOperation, NodeDefinition, NodeInstance, SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { Point } from "./canvas-interaction.ts";

export interface LayoutSnapshot {
  readonly [nodeId: string]: Point;
}

export interface HistoryEntry {
  undo: GraphOperation[];
  redo: GraphOperation[];
  positionsBefore: LayoutSnapshot;
  positionsAfter: LayoutSnapshot;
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
  return operations;
}

export function diffGraphs(
  source: SoundGraph, target: SoundGraph, definitions: readonly NodeDefinition[] = [],
): { undo: GraphOperation[]; redo: GraphOperation[] } {
  return { undo: operationsFor(target, source, definitions), redo: operationsFor(source, target, definitions) };
}