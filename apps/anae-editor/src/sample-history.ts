import type { SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { SampleAsset, SampleBinding } from "./samples.ts";

/** Metadata for every active node-to-sample binding at one point in history. */
export type SampleBindingSnapshot = Record<string, SampleBinding>;

export function snapshotSampleBindings(
  bindings: Readonly<Record<string, SampleBinding>>,
): SampleBindingSnapshot {
  return Object.fromEntries(Object.entries(bindings).map(([nodeId, binding]) => [nodeId, { ...binding }]));
}

export function sameSampleBindings(
  left: Readonly<Record<string, SampleBinding>>,
  right: Readonly<Record<string, SampleBinding>>,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** A binding can change the sound even when the graph's numeric sample handle stays the same. */
export function lockedSampleBindingChange(
  graph: Pick<SoundGraph, "nodes" | "layers">,
  current: Readonly<SampleBindingSnapshot>,
  target: Readonly<SampleBindingSnapshot>,
): string | undefined {
  const lockedLayers = new Set(graph.layers.filter(layer => layer.locked).map(layer => layer.id));
  return graph.nodes.find(node =>
    current[node.id]?.assetId !== target[node.id]?.assetId
    && (node.locked === true || (node.layerId !== undefined && lockedLayers.has(node.layerId))),
  )?.id;
}

/** Resolve a metadata snapshot to the session assets the engine needs. */
export function resolveSampleBindings(
  bindings: Readonly<Record<string, SampleBinding>>,
  findAsset: (assetId: string) => SampleAsset | undefined,
): Map<string, SampleAsset> {
  const resolved = new Map<string, SampleAsset>();
  for (const [nodeId, binding] of Object.entries(bindings)) {
    const asset = findAsset(binding.assetId);
    if (asset !== undefined) resolved.set(nodeId, asset);
  }
  return resolved;
}
