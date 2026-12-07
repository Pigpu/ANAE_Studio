// M2-R-14a: compatibility probe for approved legacy definition shapes in
// existing v4 projects.
//
// For every real fixture:
//   1. read it with the public parseV4Project (packages/sdk only);
//   2. check the normalized public document (0.1.0 -> unified port view, 0.3.0
//      samples preserved);
//   3. write it back with serializeV4Project and re-read (semantics equal);
//   4. assert the existing application v4 reader (apps/anae-editor) accepts the
//      round-tripped file and expands to the same graph as the original file.
//
// This probe is evidence tooling, so it may import the app reader; the public
// SDK and the test suite stay packages-only.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeDefinition } from "../../../packages/contracts/src/index.ts";
import {
  builtinModuleDefinitions, expandSubgraphDocument, parseV4Project, serializeV4Project,
  v4ProjectToDocument,
} from "../../../packages/sdk/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { parseFormalProject } from "../../../apps/anae-editor/src/formal-project.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const evidence = join(root, "work", "batch3-20261206", "evidence", "m2r14");
const compat = join(evidence, "compat");
const inputs = join(compat, "inputs");
mkdirSync(inputs, { recursive: true });
const appModules: readonly NodeDefinition[] = baseNodeDefinitions();
const publicModules: readonly NodeDefinition[] = builtinModuleDefinitions;

interface Fixture {
  readonly id: string;
  readonly file: string;
  readonly expectLegacy: boolean;
  readonly renderPair: boolean;
}

const fixtures: readonly Fixture[] = [
  { id: "v4-pilot", file: "tests/fixtures/handoff/v4-pilot.soundgraph.json", expectLegacy: true, renderPair: true },
  { id: "chain-project", file: "work/m2-r-07-09/cases/chain-project.json", expectLegacy: false, renderPair: false },
  { id: "empty-mixer-project", file: "work/m2-r-07-09/cases/empty-mixer-project.json", expectLegacy: false, renderPair: false },
  { id: "mixed-definitions", file: "work/batch2-20261206/evidence/m2r13/inputs/mixed-definitions-v4.json", expectLegacy: false, renderPair: false },
  { id: "wrapped-independent", file: "work/batch2-20261206/evidence/m2r13b/inputs/wrapped-independent-v4.json", expectLegacy: false, renderPair: false },
  { id: "m2r10-editor-revision-13", file: "work/batch3-20261206/evidence/m2r10/saved/anae-editor-revision-13-v4.soundgraph.json", expectLegacy: false, renderPair: false },
  { id: "m2r10-plan-mix", file: "tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json", expectLegacy: true, renderPair: true },
  { id: "m2r10-minimal-host-sample", file: "work/batch3-20261206/evidence/m2r10/inputs/minimal-host-sample-v4.json", expectLegacy: false, renderPair: false },
];

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function definitionShapeRows(project: { readonly subgraphDefinitions: readonly { schemaVersion: string; id: string; version: string; outputs?: readonly { source?: unknown }[]; inputs?: readonly { targets?: readonly unknown[] }[]; samples?: readonly unknown[] }[] }) {
  return project.subgraphDefinitions.map((definition) => ({
    id: definition.id,
    version: definition.version,
    schemaVersion: definition.schemaVersion,
    outputSources: (definition.outputs ?? []).map((port) => port.source !== undefined),
    inputTargetCounts: (definition.inputs ?? []).map((port) => port.targets?.length ?? 0),
    samples: definition.samples?.length ?? 0,
  }));
}

const rows: Record<string, unknown>[] = [];
const renderPairs: Record<string, unknown>[] = [];
for (const fixture of fixtures) {
  const absolute = join(root, fixture.file);
  const portable = fixture.file;
  const row: Record<string, unknown> = { id: fixture.id, file: portable, exists: existsSync(absolute) };
  if (!existsSync(absolute)) {
    rows.push({ ...row, ok: false, error: "fixture missing" });
    continue;
  }
  const text = readFileSync(absolute, "utf8");
  const originalJson = readJson(absolute) as Record<string, unknown>;
  const originalDefinitions = Array.isArray(originalJson.subgraphDefinitions) ? originalJson.subgraphDefinitions : [];
  row.originalDefinitionVersions = (originalDefinitions as { schemaVersion?: string }[]).map((definition) => definition.schemaVersion);

  // 1) public read (no module catalog needed: shape + exact definition rules).
  const parsed = parseV4Project(text);
  if (!parsed.ok) {
    rows.push({ ...row, ok: false, error: `${parsed.error.code}: ${parsed.error.message} @ ${parsed.error.path ?? ""}` });
    continue;
  }
  const project = parsed.value.project;
  const document = v4ProjectToDocument(project);
  row.readOk = true;
  row.definitionsAfterRead = definitionShapeRows(project);
  row.legacyNormalized = project.subgraphDefinitions.filter((definition) => {
    const source = originalDefinitions.find((item) => {
      const candidate = item as { id?: string; version?: string };
      return candidate.id === definition.id && candidate.version === definition.version;
    }) as { schemaVersion?: string } | undefined;
    return source?.schemaVersion === "0.1.0" && definition.schemaVersion === "0.2.0";
  }).length;
  row.legacyStillPresent = project.subgraphDefinitions.some((definition) => definition.schemaVersion === "0.1.0");
  row.legacyExpected = fixture.expectLegacy;
  row.samplesPreserved = project.subgraphDefinitions
    .filter((definition) => definition.schemaVersion === "0.3.0")
    .every((definition) => Array.isArray((definition as { samples?: unknown[] }).samples));
  row.warnings = parsed.value.diagnostics.map((item) => ({ code: item.code, path: item.path ?? null }));

  // 2) public write (with the bundled module catalog when every internal node is
  //    registered; otherwise the module-less structural writer path).
  let written = serializeV4Project(document, publicModules);
  let writeMode = "modules";
  if (!written.ok) {
    written = serializeV4Project(document);
    writeMode = "structural";
  }
  if (!written.ok) {
    rows.push({ ...row, ok: false, error: `serialize: ${written.error.code}: ${written.error.message} @ ${written.error.path ?? ""}` });
    continue;
  }
  row.writeMode = writeMode;
  const writtenJson = JSON.parse(written.value) as Record<string, unknown>;
  const writtenDefinitions = (writtenJson.subgraphDefinitions as Record<string, unknown>[]) ?? [];
  row.writtenDefinitionVersions = writtenDefinitions.map((definition) => definition.schemaVersion);
  // M2-R-14c: the default save keeps every definition's original schemaVersion;
  // legacy 0.1.0 shapes keep their top-level output and no outputs[].source.
  const originalVersions = (originalDefinitions as { schemaVersion?: string }[]).map((definition) => definition.schemaVersion);
  row.writtenSchemaVersionsMatchOriginal = equal(row.writtenDefinitionVersions, originalVersions);
  row.writtenLegacyPreserved = (originalDefinitions as { schemaVersion?: string }[]).every((definition, index) => {
    if (definition.schemaVersion !== "0.1.0") return true;
    const writtenDefinition = writtenDefinitions[index] as Record<string, any>;
    return writtenDefinition.schemaVersion === "0.1.0"
      && writtenDefinition.output !== undefined
      && (writtenDefinition.outputs?.[0] as Record<string, unknown> | undefined)?.source === undefined;
  });
  row.writtenTargetsAreEndpoints = writtenDefinitions.every((definition) => (
    ((definition.inputs as { targets?: { nodeId?: string; portId?: string }[] }[] | undefined) ?? [])
      .every((port) => (port.targets ?? []).every((target) => typeof target.nodeId === "string" && typeof target.portId === "string"))
  ));

  // 3) public re-read: normalized document must be identical.
  const reread = parseV4Project(written.value);
  if (!reread.ok) {
    rows.push({ ...row, ok: false, error: `re-read: ${reread.error.code}: ${reread.error.message} @ ${reread.error.path ?? ""}` });
    continue;
  }
  const rereadDocument = v4ProjectToDocument(reread.value.project);
  row.reparseDefinitionsEqual = equal(rereadDocument.subgraphDefinitions, document.subgraphDefinitions);
  row.reparseGraphEqual = equal(rereadDocument.graph, document.graph);
  row.reparseAssetsEqual = equal(rereadDocument.assets, document.assets);
  row.reparseLayoutEqual = equal(rereadDocument.layout, document.layout);
  row.reparseNamesEqual = equal(rereadDocument.nodeNames, document.nodeNames);
  row.reparseBindingsEqual = equal(rereadDocument.sampleBindings, document.sampleBindings);
  row.reparseProvenanceEqual = equal(rereadDocument.definitionFormats, document.definitionFormats);

  // 4) the existing app v4 reader must accept and expand the written file to the
  //    same graph as the original file (both files are approved v4).
  const appOriginal = parseFormalProject(text, appModules);
  const appWritten = parseFormalProject(written.value, appModules);
  row.appReadOriginalOk = appOriginal.ok;
  row.appReadWrittenOk = appWritten.ok;
  if (!appOriginal.ok) row.appOriginalError = appOriginal.error.message;
  if (!appWritten.ok) row.appWrittenError = appWritten.error.message;
  row.appExpandedGraphEqual = appOriginal.ok && appWritten.ok
    ? equal(appOriginal.value.graph, appWritten.value.graph)
    : false;
  const publicExpanded = expandSubgraphDocument(document, publicModules, { requireSamplesBound: false });
  row.publicExpansionOk = publicExpanded.ok;
  row.publicExpansionSources = publicExpanded.ok ? publicExpanded.value.sources.length : 0;
  row.ok = Boolean(row.readOk && row.reparseDefinitionsEqual && row.reparseGraphEqual
    && row.appReadWrittenOk && row.appExpandedGraphEqual && !row.legacyStillPresent
    && row.writtenSchemaVersionsMatchOriginal === true && row.writtenLegacyPreserved === true
    && row.reparseProvenanceEqual === true);

  if (fixture.renderPair) {
    const originalFile = `${fixture.id}-original.json`;
    const roundtripFile = `${fixture.id}-roundtrip.json`;
    writeFileSync(join(inputs, originalFile), `${JSON.stringify(JSON.parse(text), null, 2)}\n`, "utf8");
    writeFileSync(join(inputs, roundtripFile), `${written.value.trim()}\n`, "utf8");
    renderPairs.push({
      name: fixture.id,
      originalFile: `inputs/${originalFile}`,
      roundtripFile: `inputs/${roundtripFile}`,
      definitionsBefore: row.definitionsAfterRead,
      writeMode,
    });
  }
  rows.push(row);
}

const allOk = rows.every((row) => row.ok === true);
const matrix = {
  schema: "anae-m2r-14a-v4-compat/v2",
  generatedBy: "work/batch3-20261206/tools/m2r14a-compat.mts",
  publicRead: "packages/sdk parseV4Project (no app import)",
  appReader: "apps/anae-editor parseFormalProject + baseNodeDefinitions",
  writeShape: {
    legacy: "M2-R-14c: unmigrated 0.1.0 definitions keep schemaVersion 0.1.0 and the legacy file shape (top-level output, no outputs[].source); the runtime view stays normalized. migrateDocumentDefinitions() is the explicit migration to 0.2.0.",
    current: "0.2.0 definitions written unchanged; 0.3.0 definitions keep schemaVersion 0.3.0 and samples[]",
    targets: "inputs[].targets are the approved endpoint {nodeId,portId} objects",
  },
  fixtures: rows,
  renderPairs,
  allOk,
};
writeFileSync(join(compat, "compat-matrix.json"), `${JSON.stringify(matrix, null, 2)}\n`, "utf8");
if (renderPairs.length > 0) {
  writeFileSync(join(compat, "render-input.json"), `${JSON.stringify({
    durationSeconds: 0.6,
    sampleRateHz: 48000,
    channels: 1,
    outputDir: "work/batch3-20261206/evidence/m2r14/compat/wav",
    // Alternate ports so this evidence run can coexist with a studio dev server
    // on the default 5193/9356 pair.
    harness: { vitePort: 5293, chromePort: 9456 },
    renders: renderPairs.flatMap((pair) => [
      { name: `${pair.name}-original`, mode: "formal", projectFile: pair.originalFile, durationSeconds: 0.6 },
      { name: `${pair.name}-roundtrip`, mode: "formal", projectFile: pair.roundtripFile, durationSeconds: 0.6 },
    ]),
  }, null, 2)}\n`, "utf8");
}
console.log(JSON.stringify({
  allOk,
  fixtures: rows.map((row) => ({ id: row.id, ok: row.ok, legacyNormalized: row.legacyNormalized, appReadWrittenOk: row.appReadWrittenOk, writeMode: row.writeMode })),
  renderPairs: renderPairs.length,
}, null, 2));
if (!allOk) process.exitCode = 1;