// Build the M2-R-14 Chrome render job for the independent consumer example.
//
// Reads examples/subgraph-sdk/out/render-input.json (produced by the public SDK
// consumer) and rewrites it into evidence/m2r14/render-input.json with absolute
// case paths and the evidence WAV output directory. The case JSON itself is not
// copied: it stays reproducible from examples/subgraph-sdk/build.ts.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const casesDir = join(root, "examples", "subgraph-sdk", "out");
const evidenceDir = join(root, "work", "batch3-20261206", "evidence", "m2r14");
mkdirSync(evidenceDir, { recursive: true });

const source = JSON.parse(readFileSync(join(casesDir, "render-input.json"), "utf8")) as {
  durationSeconds: number;
  sampleRateHz: number;
  channels: 1 | 2;
  renders: Record<string, unknown>[];
};
const rewrites = source.renders.map((render) => {
  const next: Record<string, unknown> = { ...render };
  for (const key of ["graphFile", "catalogFile", "projectFile"] as const) {
    if (typeof next[key] === "string") next[key] = join(casesDir, next[key] as string);
  }
  return next;
});
const job = {
  durationSeconds: source.durationSeconds,
  sampleRateHz: source.sampleRateHz,
  channels: source.channels,
  outputDir: "work/batch3-20261206/evidence/m2r14/wav",
  renders: rewrites,
};
const target = join(evidenceDir, "render-input.json");
writeFileSync(target, `${JSON.stringify(job, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ renderInput: target, renders: rewrites.length }, null, 2));