// M2-R-14b evidence probe: exact-version protection across nested definitions,
// explicit upgrade, and post-undo request invalidation for graph and definition
// edits.
//
//   node work/batch3-20261206/tools/probe-m2r14b.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  builtinModuleDefinitions as modules, createSubgraphWorkspace, expandSubgraphDocument,
  subgraphCallNode,
} from "../../../packages/sdk/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r14b");
mkdirSync(evidence, { recursive: true });

const endpoint = (nodeId, portId = "audioOut") => ({ nodeId, portId });
const tone = (id, frequency) => ({ id, moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency } });
const inner = {
  id: "anae.subgraph.probe-inner", version: "0.1.0", schemaVersion: "0.2.0",
  description: "Nested version guard probe", inputs: [],
  outputs: [{ id: "audioOut", kind: "audio", source: endpoint("tone-low") }],
  nodes: [tone("tone-low", 220), tone("tone-high", 440)], connections: [], parameters: [],
};
const outer = {
  ...inner, id: "anae.subgraph.probe-outer",
  outputs: [{ id: "audioOut", kind: "audio", source: endpoint("child") }],
  nodes: [{ id: "child", moduleId: inner.id, moduleVersion: inner.version, parameters: {} }],
};
function requireOk(result) {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.value;
}
function open(direct) {
  const instance = requireOk(subgraphCallNode(direct ? inner : outer, { id: "call", layerId: "main" }));
  const graph = {
    schemaVersion: "0.2.0", graphId: "m2r14b-probe", revision: 0, seed: 7,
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
const structuralEdit = {
  type: "definition.edit", id: inner.id, version: inner.version,
  edits: [{ type: "output.source.set", portId: "audioOut", source: endpoint("tone-high") }],
};
const putOperation = {
  type: "definition.put", definition: { ...inner, outputs: [{ ...inner.outputs[0], source: endpoint("tone-high") }] },
};
const metadataEdit = {
  type: "definition.edit", id: inner.id, version: inner.version,
  edits: [{ type: "description.set", description: "Presentation-only change" }],
};
const editRequest = (editId, operation, expectedGraphRevision, expectedDefinitionRevision) => ({
  editId, expectedGraphRevision, expectedDefinitionRevision, operations: [operation],
});
function summarize(result) {
  return result.ok
    ? { ok: true, revision: result.value.revision, replayed: result.value.replayed ?? false }
    : result;
}

const guards = [];
for (const [name, operation] of [["definition.edit", structuralEdit], ["definition.put", putOperation]]) {
  for (const direct of [true, false]) {
    const workspace = open(direct);
    const before = outputFrequency(workspace);
    const beforeRevision = workspace.revision();
    const outcome = summarize(workspace.commit(editRequest(`guarded-${name}-${direct}`, operation, 0, 0)));
    guards.push({
      name, direct, before, beforeRevision, outcome,
      after: outputFrequency(workspace), afterRevision: workspace.revision(),
      unchanged: JSON.stringify(beforeRevision) === JSON.stringify(workspace.revision()) && before === outputFrequency(workspace),
    });
  }
}
const metadataWorkspace = open(false);
const metadata = summarize(metadataWorkspace.commit(editRequest("metadata-inner", metadataEdit, 0, 0)));

const explicitWorkspace = open(false);
const innerV2 = { ...inner, version: "0.2.0", outputs: [{ ...inner.outputs[0], source: endpoint("tone-high") }] };
const outerV2 = {
  ...outer, version: "0.2.0",
  nodes: [{ id: "child", moduleId: inner.id, moduleVersion: "0.2.0", parameters: {} }],
  outputs: [{ ...outer.outputs[0], source: endpoint("child") }],
};
const explicit = summarize(explicitWorkspace.commit({
  editId: "explicit-upgrade", expectedGraphRevision: 0, expectedDefinitionRevision: 0,
  operations: [
    { type: "definition.put", definition: innerV2 },
    { type: "definition.put", definition: outerV2 },
    { type: "call.upgrade", callNodeIds: ["call"], to: { id: outer.id, version: "0.2.0" } },
  ],
}));
const explicitFrequency = outputFrequency(explicitWorkspace);
const explicitHostVersion = explicitWorkspace.readGraph().nodes[0].moduleVersion;

const undoWorkspace = open(false);
const rename = editRequest("rename-inner", metadataEdit, 0, 0);
const stale = editRequest("stale-edit", metadataEdit, 0, 0);
const first = summarize(undoWorkspace.commit(rename));
const immediateReplay = summarize(undoWorkspace.commit(rename));
const conflict = summarize(undoWorkspace.commit(stale));
const undo = summarize(undoWorkspace.undo());
const afterUndoRevision = undoWorkspace.revision();
const replayAfterUndo = summarize(undoWorkspace.commit(rename));
const staleAfterUndo = summarize(undoWorkspace.commit(stale));
const freshAfterUndo = summarize(undoWorkspace.commit(editRequest("fresh-edit", metadataEdit, afterUndoRevision.graphRevision, afterUndoRevision.definitionRevision)));
const undoGraph = (() => {
  const workspace = open(false);
  const command = {
    schemaVersion: "0.2.0", type: "graph.apply", commandId: "graph-command", graphId: "m2r14b-probe",
    expectedRevision: 0,
    operations: [{
      type: "node.add",
      node: { id: "probe-tone", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 550 } },
    }],
  };
  const applied = summarize(workspace.applyGraph(command));
  const replayed = summarize(workspace.applyGraph(command));
  const undone = summarize(workspace.undo());
  const replayAfterUndoGraph = summarize(workspace.applyGraph(command));
  const revision = workspace.revision();
  const fresh = summarize(workspace.applyGraph({
    ...command, commandId: "graph-command-fresh", expectedRevision: revision.graphRevision,
    operations: [{
      type: "node.add",
      node: { id: "probe-tone-2", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } },
    }],
  }));
  return { applied, replayed, undone, replayAfterUndoGraph, revision, fresh };
})();

const checks = {
  nestedEditRejected: guards.find(item => item.name === "definition.edit" && item.direct === false)?.outcome.ok === false,
  nestedPutRejected: guards.find(item => item.name === "definition.put" && item.direct === false)?.outcome.ok === false,
  directEditRejected: guards.find(item => item.name === "definition.edit" && item.direct === true)?.outcome.ok === false,
  directPutRejected: guards.find(item => item.name === "definition.put" && item.direct === true)?.outcome.ok === false,
  rejectedStateUnchanged: guards.every(item => item.unchanged && item.before === 220 && item.after === 220),
  metadataEditAllowed: metadata.ok === true && metadataWorkspace.definitions()[0].description === "Presentation-only change",
  explicitUpgradeAllowed: explicit.ok === true && explicitFrequency === 440 && explicitHostVersion === "0.2.0",
  firstCommitSucceeded: first.ok === true && first.replayed === false,
  immediateReplayIdempotent: immediateReplay.ok === true && immediateReplay.replayed === true,
  staleRevisionConflicts: conflict.ok === false && conflict.error?.code === "REVISION_CONFLICT",
  undoAdvancesRevisions: undo.ok === true && afterUndoRevision.definitionRevision > 1 && afterUndoRevision.graphRevision > 0,
  replayAfterUndoRejected: replayAfterUndo.ok === false,
  staleAfterUndoRejected: staleAfterUndo.ok === false,
  freshAfterUndoAllowed: freshAfterUndo.ok === true && freshAfterUndo.replayed === false,
  graphReplayBeforeUndo: undoGraph.replayed.ok === true
    && undoGraph.replayed.value === undefined
    && JSON.stringify(undoGraph.replayed) === JSON.stringify(undoGraph.applied),
  graphReplayAfterUndoRejected: undoGraph.replayAfterUndoGraph.ok === false,
  newGraphCommandAfterUndoAllowed: undoGraph.fresh.ok === true,
};
const report = {
  probe: "m2-r-14b-nested-version-guards",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/batch3-20261206/tools/probe-m2r14b.mjs",
  guards, metadata, explicit, explicitFrequency, explicitHostVersion,
  revisions: { first, immediateReplay, conflict, undo, afterUndoRevision, replayAfterUndo, staleAfterUndo, freshAfterUndo },
  graph: undoGraph,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "result.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: report.allPassed, checks, guards: guards.map(item => ({ name: item.name, direct: item.direct, ok: item.outcome.ok, unchanged: item.unchanged })), revisions: { undo: undo.revision, replayAfterUndo, staleAfterUndo, freshAfterUndo }, graph: undoGraph }, null, 2));
if (!report.allPassed) process.exitCode = 1;