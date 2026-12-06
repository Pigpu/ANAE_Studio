// Build the M2-R-11 render input and catalogs.
//
//   node work/batch2-20261206/tools/build-m2r11-cases.mts
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r11/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r11.mts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gateSubgraph, emitterSubgraph, pairs } from "./fixtures-m2r11.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r11");
const cases = join(evidence, "cases");
mkdirSync(cases, { recursive: true });

writeFileSync(join(cases, "gate-v2.json"), `${JSON.stringify([gateSubgraph], null, 2)}\n`, "utf8");
writeFileSync(join(cases, "emitter-v2.json"), `${JSON.stringify([emitterSubgraph], null, 2)}\n`, "utf8");
writeFileSync(join(cases, "both-v2.json"), `${JSON.stringify([gateSubgraph, emitterSubgraph], null, 2)}\n`, "utf8");

const renders = pairs.flatMap(pair => [
  { name: pair.flatName, mode: "preview", graph: pair.flat, durationSeconds: 1 },
  { name: pair.wrappedName, mode: "trial", graph: pair.wrapped, catalogFile: `cases/${pair.catalogFile}`, durationSeconds: 1 },
]);
const input = {
  durationSeconds: 1,
  sampleRateHz: 48000,
  channels: 1,
  outputDir: "work/batch2-20261206/evidence/m2r11/render",
  isolate: true,
  renders,
};
writeFileSync(join(evidence, "render-input.json"), `${JSON.stringify(input, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ renders: renders.length, pairs: pairs.map(pair => pair.name), evidence }, null, 2));