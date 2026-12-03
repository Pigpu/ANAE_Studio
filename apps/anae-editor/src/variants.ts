import type { GraphOperation, NodeDefinition, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";

export interface VariantChange {
  readonly nodeId: string;
  readonly parameterId: string;
  readonly value: number;
}

export interface VariantCandidate {
  readonly id: string;
  readonly seed: number;
  readonly index: number;
  readonly parentGraphId: string;
  readonly parentRevision: number;
  readonly changes: readonly VariantChange[];
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: "INVALID_GRAPH", message } };
}

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomFor(seed: number, graphId: string, nodeId: string, parameterId: string, index: number): number {
  let state = hashText(`${seed}\u0000${graphId}\u0000${nodeId}\u0000${parameterId}\u0000${index}`);
  state = (state + 0x6d2b79f5) >>> 0;
  let value = state;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

function quantize(value: number, minimum: number, maximum: number, integer: boolean): number {
  const step = integer ? 1 : 0.01;
  return Math.min(maximum, Math.max(minimum, Math.round(value / step) * step));
}

/**
 * Variants only change public numeric parameters on unlocked subgraph call
 * nodes. Values depend on the seed, graph ID, node ID, parameter ID and
 * candidate index, so the same graph and seed reproduce the same set even
 * after a revision-only undo.
 */
export function generateVariants(
  graph: SoundGraph,
  definitions: readonly NodeDefinition[],
  seed: number,
  count = 3,
): Result<readonly VariantCandidate[]> {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 4294967295) {
    return failure("Seed must be an integer between 0 and 4294967295.");
  }
  if (!Number.isSafeInteger(count) || count < 1 || count > 5) {
    return failure("Variant count must be between 1 and 5.");
  }
  const lockedLayers = new Set(graph.layers.filter(layer => layer.locked).map(layer => layer.id));
  const eligible = graph.nodes
    .filter(node => node.moduleId.startsWith("anae.subgraph."))
    .filter(node => node.locked !== true)
    .filter(node => node.layerId === undefined || !lockedLayers.has(node.layerId))
    .filter(node => definitions.some(definition => definition.id === node.moduleId && definition.version === node.moduleVersion));
  if (eligible.length === 0) return failure("No unlocked public subgraph parameters are available for variants.");

  const candidates: VariantCandidate[] = [];
  for (let index = 0; index < count; index += 1) {
    const changes: VariantChange[] = [];
    for (const node of eligible) {
      const definition = definitions.find(item => item.id === node.moduleId && item.version === node.moduleVersion)!;
      for (const parameter of definition.parameters) {
        if (!Number.isFinite(parameter.minimum) || !Number.isFinite(parameter.maximum)) continue;
        const integer = parameter.id === "pitchHz" || parameter.maximum - parameter.minimum > 10;
        const random = randomFor(seed, graph.graphId, node.id, parameter.id, index);
        const value = quantize(
          parameter.minimum + random * (parameter.maximum - parameter.minimum),
          parameter.minimum,
          parameter.maximum,
          integer,
        );
        changes.push({ nodeId: node.id, parameterId: parameter.id, value });
      }
    }
    if (changes.length === 0) return failure("No numeric public parameters are available for variants.");
    candidates.push({
      id: `variant-${seed}-${index}`,
      seed,
      index,
      parentGraphId: graph.graphId,
      parentRevision: graph.revision,
      changes,
    });
  }
  return { ok: true, value: candidates };
}

export function variantGraph(graph: SoundGraph, candidate: VariantCandidate): Result<SoundGraph> {
  if (variantIsStale(candidate, graph)) {
    return failure("The variant no longer matches the parent graph revision.");
  }
  const values = new Map<string, Map<string, number>>();
  for (const change of candidate.changes) {
    const byParameter = values.get(change.nodeId) ?? new Map<string, number>();
    byParameter.set(change.parameterId, change.value);
    values.set(change.nodeId, byParameter);
  }
  const next = JSON.parse(JSON.stringify(graph)) as SoundGraph;
  for (const node of next.nodes) {
    const byParameter = values.get(node.id);
    if (byParameter === undefined) continue;
    const parameters = { ...node.parameters };
    for (const [parameterId, value] of byParameter) parameters[parameterId] = value;
    (node as { parameters: Record<string, number> }).parameters = parameters;
  }
  return { ok: true, value: next };
}

export function variantOperations(candidate: VariantCandidate): GraphOperation[] {
  return candidate.changes.map(change => ({
    type: "parameter.set",
    nodeId: change.nodeId,
    parameterId: change.parameterId,
    value: change.value,
  }));
}

export function variantIsStale(candidate: VariantCandidate, graph: SoundGraph): boolean {
  return candidate.parentGraphId !== graph.graphId || candidate.parentRevision !== graph.revision;
}

/** Checked both before queueing and again inside the serialized adoption. */
export function variantAdoptionBlocker(
  candidate: VariantCandidate,
  graph: SoundGraph,
  currentSession: number,
  parentSession: number | undefined,
): string | null {
  if (parentSession === undefined || parentSession !== currentSession) {
    return "候选已失效：工程已切换，请重新生成。";
  }
  if (variantIsStale(candidate, graph)) {
    return "候选已过期：父工程修订已变化，请重新生成。";
  }
  return null;
}