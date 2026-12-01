import type { ContractError, Envelope, Id, NodeInstance, PreviewSession, Renderer, RenderRequest, Result, Version } from "../../contracts/src/index.ts";
import { encodeMonoPcm16 } from "./wav.ts";

const fadeSeconds = 0.008;
const previewGainLimit = 0.08;
const minDuration = 0.08;
const maxDuration = 2;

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

interface GainSignal {
  kind: "gain";
  level: number;
  envelope: Envelope | undefined;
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
}

interface FilterSignal {
  kind: "filter";
  filterType: "lowpass" | "highpass" | "bandpass" | "notch";
  frequency: number;
  q: number;
  input: Signal;
}

type Signal = VoiceSignal | GainSignal | MixSignal | NoiseSignal | FilterSignal;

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

function compileNode(
  graph: RenderRequest["graph"], id: Id, resolve: ResolveOscillator | undefined, path: Set<Id>, cache: Map<Id, Signal>,
): Result<Signal> {
  const cached = cache.get(id);
  if (cached !== undefined) return { ok: true, value: cached };
  if (path.has(id)) return failure("UNSUPPORTED_CAPABILITY", "The audio path contains a cycle.");
  path.add(id);
  try {
    const node = graph.nodes.find(n => n.id === id);
    if (!node) return failure("UNSUPPORTED_CAPABILITY", "The output path references a missing node.");
    if ((node.moduleId === "anae.white-noise" || node.moduleId === "anae.pink-noise") && node.moduleVersion === "0.1.0") {
      const color = node.moduleId === "anae.white-noise" ? "white" : "pink";
      const signal: NoiseSignal = { kind: "noise", color, seed: noiseSeed(`${graph.seed}:${node.id}:${color}`) };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    const filterTypes: Record<string, FilterSignal["filterType"]> = {
      "anae.lowpass": "lowpass", "anae.highpass": "highpass", "anae.bandpass": "bandpass", "anae.notch": "notch",
    };
    const filterType = filterTypes[node.moduleId];
    if (filterType !== undefined && node.moduleVersion === "0.1.0") {
      const frequency = node.parameters.frequency;
      const q = filterType === "lowpass" || filterType === "highpass" ? node.parameters.resonance : node.parameters.q;
      if (frequency === undefined || !Number.isFinite(frequency) || q === undefined || !Number.isFinite(q)) {
        return failure("INVALID_GRAPH", "The filter frequency or Q is missing.");
      }
      const incoming = graph.connections.filter(connection => connection.to.nodeId === id && connection.to.portId === "audioIn");
      if (incoming.length !== 1) return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      const input = compileNode(graph, incoming[0]!.from.nodeId, resolve, path, cache);
      if (!input.ok) return input;
      const signal: FilterSignal = { kind: "filter", filterType, frequency, q, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.gain" && node.moduleVersion === "0.1.0") {
      const level = node.parameters.gain;
      if (level === undefined || !Number.isFinite(level)) return failure("INVALID_GRAPH", "The gain value is missing.");
      const incoming = graph.connections.filter(c => c.to.nodeId === id && c.to.portId === "audioIn");
      if (incoming.length !== 1 || incoming[0]!.from.portId !== "audioOut") {
        return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.audioIn.`);
      }
      const input = compileNode(graph, incoming[0]!.from.nodeId, resolve, path, cache);
      if (!input.ok) return input;
      const signal: GainSignal = { kind: "gain", level, envelope: node.envelopes?.gain, input: input.value };
      cache.set(id, signal);
      return { ok: true, value: signal };
    }
    if (node.moduleId === "anae.mixer" && node.moduleVersion === "0.1.0") {
      const rawCount = node.parameters.inputs;
      const inputCount = rawCount === undefined ? mixerDefaultInputs : rawCount;
      if (!Number.isInteger(inputCount) || inputCount < 1 || inputCount > mixerMaxInputs) {
        return failure("INVALID_GRAPH", `The mixer input count must be an integer from 1 to ${mixerMaxInputs}.`);
      }
      const hidden = graph.connections.find(c => c.to.nodeId === id && mixerInputPorts.indexOf(c.to.portId) >= inputCount);
      if (hidden) return failure("UNSUPPORTED_CAPABILITY", `Mixer input ${id}.${hidden.to.portId} is outside the active input count.`);
      const inputs: MixInput[] = [];
      for (const port of mixerInputPorts.slice(0, inputCount)) {
        const incoming = graph.connections.filter(c => c.to.nodeId === id && c.to.portId === port);
        if (incoming.length > 1) return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.${port}.`);
        if (incoming.length === 0) continue;
        const connection = incoming[0]!;
        if (connection.from.portId !== "audioOut") {
          return failure("UNSUPPORTED_CAPABILITY", `Connect exactly one audio source to ${id}.${port}.`);
        }
        const input = compileNode(graph, connection.from.nodeId, resolve, path, cache);
        if (!input.ok) return input;
        inputs.push({ portId: port, signal: input.value });
      }
      if (inputs.length === 0) return failure("UNSUPPORTED_CAPABILITY", `Connect at least one audio source to ${id}.`);
      const signal: MixSignal = { kind: "mix", inputs };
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

function settings({ graph, durationSeconds, channels }: RenderRequest, resolve?: ResolveOscillator): Result<CompiledSignal> {
  if (!Number.isFinite(durationSeconds) || durationSeconds < minDuration || durationSeconds > maxDuration) {
    return failure("INVALID_GRAPH", "Render duration is outside the supported range.");
  }
  if (channels !== 1 || graph.timeline.length !== 0 || graph.output === null || graph.output.portId !== "audioOut") {
    return failure("UNSUPPORTED_CAPABILITY", "A mono audio output is required.");
  }
  const signal = compileNode(graph, graph.output.nodeId, resolve, new Set(), new Map());
  if (!signal.ok) return signal;
  return { ok: true, value: { duration: durationSeconds, signal: signal.value } };
}

export type GraphDuration =
  | { kind: "finite"; seconds: number }
  | { kind: "continuous" };

function envelopeSilenceStart(envelope: Envelope | undefined): number | null {
  if (envelope === undefined) return null;
  let index = envelope.length - 1;
  if (envelope[index]!.value !== 0) return null;
  while (index > 0 && envelope[index - 1]!.value === 0) index -= 1;
  return envelope[index]!.timeSeconds;
}

function signalEnd(signal: Signal): number | null {
  if (signal.kind === "voice" || signal.kind === "noise" || signal.kind === "filter") return null;
  if (signal.kind === "gain") {
    const inputEnd = signalEnd(signal.input);
    if (signal.level === 0 && signal.envelope === undefined) return 0;
    const gainEnd = envelopeSilenceStart(signal.envelope);
    if (inputEnd === null) return gainEnd;
    if (gainEnd === null) return null;
    return Math.min(inputEnd, gainEnd);
  }
  let latest = 0;
  for (const input of signal.inputs) {
    const end = signalEnd(input.signal);
    if (end === null) return null;
    latest = Math.max(latest, end);
  }
  return latest;
}

export function analyzeGraphDuration(
  graph: RenderRequest["graph"], resolve?: ResolveOscillator,
): Result<GraphDuration> {
  if (graph.output === null) return failure("INVALID_GRAPH", "The graph has no output.");
  if (graph.output.portId !== "audioOut") return failure("UNSUPPORTED_CAPABILITY", "A mono audio output is required.");
  if (graph.timeline.length !== 0) return failure("UNSUPPORTED_CAPABILITY", "Timeline events are not supported yet.");
  const signal = compileNode(graph, graph.output.nodeId, resolve, new Set(), new Map());
  if (!signal.ok) return signal;
  const seconds = signalEnd(signal.value);
  return { ok: true, value: seconds === null ? { kind: "continuous" } : { kind: "finite", seconds } };
}

function scheduleParameter(parameter: AudioParam, base: number, envelope: Envelope | undefined, start: number) {
  parameter.setValueAtTime(base, start);
  if (envelope === undefined) return;
  const [first, ...tail] = envelope;
  parameter.setValueAtTime(first.value, start + first.timeSeconds);
  for (const point of tail) parameter.linearRampToValueAtTime(point.value, start + point.timeSeconds);
}

function buildSignal(
  audio: BaseAudioContext, signal: Signal, start: number, duration: number, nodes: AudioNode[], sources: AudioScheduledSourceNode[], built: Map<Signal, AudioNode>,
): Result<AudioNode> {
  const existing = built.get(signal);
  if (existing !== undefined) return { ok: true, value: existing };
  if (signal.kind === "mix") {
    const sum = audio.createGain();
    nodes.push(sum);
    built.set(signal, sum);
    for (const input of signal.inputs) {
      const source = buildSignal(audio, input.signal, start, duration, nodes, sources, built);
      if (!source.ok) return source;
      const lane = audio.createGain();
      nodes.push(lane);
      source.value.connect(lane);
      lane.connect(sum);
    }
    return { ok: true, value: sum };
  }
  if (signal.kind === "gain") {
    const gain = audio.createGain();
    nodes.push(gain);
    built.set(signal, gain);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built);
    if (!input.ok) return input;
    input.value.connect(gain);
    scheduleParameter(gain.gain, signal.level, signal.envelope, start);
    return { ok: true, value: gain };
  }
  if (signal.kind === "filter") {
    const filter = audio.createBiquadFilter();
    filter.type = signal.filterType;
    filter.frequency.setValueAtTime(signal.frequency, start);
    filter.Q.setValueAtTime(signal.q, start);
    nodes.push(filter);
    built.set(signal, filter);
    const input = buildSignal(audio, signal.input, start, duration, nodes, sources, built);
    if (!input.ok) return input;
    input.value.connect(filter);
    return { ok: true, value: filter };
  }
  if (signal.kind === "noise") {
    const length = Math.max(1, Math.ceil(duration * audio.sampleRate));
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    const random = randomSequence(signal.seed);
    if (signal.color === "white") {
      for (let index = 0; index < length; index += 1) data[index] = (random() * 2 - 1) * 0.25;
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
  const disconnect = () => { nodes.forEach(node => node.disconnect()); };

  try {
    output.connect(audio.destination);
    const root = buildSignal(audio, compiled.signal, start, compiled.duration, nodes, sources, new Map());
    if (!root.ok) { disconnect(); return root; }
    root.value.connect(output);
    output.gain.setValueAtTime(0, start);
    output.gain.linearRampToValueAtTime(peak, start + fadeSeconds);
    output.gain.setValueAtTime(peak, end - fadeSeconds);
    output.gain.linearRampToValueAtTime(0, end);
    for (const source of sources) {
      source.start(start);
      source.stop(end);
    }
    return { ok: true, value: { sources, output, end, disconnect } };
  } catch (error) {
    disconnect();
    throw error;
  }
}

export function createWebAudioPreview(resolve?: ResolveOscillator): Pick<Renderer, "startPreview"> {
  let context: AudioContext | undefined;
  let active: PreviewSession | undefined;
  let generation = 0;

  return {
    async startPreview(request, signal) {
      if (!Number.isFinite(request.gain) || request.gain < 0 || request.gain > 1) {
        return failure("INVALID_GRAPH", "Preview gain is outside the supported range.");
      }
      const valid = settings(request.render, resolve);
      if (!valid.ok) return valid;
      if (signal?.aborted) return failure("CANCELLED", "Playback was cancelled.");
      const run = ++generation;
      active?.stop();

      try {
        const audio = context ??= new AudioContext();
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
        return { ok: true, value: session };
      } catch (error) {
        return failure("INTERNAL", error instanceof Error ? error.message : "Web Audio is unavailable.");
      }
    },
  };
}

export function createWebAudioRenderer(storeWav: (wav: Blob) => Id, resolve?: ResolveOscillator): Renderer {
  return {
    ...createWebAudioPreview(resolve),
    backendId: "webaudio",
    async render(request, context) {
      const signal = context?.signal;
      if (signal?.aborted) return failure("CANCELLED", "Render was cancelled.");
      const valid = settings(request, resolve);
      if (!valid.ok) return valid;
      const { sampleRateHz, graph, durationSeconds } = request;
      if (sampleRateHz !== 44100 && sampleRateHz !== 48000) {
        return failure("UNSUPPORTED_CAPABILITY", "WAV rendering supports 44.1 kHz and 48 kHz.");
      }
      const frames = Math.round(durationSeconds * sampleRateHz);

      try {
        const audio = new OfflineAudioContext(1, frames, sampleRateHz);
        const scheduled = scheduleSignal(audio, { ...valid.value, duration: frames / sampleRateHz }, 0, 1);
        if (!scheduled.ok) return scheduled;
        const { disconnect } = scheduled.value;
        try {
          const buffer = await audio.startRendering();
          if (signal?.aborted) return failure("CANCELLED", "Render was cancelled.");
          const id = storeWav(encodeMonoPcm16(buffer.getChannelData(0), buffer.sampleRate));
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
