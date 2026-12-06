// M2-R-13d WAV analysis: an old declared id and the verified content id must
// render byte-identical audio through the formal path.
//
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r13d.mts

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWavs, describeComparison, readWavFile } from "../../../work/m2-r-07-09/tools/wav.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r13d");
const renderDir = join(evidence, "render");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8"));
const byName = new Map(results.renders.map(render => [render.name, render]));
const load = (name) => {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return { entry, wav: readWavFile(join(renderDir, entry.wav)) };
};
const manifest = JSON.parse(readFileSync(join(evidence, "inputs/manifest.json"), "utf8"));
const fileHash = (name) => sha256(readFileSync(join(evidence, "inputs", name)));

const pairs = [];
for (const pair of manifest.pairs) {
  const a = load(pair.aliasName).wav;
  const b = load(pair.canonicalName).wav;
  const comparison = compareWavs(a, b);
  pairs.push({
    aliasName: pair.aliasName,
    canonicalName: pair.canonicalName,
    ...comparison,
    detail: describeComparison(comparison),
  });
}
const fileHashesStable = manifest.pairs.every(pair => (
  Object.entries(pair.files).every(([name, hash]) => fileHash(name) === hash)
));
const checks = {
  allAliasPairsByteIdentical: pairs.every(pair => pair.byteIdentical === true),
  allAliasRendersProduced: manifest.pairs.every(pair => byName.get(pair.aliasName)?.ok === true),
  sourceFilesUnchanged: fileHashesStable,
  pairCount: pairs.length === manifest.expected.pairs,
  renderedCount: results.renders.filter(render => render.ok).length === manifest.expected.renders,
};
const analysis = {
  analysis: "m2-r-13d-embedded-alias",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json && node work/batch2-20261206/tools/analyze-m2r13d.mts",
  runConditions: {
    backend: "webaudio", executionPath: "plan (formal adapter)", mode: "offline",
    sampleRateHz: 48000, channels: 1, browser: "Chrome 158 headless-new",
  },
  declaredId: manifest.declaredId,
  contentId: manifest.contentId,
  pairs,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, checks, pairs: pairs.map(pair => ({ pair: pair.aliasName, byteIdentical: pair.byteIdentical })) }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;