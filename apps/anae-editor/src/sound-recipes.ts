import type {
  Connection, Envelope, EnvelopePoint, GraphOperation, Id, NodeInstance, Result, SoundGraph,
} from "../../../packages/contracts/src/index.ts";
import type { AgentToolCall } from "../../../packages/agent-tools/src/index.ts";

/**
 * M4-15: a small trusted catalog of sound recipes. The model only chooses a
 * recipe id and a few numbers; this module validates those numbers and turns
 * them into a full graph, which the editor then builds through the public SDK.
 * No public schema, tool or event shape changes: the request arrives as a
 * normal `add-node` whose module id sits in the reserved `anae.recipe.` space.
 */

export const recipeModulePrefix = "anae.recipe.";
export const recipeModuleVersion = "0.1.0";

export interface RecipeParameterSpec {
  readonly id: string;
  readonly description: string;
  readonly unit: string;
  readonly minimum: number;
  readonly maximum: number;
  readonly default: number;
}

export interface SoundRecipe {
  readonly id: string;
  readonly moduleId: string;
  readonly name: string;
  readonly summary: string;
  readonly parameters: readonly RecipeParameterSpec[];
}

export interface RecipeRequest {
  readonly recipe: SoundRecipe;
  readonly parameters: Record<string, number>;
  readonly providedParameters: readonly string[];
  /** Values that were outside the allowed range and clamped, in plain words. */
  readonly notes: readonly string[];
}

export interface RecipeDraftInfo {
  readonly id: string;
  readonly name: string;
  readonly mode: "create" | "update";
  readonly parameters: Readonly<Record<string, number>>;
  readonly notes: readonly string[];
}

const forge: SoundRecipe = {
  id: "forge",
  moduleId: `${recipeModulePrefix}forge`,
  name: "打铁",
  summary: "一次短击，随后是金属余响；余响长度可调。",
  parameters: [
    { id: "ringSeconds", description: "金属余响长度", unit: "s", minimum: 0.2, maximum: 1.1, default: 0.7 },
  ],
};

const shield: SoundRecipe = {
  id: "shield",
  moduleId: `${recipeModulePrefix}shield`,
  name: "护盾展开",
  summary: "音高与亮度一起展开，随后由独立的持续层接住；展开时长可调。",
  parameters: [
    { id: "expandSeconds", description: "展开时长", unit: "s", minimum: 0.3, maximum: 1.2, default: 0.45 },
    { id: "sustainLevel", description: "持续层电平", unit: "linear", minimum: 0.02, maximum: 0.12, default: 0.06 },
  ],
};

export const soundRecipes: readonly SoundRecipe[] = [forge, shield];

export function recipeFromModuleId(moduleId: string): SoundRecipe | undefined {
  return soundRecipes.find(recipe => recipe.moduleId === moduleId);
}

export function recipeById(id: string): SoundRecipe | undefined {
  return soundRecipes.find(recipe => recipe.id === id);
}

function failure(code: "INVALID_GRAPH" | "UNSUPPORTED_CAPABILITY", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

/**
 * Read one tool call as a recipe request. Returns null when the call is not a
 * recipe at all, so the normal draft path stays in charge of everything else.
 */
export function parseRecipeRequest(tool: AgentToolCall): Result<RecipeRequest> | null {
  if (tool.tool !== "add-node") return null;
  const recipe = recipeFromModuleId(tool.moduleId);
  if (recipe === undefined) return null;
  if (tool.moduleVersion !== recipeModuleVersion) {
    return failure("INVALID_GRAPH", `配方 ${recipe.name} 不支持版本 ${tool.moduleVersion}。`);
  }
  const given = tool.parameters ?? {};
  const parameters: Record<string, number> = Object.fromEntries(recipe.parameters.map(spec => [spec.id, spec.default]));
  const notes: string[] = [];
  for (const [key, value] of Object.entries(given)) {
    const spec = recipe.parameters.find(item => item.id === key);
    if (spec === undefined) {
      return failure("INVALID_GRAPH", `配方 ${recipe.name} 没有参数 ${key}；可用参数：${recipe.parameters.map(item => item.id).join("、")}。`);
    }
    if (!Number.isFinite(value)) return failure("INVALID_GRAPH", `配方参数 ${key} 不是有效数字。`);
    if (value < spec.minimum || value > spec.maximum) {
      const clamped = Math.min(spec.maximum, Math.max(spec.minimum, value));
      notes.push(`${key} ${value} 超出 ${spec.minimum}–${spec.maximum}，按 ${clamped} 处理`);
      parameters[key] = clamped;
    } else {
      parameters[key] = value;
    }
  }
  return { ok: true, value: { recipe, parameters, providedParameters: Object.keys(given), notes } };
}

function envelope(points: readonly EnvelopePoint[]): Envelope {
  const [first, ...rest] = points;
  if (first === undefined) throw new Error("An envelope needs a point.");
  return [first, ...rest];
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** The expansion curves of the shield recipe, all driven by one duration. */
export function shieldExpansion(expandSeconds: number): {
  readonly pitch: Envelope;
  readonly riseLevel: Envelope;
  readonly brightness: Envelope;
  readonly brightLevel: Envelope;
} {
  const end = round(expandSeconds);
  return {
    pitch: envelope([
      { timeSeconds: 0, value: 150 },
      { timeSeconds: round(end * 0.36), value: 300 },
      { timeSeconds: end, value: 640 },
    ]),
    riseLevel: envelope([
      { timeSeconds: 0, value: 0 },
      { timeSeconds: round(end * 0.13), value: 0.16 },
      { timeSeconds: round(end * 0.84), value: 0.22 },
      { timeSeconds: end, value: 0 },
    ]),
    brightness: envelope([
      { timeSeconds: 0, value: 520 },
      { timeSeconds: end, value: 3200 },
    ]),
    brightLevel: envelope([
      { timeSeconds: 0, value: 0 },
      { timeSeconds: round(end * 0.18), value: 0.14 },
      { timeSeconds: round(end * 0.87), value: 0.13 },
      { timeSeconds: end, value: 0 },
    ]),
  };
}

/** The independent sustained layer: it never follows the expansion duration. */
export function shieldSustain(sustainLevel: number): Envelope {
  const level = round(sustainLevel, 4);
  return envelope([
    { timeSeconds: 0, value: level },
    { timeSeconds: 1.75, value: level },
    { timeSeconds: 1.9, value: 0 },
  ]);
}

/** Nodes the recipe adds, in graph order. */
export function recipeNodes(recipe: SoundRecipe, parameters: Readonly<Record<string, number>>, layerId: Id): NodeInstance[] {
  const node = (
    id: Id, moduleId: Id, values: Record<Id, number>, envelopes?: Record<Id, Envelope>,
  ): NodeInstance => ({
    id, moduleId, moduleVersion: "0.1.0", layerId, parameters: values,
    ...(envelopes === undefined ? {} : { envelopes }),
  });
  if (recipe.id === forge.id) {
    return [
      node("forge-strike", "anae.noise-burst", { duration: 0.012 }),
      node("forge-click", "anae.highpass", { frequency: 1200, resonance: 0 }),
      node("forge-click-gain", "anae.gain", { gain: 0.55 }),
      node("forge-metal", "anae.modal-resonator", { frequency: 830, decay: round(parameters.ringSeconds ?? 0.7), gain: 0.9 }),
      node("forge-ring-gain", "anae.gain", { gain: 0.9 }),
      node("forge-mix", "anae.mixer", { inputs: 2 }),
    ];
  }
  const expand = parameters.expandSeconds ?? 0.45;
  const curves = shieldExpansion(expand);
  return [
    node("shield-rise", "anae.fm", { frequency: 150, ratio: 2.4, depth: 1.8 }, { frequency: curves.pitch }),
    node("shield-rise-gain", "anae.gain", { gain: 0 }, { gain: curves.riseLevel }),
    node("shield-bright", "anae.white-noise", {}),
    node("shield-band", "anae.bandpass", { frequency: 520, q: 0.6 }, { frequency: curves.brightness }),
    node("shield-band-gain", "anae.gain", { gain: 0 }, { gain: curves.brightLevel }),
    node("shield-hold", "anae.fm", { frequency: 88, ratio: 1.5, depth: 0.5 }),
    node("shield-motion", "anae.lfo", { rate: 2.6, depth: 0.22 }),
    node("shield-hold-gain", "anae.gain", { gain: 0.06 }, { gain: shieldSustain(parameters.sustainLevel ?? 0.06) }),
    node("shield-mix", "anae.mixer", { inputs: 3 }),
  ];
}

/** Wires and output endpoint for a recipe. The mixer is always the output. */
export function recipeConnections(recipe: SoundRecipe): { readonly connections: Connection[]; readonly output: { nodeId: Id; portId: Id } } {
  const wire = (id: string, from: Id, fromPort: Id, to: Id, toPort: Id): Connection => ({
    id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
  });
  if (recipe.id === forge.id) {
    return {
      connections: [
        wire("forge-strike-click", "forge-strike", "audioOut", "forge-click", "audioIn"),
        wire("forge-click-level", "forge-click", "audioOut", "forge-click-gain", "audioIn"),
        wire("forge-click-mix", "forge-click-gain", "audioOut", "forge-mix", "in1"),
        wire("forge-strike-metal", "forge-strike", "audioOut", "forge-metal", "audioIn"),
        wire("forge-metal-level", "forge-metal", "audioOut", "forge-ring-gain", "audioIn"),
        wire("forge-ring-mix", "forge-ring-gain", "audioOut", "forge-mix", "in2"),
      ],
      output: { nodeId: "forge-mix", portId: "audioOut" },
    };
  }
  return {
    connections: [
      wire("shield-rise-level", "shield-rise", "audioOut", "shield-rise-gain", "audioIn"),
      wire("shield-rise-mix", "shield-rise-gain", "audioOut", "shield-mix", "in1"),
      wire("shield-bright-band", "shield-bright", "audioOut", "shield-band", "audioIn"),
      wire("shield-band-level", "shield-band", "audioOut", "shield-band-gain", "audioIn"),
      wire("shield-bright-mix", "shield-band-gain", "audioOut", "shield-mix", "in2"),
      wire("shield-hold-level", "shield-hold", "audioOut", "shield-hold-gain", "audioIn"),
      wire("shield-motion-level", "shield-motion", "controlOut", "shield-hold-gain", "modulationIn"),
      wire("shield-hold-mix", "shield-hold-gain", "audioOut", "shield-mix", "in3"),
    ],
    output: { nodeId: "shield-mix", portId: "audioOut" },
  };
}

/** True when every node of the recipe is present with the expected module. */
export function recipePresent(graph: SoundGraph, recipe: SoundRecipe): boolean {
  return recipeNodes(recipe, {}, "main").every(expected => {
    const found = graph.nodes.find(node => node.id === expected.id);
    return found?.moduleId === expected.moduleId && found.moduleVersion === expected.moduleVersion;
  });
}

/** Advertise only recipe requests the current editor can turn into a draft. */
export function recipeCatalogFor(graph: SoundGraph) {
  // A recipe the graph already carries can be adjusted; one whose node ids are
  // still free can be appended to the existing project. Anything else would
  // collide, so it is left out of the catalog.
  const candidates = soundRecipes.filter(recipe => {
    if (recipePresent(graph, recipe)) return true;
    return recipeNodes(recipe, {}, "main").every(expected => graph.nodes.every(node => node.id !== expected.id));
  });
  return candidates.map(recipe => ({
    id: recipe.moduleId, version: recipeModuleVersion, inputs: [], outputs: [],
    parameters: recipe.parameters.map(({ id, unit, minimum, maximum, default: initial }) =>
      ({ id, unit, minimum, maximum, default: initial })),
  }));
}

/** Which known recipe the graph already carries, and its current parameters. */
export function detectRecipe(graph: SoundGraph): { readonly recipe: SoundRecipe; readonly parameters: Record<string, number> } | null {
  for (const recipe of soundRecipes) {
    if (!recipePresent(graph, recipe)) continue;
    if (recipe.id === forge.id) {
      const metal = graph.nodes.find(node => node.id === "forge-metal");
      const decay = metal?.parameters.decay;
      return { recipe, parameters: { ringSeconds: typeof decay === "number" ? decay : recipe.parameters[0]!.default } };
    }
    const rise = graph.nodes.find(node => node.id === "shield-rise");
    const holdGain = graph.nodes.find(node => node.id === "shield-hold-gain");
    const pitch = rise?.envelopes?.frequency;
    const sustain = holdGain?.envelopes?.gain;
    return {
      recipe,
      parameters: {
        expandSeconds: pitch?.[pitch.length - 1]?.timeSeconds ?? 0.45,
        sustainLevel: sustain?.[0]?.value ?? 0.06,
      },
    };
  }
  return null;
}

/**
 * Operations that move an applied recipe to the requested parameters. Only the
 * nodes owned by the recipe are touched, so a locked or hand-tuned sustained
 * layer keeps its nodes, parameters and wires.
 */
export function recipeUpdateOperations(
  graph: SoundGraph, request: RecipeRequest,
): { readonly operations: GraphOperation[]; readonly changed: readonly string[] } {
  const recipe = request.recipe;
  const current = detectRecipe(graph);
  if (current === null || current.recipe.id !== recipe.id) return { operations: [], changed: [] };
  const operations: GraphOperation[] = [];
  const changed: string[] = [];
  if (recipe.id === forge.id) {
    if (!request.providedParameters.includes("ringSeconds")) return { operations, changed };
    const next = round(request.parameters.ringSeconds ?? 0.7);
    const metal = graph.nodes.find(node => node.id === "forge-metal");
    if (metal !== undefined && metal.parameters.decay !== next) {
      operations.push({ type: "parameter.set", nodeId: "forge-metal", parameterId: "decay", value: next });
      changed.push(`forge-metal.decay ${metal.parameters.decay} → ${next}`);
    }
    return { operations, changed };
  }
  const expand = request.parameters.expandSeconds ?? 0.45;
  const curves = shieldExpansion(expand);
  const sustain = shieldSustain(request.parameters.sustainLevel ?? 0.06);
  const targets: Array<{ nodeId: Id; parameterId: Id; points: Envelope; label: string }> = [
    { nodeId: "shield-rise", parameterId: "frequency", points: curves.pitch, label: "音高" },
    { nodeId: "shield-rise-gain", parameterId: "gain", points: curves.riseLevel, label: "展开音量" },
    { nodeId: "shield-band", parameterId: "frequency", points: curves.brightness, label: "亮度" },
    { nodeId: "shield-band-gain", parameterId: "gain", points: curves.brightLevel, label: "亮度音量" },
  ];
  for (const target of targets) {
    if (!request.providedParameters.includes("expandSeconds")) break;
    const node = graph.nodes.find(item => item.id === target.nodeId);
    if (node === undefined) continue;
    if (JSON.stringify(node.envelopes?.[target.parameterId]) === JSON.stringify(target.points)) continue;
    operations.push({ type: "envelope.set", nodeId: target.nodeId, parameterId: target.parameterId, points: target.points });
    changed.push(`${target.nodeId}.${target.parameterId}（${target.label}）`);
  }
  // The sustained layer only follows its own level parameter; the expansion
  // duration never rewrites it.
  const holdGain = graph.nodes.find(node => node.id === "shield-hold-gain");
  if (request.providedParameters.includes("sustainLevel") && holdGain !== undefined
    && JSON.stringify(holdGain.envelopes?.gain) !== JSON.stringify(sustain)) {
    operations.push({ type: "envelope.set", nodeId: "shield-hold-gain", parameterId: "gain", points: sustain });
    changed.push("shield-hold-gain.gain（持续层电平）");
  }
  return { operations, changed };
}

/** Plain-language line for the conversation and the draft summary. */
export function recipeDescription(info: RecipeDraftInfo): string {
  const parts = Object.entries(info.parameters).map(([key, value]) => `${key} ${value}`);
  return `配方 ${info.name}（${parts.join("，")}）`;
}
