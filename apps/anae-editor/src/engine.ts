import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { createPluginRegistry } from "../../../packages/plugin-sdk/src/index.ts";
import {
  analyzeExportDuration, analyzeGraphDuration, analyzePlanDuration, analyzePlanExportDuration,
  createPlanWebAudioRenderer, createWebAudioRenderer, validatePreviewRequest, validateRenderRequest,
  type GraphDuration, type PlanRenderer, type PreviewContextHost, type PreviewObservation,
} from "../../../packages/renderer-webaudio/src/index.ts";
import { createPreviewEngine } from "../../../packages/sdk/src/index.ts";
import {
  buildExecutionPlan, expandSubgraphsWithSources, isSubgraphModuleId, subgraphCallDefinitions,
  subgraphSampleBindings, subgraphSampleHandleKey,
  type ExecutionPlan, type SubgraphDefinition,
} from "../../../packages/soundgraph/src/index.ts";
import type { NodeDefinition, PreviewSession, Renderer, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { mixerDefaultInputs, mixerMaxInputs } from "./mixer-inputs.ts";
import type { SampleAsset } from "./samples.ts";
import { waveformPlugin } from "./oscillator-plugin.ts";
import { prepareExecutionPlan } from "./execution-prepare.ts";

const mixerInputs = Array.from({ length: mixerMaxInputs }, (_, index) => ({ id: `in${index + 1}`, kind: "audio" as const }));

const baseDefinitions: NodeDefinition[] = [
  { id: "anae.sine", version: "0.1.0", description: "Sine oscillator", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "frequency", description: "Frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true }] },
  { id: "anae.fm", version: "0.1.0", description: "Two-operator FM: sine carrier and modulator", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Carrier frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
    { id: "ratio", description: "Modulator-to-carrier frequency ratio", unit: "ratio", minimum: 0.25, maximum: 12, default: 2, automatable: false },
    { id: "depth", description: "FM depth as modulation index (0 = pure sine)", unit: "ratio", minimum: 0, maximum: 10, default: 2, automatable: false },
  ] },
  { id: "anae.white-noise", version: "0.1.0", description: "Seeded white noise", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [] },
  { id: "anae.pink-noise", version: "0.1.0", description: "Seeded pink noise", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [] },
  { id: "anae.noise-burst", version: "0.1.0", description: "One short seeded noise impulse for impacts and resonator excitation", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "duration", description: "Length of the decaying noise burst", unit: "s", minimum: 0.005, maximum: 0.08, default: 0.018, automatable: false },
  ] },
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
  { id: "anae.parametric-eq", version: "0.1.0", description: "Parametric EQ (peaking)", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Center frequency", unit: "Hz", minimum: 20, maximum: 20000, default: 1000, automatable: true },
    { id: "q", description: "Q", unit: "ratio", minimum: 0.1, maximum: 20, default: 1, automatable: true },
    { id: "gain", description: "Band gain", unit: "dB", minimum: -24, maximum: 24, default: 0, automatable: true },
  ] },
  { id: "anae.distortion", version: "0.1.0", description: "Hard-clip distortion", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "drive", description: "Drive", unit: "ratio", minimum: 1, maximum: 10, default: 2, automatable: false },
  ] },
  { id: "anae.saturation", version: "0.1.0", description: "Soft saturation (tanh)", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "drive", description: "Drive", unit: "ratio", minimum: 1, maximum: 10, default: 2, automatable: false },
  ] },
  { id: "anae.delay", version: "0.1.0", description: "Delay with feedback and wet/dry mix", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "timeMs", description: "Delay time (ms)", unit: "unitless", minimum: 10, maximum: 1000, default: 200, automatable: false },
    { id: "feedback", description: "Feedback", unit: "ratio", minimum: 0, maximum: 0.9, default: 0.3, automatable: false },
    { id: "wet", description: "Wet mix", unit: "ratio", minimum: 0, maximum: 1, default: 0.3, automatable: false },
  ] },
  { id: "anae.reverb", version: "0.1.0", description: "Convolution reverb with generated impulse response", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "tailSeconds", description: "Reverb tail", unit: "s", minimum: 0.2, maximum: 3, default: 1, automatable: false },
    { id: "wet", description: "Wet mix", unit: "ratio", minimum: 0, maximum: 1, default: 0.3, automatable: false },
  ] },
  { id: "anae.modal-resonator", version: "0.1.0", description: "Modal resonator: short excitation into a metallic ring", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "frequency", description: "Fundamental resonance frequency", unit: "Hz", minimum: 40, maximum: 2000, default: 440, automatable: false },
    { id: "decay", description: "Decay time to -60 dB (T60)", unit: "s", minimum: 0.05, maximum: 1.2, default: 0.6, automatable: false },
    { id: "gain", description: "Output gain", unit: "linear", minimum: 0, maximum: 1, default: 0.8, automatable: false },
  ] },
  { id: "anae.compressor", version: "0.1.0", description: "Downward compressor", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "threshold", description: "Threshold (dBFS)", unit: "dB", minimum: -60, maximum: 0, default: -24, automatable: false },
    { id: "ratio", description: "Ratio", unit: "ratio", minimum: 1, maximum: 20, default: 4, automatable: false },
  ] },
  { id: "anae.limiter", version: "0.1.0", description: "Brickwall sample limiter", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "ceiling", description: "Peak ceiling (dBFS)", unit: "dB", minimum: -24, maximum: 0, default: -1, automatable: false },
  ] },
  { id: "anae.gain", version: "0.1.0", description: "Gain", inputs: [{ id: "audioIn", kind: "audio" }, { id: "modulationIn", kind: "control" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "gain", description: "Gain", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true }] },
  { id: "anae.sample-player", version: "0.1.0", description: "Play an imported WAV or MP3 sample", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "sampleId", description: "Imported sample handle", unit: "unitless", minimum: 1, maximum: 2147483647, default: 1, automatable: false }] },
  // M2-R-13b: event-driven transport on top of the same immutable material. The
  // 0.1.0 definition above is untouched, so every existing project keeps its
  // one-shot render-start behaviour; only graphs that name 0.2.0 opt into
  // start/stop events and the loop parameter.
  { id: "anae.sample-player", version: "0.2.0", description: "Play an imported WAV or MP3 sample with start/stop event transport and optional looping", inputs: [{ id: "start", kind: "event" }, { id: "stop", kind: "event" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [
    { id: "sampleId", description: "Imported sample handle", unit: "unitless", minimum: 1, maximum: 2147483647, default: 1, automatable: false },
    { id: "loop", description: "Loop until a stop event (0 = play once, 1 = loop)", unit: "unitless", minimum: 0, maximum: 1, default: 0, automatable: false },
  ] },
  { id: "anae.pan", version: "0.1.0", description: "Equal-power stereo pan", inputs: [{ id: "audioIn", kind: "audio" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "pan", description: "Pan (-1 left, 0 centre, 1 right)", unit: "ratio", minimum: -1, maximum: 1, default: 0, automatable: false }] },
  { id: "anae.gate", version: "0.1.0", description: "Audio gate driven by timeline trigger events", inputs: [{ id: "audioIn", kind: "audio" }, { id: "open", kind: "event" }, { id: "close", kind: "event" }], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [] },
  { id: "anae.lfo", version: "0.1.0", description: "Low-frequency oscillator for control connections", inputs: [], outputs: [{ id: "controlOut", kind: "control" }], parameters: [
    { id: "rate", description: "Rate (Hz)", unit: "Hz", minimum: 0.1, maximum: 20, default: 4, automatable: false },
    { id: "depth", description: "Depth", unit: "ratio", minimum: 0, maximum: 1, default: 0.5, automatable: false },
  ] },
  { id: "anae.mixer", version: "0.1.0", description: "Mix up to eight audio inputs", inputs: mixerInputs, outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "inputs", description: "Active input count", unit: "unitless", minimum: 1, maximum: mixerMaxInputs, default: mixerDefaultInputs, automatable: false }] },
  { id: "anae.event-source", version: "0.1.0", description: "Deterministic scheduled trigger source for event connections", inputs: [], outputs: [{ id: "eventOut", kind: "event" }], parameters: [
    { id: "atSeconds", description: "First trigger time from instance start", unit: "s", minimum: 0, maximum: 30, default: 0.1, automatable: false },
    { id: "intervalSeconds", description: "Delay between repeated triggers (0 = single trigger)", unit: "s", minimum: 0, maximum: 10, default: 0, automatable: false },
    { id: "count", description: "Number of triggers", unit: "unitless", minimum: 1, maximum: 16, default: 1, automatable: false },
  ] },
];

const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>("webaudio", baseDefinitions);
const registered = registry.register(waveformPlugin);
if (!registered.ok) throw new Error(registered.error.message);
const definitions = registry.definitions();
const files = new Map<string, Blob>();
let currentBindings = new Map<string, SampleAsset>();
let observedPreview: PreviewObservation | undefined;
const previewContextHost: PreviewContextHost = {};
export type EditorEngine = ReturnType<typeof createPreviewEngine>;

export type EditorRenderPath = "plan" | "legacy";
export const defaultEditorRenderPath: EditorRenderPath = "plan";

/**
 * The normal entry uses the plan path. `?render=legacy` is an explicit,
 * reproducible fallback for comparing or bypassing a plan-path problem; it is
 * not an automatic fallback, so plan failures stay visible.
 */
export function preferredEditorRenderPath(): EditorRenderPath {
  if (typeof location !== "undefined") {
    const requested = new URLSearchParams(location.search).get("render");
    if (requested === "legacy") return "legacy";
  }
  return defaultEditorRenderPath;
}
export interface EditorPlanTrace {
  readonly purpose: "preview" | "render" | "duration" | "export-duration";
  readonly order: readonly string[];
}
let activeRenderPath: EditorRenderPath = defaultEditorRenderPath;
let lastPlanTrace: EditorPlanTrace | undefined;
let trialCatalog: readonly SubgraphDefinition[] = [];
let trialActive = false;
/**
 * M2-R-13: the immutable material a trial project's definitions reference,
 * keyed by content identity. It is session state only; the project wrapper
 * carries the bytes and re-registers them on open.
 */
let trialSampleAssets: ReadonlyMap<string, SampleAsset> = new Map();
/** Expanded sample node id -> the session asset its definition slot resolved to. */
let activeExpandedBindings: Map<string, SampleAsset> = new Map();

/** The base DSP definitions, without any trial subgraph definitions. */
export function baseNodeDefinitions(): readonly NodeDefinition[] {
  return definitions;
}
export function isTrialEditor(): boolean {
  return trialActive;
}
export function currentTrialCatalog(): readonly SubgraphDefinition[] {
  return trialCatalog;
}

function trialCallDefinitions(catalog: readonly SubgraphDefinition[]): NodeDefinition[] {
  return subgraphCallDefinitions(catalog);
}

/**
 * M2-R-13: map every definition-local sample slot to the handle this session
 * holds. The key is definition id@version plus local node id, so two instances
 * of one definition resolve the same immutable asset handle, while two
 * definitions that reference the same content also share it.
 */
function trialSampleHandles(
  catalog: readonly SubgraphDefinition[], sampleAssets: ReadonlyMap<string, SampleAsset>,
): Map<string, number> {
  const handles = new Map<string, number>();
  for (const definition of catalog) {
    for (const sample of subgraphSampleBindings(definition)) {
      if (sample.assetId === undefined) continue;
      const asset = sampleAssets.get(sample.assetId);
      if (asset === undefined) continue;
      handles.set(subgraphSampleHandleKey(definition.id, definition.version, sample.localNodeId), asset.handle);
    }
  }
  return handles;
}

/**
 * Execution preparation for the trial graph: expand the calls, inject the
 * current session handles into definition-local sample slots, and remember which
 * asset each expanded sample node resolved to. The graph itself never stores a
 * handle, so a stale session handle cannot leak across projects.
 */
function expandTrialGraph(
  graph: SoundGraph, catalog: readonly SubgraphDefinition[],
  sampleAssets: ReadonlyMap<string, SampleAsset>, expandedTarget: Map<string, SampleAsset>,
): Result<SoundGraph> {
  const expanded = expandSubgraphsWithSources(plainGraph(graph), catalog, definitions, {
    sampleHandles: trialSampleHandles(catalog, sampleAssets),
  });
  if (!expanded.ok) return expanded;
  expandedTarget.clear();
  for (const source of expanded.value.sources) {
    const assetId = source.sample?.assetId;
    if (assetId === undefined) continue;
    const asset = sampleAssets.get(assetId);
    if (asset !== undefined) expandedTarget.set(source.expandedNodeId, asset);
  }
  return { ok: true, value: expanded.value.graph };
}

function recordPlan(purpose: EditorPlanTrace["purpose"], plan: ExecutionPlan): void {
  lastPlanTrace = { purpose, order: plan.order.map(node => node.id) };
}

/** The editor graph is a Vue proxy; the planner needs a plain structured-clone value. */
function plainGraph(graph: SoundGraph): SoundGraph {
  return JSON.parse(JSON.stringify(graph)) as SoundGraph;
}

/** The last plan actually consumed by preview, render or duration analysis. */
export function currentPlanTrace(): EditorPlanTrace | undefined {
  return lastPlanTrace;
}
export function currentEditorRenderPath(): EditorRenderPath {
  return activeRenderPath;
}

/**
 * Build the execution plan for one purpose. Registered defaults are filled on
 * the author graph only, before any subgraph expansion, so a value inside a
 * subgraph definition is never supplied by this rule. The derived graph and its
 * plan are separate from the author graph, its locks and its revision.
 *
 * The fills belong to this preparation result and are returned to the caller of
 * `prepareExecutionPlan`; the engine keeps no copy between calls.
 */
function planForExecution(
  authorGraph: SoundGraph, purpose: EditorPlanTrace["purpose"],
  prepare: (graph: SoundGraph) => Result<SoundGraph>,
): Result<ExecutionPlan> {
  const prepared = prepareExecutionPlan(authorGraph, definitions, prepare);
  if (!prepared.ok) return prepared;
  recordPlan(purpose, prepared.value.plan);
  return { ok: true, value: prepared.value.plan };
}

function buildPlanRenderer(
  storeWav: (wav: Blob) => string, bindings: ReadonlyMap<string, SampleAsset>,
  prepare?: (graph: SoundGraph) => Result<SoundGraph>,
  expandedBindings?: ReadonlyMap<string, SampleAsset>,
): Renderer {
  const prepareGraph = prepare ?? ((graph: SoundGraph): Result<SoundGraph> => ({ ok: true, value: plainGraph(graph) }));
  const usesSubgraphCalls = (graph: SoundGraph): boolean => graph.nodes.some(node => isSubgraphModuleId(node.moduleId));
  const planned: PlanRenderer = createPlanWebAudioRenderer(
    storeWav,
    registry.resolveRenderer,
    sampleResolver(bindings, expandedBindings),
    observation => { observedPreview = observation; },
    previewContextHost,
  );
  return {
    backendId: planned.backendId,
    async render(request, context) {
      // A subgraph call output port carries its external port ID, which only
      // becomes a backend audio output after expansion. For call graphs the
      // request rules therefore run against the prepared plan graph; plain
      // graphs keep the original order and diagnostics.
      const direct = !usesSubgraphCalls(request.graph);
      if (direct) {
        const valid = validateRenderRequest(request);
        if (!valid.ok) return valid;
      }
      const plan = planForExecution(request.graph, "render", prepareGraph);
      if (!plan.ok) return plan;
      if (!direct) {
        const valid = validateRenderRequest({ ...request, graph: plan.value.snapshot as unknown as SoundGraph });
        if (!valid.ok) return valid;
      }
      return planned.render({
        plan: plan.value,
        durationSeconds: request.durationSeconds,
        sampleRateHz: request.sampleRateHz,
        channels: request.channels,
      }, context);
    },
    async startPreview(request, signal) {
      const direct = !usesSubgraphCalls(request.render.graph);
      if (direct) {
        const valid = validatePreviewRequest(request);
        if (!valid.ok) return valid;
      }
      const plan = planForExecution(request.render.graph, "preview", prepareGraph);
      if (!plan.ok) return plan;
      if (!direct) {
        const valid = validatePreviewRequest({
          ...request,
          render: { ...request.render, graph: plan.value.snapshot as unknown as SoundGraph },
        });
        if (!valid.ok) return valid;
      }
      return planned.startPreview({
        render: {
          plan: plan.value,
          durationSeconds: request.render.durationSeconds,
          sampleRateHz: request.render.sampleRateHz,
          channels: request.render.channels,
        },
        gain: request.gain,
      }, signal);
    },
  };
}

/**
 * Resolve samples by node identity. The numeric handle alone is not evidence of
 * identity: an old project may carry handle 1 while this session has unrelated
 * asset 1. Only a node present in the project's binding table resolves, either
 * as an author-graph node or as a node expanded from a definition-local slot.
 */
function sampleResolver(
  bindings: ReadonlyMap<string, SampleAsset>, expanded?: ReadonlyMap<string, SampleAsset>,
) {
  return (_handle: number, nodeId?: string) => {
    if (nodeId === undefined) return undefined;
    const asset = bindings.get(nodeId) ?? expanded?.get(nodeId);
    if (asset === undefined) return undefined;
    return { sampleRate: asset.sampleRate, channels: asset.channels, durationSeconds: asset.durationSeconds };
  };
}

const initial: SoundGraph = { schemaVersion: "0.2.0", graphId: "anae-editor", revision: 0, seed: 42, layers: [{ id: "main", name: "Main", locked: false }], nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } }], connections: [], timeline: [], output: { nodeId: "osc", portId: "audioOut" } };

function buildEngine(
  graph: SoundGraph, bindings: ReadonlyMap<string, SampleAsset>, path: EditorRenderPath,
  trial?: readonly SubgraphDefinition[], sampleAssets: ReadonlyMap<string, SampleAsset> = new Map(),
): Result<EditorEngine> {
  // A failed open must not leave the previous project's plan trace behind.
  lastPlanTrace = undefined;
  const coreDefinitions = trial === undefined
    ? definitions
    : [...definitions, ...trialCallDefinitions(trial)];
  const core = createAnaeCore(graph, coreDefinitions, { allowNodeLock: true, allowLayerLock: true });
  if (!core.ok) return core;
  const storeWav = (blob: Blob) => { const id = crypto.randomUUID(); files.set(id, blob); return id; };
  const usePlan = path === "plan" || trial !== undefined;
  const expandedBindings = new Map<string, SampleAsset>();
  activeExpandedBindings = expandedBindings;
  const renderer = usePlan
    ? buildPlanRenderer(
      storeWav, bindings,
      trial === undefined
        ? undefined
        : value => expandTrialGraph(value, trial, sampleAssets, expandedBindings),
      expandedBindings,
    )
    : createWebAudioRenderer(
      storeWav,
      registry.resolveRenderer,
      sampleResolver(bindings, expandedBindings),
      observation => { observedPreview = observation; },
      previewContextHost,
    );
  activeRenderPath = usePlan ? "plan" : "legacy";
  return { ok: true, value: createPreviewEngine(core.value, renderer) };
}

const initialPath = preferredEditorRenderPath();
const built = buildEngine(initial, currentBindings, initialPath);
if (!built.ok) throw new Error(built.error.message);
export let engine = built.value;
export function openEngine(
  graph: SoundGraph, bindings: ReadonlyMap<string, SampleAsset> = new Map(),
  path: EditorRenderPath = preferredEditorRenderPath(),
): Result<EditorEngine> {
  const active = new Map(bindings);
  const next = buildEngine(graph, active, path);
  if (!next.ok) return next;
  currentBindings = active;
  trialActive = false;
  trialCatalog = [];
  trialSampleAssets = new Map();
  engine = next.value;
  return next;
}

/**
 * Trial entry: the edited graph keeps subgraph call nodes, while rendering and
 * duration analysis expand the current revision through the plan path.
 *
 * M2-R-13: `sampleAssets` is the immutable material referenced by definition
 * sample slots, keyed by content id. Opening a project registers it here; every
 * expansion then injects the current session handle and never persists it.
 */
export function openTrialEngine(
  graph: SoundGraph, catalog: readonly SubgraphDefinition[],
  bindings: ReadonlyMap<string, SampleAsset> = new Map(),
  sampleAssets: ReadonlyMap<string, SampleAsset> = new Map(),
): Result<EditorEngine> {
  const active = new Map(bindings);
  const activeSamples = new Map(sampleAssets);
  const next = buildEngine(graph, active, "plan", catalog, activeSamples);
  if (!next.ok) return next;
  currentBindings = active;
  trialCatalog = catalog;
  trialSampleAssets = activeSamples;
  trialActive = true;
  engine = next.value;
  return next;
}

/**
 * M2-R-10: the single trial-engine rebuild path. It always carries the session's
 * current host sample bindings and definition-internal sample assets, which is
 * exactly the pair the historical import defect dropped (import rebuilt with the
 * graph and catalog only, so the previously audible host sample went silent).
 * New code must call this instead of `openTrialEngine` directly whenever the
 * graph or the definition catalog changes.
 */
export function reopenTrialEngine(
  graph: SoundGraph, catalog: readonly SubgraphDefinition[],
): Result<EditorEngine> {
  return openTrialEngine(
    JSON.parse(JSON.stringify(graph)) as SoundGraph,
    catalog,
    currentBindings,
    trialSampleAssets,
  );
}
export function closePreviewContext(): void {
  const context = previewContextHost.context;
  delete previewContextHost.context;
  if (context !== undefined && context.state !== "closed") {
    void context.close().catch(() => { /* the context may already be closing */ });
  }
}
export function takePreviewObservation(session: PreviewSession): PreviewObservation | undefined {
  const observation = observedPreview;
  if (observation?.session !== session) return undefined;
  observedPreview = undefined;
  return observation;
}
/** A preview-only engine for a temporary graph snapshot, such as a solo layer. */
export function previewEngineFor(graph: SoundGraph): Result<EditorEngine> {
  const snapshot = JSON.parse(JSON.stringify(graph)) as SoundGraph;
  return buildEngine(
    snapshot, currentBindings, activeRenderPath,
    trialActive ? trialCatalog : undefined,
    trialActive ? trialSampleAssets : undefined,
  );
}
export function bindSampleNode(nodeId: string, asset: SampleAsset): void {
  currentBindings.set(nodeId, asset);
}
export function replaceSampleBindings(bindings: ReadonlyMap<string, SampleAsset>): void {
  currentBindings.clear();
  for (const [nodeId, asset] of bindings) currentBindings.set(nodeId, asset);
}
export function unbindSampleNodes(nodeIds: readonly string[]): void {
  for (const nodeId of nodeIds) currentBindings.delete(nodeId);
}
export function sampleForNode(nodeId: string): SampleAsset | undefined {
  return currentBindings.get(nodeId);
}
export function currentSampleBindings(): ReadonlyMap<string, SampleAsset> {
  return currentBindings;
}
/** M2-R-13: immutable material referenced by the open trial project's definitions. */
export function currentTrialSampleAssets(): ReadonlyMap<string, SampleAsset> {
  return trialSampleAssets;
}
export function takeWav(id: string) { const blob = files.get(id); files.delete(id); return blob; }
export function analyzeDuration(graph: SoundGraph): Result<GraphDuration> {
  if (activeRenderPath === "legacy" && !trialActive) {
    return analyzeGraphDuration(graph, registry.resolveRenderer, sampleResolver(currentBindings));
  }
  const prepare = trialActive
    ? (value: SoundGraph): Result<SoundGraph> =>
      expandTrialGraph(value, trialCatalog, trialSampleAssets, activeExpandedBindings)
    : (value: SoundGraph): Result<SoundGraph> => ({ ok: true, value: plainGraph(value) });
  const plan = planForExecution(graph, "duration", prepare);
  if (!plan.ok) return plan;
  return analyzePlanDuration(plan.value, registry.resolveRenderer, sampleResolver(currentBindings, activeExpandedBindings));
}
/** Audible end plus the room the closing fade needs, settled onto whole samples. */
export function analyzeExport(graph: SoundGraph, sampleRateHz: number): Result<GraphDuration> {
  if (activeRenderPath === "legacy" && !trialActive) {
    return analyzeExportDuration(graph, registry.resolveRenderer, sampleRateHz, sampleResolver(currentBindings));
  }
  const prepare = trialActive
    ? (value: SoundGraph): Result<SoundGraph> =>
      expandTrialGraph(value, trialCatalog, trialSampleAssets, activeExpandedBindings)
    : (value: SoundGraph): Result<SoundGraph> => ({ ok: true, value: plainGraph(value) });
  const plan = planForExecution(graph, "export-duration", prepare);
  if (!plan.ok) return plan;
  return analyzePlanExportDuration(plan.value, registry.resolveRenderer, sampleRateHz, sampleResolver(currentBindings, activeExpandedBindings));
}
