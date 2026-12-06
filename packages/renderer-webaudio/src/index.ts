import type { ContractError, Envelope, Id, NodeInstance, PreviewRequest, PreviewSession, RenderContext, Renderer, RenderRequest, RenderResult, Result, SoundGraph, Version } from "../../contracts/src/index.ts";
import { encodePcm16 } from "./wav.ts";
import { buildGraphRouting, type GraphRouting } from "./graph-routing.ts";

const fadeSeconds = 0.008;
const previewGainLimit = 0.08;
/**
 * One bounded render window for direct renders, drafts and exports. Five second
 * sound effects are a normal request now, so the ceiling is 30 seconds; the
 * editor reads these same two numbers so preview, draft WAV and the applied
 * export cannot drift apart.
 */
export const renderDurationMinimum = 0.08;
export const renderDurationMaximum = 30;

// Chrome's DynamicsCompressorNode buffers 6 ms of audio to compute gain changes
// ahead of time, so every stage delays its output by that much. Measured in
// Chrome 131: 264 frames at 44.1 kHz and 288 frames at 48 kHz, 6 ms exactly.
const dynamicsLatencySeconds = 0.006;

function failure(code: ContractError["code"], message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

interface VoiceSignal {
  kind: "voice";
  source: NodeInstance;
  createSource: OscillatorFactory;
  frequency: number;
  frequencyEnvelope: Envelope | undefined;
}

interface FmSignal {
  kind: "fm";
  /** Carrier frequency in Hz. */
  frequency: number;
  frequencyEnvelope: Envelope | undefined;
  /** Modulator frequency divided by carrier frequency. */
  ratio: number;
  /** Modulation index: deviation divided by modulator frequency. */
  depth: number;
}

interface GainSignal {
  kind: "gain";
  level: number;
  envelope: Envelope | undefined;
  /** LFO driving the multiplicative modulation input, when one is connected. */
  modulation: LfoSignal | undefined;
  input: Signal;
}

interface LfoSignal {
  kind: "lfo";
  rate: number;
  depth: number;
}

/**
 * M1-06: a deterministic trigger producer. Events carry only a time and a
 * per-source sequence number; payload data is not executable in this slice.
 * The same signal object feeds offline rendering and realtime preview.
 */
interface EventSignal {
  kind: "event";
  events: readonly { timeSeconds: number; sequence: number }[];
}

interface PanSignal {
  kind: "pan";
  /** −1 is hard left, 0 centred, +1 hard right. */
  pan: number;
  input: Signal;
}

interface SampleSignal {
  kind: "sample";
  handle: number;
  sample: DecodedSample;
  /**
   * M2-R-13b: `anae.sample-player@0.2.0` transport. The merged start/stop
   * events are already sorted by project time, then timeline-before-connection
   * rank, then project order (the M1-06 rule). `undefined` keeps the untouched
   * 0.1.0 one-shot-at-render-start behaviour.
   */
  transport?: SampleTransport;
}

/** M2-R-13b: the sorted, payload-free start/stop table of one sample instance. */
interface SampleTransport {
  loop: boolean;
  events: readonly { timeSeconds: number; start: boolean }[];
  /** True when no start event was compiled: play from the render window start. */
  implicitStart: boolean;
}

/** One scheduled buffer source: the source's own start and stop times. */
interface SampleVoice {
  startAt: number;
  stopAt: number;
}

/**
 * A buffer source may need its own start/stop schedule (transport sources); the
 * default schedule is the render window. `scheduleSignal` consults this map.
 */
type VoiceSchedules = Map<AudioScheduledSourceNode, SampleVoice>;

interface GateSignal {
  kind: "gate";
  /**
   * Opens and closes in a deterministic order: project time first, then the
   * origin rank (timeline events before connection events, matching the order
   * in which they are stored) and finally the per-origin sequence. Two events
   * at the same instant keep that order, so the later one decides the state.
   */
  events: readonly { timeSeconds: number; open: boolean }[];
  input: Signal;
}

interface MixInput {
  portId: string;
  signal: Signal;
}

interface MixSignal {
  kind: "mix";
  inputs: MixInput[];
}

interface NoiseSignal {
  kind: "noise";
  color: "white" | "pink";
  seed: number;
  burstSeconds?: number;
}

interface DriveSignal {
  kind: "drive";
  mode: "distortion" | "saturation";
  drive: number;
  input: Signal;
}

interface DelaySignal {
  kind: "delay";
  timeSeconds: number;
  feedback: number;
  wet: number;
  input: Signal;
}

interface ReverbSignal {
  kind: "reverb";
  tailSeconds: number;
  wet: number;
  seed: number;
  input: Signal;
}

interface ModalSignal {
  kind: "modal";
  /** Fundamental resonance frequency in Hz. */
  frequency: number;
  /** Time for every mode to fall by 60 dB. */
  decaySeconds: number;
  gain: number;
  input: Signal;
}

interface CompressorSignal {
  kind: "compressor";
  threshold: number;
  ratio: number;
  input: Signal;
}

interface LimiterSignal {
  kind: "limiter";
  ceilingDb: number;
  input: Signal;
}

interface FilterSignal {
  kind: "filter";
  filterType: "lowpass" | "highpass" | "bandpass" | "notch" | "peaking";
  frequency: number;
  frequencyEnvelope: Envelope | undefined;
  q: number;
  qEnvelope: Envelope | undefined;
  gain: number;
  gainEnvelope: Envelope | undefined;
  input: Signal;
}

type Signal = VoiceSignal | FmSignal | GainSignal | MixSignal | NoiseSignal | FilterSignal | DriveSignal | DelaySignal | ReverbSignal | ModalSignal | CompressorSignal | LimiterSignal | LfoSignal | GateSignal | PanSignal | SampleSignal | EventSignal;

interface CompiledSignal {
  duration: number;
  signal: Signal;
}

interface ScheduledSignal {
  sources: AudioScheduledSourceNode[];
  output: GainNode;
  end: number;
  disconnect(): void;
}

type OscillatorFactory = (instance: NodeInstance, context: BaseAudioContext) => Result<OscillatorNode>;
type ResolveOscillator = (id: Id, version: Version) => OscillatorFactory | undefined;

/** Decoded sample data a host provides for a numeric sample handle. */
export interface DecodedSample {
  sampleRate: number;
  /** One Float32Array per channel, all the same length. */
  channels: readonly Float32Array[];
  durationSeconds: number;
}

type ResolveSample = (handle: number, nodeId?: Id) => DecodedSample | undefined;

/** A live preview's final output node, after fade and protection gain. */
export interface PreviewObservation {
  readonly output: AudioNode;
  readonly session: PreviewSession;
  readonly sampleRate: number;
}

export type ObservePreview = (observation: PreviewObservation) => void;

/** A host can share one AudioContext across preview renderers in one session. */
export interface PreviewContextHost {
  context?: AudioContext;
}

/**
 * The read-only data a planned render needs from an execution plan. Keeping the
 * shape local avoids importing the planner's private module; callers pass an
 * ExecutionPlan value, which is structurally compatible.
 */
export interface ExecutionPlanView {
  readonly order: readonly { readonly id: Id }[];
  readonly snapshot: SoundGraph;
}

export interface PlanRenderRequest {
  readonly plan: ExecutionPlanView;
  readonly durationSeconds: number;
  readonly sampleRateHz: number;
  readonly channels: 1 | 2;
}

export interface PlanPreviewRequest {
  readonly render: PlanRenderRequest;
  readonly gain: number;
}

/** Internal renderer entry that prepares nodes in the plan's dependency order. */
export interface PlanRenderer {
  readonly backendId: Id;
  render(request: PlanRenderRequest, context?: RenderContext): Promise<Result<RenderResult>>;
  startPreview(request: PlanPreviewRequest, signal?: AbortSignal): Promise<Result<PreviewSession>>;
}

const createSine: OscillatorFactory = (_, audio) => ({ ok: true, value: audio.createOscillator() });
const mixerMaxInputs = 8;
const mixerDefaultInputs = 2;
const mixerInputPorts: readonly string[] = Array.from({ length: mixerMaxInputs }, (_, index) => `in${index + 1}`);

function noiseSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomSequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const driveCurveLength = 4096;
function driveCurve(mode: DriveSignal["mode"], drive: number): Float32Array {
  const curve = new Float32Array(driveCurveLength);
  for (let index = 0; index < driveCurveLength; index += 1) {
    const input = (index * 2) / (driveCurveLength - 1) - 1;
    curve[index] = mode === "distortion"
      ? Math.max(-1, Math.min(1, input * drive)) * 0.5
      : Math.tanh(input * drive) * (0.5 / Math.tanh(drive));
  }
  return curve;
}

const limiterCurveLength = 4096;
function limiterCurve(ceiling: number): Float32Array {
  const curve = new Float32Array(limiterCurveLength);
  for (let index = 0; index < limiterCurveLength; index += 1) {
    const input = (index * 2) / (limiterCurveLength - 1) - 1;
    curve[index] = Math.max(-ceiling, Math.min(ceiling, input));
  }
  return curve;
}

// Inharmonic partial ratios of a free-free bar. Their exact spacing keeps the
// result metallic instead of harmonic, and each mode decays at the same T60.
const modalRatios = [1, 2.756, 5.404, 8.933] as const;
const modalAmplitudes = [1, 0.55, 0.35, 0.22] as const;

/**
 * The impulse response of four parallel damped modes. Convolving short input
 * with this FIR is equivalent to driving a bank of two-pole resonators, while
 * keeping the decay time independent of the sample rate and guaranteeing a
 * finite, non-growing tail.
 *
 * Normalize the whole response to unit energy. Peak-normalizing one IR sample
 * only bounds a single click: a steady tone at a resonance keeps adding energy
 * until the output clips. Unit energy bounds the accumulated response instead,
 * so a low-level resonant tone stays inside the output range and short
 * excitations keep a usable level.
 */
function modalImpulse(audio: BaseAudioContext, frequency: number, decaySeconds: number): AudioBuffer {
  const length = Math.max(1, Math.ceil(decaySeconds * audio.sampleRate));
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  const nyquist = audio.sampleRate / 2;
  let energy = 0;
  for (let index = 0; index < length; index += 1) {
    const time = index / audio.sampleRate;
    const decay = Math.exp((-6.907755278982137 * time) / decaySeconds);
    let sample = 0;
    for (let mode = 0; mode < modalRatios.length; mode += 1) {
      const modeFrequency = frequency * modalRatios[mode]!;
      if (modeFrequency >= nyquist * 0.98) continue;
      sample += modalAmplitudes[mode]! * Math.sin(2 * Math.PI * modeFrequency * time);
    }
    sample *= decay;
    data[index] = sample;
    energy += sample * sample;
  }
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (let index = 0; index < length; index += 1) data[index] = (data[index] ?? 0) * scale;
  return buffer;
}

function reverbImpulse(audio: BaseAudioContext, tailSeconds: number, seed: number): AudioBuffer {
  const length = Math.max(1, Math.ceil(tailSeconds * audio.sampleRate));
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  const random = randomSequence(seed);
  let energy = 0;
  for (let index = 0; index < length; index += 1) {
    const decay = Math.exp((-6.907755 * index) / length);
    const value = (random() * 2 - 1) * decay;
    data[index] = value;
    energy += value * value;
  }
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (let index = 0; index < length; index += 1) data[index] = (data[index] ?? 0) * scale;
  return buffer;
}

function compileNode(
  graph: RenderRequest["graph"], routing: GraphRouting, id: Id, resolve: ResolveOscillator | undefined, resolveSample: ResolveSample | undefined,
  path: Set<Id>, cache: Map<Id, Signal>,
): Result<Signal> {
  const cached = cache.get(id);
  if (cached !== undefined) return { ok: true, value: cached };
  if (path.has(id)) return failure("UNSUPPORTED_CAPABILITY", "The audio path contains a cycle.");
  path.add(id);
  try {
    const node = routing.node(id);
    if (!node) return failure("UNSUPPORTED_CAPABILITY", "The output path references a missing node.");
    if (node.moduleId === "anae.event-source" && node.moduleVersion === "0.1.0") {
      const atSeconds = node.parameters.atSeconds ?? 0.1;
      const intervalSeconds = node.parameters.intervalSeconds ?? 0;
      const count = node.parameters.count ?? 1;
      if (!Number.isFinite(atSeconds) || atSeconds < 0 || atSeconds > 30) {
        return failure("INVALID_GRAPH", `Event source ${id} atSeconds must be between 0 and 30 seconds.`);
      }
      if (!Number.isFinite(intervalSeconds) || intervalSeconds < 0 || intervalSeconds > 10) {
        return failure("INVALID_GRAPH", `Event source ${id} intervalSeconds must be between 0 and 10 seconds.`);
      }
      if (!Number.isInteger(count) || count < 1 || count > 16) {
        return failure("INVALID_GRAPH", `Event source ${id} count must be an integer from 1 to 16.`);
      }
      if (count > 1 && intervalSeconds <= 0) {
        return failure("INVALID_GRAPH", `Event source ${id} needs a positive intervalSeconds when count is greater than 1.`);
      }
      const signal: EventSignal = {
        kind: "event",
        events: Array.from({ length: count }, (_, index) => ({
          timeSeconds: Math.round((atSeconds + index * intervalSeconds) * 1e9) / 1e9,
          sequence: index,
        })),
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if ((node.moduleId === "anae.white-noise" || node.moduleId === "anae.pink-noise" || node.moduleId === "anae.noise-burst")
      && node.moduleVersion === "0.1.0") {
      const color = node.moduleId === "anae.pink-noise" ? "pink" : "white";
      const signal: NoiseSignal = { kind: "noise", color, seed: noiseSeed(`${graph.seed}:${node.id}:${color}`) };
      if (node.moduleId === "anae.noise-burst") {
        const duration = node.parameters.duration;
        if (duration === undefined || !Number.isFinite(duration) || duration < 0.005 || duration > 0.08) {
          return failure("INVALID_GRAPH", "Noise burst duration must be between 0.005 and 0.08 seconds.");
        }
        signal.burstSeconds = duration;
      }
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    const filterTypes: Record<string, FilterSignal["filterType"]> = {
      "anae.lowpass": "lowpass", "anae.highpass": "highpass", "anae.bandpass": "bandpass",
      "anae.notch": "notch", "anae.parametric-eq": "peaking",
    };
    const filterType = filterTypes[node.moduleId];
    if (filterType !== undefined && node.moduleVersion === "0.1.0") {
      const frequency = node.parameters.frequency;
      const qParameterId = filterType === "lowpass" || filterType === "highpass" ? "resonance" : "q";
      const q = node.parameters[qParameterId];
      const gain = filterType === "peaking" ? node.parameters.gain : 0;
      if (frequency === undefined || !Number.isFinite(frequency) || q === undefined || !Number.isFinite(q)
        || gain === undefined || !Number.isFinite(gain)) {
        return failure("INVALID_GRAPH", "The filter frequency, Q or gain is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1) return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: FilterSignal = {
        kind: "filter", filterType, frequency, frequencyEnvelope: node.envelopes?.frequency,
        q, qEnvelope: node.envelopes?.[qParameterId], gain,
        gainEnvelope: filterType === "peaking" ? node.envelopes?.gain : undefined, input: input.value,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    const driveModes: Record<string, DriveSignal["mode"]> = {
      "anae.distortion": "distortion", "anae.saturation": "saturation",
    };
    const driveMode = driveModes[node.moduleId];
    if (driveMode !== undefined && node.moduleVersion === "0.1.0") {
      const drive = node.parameters.drive;
      if (drive === undefined || !Number.isFinite(drive) || drive <= 0) {
        return failure("INVALID_GRAPH", "The drive value is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: DriveSignal = { kind: "drive", mode: driveMode, drive, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.delay" && node.moduleVersion === "0.1.0") {
      const timeMs = node.parameters.timeMs;
      const feedback = node.parameters.feedback;
      const wet = node.parameters.wet;
      if (timeMs === undefined || !Number.isFinite(timeMs) || timeMs <= 0
        || feedback === undefined || !Number.isFinite(feedback) || feedback < 0 || feedback >= 1
        || wet === undefined || !Number.isFinite(wet) || wet < 0 || wet > 1) {
        return failure("INVALID_GRAPH", "The delay time, feedback or wet mix is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: DelaySignal = {
        kind: "delay", timeSeconds: timeMs / 1000, feedback, wet, input: input.value,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.reverb" && node.moduleVersion === "0.1.0") {
      const tailSeconds = node.parameters.tailSeconds;
      const wet = node.parameters.wet;
      if (tailSeconds === undefined || !Number.isFinite(tailSeconds) || tailSeconds <= 0
        || wet === undefined || !Number.isFinite(wet) || wet < 0 || wet > 1) {
        return failure("INVALID_GRAPH", "The reverb tail or wet mix is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: ReverbSignal = {
        kind: "reverb", tailSeconds, wet, seed: noiseSeed(`${graph.seed}:${id}:reverb`), input: input.value,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.modal-resonator" && node.moduleVersion === "0.1.0") {
      const frequency = node.parameters.frequency;
      const decaySeconds = node.parameters.decay;
      const gain = node.parameters.gain;
      if (frequency === undefined || !Number.isFinite(frequency) || frequency < 40 || frequency > 2000
        || decaySeconds === undefined || !Number.isFinite(decaySeconds) || decaySeconds < 0.05 || decaySeconds > 1.2
        || gain === undefined || !Number.isFinite(gain) || gain < 0 || gain > 1) {
        return failure("INVALID_GRAPH", "The modal frequency, decay or gain is missing or out of range.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: ModalSignal = {
        kind: "modal", frequency, decaySeconds, gain, input: input.value,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.compressor" && node.moduleVersion === "0.1.0") {
      const threshold = node.parameters.threshold;
      const ratio = node.parameters.ratio;
      if (threshold === undefined || !Number.isFinite(threshold) || threshold < -60 || threshold > 0
        || ratio === undefined || !Number.isFinite(ratio) || ratio < 1 || ratio > 20) {
        return failure("INVALID_GRAPH", "The compressor threshold or ratio is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: CompressorSignal = { kind: "compressor", threshold, ratio, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.limiter" && node.moduleVersion === "0.1.0") {
      const ceilingDb = node.parameters.ceiling;
      if (ceilingDb === undefined || !Number.isFinite(ceilingDb) || ceilingDb < -60 || ceilingDb > 0) {
        return failure("INVALID_GRAPH", "The limiter ceiling is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: LimiterSignal = { kind: "limiter", ceilingDb, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.gain" && node.moduleVersion === "0.1.0") {
      const level = node.parameters.gain;
      if (level === undefined || !Number.isFinite(level)) return failure("INVALID_GRAPH", "The gain value is missing.");
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const controls = routing.incoming(id, "modulationIn");
      if (controls.length > 1) return failure("UNSUPPORTED_CAPABILITY", `Connect at most one control source to ${id}.modulationIn.`);
      let modulation: LfoSignal | undefined;
      if (controls.length === 1) {
        const control = controls[0]!;
        if (control.from.portId !== "controlOut") {
          return failure("UNSUPPORTED_CAPABILITY", `Connect a control output to ${id}.modulationIn.`);
        }
        const source = compileNode(graph, routing, control.from.nodeId, resolve, resolveSample, path, cache);
        if (!source.ok) return source;
        if (source.value.kind !== "lfo") {
          return failure("UNSUPPORTED_CAPABILITY", `Only an LFO can modulate ${id}.modulationIn.`);
        }
        modulation = source.value;
      }
      const signal: GainSignal = { kind: "gain", level, envelope: node.envelopes?.gain, modulation, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.lfo" && node.moduleVersion === "0.1.0") {
      const rate = node.parameters.rate;
      const depth = node.parameters.depth;
      if (rate === undefined || !Number.isFinite(rate) || rate <= 0
        || depth === undefined || !Number.isFinite(depth) || depth < 0) {
        return failure("INVALID_GRAPH", "The LFO rate or depth is missing.");
      }
      const signal: LfoSignal = { kind: "lfo", rate, depth };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.sample-player" && (node.moduleVersion === "0.1.0" || node.moduleVersion === "0.2.0")) {
      const handle = node.parameters.sampleId;
      if (handle === undefined || !Number.isInteger(handle) || handle <= 0) {
        return failure("INVALID_GRAPH", "The sample player needs a positive sample handle.");
      }
      const sample = resolveSample?.(handle, id);
      if (sample === undefined) {
        return failure("UNSUPPORTED_CAPABILITY", `Sample ${handle} is missing from this session.`);
      }
      if (node.moduleVersion === "0.1.0") {
        const signal: SampleSignal = { kind: "sample", handle, sample };
        cache.set(id, signal);
        return { ok: true, value: signal };
      }
      // M2-R-13b: the loop flag is a numeric parameter so the existing graph,
      // command and project parameter channel can carry it without a new type.
      const rawLoop = node.parameters.loop ?? 0;
      if (!Number.isFinite(rawLoop) || (rawLoop !== 0 && rawLoop !== 1)) {
        return failure("INVALID_GRAPH", `Sample player ${id} loop must be 0 or 1.`);
      }
      // The transport merges timeline triggers and event connections exactly like
      // the gate: project time first, then timeline events before connection
      // events at the same instant, then project order and per-source sequence.
      const scheduled: { timeSeconds: number; start: boolean; rank: number; order: number }[] = [];
      const triggers = graph.timeline.filter(
        (event): event is Extract<RenderRequest["graph"]["timeline"][number], { type: "trigger" }> => (
          event.type === "trigger" && event.target.nodeId === id
        ),
      );
      for (const [index, event] of triggers.entries()) {
        if (event.target.portId === "start") scheduled.push({ timeSeconds: event.timeSeconds, start: true, rank: 0, order: index });
        else if (event.target.portId === "stop") scheduled.push({ timeSeconds: event.timeSeconds, start: false, rank: 0, order: index });
        else return failure("UNSUPPORTED_CAPABILITY", `Timeline event ${event.id} targets unknown sample-player input ${event.target.portId}.`);
      }
      let connectionIndex = 0;
      for (const connection of routing.incoming(id)) {
        if (connection.to.portId !== "start" && connection.to.portId !== "stop") continue;
        const source = compileNode(graph, routing, connection.from.nodeId, resolve, resolveSample, path, cache);
        if (!source.ok) return source;
        if (source.value.kind !== "event") {
          return failure(
            "UNSUPPORTED_CAPABILITY",
            `Event input ${id}.${connection.to.portId} is driven by ${connection.from.nodeId}, which is not an event producer.`,
          );
        }
        for (const event of source.value.events) {
          scheduled.push({
            timeSeconds: event.timeSeconds,
            start: connection.to.portId === "start",
            rank: 1,
            order: connectionIndex * 1_000_000 + event.sequence,
          });
        }
        connectionIndex += 1;
      }
      const events = scheduled
        .sort((left, right) => (
          left.timeSeconds - right.timeSeconds || left.rank - right.rank || left.order - right.order
        ))
        .map(({ timeSeconds, start }) => ({ timeSeconds, start }));
      const signal: SampleSignal = {
        kind: "sample",
        handle,
        sample,
        transport: {
          loop: rawLoop === 1,
          events,
          // No start event source at all: keep the 0.1.0 behaviour (play once
          // from the render window start) instead of leaving the instance silent.
          implicitStart: !events.some(event => event.start),
        },
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.pan" && node.moduleVersion === "0.1.0") {
      const pan = node.parameters.pan;
      if (pan === undefined || !Number.isFinite(pan) || pan < -1 || pan > 1) {
        return failure("INVALID_GRAPH", "The pan value is missing.");
      }
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      const signal: PanSignal = { kind: "pan", pan, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.gate" && node.moduleVersion === "0.1.0") {
      const incoming = routing.incoming(id, "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, routing, incoming[0]!.from.nodeId, resolve, resolveSample, path, cache);
      if (!input.ok) return input;
      // M1-06: a gate is opened/closed by timeline triggers and by event
      // connections. Both are compiled from the same graph snapshot, so the
      // offline renderer, preview session, export duration and render duration
      // all see the same event list. At equal times timeline events come first,
      // then connection events in project order; the later event decides.
      const scheduled: { timeSeconds: number; open: boolean; rank: number; order: number }[] = [];
      const triggers = graph.timeline.filter(
        (event): event is Extract<RenderRequest["graph"]["timeline"][number], { type: "trigger" }> => (
          event.type === "trigger" && event.target.nodeId === id
        ),
      );
      for (const [index, event] of triggers.entries()) {
        if (event.target.portId === "open") scheduled.push({ timeSeconds: event.timeSeconds, open: true, rank: 0, order: index });
        else if (event.target.portId === "close") scheduled.push({ timeSeconds: event.timeSeconds, open: false, rank: 0, order: index });
        else return failure("UNSUPPORTED_CAPABILITY", `Timeline event ${event.id} targets unknown gate input ${event.target.portId}.`);
      }
      let connectionIndex = 0;
      for (const connection of routing.incoming(id)) {
        if (connection.to.portId !== "open" && connection.to.portId !== "close") continue;
        const source = compileNode(graph, routing, connection.from.nodeId, resolve, resolveSample, path, cache);
        if (!source.ok) return source;
        if (source.value.kind !== "event") {
          return failure(
            "UNSUPPORTED_CAPABILITY",
            `Event input ${id}.${connection.to.portId} is driven by ${connection.from.nodeId}, which is not an event producer.`,
          );
        }
        for (const event of source.value.events) {
          scheduled.push({
            timeSeconds: event.timeSeconds,
            open: connection.to.portId === "open",
            rank: 1,
            order: connectionIndex * 1_000_000 + event.sequence,
          });
        }
        connectionIndex += 1;
      }
      const signal: GateSignal = {
        kind: "gate",
        events: scheduled
          .sort((left, right) => (
            left.timeSeconds - right.timeSeconds || left.rank - right.rank || left.order - right.order
          ))
          .map(({ timeSeconds, open }) => ({ timeSeconds, open })),
        input: input.value,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.mixer" && node.moduleVersion === "0.1.0") {
      const rawCount = node.parameters.inputs;
      const inputCount = rawCount === undefined ? mixerDefaultInputs : rawCount;
      if (!Number.isInteger(inputCount) || inputCount < 1 || inputCount > mixerMaxInputs) {
        return failure("INVALID_GRAPH", `The mixer input count must be an integer from 1 to ${mixerMaxInputs}.`);
      }
      const hidden = routing.incoming(id).find(c => mixerInputPorts.indexOf(c.to.portId) >= inputCount);
      if (hidden) return failure("UNSUPPORTED_CAPABILITY", `Mixer input ${id}.${hidden.to.portId} is outside the active input count.`);
      const inputs: MixInput[] = [];
      for (const port of mixerInputPorts.slice(0, inputCount)) {
        const incoming = routing.incoming(id, port);
        if (incoming.length > 1) return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.${port}.`);
        if (incoming.length === 0) continue;
        const connection = incoming[0]!;
        if (connection.from.portId !== "audioOut") {
          return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.${port}.`);
        }
        const input = compileNode(graph, routing, connection.from.nodeId, resolve, resolveSample, path, cache);
        if (!input.ok) return input;
        inputs.push({ portId: port, signal: input.value });
      }
      if (inputs.length === 0) return failure("UNSUPPORTED_CAPABILITY", `Connect at least one audio source to ${id}.`);
      const signal: MixSignal = { kind: "mix", inputs };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.fm" && node.moduleVersion === "0.1.0") {
      const frequency = node.parameters.frequency;
      const ratio = node.parameters.ratio;
      const depth = node.parameters.depth;
      if (frequency === undefined || !Number.isFinite(frequency) || frequency < 20 || frequency > 8000
        || ratio === undefined || !Number.isFinite(ratio) || ratio < 0.25 || ratio > 12
        || depth === undefined || !Number.isFinite(depth) || depth < 0 || depth > 10) {
        return failure("INVALID_GRAPH", "The FM carrier frequency, modulator ratio or depth is missing or out of range.");
      }
      const signal: FmSignal = {
        kind: "fm", frequency, frequencyEnvelope: node.envelopes?.frequency, ratio, depth,
      };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    const createSource = node.moduleId === "anae.sine" && node.moduleVersion === "0.1.0" ? createSine : resolve?.(node.moduleId, node.moduleVersion);
    if (!createSource) return failure("UNSUPPORTED_CAPABILITY", "No renderer for this oscillator.");
    const frequency = node.parameters.frequency;
    if (frequency === undefined || !Number.isFinite(frequency)) return failure("INVALID_GRAPH", "The oscillator frequency is missing.");
    const signal: VoiceSignal = { kind: "voice", source: node, createSource, frequency, frequencyEnvelope: node.envelopes?.frequency };
    cache.set(id, signal);
    return { ok: true, value: signal };
  } finally {
    path.delete(id);
  }
}

function neededNodeIds(routing: GraphRouting, outputId: Id): Set<Id> {
  const needed = new Set<Id>();
  const pending = [outputId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (needed.has(id)) continue;
    needed.add(id);
    for (const connection of routing.incoming(id)) pending.push(connection.from.nodeId);
  }
  return needed;
}

/**
 * Prepare every node that feeds the output in the plan's dependency order.
 * The order check is deliberate: compiling a node whose input has not been
 * prepared yet would silently fall back to recursive discovery and stop using
 * the plan, so that case returns its own diagnostic instead.
 */
function compileOutputInOrder(
  graph: SoundGraph, routing: GraphRouting, order: readonly { readonly id: Id }[],
  resolve?: ResolveOscillator, resolveSample?: ResolveSample,
): Result<Signal> {
  if (graph.output === null) return failure("INVALID_GRAPH", "The graph has no output.");
  const needed = neededNodeIds(routing, graph.output.nodeId);
  const cache = new Map<Id, Signal>();
  for (const step of order) {
    if (!needed.has(step.id)) continue;
    for (const connection of routing.incoming(step.id)) {
      if (!cache.has(connection.from.nodeId)) {
        return failure(
          "INVALID_GRAPH",
          `Execution plan order prepares ${step.id} before its input ${connection.from.nodeId}.`,
        );
      }
    }
    const compiled = compileNode(graph, routing, step.id, resolve, resolveSample, new Set(), cache);
    if (!compiled.ok) return compiled;
  }
  const output = cache.get(graph.output.nodeId);
  if (output === undefined) {
    return failure("INVALID_GRAPH", "The execution plan did not prepare the output node.");
  }
  return { ok: true, value: output };
}

function compileOutput(
  graph: RenderRequest["graph"], resolve?: ResolveOscillator, resolveSample?: ResolveSample,
  order?: readonly { readonly id: Id }[],
): Result<Signal> {
  if (graph.output === null) return failure("INVALID_GRAPH", "The graph has no output.");
  const routing = buildGraphRouting(graph);
  if (order !== undefined) return compileOutputInOrder(graph, routing, order, resolve, resolveSample);
  return compileNode(graph, routing, graph.output.nodeId, resolve, resolveSample, new Set(), new Map());
}

function requestError(
  { graph, durationSeconds, channels }: Pick<RenderRequest, "graph" | "durationSeconds" | "channels">,
): ContractError | undefined {
  if (!Number.isFinite(durationSeconds) || durationSeconds < renderDurationMinimum || durationSeconds > renderDurationMaximum) {
    return { code: "INVALID_GRAPH", message: "Render duration is outside the supported range." };
  }
  if ((channels !== 1 && channels !== 2) || graph.output === null || graph.output.portId !== "audioOut") {
    return { code: "UNSUPPORTED_CAPABILITY", message: "A mono or stereo audio output is required." };
  }
  return undefined;
}

function previewRequestError(request: PreviewRequest): ContractError | undefined {
  if (!Number.isFinite(request.gain) || request.gain < 0 || request.gain > 1) {
    return { code: "INVALID_GRAPH", message: "Preview gain is outside the supported range." };
  }
  return requestError(request.render);
}

/**
 * The same request checks the legacy backend applies before it compiles a
 * graph. The editor's plan adapter runs this first so direct preview/render
 * keep the legacy error codes and priority, while duration analysis keeps its
 * own planning diagnostics.
 */
export function validateRenderRequest(request: RenderRequest): Result<void> {
  const error = requestError(request);
  return error === undefined ? { ok: true, value: undefined } : { ok: false, error };
}

export function validatePreviewRequest(request: PreviewRequest): Result<void> {
  const error = previewRequestError(request);
  return error === undefined ? { ok: true, value: undefined } : { ok: false, error };
}

function settings(
  { graph, durationSeconds, channels }: RenderRequest,
  resolve?: ResolveOscillator, resolveSample?: ResolveSample, order?: readonly { readonly id: Id }[],
): Result<CompiledSignal> {
  const error = requestError({ graph, durationSeconds, channels });
  if (error !== undefined) return { ok: false, error };
  const signal = compileOutput(graph, resolve, resolveSample, order);
  if (!signal.ok) return signal;
  return { ok: true, value: { duration: durationSeconds, signal: signal.value } };
}

function planSettings(request: PlanRenderRequest, resolve?: ResolveOscillator, resolveSample?: ResolveSample): Result<CompiledSignal> {
  return settings(
    {
      graph: request.plan.snapshot,
      durationSeconds: request.durationSeconds,
      sampleRateHz: request.sampleRateHz,
      channels: request.channels,
    },
    resolve,
    resolveSample,
    request.plan.order,
  );
}

export type GraphDuration =
  | { kind: "finite"; seconds: number }
  | { kind: "continuous" };

function gainSilenceStart(level: number, envelope: Envelope | undefined): number | null {
  if (envelope === undefined) return null;
  if (level === 0 && envelope.every(point => point.value === 0)) return 0;
  let index = envelope.length - 1;
  if (envelope[index]!.value !== 0) return null;
  while (index > 0 && envelope[index - 1]!.value === 0) index -= 1;
  return envelope[index]!.timeSeconds;
}

interface EndInfo {
  seconds: number | null;
  // Total pre-delay accumulated from dynamics stages along the input path.
  latency: number;
}

function signalEndInfo(signal: Signal): EndInfo {
  if (signal.kind === "voice" || signal.kind === "fm" || signal.kind === "lfo") {
    return { seconds: null, latency: 0 };
  }
  if (signal.kind === "noise") return { seconds: signal.burstSeconds ?? null, latency: 0 };
  if (signal.kind === "event") {
    const last = signal.events[signal.events.length - 1];
    return { seconds: last === undefined ? 0 : last.timeSeconds, latency: 0 };
  }
  // A filter (low-pass, high-pass, band-pass, notch, parametric EQ) is a linear
  // stage: silence in gives silence out, so the end of a filtered chain is the
  // end of its input. Listing it with the oscillators made a short burst with a
  // reverb tail look endless as soon as an EQ took over the output.
  if (signal.kind === "filter") return signalEndInfo(signal.input);
  if (signal.kind === "drive") return signalEndInfo(signal.input);
  if (signal.kind === "delay") {
    if (signal.wet === 0) return signalEndInfo(signal.input);
    const input = signalEndInfo(signal.input);
    // Silence in gives silence out, so a tail cannot outlast a silent input.
    if (input.seconds === null || input.seconds === 0) return input;
    const echoes = signal.feedback <= 0 ? 1 : Math.ceil(Math.log(0.001) / Math.log(signal.feedback));
    return { seconds: input.seconds + echoes * signal.timeSeconds, latency: input.latency };
  }
  if (signal.kind === "reverb") {
    if (signal.wet === 0) return signalEndInfo(signal.input);
    const input = signalEndInfo(signal.input);
    if (input.seconds === null || input.seconds === 0) return input;
    return { seconds: input.seconds + signal.tailSeconds, latency: input.latency };
  }
  if (signal.kind === "modal") {
    if (signal.gain === 0) return { seconds: 0, latency: 0 };
    const input = signalEndInfo(signal.input);
    if (input.seconds === null || input.seconds === 0) return input;
    return { seconds: input.seconds + signal.decaySeconds, latency: input.latency };
  }
  if (signal.kind === "compressor" || signal.kind === "limiter") {
    // Silence stays silent through a dynamics stage; audible input arrives
    // later by the stage's pre-delay.
    const input = signalEndInfo(signal.input);
    if (input.seconds === null || input.seconds === 0) return input;
    return { seconds: input.seconds + dynamicsLatencySeconds, latency: input.latency + dynamicsLatencySeconds };
  }
  if (signal.kind === "gain") {
    const input = signalEndInfo(signal.input);
    if (signal.level === 0 && signal.envelope === undefined) return { seconds: 0, latency: 0 };
    const gainEnd = gainSilenceStart(signal.level, signal.envelope);
    // A gain without an envelope never silences anything by itself, so the end
    // is whatever the input brings.
    if (gainEnd === null) return input;
    if (input.seconds === null) return { seconds: gainEnd, latency: input.latency };
    return { seconds: Math.min(input.seconds, gainEnd), latency: input.latency };
  }
  if (signal.kind === "pan") return signalEndInfo(signal.input);
  if (signal.kind === "sample") {
    if (signal.transport === undefined) return { seconds: signal.sample.durationSeconds, latency: 0 };
    return { seconds: sampleTransportEnd(signal.transport, signal.sample.durationSeconds), latency: 0 };
  }
  if (signal.kind === "gate") {
    const input = signalEndInfo(signal.input);
    // Only an interval that actually opens and later closes makes sound. Walk
    // the events in project order and keep the end of the last such interval;
    // repeated closes never lengthen the file, and an open closed at the same
    // instant has no duration.
    let openAt: number | null = null;
    let end: number | null = null;
    for (const event of signal.events) {
      if (event.open) {
        if (openAt === null) openAt = event.timeSeconds;
      } else if (openAt !== null) {
        if (event.timeSeconds > openAt) end = event.timeSeconds;
        openAt = null;
      }
    }
    // Still open at the end of the project: the source keeps sounding.
    if (openAt !== null) return input;
    // Never opened, or every open had no duration.
    if (end === null) return { seconds: 0, latency: 0 };
    if (input.seconds === null) return { seconds: end, latency: input.latency };
    return { seconds: Math.min(input.seconds, end), latency: input.latency };
  }
  let seconds: number | null = 0;
  let latency = 0;
  for (const branch of signal.inputs) {
    const end = signalEndInfo(branch.signal);
    if (end.seconds === null) {
      seconds = null;
    } else if (seconds !== null) {
      seconds = Math.max(seconds, end.seconds);
    }
    latency = Math.max(latency, end.latency);
  }
  return { seconds, latency };
}

function signalEnd(signal: Signal): number | null {
  return signalEndInfo(signal).seconds;
}

/**
 * M2-R-13b: the audibility end of one transport instance. A one-shot voice ends
 * at the earlier of its stop event and its natural sample end; a looping voice
 * only ends at a stop event. An active looping voice makes the graph endless
 * (null), matching the other continuous sources.
 */
function sampleTransportEnd(transport: SampleTransport, sampleSeconds: number): number | null {
  let active: number | null = transport.implicitStart ? 0 : null;
  let end = 0;
  const close = (at: number) => {
    if (active === null) return;
    const voiceEnd = transport.loop ? at : Math.min(at, active + sampleSeconds);
    end = Math.max(end, voiceEnd);
    active = null;
  };
  for (const event of transport.events) {
    if (event.start) {
      close(event.timeSeconds);
      active = event.timeSeconds;
    } else {
      close(event.timeSeconds);
    }
  }
  if (active !== null) {
    if (transport.loop) return null;
    end = Math.max(end, active + sampleSeconds);
  }
  return end;
}

/**
 * M2-R-13b: turn the sorted transport events into concrete buffer-source
 * voices inside the render window. Each voice is one AudioBufferSourceNode.
 * A start retriggers (the previous voice is cut at the same instant); a stop
 * closes the active voice; one-shot voices stop at their natural end at the
 * latest, looping voices stop at the window end. Voices starting at or after
 * the window end are clipped away; the window listener is not affected.
 */
function sampleTransportVoices(
  transport: SampleTransport, sampleSeconds: number, windowStart: number, windowEnd: number,
): SampleVoice[] {
  const voices: SampleVoice[] = [];
  let active: number | null = transport.implicitStart ? windowStart : null;
  const close = (at: number) => {
    if (active === null) return;
    const natural = active + sampleSeconds;
    const stopAt = transport.loop ? at : Math.min(at, natural);
    voices.push({ startAt: active, stopAt: Math.max(active, stopAt) });
    active = null;
  };
  for (const event of transport.events) {
    const at = windowStart + event.timeSeconds;
    if (event.start) {
      close(at);
      active = at;
    } else {
      close(at);
    }
  }
  if (active !== null) {
    const natural = active + sampleSeconds;
    voices.push({ startAt: active, stopAt: transport.loop ? windowEnd : Math.min(windowEnd, natural) });
  }
  return voices.filter(voice => voice.startAt < windowEnd);
}

function graphDuration(
  graph: RenderRequest["graph"], resolve?: ResolveOscillator, resolveSample?: ResolveSample,
  order?: readonly { readonly id: Id }[],
): Result<GraphDuration> {
  if (graph.output === null) return failure("INVALID_GRAPH", "The graph has no output.");
  if (graph.output.portId !== "audioOut") return failure("UNSUPPORTED_CAPABILITY", "A mono audio output is required.");
  const signal = compileOutput(graph, resolve, resolveSample, order);
  if (!signal.ok) return signal;
  const seconds = signalEnd(signal.value);
  return {
    ok: true,
    value: seconds === null ? { kind: "continuous" } : { kind: "finite", seconds: Math.round(seconds * 1e6) / 1e6 },
  };
}

export function analyzeGraphDuration(
  graph: RenderRequest["graph"], resolve?: ResolveOscillator, resolveSample?: ResolveSample,
): Result<GraphDuration> {
  return graphDuration(graph, resolve, resolveSample);
}

export function analyzePlanDuration(
  plan: ExecutionPlanView, resolve?: ResolveOscillator, resolveSample?: ResolveSample,
): Result<GraphDuration> {
  return graphDuration(plan.snapshot, resolve, resolveSample, plan.order);
}

/**
 * The file length a caller needs so the closing fade does not sit on audible
 * content. A chain that buffers audio in dynamics stages still carries level at
 * its analyzed end, so one fade length is added there. The result is settled up
 * to a whole sample at the given rate, which makes the dialog value and the
 * rendered frame count the same number.
 */
function exportDuration(
  graph: RenderRequest["graph"], resolve: ResolveOscillator | undefined, sampleRateHz: number,
  resolveSample?: ResolveSample, order?: readonly { readonly id: Id }[],
): Result<GraphDuration> {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return failure("INVALID_GRAPH", "The export duration needs a positive sample rate.");
  }
  if (graph.output === null) return failure("INVALID_GRAPH", "The graph has no output.");
  if (graph.output.portId !== "audioOut") return failure("UNSUPPORTED_CAPABILITY", "A mono audio output is required.");
  const signal = compileOutput(graph, resolve, resolveSample, order);
  if (!signal.ok) return signal;
  const end = signalEndInfo(signal.value);
  if (end.seconds === null) return { ok: true, value: { kind: "continuous" } };
  const room = end.latency > 0 && end.seconds > 0 ? fadeSeconds : 0;
  // Math.ceil(-1e-6) is -0, which would read back as a negative zero length.
  const frames = Math.max(0, Math.ceil((end.seconds + room) * sampleRateHz - 1e-6));
  return { ok: true, value: { kind: "finite", seconds: Math.round((frames / sampleRateHz) * 1e6) / 1e6 } };
}

export function analyzeExportDuration(
  graph: RenderRequest["graph"], resolve: ResolveOscillator | undefined, sampleRateHz: number, resolveSample?: ResolveSample,
): Result<GraphDuration> {
  return exportDuration(graph, resolve, sampleRateHz, resolveSample);
}

export function analyzePlanExportDuration(
  plan: ExecutionPlanView, resolve: ResolveOscillator | undefined, sampleRateHz: number, resolveSample?: ResolveSample,
): Result<GraphDuration> {
  return exportDuration(plan.snapshot, resolve, sampleRateHz, resolveSample, plan.order);
}

function scheduleParameter(parameter: AudioParam, base: number, envelope: Envelope | undefined, start: number) {
  parameter.setValueAtTime(base, start);
  if (envelope === undefined) return;
  const [first, ...tail] = envelope;
  parameter.setValueAtTime(first.value, start + first.timeSeconds);
  for (const point of tail) parameter.linearRampToValueAtTime(point.value, start + point.timeSeconds);
}

/** Scale every value of an envelope, keeping its timing. */
function scaleEnvelope(envelope: Envelope | undefined, factor: number): Envelope | undefined {
  if (envelope === undefined) return undefined;
  return envelope.map(point => ({
    timeSeconds: point.timeSeconds,
    value: point.value * factor,
  })) as unknown as Envelope;
}

/**
 * The LFO signal is a sine of the configured rate scaled to half the depth. It
 * is connected to a gain parameter whose intrinsic value is 1 − depth / 2, so
 * the parameter reads 1 − depth × (1 − sine) / 2 and the modulation only ever
 * attenuates: 1 at depth 0 and 0–1 at depth 1.
 */
function buildLfo(
  audio: BaseAudioContext, lfo: LfoSignal, start: number, nodes: AudioNode[], sources: AudioScheduledSourceNode[],
): GainNode {
  const oscillator = audio.createOscillator();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(lfo.rate, start);
  const depth = audio.createGain();
  depth.gain.setValueAtTime(lfo.depth / 2, start);
  oscillator.connect(depth);
  nodes.push(oscillator, depth);
  sources.push(oscillator);
  return depth;
}

function buildSignal(
  audio: BaseAudioContext, signal: Signal, start: number, duration: number, nodes: AudioNode[], sources: AudioScheduledSourceNode[],
  built: Map<Signal, AudioNode>, voiceSchedules: VoiceSchedules,
): Result<AudioNode> {
  const existing = built.get(signal);
  if (existing !== undefined) return { ok: true, value: existing };
  if (signal.kind === "mix") {
    const sum = audio.createGain();
    nodes.push(sum);
    built.set(signal, sum);
    for (const input of signal.inputs) {
      const source = buildSignal(audio, input.signal, start, duration, nodes, sources, built, voiceSchedules);
      if (!source.ok) return source;
      const lane = audio.createGain();
      nodes.push(lane);
      source.value.connect(lane);
      lane.connect(sum);
    }
    return { ok: true, value: sum };
  }
  if (signal.kind === "fm") {
    // A sine carrier whose frequency is the sum of its own automation and the
    // modulator's scaled output. Depth 0 means no modulation at all: build only
    // the carrier so its samples match a same-frequency sine node exactly,
    // rather than relying on a zero-valued modulation input.
    const carrier = audio.createOscillator();
    carrier.type = "sine";
    scheduleParameter(carrier.frequency, signal.frequency, signal.frequencyEnvelope, start);
    if (signal.depth === 0) {
      nodes.push(carrier);
      sources.push(carrier);
      built.set(signal, carrier);
      return { ok: true, value: carrier };
    }
    const modulator = audio.createOscillator();
    modulator.type = "sine";
    const modGain = audio.createGain();
    scheduleParameter(
      modulator.frequency, signal.frequency * signal.ratio,
      scaleEnvelope(signal.frequencyEnvelope, signal.ratio), start,
    );
    // Depth is a modulation index, so deviation in Hz is depth × modulator
    // frequency = depth × ratio × carrier frequency. Scaling the carrier
    // envelope keeps the index constant while the carrier sweeps.
    const deviation = signal.depth * signal.ratio;
    scheduleParameter(
      modGain.gain, deviation * signal.frequency,
      scaleEnvelope(signal.frequencyEnvelope, deviation), start,
    );
    modulator.connect(modGain);
    modGain.connect(carrier.frequency);
    nodes.push(carrier, modulator, modGain);
    sources.push(carrier, modulator);
    built.set(signal, carrier);
    return { ok: true, value: carrier };
  }
  if (signal.kind === "gain") {
    const gain = audio.createGain();
    nodes.push(gain);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(gain);
    scheduleParameter(gain.gain, signal.level, signal.envelope, start);
    if (signal.modulation === undefined) {
      built.set(signal, gain);
      return { ok: true, value: gain };
    }
    // The LFO drives a second gain in series, so the modulation multiplies the
    // envelope's current level. It only attenuates, which keeps the peak at or
    // below the node's own level, and a zero envelope stays silent because zero
    // times any modulation is still zero.
    const modulated = audio.createGain();
    modulated.gain.setValueAtTime(1 - signal.modulation.depth / 2, start);
    nodes.push(modulated);
    gain.connect(modulated);
    const lfo = buildLfo(audio, signal.modulation, start, nodes, sources);
    lfo.connect(modulated.gain);
    built.set(signal, modulated);
    return { ok: true, value: modulated };
  }
  if (signal.kind === "filter") {
    const filter = audio.createBiquadFilter();
    filter.type = signal.filterType;
    scheduleParameter(filter.frequency, signal.frequency, signal.frequencyEnvelope, start);
    scheduleParameter(filter.Q, signal.q, signal.qEnvelope, start);
    if (signal.filterType === "peaking") scheduleParameter(filter.gain, signal.gain, signal.gainEnvelope, start);
    nodes.push(filter);
    built.set(signal, filter);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(filter);
    return { ok: true, value: filter };
  }
  if (signal.kind === "drive") {
    const shaper = audio.createWaveShaper();
    shaper.curve = driveCurve(signal.mode, signal.drive) as Float32Array<ArrayBuffer>;
    shaper.oversample = "4x";
    nodes.push(shaper);
    built.set(signal, shaper);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(shaper);
    return { ok: true, value: shaper };
  }
  if (signal.kind === "delay") {
    const delay = audio.createDelay(2);
    // A DelayNode inside a feedback loop is forced to hold one render quantum,
    // which adds that much latency on top of its delay time. Outside a loop the
    // delay time is honored exactly, so only a real loop gets the compensation.
    const quantumSeconds = 128 / audio.sampleRate;
    const compensation = signal.feedback > 0 ? quantumSeconds : 0;
    delay.delayTime.setValueAtTime(Math.max(0, signal.timeSeconds - compensation), start);
    const wetGain = audio.createGain();
    wetGain.gain.setValueAtTime(signal.wet, start);
    const dryGain = audio.createGain();
    dryGain.gain.setValueAtTime(1 - signal.wet, start);
    const sum = audio.createGain();
    nodes.push(delay, wetGain, dryGain, sum);
    built.set(signal, sum);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(delay);
    input.value.connect(dryGain);
    dryGain.connect(sum);
    delay.connect(wetGain);
    wetGain.connect(sum);
    if (signal.feedback > 0) {
      const feedbackGain = audio.createGain();
      feedbackGain.gain.setValueAtTime(signal.feedback, start);
      nodes.push(feedbackGain);
      delay.connect(feedbackGain);
      feedbackGain.connect(delay);
    }
    return { ok: true, value: sum };
  }
  if (signal.kind === "reverb") {
    const convolver = audio.createConvolver();
    convolver.normalize = false;
    convolver.buffer = reverbImpulse(audio, signal.tailSeconds, signal.seed);
    const wetGain = audio.createGain();
    wetGain.gain.setValueAtTime(signal.wet, start);
    const dryGain = audio.createGain();
    dryGain.gain.setValueAtTime(1 - signal.wet, start);
    const sum = audio.createGain();
    nodes.push(convolver, wetGain, dryGain, sum);
    built.set(signal, sum);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(sum);
    input.value.connect(dryGain);
    dryGain.connect(sum);
    return { ok: true, value: sum };
  }
  if (signal.kind === "modal") {
    const convolver = audio.createConvolver();
    convolver.normalize = false;
    convolver.buffer = modalImpulse(audio, signal.frequency, signal.decaySeconds);
    const level = audio.createGain();
    level.gain.setValueAtTime(signal.gain, start);
    nodes.push(convolver, level);
    built.set(signal, level);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(convolver);
    convolver.connect(level);
    return { ok: true, value: level };
  }
  if (signal.kind === "compressor") {
    const compressor = audio.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(signal.threshold, start);
    compressor.ratio.setValueAtTime(signal.ratio, start);
    compressor.knee.setValueAtTime(0, start);
    compressor.attack.setValueAtTime(0.003, start);
    compressor.release.setValueAtTime(0.1, start);
    nodes.push(compressor);
    built.set(signal, compressor);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(compressor);
    return { ok: true, value: compressor };
  }
  if (signal.kind === "limiter") {
    const ceiling = 10 ** (signal.ceilingDb / 20);
    const compressor = audio.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(signal.ceilingDb, start);
    compressor.ratio.setValueAtTime(20, start);
    compressor.knee.setValueAtTime(0, start);
    compressor.attack.setValueAtTime(0.001, start);
    compressor.release.setValueAtTime(0.05, start);
    const shaper = audio.createWaveShaper();
    shaper.curve = limiterCurve(ceiling) as Float32Array<ArrayBuffer>;
    shaper.oversample = "none";
    nodes.push(compressor, shaper);
    built.set(signal, shaper);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(compressor);
    compressor.connect(shaper);
    return { ok: true, value: shaper };
  }
  if (signal.kind === "lfo") {
    // A control source only reaches the graph through a gain's modulation input,
    // which builds its own chain, so this branch answers direct inspection.
    const depth = buildLfo(audio, signal, start, nodes, sources);
    built.set(signal, depth);
    return { ok: true, value: depth };
  }
  if (signal.kind === "sample") {
    // The decoded channels are copied into the target context, so preview and
    // offline render play the same samples at the context's own rate.
    const frames = Math.max(1, signal.sample.channels[0]?.length ?? 0);
    const buffer = audio.createBuffer(signal.sample.channels.length, frames, signal.sample.sampleRate);
    signal.sample.channels.forEach((channel, index) => {
      // The decoded arrays are plain Float32 data; the context wants a fresh
      // buffer of its own, so copy into a typed array bound to this buffer.
      buffer.copyToChannel(new Float32Array(channel), index, 0);
    });
    if (signal.transport === undefined) {
      // 0.1.0: one source for the whole render window, exactly as before.
      const source = audio.createBufferSource();
      source.buffer = buffer;
      nodes.push(source);
      sources.push(source);
      built.set(signal, source);
      return { ok: true, value: source };
    }
    // M2-R-13b: one buffer source per transport voice, all sharing the immutable
    // decoded buffer of this node. Each voice carries its own start/stop
    // schedule, so a stop only cuts this instance's sources.
    const mix = audio.createGain();
    nodes.push(mix);
    built.set(signal, mix);
    const windowEnd = start + duration;
    const voices = sampleTransportVoices(signal.transport, signal.sample.durationSeconds, start, windowEnd);
    if (voices.length === 0) {
      // Nothing audible in this window (for example a start after the render
      // end). Schedule one zero-length silent source so a preview session still
      // has an onended path to settle instead of waiting forever.
      voices.push({ startAt: windowEnd, stopAt: windowEnd });
    }
    for (const voice of voices) {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = signal.transport.loop;
      source.connect(mix);
      nodes.push(source);
      sources.push(source);
      voiceSchedules.set(source, voice);
    }
    return { ok: true, value: mix };
  }
  if (signal.kind === "pan") {
    // StereoPannerNode uses equal-power panning: centred sound reaches both
    // channels at −3 dB, hard left or right puts the whole signal in one channel.
    const panner = audio.createStereoPanner();
    panner.pan.setValueAtTime(signal.pan, start);
    nodes.push(panner);
    built.set(signal, panner);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(panner);
    return { ok: true, value: panner };
  }
  if (signal.kind === "gate") {
    const gate = audio.createGain();
    // The gate is closed until an open event, and closed again by a close event.
    gate.gain.setValueAtTime(0, start);
    for (const event of signal.events) gate.gain.setValueAtTime(event.open ? 1 : 0, start + event.timeSeconds);
    nodes.push(gate);
    built.set(signal, gate);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built, voiceSchedules);
    if (!input.ok) return input;
    input.value.connect(gate);
    return { ok: true, value: gate };
  }
  if (signal.kind === "noise") {
    const burstFrames = signal.burstSeconds === undefined ? undefined : Math.ceil(signal.burstSeconds * audio.sampleRate);
    const length = Math.max(1, Math.ceil(Math.min(duration, signal.burstSeconds ?? duration) * audio.sampleRate));
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    const random = randomSequence(signal.seed);
    if (signal.color === "white") {
      for (let index = 0; index < length; index += 1) {
        const amplitude = burstFrames === undefined ? 0.25 : 0.7 * (1 - index / Math.max(1, burstFrames - 1)) ** 2;
        data[index] = (random() * 2 - 1) * amplitude;
      }
    } else {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let index = 0; index < length; index += 1) {
        const white = random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[index] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
        b6 = white * 0.115926;
      }
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    nodes.push(source);
    sources.push(source);
    built.set(signal, source);
    return { ok: true, value: source };
  }
  if (signal.kind === "event") {
    // Event signals are consumed by event inputs (the gate). Reaching the
    // audio builder means a graph tried to render triggers as sound.
    return failure("UNSUPPORTED_CAPABILITY", "An event signal cannot be connected to an audio output.");
  }
  const source = signal.createSource(signal.source, audio);
  if (!source.ok) return source;
  const oscillator = source.value;
  nodes.push(oscillator);
  sources.push(oscillator);
  scheduleParameter(oscillator.frequency, signal.frequency, signal.frequencyEnvelope, start);
  built.set(signal, oscillator);
  return { ok: true, value: oscillator };
}

function scheduleSignal(audio: BaseAudioContext, compiled: CompiledSignal, start: number, peak: number): Result<ScheduledSignal> {
  const end = start + compiled.duration;
  const output = audio.createGain();
  const nodes: AudioNode[] = [output];
  const sources: AudioScheduledSourceNode[] = [];
  const voiceSchedules: VoiceSchedules = new Map();
  const disconnect = () => { nodes.forEach(node => node.disconnect()); };

  try {
    output.connect(audio.destination);
    const root = buildSignal(audio, compiled.signal, start, compiled.duration, nodes, sources, new Map(), voiceSchedules);
    if (!root.ok) { disconnect(); return root; }
    root.value.connect(output);
    output.gain.setValueAtTime(0, start);
    output.gain.linearRampToValueAtTime(peak, start + fadeSeconds);
    output.gain.setValueAtTime(peak, end - fadeSeconds);
    output.gain.linearRampToValueAtTime(0, end);
    for (const source of sources) {
      // M2-R-13b: a transport source owns its own start/stop times; every other
      // source keeps the one-shot render-window schedule it had before.
      const scheduled = voiceSchedules.get(source);
      if (scheduled === undefined) {
        source.start(start);
        source.stop(end);
      } else {
        source.start(scheduled.startAt);
        source.stop(scheduled.stopAt);
      }
    }
    return { ok: true, value: { sources, output, end, disconnect } };
  } catch (error) {
    disconnect();
    throw error;
  }
}

function createPreviewApi(
  resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
): { startPreview(request: PreviewRequest, signal?: AbortSignal, order?: readonly { readonly id: Id }[]): Promise<Result<PreviewSession>> } {
  let context: AudioContext | undefined;
  let active: PreviewSession | undefined;
  let generation = 0;

  const audioContext = () => {
    const current = contextHost?.context;
    if (current !== undefined && current.state !== "closed") return current;
    const created = new AudioContext();
    if (contextHost !== undefined) contextHost.context = created;
    else context = created;
    return created;
  };

  return {
    async startPreview(request, signal, order) {
      if (!Number.isFinite(request.gain) || request.gain < 0 || request.gain > 1) {
        return failure("INVALID_GRAPH", "Preview gain is outside the supported range.");
      }
      const valid = settings(request.render, resolve, resolveSample, order);
      if (!valid.ok) return valid;
      if (signal?.aborted) return failure("CANCELLED", "Playback was cancelled.");
      const run = ++generation;
      active?.stop();

      try {
        const audio = audioContext();
        if (audio.state !== "running") await audio.resume();
        if (signal?.aborted || run !== generation) return failure("CANCELLED", "Playback was cancelled.");

        const peak = Math.min(request.gain, previewGainLimit);
        const start = audio.currentTime + fadeSeconds;
        const scheduled = scheduleSignal(audio, valid.value, start, peak);
        if (!scheduled.ok) return scheduled;
        const { sources, output, end, disconnect } = scheduled.value;

        let stopping = false;
        let remaining = sources.length;
        let finish!: (result: Result<void>) => void;
        const finished = new Promise<Result<void>>((resolve) => { finish = resolve; });
        const session: PreviewSession = {
          finished,
          stop() {
            if (stopping) return;
            stopping = true;
            const now = audio.currentTime;
            if (now >= end) return;
            const level = peak * Math.max(0, Math.min(1, (now - start) / fadeSeconds, (end - now) / fadeSeconds));
            const stopTime = Math.min(now + fadeSeconds, end);
            output.gain.cancelScheduledValues(now);
            output.gain.setValueAtTime(level, now);
            output.gain.linearRampToValueAtTime(0, stopTime);
            for (const source of sources) source.stop(stopTime);
          },
        };
        for (const source of sources) {
          source.onended = () => {
            remaining -= 1;
            if (remaining > 0) return;
            stopping = true;
            disconnect();
            signal?.removeEventListener("abort", session.stop);
            if (active === session) active = undefined;
            finish({ ok: true, value: undefined });
          };
        }
        active = session;
        signal?.addEventListener("abort", session.stop, { once: true });
        try {
          observe?.({ output, session, sampleRate: audio.sampleRate });
        } catch {
          // Monitoring is optional. A broken observer must not break playback.
        }
        return { ok: true, value: session };
      } catch (error) {
        return failure("INTERNAL", error instanceof Error ? error.message : "Web Audio is unavailable.");
      }
    },
  };
}

function createRendererApi(
  storeWav: (wav: Blob) => Id, resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
) {
  const preview = createPreviewApi(resolve, resolveSample, observe, contextHost);
  return {
    preview,
    async render(
      request: RenderRequest, order: readonly { readonly id: Id }[] | undefined, context?: RenderContext,
    ): Promise<Result<RenderResult>> {
      const signal = context?.signal;
      if (signal?.aborted) return failure("CANCELLED", "Render was cancelled.");
      const valid = settings(request, resolve, resolveSample, order);
      if (!valid.ok) return valid;
      const { sampleRateHz, graph, durationSeconds, channels } = request;
      if (sampleRateHz !== 44100 && sampleRateHz !== 48000) {
        return failure("UNSUPPORTED_CAPABILITY", "WAV rendering supports 44.1 kHz and 48 kHz.");
      }
      // The renderer renders exactly the length the caller asks for. Deciding how
      // much room a tail needs belongs to the caller, which reads
      // analyzeExportDuration and passes the result here; a direct SDK call then
      // gets the frames it requested.
      const frames = Math.round(durationSeconds * sampleRateHz);

      try {
        const audio = new OfflineAudioContext(channels, frames, sampleRateHz);
        const scheduled = scheduleSignal(audio, { ...valid.value, duration: frames / sampleRateHz }, 0, 1);
        if (!scheduled.ok) return scheduled;
        const { disconnect } = scheduled.value;
        try {
          const buffer = await audio.startRendering();
          if (signal?.aborted) return failure("CANCELLED", "Render was cancelled.");
          const id = storeWav(encodePcm16(
            Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel)), buffer.sampleRate,
          ));
          return { ok: true, value: {
            graphId: graph.graphId, revision: graph.revision, artifact: { kind: "wav", id },
          } };
        } finally {
          disconnect();
        }
      } catch (error) {
        return failure("INTERNAL", error instanceof Error ? error.message : "Web Audio could not render.");
      }
    },
  };
}

export function createWebAudioPreview(
  resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
): Pick<Renderer, "startPreview"> {
  const api = createPreviewApi(resolve, resolveSample, observe, contextHost);
  return { startPreview: (request, signal) => api.startPreview(request, signal) };
}

export function createPlanWebAudioPreview(
  resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
): Pick<PlanRenderer, "startPreview"> {
  const api = createPreviewApi(resolve, resolveSample, observe, contextHost);
  return {
    startPreview(request, signal) {
      return api.startPreview({
        render: {
          graph: request.render.plan.snapshot,
          durationSeconds: request.render.durationSeconds,
          sampleRateHz: request.render.sampleRateHz,
          channels: request.render.channels,
        },
        gain: request.gain,
      }, signal, request.render.plan.order);
    },
  };
}

export function createWebAudioRenderer(
  storeWav: (wav: Blob) => Id, resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
): Renderer {
  const api = createRendererApi(storeWav, resolve, resolveSample, observe, contextHost);
  return {
    backendId: "webaudio",
    startPreview: (request, signal) => api.preview.startPreview(request, signal),
    render: (request, context) => api.render(request, undefined, context),
  };
}

/** Internal entry: same DSP, but nodes are prepared in the execution plan order. */
export function createPlanWebAudioRenderer(
  storeWav: (wav: Blob) => Id, resolve?: ResolveOscillator, resolveSample?: ResolveSample, observe?: ObservePreview,
  contextHost?: PreviewContextHost,
): PlanRenderer {
  const api = createRendererApi(storeWav, resolve, resolveSample, observe, contextHost);
  return {
    backendId: "webaudio-plan",
    startPreview(request, signal) {
      return api.preview.startPreview({
        render: {
          graph: request.render.plan.snapshot,
          durationSeconds: request.render.durationSeconds,
          sampleRateHz: request.render.sampleRateHz,
          channels: request.render.channels,
        },
        gain: request.gain,
      }, signal, request.render.plan.order);
    },
    render(request, context) {
      return api.render({
        graph: request.plan.snapshot,
        durationSeconds: request.durationSeconds,
        sampleRateHz: request.sampleRateHz,
        channels: request.channels,
      }, request.plan.order, context);
    },
  };
}
