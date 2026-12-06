import type { Id, SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { SoundPlan } from "./plan-client.ts";
import type { LayerCoverage } from "./plan-coverage.ts";
import { reachableFromOutput } from "./draft-check.ts";

/**
 * M4-08d: a plan may say two layers share one rhythm. This check asks two
 * separate questions of the finished draft: does one control source actually
 * drive every layer in that group, and does the rendered audio move at that
 * rhythm? A wired-but-motionless draft is a gap, not a pass.
 */

export interface RhythmCheck {
  readonly verdict: "complete" | "missing-control" | "missing-motion" | "no-shared-rhythm";
  readonly sharedLayers: readonly Id[];
  readonly controlSource?: Id;
  readonly controlSources: readonly Id[];
  readonly depthDb: number;
  readonly correlation: number;
  readonly periodSeconds: number;
  readonly detail: string;
}

/** Moving average so a steady low tone cannot look like a slow swell. */
function smooth(values: readonly number[], window: number): number[] {
  if (values.length <= window) return [...values];
  const out: number[] = [];
  for (let index = 0; index + window <= values.length; index += 1) {
    let sum = 0;
    for (let offset = 0; offset < window; offset += 1) sum += values[index + offset]!;
    out.push(sum / window);
  }
  return out;
}

/** Control sources that drive more than one modulation input, with their targets. */
function sharedSources(graph: SoundGraph): Array<{ source: Id; targets: Id[] }> {
  const reached = reachableFromOutput(graph);
  const bySource = new Map<Id, Set<Id>>();
  for (const connection of graph.connections) {
    if (connection.to.portId !== "modulationIn" || !reached.has(connection.to.nodeId)) continue;
    const targets = bySource.get(connection.from.nodeId) ?? new Set<Id>();
    targets.add(connection.to.nodeId);
    bySource.set(connection.from.nodeId, targets);
  }
  return [...bySource.entries()]
    .filter(([, targets]) => targets.size >= 2)
    .map(([source, targets]) => ({ source, targets: [...targets].sort() }))
    .sort((left, right) => right.targets.length - left.targets.length || left.source.localeCompare(right.source));
}

/** RMS per hop across the middle of the sound, in dB. */
function envelope(samples: Float32Array, sampleRate: number, hopSeconds: number): number[] {
  const hop = Math.max(1, Math.round(hopSeconds * sampleRate));
  const start = Math.floor(samples.length * 0.1);
  const end = Math.floor(samples.length * 0.9);
  const values: number[] = [];
  for (let offset = start; offset + hop <= end; offset += hop) {
    let sum = 0;
    for (let index = 0; index < hop; index += 1) sum += samples[offset + index]! ** 2;
    values.push(Math.sqrt(sum / hop));
  }
  return values;
}

/** Highest normalised autocorrelation for lags inside the drum-rate band. */
function periodicity(levels: readonly number[], hopSeconds: number, rateHz: [number, number]): { correlation: number; periodSeconds: number } {
  if (levels.length < 20) return { correlation: 0, periodSeconds: 0 };
  const mean = levels.reduce((sum, value) => sum + value, 0) / levels.length;
  const centred = levels.map(value => value - mean);
  const variance = centred.reduce((sum, value) => sum + value * value, 0);
  if (variance <= 0) return { correlation: 0, periodSeconds: 0 };
  let best = { correlation: 0, periodSeconds: 0 };
  const minimumLag = Math.max(1, Math.round((1 / rateHz[1]) / hopSeconds));
  const maximumLag = Math.min(centred.length - 2, Math.round((1 / rateHz[0]) / hopSeconds));
  for (let lag = minimumLag; lag <= maximumLag; lag += 1) {
    let sum = 0;
    for (let index = 0; index + lag < centred.length; index += 1) sum += centred[index]! * centred[index + lag]!;
    const correlation = sum / variance;
    if (correlation > best.correlation) best = { correlation, periodSeconds: Number((lag * hopSeconds).toFixed(3)) };
  }
  return { correlation: Number(best.correlation.toFixed(3)), periodSeconds: best.periodSeconds };
}

export function checkRhythm(
  graph: SoundGraph,
  plan: SoundPlan,
  coverage: readonly LayerCoverage[],
  samples: Float32Array,
  sampleRate: number,
): RhythmCheck {
  const names = new Map(plan.layers.map(layer => [layer.id, layer.name]));
  const ids = new Set(plan.layers.map(layer => layer.id));
  const pair = plan.layers.find(layer => layer.sharesRhythmWith !== undefined && ids.has(layer.sharesRhythmWith));
  if (pair === undefined) {
    return {
      verdict: "no-shared-rhythm", sharedLayers: [], controlSources: [], depthDb: 0, correlation: 0, periodSeconds: 0,
      detail: "计划没有声明共用节奏，不检查这一项。",
    };
  }
  const partner = plan.layers.find(layer => layer.id === pair.sharesRhythmWith)!;
  const sharedLayers: Id[] = [pair.id, partner.id];
  const firstTargets = new Set(coverage.find(layer => layer.id === pair.id)?.nodeIds);
  const secondTargets = new Set(coverage.find(layer => layer.id === partner.id)?.nodeIds);
  const shared = sharedSources(graph).filter(({ targets }) => targets.some(first =>
    firstTargets.has(first) && targets.some(second => second !== first && secondTargets.has(second)),
  ));
  const levels = smooth(envelope(samples, sampleRate, 0.01), 5);
  const sorted = [...levels].sort((left, right) => left - right);
  const percentile = (ratio: number): number => sorted[Math.min(sorted.length - 1, Math.floor(ratio * sorted.length))] ?? 0;
  const depthDb = sorted.length === 0 ? 0 : Number((20 * Math.log10(Math.max(percentile(0.95), 1e-9) / Math.max(percentile(0.05), 1e-9))).toFixed(2));
  const { correlation, periodSeconds } = periodicity(levels, 0.01, [0.4, 2]);
  const label = (id: Id): string => names.get(id) ?? id;

  if (shared.length === 0) {
    const modulated = graph.connections.filter(connection => connection.to.portId === "modulationIn").map(connection => connection.to.nodeId);
    const reason = modulated.length === 0
      ? "没有控制连线"
      : "没有找到一条控制源同时驱动计划里的这两层，并且两层都接到了输出";
    return {
      verdict: "missing-control", sharedLayers, controlSources: [],
      depthDb, correlation, periodSeconds,
      detail: `节奏未实现：${label(pair.id)} 与 ${label(partner.id)} 应该由同一个节奏控制。检查结果：${reason}。`,
    };
  }
  const source = shared[0]!.source;
  const controlSources = shared.map(entry => entry.source);
  if (correlation < 0.35 || depthDb < 1.0) {
    return {
      verdict: "missing-motion", sharedLayers, controlSource: source, controlSources,
      depthDb, correlation, periodSeconds,
      detail: `节奏未实现：${source} 已同时接到 ${shared[0]!.targets.join("、")}，但整段 WAV 只有 ${depthDb.toFixed(1)} dB 起伏、周期相关 ${correlation.toFixed(2)}，听不出共同节奏。`,
    };
  }
  return {
    verdict: "complete", sharedLayers, controlSource: source, controlSources,
    depthDb, correlation, periodSeconds,
    detail: `节奏已实现：${source} 同时驱动 ${shared[0]!.targets.join("、")}，WAV 起伏 ${depthDb.toFixed(1)} dB、周期约 ${periodSeconds.toFixed(2)} 秒（相关 ${correlation.toFixed(2)}）。`,
  };
}
