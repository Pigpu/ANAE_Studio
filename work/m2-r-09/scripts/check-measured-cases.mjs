// M2-R-09 measured-case provenance check.
//
// work/m2-r-09/results/measured-cases.json only re-shapes numbers that already
// exist in work/m2-r-baseline/results.json. This read-only script verifies the
// values, declared tolerances and run scope against the source artifact, so a
// stale or hand-edited copy is caught before the module catalog cites it.
//
//   node work/m2-r-09/scripts/check-measured-cases.mjs
import { readFile } from "node:fs/promises";

const root = new URL("../../../", import.meta.url);
const source = JSON.parse(await readFile(new URL("work/m2-r-baseline/results.json", root), "utf8"));
const derived = JSON.parse(await readFile(new URL("work/m2-r-09/results/measured-cases.json", root), "utf8"));

const sourceCases = new Map(source.cases.map((entry) => [entry.id, entry]));

function lookup(value, path) {
  let current = value;
  for (const match of path.matchAll(/([A-Za-z_]+)|\[(\d+)\]/g)) {
    current = match[1] !== undefined ? current?.[match[1]] : current?.[Number(match[2])];
  }
  return current;
}

// Tolerance is a property of the source assertion in run.mjs, not of the JSON
// result, so the expected value is repeated here on purpose.
const expectedTolerance = {
  "sine-440-magnitude-under-gain-0.4": 0.004,
  "gain-envelope-level-low": 0.006,
  "gain-envelope-level-high": 0.004,
  "lfo-upper-level-120hz": 0.006,
  "lfo-lower-level-120hz": 0.006,
  "mixer-120hz-level": 0.006,
  "mixer-280hz-level": 0.006,
  "gate-active-rms": 0.004,
  "gate-quiet-rms": 0,
  "delay-decay-ratio": 0.03,
};

const failures = [];
const scope = derived.provenance;
if (scope.browser !== source.browser) failures.push(`browser: ${scope.browser} != ${source.browser}`);
if (scope.sampleRateHz !== source.rate) failures.push(`rate: ${scope.sampleRateHz} != ${source.rate}`);
if (scope.frames !== source.frames) failures.push(`frames: ${scope.frames} != ${source.frames}`);

for (const entry of derived.cases) {
  const sourceCase = sourceCases.get(entry.sourceCaseId);
  if (sourceCase === undefined) {
    failures.push(`${entry.id}: source case ${entry.sourceCaseId} missing`);
    continue;
  }
  if (sourceCase.passed !== true) failures.push(`${entry.id}: source case did not pass`);
  const actual = lookup(sourceCase, entry.sourceField);
  if (typeof actual !== "number" || Math.abs(actual - entry.value) > 1e-12) {
    failures.push(`${entry.id}: value ${entry.value} != source ${entry.sourceField}=${actual}`);
  }
  if (entry.tolerance !== expectedTolerance[entry.id]) {
    failures.push(`${entry.id}: tolerance ${entry.tolerance} != ${expectedTolerance[entry.id]}`);
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  sourceCases: [...sourceCases.keys()],
  derivedCases: derived.cases.length,
  scope: {
    backendId: scope.backendId,
    mode: scope.mode,
    sampleRateHz: scope.sampleRateHz,
    channels: scope.channels,
  },
}, null, 2));