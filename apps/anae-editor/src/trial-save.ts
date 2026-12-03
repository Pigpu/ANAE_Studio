import type { NodeInstance, SoundGraph } from "../../../packages/contracts/src/index.ts";

export interface TrialSaveState {
  readonly graph: Pick<SoundGraph, "nodes">;
  readonly sampleBindings: Readonly<Record<string, unknown>>;
  readonly nodeNames: Readonly<Record<string, string>>;
}

/**
 * The trial candidate format stores the call graph, definitions and layout,
 * but not asset bytes, bindings or custom node names. Refuse a save that would
 * silently drop any of them.
 */
export function trialPasteBlocker(snapshot: {
  readonly nodes: readonly Pick<NodeInstance, "moduleId">[];
  readonly names: Readonly<Record<string, string>>;
}): string | null {
  if (snapshot.nodes.some(node => node.moduleId === "anae.sample-player")) {
    return "试用格式不支持素材节点，未粘贴";
  }
  if (Object.keys(snapshot.names).length > 0) {
    return "试用格式不保存节点名称，未粘贴带名称的节点";
  }
  return null;
}

export function trialSaveBlocker(state: TrialSaveState): string | null {
  if (state.graph.nodes.some((node: NodeInstance) => node.moduleId === "anae.sample-player")) {
    return "当前工程包含素材采样节点，候选格式不保存素材字节和绑定";
  }
  if (Object.keys(state.sampleBindings).length > 0) {
    return "当前工程包含素材绑定，候选格式不保存素材字节";
  }
  if (Object.keys(state.nodeNames).length > 0) {
    return "当前工程包含自定义节点名称，候选格式不保存节点名称";
  }
  return null;
}