import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import {
  builtinModuleDefinitions as modules, createSubgraphWorkspace,
  expandSubgraphDocument, subgraphCallNode,
} from "../../../packages/sdk/src/index.ts";
import { parseFormalProject as parsePublished } from "../../batch2-20261206/evidence/m2r13/legacy-reader/.patched/published-50cc31d7/formal-project.ts";
import { parseFormalProject as parsePrevious } from "../../batch2-20261206/evidence/m2r13/legacy-reader/.patched/previous-2a0de26/formal-project.ts";

const root = new URL("../evidence/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const endpoint = (nodeId) => ({ nodeId, portId: "audioOut" });
const tone = (id, frequency) => ({ id, moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency } });
const inner = {
  id: "anae.subgraph.tl-inner", version: "0.1.0", schemaVersion: "0.2.0",
  description: "Nested version probe", inputs: [],
  outputs: [{ id: "audioOut", kind: "audio", source: endpoint("tone-low") }],
  nodes: [tone("tone-low", 220), tone("tone-high", 440)], connections: [], parameters: [],
};
const outer = {
  ...inner, id: "anae.subgraph.tl-outer",
  outputs: [{ id: "audioOut", kind: "audio", source: endpoint("child") }],
  nodes: [{ id: "child", moduleId: inner.id, moduleVersion: inner.version, parameters: {} }],
};
function requireOk(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}
function open(direct) {
  const instance = requireOk(subgraphCallNode(direct ? inner : outer, { id: "call", layerId: "main" }));
  const graph = {
    schemaVersion: "0.2.0", graphId: "tl-probe", revision: 0, seed: 7,
    layers: [{ id: "main", name: "Main", locked: false }], nodes: [instance],
    output: endpoint("call"), connections: [], timeline: [],
  };
  return requireOk(createSubgraphWorkspace({ graph, subgraphDefinitions: [inner, outer] }, { modules }));
}
function outputFrequency(workspace) {
  const expanded = requireOk(expandSubgraphDocument({
    graph: workspace.readGraph(), subgraphDefinitions: workspace.definitions(),
  }, modules));
  const graph = expanded.graph ?? expanded;
  return graph.nodes.find((node) => node.id === graph.output.nodeId).parameters.frequency;
}
function request(editId, operation, expectedDefinitionRevision = 0) {
  return { editId, expectedGraphRevision: 0, expectedDefinitionRevision, operations: [operation] };
}
const operation = {
  type: "definition.edit", id: inner.id, version: inner.version,
  edits: [{ type: "output.source.set", portId: "audioOut", source: endpoint("tone-high") }],
};
const putOperation = {
  type: "definition.put", definition: { ...inner, outputs: [{ ...inner.outputs[0], source: endpoint("tone-high") }] },
};
function summarize(result) {
  return result.ok ? { ok: true, revision: result.value.revision, replayed: result.value.replayed } : result;
}
const definitionGuards = [];
for (const edit of [operation, putOperation]) {
  for (const direct of [true, false]) {
    const workspace = open(direct);
    const before = outputFrequency(workspace);
    const outcome = summarize(workspace.commit(request("repoint-same-version", edit)));
    definitionGuards.push({
      operation: edit.type, direct, before, outcome, after: outputFrequency(workspace),
      hostVersion: workspace.readGraph().nodes[0].moduleVersion, innerVersion: inner.version,
    });
  }
}
const workspace = open(false);
const rename = request("rename-inner", {
  type: "definition.edit", id: inner.id, version: inner.version,
  edits: [{ type: "description.set", description: "New description" }],
});
const stale = request("stale-edit", {
  type: "definition.edit", id: inner.id, version: inner.version,
  edits: [{ type: "description.set", description: "Previously stale" }],
});
const first = summarize(workspace.commit(rename));
const immediateReplay = summarize(workspace.commit(rename));
const conflict = summarize(workspace.commit(stale));
const undo = summarize(workspace.undo());
const replayAfterUndo = summarize(workspace.commit(rename));
requireOk(workspace.undo());
const staleAfterUndo = summarize(workspace.commit(stale));

const v4Compatibility = [];
const parseSummary = (result) => result.ok ? { ok: true } : result;
for (const name of ["v4-pilot-original", "v4-pilot-roundtrip"]) {
  const doc = read(`m2r14/compat/inputs/${name}.json`);
  v4Compatibility.push({
    name, definitionSchemaVersions: doc.subgraphDefinitions.map((definition) => definition.schemaVersion),
    published: parseSummary(parsePublished(JSON.stringify(doc), modules)),
    previous: parseSummary(parsePrevious(JSON.stringify(doc), modules)),
  });
}
const ui = read("m2r10/ui-session.json");
const offline = read("m2r10/offline-render/results.json");
const pageWav = read("m2r10/renders.json").probeRender.sha256;
const files = readdirSync(new URL("m2r10/wav/", root)).filter((name) => name.endsWith(".wav"));
const browser = {
  uiChecks: Object.keys(ui.checks).length,
  uiPassing: Object.values(ui.checks).filter(Boolean).length, pageWavCount: files.length, pageWav,
  offlineWav: offline.renders[0]?.sha256 ?? offline.renders[0]?.wav?.sha256,
  sdkAnalysis: read("m2r14/wav-analysis.json").totals,
};
const output = {
  definitionGuards, revisions: { first, immediateReplay, conflict, undo, replayAfterUndo, staleAfterUndo },
  v4Compatibility, browser,
};
writeFileSync(new URL("tl-contract-probes.json", root), JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify(output, null, 2));
