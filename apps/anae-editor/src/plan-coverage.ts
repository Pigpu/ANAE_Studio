import type { Id, SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { SoundPlan } from "./plan-client.ts";
import { reachableFromOutput } from "./draft-check.ts";

/**
 * M4-08e: after a plan-driven build, report which planned layers the actual
 * draft implements. Attribution is by node id prefix (the build prompt asks for
 * `<layer id>-...`), with a module match as the fallback. A layer is complete
 * only when it owns nodes that reach the output.
 */

export interface LayerCoverage {
  readonly id: Id;
  readonly name: string;
  readonly nodeIds: readonly Id[];
  readonly reachesOutput: boolean;
  readonly status: "complete" | "missing" | "disconnected";
}

export function planCoverage(graph: SoundGraph, plan: SoundPlan, existing: readonly Id[] = []): LayerCoverage[] {
  const reached = reachableFromOutput(graph);
  const taken = new Set<Id>(existing);
  const byPrefix = plan.layers.map(layer => {
    const prefix = `${layer.id}-`;
    const nodeIds = graph.nodes
      .filter(node => !taken.has(node.id) && (node.id === layer.id || node.id.startsWith(prefix)))
      .map(node => node.id);
    for (const id of nodeIds) taken.add(id);
    return { layer, nodeIds };
  });
  // Any node the prefixes missed is attributed to the first layer that lists
  // its module, so a model that forgets the prefix still gets credit.
  for (const node of graph.nodes) {
    if (taken.has(node.id)) continue;
    const owner = byPrefix.find(entry => entry.layer.modules.includes(node.moduleId));
    if (owner === undefined) continue;
    (owner.nodeIds as Id[]).push(node.id);
    taken.add(node.id);
  }
  return byPrefix.map(({ layer, nodeIds }) => {
    const nodes = [...nodeIds];
    const connected = nodes.length > 0 && nodes.every(id => reached.has(id));
    return {
      id: layer.id,
      name: layer.name,
      nodeIds: nodes,
      reachesOutput: connected,
      status: nodes.length === 0 ? "missing" : connected ? "complete" : "disconnected",
    };
  });
}

/** One readable line: which planned layers are built, which are gaps. */
export function coverageText(coverage: readonly LayerCoverage[]): string {
  const completed = coverage.filter(layer => layer.status === "complete");
  const gaps = coverage.filter(layer => layer.status !== "complete");
  const head = `声层对应：计划 ${coverage.length} 层，完成 ${completed.length} 层`;
  if (gaps.length === 0) return `${head}；${completed.map(layer => `${layer.name}（${layer.nodeIds.length} 节点）`).join('、')}。`;
  const gapText = gaps
    .map(layer => `${layer.name}（${layer.status === "missing" ? "没有节点" : "没有接到输出"}）`)
    .join('、');
  return `${head}；缺口：${gapText}。`;
}