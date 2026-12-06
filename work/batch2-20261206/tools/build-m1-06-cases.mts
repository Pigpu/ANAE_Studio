// Build the M1-06 Chrome render input from the code-generated fixtures.
//
//   node work/batch2-20261206/tools/build-m1-06-cases.mts
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m1-06/render-input.json
//   node work/batch2-20261206/tools/analyze-m1-06.mts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCases } from "./fixtures-m1-06.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m1-06");
mkdirSync(evidence, { recursive: true });

const input = {
  durationSeconds: 1,
  sampleRateHz: 48000,
  channels: 1,
  outputDir: "work/batch2-20261206/evidence/m1-06/render",
  isolate: true,
  renders: renderCases.map(item => ({
    name: item.name,
    mode: "preview",
    graph: item.graph,
    durationSeconds: item.durationSeconds,
  })),
};
writeFileSync(join(evidence, "render-input.json"), `${JSON.stringify(input, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ renders: input.renders.length, output: join(evidence, "render-input.json") }, null, 2));