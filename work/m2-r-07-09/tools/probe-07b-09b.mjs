import { readFile } from "node:fs/promises";
import { analyzeDuration, baseNodeDefinitions, openTrialEngine } from "../../../apps/anae-editor/src/engine.ts";
import { builtinModuleBehaviors } from "../../../packages/sdk/src/module-behaviors.ts";
import { queryModuleBehavior } from "../../../packages/sdk/src/query.ts";
import { validateSubgraphDefinition } from "../../../packages/soundgraph/src/subgraph.ts";

const project = JSON.parse(await readFile(new URL("../cases/optional-lane-project.json", import.meta.url), "utf8"));
const original = project.subgraphDefinitions[0];
const definition = {
  ...original,
  nodes: original.nodes.filter((node) => node.id === "mix"),
  connections: [],
  inputs: [
    { id: "audioIn", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in1" }] },
    { id: "extraIn", kind: "audio", required: false, targets: [{ nodeId: "mix", portId: "in2" }] },
  ],
};
const definitions = baseNodeDefinitions();
const definitionCheck = validateSubgraphDefinition(definition, definitions);
const graph = { ...project.graph, connections: [] };
const opened = definitionCheck.ok && openTrialEngine(graph, [definition]);
const duration = opened?.ok ? analyzeDuration(graph) : undefined;

const sine = builtinModuleBehaviors.find((record) => record.moduleId === "anae.sine");
const planMeasurement = sine.evidence.find((item) => item.kind === "measured" && item.path === "plan");
const legacyMeasurement = { ...planMeasurement, id: "fixture-legacy-measurement", path: "legacy" };
const records = [{ ...sine, evidence: [...sine.evidence, legacyMeasurement] }];
const scope = { mode: "offline", sampleRateHz: 48000, channels: 1 };
const ask = (backend, path) => queryModuleBehavior(records, definitions, "anae.sine", "0.1.0", backend, { ...scope, path });
const summarize = ({ status, reason, backendId, path, evidenceIds }) => ({ status, reason, backendId, path, evidenceIds });
const result = {
  emptyOptionalMixer: { definitionCheck, editorOpened: Boolean(opened?.ok), duration },
  conflictingSelectors: {
    planAliasWithLegacyPath: summarize(ask("webaudio-plan", "legacy")),
    familyWithLegacyPath: summarize(ask("webaudio", "legacy")),
  },
};
console.log(JSON.stringify(result, null, 2));
