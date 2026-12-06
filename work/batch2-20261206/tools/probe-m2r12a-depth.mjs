// M2-R-12a depth-limit probe.
//
// Reproduces the Tech Leader's order-dependent depth bug and checks the fixed
// behaviour: a chain is limited by its actual instance depth, independent of
// catalog order, cached subtrees and sibling sharing.
//
//   node work/batch2-20261206/tools/probe-m2r12a-depth.mjs
//
// Writes work/batch2-20261206/evidence/m2r12/depth-limit.json.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import { defaultSubgraphExpansionLimits, expandSubgraphs } from "../../../packages/soundgraph/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r12");
mkdirSync(evidence, { recursive: true });
const definitions = baseNodeDefinitions();

function chainCatalog(levels) {
  const catalog = [];
  for (let index = 0; index < levels; index += 1) {
    const leaf = index === 0;
    catalog.push({
      schemaVersion: "0.2.0", id: `anae.subgraph.probe-depth-${index}`, version: "0.1.0",
      description: `Depth probe level ${index}`,
      inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
      parameters: [],
      nodes: [{
        id: "inner",
        moduleId: leaf ? "anae.sine" : `anae.subgraph.probe-depth-${index - 1}`,
        moduleVersion: "0.1.0",
        layerId: "local",
        parameters: leaf ? { frequency: 330 } : {},
      }],
      connections: [],
    });
  }
  return catalog;
}

function hostFor(catalog) {
  const root = catalog[catalog.length - 1];
  return {
    schemaVersion: "0.2.0", graphId: "m2r12a-depth-probe", revision: 0, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [{ id: "root", moduleId: root.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} }],
    connections: [], timeline: [], output: { nodeId: "root", portId: "audioOut" },
  };
}

function wrapperCatalog(sharedLevels) {
  const shared = chainCatalog(sharedLevels);
  const sharedRoot = shared.at(-1);
  const wrapper = (id) => ({
    schemaVersion: "0.2.0", id, version: "0.1.0", description: "Sibling wrapper",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
    parameters: [],
    nodes: [{ id: "inner", moduleId: sharedRoot.id, moduleVersion: "0.1.0", layerId: "local", parameters: {} }],
    connections: [],
  });
  return { shared, parents: [wrapper("anae.subgraph.probe-sibling-a"), wrapper("anae.subgraph.probe-sibling-b")] };
}

function summarize(result) {
  return result.ok
    ? { ok: true, expandedNodes: result.value.nodes.length }
    : { ok: false, code: result.error.code, message: result.error.message };
}

function expandWithOrder(catalog, order, limits) {
  const host = hostFor(catalog);
  return summarize(expandSubgraphs(
    host, order === "rootFirst" ? catalog : [...catalog].reverse(), definitions,
    limits === undefined ? {} : { limits },
  ));
}

const caseList = [];
const record = (name, expected, actual) => {
  caseList.push({ name, expected, actual, ok: expected === actual });
};

const limits = defaultSubgraphExpansionLimits;
const tlChain = chainCatalog(10);
const childrenFirst = expandWithOrder(tlChain, "childrenFirst");
const rootFirst = expandWithOrder(tlChain, "rootFirst");
record("tech leader probe: children-first catalog rejects 10 levels", "reject", childrenFirst.ok ? "accept" : "reject");
record("tech leader probe: root-first catalog rejects 10 levels", "reject", rootFirst.ok ? "accept" : "reject");
record("tech leader probe: both orders return UNSUPPORTED_CAPABILITY",
  true, childrenFirst.code === "UNSUPPORTED_CAPABILITY" && rootFirst.code === "UNSUPPORTED_CAPABILITY");
record("tech leader probe: both diagnostics name the depth limit",
  true, /nesting depth exceeds 8/i.test(childrenFirst.message ?? "") && /nesting depth exceeds 8/i.test(rootFirst.message ?? ""));

const exactBoundary = chainCatalog(9);
const boundaryRoot = expandWithOrder(exactBoundary, "rootFirst");
const boundaryChildren = expandWithOrder(exactBoundary, "childrenFirst");
record("exactly at the limit (9 levels incl. root) is accepted", "accept", boundaryRoot.ok ? "accept" : "reject");
record("exactly at the limit is accepted for the cache-first order", "accept", boundaryChildren.ok ? "accept" : "reject");
record("exactly at the limit expands the leaf source", 1, boundaryRoot.expandedNodes ?? null);

const overLimit = chainCatalog(10);
const overRoot = expandWithOrder(overLimit, "rootFirst");
const overChildren = expandWithOrder(overLimit, "childrenFirst");
record("one level over the limit is rejected in both orders", "reject",
  overRoot.ok || overChildren.ok ? "accept" : "reject");

const customLimits = { ...limits, maxDepth: 3 };
const customAllowed = expandWithOrder(chainCatalog(4), "childrenFirst", customLimits);
const customRejected = expandWithOrder(chainCatalog(5), "rootFirst", customLimits);
record("custom maxDepth 3 allows 4 levels", "accept", customAllowed.ok ? "accept" : "reject");
record("custom maxDepth 3 rejects 5 levels", "reject", customRejected.ok ? "accept" : "reject");

const siblingAllowed = wrapperCatalog(8);
const siblingAllowedHost = {
  schemaVersion: "0.2.0", graphId: "m2r12a-siblings", revision: 0, seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [
    { id: "callA", moduleId: siblingAllowed.parents[0].id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
    { id: "callB", moduleId: siblingAllowed.parents[1].id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
  ],
  connections: [], timeline: [], output: { nodeId: "callA", portId: "audioOut" },
};
const siblingCatalog = [...siblingAllowed.shared, ...siblingAllowed.parents];
const siblingAllowedResult = summarize(expandSubgraphs(siblingAllowedHost, siblingCatalog, definitions));
const siblingAllowedReversed = summarize(expandSubgraphs(siblingAllowedHost, [...siblingCatalog].reverse(), definitions));
record("sibling instances sharing a height-7 subtree are allowed", "accept",
  siblingAllowedResult.ok && siblingAllowedReversed.ok ? "accept" : "reject");

const siblingRejected = wrapperCatalog(9);
const siblingRejectedHost = {
  ...siblingAllowedHost,
  nodes: [
    { id: "callA", moduleId: siblingRejected.parents[0].id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
    { id: "callB", moduleId: siblingRejected.parents[1].id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
  ],
};
const siblingRejectedCatalog = [...siblingRejected.shared, ...siblingRejected.parents];
const siblingRejectedResult = summarize(expandSubgraphs(siblingRejectedHost, siblingRejectedCatalog, definitions));
const siblingRejectedReversed = summarize(expandSubgraphs(siblingRejectedHost, [...siblingRejectedCatalog].reverse(), definitions));
record("sibling instances sharing a height-8 subtree are rejected", "reject",
  siblingRejectedResult.ok && siblingRejectedReversed.ok ? "accept" : "reject");

const evidenceDoc = {
  probe: "m2-r-12a-depth-order",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/batch2-20261206/tools/probe-m2r12a-depth.mjs",
  limits,
  cases: caseList,
  raw: {
    techLeaderProbe: { childrenFirst, rootFirst },
    boundary: { rootFirst: boundaryRoot, childrenFirst: boundaryChildren },
    overLimit: { rootFirst: overRoot, childrenFirst: overChildren },
    customDepth: { allowed: customAllowed, rejected: customRejected },
    siblings: {
      allowed: { rootFirst: siblingAllowedResult, childrenFirst: siblingAllowedReversed },
      rejected: { rootFirst: siblingRejectedResult, childrenFirst: siblingRejectedReversed },
    },
  },
  allPassed: caseList.every((item) => item.ok),
};
writeFileSync(resolve(evidence, "depth-limit.json"), `${JSON.stringify(evidenceDoc, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: evidenceDoc.allPassed, cases: caseList }, null, 2));
if (!evidenceDoc.allPassed) process.exitCode = 1;