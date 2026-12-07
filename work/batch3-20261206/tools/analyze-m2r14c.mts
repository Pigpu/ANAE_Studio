// M2-R-14c: analyse the Chrome formal WAV pairs for preserved legacy formats.
//
// Each pair renders the original approved v4 project and the public-SDK default
// save of it through the existing application reader (`formal` mode). The WAV
// bytes must be identical, and the fixture matrix must be allOk.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const evidence = join(root, "work", "batch3-20261206", "evidence", "m2r14c");
const matrix = JSON.parse(readFileSync(join(evidence, "preserve-matrix.json"), "utf8")) as {
  allOk: boolean;
  renderPairs: { name: string }[];
};
const results = JSON.parse(readFileSync(join(evidence, "wav", "results.json"), "utf8")) as {
  ok: boolean;
  renders: { name: string; ok: boolean; sha256?: string; frames?: number; peak?: number; error?: { message?: string } }[];
};
const byName = new Map(results.renders.map((render) => [render.name, render]));
const pairs = matrix.renderPairs.map((pair) => {
  const original = byName.get(`${pair.name}-original`);
  const written = byName.get(`${pair.name}-written`);
  const ok = original?.ok === true && written?.ok === true
    && typeof original.sha256 === "string" && original.sha256 === written.sha256
    && original.frames === written.frames;
  return {
    name: pair.name,
    ok,
    original: { sha256: original?.sha256 ?? null, frames: original?.frames ?? null, peak: original?.peak ?? null },
    written: { sha256: written?.sha256 ?? null, frames: written?.frames ?? null, peak: written?.peak ?? null },
    error: original?.error?.message ?? written?.error?.message ?? null,
  };
});
const analysis = {
  schema: "anae-m2r-14c-preserve-wav-analysis/v1",
  device: "Chrome 158 offline 48 kHz mono, work/m2-r-07-09/tools/render.mjs, formal mode (existing app v4 reader)",
  preserveMatrixAllOk: matrix.allOk,
  pairs,
  allPassed: matrix.allOk && results.ok === true && pairs.every((pair) => pair.ok),
};
writeFileSync(join(evidence, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, pairs }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;