// M2-R-13 v4 round trip: read the generated v4 project with the real editor
// reader, re-serialize it with the same wrapper the App save path writes, write
// the reopened file, and check the saved file still carries the definition
// sample slots and embedded material.
//
//   node work/batch2-20261206/tools/roundtrip-m2r13.mts
//
// Output:
//   evidence/m2r13/inputs/wrapped-v4-saved.json  (rendered by render-input*.json)
//   evidence/m2r13/roundtrip.json

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13");
const inputs = join(evidence, "inputs");
const repoRoot = join(here, "..", "..", "..");

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const readText = (path) => readFileSync(path, "utf8");
const readJson = (path) => JSON.parse(readText(path));
const moduleUrl = (path) => pathToFileURL(path).href;

const formalModule = await import(moduleUrl(join(repoRoot, "apps", "anae-editor", "src", "formal-project.ts")));
const { baseNodeDefinitions } = await import(moduleUrl(join(repoRoot, "apps", "anae-editor", "src", "engine.ts")));
const definitions = baseNodeDefinitions();

const sourcePath = join(inputs, "wrapped-v4.json");
const sourceText = readText(sourcePath);
const sourceHash = sha256(readText(sourcePath));

function valueOf(result) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const parsed = valueOf(formalModule.parseFormalProject(sourceText, definitions));
const project = parsed.project;
const savedText = formalModule.serializeFormalProject({
  format: "anae-project",
  fileVersion: 4,
  graph: project.graph,
  layout: project.layout,
  nodeNames: project.nodeNames,
  sampleBindings: project.sampleBindings,
  assets: project.assets,
  subgraphDefinitions: project.subgraphDefinitions,
});
const savedPath = join(inputs, "wrapped-v4-saved.json");
writeFileSync(savedPath, `${savedText}\n`, "utf8");

const reopened = valueOf(formalModule.parseFormalProject(readText(savedPath), definitions));
const expectedSampleAssetIds = formalModule.definitionSampleAssetIds(project.subgraphDefinitions);
const reopenedSampleAssetIds = formalModule.definitionSampleAssetIds(reopened.project.subgraphDefinitions);
const sourceHashAfter = sha256(readText(sourcePath));

const checks = [];
const record = (name, ok, expected, actual) => checks.push({ name, ok, expected, actual });
record(
  "the saved v4 project reopens with the same author graph",
  JSON.stringify(reopened.project.graph) === JSON.stringify(project.graph),
  "deep-equal author graph",
  { graphHashBefore: sha256(JSON.stringify(project.graph)), graphHashAfter: sha256(JSON.stringify(reopened.project.graph)) },
);
record(
  "the saved v4 project keeps 0.3.0 definitions and their sample slots",
  reopened.project.subgraphDefinitions.length === project.subgraphDefinitions.length
    && reopened.project.subgraphDefinitions[0].schemaVersion === "0.3.0"
    && reopenedSampleAssetIds.length === 1
    && reopenedSampleAssetIds[0] === expectedSampleAssetIds[0]
    && JSON.stringify(reopened.project.subgraphDefinitions[0].samples) === JSON.stringify(project.subgraphDefinitions[0].samples),
  "same definition list + samples[] assetId",
  {
    definitions: reopened.project.subgraphDefinitions.map(definition => `${definition.id}@${definition.version}:${definition.schemaVersion}`),
    sampleAssetIdsBefore: expectedSampleAssetIds,
    sampleAssetIdsAfter: reopenedSampleAssetIds,
  },
);
record(
  "the saved v4 project embeds exactly the material the definition slots reference",
  reopened.project.assets.length === 1
    && reopened.project.assets[0].assetId === expectedSampleAssetIds[0]
    && reopened.project.subgraphDefinitions[0].samples[0].assetId === expectedSampleAssetIds[0],
  "1 embedded asset with the content id",
  { assets: reopened.project.assets.map(asset => ({ assetId: asset.assetId, name: asset.name, bytes: asset.bytes.length })) },
);
record(
  "reading and re-serializing never rewrites the source project file",
  sourceHash === sourceHashAfter,
  sourceHash,
  sourceHashAfter,
);
record(
  "the saved file is a v4 wrapper whose definition version stays 0.3.0",
  (() => {
    const wrapper = JSON.parse(savedText);
    return wrapper.format === "anae-project" && wrapper.fileVersion === 4
      && wrapper.subgraphDefinitions[0].schemaVersion === "0.3.0";
  })(),
  { format: "anae-project", fileVersion: 4, definitionSchemaVersion: "0.3.0" },
  (() => {
    const wrapper = JSON.parse(savedText);
    return { format: wrapper.format, fileVersion: wrapper.fileVersion, definitionSchemaVersion: wrapper.subgraphDefinitions[0].schemaVersion };
  })(),
);

const allPassed = checks.every(check => check.ok);
const document = {
  schemaVersion: "anae-m2r13-roundtrip/v1",
  generatedAt: new Date().toISOString(),
  allPassed,
  checks,
  files: {
    source: { path: "inputs/wrapped-v4.json", sha256: sourceHash },
    saved: { path: "inputs/wrapped-v4-saved.json", sha256: sha256(readText(savedPath)) },
  },
};
mkdirSync(evidence, { recursive: true });
writeFileSync(join(evidence, "roundtrip.json"), `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed, checks: checks.length, failed: checks.filter(check => !check.ok).map(check => check.name) }, null, 2));
if (!allPassed) process.exitCode = 1;