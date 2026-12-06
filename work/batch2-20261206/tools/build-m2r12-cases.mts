// Build the M2-R-12 render input, then analyze the WAV pairs and expansion
// sources. Usage:
//   node work/batch2-20261206/tools/build-m2r12-cases.mts
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r12.mts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nestedCatalog, pairs } from "./fixtures-m2r12.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r12");
mkdirSync(join(evidence, "cases"), { recursive: true });
writeFileSync(join(evidence, "cases", "nested-v2.json"), `${JSON.stringify(nestedCatalog, null, 2)}\n`, "utf8");
const renders = pairs.flatMap(pair => [
  { name: `flat-${pair.name}`, mode: "preview", graph: pair.flat, durationSeconds: 1 },
  { name: `wrapped-${pair.name}`, mode: "trial", graph: pair.wrapped, catalogFile: "cases/nested-v2.json", durationSeconds: 1 },
]);
writeFileSync(join(evidence, "render-input.json"), `${JSON.stringify({
  durationSeconds: 1, sampleRateHz: 48000, channels: 1,
  outputDir: "work/batch2-20261206/evidence/m2r12/render", isolate: true, renders,
}, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ renders: renders.length, evidence }, null, 2));