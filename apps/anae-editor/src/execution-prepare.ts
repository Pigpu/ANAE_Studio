/**
 * M2-R-03 candidate: execution-time parameter defaults.
 *
 * Opening a project and preparing it for execution are separate steps. Core
 * owns the author graph, its revision and its locks; nothing here changes them.
 * `prepareExecutionGraph` returns the graph the execution plan should use, with
 * a missing parameter filled from the registered module definition, plus a
 * record of what was filled and where the value came from.
 *
 * Only the exact module versions listed in `executionFillRules` are filled, and
 * only when the instance does not carry the parameter at all. An explicit value
 * is left alone, so out-of-range, `null` and non-finite values still fail the
 * same validation they failed before.
 *
 * Scope: callers pass the author graph, before any subgraph expansion. A node
 * that only appears after expanding a subgraph definition is never filled by
 * this rule; the first round covers top-level author-graph nodes only.
 */

import type { Id, NodeDefinition, Result, SoundGraph, Version } from "../../../packages/contracts/src/index.ts";
import { buildExecutionPlan, type ExecutionPlan } from "../../../packages/soundgraph/src/index.ts";

export interface ExecutionFill {
  readonly nodeId: Id;
  readonly parameterId: Id;
  readonly value: number;
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  /** Where the value came from; a module catalog default at this version. */
  readonly source: "module-catalog-default";
}

interface FillRule {
  readonly moduleId: Id;
  readonly moduleVersion: Version;
  readonly parameterId: Id;
}

/**
 * The first and only fill rule. Widening it to other modules, third-party
 * plugins or subgraph-internal nodes needs its own evidence and review.
 */
export const executionFillRules: readonly FillRule[] = Object.freeze([
  Object.freeze({ moduleId: "anae.noise-burst", moduleVersion: "0.1.0", parameterId: "duration" }),
]);

export interface PreparedExecutionGraph {
  /** The graph an execution plan should consume. Identical to the input when nothing was filled. */
  readonly graph: SoundGraph;
  readonly fills: readonly ExecutionFill[];
}

function ruleFor(moduleId: Id, moduleVersion: Version, rules: readonly FillRule[]): FillRule | undefined {
  return rules.find((rule) => rule.moduleId === moduleId && rule.moduleVersion === moduleVersion);
}

function definitionDefault(
  definitions: readonly NodeDefinition[], moduleId: Id, moduleVersion: Version, parameterId: Id,
): number | undefined {
  const definition = definitions.find((item) => item.id === moduleId && item.version === moduleVersion);
  const parameter = definition?.parameters.find((item) => item.id === parameterId);
  return parameter?.default;
}

export function prepareExecutionGraph(
  graph: SoundGraph,
  definitions: readonly NodeDefinition[],
  rules: readonly FillRule[] = executionFillRules,
): PreparedExecutionGraph {
  const fills: ExecutionFill[] = [];
  const nodes = graph.nodes.map((node) => {
    const rule = ruleFor(node.moduleId, node.moduleVersion, rules);
    if (rule === undefined) return node;
    if (Object.prototype.hasOwnProperty.call(node.parameters, rule.parameterId)) return node;
    const value = definitionDefault(definitions, rule.moduleId, rule.moduleVersion, rule.parameterId);
    if (value === undefined) return node;
    fills.push({
      nodeId: node.id,
      parameterId: rule.parameterId,
      value,
      moduleId: rule.moduleId,
      moduleVersion: rule.moduleVersion,
      source: "module-catalog-default",
    });
    return { ...node, parameters: { ...node.parameters, [rule.parameterId]: value } };
  });
  return { graph: fills.length === 0 ? graph : { ...graph, nodes }, fills };
}

/** One prepared execution: the plan plus the fills this call supplied. */
export interface PreparedExecution {
  readonly plan: ExecutionPlan;
  readonly fills: readonly ExecutionFill[];
}

/**
 * Prepare one execution for one call and return its result to that caller.
 *
 * Nothing is cached between calls, so a request that is refused before this
 * function is reached cannot observe another call's fills, and a caller that
 * gets a plan here has only a *prepared* execution: the renderer may still
 * reject it (a missing sample, for example) when it compiles.
 */
export function prepareExecutionPlan(
  authorGraph: SoundGraph,
  definitions: readonly NodeDefinition[],
  prepare: (graph: SoundGraph) => Result<SoundGraph> = (graph) => ({ ok: true, value: graph }),
): Result<PreparedExecution> {
  const filled = prepareExecutionGraph(authorGraph, definitions);
  const expanded = prepare(filled.graph);
  if (!expanded.ok) return expanded;
  const plan = buildExecutionPlan(expanded.value, definitions);
  if (!plan.ok) return plan;
  return { ok: true, value: { plan: plan.value, fills: filled.fills } };
}
