import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { parseFormalProject, resolveFormalProjectSampleUsage } from "../../../apps/anae-editor/src/formal-project.ts";

const evidence = new URL("../evidence/m2r13d/", import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, evidence), "utf8"));
const write = (path, record) => writeFileSync(new URL(path, evidence), JSON.stringify(record, null, 2) + "\n");
const project = read("inputs/canonical-v4.json");
const otherProject = read("../m2r13c/inputs/stereo-multi-v4.json");
const assetA = project.assets[0];
const assetB = otherProject.assets.find(asset => asset.assetId !== assetA.assetId);
const contentA = createHash("sha256").update(Buffer.from(assetA.bytes, "base64")).digest("hex");
const contentB = createHash("sha256").update(Buffer.from(assetB.bytes, "base64")).digest("hex");
const declarationA = "local-1234567890abcdef";
assert.equal(assetA.assetId, contentA);
assert.notEqual(contentA, contentB);
project.graph.graphId = "m2r13d-alias-overlaps-content";
project.assets = [
  { ...assetA, assetId: declarationA },
  { ...assetB, assetId: contentA },
];
for (const definition of project.subgraphDefinitions) {
  for (const slot of definition.samples ?? []) {
    if (slot.assetId === contentA) slot.assetId = declarationA;
  }
}
write("tl-alias-overlap-project.json", project);
const parsed = parseFormalProject(JSON.stringify(project), baseNodeDefinitions());
assert.equal(parsed.ok, true, JSON.stringify(parsed.error));
const resolved = new Map([
  [declarationA, { assetId: contentA, handle: 1 }],
  [contentA, { assetId: contentB, handle: 2 }],
]);
const usage = resolveFormalProjectSampleUsage(parsed.value.project, resolved);
write("tl-alias-overlap-probe.json", {
  acceptedV4: true,
  declarations: [
    { declares: declarationA, byteHash: contentA },
    { declares: contentA, byteHash: contentB },
  ],
  requestedSlot: declarationA,
  normalizedSlotIds: usage.remappedDefinitions.flatMap(definition => definition.samples?.map(slot => slot.assetId) ?? []),
  loadedContentIds: [...usage.trialSampleAssets.keys()],
  missingInternalSamples: usage.missingInternalSamples,
  expected: { loadedReferencedAsset: true },
  actual: { loadedReferencedAsset: usage.trialSampleAssets.has(contentA) },
});
write("tl-alias-overlap-render.json", {
  durationSeconds: 0.25, sampleRateHz: 48000, channels: 1, isolate: true,
  outputDir: "work/batch2-20261206/evidence/m2r13d/tl-alias-overlap-render",
  renders: [
    { name: "canonical", mode: "formal", projectFile: "inputs/canonical-v4.json" },
    { name: "alias-overlap", mode: "formal", projectFile: "tl-alias-overlap-project.json" },
  ],
});
console.log(JSON.stringify({ acceptedV4: true, contentA, contentB, loaded: [...usage.trialSampleAssets.keys()] }, null, 2));
