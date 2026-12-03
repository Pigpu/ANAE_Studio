import type { Connection, Endpoint, Id, NodeInstance, SoundGraph } from "../../contracts/src/index.ts";

/**
 * Read-only indexes for one graph compilation.
 *
 * Duplicate IDs in malformed input keep their original order. A node lookup
 * returns the first match, matching Array.find; connection queries return every
 * match in project order, matching Array.filter. Nothing is written back to the
 * graph.
 */
export interface GraphRouting {
  node(id: Id): NodeInstance | undefined;
  connection(id: Id): Connection | undefined;
  incoming(nodeId: Id, portId?: Id): readonly Connection[];
  outgoing(nodeId: Id, portId?: Id): readonly Connection[];
  output(): Endpoint | null;
}

function add<K>(map: Map<K, Connection[]>, key: K, connection: Connection): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [connection]);
  else list.push(connection);
}

function addNested(
  map: Map<Id, Map<Id, Connection[]>>, nodeId: Id, portId: Id, connection: Connection,
): void {
  let ports = map.get(nodeId);
  if (ports === undefined) {
    ports = new Map();
    map.set(nodeId, ports);
  }
  const list = ports.get(portId);
  if (list === undefined) ports.set(portId, [connection]);
  else list.push(connection);
}

export function buildGraphRouting(graph: SoundGraph): GraphRouting {
  const nodes = new Map<Id, NodeInstance[]>();
  for (const node of graph.nodes) {
    const list = nodes.get(node.id);
    if (list === undefined) nodes.set(node.id, [node]);
    else list.push(node);
  }
  const connections = new Map<Id, Connection[]>();
  const incomingByNode = new Map<Id, Connection[]>();
  const incomingByPort = new Map<Id, Map<Id, Connection[]>>();
  const outgoingByNode = new Map<Id, Connection[]>();
  const outgoingByPort = new Map<Id, Map<Id, Connection[]>>();
  for (const connection of graph.connections) {
    const byId = connections.get(connection.id);
    if (byId === undefined) connections.set(connection.id, [connection]);
    else byId.push(connection);
    add(incomingByNode, connection.to.nodeId, connection);
    addNested(incomingByPort, connection.to.nodeId, connection.to.portId, connection);
    add(outgoingByNode, connection.from.nodeId, connection);
    addNested(outgoingByPort, connection.from.nodeId, connection.from.portId, connection);
  }
  return {
    node(id) { return nodes.get(id)?.[0]; },
    connection(id) { return connections.get(id)?.[0]; },
    incoming(nodeId, portId) {
      return portId === undefined ? incomingByNode.get(nodeId) ?? [] : incomingByPort.get(nodeId)?.get(portId) ?? [];
    },
    outgoing(nodeId, portId) {
      return portId === undefined ? outgoingByNode.get(nodeId) ?? [] : outgoingByPort.get(nodeId)?.get(portId) ?? [];
    },
    output() { return graph.output; },
  };
}