// M2-R-03 shared fill entry: Node-side checks and project-file fixtures.
//
// Writes one .soundgraph project per file case, then for every case runs the
// prototype open and duration analysis, and records the source graph, revision,
// locks and history. The save-semantics comparison and the cross-host check are
// also here; rendering and preview run in run-chrome.mjs.
//
//   node work/m2-r-fill-entry/probe/run-node.mjs

import { mkdir, writeFile } from "node:fs/promises";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { parseProject, serializeProject } from "../../../apps/anae-editor/src/project-file.ts";
import { cases, fixed } from "./cases.mjs";
import { createFillEngine } from "./engine.mjs";
import { prepareExecution } from "./prepare.mjs";

const definitions = baseNodeDefinitions();
const layout = { [fixed.nodeId]: { x: 0, y: 0 } };
const output = new URL("../results/", import.meta.url);
const projects = new URL("../projects/", import.meta.url);
await mkdir(output, { recursive: true });
await mkdir(projects, { recursive: true });

const projectText = new Map();
for (const item of cases) {
  if (!item.inProject) continue;
  const text = serializeProject(item.graph, layout);
  await writeFile(new URL(`${item.id}.soundgraph`, projects), text + "\n");
  projectText.set(item.id, text);
}

function runCase(item) {
  const engine = createFillEngine(item.graph, definitions);
  const open = engine.open();
  const analysis = open.ok ? engine.analyze(fixed.sampleRateHz) : { ok: false, error: open.error };
  const report = engine.report();
  const duration = analysis.ok ? analysis.analysis : null;
  return {
    id: item.id,
    open: {
      ok: open.ok,
      fills: open.fills ?? [],
      derivedDuration: open.ok ? open.derivedDuration : null,
      error: open.ok ? null : open.error,
    },
    analysis: {
      ok: analysis.ok,
      analysis: analysis.analysis,
      export: analysis.export,
      error: analysis.ok ? null : analysis.error,
      durationSeconds: duration?.kind === "finite" ? duration.seconds : null,
    },
    source: {
      unchanged: report.sourceUnchanged,
      revision: report.sourceRevision,
      derivedRevision: report.derivedRevision,
      historyLength: report.historyLength,
      purposes: report.purposes,
      locks: report.sourceLocks,
      derivedLocks: report.derivedLocks,
    },
  };
}

const records = cases.map(runCase);
const byId = new Map(records.map((record) => [record.id, record]));

// --- Save semantics -------------------------------------------------------
const missing = cases.find((item) => item.id === "missing");
const originalText = projectText.get("missing");
const reopenedOriginal = parseProject(originalText, definitions);
const keptOriginal = parseProject(originalText, definitions);
const afterEverything = serializeProject(keptOriginal.ok ? keptOriginal.project.graph : missing.graph, layout);

const prepared = prepareExecution(missing.graph, definitions, { purpose: "save" });
const savedText = serializeProject(prepared.derived, layout);
const savedParse = parseProject(savedText, definitions);
const savedGraph = savedParse.ok ? savedParse.project.graph : null;
const savedEngine = savedGraph === null ? null : createFillEngine(savedGraph, definitions);
const savedOpen = savedEngine?.open() ?? null;
const savedAnalysis = savedEngine?.analyze(fixed.sampleRateHz) ?? null;

const noRuleEngine = createFillEngine(missing.graph, definitions, { rules: [] });
const noRuleOpen = noRuleEngine.open();
const noRuleAnalysis = noRuleEngine.analyze(fixed.sampleRateHz);
const crossHost = {
  opens: noRuleOpen.ok,
  fills: noRuleOpen.fills ?? [],
  analysisOk: noRuleAnalysis.ok,
  analysis: noRuleAnalysis.ok ? noRuleAnalysis.analysis : null,
  export: noRuleAnalysis.ok ? noRuleAnalysis.export : null,
  error: noRuleAnalysis.ok ? null : noRuleAnalysis.error,
};

const saveSemantics = {
  keepOriginal: {
    fileUnchanged: afterEverything === originalText,
    reopened: reopenedOriginal.ok,
    sourceRevision: missing.graph.revision,
    filledInExecutionOnly: byId.get("missing").open.fills.length > 0,
    crossHostWithoutRule: crossHost,
  },
  writeOnExplicitSave: {
    savedContainsDuration: savedGraph?.nodes[0]?.parameters?.duration ?? null,
    savedRevision: savedGraph?.revision ?? null,
    reopened: savedParse.ok,
    fillsOnReopen: savedOpen?.fills?.length ?? null,
    analysis: savedAnalysis?.ok === true ? savedAnalysis.analysis : { error: savedAnalysis?.error ?? null },
  },
};

// --- Checks ---------------------------------------------------------------
const checks = [];
const check = (id, pass, detail = null) => checks.push({ id, pass: Boolean(pass), detail });

check("missing-fills-catalog-default",
  byId.get("missing").open.ok && byId.get("missing").open.fills.length === 1
  && byId.get("missing").open.fills[0].value === 0.018
  && byId.get("missing").open.fills[0].source === "module-catalog-default",
  byId.get("missing").open.fills);
check("missing-analysis-0.018", byId.get("missing").analysis.durationSeconds === 0.018,
  byId.get("missing").analysis);
check("missing-source-unchanged", byId.get("missing").source.unchanged === true);
check("missing-revision-unchanged", byId.get("missing").source.revision === 0
  && byId.get("missing").source.derivedRevision === 0);
check("missing-history-empty", byId.get("missing").source.historyLength === 0);
check("missing-all-purposes-shared",
  ["open", "duration"].every((purpose) => byId.get("missing").source.purposes.includes(purpose)),
  byId.get("missing").source.purposes);

check("explicit-default-no-fill", byId.get("explicit-0.018").open.fills.length === 0
  && byId.get("explicit-0.018").analysis.durationSeconds === 0.018);
check("explicit-valid-no-fill", byId.get("explicit-0.06").open.fills.length === 0
  && byId.get("explicit-0.06").analysis.durationSeconds === 0.06);

check("locked-fills-and-keeps-locks",
  byId.get("locked-missing").open.ok
  && byId.get("locked-missing").open.fills.length === 1
  && byId.get("locked-missing").source.locks[0].locked === true
  && byId.get("locked-missing").source.derivedLocks[0].locked === true
  && byId.get("locked-missing").source.unchanged === true,
  byId.get("locked-missing").source);

for (const id of ["out-of-range", "null", "nan", "infinity", "unknown-version", "unknown-module"]) {
  const record = byId.get(id);
  check(`${id}-rejected`, record.analysis.ok === false && record.open.ok === false,
    { open: record.open, analysis: record.analysis });
  check(`${id}-not-filled`, record.open.fills.length === 0, record.open.fills);
}

check("keep-original-file-unchanged", saveSemantics.keepOriginal.fileUnchanged === true);
check("keep-original-cross-host-fails",
  crossHost.opens === true && crossHost.fills.length === 0
  && crossHost.analysisOk === false && crossHost.error?.code === "INVALID_GRAPH",
  crossHost);
check("write-on-save-stores-0.018",
  saveSemantics.writeOnExplicitSave.savedContainsDuration === 0.018
  && saveSemantics.writeOnExplicitSave.fillsOnReopen === 0
  && saveSemantics.writeOnExplicitSave.analysis.kind === "finite"
  && saveSemantics.writeOnExplicitSave.analysis.seconds === 0.018,
  saveSemantics.writeOnExplicitSave);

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
  saveSemantics,
  checks,
  passed: checks.every((entry) => entry.pass),
  render: "see run-chrome.mjs",
};
await writeFile(new URL("node-checks.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.passed) process.exitCode = 1;