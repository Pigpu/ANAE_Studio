// M2-R-13 migration evidence: run the two historical readers against a v4
// project that contains 0.3.0 definitions with internal sample slots.
//
//   node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
//
// Readers (copies pinned in evidence/m2r13/legacy-reader/):
//   published-50cc31d7  the shipped parser recorded by M2-R-07 (SHA-256
//                       50cc31d7...), taken from work/anae-m2r-main-20261206.
//   previous-2a0de26    the parser at the M2-R-13 baseline HEAD (SHA-256
//                       e0ea0394...), copied before this task edited it.
//
// The pinned sources are stored byte-for-byte. To run them in this checkout the
// probe writes `.patched/` copies whose only change is the package import
// specifier (relative -> absolute file URL of today's packages). That makes the
// dependency surface explicit: the pinned parser logic runs against the current
// SoundGraph package, while the rejection under test happens at the definition
// schemaVersion check before any graph work.
//
// Output: work/batch2-20261206/evidence/m2r13/legacy-reader/matrix.json

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13");
const readerRoot = join(evidence, "legacy-reader");
const inputs = join(evidence, "inputs");
const repoRoot = join(here, "..", "..", "..");
const outputFile = join(readerRoot, "matrix.json");

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const readText = (path) => readFileSync(path, "utf8");
const readJson = (path) => JSON.parse(readText(path));

const parserPackages = {
  contracts: pathToFileURL(join(repoRoot, "packages", "contracts", "src", "index.ts")).href,
  soundgraph: pathToFileURL(join(repoRoot, "packages", "soundgraph", "src", "index.ts")).href,
};

function patchImports(text) {
  return text.replace(
    /(["'])(?:\.\.\/){3}packages\/(contracts|soundgraph)\/src\/index\.ts\1/g,
    (_match, _quote, name) => `"${parserPackages[name]}"`,
  );
}

function prepareReader(name) {
  const sourceDir = join(readerRoot, name);
  const patchedDir = join(readerRoot, ".patched", name);
  mkdirSync(patchedDir, { recursive: true });
  for (const file of ["subgraph-project.ts", "formal-project.ts", "project-file.ts", "samples.ts", "canvas-interaction.ts"]) {
    const text = readText(join(sourceDir, file));
    writeFileSync(join(patchedDir, file), file === "samples.ts" || file === "canvas-interaction.ts" ? text : patchImports(text), "utf8");
  }
  return patchedDir;
}

function describeOutcome(result) {
  return result.ok
    ? { outcome: "accepted" }
    : { outcome: "rejected", code: result.error.code, message: result.error.message };
}

function extractDefinitionText(project) {
  return JSON.stringify(project.subgraphDefinitions[0]);
}

async function loadReader(name) {
  const patchedDir = prepareReader(name);
  const projectReader = await import(pathToFileURL(join(patchedDir, "subgraph-project.ts")).href);
  const formalReader = await import(pathToFileURL(join(patchedDir, "formal-project.ts")).href);
  const files = {};
  for (const file of ["subgraph-project.ts", "formal-project.ts", "project-file.ts"]) {
    files[file] = sha256(readText(join(readerRoot, name, file)));
  }
  return { name, files, ...projectReader, ...formalReader };
}

const wrappedProject = readJson(join(inputs, "wrapped-v4.json"));
const wrappedText = JSON.stringify(wrappedProject);
const legacyV4Project = readJson(join(inputs, "legacy-top-level-v4.json"));
const legacyV4Text = JSON.stringify(legacyV4Project);
const definition030 = wrappedProject.subgraphDefinitions[0];

// Experiment for the v4-vs-v5 decision: the *previous* reader accepts 0.2.0 and
// silently ignores an extra `samples` field. This project keeps every node plain
// so the result is not influenced by today's definition validator.
const silentLossDefinition = {
  schemaVersion: "0.2.0",
  id: "anae.subgraph.m2r13-silent-loss",
  version: "0.1.0",
  description: "0.2.0 definition carrying an ignored samples field",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
  parameters: [],
  nodes: [{ id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } }],
  connections: [],
  samples: [{ localNodeId: "hit", assetId: "a".repeat(64) }],
};
const silentLossProject = {
  format: "anae-project",
  fileVersion: 4,
  graph: {
    schemaVersion: "0.2.0",
    graphId: "m2r13-silent-loss",
    revision: 0,
    seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [{ id: "call", moduleId: silentLossDefinition.id, moduleVersion: silentLossDefinition.version, layerId: "main", parameters: {} }],
    connections: [],
    timeline: [],
    output: { nodeId: "call", portId: "audioOut" },
  },
  layout: {},
  nodeNames: {},
  sampleBindings: {},
  assets: [],
  subgraphDefinitions: [silentLossDefinition],
};
const silentLossText = JSON.stringify(silentLossProject);

// The silent-loss project expands plain nodes, so the reader needs the module
// catalog to resolve the gain ports. Kept minimal on purpose: it is the same
// shape the app registers for these modules.
const minimalDefinitions = [
  {
    id: "anae.gain", version: "0.1.0", description: "Gain",
    inputs: [{ id: "audioIn", kind: "audio" }, { id: "modulationIn", kind: "control" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "gain", description: "Gain", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
];

const sourceHashesBefore = {
  "inputs/wrapped-v4.json": sha256(readText(join(inputs, "wrapped-v4.json"))),
  "inputs/legacy-top-level-v4.json": sha256(readText(join(inputs, "legacy-top-level-v4.json"))),
};

const readers = [];
for (const name of ["published-50cc31d7", "previous-2a0de26"]) {
  const reader = await loadReader(name);
  const definition = JSON.parse(extractDefinitionText(wrappedProject));
  const previousSchemaProbe = reader.parseDefinitionValue(definition);

  const wrappedFormalProbe = reader.parseFormalProject(wrappedText, []);
  const legacyFormalProbe = reader.parseFormalProject(legacyV4Text, []);
  const silentFormalProbe = reader.parseFormalProject(silentLossText, minimalDefinitions);

  let silentAcceptedFields = null;
  let silentReserializedContainsSamples = null;
  if (silentFormalProbe.ok) {
    const acceptedDefinition = silentFormalProbe.value.project.subgraphDefinitions[0];
    silentAcceptedFields = Object.keys(acceptedDefinition ?? {}).sort();
    const reserialized = JSON.stringify({
      format: "anae-project",
      fileVersion: 4,
      graph: silentFormalProbe.value.project.graph,
      layout: silentFormalProbe.value.project.layout,
      nodeNames: silentFormalProbe.value.project.nodeNames,
      sampleBindings: silentFormalProbe.value.project.sampleBindings,
      assets: silentFormalProbe.value.project.assets,
      subgraphDefinitions: silentFormalProbe.value.project.subgraphDefinitions,
    });
    silentReserializedContainsSamples = reserialized.includes('"samples"');
  }

  readers.push({
    reader: name,
    files: reader.files,
    probes: {
      M1_definition030: {
        input: "wrapped-v4.json subgraphDefinitions[0] (schemaVersion 0.3.0, samples[1])",
        ...describeOutcome(previousSchemaProbe),
      },
      M2_wrappedV4: {
        input: "wrapped-v4.json (v4 wrapper + 0.3.0 definition + embedded asset)",
        ...describeOutcome(wrappedFormalProbe),
      },
      M3_legacyV4: {
        input: "legacy-top-level-v4.json (v4 wrapper, top-level sample binding, no definitions)",
        ...describeOutcome(legacyFormalProbe),
      },
      M4_020WithSamples: {
        input: "0.2.0 definition carrying an extra samples field (silent-loss experiment)",
        ...describeOutcome(silentFormalProbe),
        acceptedDefinitionFields: silentAcceptedFields,
        reserializedContainsSamples: silentReserializedContainsSamples,
      },
    },
  });
}

const sourceHashesAfter = {
  "inputs/wrapped-v4.json": sha256(readText(join(inputs, "wrapped-v4.json"))),
  "inputs/legacy-top-level-v4.json": sha256(readText(join(inputs, "legacy-top-level-v4.json"))),
};

const unchanged = Object.keys(sourceHashesBefore).every(key => sourceHashesBefore[key] === sourceHashesAfter[key]);
const published = readers.find(reader => reader.reader === "published-50cc31d7");
const previous = readers.find(reader => reader.reader === "previous-2a0de26");

const matrix = {
  schemaVersion: "anae-m2r13-legacy-reader-matrix/v1",
  generatedAt: new Date().toISOString(),
  environment: { node: process.version, platform: `${process.platform} ${process.arch}`, repoRoot },
  caveat: "Pinned parsers run against the current packages/soundgraph (import specifiers patched to absolute file URLs). The 0.3.0 rejection happens at the definition schemaVersion check, before graph expansion, so current SoundGraph behavior cannot change the outcome.",
  inputs: sourceHashesBefore,
  readers,
  sourceFilesUnchanged: unchanged,
  decisionInputs: {
    publishedRejects030: published.probes.M1_definition030.outcome === "rejected",
    previousRejects030: previous.probes.M1_definition030.outcome === "rejected",
    previousAcceptsLegacyV4: previous.probes.M3_legacyV4.outcome === "accepted",
    previousSilentFieldLossOn020:
      previous.probes.M4_020WithSamples.outcome === "accepted"
      && previous.probes.M4_020WithSamples.reserializedContainsSamples === false,
    publishedRejects020WithSamples: published.probes.M4_020WithSamples.outcome === "rejected",
  },
};

mkdirSync(readerRoot, { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(matrix, null, 2)}\n`, "utf8");
console.log(JSON.stringify(matrix, null, 2));