import type { GraphOperation, Id, SoundGraph } from "../../../packages/contracts/src/index.ts";

/**
 * M4-08d: after the draft is built, look at the actual render before showing it
 * as finished. The check is deliberately small and factual: is there an output,
 * is anything audible, are there near-full-scale samples, and does every planned
 * layer reach the output. A locatable clipping problem is repaired once.
 */

export interface RenderedDraft {
  readonly peak: number;
  readonly rms: number;
  readonly nearFullScale: number;
  readonly frames: number;
}

export interface LayerReachability {
  readonly id: Id;
  readonly name: string;
  readonly nodeIds: readonly Id[];
  readonly reachesOutput: boolean;
}

export interface DraftRenderCheck {
  readonly peak: number;
  readonly rms: number;
  readonly nearFullScale: number;
  readonly audible: boolean;
  readonly layers: readonly LayerReachability[];
  readonly repaired: boolean;
  readonly repairNote?: string;
  /** Operations that fix the problem, applied to the draft only. */
  readonly repairOperations?: readonly GraphOperation[];
}

const nearFullScaleLevel = 0.99;
const silenceLevel = 1e-5;

/** Nodes that carry audio from the output back to their sources. */
export function reachableFromOutput(graph: SoundGraph): Set<Id> {
  const reached = new Set<Id>();
  if (graph.output === null) return reached;
  const queue: Id[] = [graph.output.nodeId];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (reached.has(next)) continue;
    reached.add(next);
    for (const connection of graph.connections) {
      if (connection.to.nodeId === next) queue.push(connection.from.nodeId);
    }
  }
  return reached;
}

export function checkLayers(graph: SoundGraph, layers: readonly { id: Id; name: string; nodeIds: readonly Id[] }[]): LayerReachability[] {
  const reached = reachableFromOutput(graph);
  return layers
    // A layer with no nodes (a parameter-only edit) has nothing to connect.
    .filter(layer => layer.nodeIds.length > 0)
    .map(layer => ({
      id: layer.id,
      name: layer.name,
      nodeIds: layer.nodeIds,
      reachesOutput: layer.nodeIds.every(nodeId => reached.has(nodeId)),
    }));
}

export function measureSamples(samples: readonly Float32Array[]): RenderedDraft {
  let peak = 0;
  let sum = 0;
  let count = 0;
  let nearFullScale = 0;
  for (const channel of samples) {
    for (const sample of channel) {
      const value = Math.abs(sample);
      if (value > peak) peak = value;
      if (value >= nearFullScaleLevel) nearFullScale += 1;
      sum += sample * sample;
      count += 1;
    }
  }
  return { peak, rms: count === 0 ? 0 : Math.sqrt(sum / count), nearFullScale, frames: samples[0]?.length ?? 0 };
}

/**
 * The repair is a single documented operation: lower the gain that already feeds
 * the output when the graph has one, otherwise add one trim stage. Everything
 * else stays as the model proposed it.
 */
export function repairForClipping(graph: SoundGraph, rendered: RenderedDraft, layerId: Id): { operations: GraphOperation[]; note: string } {
  if (rendered.peak < nearFullScaleLevel || graph.output === null) return { operations: [], note: '' };
  const target = 0.85 / rendered.peak;
  const outputNode = graph.nodes.find(node => node.id === graph.output?.nodeId);
  if (outputNode?.moduleId === "anae.gain") {
    const next = Math.max(0.01, Math.min(1, (outputNode.parameters.gain ?? 0.5) * target));
    return {
      operations: [{ type: "parameter.set", nodeId: outputNode.id, parameterId: "gain", value: Math.round(next * 1000) / 1000 }],
      note: `把总增益 ${outputNode.parameters.gain ?? 0.5} 降到 ${(Math.round(next * 1000) / 1000).toFixed(3)}`,
    };
  }
  const gain = Math.max(0.01, Math.min(1, target));
  return {
    operations: [
      { type: "node.add", node: { id: "draft-trim", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId, parameters: { gain: Math.round(gain * 1000) / 1000 } } },
      {
        type: "connection.add",
        connection: { id: "draft-trim-input", from: { nodeId: graph.output.nodeId, portId: graph.output.portId }, to: { nodeId: "draft-trim", portId: "audioIn" } },
      },
      { type: "output.set", output: { nodeId: "draft-trim", portId: "audioOut" } },
    ],
    note: `在输出前加一级 ${gain.toFixed(3)} 的增益`,
  };
}

export function describeCheck(check: DraftRenderCheck): string {
  const layers = check.layers.length === 0
    ? ''
    : `；${check.layers.map(layer => `${layer.name}${layer.reachesOutput ? '已接到输出' : '没有接到输出'}`).join('、')}`;
  const clipping = check.nearFullScale === 0
    ? '没有满刻度样本'
    : `${check.nearFullScale} 个样本接近满刻度`;
  const repair = check.repairNote === undefined
    ? ''
    : `；${check.repaired ? '已修正一次' : '尝试修正一次，电平仍接近满刻度'}（${check.repairNote}）`;
  return `渲染检查：峰值 ${check.peak.toFixed(3)}、RMS ${(20 * Math.log10(Math.max(check.rms, 1e-9))).toFixed(1)} dB、${clipping}、${check.audible ? '有声音' : '全程静音'}${layers}${repair}`;
}
