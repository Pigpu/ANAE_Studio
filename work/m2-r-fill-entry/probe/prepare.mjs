// M2-R-03 shared fill entry (isolated prototype).
//
// One execution-preparation function for duration analysis, live preview and
// offline export. It fills a missing `duration` on `anae.noise-burst@0.1.0`
// from the registered module definition, records where the value came from, and
// returns a derived execution plan. The source graph and its revision are never
// touched: the fill lives only in the plan snapshot handed to the renderer.

import { buildExecutionPlan } from "../../../packages/soundgraph/src/index.ts";

/**
 * The only fill rule in this prototype. A rule names an exact module version
 * and the parameter a host may supply from the catalog when an instance omits
 * it. Widening this list to other modules or third-party definitions needs its
 * own evidence.
 */
export const registeredFillRules = Object.freeze([
  Object.freeze({
    moduleId: "anae.noise-burst",
    moduleVersion: "0.1.0",
    parameterId: "duration",
    source: "module-catalog-default",
  }),
]);

function ruleFor(node, rules) {
  return rules.find((rule) => rule.moduleId === node.moduleId && rule.moduleVersion === node.moduleVersion);
}

function fillNode(node, rule, definitions, fills) {
  if (Object.prototype.hasOwnProperty.call(node.parameters, rule.parameterId)) return node;
  const definition = definitions.find((item) => item.id === rule.moduleId && item.version === rule.moduleVersion);
  const parameter = definition?.parameters.find((item) => item.id === rule.parameterId);
  if (parameter === undefined) return node;
  fills.push({
    nodeId: node.id,
    parameterId: rule.parameterId,
    value: parameter.default,
    moduleId: rule.moduleId,
    moduleVersion: rule.moduleVersion,
    source: rule.source,
  });
  return { ...node, parameters: { ...node.parameters, [rule.parameterId]: parameter.default } };
}

/**
 * Prepare one execution plan for every consumer.
 *
 * `rules: []` models a host that does not apply the fill rule, which is what
 * the cross-host comparison in run-node.mjs uses.
 */
export function prepareExecution(graph, definitions, options = {}) {
  const purpose = options.purpose ?? "open";
  const rules = options.rules ?? registeredFillRules;
  const fills = [];
  const nodes = graph.nodes.map((node) => {
    const rule = ruleFor(node, rules);
    return rule === undefined ? node : fillNode(node, rule, definitions, fills);
  });
  const derived = fills.length === 0 ? graph : { ...graph, nodes };
  const plan = buildExecutionPlan(derived, definitions);
  if (!plan.ok) {
    return { ok: false, error: plan.error, fills, purpose, source: graph };
  }
  return {
    ok: true,
    plan: plan.value,
    derived,
    fills,
    purpose,
    source: graph,
    sourceRevision: graph.revision,
    derivedRevision: plan.value.snapshot.revision,
  };
}