// M2-R-07 old-reader probe.
//
// The historical measurement in old-reader-result.json was captured before
// apps/anae-editor/src/subgraph-project.ts was extended to accept 0.2.0
// definitions; its parser SHA-256 is recorded in that file. This script now
// imports the current parser, so by default it only prints what the current
// reader does and never overwrites the historical evidence. Pass `--record`
// only when intentionally re-recording against a pinned old parser.
//
// Run: node work/m2-r-07-09/legacy-reader/probe.mjs [--record]

import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const read = async (name) => readFile(new URL(name, import.meta.url), "utf8");

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const parserPath = new URL("../../../apps/anae-editor/src/subgraph-project.ts", import.meta.url);
const parserSource = await readFile(parserPath, "utf8");

const definitionText = await read("v2-definition.json");
const definition = JSON.parse(definitionText);

const project = {
  format: "anae-project",
  fileVersion: 4,
  graph: {
    schemaVersion: "0.2.0",
    graphId: "legacy-reader-probe",
    revision: 1,
    seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [
      {
        id: "call-a",
        moduleId: definition.id,
        moduleVersion: definition.version,
        parameters: {},
      },
    ],
    connections: [],
    timeline: [],
    output: { nodeId: "call-a", portId: definition.outputs[0].id },
  },
  layout: { "call-a": { x: 10, y: 20 } },
  nodeNames: { "call-a": "Call" },
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [definition],
};
const projectText = JSON.stringify(project, null, 2);

const { parseDefinitionValue, parseCandidateProject } = await import("../../../apps/anae-editor/src/subgraph-project.ts");
const { parseFormalProject } = await import("../../../apps/anae-editor/src/formal-project.ts");

const describe = (result) => result.ok
  ? { outcome: "accepted", value: result.value }
  : { outcome: "rejected", code: result.error.code, message: result.error.message, path: result.error.path ?? null };

const record = process.argv.includes("--record");
const definitionResult = describe(parseDefinitionValue(definition, "subgraphDefinitions[0]"));
const formalResult = describe(parseFormalProject(projectText, []));

const report = {
  probe: "m2-r-07 legacy reader vs 0.2.0 subgraph definition",
  mode: record ? "record" : "inspect-current-reader",
  note: record
    ? "Only run with --record against a pinned old parser; the historical file was recorded before the parser change."
    : "This imports the current parser after the 0.2.0 reader change. The historical old-reader evidence is old-reader-result.json (pinned parser sha256 50cc31d7…); this run does not overwrite it.",
  parser: {
    path: "apps/anae-editor/src/subgraph-project.ts",
    symbol: "parseDefinitionValue / parseCandidateProject",
    sha256: sha256(parserSource),
  },
  formalParser: {
    path: "apps/anae-editor/src/formal-project.ts",
    symbol: "parseFormalProject",
  },
  newDefinitionSchemaVersion: definition.schemaVersion,
  definitionEntry: definitionResult,
  formalProjectRead: formalResult,
  sourceDefinitionFileUnchanged: sha256(definitionText) === sha256(await read("v2-definition.json")),
  dataLossRisk: definitionResult.outcome === "accepted"
    ? "reader accepted the 0.2.0 definition: check whether fields were dropped"
    : "reader rejected the file before creating a project value",
};

if (record) {
  const output = new URL("old-reader-result.json", import.meta.url);
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}
console.log(JSON.stringify(report, null, 2));