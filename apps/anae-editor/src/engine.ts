import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { createPluginRegistry } from "../../../packages/plugin-sdk/src/index.ts";
import { analyzeGraphDuration, createWebAudioRenderer, type GraphDuration } from "../../../packages/renderer-webaudio/src/index.ts";
import { createPreviewEngine } from "../../../packages/sdk/src/index.ts";
import type { NodeDefinition, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { mixerDefaultInputs, mixerMaxInputs } from "./mixer-inputs.ts";
import { waveformPlugin } from "./oscillator-plugin.ts";

const mixerInputs = Array.from({ length: mixerMaxInputs }, (_, index) => ({ id: `in${index + 1}`, kind: "audio" as const }));

const baseDefinitions: NodeDefinition[] = [
  { id: "anae.sine", version: "0.1.0", description: "Sine oscillator", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "frequency", description: "Frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true }] },
  { id: "anae.white-noise", version: "0.1.0", description: "Seeded white noise", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [] },
  { id: "anae.pink-noise", version: "0.1.0", description: "Seeded pink noise", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [] },
  { id: "anae.lowpass", version: "0.1.0", description: "Low-pass filter", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Cutoff frequency", unit: "Hz", minimum: 20, maximum: 20000, default: 1000, automatable: true },
    { id: "resonance", description: "Resonance", unit: "dB", minimum: -40, maximum: 40, default: 0, automatable: true },
  ] },
  { id: "anae.highpass", version: "0.1.0", description: "High-pass filter", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Cutoff frequency", unit: "Hz", minimum: 20, maximum: 20000, default: 1000, automatable: true },
    { id: "resonance", description: "Resonance", unit: "dB", minimum: -40, maximum: 40, default: 0, automatable: true },
  ] },
  { id: "anae.bandpass", version: "0.1.0", description: "Band-pass filter", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Center frequency", unit: "Hz", minimum: 20, maximum: 20000, default: 1000, automatable: true },
    { id: "q", description: "Q", unit: "ratio", minimum: 0.1, maximum: 20, default: 1, automatable: true },
  ] },
  { id: "anae.notch", version: "0.1.0", description: "Notch filter", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Center frequency", unit: "Hz", minimum: 20, maximum: 20000, default: 1000, automatable: true },
    { id: "q", description: "Q", unit: "ratio", minimum: 0.1, maximum: 20, default: 1, automatable: true },
  ] },
  { id: "anae.gain", version: "0.1.0", description: "Gain", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "gain", description: "Gain", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true }] },
  { id: "anae.mixer", version: "0.1.0", description: "Mix up to eight audio inputs", inputs: mixerInputs, outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "inputs", description: "Active input count", unit: "unitless", minimum: 1, maximum: mixerMaxInputs, default: mixerDefaultInputs, automatable: false }] },
];

const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>("webaudio", baseDefinitions);
const registered = registry.register(waveformPlugin);
if (!registered.ok) throw new Error(registered.error.message);
const definitions = registry.definitions();
const files = new Map<string, Blob>();
type EditorEngine = ReturnType<typeof createPreviewEngine>;

const initial: SoundGraph = { schemaVersion: "0.2.0", graphId: "anae-editor", revision: 0, seed: 42, layers: [{ id: "main", name: "Main", locked: false }], nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } }], connections: [], timeline: [], output: { nodeId: "osc", portId: "audioOut" } };

function buildEngine(graph: SoundGraph): Result<EditorEngine> {
  const core = createAnaeCore(graph, definitions, { allowNodeLock: true });
  if (!core.ok) return core;
  const renderer = createWebAudioRenderer(blob => { const id = crypto.randomUUID(); files.set(id, blob); return id; }, registry.resolveRenderer);
  return { ok: true, value: createPreviewEngine(core.value, renderer) };
}

const built = buildEngine(initial);
if (!built.ok) throw new Error(built.error.message);
export let engine = built.value;
export function openEngine(graph: SoundGraph): Result<EditorEngine> {
  const next = buildEngine(graph);
  if (!next.ok) return next;
  engine = next.value;
  return next;
}
export function takeWav(id: string) { const blob = files.get(id); files.delete(id); return blob; }
export function analyzeDuration(graph: SoundGraph): Result<GraphDuration> {
  return analyzeGraphDuration(graph, registry.resolveRenderer);
}
