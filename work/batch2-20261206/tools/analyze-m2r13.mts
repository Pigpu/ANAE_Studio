// M2-R-13 WAV analysis: compares the browser renders produced by
// work/m2-r-07-09/tools/render.mjs for the v4 projects with definition-local
// samples.
//
//   node work/batch2-20261206/tools/analyze-m2r13.mts
//
// Inputs:  evidence/m2r13/render/run1/{results.json,*.wav}
//          evidence/m2r13/render/run2/{results.json,*.wav}
// Output:  evidence/m2r13/wav-analysis.json
//
// The run1/run2 render inputs are identical except for the output directory:
// each render starts on a freshly navigated page (isolate: true) and each run
// starts a new Chrome + vite pair, so equal sha256 values are cold-session
// reopen evidence.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13");
const repoRoot = join(here, "..", "..", "..");
const run1Dir = join(evidence, "render", "run1");
const run2Dir = join(evidence, "render", "run2");
const inputsDir = join(evidence, "inputs");
const outputFile = join(evidence, "wav-analysis.json");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readText = (path) => readFileSync(path, "utf8");
const readJson = (path) => JSON.parse(readText(path));

const wavModule = await import(pathToFileURL(join(repoRoot, "work", "m2-r-07-09", "tools", "wav.mjs")).href);
const { parseWav } = wavModule;

const checks = [];
function record(name, ok, expected, actual) {
  checks.push({ name, ok, expected, actual });
}
function summaryByRun(directory) {
  const document = readJson(join(directory, "results.json"));
  return {
    document,
    byName: new Map(document.renders.map(entry => [entry.name, entry])),
  };
}

const run1 = summaryByRun(run1Dir);
const run2 = summaryByRun(run2Dir);
record("run 1: all browser renders succeed", run1.document.ok === true, true, run1.document.ok);
record("run 2: all browser renders succeed", run2.document.ok === true, true, run2.document.ok);

const names = [...run1.byName.keys()];

// 1. Wrapped vs flat: the same two sample instances either expanded from a
//    0.3.0 definition or placed directly must render identical PCM.
const wrapped = run1.byName.get("wrapped-mixed");
const flat = run1.byName.get("flat-mixed");
record(
  "wrapped 0.3.0 sample subgraph renders byte-identical to its flat reference",
  wrapped?.ok === true && flat?.ok === true && wrapped.sha256 === flat.sha256,
  "equal sha256",
  { wrapped: wrapped?.sha256, flat: flat?.sha256 },
);

// 2. Save -> reopen: the re-serialized v4 project renders the same PCM.
const saved = run1.byName.get("wrapped-saved");
record(
  "the re-saved v4 project re-renders byte-identically after reopen",
  wrapped?.ok === true && saved?.ok === true && wrapped.sha256 === saved.sha256,
  "equal sha256",
  { original: wrapped?.sha256, saved: saved?.sha256 },
);
record(
  "the v4 round-trip probe reports all checks passed",
  readJson(join(evidence, "roundtrip.json")).allPassed === true,
  true,
  readJson(join(evidence, "roundtrip.json")).checks?.map(check => ({ name: check.name, ok: check.ok })),
);

// 3. Cold-session determinism within one run (every render is a fresh page).
const repeated = run1.byName.get("wrapped-mixed-repeat");
record(
  "the same wrapped project re-renders byte-identically on a fresh page",
  wrapped?.ok === true && repeated?.ok === true && wrapped.sha256 === repeated.sha256,
  "equal sha256",
  { first: wrapped?.sha256, repeat: repeated?.sha256 },
);

// 3. Cold-session determinism across two independent harness runs.
const crossRun = names.map(name => ({
  name,
  run1: run1.byName.get(name)?.sha256,
  run2: run2.byName.get(name)?.sha256,
}));
record(
  "a second cold harness run reproduces every render byte-for-byte",
  crossRun.every(entry => entry.run1 !== undefined && entry.run1 === entry.run2),
  "all sha256 pairs equal",
  crossRun,
);

// 4. Two instances remain independent: summing the isolated A and B renders
//    gives the mixed render up to the 16-bit rounding of one extra quantise.
function channelData(name) {
  const wav = parseWav(readFileSync(join(run1Dir, `${name}.wav`)));
  return wav.channelData[0];
}
let instanceSum = null;
if (["wrapped-a", "wrapped-b", "wrapped-mixed"].every(name => run1.byName.get(name)?.ok === true)) {
  const a = channelData("wrapped-a");
  const b = channelData("wrapped-b");
  const mixed = channelData("wrapped-mixed");
  let maxAbsDifference = 0;
  let differentSamples = 0;
  const frames = Math.min(a.length, b.length, mixed.length);
  for (let index = 0; index < frames; index += 1) {
    const sum = a[index] + b[index];
    const difference = Math.abs(sum - mixed[index]);
    if (difference > 0) {
      differentSamples += 1;
      if (difference > maxAbsDifference) maxAbsDifference = difference;
    }
  }
  instanceSum = { frames, differentSamples, maxAbsDifferenceLsb: maxAbsDifference };
  record(
    "mixed render equals isolated A + isolated B within 16-bit rounding",
    a.length === mixed.length && b.length === mixed.length && maxAbsDifference <= 2,
    { maxAbsDifferenceLsb: "<= 2", lengthMatch: true },
    instanceSum,
  );
}

// 5. Old v4 top-level sample audio and mixed 0.2.0/0.3.0 definitions still render.
const legacy = run1.byName.get("legacy-top-level");
const mixedDefinitions = run1.byName.get("mixed-definitions");
record(
  "an old v4 top-level sample project still renders non-silent audio",
  legacy?.ok === true && legacy.nonSilent === true,
  { ok: true, nonSilent: true },
  { ok: legacy?.ok, nonSilent: legacy?.nonSilent, sha256: legacy?.sha256 },
);
record(
  "the project mixing 0.2.0 and 0.3.0 definitions renders both instances",
  mixedDefinitions?.ok === true && mixedDefinitions.nonSilent === true,
  { ok: true, nonSilent: true },
  { ok: mixedDefinitions?.ok, nonSilent: mixedDefinitions?.nonSilent, sha256: mixedDefinitions?.sha256 },
);

// 6. Source inputs are still exactly what the generator wrote.
const manifest = readJson(join(inputsDir, "manifest.json"));
const inputHashes = {};
let manifestMatches = true;
for (const [name, expected] of Object.entries(manifest.cases)) {
  const text = readText(join(inputsDir, name));
  const actual = sha256(JSON.stringify(JSON.parse(text)));
  inputHashes[name] = actual;
  if (actual !== expected) manifestMatches = false;
}
record(
  "every generated v4/v3 fixture is unchanged from the recorded manifest",
  manifestMatches,
  true,
  inputHashes,
);
const projectFileHashes = {
  "inputs/wrapped-v4.json": sha256(readFileSync(join(inputsDir, "wrapped-v4.json"))),
  "inputs/legacy-top-level-v4.json": sha256(readFileSync(join(inputsDir, "legacy-top-level-v4.json"))),
  "inputs/mixed-definitions-v4.json": sha256(readFileSync(join(inputsDir, "mixed-definitions-v4.json"))),
};

// Renderer page evidence: the definitions came from the v4 reader, not a
// canned catalog.
const formalEvidence = Object.fromEntries(names.map(name => {
  const entry = run1.byName.get(name);
  return [name, entry?.ok === true ? entry.engine : null];
}));
record(
  "formal render entries report 0.3.0 definitions from the v4 reader",
  formalEvidence["wrapped-mixed"]?.definitions?.includes("anae.subgraph.m2r13-impact@0.3.0:0.3.0") === true
    && formalEvidence["wrapped-mixed"]?.sampleAssetCount === 1,
  "impact@0.3.0 definition and 1 sample asset",
  formalEvidence["wrapped-mixed"],
);

const allPassed = checks.every(check => check.ok);
const document = {
  schemaVersion: "anae-m2r13-wav-analysis/v1",
  generatedAt: new Date().toISOString(),
  allPassed,
  checks,
  runs: {
    run1: { ok: run1.document.ok, results: join(run1Dir, "results.json") },
    run2: { ok: run2.document.ok, results: join(run2Dir, "results.json") },
  },
  renders: crossRun,
  instanceSum,
  inputHashes,
  projectFileHashes,
  formalEvidence,
  wavFiles: Object.fromEntries(names.map(name => {
    const path = join(run1Dir, `${name}.wav`);
    const wav = parseWav(readFileSync(path));
    return [name, { frames: wav.frames, sampleRateHz: wav.sampleRateHz, channels: wav.channels, sha256: run1.byName.get(name)?.sha256 }];
  })),
};
mkdirSync(evidence, { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  allPassed,
  checks: checks.length,
  failed: checks.filter(check => !check.ok).map(check => check.name),
  output: outputFile,
}, null, 2));
if (!allPassed) process.exitCode = 1;