// M2-R-12 evidence analysis: browser WAV pairs for nested graphs vs flat
// references, expansion source reverse lookup, parameter composition, and the
// recursion/version failure samples.
//
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r12.mts

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SoundGraph } from "../../../packages/contracts/src/index.ts";
import {
  defaultSubgraphExpansionLimits, expandSubgraphs, expandSubgraphsWithSources,
} from "../../../packages/soundgraph/src/index.ts";
import { planDefinitions } from "../../../tests/fixtures/plan-render/harness.ts";
import { compareWavs, describeComparison, readWavFile } from "../../../work/m2-r-07-09/tools/wav.mjs";
import {
  innerGate, innerGain, lfoDefinition, nestedCatalog, outerWrapGate, outerWrapGain, pairs,
} from "./fixtures-m2r12.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r12");
const renderDir = join(evidence, "render");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8")) as {
  inputSha256: string;
  renders: { name: string; ok: boolean; error?: string; wav?: string }[];
};
const byName = new Map(results.renders.map(render => [render.name, render]));
function load(name: string) {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return readWavFile(join(renderDir, entry.wav));
}
const definitions = [...planDefinitions, lfoDefinition];
function expand(graph: SoundGraph) {
  const result = expandSubgraphs(graph, nestedCatalog, definitions);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const comparisons = pairs.map(pair => {
  const a = load(`flat-${pair.name}`);
  const b = load(`wrapped-${pair.name}`);
  return { pair: pair.name, ...compareWavs(a, b), detail: describeComparison(compareWavs(a, b)) };
});

// Expansion evidence: sources, composition, and sibling isolation.
const gateExpansion = expand(pairs[0]!.wrapped);
const gainExpansion = expand(pairs[1]!.wrapped);
const siblingExpansion = expand(pairs[4]!.wrapped);
const gainSources = expandSubgraphsWithSources(pairs[1]!.wrapped, nestedCatalog, definitions);
if (!gainSources.ok) throw new Error(gainSources.error.message);
const gainNode = gainExpansion.nodes.find(node => node.moduleId === "anae.gain")!;
const gainValues = siblingExpansion.nodes.filter(node => node.moduleId === "anae.gain")
  .map(node => node.parameters.gain).sort((left, right) => (left ?? 0) - (right ?? 0));

// Failure samples: exact version, recursion, depth.
const missingOuter = { ...outerWrapGate, nodes: [{ id: "inner", moduleId: innerGate.id, moduleVersion: "0.9.9", layerId: "local", parameters: {} }] };
const missingVersion = expandSubgraphs({
  schemaVersion: "0.2.0", graphId: "m2r12-missing", revision: 0, seed: 1,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "call", moduleId: missingOuter.id, moduleVersion: missingOuter.version, layerId: "main", parameters: {} }],
  connections: [], timeline: [], output: { nodeId: "call", portId: "audioOut" },
} as SoundGraph, [missingOuter], definitions);
const recursive = {
  schemaVersion: "0.2.0", id: "anae.subgraph.m2r12-recursive", version: "0.1.0", description: "recursive",
  inputs: [], outputs: [], parameters: [],
  nodes: [{ id: "self", moduleId: "anae.subgraph.m2r12-recursive", moduleVersion: "0.1.0", layerId: "local", parameters: {} }],
  connections: [],
};
const recursiveHost = {
  schemaVersion: "0.2.0", graphId: "m2r12-recursion", revision: 0, seed: 1,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "call", moduleId: recursive.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} }],
  connections: [], timeline: [], output: { nodeId: "call", portId: "audioOut" },
} as SoundGraph;
const recursion = expandSubgraphs(recursiveHost, [recursive], definitions);
const depthHost = {
  schemaVersion: "0.2.0", graphId: "m2r12-depth", revision: 0, seed: 1,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{ id: "call", moduleId: outerWrapGate.id, moduleVersion: outerWrapGate.version, layerId: "main", parameters: {} }],
  connections: [], timeline: [], output: { nodeId: "call", portId: "audioOut" },
} as SoundGraph;
const depth = expandSubgraphs(depthHost, nestedCatalog, definitions, {
  requireInputsConnected: false,
  limits: { ...defaultSubgraphExpansionLimits, maxDepth: 0 },
});

const checks = {
  allWavPairsByteIdentical: comparisons.every(item => item.byteIdentical === true),
  nestedGateCollapsesToOneNode: gateExpansion.nodes.filter(node => node.moduleId === "anae.gate").length === 1,
  composedParameterValue: gainNode.parameters.gain === 0.4,
  composedEnvelope: JSON.stringify(goldExpansionEnvelope()) === JSON.stringify([{ timeSeconds: 0, value: 0.1 }, { timeSeconds: 0.8, value: 0.5 }]),
  siblingValuesIsolated: JSON.stringify(gainValues) === JSON.stringify([0.2, 0.5]),
  sourcesReverseLookup: gainSources.value.sources.some(source => (
    source.definitionId === innerGain.id && JSON.stringify(source.instancePath) === JSON.stringify(["outer", "inner"])
  )),
  missingVersionLocated: !missingVersion.ok && /0\.9\.9/.test(missingVersion.error.message),
  recursionLocated: !recursion.ok && /Recursive subgraph dependency/.test(recursion.error.message),
  depthLimitLocated: !depth.ok && depth.error.code === "UNSUPPORTED_CAPABILITY" && /nesting depth/.test(depth.error.message),
};

function goldExpansionEnvelope(): unknown {
  const enveloped = pairs[2]!.wrapped;
  const expansion = expand(enveloped);
  return expansion.nodes.find(node => node.moduleId === "anae.gain")?.envelopes?.gain;
}

const analysis = {
  analysis: "m2-r-12-nested-subgraphs",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json && node work/batch2-20261206/tools/analyze-m2r12.mts",
  renderInputSha256: results.inputSha256,
  runConditions: {
    backend: "webaudio", executionPath: "plan (editor preview adapter)",
    browser: "Chrome 158 headless-new", mode: "offline", sampleRateHz: 48000, channels: 1,
  },
  wavPairs: comparisons,
  expansion: {
    nestedGateNodes: gateExpansion.nodes.length,
    gainValue: gainNode.parameters.gain,
    gainEnvelope: goldExpansionEnvelope(),
    siblingGainValues: gainValues,
    sources: gainSources.value.sources,
  },
  failureSamples: {
    missingVersion: missingVersion.ok ? null : missingVersion.error,
    recursion: recursion.ok ? null : recursion.error,
    depthLimit: depth.ok ? null : depth.error,
  },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, checks, wavPairs: comparisons.map(item => ({ pair: item.pair, byteIdentical: item.byteIdentical })) }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;