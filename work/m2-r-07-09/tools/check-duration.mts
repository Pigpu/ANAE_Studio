// M2-R-07 duration preparation check: the trial engine must build a plan for a
// multi-input/multi-output call and report the located required-input error.
//
//   node work/m2-r-07-09/tools/check-duration.mts

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDuration, openTrialEngine } from "../../../apps/anae-editor/src/engine.ts";
import { expandSubgraphs, type SubgraphDefinitionV2 } from "../../../packages/soundgraph/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const cases = join(root, "cases");
const dualDefinition = JSON.parse(readFileSync(join(cases, "dual-v2.json"), "utf8")) as SubgraphDefinitionV2[];
const chainDefinition = JSON.parse(readFileSync(join(cases, "chain-v2.json"), "utf8")) as SubgraphDefinitionV2[];
const chainTailDefinition = JSON.parse(readFileSync(join(cases, "chain-tail-v2.json"), "utf8")) as SubgraphDefinitionV2[];

const renderInput = JSON.parse(readFileSync(join(root, "inputs/m2r07-render.json"), "utf8")) as {
  renders: { name: string; graph: unknown }[];
};
const graphOf = (name: string) => {
  const entry = renderInput.renders.find(item => item.name === name);
  if (entry === undefined) throw new Error(`render input has no ${name}`);
  return entry.graph;
};

function check(name: string, graph: unknown, catalog: SubgraphDefinitionV2[]): Record<string, unknown> {
  const opened = openTrialEngine(graph as never, catalog);
  if (!opened.ok) return { name, opened: false, error: opened.error };
  const duration = analyzeDuration(graph as never);
  return duration.ok
    ? { name, opened: true, duration: duration.value }
    : { name, opened: true, durationOk: false, error: duration.error };
}

const results = [
  check("dual-a", graphOf("dual-a"), dualDefinition),
  check("dual-mixed", graphOf("dual-mixed"), dualDefinition),
  check("chain-tail-wrapped", graphOf("chain-tail-wrapped"), chainTailDefinition),
  check("required-missing", graphOf("required-missing"), chainDefinition),
];

const expanded = expandSubgraphs(
  graphOf("dual-a") as never, dualDefinition, baseNodeDefinitions(),
);
const report = {
  generatedAt: new Date().toISOString(),
  purpose: "trial engine duration preparation for multi-port calls and required-input diagnostics",
  results,
  dualExpansionOk: expanded.ok,
  dualExpansionOutput: expanded.ok ? expanded.value.output : null,
  passed:
    results[0]!.opened === true && "duration" in results[0]!
    && results[1]!.opened === true && "duration" in results[1]!
    && results[2]!.opened === true && "duration" in results[2]!
    && results[3]!.opened === true && results[3]!["durationOk"] === false,
};

writeFileSync(join(root, "results/duration-prepare.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));