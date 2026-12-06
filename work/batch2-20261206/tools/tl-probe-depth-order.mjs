import { writeFileSync } from "node:fs";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { expandSubgraphs, defaultSubgraphExpansionLimits } from "../../../packages/soundgraph/src/index.ts";
const levels = 10;
const catalog = Array.from({ length: levels }, (_, i) => {
  const leaf = i === 0;
  return {
    schemaVersion: "0.2.0", id: `anae.subgraph.depth-${i}`, version: "0.1.0", description: "Depth-order probe",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "source", portId: "audioOut" } }],
    parameters: [], connections: [], nodes: [{
      id: "source", moduleId: leaf ? "anae.sine" : `anae.subgraph.depth-${i - 1}`,
      moduleVersion: "0.1.0", layerId: "main", parameters: leaf ? { frequency: 330 } : {},
    }],
  };
});
const graph = {
  schemaVersion: "0.2.0", graphId: "depth-order-probe", revision: 0, seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "root", moduleId: catalog.at(-1).id, moduleVersion: "0.1.0", layerId: "main", parameters: {} }],
  connections: [], timeline: [], output: { nodeId: "root", portId: "audioOut" },
};
const summarize = result => result.ok ? { ok: true, expandedNodes: result.value.nodes.length } : result;
const result = {
  levels, limits: defaultSubgraphExpansionLimits,
  childrenFirst: summarize(expandSubgraphs(graph, catalog, baseNodeDefinitions())),
  rootFirst: summarize(expandSubgraphs(graph, catalog.toReversed(), baseNodeDefinitions())),
};
writeFileSync(new URL("../evidence/tl-depth-order.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
