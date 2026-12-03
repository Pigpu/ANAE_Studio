import type { Connection, GraphOperation, NodeInstance, Result, SoundGraph, TimelineEvent } from "../../../packages/contracts/src/index.ts";

function failure(code: "INVALID_GRAPH" | "LOCKED_SCOPE" | "NOT_FOUND", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

export function layerName(graph: SoundGraph, layerId: string | undefined): string {
  return graph.layers.find(layer => layer.id === layerId)?.name ?? layerId ?? "未分层";
}

function eventNodeId(event: TimelineEvent): string {
  return event.type === "trigger" ? event.target.nodeId : event.nodeId;
}

/**
 * Build a preview-only graph for one layer.
 *
 * The selected layer and every node downstream of it stay in the graph. Shared
 * effects and the output chain keep running. Nodes upstream of the selected
 * layer, including other layer sources merged into a shared effect, are
 * omitted together with their connections. Layers and the revision are
 * unchanged, so the graph can be used as a preview snapshot and then dropped.
 */
export function soloPreviewGraph(graph: SoundGraph, layerId: string): Result<SoundGraph> {
  if (!graph.layers.some(layer => layer.id === layerId)) {
    return failure("NOT_FOUND", `Layer ${layerId} was not found.`);
  }
  const layerNodes = graph.nodes.filter(node => node.layerId === layerId);
  if (layerNodes.length === 0) return failure("INVALID_GRAPH", "该声层没有节点。");
  if (graph.output === null) return failure("INVALID_GRAPH", "工程没有输出。");

  const kept = new Set(layerNodes.map(node => node.id));
  const queue = [...kept];
  const outgoing = new Map<string, Connection[]>();
  for (const connection of graph.connections) {
    const list = outgoing.get(connection.from.nodeId) ?? [];
    list.push(connection);
    outgoing.set(connection.from.nodeId, list);
  }
  while (queue.length > 0) {
    const source = queue.shift()!;
    for (const connection of outgoing.get(source) ?? []) {
      if (kept.has(connection.to.nodeId)) continue;
      kept.add(connection.to.nodeId);
      queue.push(connection.to.nodeId);
    }
  }
  if (!kept.has(graph.output.nodeId)) return failure("INVALID_GRAPH", "该声层没有连接到输出。");

  const nodes = graph.nodes.filter(node => kept.has(node.id));
  const connections = graph.connections.filter(connection => kept.has(connection.from.nodeId) && kept.has(connection.to.nodeId));
  const timeline = graph.timeline.filter(event => kept.has(eventNodeId(event)));
  return {
    ok: true,
    value: {
      ...graph,
      nodes,
      connections,
      timeline,
      output: { ...graph.output },
    },
  };
}

export function moveNodeOperations(graph: SoundGraph, nodeId: string, layerId: string): Result<GraphOperation[]> {
  const node = graph.nodes.find(item => item.id === nodeId);
  if (node === undefined) return failure("NOT_FOUND", `Node ${nodeId} was not found.`);
  if (!graph.layers.some(layer => layer.id === layerId)) return failure("NOT_FOUND", `Layer ${layerId} was not found.`);
  if (node.layerId === layerId) return { ok: true, value: [] };
  if (node.locked === true) return failure("LOCKED_SCOPE", `节点 ${nodeId} 已锁定。`);
  const layerLocked = (id: string | undefined) => graph.layers.some(layer => layer.id === id && layer.locked);
  if (layerLocked(node.layerId) || layerLocked(layerId)) return failure("LOCKED_SCOPE", "源声层或目标声层已锁定。");

  const connections = graph.connections.filter(connection => connection.from.nodeId === nodeId || connection.to.nodeId === nodeId);
  const nodeIds = new Set(graph.nodes.map(item => item.id));
  for (const connection of connections) {
    for (const endpointId of [connection.from.nodeId, connection.to.nodeId]) {
      if (!nodeIds.has(endpointId)) continue;
      const endpoint = graph.nodes.find(item => item.id === endpointId)!;
      if (endpoint.locked === true || layerLocked(endpoint.layerId)) {
        return failure("LOCKED_SCOPE", "连线另一端处于锁定状态。");
      }
    }
  }
  const events = graph.timeline.filter(event => eventNodeId(event) === nodeId);
  // The editor passes reactive proxies here. Serialize before structuredClone
  // so the operation payload can be cloned and sent to Core.
  const moved = JSON.parse(JSON.stringify({ ...node, layerId })) as NodeInstance;
  const operations: GraphOperation[] = [];
  for (const connection of connections) {
    operations.push({ type: "connection.remove", connectionId: connection.id });
  }
  operations.push({ type: "node.remove", nodeId });
  operations.push({ type: "node.add", node: moved });
  for (const connection of connections) {
    operations.push({ type: "connection.add", connection: JSON.parse(JSON.stringify(connection)) as Connection });
  }
  if (graph.output?.nodeId === nodeId) operations.push({ type: "output.set", output: { ...graph.output } });
  for (const event of events) operations.push({ type: "timeline.add", event: JSON.parse(JSON.stringify(event)) as TimelineEvent });
  return { ok: true, value: operations };
}