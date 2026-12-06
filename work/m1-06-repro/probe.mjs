/**
 * M1-06「执行通用事件连线」最小复现探针。
 *
 * 这份脚本只读产品源码，不改产品注册表。它在本地定义并注入一个
 * `anae.test.trigger-source@0.1.0` 定时事件生产者 NodeDefinition，用最小的
 * 平铺图（事件生产者 → anae.gate.open）证明：定义可写、图校验通过、执行计划
 * 保留事件连线，但 Web Audio 编译/调度链没有节点级事件通路。
 *
 * 复跑（仓库根目录 `work/anae-agent-real-model-20261204/`）：
 *   node work/m1-06-repro/probe.mjs
 *
 * 沙箱限制：Node 测试运行器的子进程管道会被拒（EPERM），所以本文件是可直接
 * `node` 执行的普通脚本，不依赖 `node:test`。若宿主坚持用测试运行器：
 *   node --test --test-isolation=none work/m1-06-repro/probe.mjs
 *
 * 输出：stdout JSON；同时写 work/m1-06-repro/result.json。
 * 退出码：0 = 全部断言符合当前失败样例的预期；1 = 环境/源码变化使断言不符。
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { buildExecutionPlan, validateSoundGraph } from "../../packages/soundgraph/src/index.ts";
import { createAnaeCore } from "../../packages/anae-core/src/index.ts";
import {
  analyzeExportDuration,
  analyzeGraphDuration,
  analyzePlanDuration,
  createPlanWebAudioRenderer,
  createWebAudioRenderer,
} from "../../packages/renderer-webaudio/src/index.ts";

const here = import.meta.dirname;
const fixturePath = join(here, "flat-event-gate.soundgraph");
const resultPath = join(here, "result.json");

/**
 * 证据可审计：记录本次运行读到的产品源码指纹。该工作区同时有并行的
 * M2-R-07/09 候选改动，指纹能说明这份证据对应哪个文件状态。
 * 短哈希足够人工对照，完整内容可由同一路径重算。
 */
function sourceFingerprints() {
  const repoRoot = join(here, "..", "..");
  const files = [
    "packages/contracts/src/index.ts",
    "packages/soundgraph/src/index.ts",
    "packages/soundgraph/src/validation.ts",
    "packages/soundgraph/src/execution-plan.ts",
    "packages/soundgraph/src/subgraph.ts",
    "packages/anae-core/src/index.ts",
    "packages/renderer-webaudio/src/index.ts",
    "packages/renderer-webaudio/src/graph-routing.ts",
    "packages/plugin-sdk/src/index.ts",
    "packages/sdk/src/index.ts",
    "apps/anae-editor/src/engine.ts",
    "tests/anae-editor/timeline.test.ts",
    "work/m1-06-repro/flat-event-gate.soundgraph",
    "work/m1-06-repro/probe.mjs",
  ];
  const fingerprints = {};
  for (const relativePath of files) {
    const absolutePath = join(repoRoot, relativePath);
    try {
      const bytes = readFileSync(absolutePath);
      fingerprints[relativePath] = {
        bytes: bytes.length,
        sha256_16: createHash("sha256").update(bytes).digest("hex").slice(0, 16),
      };
    } catch (error) {
      fingerprints[relativePath] = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  return fingerprints;
}
const sourceState = sourceFingerprints();

const checks = [];
function record(id, pass, detail = {}) {
  checks.push({ id, pass: Boolean(pass), ...detail });
  return checks[checks.length - 1];
}
function valueOf(result) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// ---------------------------------------------------------------------------
// 1. 本地模块定义（只存在于本探针，不写入产品注册表）
// ---------------------------------------------------------------------------

const localDefinitions = [
  {
    id: "anae.sine",
    version: "0.1.0",
    description: "Sine oscillator",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "frequency", description: "Frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
    ],
  },
  {
    id: "anae.gate",
    version: "0.1.0",
    description: "Audio gate driven by timeline trigger events",
    inputs: [
      { id: "audioIn", kind: "audio" },
      { id: "open", kind: "event" },
      { id: "close", kind: "event" },
    ],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [],
  },
  {
    id: "anae.test.trigger-source",
    version: "0.1.0",
    description: "本地测试用定时事件生产者；不在产品注册表中",
    inputs: [],
    outputs: [{ id: "eventOut", kind: "event" }],
    parameters: [
      { id: "atSeconds", description: "Event time from instance start", unit: "s", minimum: 0, maximum: 30, default: 0.1, automatable: false },
    ],
  },
];
const localTriggerDefinition = localDefinitions.find(definition => definition.id === "anae.test.trigger-source");

// ---------------------------------------------------------------------------
// 2. 最小平铺失败图 fixture（纯 JSON SoundGraph）
// ---------------------------------------------------------------------------

const fixtureText = readFileSync(fixturePath, "utf8");
const fixtureGraph = JSON.parse(fixtureText);
const expectedEventTrace = [
  { timeSeconds: 0.1, action: "open", producerNodeId: "open-source", via: "open-source.eventOut -> gate.open" },
  { timeSeconds: 0.7, action: "close", producerNodeId: "close-source", via: "close-source.eventOut -> gate.close" },
];

// ---------------------------------------------------------------------------
// 3. 产品注册表现状（只读导入编辑器 engine 的 baseNodeDefinitions）
// ---------------------------------------------------------------------------

let productRegistry;
let productDefinitions = [];
try {
  const editorEngine = await import("../../apps/anae-editor/src/engine.ts");
  productDefinitions = editorEngine.baseNodeDefinitions();
  productRegistry = {
    imported: true,
    source: "apps/anae-editor/src/engine.ts baseNodeDefinitions()",
    moduleCount: productDefinitions.length,
    hasAnaeGate: productDefinitions.some(definition => definition.id === "anae.gate" && definition.version === "0.1.0"),
    hasLocalEventProducer: productDefinitions.some(definition => definition.id === "anae.test.trigger-source"),
    editorDefaultRenderPath: editorEngine.currentEditorRenderPath(),
  };
} catch (error) {
  productRegistry = { imported: false, error: error instanceof Error ? error.message : String(error) };
}

let productRegistryCore = { attempted: false };
if (productRegistry.imported) {
  const created = createAnaeCore(fixtureGraph, clone(productDefinitions));
  productRegistryCore = created.ok
    ? { attempted: true, ok: true, revision: created.value.readGraph(fixtureGraph.graphId).value?.revision }
    : { attempted: true, ok: false, error: created.error };
}

// ---------------------------------------------------------------------------
// 4. a) 图校验：accepts the event connection / rejects the wrong kind
// ---------------------------------------------------------------------------

const eventValidation = validateSoundGraph(fixtureGraph, localDefinitions);

const wrongKindGraph = clone(fixtureGraph);
wrongKindGraph.graphId = "m1-06-wrong-kind";
wrongKindGraph.connections = [{
  id: "event-output-to-audio-input",
  from: { nodeId: "open-source", portId: "eventOut" },
  to: { nodeId: "gate", portId: "audioIn" },
}];
const wrongKindValidation = validateSoundGraph(wrongKindGraph, localDefinitions);

const duplicateEventInputGraph = clone(fixtureGraph);
duplicateEventInputGraph.graphId = "m1-06-duplicate-event-input";
duplicateEventInputGraph.connections = [
  ...duplicateEventInputGraph.connections,
  {
    id: "second-source-gate-open",
    from: { nodeId: "close-source", portId: "eventOut" },
    to: { nodeId: "gate", portId: "open" },
  },
];
const duplicateEventInputValidation = validateSoundGraph(duplicateEventInputGraph, localDefinitions);

record(
  "a.validateSoundGraph.acceptsEventConnection",
  eventValidation.ok === true,
  { expected: { ok: true }, actual: { ok: eventValidation.ok, error: eventValidation.ok ? undefined : eventValidation.error } },
);
record(
  "a2.validateSoundGraph.rejectsWrongPortKind",
  wrongKindValidation.ok === false && wrongKindValidation.error.code === "INVALID_GRAPH",
  {
    expected: { ok: false, code: "INVALID_GRAPH" },
    actual: wrongKindValidation.ok ? { ok: true } : { ok: false, code: wrongKindValidation.error.code, message: wrongKindValidation.error.message },
  },
);
record(
  "a3.validateSoundGraph.rejectsDuplicateEventInputSource",
  duplicateEventInputValidation.ok === false && duplicateEventInputValidation.error.code === "INVALID_GRAPH",
  {
    expected: { ok: false, code: "INVALID_GRAPH" },
    actual: duplicateEventInputValidation.ok
      ? { ok: true }
      : { ok: false, code: duplicateEventInputValidation.error.code, message: duplicateEventInputValidation.error.message },
  },
);

// ---------------------------------------------------------------------------
// 5. b) 执行计划：保留节点、事件连线与拓扑顺序
// ---------------------------------------------------------------------------

const planResult = buildExecutionPlan(fixtureGraph, localDefinitions);
const plan = planResult.ok ? planResult.value : undefined;
const planEventConnections = plan === undefined
  ? []
  : plan.snapshot.connections
    .filter(connection => connection.to.portId === "open" || connection.to.portId === "close")
    .map(connection => ({ id: connection.id, from: `${connection.from.nodeId}.${connection.from.portId}`, to: `${connection.to.nodeId}.${connection.to.portId}` }));
const planOrder = plan === undefined ? [] : plan.order.map(step => step.id);
const planOrdersEventProducersBeforeGate = plan !== undefined
  && planOrder.indexOf("open-source") >= 0 && planOrder.indexOf("open-source") < planOrder.indexOf("gate")
  && planOrder.indexOf("close-source") >= 0 && planOrder.indexOf("close-source") < planOrder.indexOf("gate");

record(
  "b.buildExecutionPlan.keepsEventGraph",
  planResult.ok === true
    && planOrder.length === fixtureGraph.nodes.length
    && planEventConnections.length === 2
    && planOrdersEventProducersBeforeGate
    && plan.snapshot.timeline.length === 0,
  {
    expected: { ok: true, order: ["open-source", "close-source", "osc", "gate"], eventConnectionsInSnapshot: 2 },
    actual: planResult.ok
      ? { ok: true, order: planOrder, eventConnectionsInSnapshot: planEventConnections }
      : { ok: false, error: planResult.error },
  },
);

// ---------------------------------------------------------------------------
// 6. b2/b3) 公共写入入口：注入定义后可提交事件图，产品注册表则拒绝
// ---------------------------------------------------------------------------

const emptyGraph = {
  schemaVersion: "0.2.0",
  graphId: "m1-06-flat-event-gate-core",
  revision: 0,
  seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [],
  connections: [],
  timeline: [],
  output: null,
};
let coreApply = { attempted: true };
try {
  const core = valueOf(createAnaeCore(emptyGraph, localDefinitions));
  const listedModules = valueOf(core.listModules()).map(definition => `${definition.id}@${definition.version}`);
  const described = core.describeModule("anae.test.trigger-source", "0.1.0");
  const operations = [
    { type: "node.add", node: clone(fixtureGraph.nodes[0]) },
    { type: "node.add", node: clone(fixtureGraph.nodes[1]) },
    { type: "node.add", node: clone(fixtureGraph.nodes[2]) },
    { type: "node.add", node: clone(fixtureGraph.nodes[3]) },
    { type: "connection.add", connection: clone(fixtureGraph.connections[0]) },
    { type: "connection.add", connection: clone(fixtureGraph.connections[1]) },
    { type: "connection.add", connection: clone(fixtureGraph.connections[2]) },
    { type: "output.set", output: clone(fixtureGraph.output) },
  ];
  const applied = core.apply({
    schemaVersion: "0.2.0",
    type: "graph.apply",
    commandId: "m1-06-build-flat-event-gate",
    graphId: emptyGraph.graphId,
    expectedRevision: 0,
    operations,
  });
  const stored = applied.ok ? applied.value : undefined;
  const storedEventConnections = stored === undefined
    ? []
    : stored.connections.filter(connection => connection.to.portId === "open" || connection.to.portId === "close")
      .map(connection => connection.id);
  coreApply = {
    attempted: true,
    createAnaeCoreOk: true,
    listsLocalDefinition: listedModules.includes("anae.test.trigger-source@0.1.0"),
    describeModuleOk: described.ok,
    applyOk: applied.ok,
    error: applied.ok ? undefined : applied.error,
    revision: stored?.revision,
    storedEventConnections,
    storedTimeline: stored?.timeline,
  };
  record(
    "b2.createAnaeCore.applyAcceptsInjectedEventProducer",
    coreApply.listsLocalDefinition && coreApply.describeModuleOk && coreApply.applyOk
      && storedEventConnections.length === 2 && (stored?.timeline.length ?? -1) === 0,
    {
      expected: { applyOk: true, revision: 1, storedEventConnections: 2 },
      actual: coreApply,
    },
  );
} catch (error) {
  coreApply = { attempted: true, createAnaeCoreOk: false, error: error instanceof Error ? error.message : String(error) };
  record("b2.createAnaeCore.applyAcceptsInjectedEventProducer", false, { expected: { applyOk: true }, actual: coreApply });
}

record(
  "b3.productRegistry.rejectsEventGraphWithoutLocalDefinition",
  productRegistry.imported === false
    || (productRegistry.hasLocalEventProducer === false
      && productRegistryCore.ok === false
      && productRegistryCore.error?.code === "UNKNOWN_MODULE"),
  {
    expected: {
      productRegistryHasGate: true,
      productRegistryHasEventProducer: false,
      createAnaeCoreWithProductDefinitions: { ok: false, code: "UNKNOWN_MODULE" },
    },
    actual: { productRegistry, createAnaeCoreWithProductDefinitions: productRegistryCore },
  },
);

// ---------------------------------------------------------------------------
// 7. 捕获型 OfflineAudioContext：拿到真实编译/调度结果（Gate gain 事件数组）
// ---------------------------------------------------------------------------

class CaptureParam {
  constructor(value) {
    this.value = value;
    this.events = [];
  }
  setValueAtTime(value, time) { this.events.push({ kind: "set", value, time }); return this; }
  linearRampToValueAtTime(value, time) { this.events.push({ kind: "ramp", value, time }); return this; }
  setTargetAtTime(value, time, timeConstant) { this.events.push({ kind: "target", value, time, timeConstant }); return this; }
  cancelScheduledValues(time) { this.events = this.events.filter(event => event.time < time); return this; }
  cancelAndHoldAtTime(time) { this.events = this.events.filter(event => event.time < time); return this; }
}

class CaptureNode {
  constructor(context, kind) {
    this.context = context;
    this.kind = kind;
    this.connections = [];
    this.onended = null;
    this.startTime = undefined;
    this.stopTime = undefined;
  }
  connect(target) { this.connections.push(target); return target; }
  disconnect() { this.connections.length = 0; }
  start(when = 0) { this.startTime = when; }
  stop(when = 0) { this.stopTime = when; }
}
class CaptureOscillator extends CaptureNode {
  constructor(context) { super(context, "oscillator"); this.frequency = new CaptureParam(440); this.detune = new CaptureParam(0); }
}
class CaptureGain extends CaptureNode {
  constructor(context) { super(context, "gain"); this.gain = new CaptureParam(1); }
}
class CaptureBufferSource extends CaptureNode {
  constructor(context) { super(context, "buffer-source"); this.buffer = null; this.playbackRate = new CaptureParam(1); this.loop = false; }
}
class CaptureStereoPanner extends CaptureNode {
  constructor(context) { super(context, "stereo-panner"); this.pan = new CaptureParam(0); }
}
class CaptureBiquadFilter extends CaptureNode {
  constructor(context) {
    super(context, "biquad-filter");
    this.type = "lowpass";
    this.frequency = new CaptureParam(350);
    this.Q = new CaptureParam(1);
    this.gain = new CaptureParam(0);
    this.detune = new CaptureParam(0);
  }
}
class CaptureWaveShaper extends CaptureNode {
  constructor(context) { super(context, "wave-shaper"); this.curve = null; this.oversample = "none"; }
}
class CaptureDynamicsCompressor extends CaptureNode {
  constructor(context) {
    super(context, "dynamics-compressor");
    this.threshold = new CaptureParam(-24);
    this.knee = new CaptureParam(30);
    this.ratio = new CaptureParam(12);
    this.attack = new CaptureParam(0.003);
    this.release = new CaptureParam(0.25);
  }
}
class CaptureDelay extends CaptureNode {
  constructor(context) { super(context, "delay"); this.delayTime = new CaptureParam(0); }
}
class CaptureConvolver extends CaptureNode {
  constructor(context) { super(context, "convolver"); this.buffer = null; this.normalize = true; }
}

class CaptureOfflineContext {
  static lastContext;

  constructor(numberOfChannels, length, sampleRate) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.currentTime = 0;
    this.state = "suspended";
    this.destination = new CaptureNode(this, "destination");
    this.nodes = [];
    this.gains = [];
    CaptureOfflineContext.lastContext = this;
  }
  track(node) { this.nodes.push(node); return node; }
  createOscillator() { return this.track(new CaptureOscillator(this)); }
  createGain() { const node = this.track(new CaptureGain(this)); this.gains.push(node); return node; }
  createBufferSource() { return this.track(new CaptureBufferSource(this)); }
  createStereoPanner() { return this.track(new CaptureStereoPanner(this)); }
  createBiquadFilter() { return this.track(new CaptureBiquadFilter(this)); }
  createWaveShaper() { return this.track(new CaptureWaveShaper(this)); }
  createDynamicsCompressor() { return this.track(new CaptureDynamicsCompressor(this)); }
  createDelay() { return this.track(new CaptureDelay(this)); }
  createConvolver() { return this.track(new CaptureConvolver(this)); }
  createBuffer(numberOfChannels, length, sampleRate) {
    return {
      numberOfChannels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData() { return new Float32Array(length); },
      copyToChannel() {},
    };
  }
  async startRendering() {
    return {
      numberOfChannels: this.numberOfChannels,
      length: this.length,
      sampleRate: this.sampleRate,
      duration: this.length / this.sampleRate,
      getChannelData: () => new Float32Array(this.length),
    };
  }
}

async function runOfflineRender(makeRenderer, request) {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = CaptureOfflineContext;
  CaptureOfflineContext.lastContext = undefined;
  try {
    const { renderer, stored } = makeRenderer();
    const result = await renderer.render(request);
    return { result, context: CaptureOfflineContext.lastContext, stored };
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

function makeDirectRenderer(resolve) {
  const stored = [];
  const renderer = createWebAudioRenderer((wav, peak) => {
    const id = `wav-${stored.length}`;
    stored.push({ id, bytes: wav.size, preQuantisationPeak: peak });
    return id;
  }, resolve);
  return { renderer, stored };
}

function makePlanRenderer(resolve) {
  const stored = [];
  const renderer = createPlanWebAudioRenderer((wav, peak) => {
    const id = `wav-${stored.length}`;
    stored.push({ id, bytes: wav.size, preQuantisationPeak: peak });
    return id;
  }, resolve);
  return { renderer, stored };
}

/** Gate 的增益节点是唯一一个只用 set 事件排程序的 gain（输出段还有 ramp）。 */
function gateSchedule(context) {
  const gains = (context?.gains ?? []).map((node, index) => ({ index, events: node.gain.events }));
  const setOnly = gains.filter(gain => gain.events.length > 0 && gain.events.every(event => event.kind === "set"));
  const gate = setOnly.find(gain => gain.events[0]?.value === 0) ?? setOnly[0];
  const gainEvents = gate?.events ?? [];
  return {
    gainNodeCount: gains.length,
    setOnlyGainNodeCount: setOnly.length,
    gateGainNodeIndex: gate?.index,
    gateGainEvents: gainEvents.map(event => ({ kind: event.kind, value: event.value, timeSeconds: event.time })),
    gateEventTrace: gainEvents.filter(event => event.kind === "set").map(event => ({ timeSeconds: event.time, open: event.value === 1 })),
  };
}

// ---------------------------------------------------------------------------
// 8. c) 事件连线图：真实跑 compile/render 路径
// ---------------------------------------------------------------------------

const eventGraphRequest = { graph: fixtureGraph, durationSeconds: 1, sampleRateHz: 48000, channels: 1 };

const directEventRender = await runOfflineRender(() => makeDirectRenderer(undefined), clone(eventGraphRequest));
const directEventGate = gateSchedule(directEventRender.context);
const directEventDuration = analyzeGraphDuration(clone(fixtureGraph));
const directEventExportDuration = analyzeExportDuration(clone(fixtureGraph), undefined, 48000);

const directGateOpensAtExpectedTime = directEventGate.gateEventTrace.some(event => event.open && event.timeSeconds === 0.1);
record(
  "c.legacyRender.eventConnectionProducesNoGateOpen",
  directEventRender.result.ok === true
    && directEventGate.gateEventTrace.length === 1
    && directEventGate.gateEventTrace[0].timeSeconds === 0
    && directEventGate.gateEventTrace[0].open === false
    && directGateOpensAtExpectedTime === false,
  {
    expected: {
      renderOk: true,
      note: "事件连线不产生 open；Gate 只有初始 set(0)，没有任何 0.1s 开启动",
      gateGainEvents: [{ kind: "set", value: 0, timeSeconds: 0 }],
    },
    actual: {
      renderOk: directEventRender.result.ok,
      error: directEventRender.result.ok ? undefined : directEventRender.result.error,
      storedArtifacts: directEventRender.stored,
      expectedEventTrace,
      ...directEventGate,
    },
  },
);

record(
  "c2.durationAnalysis.eventConnectionGraphAnalyzesSilent",
  directEventDuration.ok === true && directEventDuration.value.kind === "finite" && directEventDuration.value.seconds === 0
    && directEventExportDuration.ok === true && directEventExportDuration.value.kind === "finite" && directEventExportDuration.value.seconds === 0,
  {
    expected: { analyzeGraphDuration: { kind: "finite", seconds: 0 }, analyzeExportDuration: { kind: "finite", seconds: 0 } },
    actual: {
      analyzeGraphDuration: directEventDuration.ok ? directEventDuration.value : directEventDuration.error,
      analyzeExportDuration: directEventExportDuration.ok ? directEventExportDuration.value : directEventExportDuration.error,
    },
  },
);

let planRender;
if (plan !== undefined) {
  planRender = await runOfflineRender(
    () => makePlanRenderer(undefined),
    { plan, durationSeconds: 1, sampleRateHz: 48000, channels: 1 },
  );
}
const planRenderError = planRender?.result.ok ? undefined : planRender?.result.error;
record(
  "c3.planRender.eventProducerHasNoRenderer",
  plan !== undefined
    && planRender.result.ok === false
    && planRenderError.code === "UNSUPPORTED_CAPABILITY"
    && planRenderError.message === "No renderer for this oscillator.",
  {
    expected: {
      planOrder: ["open-source", "close-source", "osc", "gate"],
      renderOk: false,
      error: { code: "UNSUPPORTED_CAPABILITY", message: "No renderer for this oscillator." },
    },
    actual: {
      planOrder,
      renderOk: planRender?.result.ok ?? null,
      error: planRenderError,
      note: "执行计划保留事件生产者，neededNodeIds 沿全部连线回溯把它列为需要准备的节点，compileNode 落到通用振荡器分支后没有 renderer。",
    },
  },
);

const planDuration = plan === undefined ? undefined : analyzePlanDuration(plan);
record(
  "c4.planDuration.eventProducerHasNoRenderer",
  planDuration !== undefined
    && planDuration.ok === false
    && planDuration.error.code === "UNSUPPORTED_CAPABILITY"
    && planDuration.error.message === "No renderer for this oscillator.",
  {
    expected: { ok: false, code: "UNSUPPORTED_CAPABILITY", message: "No renderer for this oscillator." },
    actual: planDuration?.ok ? planDuration.value : planDuration?.error,
  },
);

// 补充证据：即使宿主给事件生产者注册一个 renderer，可扩展点也只有
// OscillatorFactory（返回一个发声节点），没有“事件输出”这个执行概念。
const pluginResolve = (id, version) => (
  id === "anae.test.trigger-source" && version === "0.1.0"
    ? (_instance, audio) => ({ ok: true, value: audio.createOscillator() })
    : undefined
);
let pluginAttempt = { attempted: false };
if (plan !== undefined) {
  const attempt = await runOfflineRender(
    () => makePlanRenderer(pluginResolve),
    { plan, durationSeconds: 1, sampleRateHz: 48000, channels: 1 },
  );
  const attemptError = attempt.result.ok ? undefined : attempt.result.error;
  pluginAttempt = {
    attempted: true,
    renderOk: attempt.result.ok,
    error: attemptError,
    note: "renderer 扩展点只接受振荡器工厂，触发源被当作发声节点编译，并要求 frequency 参数。",
  };
  record(
    "c5.rendererExtensionPointIsOscillatorOnly",
    attempt.result.ok === false && attemptError.code === "INVALID_GRAPH" && attemptError.message === "The oscillator frequency is missing.",
    {
      expected: { renderOk: false, code: "INVALID_GRAPH", message: "The oscillator frequency is missing." },
      actual: pluginAttempt,
    },
  );
}

// ---------------------------------------------------------------------------
// 9. d) 时间线基线：同一 Gate 由 target 指向自身的时间线 trigger 驱动
// ---------------------------------------------------------------------------

const timelineBaselineGraph = clone(fixtureGraph);
timelineBaselineGraph.graphId = "m1-06-flat-gate-timeline-baseline";
timelineBaselineGraph.nodes = timelineBaselineGraph.nodes.filter(node => node.moduleId !== "anae.test.trigger-source");
timelineBaselineGraph.connections = timelineBaselineGraph.connections.filter(connection => connection.to.portId === "audioIn");
timelineBaselineGraph.timeline = [
  { id: "open", type: "trigger", timeSeconds: 0.1, target: { nodeId: "gate", portId: "open" } },
  { id: "close", type: "trigger", timeSeconds: 0.7, target: { nodeId: "gate", portId: "close" } },
];
const timelineBaselineValidation = validateSoundGraph(timelineBaselineGraph, localDefinitions);

const timelineDirectRender = await runOfflineRender(
  () => makeDirectRenderer(undefined),
  { graph: timelineBaselineGraph, durationSeconds: 1, sampleRateHz: 48000, channels: 1 },
);
const timelineDirectGate = gateSchedule(timelineDirectRender.context);
const timelineDuration = analyzeGraphDuration(clone(timelineBaselineGraph));

const timelinePlanResult = buildExecutionPlan(timelineBaselineGraph, localDefinitions);
const timelinePlan = timelinePlanResult.ok ? timelinePlanResult.value : undefined;
const timelinePlanRender = timelinePlan === undefined
  ? undefined
  : await runOfflineRender(
    () => makePlanRenderer(undefined),
    { plan: timelinePlan, durationSeconds: 1, sampleRateHz: 48000, channels: 1 },
  );
const timelinePlanGate = gateSchedule(timelinePlanRender?.context);
const expectedTimelineGainEvents = [
  { kind: "set", value: 0, timeSeconds: 0 },
  { kind: "set", value: 1, timeSeconds: 0.1 },
  { kind: "set", value: 0, timeSeconds: 0.7 },
];
const timelineGateMatchesExpected = JSON.stringify(timelineDirectGate.gateGainEvents) === JSON.stringify(expectedTimelineGainEvents);
record(
  "d.timelineBaseline.eventDrivesGate",
  timelineBaselineValidation.ok === true
    && timelineDirectRender.result.ok === true
    && timelineGateMatchesExpected
    && timelineDuration.ok === true && timelineDuration.value.kind === "finite" && timelineDuration.value.seconds === 0.7,
  {
    expected: { validationOk: true, renderOk: true, gateGainEvents: expectedTimelineGainEvents, duration: { kind: "finite", seconds: 0.7 } },
    actual: {
      validationOk: timelineBaselineValidation.ok,
      renderOk: timelineDirectRender.result.ok,
      expectedEventTrace: [
        { timeSeconds: 0.1, action: "open", via: "timeline trigger -> gate.open" },
        { timeSeconds: 0.7, action: "close", via: "timeline trigger -> gate.close" },
      ],
      ...timelineDirectGate,
      duration: timelineDuration.ok ? timelineDuration.value : timelineDuration.error,
    },
  },
);
record(
  "d2.timelineBaseline.planPathAlsoWorks",
  timelinePlan !== undefined
    && timelinePlanRender?.result.ok === true
    && JSON.stringify(timelinePlanGate.gateGainEvents) === JSON.stringify(expectedTimelineGainEvents),
  {
    expected: { planOrder: ["osc", "gate"], renderOk: true, gateGainEvents: expectedTimelineGainEvents },
    actual: {
      planOk: timelinePlanResult.ok,
      planOrder: timelinePlan?.order.map(step => step.id),
      renderOk: timelinePlanRender?.result.ok,
      error: timelinePlanRender?.result.ok ? undefined : timelinePlanRender?.result.error,
      ...timelinePlanGate,
    },
  },
);

// ---------------------------------------------------------------------------
// 10. 汇总
// ---------------------------------------------------------------------------

const failed = checks.filter(check => !check.pass);
const result = {
  probe: "m1-06-flat-event-gate",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m1-06-repro/probe.mjs",
  runtime: { node: process.version, platform: process.platform, arch: process.arch },
  sourceFingerprints: {
    note: "本次运行读到的产品源码/夹具指纹（SHA-256 前 16 位）。工作区有并行 M2-R-07/09 候选改动，指纹用于说明证据对应的文件状态。",
    files: sourceState,
  },
  baseline: {
    repository: "work/anae-agent-real-model-20261204",
    branch: "agent-real-model-validation",
    baseCommit: "57f0dac",
    note: "本机没有 git 可执行文件，基线由任务卡记录；本探针不执行也不提交 git。",
  },
  fixture: {
    path: "work/m1-06-repro/flat-event-gate.soundgraph",
    graphId: fixtureGraph.graphId,
    revision: fixtureGraph.revision,
    nodeIds: fixtureGraph.nodes.map(node => node.id),
    connections: fixtureGraph.connections,
    timeline: fixtureGraph.timeline,
    output: fixtureGraph.output,
  },
  localInjectedDefinition: {
    note: "只在探针里注入 validateSoundGraph / buildExecutionPlan / createAnaeCore，不写入产品注册表。",
    definition: localTriggerDefinition,
  },
  productRegistry,
  productRegistryCore,
  expectedEventTrace,
  observedEventTrace: {
    legacyRender: directEventGate.gateEventTrace,
    note: "legacy 渲染成功，但 Gate 只收到初始 set(0)；0.1s open 与 0.7s close 均未出现。",
  },
  checks: {
    a_validation: {
      acceptsEventConnection: eventValidation.ok ? { ok: true } : { ok: false, ...eventValidation.error },
      rejectsWrongPortKind: wrongKindValidation.ok ? { ok: true } : { ok: false, ...wrongKindValidation.error },
      rejectsDuplicateEventInputSource: duplicateEventInputValidation.ok ? { ok: true } : { ok: false, ...duplicateEventInputValidation.error },
    },
    b_executionPlan: {
      ok: planResult.ok,
      order: planOrder,
      keptEventConnections: planEventConnections,
      snapshotTimeline: plan?.snapshot.timeline,
      error: planResult.ok ? undefined : planResult.error,
    },
    b2_coreApply: coreApply,
    b3_productRegistry: { registry: productRegistry, createAnaeCoreWithProductDefinitions: productRegistryCore },
    c_legacyRender: {
      request: { durationSeconds: 1, sampleRateHz: 48000, channels: 1 },
      renderOk: directEventRender.result.ok,
      error: directEventRender.result.ok ? undefined : directEventRender.result.error,
      storedArtifacts: directEventRender.stored,
      ...directEventGate,
      durationAnalysis: directEventDuration.ok ? directEventDuration.value : directEventDuration.error,
      exportDurationAnalysis: directEventExportDuration.ok ? directEventExportDuration.value : directEventExportDuration.error,
    },
    c2_planRender: {
      planOrder,
      renderOk: planRender?.result.ok ?? null,
      error: planRenderError,
    },
    c3_planDuration: planDuration?.ok ? planDuration.value : planDuration?.error,
    c4_pluginRendererAttempt: pluginAttempt,
    d_timelineBaseline: {
      graphId: timelineBaselineGraph.graphId,
      nodes: timelineBaselineGraph.nodes.map(node => node.id),
      connections: timelineBaselineGraph.connections.map(connection => connection.id),
      timeline: timelineBaselineGraph.timeline,
      validationOk: timelineBaselineValidation.ok,
      legacyRenderOk: timelineDirectRender.result.ok,
      ...timelineDirectGate,
      planRenderOk: timelinePlanRender?.result.ok,
      planRenderError: timelinePlanRender?.result.ok ? undefined : timelinePlanRender?.result.error,
      planGateGainEvents: timelinePlanGate.gateGainEvents,
      durationAnalysis: timelineDuration.ok ? timelineDuration.value : timelineDuration.error,
    },
  },
  conclusion: {
    definitionWritableThroughInjectedCore:
      coreApply.createAnaeCoreOk === true && coreApply.listsLocalDefinition === true && coreApply.applyOk === true,
    productRegistryHasLocalEventProducer: productRegistry.imported ? productRegistry.hasLocalEventProducer : null,
    validationAcceptsEventConnection: eventValidation.ok === true,
    executionPlanKeepsEventNodesAndConnections: planResult.ok === true && planEventConnections.length === 2,
    legacyRenderSchedulesNoEventDrivenGateOpen: directGateOpensAtExpectedTime === false,
    planRenderDiagnostic: planRenderError,
    timelineBaselineStillWorks: timelineGateMatchesExpected,
    verdict: "定义可写、图校验通过、执行计划保留 —— 但事件连线在 Web Audio 编译/调度链里没有任何执行通路：legacy 渲染成功却只调度初始关闭，plan 路径直接把事件生产者当成缺失/不支持的节点报错。",
    missingExecutionPoints: [
      "注册入口：产品注册表（apps/anae-editor/src/engine.ts baseNodeDefinitions / plugin-sdk）没有事件生产者模块，也没有事件输出端口在渲染后端的编译绑定。",
      "图路由：GraphRouting 保留了全部连线（含 event 边），但没有任何“沿 event 边收集事件”的查询/缓存；只有 timeline 数组被 Gate 读取。",
      "compileNode：anae.gate 分支只做 graph.timeline.filter(target.nodeId === gate)，完全不看 routing.incoming(gate, 'open'/'close')。",
      "执行计划/Renderer：neededNodeIds 沿全部连线回溯导致计划把事件生产者列为待准备节点，但 compileNode 只有振荡器工厂扩展点，未知模块直接失败或落到 oscillator 分支。",
      "时长分析：analyzeGraphDuration / analyzeExportDuration 复用同一 compile 结果，事件连线图被判为 finite 0 秒。",
      "契约：PortDefinition 只有 kind，TimelineEvent 是持久化在 graph.timeline 的 target 事件，没有“事件实例（类别/时间戳/数据/来源）”的公共表示。",
    ],
  },
  checksSummary: {
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    failedChecks: failed.map(check => check.id),
    note: "每个 check 的 expected/actual 明细见上面的 checks 对象；脚本按这些断言设置退出码。",
  },
};

const resultJson = `${JSON.stringify(result, null, 2)}\n`;
// 正常环境直接写 work/m1-06-repro/result.json。受限沙箱可能只允许写系统临时
// 目录或只允许 harness 的写工具落盘；这时回退到临时文件并在 stderr 报出路径，
// stdout 仍是同一份 JSON，交付的 result.json 就是它的原样副本。
const fallbackPath = join(tmpdir(), "m1-06-repro-result.json");
const attemptedPaths = [];
let writtenPath;
for (const candidate of [resultPath, fallbackPath]) {
  attemptedPaths.push(candidate);
  try {
    writeFileSync(candidate, resultJson, "utf8");
    writtenPath = candidate;
    break;
  } catch (error) {
    process.stderr.write(`[probe] cannot write ${candidate}: ${error instanceof Error ? `${error.code}: ${error.message}` : String(error)}\n`);
  }
}
if (writtenPath === fallbackPath) process.stderr.write(`[probe] result.json fallback written to ${fallbackPath}\n`);
process.stdout.write(resultJson);
if (writtenPath !== resultPath) process.stderr.write(`[probe] expected deliverable path ${resultPath} was not writable in this session.\n`);
if (failed.length > 0) process.exitCode = 1;