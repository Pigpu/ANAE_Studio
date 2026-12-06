import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { baseNodeDefinitions } from "../../apps/anae-editor/src/engine.ts";
import { createAnaeCore } from "../../packages/anae-core/src/index.ts";
import { prepareExecution } from "../m2-r-fill-entry/probe/prepare.mjs";

const read = path => readFileSync(new URL(path, import.meta.url));
const json = path => JSON.parse(read(path));
const node = json("results/node-checks.json");
const browser = json("results/renders.json");
const submitted = json("../m2-r-fill-entry/results/renders.json");
assert.equal(node.checks.length, 24);
assert.ok(node.passed && browser.invalidRejected);
const valid = browser.cases.filter(item => item.export?.ok);
assert.equal(valid.length, 4);
for (const item of valid) {
  const path = `results/${item.id}.wav`;
  assert.ok(read(path).equals(read(`../m2-r-fill-entry/${path}`)), item.id);
  assert.equal(item.preview.session.stateAtStart, "running", item.id);
  assert.ok(item.preview.session.clockAtStop > item.preview.session.clockAtStart, item.id);
  assert.equal(item.preview.session.stoppedCleanly, true, item.id);
  assert.equal(item.cleanup.stateAfter, "closed", item.id);
  assert.equal(item.source.unchanged, true, item.id);
  assert.equal(item.source.revision, item.source.derivedRevision, item.id);
  assert.deepEqual(item.source.purposes, ["open", "duration", "render", "preview"], item.id);
  assert.deepEqual(item.export, submitted.cases.find(other => other.id === item.id).export, item.id);
}
const graph = json("projects/locked-missing.soundgraph").graph;
const definitions = baseNodeDefinitions();
const locked = prepareExecution(graph, definitions);
assert.ok(locked.ok);
assert.equal(locked.plan.snapshot.nodes[0].locked, true);
assert.equal(locked.plan.snapshot.layers.find(layer => layer.id === graph.nodes[0].layerId).locked, true);

const unconnected = { ...graph, output: null };
const open = createAnaeCore(unconnected, definitions);
const plan = prepareExecution(unconnected, definitions, { purpose: "open" });
assert.ok(open.ok);
assert.equal(plan.ok, false);
const result = {
  browser: browser.browser,
  identicalWavs: valid.length,
  previewStartedStoppedClosed: valid.map(item => item.id),
  lockedLayerInPreparedSnapshot: true,
  prototypeOpenWithNoOutput: plan.error,
  coreOpensSameGraph: open.ok,
  undoIntegrationExercised: false,
};
writeFileSync(new URL("independent-check.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
