// M2-R-03 prerequisite: Node-side half of the short-burst duration probe.
//
// For every case it records graph validation, one unrelated SDK commit and one
// duration repair commit with the revision before and after, the save/reopen
// round trip, and the duration analysis. Rendering and the option comparison
// are extended by run-chrome.mjs, which writes the same result file.
//
//   node work/m2-r-burst-duration/probe/run-node.mjs

import { mkdir, writeFile } from "node:fs/promises";
import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { analyzeExportDuration, analyzeGraphDuration } from "../../../packages/renderer-webaudio/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { parseProject, serializeProject } from "../../../apps/anae-editor/src/project-file.ts";
import { burstGraph, cases, fixed } from "./graphs.mjs";
import { fillRegisteredDefaults, rejectMissingRequired } from "./options.mjs";

const output = new URL("../results/", import.meta.url);
const definitions = baseNodeDefinitions();

const command = (revision, operations) => ({
  schemaVersion: "0.2.0",
  type: "graph.apply",
  commandId: `probe-${revision + 1}`,
  graphId: fixed.graphId,
  expectedRevision: revision,
  operations,
});

function revisionOf(core) {
  const graph = core.readGraph(fixed.graphId);
  return graph.ok ? graph.value.revision : null;
}

function validation(graph) {
  const core = createAnaeCore(graph, definitions);
  return core.ok
    ? { ok: true, revision: revisionOf(core.value) }
    : { ok: false, error: core.error };
}

function commit(core, revision, operations) {
  const result = core.apply(command(revision, operations));
  return result.ok
    ? { ok: true, revision: revisionOf(core), graph: result.value }
    : { ok: false, error: result.error, revision: revisionOf(core) };
}

function saveReopen(graph) {
  const text = serializeProject(graph, {});
  const serialized = JSON.parse(text);
  const duration = serialized.graph?.nodes?.[0]?.parameters?.duration;
  const parsed = parseProject(text, definitions);
  return {
    serializedDuration: duration === undefined ? "<absent>" : duration,
    serializedDurationType: duration === null ? "null" : typeof duration,
    ok: parsed.ok,
    error: parsed.ok ? null : parsed.error,
  };
}

function duration(graph) {
  const graphDuration = analyzeGraphDuration(graph);
  // Second argument is the oscillator resolver, third is the sample rate.
  const exportDuration = analyzeExportDuration(graph, undefined, fixed.sampleRateHz);
  return {
    analysis: graphDuration.ok ? graphDuration.value : { error: graphDuration.error },
    export: exportDuration.ok ? exportDuration.value : { error: exportDuration.error },
  };
}

function optionA(graph) {
  const result = rejectMissingRequired(graph);
  return result.ok
    ? { accepted: true }
    : { accepted: false, error: result.error, problems: result.problems };
}

function optionB(graph) {
  const result = fillRegisteredDefaults(graph, definitions);
  return { changed: result.changed, filled: result.filled, graph: result.graph };
}

const records = [];
for (const item of cases) {
  const graph = burstGraph(item.parameters);
  const entry = {
    id: item.id,
    note: item.note,
    parameters: item.parameters,
    validation: validation(graph),
    duration: duration(graph),
    saveReopen: saveReopen(graph),
    optionA: optionA(graph),
    optionB: { ...optionB(graph), graph: undefined },
  };
  // SDK commits only exist when the graph opened.
  const core = createAnaeCore(graph, definitions);
  if (core.ok) {
    const before = revisionOf(core.value);
    const unrelated = commit(core.value, before, [{ type: "output.set", output: graph.output }]);
    const afterUnrelated = revisionOf(core.value);
    const repairValue = item.id === "missing" ? 0.018 : item.parameters.duration;
    const repair = commit(core.value, afterUnrelated, [{
      type: "parameter.set", nodeId: fixed.nodeId, parameterId: "duration", value: repairValue,
    }]);
    entry.sdk = {
      opened: true,
      unrelatedCommit: { ok: unrelated.ok, error: unrelated.error ?? null, revisionBefore: before, revisionAfter: afterUnrelated },
      durationCommit: { ok: repair.ok, error: repair.error ?? null, revisionBefore: afterUnrelated, revisionAfter: revisionOf(core.value) },
    };
  } else {
    entry.sdk = { opened: false, error: core.error };
  }
  // The filled graph must open, analyse the documented duration and keep the
  // value when saved.
  const filled = optionB(graph);
  entry.optionBResult = {
    opens: (() => {
      const built = createAnaeCore(filled.graph, definitions);
      return built.ok ? { ok: true, revision: revisionOf(built.value) } : { ok: false, error: built.error };
    })(),
    duration: duration(filled.graph),
    saveReopen: saveReopen(filled.graph),
  };
  records.push(entry);
}

// A valid graph must be untouched by either option.
const valid = burstGraph({ duration: 0.06 });
const validFilled = fillRegisteredDefaults(valid, definitions);
const validRejected = rejectMissingRequired(valid);
const noChange = {
  optionBChanged: validFilled.changed,
  optionAFailures: validRejected.ok ? 0 : validRejected.problems.length,
  graphUnchanged: JSON.stringify(validFilled.graph) === JSON.stringify(valid),
};

// Invalid values that arrive through the SDK rather than through a file: the
// commit must be refused and the revision must stay where it was.
const rejectionCore = createAnaeCore(valid, definitions);
const sdkRejections = [];
if (rejectionCore.ok) {
  for (const [id, value] of [
    ["below-min", 0.004],
    ["above-max", 0.081],
    ["nan", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
    ["null", null],
  ]) {
    const before = revisionOf(rejectionCore.value);
    const result = rejectionCore.value.apply(command(before, [{
      type: "parameter.set", nodeId: fixed.nodeId, parameterId: "duration", value,
    }]));
    sdkRejections.push({
      id,
      value: Number.isFinite(value) ? value : String(value),
      ok: result.ok,
      error: result.ok ? null : result.error,
      revisionBefore: before,
      revisionAfter: revisionOf(rejectionCore.value),
    });
  }
  // Adding a node that is already out of range is refused the same way.
  const before = revisionOf(rejectionCore.value);
  const added = rejectionCore.value.apply(command(before, [{
    type: "node.add",
    node: {
      id: "burst-2", moduleId: "anae.noise-burst", moduleVersion: "0.1.0",
      layerId: "main", parameters: { duration: 0.004 },
    },
  }]));
  sdkRejections.push({
    id: "node-add-below-min",
    value: 0.004,
    ok: added.ok,
    error: added.ok ? null : added.error,
    revisionBefore: before,
    revisionAfter: revisionOf(rejectionCore.value),
  });
}

const byId = new Map(records.map((entry) => [entry.id, entry]));
const checks = [];
const check = (id, pass, detail = null) => checks.push({ id, pass: Boolean(pass), detail });

check("missing-graph-validates", byId.get("missing").validation.ok === true);
check("missing-analysis-rejects",
  byId.get("missing").duration.analysis.error?.code === "INVALID_GRAPH",
  byId.get("missing").duration.analysis);
check("missing-export-rejects",
  byId.get("missing").duration.export.error?.code === "INVALID_GRAPH",
  byId.get("missing").duration.export);
check("missing-save-reopen-ok", byId.get("missing").saveReopen.ok === true);
check("missing-sdk-unrelated-commit-ok", byId.get("missing").sdk.unrelatedCommit.ok === true);
check("missing-sdk-repair-commit-ok", byId.get("missing").sdk.durationCommit.ok === true);
check("explicit-default-analysis-0.018",
  byId.get("explicit-default").duration.analysis.seconds === 0.018,
  byId.get("explicit-default").duration.analysis);
check("explicit-valid-analysis-0.06",
  byId.get("explicit-valid").duration.analysis.seconds === 0.06,
  byId.get("explicit-valid").duration.analysis);
for (const id of ["below-min", "above-max", "nan", "infinity", "null"]) {
  check(`${id}-validation-rejects`, byId.get(id).validation.ok === false, byId.get(id).validation);
}
check("option-a-rejects-missing", byId.get("missing").optionA.accepted === false,
  byId.get("missing").optionA.error);
check("option-b-fills-missing", byId.get("missing").optionB.changed === true,
  byId.get("missing").optionB.filled);
check("option-b-filled-graph-opens", byId.get("missing").optionBResult.opens.ok === true);
check("option-b-filled-analysis-0.018",
  byId.get("missing").optionBResult.duration.analysis.seconds === 0.018,
  byId.get("missing").optionBResult.duration.analysis);
check("option-b-filled-save-reopen-stores-value",
  byId.get("missing").optionBResult.saveReopen.ok === true
  && byId.get("missing").optionBResult.saveReopen.serializedDuration === 0.018);
check("valid-graph-unchanged", noChange.optionBChanged === false && noChange.graphUnchanged === true, noChange);
check("sdk-rejects-invalid-values",
  sdkRejections.every((entry) => entry.ok === false && entry.revisionBefore === entry.revisionAfter),
  sdkRejections);

// Minimal failing graphs for the handoff; generated from the same builders so
// they cannot drift from the probe cases.
const failureFiles = new URL("../failures/", import.meta.url);
await mkdir(failureFiles, { recursive: true });
const failureGraphs = {
  "burst-missing-duration": burstGraph({}),
  "burst-out-of-range": burstGraph({ duration: 0.004 }),
};
for (const [name, graph] of Object.entries(failureGraphs)) {
  await writeFile(new URL(`${name}.soundgraph`, failureFiles), JSON.stringify(graph, null, 2) + "\n");
}

const comparison = {
  oldProjectOpensRaw: byId.get("missing").validation.ok === true,
  oldProjectOpensUnderA: byId.get("missing").optionA.accepted === true,
  oldProjectOpensUnderB: byId.get("missing").optionBResult.opens.ok === true,
  analysisBeforeRepair: byId.get("missing").duration.analysis,
  exportBeforeRepair: byId.get("missing").duration.export,
  analysisAfterB: byId.get("missing").optionBResult.duration,
  filledValueStoredOnSave: byId.get("missing").optionBResult.saveReopen.serializedDuration,
  validGraphUntouched: noChange,
};

const evidence = {
  generatedAt: new Date().toISOString(),
  backendId: "webaudio",
  mode: "offline",
  rate: fixed.sampleRateHz,
  channels: fixed.channels,
  exportSeconds: fixed.exportSeconds,
  seed: fixed.seed,
  nodeId: fixed.nodeId,
  graphId: fixed.graphId,
  cases: records,
  noChange,
  sdkRejections,
  comparison,
  failureGraphs: Object.keys(failureGraphs).map((name) => `work/m2-r-burst-duration/failures/${name}.soundgraph`),
  checks,
  passed: checks.every((entry) => entry.pass),
  render: "see run-chrome.mjs",
};
await mkdir(output, { recursive: true });
await writeFile(new URL("node-checks.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.passed) process.exitCode = 1;