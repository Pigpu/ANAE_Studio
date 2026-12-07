// M2-R-14a: analyse the legacy-definition Chrome render pairs.
//
// Each pair renders the same approved v4 project twice through the existing
// app v4 reader (Chrome `formal` mode): the original file and the file written
// by the public SDK after reading it. The WAV bytes must be identical.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const compat = join(root, "work", "batch3-20261206", "evidence", "m2r14", "compat");
const results = JSON.parse(readFileSync(join(compat, "wav", "results.json"), "utf8")) as {
  ok: boolean;
  renders: { name: string; ok: boolean; sha256?: string; wav?: string; frames?: number; peak?: number; error?: { message?: string } }[];
};
const matrix = JSON.parse(readFileSync(join(compat, "compat-matrix.json"), "utf8")) as {
  allOk: boolean;
  renderPairs: { name: string }[];
};
const byName = new Map(results.renders.map((render) => [render.name, render]));
const pairs = matrix.renderPairs.map((pair) => {
  const original = byName.get(`${pair.name}-original`);
  const roundtrip = byName.get(`${pair.name}-roundtrip`);
  const ok = original?.ok === true && roundtrip?.ok === true
    && typeof original.sha256 === "string" && original.sha256 === roundtrip.sha256;
  return {
    name: pair.name,
    ok,
    original: { sha256: original?.sha256 ?? null, frames: original?.frames ?? null, peak: original?.peak ?? null },
    roundtrip: { sha256: roundtrip?.sha256 ?? null, frames: roundtrip?.frames ?? null, peak: roundtrip?.peak ?? null },
    error: original?.error?.message ?? roundtrip?.error?.message ?? null,
  };
});
const analysis = {
  schema: "anae-m2r-14a-compat-wav-analysis/v1",
  device: "Chrome 158 offline 48 kHz mono, work/m2-r-07-09/tools/render.mjs, formal mode (app v4 reader)",
  compatMatrixAllOk: matrix.allOk,
  pairs,
  allPassed: matrix.allOk && pairs.every((pair) => pair.ok) && results.ok === true,
};
writeFileSync(join(compat, "wav-analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, pairs }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;