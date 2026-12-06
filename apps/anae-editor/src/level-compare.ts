import type { Endpoint, Id, SoundGraph } from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";

/**
 * M4-06d: keep the level of a short burst when a reverb is inserted.
 *
 * The registry reverb crossfades dry and wet, so inserting `wet = w` attenuates
 * the dry path by `1 - w` before the tail is even added. `anae.gain` only
 * attenuates (maximum 1), so no single gain stage can raise that back. The
 * compensation feeds the same input into a parallel gain of `w` and sums it
 * with the reverb in a mixer: the dry part is restored exactly, the model's wet
 * level and the original gain/envelope stay untouched.
 *
 * The numbers below are pure; the caller renders both graphs and passes the
 * measured RMS back in, so the amount that ends up in the graph comes from the
 * actual render rather than from the formula alone.
 */

/** The fixed window used to compare a short burst before and after a reverb. */
export const levelWindowFromSeconds = 0;
export const levelWindowToSeconds = 0.12;
/** Render a little more than the window so a shorter render cannot clip it. */
export const levelRenderSeconds = 0.2;

export interface Pcm16Wav {
  readonly sampleRateHz: number;
  readonly channels: readonly Float32Array[];
}

function ascii(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  );
}

/** Decode the 16-bit PCM WAV the renderer writes, including extra chunks. */
export function decodePcm16Wav(buffer: ArrayBuffer): Pcm16Wav {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44) throw new Error("WAV 文件过短。");
  if (ascii(view, 0) !== "RIFF" || ascii(view, 8) !== "WAVE") throw new Error("不是 RIFF/WAVE 文件。");
  let offset = 12;
  let sampleRateHz = 0;
  let channelCount = 0;
  let bits = 0;
  while (offset + 8 <= buffer.byteLength) {
    const id = ascii(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (view.getUint16(body, true) !== 1) throw new Error("WAV 不是 PCM 编码。");
      channelCount = view.getUint16(body + 2, true);
      sampleRateHz = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (bits !== 16) throw new Error("WAV 不是 16 位采样。");
      if (channelCount !== 1 && channelCount !== 2) throw new Error("只支持单声道或双声道 WAV。");
      const frames = Math.floor(size / (channelCount * 2));
      const channels: Float32Array[] = [];
      for (let channel = 0; channel < channelCount; channel += 1) {
        const samples = new Float32Array(frames);
        for (let frame = 0; frame < frames; frame += 1) {
          samples[frame] = view.getInt16(body + frame * channelCount * 2 + channel * 2, true) / 32768;
        }
        channels.push(samples);
      }
      return { sampleRateHz, channels };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV 缺少 data 数据块。");
}

/**
 * Root-mean-square of every channel inside a time window. Returns null when the
 * window holds no samples at all.
 */
export function rmsWindow(wav: Pcm16Wav, fromSeconds: number, toSeconds: number): number | null {
  const from = Math.max(0, Math.floor(fromSeconds * wav.sampleRateHz));
  const to = Math.ceil(toSeconds * wav.sampleRateHz);
  let sum = 0;
  let count = 0;
  for (const channel of wav.channels) {
    const end = Math.min(to, channel.length);
    for (let index = from; index < end; index += 1) {
      const sample = channel[index] ?? 0;
      sum += sample * sample;
      count += 1;
    }
  }
  return count === 0 ? null : Math.sqrt(sum / count);
}

/** Peak magnitude across every channel, for the clipping check. */
export function peakOf(wav: Pcm16Wav): number {
  let peak = 0;
  for (const channel of wav.channels) {
    for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
  }
  return peak;
}

/** Difference in dB between two RMS levels; null when either side is silent. */
export function levelDeltaDb(reference: number | null, candidate: number | null): number | null {
  if (reference === null || candidate === null || reference <= 0 || candidate <= 0) return null;
  return 20 * Math.log10(candidate / reference);
}

export interface ReverbLevelPlan {
  readonly reverbId: Id;
  readonly input: Endpoint;
  readonly layerId: Id;
  readonly wet: number;
  readonly dryNodeId: Id;
  readonly mixNodeId: Id;
}

/**
 * Compensate the reverb that currently owns the draft output. A reverb deeper in
 * the chain (with other processing after it) is reported as unsupported instead
 * of being rewritten, so the model's proposal is never silently restructured.
 */
export function planReverbLevelCompensation(
  draft: SoundGraph, addedNodeIds: readonly Id[], originalOutput: Endpoint | null,
): ReverbLevelPlan | null {
  const output = draft.output;
  if (output === null) return null;
  if (!addedNodeIds.includes(output.nodeId)) return null;
  const reverb = draft.nodes.find(node => node.id === output.nodeId);
  if (reverb === undefined || reverb.moduleId !== "anae.reverb" || reverb.moduleVersion !== "0.1.0") return null;
  const incoming = draft.connections.find(connection => connection.to.nodeId === reverb.id && connection.to.portId === "audioIn");
  if (incoming === undefined || originalOutput === null
    || incoming.from.nodeId !== originalOutput.nodeId || incoming.from.portId !== originalOutput.portId) return null;
  const declared = reverb.parameters.wet;
  const wet = typeof declared === "number" && Number.isFinite(declared) ? Math.min(1, Math.max(0, declared)) : 0.3;
  if (wet <= 0) return null;
  return {
    reverbId: reverb.id,
    input: { nodeId: incoming.from.nodeId, portId: incoming.from.portId },
    layerId: reverb.layerId ?? draft.layers[0]?.id ?? "main",
    wet,
    dryNodeId: `${reverb.id}-dry`,
    mixNodeId: `${reverb.id}-mix`,
  };
}

/**
 * Tool calls that add the parallel dry path. `dryGain` starts at the analytic
 * `wet` and is replaced by the value measured from the actual render.
 */
export function compensationCalls(plan: ReverbLevelPlan, dryGain: number): readonly AgentToolCall[] {
  const gain = Math.min(1, Math.max(0, dryGain));
  return [
    {
      tool: "add-node", nodeId: plan.dryNodeId, moduleId: "anae.gain", moduleVersion: "0.1.0",
      layerId: plan.layerId, parameters: { gain },
    },
    {
      tool: "connect", connectionId: `${plan.dryNodeId}-in`,
      from: plan.input, to: { nodeId: plan.dryNodeId, portId: "audioIn" },
    },
    {
      tool: "add-node", nodeId: plan.mixNodeId, moduleId: "anae.mixer", moduleVersion: "0.1.0",
      layerId: plan.layerId, parameters: { inputs: 2 },
    },
    {
      tool: "connect", connectionId: `${plan.mixNodeId}-wet`,
      from: { nodeId: plan.reverbId, portId: "audioOut" }, to: { nodeId: plan.mixNodeId, portId: "in1" },
    },
    {
      tool: "connect", connectionId: `${plan.mixNodeId}-dry`,
      from: { nodeId: plan.dryNodeId, portId: "audioOut" }, to: { nodeId: plan.mixNodeId, portId: "in2" },
    },
    { tool: "set-output", output: { nodeId: plan.mixNodeId, portId: "audioOut" } },
  ];
}

/**
 * Next dry-gain candidate from the measured error. One measurement gives a
 * multiplicative estimate; two or more give a secant step on the measured
 * curve, which is closer to linear than the gain itself. The result never goes
 * above `wet` (that would add level the source never had) or below zero.
 */
export interface LevelMeasurement {
  readonly gain: number;
  readonly deltaDb: number;
}

export function nextDryGain(measurements: readonly LevelMeasurement[], wet: number): number | null {
  if (measurements.length === 0) return null;
  const last = measurements[measurements.length - 1]!;
  const previous = measurements[measurements.length - 2];
  const multiplicative = last.gain * 10 ** (-last.deltaDb / 20);
  let candidate = multiplicative;
  if (previous !== undefined) {
    const slope = (last.deltaDb - previous.deltaDb) / (last.gain - previous.gain);
    if (Number.isFinite(slope) && Math.abs(slope) > 1e-6) candidate = last.gain - last.deltaDb / slope;
  }
  if (!Number.isFinite(candidate)) return null;
  return Math.min(wet, Math.max(0, candidate));
}

export function compensationSummary(plan: ReverbLevelPlan, dryGain: number, deltaDb: number | null, peak: number | null): string {
  const applied = dryGain.toFixed(3);
  const delta = deltaDb === null ? "无法测量" : `${deltaDb >= 0 ? "+" : ""}${deltaDb.toFixed(2)} dB`;
  const peakText = peak === null ? "无法测量" : peak.toFixed(3);
  return `电平补偿：并联干路 ${plan.dryNodeId}（增益 ${applied}）与${plan.reverbId}混合；`
    + `0–${levelWindowToSeconds.toFixed(2)} 秒 RMS 差 ${delta}，峰值 ${peakText}。`;
}
