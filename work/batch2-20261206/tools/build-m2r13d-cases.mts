// M2-R-13d fixtures: the same embedded sample declared under the old alias id
// versus under its content id, in four shapes (plain subgraph, nested subgraph,
// old v4 host binding, same content under two declared ids).
//
//   node work/batch2-20261206/tools/build-m2r13d-cases.mts
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r13d.mts

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r13d");
const inputs = join(evidence, "inputs");
mkdirSync(inputs, { recursive: true });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
const clone = (value) => JSON.parse(JSON.stringify(value));

const aliasId = "local-1234567890abcdef";
const aliasA = "local-aaaaaaaaaaaaaaaa";
const aliasB = "local-bbbbbbbbbbbbbbbb";

const wrapped = readJson(join(here, "../evidence/m2r13/inputs/wrapped-v4.json"));
const contentId = wrapped.assets[0].assetId;
const assetBytes = wrapped.assets[0].bytes;

function toAlias(project, idMap, graphId) {
  const next = clone(project);
  next.graph.graphId = graphId;
  next.assets = next.assets.map(asset => ({
    ...asset,
    assetId: idMap[asset.assetId] ?? asset.assetId,
  }));
  next.subgraphDefinitions = next.subgraphDefinitions.map(definition => ({
    ...definition,
    ...(definition.samples === undefined
      ? {}
      : { samples: definition.samples.map(slot => ({ ...slot, assetId: idMap[slot.assetId] ?? slot.assetId })) }),
  }));
  for (const binding of Object.values(next.sampleBindings ?? {})) {
    if (typeof binding === "object" && binding !== null && typeof binding.assetId === "string") {
      binding.assetId = idMap[binding.assetId] ?? binding.assetId;
    }
  }
  return next;
}

// 1) Plain subgraph: canonical vs alias.
writeJson(join(inputs, "canonical-v4.json"), wrapped);
writeJson(join(inputs, "alias-simple-v4.json"), toAlias(wrapped, { [contentId]: aliasId }, "m2r13d-alias-simple"));

// 2) Nested definition: canonical vs alias.
const nested = readJson(join(here, "../evidence/m2r13c/inputs/nested-multilayer-v4.json"));
writeJson(join(inputs, "canonical-nested-v4.json"), nested);
writeJson(join(inputs, "alias-nested-v4.json"), toAlias(nested, { [contentId]: aliasId }, "m2r13d-alias-nested"));

// 3) Old v4 top-level host binding: canonical vs alias declared id.
const host = readJson(join(here, "../evidence/m2r13/inputs/legacy-top-level-v4.json"));
writeJson(join(inputs, "canonical-host-v4.json"), host);
writeJson(join(inputs, "alias-host-v4.json"), toAlias(host, { [contentId]: aliasId }, "m2r13d-alias-host"));

// 4) One content shared by two declared ids vs the canonical one-content project.
function innerDefinition(id, slotId) {
  return {
    schemaVersion: "0.3.0", id, version: "0.1.0", description: "Alias multi fixture",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "hit", portId: "audioOut" } }],
    parameters: [], samples: [{ localNodeId: "hit", assetId: slotId }],
    nodes: [{ id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "local", parameters: { sampleId: 1 } }],
    connections: [],
  };
}
function multiProject(innerA, innerB, assets, graphId) {
  return {
    format: "anae-project", fileVersion: 4,
    graph: {
      schemaVersion: "0.2.0", graphId, revision: 0, seed: 42,
      layers: [{ id: "main", name: "Main", locked: false }],
      nodes: [
        { id: "callA", moduleId: innerA.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
        { id: "callB", moduleId: innerB.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
        { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
      ],
      connections: [
        { id: "a-mix", from: { nodeId: "callA", portId: "audioOut" }, to: { nodeId: "mix", portId: "in1" } },
        { id: "b-mix", from: { nodeId: "callB", portId: "audioOut" }, to: { nodeId: "mix", portId: "in2" } },
      ],
      timeline: [], output: { nodeId: "mix", portId: "audioOut" },
    },
    layout: {}, nodeNames: {}, sampleBindings: {},
    assets, subgraphDefinitions: [innerA, innerB],
  };
}
const canonicalMulti = multiProject(
  innerDefinition("anae.subgraph.m2r13d-inner-a", contentId),
  innerDefinition("anae.subgraph.m2r13d-inner-b", contentId),
  [{ assetId: contentId, name: "m2r13-hit.wav", mimeType: "audio/wav", bytes: assetBytes }],
  "m2r13d-canonical-multi",
);
const aliasMulti = multiProject(
  innerDefinition("anae.subgraph.m2r13d-inner-a", aliasA),
  innerDefinition("anae.subgraph.m2r13d-inner-b", aliasB),
  [
    { assetId: aliasA, name: "m2r13-hit.wav", mimeType: "audio/wav", bytes: assetBytes },
    { assetId: aliasB, name: "m2r13-hit.wav", mimeType: "audio/wav", bytes: assetBytes },
  ],
  "m2r13d-alias-multi",
);
writeJson(join(inputs, "canonical-multi-v4.json"), canonicalMulti);
writeJson(join(inputs, "alias-multi-v4.json"), aliasMulti);

const monoPairs = [
  ["alias-simple", "canonical"],
  ["alias-nested", "canonical-nested"],
  ["alias-host", "canonical-host"],
  ["alias-multi", "canonical-multi"],
];
const renders = [];
for (const [aliasName, canonicalName] of monoPairs) {
  renders.push({ name: aliasName, mode: "formal", projectFile: `inputs/${aliasName}-v4.json` });
  renders.push({ name: canonicalName, mode: "formal", projectFile: `inputs/${canonicalName}-v4.json` });
}
writeFileSync(join(evidence, "render-input.json"), `${JSON.stringify({
  durationSeconds: 0.25, sampleRateHz: 48000, channels: 1,
  outputDir: "work/batch2-20261206/evidence/m2r13d/render", isolate: true, renders,
}, null, 2)}\n`, "utf8");

const fileHash = (name) => sha256(readFileSync(join(inputs, name)));
const manifest = {
  generatedAt: new Date().toISOString(),
  declaredId: aliasId,
  contentId,
  pairs: monoPairs.map(([aliasName, canonicalName]) => ({
    aliasName, canonicalName,
    files: {
      [`${aliasName}-v4.json`]: fileHash(`${aliasName}-v4.json`),
      [`${canonicalName}-v4.json`]: fileHash(`${canonicalName}-v4.json`),
    },
  })),
  expected: { pairs: monoPairs.length, renders: renders.length, sameContentAliases: 2 },
};
writeJson(join(inputs, "manifest.json"), manifest);
console.log(JSON.stringify(manifest, null, 2));