import type { Connection, GraphOperation, NodeInstance } from "../../../packages/contracts/src/index.ts";
import type { Point } from "./canvas-interaction.ts";

export interface ClipboardSnapshot {
  readonly nodes: readonly NodeInstance[];
  readonly connections: readonly Connection[];
  readonly positions: Readonly<Record<string, Point>>;
  readonly names: Readonly<Record<string, string>>;
}

export interface PastePlan {
  readonly operations: [GraphOperation, ...GraphOperation[]];
  readonly positions: Record<string, Point>;
  readonly names: Record<string, string>;
  readonly nodeIds: string[];
  /** Original node ID -> pasted node ID. */
  readonly nodeIdMap: Record<string, string>;
}

export function copyNodes(
  graph: { nodes: readonly NodeInstance[]; connections: readonly Connection[] },
  selection: readonly string[],
  positions: Readonly<Record<string, Point>>,
  names: Readonly<Record<string, string>>,
): ClipboardSnapshot | null {
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const selected = new Set(selection);
  const nodes = graph.nodes.filter(node => selected.has(node.id)).map(node => copy(node));
  if (nodes.length === 0) return null;
  const ids = new Set(nodes.map(node => node.id));
  const connections = graph.connections
    .filter(connection => ids.has(connection.from.nodeId) && ids.has(connection.to.nodeId))
    .map(connection => copy(connection));
  const copiedPositions: Record<string, Point> = {};
  const copiedNames: Record<string, string> = {};
  for (const node of nodes) {
    const position = positions[node.id];
    if (position !== undefined) copiedPositions[node.id] = { x: position.x, y: position.y };
    const name = names[node.id];
    if (name !== undefined) copiedNames[node.id] = name;
  }
  return { nodes, connections, positions: copiedPositions, names: copiedNames };
}

export function planPaste(
  clipboard: ClipboardSnapshot,
  center: Point,
  makeNodeId: (node: NodeInstance) => string,
  makeConnectionId: () => string,
  heightFor: (node: NodeInstance) => number = () => 155,
): PastePlan | null {
  if (clipboard.nodes.length === 0) return null;
  const width = 220;
  const xs = clipboard.nodes.map(node => clipboard.positions[node.id]?.x ?? 0);
  const ys = clipboard.nodes.map(node => clipboard.positions[node.id]?.y ?? 0);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs.map(x => x + width));
  const maxY = Math.max(...clipboard.nodes.map((node, index) => (ys[index] ?? 0) + heightFor(node)));
  const offsetX = center.x - (minX + maxX) / 2;
  const offsetY = center.y - (minY + maxY) / 2;

  const ids = new Map<string, string>();
  const operations: GraphOperation[] = [];
  const positions: Record<string, Point> = {};
  const names: Record<string, string> = {};
  for (const node of clipboard.nodes) {
    const id = makeNodeId(node);
    ids.set(node.id, id);
    const copy: NodeInstance = {
      id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
      parameters: JSON.parse(JSON.stringify(node.parameters)) as NodeInstance["parameters"],
    };
    if (node.layerId !== undefined) copy.layerId = node.layerId;
    if (node.envelopes !== undefined) copy.envelopes = JSON.parse(JSON.stringify(node.envelopes)) as NonNullable<NodeInstance["envelopes"]>;
    operations.push({ type: "node.add", node: copy });
    const position = clipboard.positions[node.id] ?? { x: minX, y: minY };
    positions[id] = { x: position.x + offsetX, y: position.y + offsetY };
    const name = clipboard.names[node.id];
    if (name !== undefined) names[id] = name;
  }
  for (const connection of clipboard.connections) {
    const from = ids.get(connection.from.nodeId);
    const to = ids.get(connection.to.nodeId);
    if (from === undefined || to === undefined) continue;
    operations.push({
      type: "connection.add",
      connection: {
        id: makeConnectionId(),
        from: { nodeId: from, portId: connection.from.portId },
        to: { nodeId: to, portId: connection.to.portId },
      },
    });
  }
  return {
    operations: operations as [GraphOperation, ...GraphOperation[]],
    positions,
    names,
    nodeIds: [...ids.values()],
    nodeIdMap: Object.fromEntries(ids),
  };
}