/**
 * Two valid SoundPlan v1 documents shared by the TypeScript contract tests, the
 * Python contract tests and the JSON Schema test (M3-04).
 *
 * The documents are the persisted form: the canonical body returned by
 * `soundplan.validate_plan()` plus the host identity fields added by
 * `bind_host_identity()` and, once a draft was built, the `mapping` produced by
 * `map_plan_to_graph()`. `validate_plan()` drops host identity, support and
 * mapping, so the Python validator accepts these documents unchanged.
 *
 * The exact same JSON documents live next to this file:
 *
 * - `tests/fixtures/sound-plan-valid-metal.json`
 * - `tests/fixtures/sound-plan-valid-engine.json`
 *
 * `tests/anae-editor/sound-plan-contract.test.ts` re-reads those files and
 * asserts they equal these constants, so edit both together (or regenerate the
 * JSON) whenever the shape here changes.
 */

import type { SoundPlan } from "../../packages/anae-api-client/src/sound-plan.ts";

/** Host capability statement shared by both fixtures (`capability_support`). */
const FEATURE_SUPPORT: SoundPlan["support"]["features"] = {
  nodeAndConnectionGraph: {
    support: "wired",
    detail: "node.add / connection.add 由 Core 校验并落图。",
  },
  staticParameters: {
    support: "wired",
    detail: "parameter.set 接受目录范围内的有限数值。",
  },
  parameterEnvelopes: {
    support: "wired",
    detail: "envelope.set 写入参数包络；Core 校验时间点严格递增。",
  },
  scheduledEvents: {
    support: "wired",
    detail: "event-source 模块与时间线触发事件可表达固定时刻的触发。",
  },
  internalModulation: {
    support: "partial",
    detail: "anae.lfo 的 controlOut 可驱动 gain.modulationIn，速率与深度是静态参数。",
  },
  externalContinuousControls: {
    support: "unsupported",
    detail: "受限操作集没有公开参数绑定；RPM/Throttle/Speed 等外部量无法写入工程。",
  },
  externalEvents: {
    support: "unsupported",
    detail: "没有 Step/碰撞等外部事件入口；只能使用工程内 event-source 定时触发。",
  },
  stateTransitions: {
    support: "unsupported",
    detail: "SoundGraph 没有状态机；状态与转换只在计划里描述。",
  },
  deterministicSeed: {
    support: "partial",
    detail: "噪声模块的种子由工程决定，计划只能描述期望的随机幅度。",
  },
};

function support(unsupported: SoundPlan["support"]["unsupported"]): SoundPlan["support"] {
  return {
    host: "anae-sound-plan/1",
    contract: "anae-sound-plan/1",
    features: FEATURE_SUPPORT,
    unsupported,
  };
}

/**
 * One-shot metal collision: two logical layers (impact transient + modal
 * resonance) sharing one gain bus, with an envelope on the bus and a complete
 * candidate-graph mapping.
 */
export const SOUND_PLAN_METAL: SoundPlan = {
  schemaVersion: "1.0",
  planId: "plan-0123456789abcdef",
  planRevision: 1,
  createdAt: "2026-12-14T09:30:00Z",
  status: "validated",
  project: {
    sessionId: "session-metal",
    graphId: "graph-metal",
    fileName: "metal-collision.soundgraph",
  },
  conversationId: "conv-metal-01",
  requestId: "req-0123456789abcdef",
  taskId: "draft-task-0123456789abcdef",
  runId: "run-0123456789abcdef",
  baseGraphRevision: 3,
  baseDefinitionRevision: 0,
  draftId: "draft-0123456789abcdef",
  appliedRevision: null,
  appliedAt: null,
  model: {
    model: "plan-model",
    provider: "scripted",
    route: "plan",
    latencyMs: 812,
    usage: { inputTokens: 900, outputTokens: 420, totalTokens: 1320 },
  },
  intent: {
    summary: "清脆的金属碰撞一次性音效",
    requestText: "帮我做一个清脆的金属碰撞音效，要有明显瞬态",
    designType: "oneshot",
    durationSeconds: 1.4,
    sources: ["metal"],
    material: "steel",
    physicalBehavior: "被硬物短促敲击后自由衰减",
    useCase: "游戏交互反馈",
    style: "清脆、明亮",
    spatial: "近场，少量房间感",
    constraints: [
      { kind: "hard", text: "必须有清晰瞬态", source: "user" },
      { kind: "soft", text: "不要过长的尾音", source: "model" },
    ],
    assumptions: [
      { field: "material", value: "steel", reason: "用户只说了金属" },
    ],
  },
  targets: {
    fundamentalHz: 1800,
    pitchMotion: "falling",
    pitchRangeSemitones: 2,
    spectrum: { lowHz: 200, highHz: 12000, centroidStartHz: 4200, centroidEndHz: 1800 },
    noiseRatio: 0.25,
    inharmonicity: 0.62,
    attackMs: 2,
    decayMs: 650,
    sustainMs: 0,
    releaseMs: 120,
    peakDbfs: -6,
    distanceMeters: 1.5,
    space: { kind: "room", wetRatio: 0.15 },
    randomness: { kind: "seeded", seed: 7, timingJitterMs: 0.5, levelJitterDb: 1.5, pitchJitterSemitones: 0.2 },
  },
  layers: [
    {
      layerId: "impact-transient",
      name: "冲击瞬态",
      role: "碰撞瞬间的短促宽频能量",
      designNote: "短噪声脉冲激励所有模态",
      sourceType: "noise burst",
      timbre: "尖锐、宽频",
      spectrumHz: { lowHz: 800, highHz: 12000 },
      transientMs: { attackMs: 0.5, decayMs: 25 },
      amplitude: { peakDbfs: -3, envelope: "percussive" },
      time: { startSeconds: 0, durationSeconds: 0.06, loop: false },
      relations: [{ layerId: "metal-resonance", kind: "feeds" }],
      candidateModules: ["anae.noise-burst@0.1.0"],
      nodes: [
        {
          nodeId: "impact-burst",
          moduleId: "anae.noise-burst",
          moduleVersion: "0.1.0",
          parameters: { duration: 0.012 },
          envelopes: {},
        },
      ],
      sharedNodeIds: ["metal-mix"],
      support: "wired",
    },
    {
      layerId: "metal-resonance",
      name: "金属共振",
      role: "不同频率的非谐波模态共振",
      designNote: "一个共振节点负责主体金属音色",
      sourceType: "modal resonance",
      pitch: { fundamentalHz: 420, motion: "falling", rangeSemitones: 0 },
      timbre: "明亮、金属感",
      spectrumHz: { lowHz: 300, highHz: 9000 },
      transientMs: { attackMs: 1, decayMs: 700 },
      amplitude: { peakDbfs: -6, envelope: "percussive" },
      time: { startSeconds: 0, durationSeconds: 1.4, loop: false },
      relations: [{ layerId: "impact-transient", kind: "layers" }],
      candidateModules: ["anae.modal-resonator@0.1.0"],
      nodes: [
        {
          nodeId: "metal-low",
          moduleId: "anae.modal-resonator",
          moduleVersion: "0.1.0",
          parameters: { frequency: 420, decay: 0.5, gain: 0.7 },
          envelopes: {},
          label: "主体金属模态",
        },
      ],
      sharedNodeIds: ["metal-mix"],
      support: "wired",
    },
  ],
  sharedNodes: [
    {
      nodeId: "metal-mix",
      moduleId: "anae.gain",
      moduleVersion: "0.1.0",
      parameters: { gain: 0.6 },
      envelopes: {
        gain: [
          { timeSeconds: 0, value: 0.9 },
          { timeSeconds: 0.05, value: 0.6 },
          { timeSeconds: 1.2, value: 0 },
        ],
      },
      label: "金属总线",
    },
  ],
  connections: [
    {
      connectionId: "wire-burst-low",
      from: { nodeId: "impact-burst", portId: "audioOut" },
      to: { nodeId: "metal-low", portId: "audioIn" },
    },
    {
      connectionId: "wire-low-mix",
      from: { nodeId: "metal-low", portId: "audioOut" },
      to: { nodeId: "metal-mix", portId: "audioIn" },
    },
  ],
  output: { nodeId: "metal-mix", portId: "audioOut" },
  timeline: [
    { stageId: "strike", label: "敲击瞬间", startSeconds: 0, endSeconds: 0.06, layerIds: ["impact-transient"] },
    { stageId: "ring", label: "金属余响", startSeconds: 0.06, endSeconds: 1.4, layerIds: ["metal-resonance"] },
  ],
  controls: [],
  constraints: {
    hard: ["必须有清晰瞬态"],
    soft: ["不要过长的尾音"],
  },
  procedural: null,
  support: support([
    { feature: "deterministicSeed", reason: "噪声模块的种子由工程决定，计划只能描述期望的随机幅度。" },
  ]),
  diagnostics: [],
  mapping: {
    checkedAt: "2026-12-14T09:30:05Z",
    graphRevision: 4,
    draftId: "draft-0123456789abcdef",
    layers: [
      {
        layerId: "impact-transient",
        status: "implemented",
        nodeIds: ["impact-burst"],
        connectionIds: ["wire-burst-low"],
        parameterTargets: [
          { nodeId: "impact-burst", parameterId: "duration", plannedValue: 0.012, actualValue: 0.012, status: "matched" },
        ],
        outputPath: true,
        missingNodeIds: [],
        missingConnectionIds: [],
        reason: "",
      },
      {
        layerId: "metal-resonance",
        status: "implemented",
        nodeIds: ["metal-low"],
        connectionIds: ["wire-burst-low", "wire-low-mix"],
        parameterTargets: [
          { nodeId: "metal-low", parameterId: "frequency", plannedValue: 420, actualValue: 420, status: "matched" },
          { nodeId: "metal-low", parameterId: "decay", plannedValue: 0.5, actualValue: 0.5, status: "matched" },
          { nodeId: "metal-low", parameterId: "gain", plannedValue: 0.7, actualValue: 0.7, status: "matched" },
        ],
        outputPath: true,
        missingNodeIds: [],
        missingConnectionIds: [],
        reason: "",
      },
    ],
    shared: { nodeIds: ["metal-mix"], status: "implemented" },
    controls: [],
    summary: { implemented: 2, partial: 0, missing: 0, unsupported: 0, total: 2 },
    unmappedNodeIds: [],
  },
};

/**
 * Procedural engine: two layers (base rumble + mechanical content) mixed into a
 * shared bus, with external controls, states/transitions/events and a seeded
 * random policy. `previewSeconds` is the offline preview window, not the
 * runtime duration.
 */
export const SOUND_PLAN_ENGINE: SoundPlan = {
  schemaVersion: "1.0",
  planId: "plan-fedcba9876543210",
  planRevision: 2,
  createdAt: "2026-12-14T10:05:00Z",
  status: "validated",
  project: {
    sessionId: "session-engine",
    graphId: "graph-engine",
    fileName: "engine-loop.soundgraph",
  },
  conversationId: "conv-engine-01",
  requestId: "req-fedcba9876543210",
  taskId: "draft-task-fedcba9876543210",
  runId: null,
  baseGraphRevision: 6,
  baseDefinitionRevision: 1,
  draftId: "draft-fedcba9876543210",
  appliedRevision: null,
  appliedAt: null,
  model: {
    model: "plan-model",
    provider: "scripted",
    route: "route",
    latencyMs: 640,
    usage: { inputTokens: 1200, outputTokens: 520, totalTokens: 1720 },
  },
  intent: {
    summary: "可随转速与负载变化的发动机程序化声音",
    requestText: "做一个能随转速和负载变化的发动机持续声音",
    designType: "procedural",
    sources: ["engine"],
    material: "metal",
    physicalBehavior: "转速升高时基频与机械摩擦声同步上升",
    useCase: "载具交互",
    style: "机械、厚重",
    spatial: "近场，少量空间感",
    constraints: [
      { kind: "hard", text: "必须随转速连续变化", source: "user" },
    ],
    assumptions: [
      { field: "unit", value: "rpm", reason: "用户没有说明控制单位，按转速处理" },
    ],
  },
  targets: {
    fundamentalHz: 55,
    pitchMotion: "rising",
    pitchRangeSemitones: 24,
    spectrum: { lowHz: 30, highHz: 6000, centroidStartHz: 180, centroidEndHz: 420 },
    noiseRatio: 0.15,
    inharmonicity: 0.2,
    peakDbfs: -8,
    distanceMeters: 3,
    space: { kind: "hall", wetRatio: 0.3 },
  },
  layers: [
    {
      layerId: "engine-base",
      name: "发动机基频",
      role: "随转速变化的基础轰鸣",
      designNote: "正弦基频加带通塑形，包络跟随转速",
      sourceType: "oscillator",
      pitch: { fundamentalHz: 55, motion: "rising", rangeSemitones: 24 },
      timbre: "低频、厚重",
      spectrumHz: { lowHz: 30, highHz: 600 },
      amplitude: { peakDbfs: -10, envelope: "sustained" },
      relations: [{ layerId: "mechanical", kind: "modulates" }],
      candidateModules: ["anae.sine@0.1.0", "anae.bandpass@0.1.0"],
      nodes: [
        {
          nodeId: "base-osc",
          moduleId: "anae.sine",
          moduleVersion: "0.1.0",
          parameters: { frequency: 55 },
          envelopes: {
            frequency: [
              { timeSeconds: 0, value: 48 },
              { timeSeconds: 1.5, value: 72 },
            ],
          },
          label: "基频振荡器",
        },
        {
          nodeId: "base-band",
          moduleId: "anae.bandpass",
          moduleVersion: "0.1.0",
          parameters: { frequency: 180, q: 1.1 },
          envelopes: {},
        },
      ],
      sharedNodeIds: ["engine-mix"],
      support: "wired",
    },
    {
      layerId: "mechanical",
      name: "机械摩擦",
      role: "高频机械摩擦与共振细节",
      designNote: "第二个正弦与模态共振叠加出机械质感",
      sourceType: "modal resonance",
      pitch: { fundamentalHz: 320, motion: "rising", rangeSemitones: 12 },
      timbre: "金属摩擦",
      spectrumHz: { lowHz: 250, highHz: 4800 },
      amplitude: { peakDbfs: -14, envelope: "sustained" },
      relations: [{ layerId: "engine-base", kind: "shares-bus" }],
      candidateModules: ["anae.sine@0.1.0", "anae.modal-resonator@0.1.0"],
      nodes: [
        {
          nodeId: "mech-osc",
          moduleId: "anae.sine",
          moduleVersion: "0.1.0",
          parameters: { frequency: 320 },
          envelopes: {},
        },
        {
          nodeId: "mech-modal",
          moduleId: "anae.modal-resonator",
          moduleVersion: "0.1.0",
          parameters: { frequency: 760, decay: 0.6, gain: 0.35 },
          envelopes: {},
          label: "摩擦共振",
        },
      ],
      sharedNodeIds: ["engine-mix"],
      support: "wired",
    },
  ],
  sharedNodes: [
    {
      nodeId: "engine-mix",
      moduleId: "anae.mixer",
      moduleVersion: "0.1.0",
      parameters: { inputs: 2 },
      envelopes: {},
      label: "引擎总线",
    },
  ],
  connections: [
    {
      connectionId: "wire-base-band",
      from: { nodeId: "base-osc", portId: "audioOut" },
      to: { nodeId: "base-band", portId: "audioIn" },
    },
    {
      connectionId: "wire-mech-modal",
      from: { nodeId: "mech-osc", portId: "audioOut" },
      to: { nodeId: "mech-modal", portId: "audioIn" },
    },
    {
      connectionId: "wire-base-mix",
      from: { nodeId: "base-band", portId: "audioOut" },
      to: { nodeId: "engine-mix", portId: "in1" },
    },
    {
      connectionId: "wire-mech-mix",
      from: { nodeId: "mech-modal", portId: "audioOut" },
      to: { nodeId: "engine-mix", portId: "in2" },
    },
  ],
  output: { nodeId: "engine-mix", portId: "audioOut" },
  timeline: [
    { stageId: "ignition", label: "点火", startSeconds: 0, endSeconds: 0.8, layerIds: ["engine-base", "mechanical"] },
    { stageId: "cruise", label: "稳定巡航", startSeconds: 0.8, endSeconds: 3, layerIds: ["engine-base"] },
  ],
  controls: [
    {
      controlId: "rpm",
      label: "转速",
      kind: "continuous",
      unit: "rpm",
      minimum: 700,
      maximum: 7000,
      default: 900,
      smoothingMs: 120,
      mappingText: "基频 30–220 Hz 随转速线性上升",
      affectsLayerIds: ["engine-base", "mechanical"],
      support: "unsupported",
      supportReason: "受限操作集没有外部参数绑定；该控制只作为设计目标保留。",
    },
    {
      controlId: "load",
      label: "负载",
      kind: "continuous",
      unit: "percent",
      minimum: 0,
      maximum: 100,
      default: 25,
      smoothingMs: 200,
      mappingText: "负载提高机械摩擦比例与亮度",
      affectsLayerIds: ["mechanical"],
      support: "unsupported",
      supportReason: "受限操作集没有外部参数绑定；该控制只作为设计目标保留。",
    },
  ],
  constraints: {
    hard: ["必须随转速连续变化"],
    soft: ["不要出现过强的房间染色"],
  },
  procedural: {
    continuous: true,
    previewSeconds: 5,
    previewConditions: [
      { controlId: "rpm", value: 3000 },
      { controlId: "load", value: 40 },
    ],
    states: [
      { stateId: "idle", label: "怠速" },
      { stateId: "cruise", label: "巡航" },
      { stateId: "accel", label: "加速" },
    ],
    transitions: [
      { from: "idle", to: "accel", seconds: 0.8 },
      { from: "accel", to: "cruise", seconds: 1.2 },
      { from: "cruise", to: "idle", seconds: 0.6 },
    ],
    events: [
      { eventId: "load-step", label: "负载突增", controlId: "load", description: "脚步或坡道导致的负载跳变" },
      { eventId: "rev-up", label: "拉高转速", controlId: "rpm", description: "驾驶员加大油门" },
    ],
    random: { kind: "seeded", seed: 11, timingJitterMs: 4, levelJitterDb: 0.8 },
  },
  support: support([
    { feature: "externalContinuousControls", reason: "受限操作集没有公开参数绑定；RPM/Throttle/Speed 等外部量无法写入工程。" },
    { feature: "stateTransitions", reason: "SoundGraph 没有状态机；状态与转换只在计划里描述。" },
    { feature: "externalEvents", reason: "没有 Step/碰撞等外部事件入口；只能使用工程内 event-source 定时触发。" },
    { feature: "deterministicSeed", reason: "噪声模块的种子由工程决定，计划只能描述期望的随机幅度。" },
  ]),
  diagnostics: [],
  mapping: {
    checkedAt: "2026-12-14T10:05:03Z",
    graphRevision: 7,
    draftId: "draft-fedcba9876543210",
    layers: [
      {
        layerId: "engine-base",
        status: "implemented",
        nodeIds: ["base-band", "base-osc"],
        connectionIds: ["wire-base-band", "wire-base-mix"],
        parameterTargets: [
          { nodeId: "base-osc", parameterId: "frequency", plannedValue: 55, actualValue: 55, status: "matched" },
          { nodeId: "base-osc", parameterId: "frequency", plannedValue: "envelope", actualValue: "envelope", status: "matched" },
          { nodeId: "base-band", parameterId: "frequency", plannedValue: 180, actualValue: 180, status: "matched" },
          { nodeId: "base-band", parameterId: "q", plannedValue: 1.1, actualValue: 1.1, status: "matched" },
        ],
        outputPath: true,
        missingNodeIds: [],
        missingConnectionIds: [],
        reason: "",
      },
      {
        layerId: "mechanical",
        status: "implemented",
        nodeIds: ["mech-modal", "mech-osc"],
        connectionIds: ["wire-mech-modal", "wire-mech-mix"],
        parameterTargets: [
          { nodeId: "mech-osc", parameterId: "frequency", plannedValue: 320, actualValue: 320, status: "matched" },
          { nodeId: "mech-modal", parameterId: "frequency", plannedValue: 760, actualValue: 760, status: "matched" },
          { nodeId: "mech-modal", parameterId: "decay", plannedValue: 0.6, actualValue: 0.6, status: "matched" },
          { nodeId: "mech-modal", parameterId: "gain", plannedValue: 0.35, actualValue: 0.35, status: "matched" },
        ],
        outputPath: true,
        missingNodeIds: [],
        missingConnectionIds: [],
        reason: "",
      },
    ],
    shared: { nodeIds: ["engine-mix"], status: "implemented" },
    controls: [
      {
        controlId: "rpm",
        layerIds: ["engine-base", "mechanical"],
        status: "unsupported",
        wiredNodeIds: [],
        reason: "当前受限操作集没有外部参数/事件绑定，工程内没有对应映射。",
      },
      {
        controlId: "load",
        layerIds: ["mechanical"],
        status: "unsupported",
        wiredNodeIds: [],
        reason: "当前受限操作集没有外部参数/事件绑定，工程内没有对应映射。",
      },
    ],
    summary: { implemented: 2, partial: 0, missing: 0, unsupported: 0, total: 2 },
    unmappedNodeIds: [],
  },
};
