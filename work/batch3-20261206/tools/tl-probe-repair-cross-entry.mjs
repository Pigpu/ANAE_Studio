import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { builtinModuleDefinitions as modules, createSubgraphWorkspace, parseV4Project, serializeV4Project, v4ProjectToDocument } from "../../../packages/sdk/src/index.ts";
import { openV4ProjectText, serializeProjectForSave } from "../../../apps/anae-editor/src/subgraph-adapter.ts";
import { parseFormalProject as parsePublished } from "../../batch2-20261206/evidence/m2r13/legacy-reader/.patched/published-50cc31d7/formal-project.ts";

function value(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}
const originalProject = JSON.parse(readFileSync("tests/fixtures/handoff/v4-pilot.soundgraph.json", "utf8"));
originalProject.graph.nodes = originalProject.graph.nodes.filter(node => node.id !== "sample-main");
originalProject.graph.connections = originalProject.graph.connections.filter(connection => connection.from.nodeId !== "sample-main" && connection.to.nodeId !== "sample-main");
originalProject.graph.timeline = originalProject.graph.timeline.filter(event => event.target?.nodeId !== "sample-main");
originalProject.assets = [];
originalProject.sampleBindings = {};
delete originalProject.layout["sample-main"];
delete originalProject.nodeNames["sample-main"];
const original = JSON.stringify(originalProject);
const publicReader = value(parseV4Project(original, modules));
const adapterRead = value(await openV4ProjectText(original, modules));
const assets = new Map([...adapterRead.bindings.values(), ...adapterRead.definitionAssets.values()].map(asset => [asset.assetId, asset]));
const adapterSaved = value(serializeProjectForSave({
  graph: adapterRead.graph, definitions: adapterRead.definitions,
  layout: adapterRead.layout, definitionLayouts: adapterRead.definitionLayouts, nodeNames: adapterRead.nodeNames,
  sampleBindings: adapterRead.resolvedBindings, lookupAsset: id => assets.get(id),
}, modules));
const sdkSaved = value(serializeV4Project(v4ProjectToDocument(publicReader.project), modules));
const compatibility = [original, sdkSaved, adapterSaved].map((text, index) => ({
  entry: ["original", "public-sdk-roundtrip", "studio-open-save-adapter"][index],
  definitionSchemas: JSON.parse(text).subgraphDefinitions.map(item => item.schemaVersion),
  publishedReader: parsePublished(text, modules),
})).map(row => ({
  ...row, publishedReader: row.publishedReader.ok ? { ok: true } : row.publishedReader,
}));

const graph = {
  schemaVersion: "0.2.0", graphId: "tl-command-id", revision: 0, seed: 7,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "base-tone", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } }],
  output: { nodeId: "base-tone", portId: "audioOut" }, connections: [], timeline: [],
};
const graphCommand = {
  schemaVersion: "0.2.0", type: "graph.apply", commandId: "move-pitch", graphId: graph.graphId,
  expectedRevision: 0,
  operations: [{ type: "parameter.set", nodeId: "base-tone", parameterId: "frequency", value: 440 }],
};
function prepare() {
  return value(createSubgraphWorkspace({ graph, subgraphDefinitions: [] }, { modules }));
}
const channels = [];
for (const initial of ["document", "graph"]) {
  for (const retry of ["document", "graph"]) {
    const w = prepare();
    const send = (route, command, editId) => route === "graph" ? w.applyGraph(command) : w.commit({
      editId, expectedGraphRevision: command.expectedRevision, expectedDefinitionRevision: w.revision().definitionRevision,
      operations: [{ type: "graph.apply", command }],
    });
    value(send(initial, graphCommand, "first-edit"));
    value(w.undo());
    const afterUndo = w.readGraph().nodes[0].parameters.frequency;
    const oldEnvelope = send(retry, graphCommand, "old-envelope");
    const refreshed = send(retry, { ...graphCommand, expectedRevision: w.revision().graphRevision }, "fresh-envelope");
    channels.push({
      initial, retry, afterUndo,
      oldEnvelope: oldEnvelope.ok ? { ok: true } : oldEnvelope,
      sameCommandIdAtCurrentRevision: refreshed.ok ? { ok: true } : refreshed,
      afterRetry: w.readGraph().nodes[0].parameters.frequency,
    });
  }
}
const readings = { compatibility, channels };
console.log(JSON.stringify(readings, null, 2));
writeFileSync("work/batch3-20261206/evidence/tl-repair-cross-entry.json", JSON.stringify(readings, null, 2) + "\n");
