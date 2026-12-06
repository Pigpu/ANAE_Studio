import type {
  Connection, ContractError, Endpoint, GraphOperation, Id, NodeDefinition, NodeInstance, Result, SoundGraph, Version,
} from "../../../packages/contracts/src/index.ts";
import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { createPreviewEngine } from "../../../packages/sdk/src/index.ts";
import { effectiveInputPorts } from "../../../packages/soundgraph/src/index.ts";
import { parseProposal, parseToolCalls, type AgentToolCall } from "../../../packages/agent-tools/src/index.ts";
import {
  detectRecipe, parseRecipeRequest, recipeConnections, recipeDescription, recipeLayerGroups, recipeNodes, recipePresent,
  recipeUpdateOperations, type RecipeDraftInfo, type RecipeRequest,
} from "./sound-recipes.ts";

/**
 * Local draft path for M4-02: a provider proposal is validated against the
 * explicit tool whitelist and the public SDK module catalog, then applied to a
 * copy. The source engine is only read, never written.
 */

export interface DraftEngine {
  readGraph(graphId: Id): Promise<Result<SoundGraph>>;
  listModules(): Promise<Result<readonly NodeDefinition[]>>;
  describeModule(id: Id, version: Version): Promise<Result<NodeDefinition>>;
}

/** Shared with the backend adapter; kept as an alias for existing imports. */
export type DraftToolCall = AgentToolCall;

export interface DraftResult {
  readonly source: SoundGraph;
  readonly draft: SoundGraph;
  readonly operations: readonly GraphOperation[];
  readonly calls: readonly DraftToolCall[];
  readonly summary: string;
  /** Set when the draft came from a known sound recipe. */
  readonly recipe?: RecipeDraftInfo;
  /** Per-layer outcome of the staged build, in the order the layers ran. */
  readonly layers?: readonly DraftLayerResult[];
}

export const DRAFT_INSTRUCTION = "在输出前加一个增益，把音量调低";

/** Give the model one more chance to plan a patch that leaves occupied endpoints intact. */
export function repairDraftInstruction(instruction: string, error: ContractError): string | null {
  if (error.code === "INVALID_SCHEMA" && (
    error.message === "proposal must be an object with a tools array"
    || error.message === "Assistant content is not a JSON proposal."
  )) {
    return `${instruction}\n\nThe previous reply did not contain a valid proposal. Return one JSON object with a non-empty tools array using the listed tool fields. Do not include any other text.`;
  }
  // M4-08e: any rejection that names the failing call is handed back verbatim,
  // together with the rule that broke, so one more attempt can correct it. A
  // permission or transport failure is not something the model can fix.
  const repairable = error.code === "INVALID_GRAPH" || error.code === "NOT_FOUND" || error.code === "UNKNOWN_MODULE";
  if (!repairable || !/^calls\[\d+\]/.test(error.message)) return null;
  return [
    `${instruction}\n\nThe host rejected the previous proposal; the project is unchanged.`,
    `Rejected call: ${error.message}.`,
    "Fix exactly that call and reply with the complete proposal again. Rules:",
    "- add-node.parameters: only ids listed for that module in graph.catalog, inside the listed range.",
    "- connect: from.portId must be a declared output of that node, to.portId a declared input of the target node; a control output only feeds a control input.",
    "- One connection per audio input; an output may fan out.",
    "- Only reference node ids you added earlier in the same reply, or graph.output.nodeId. Do not reference a node you planned but did not add.",
    "- For a new sound, connect the new branches to a newly added mixer and select that chain as the output.",
    "Keep all existing nodes and wires; end the chain at a single output.",
  ].join("\n");
}

export interface DraftBaseline {
  readonly graphId: string;
  readonly revision: number;
}

/** Why a pending draft can no longer be applied, or null when it still can. */
export function draftStaleReason(current: DraftBaseline, baseline: DraftBaseline): string | null {
  if (current.graphId !== baseline.graphId) {
    return `工程已切换（${baseline.graphId} → ${current.graphId}），草稿已丢弃。`;
  }
  if (current.revision !== baseline.revision) {
    return `工程已修改（修订 ${baseline.revision} → ${current.revision}），请重新生成草稿。`;
  }
  return null;
}

function failure(code: "INVALID_GRAPH" | "UNKNOWN_MODULE" | "NOT_FOUND" | "LOCKED_SCOPE" | "UNSUPPORTED_CAPABILITY", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function layerOf(graph: SoundGraph, nodeId: Id | undefined): Id {
  const node = graph.nodes.find(item => item.id === nodeId);
  return node?.layerId ?? graph.layers[0]?.id ?? "main";
}

function layerLocked(graph: SoundGraph, layerId: Id): boolean {
  return graph.layers.some(layer => layer.id === layerId && layer.locked);
}

/**
 * The mock model. It understands exactly one sentence and derives the insertion
 * point from the current output, the same information a real model would get.
 */
export function mockToolCallsFor(instruction: string, graph: SoundGraph): Result<readonly DraftToolCall[]> {
  const normalized = instruction.trim();
  if (normalized !== DRAFT_INSTRUCTION && normalized !== "add a gain before the output and lower the volume") {
    return failure("UNSUPPORTED_CAPABILITY", `模拟模型只认识「${DRAFT_INSTRUCTION}」。`);
  }
  if (graph.output === null) return failure("INVALID_GRAPH", "工程没有输出，无法在输出前插入增益。");
  const output = graph.output;
  const layerId = layerOf(graph, output.nodeId);
  return {
    ok: true,
    value: [
      {
        tool: "add-node", nodeId: "agent-gain", moduleId: "anae.gain", moduleVersion: "0.1.0",
        layerId, parameters: { gain: 0.25 },
      },
      {
        tool: "connect", connectionId: `${output.nodeId}-agent-gain`,
        from: { nodeId: output.nodeId, portId: output.portId },
        to: { nodeId: "agent-gain", portId: "audioIn" },
      },
      { tool: "set-output", output: { nodeId: "agent-gain", portId: "audioOut" } },
    ],
  };
}

function moduleFor(modules: readonly NodeDefinition[], id: Id, version: Version): NodeDefinition | undefined {
  return modules.find(item => item.id === id && item.version === version);
}

function buildNode(
  call: Extract<DraftToolCall, { tool: "add-node" }>, path: string, graph: SoundGraph,
  modules: readonly NodeDefinition[], description: NodeDefinition,
): Result<NodeInstance> {
  const parameters: Record<Id, number> = Object.fromEntries(
    description.parameters.map(parameter => [parameter.id, parameter.default]),
  );
  for (const [key, value] of Object.entries(call.parameters ?? {})) {
    const declared = description.parameters.find(parameter => parameter.id === key);
    if (declared === undefined) {
      // The repair request quotes this message, so the valid names travel with it.
      const available = description.parameters.map(parameter => parameter.id).join(", ");
      return failure("INVALID_GRAPH", `${path}.parameters.${key} is not declared by ${description.id}@${description.version} (declared: ${available})`);
    }
    if (!Number.isFinite(value) || value < declared.minimum || value > declared.maximum) {
      return failure("INVALID_GRAPH", `${path}.parameters.${key} is outside ${declared.minimum}..${declared.maximum}`);
    }
    parameters[key] = value;
  }
  const layerId = call.layerId ?? layerOf(graph, graph.output?.nodeId);
  if (layerLocked(graph, layerId)) {
    return failure("LOCKED_SCOPE", `${path}.layerId ${layerId} is locked`);
  }
  if (modules.every(item => !(item.id === description.id && item.version === description.version))) {
    return failure("UNKNOWN_MODULE", `${path}.moduleId ${description.id}@${description.version} is not registered`);
  }
  return {
    ok: true,
    value: { id: call.nodeId, moduleId: call.moduleId, moduleVersion: call.moduleVersion, layerId, parameters },
  };
}

function resolvePorts(
  node: NodeInstance, modules: readonly NodeDefinition[],
): Result<{ inputs: readonly { id: Id; kind: string }[]; outputs: readonly { id: Id; kind: string }[] }> {
  const description = moduleFor(modules, node.moduleId, node.moduleVersion);
  if (description === undefined) {
    return failure("UNKNOWN_MODULE", `Module ${node.moduleId}@${node.moduleVersion} is not registered`);
  }
  const inputs = effectiveInputPorts(node, description);
  if (!inputs.ok) return inputs;
  return { ok: true, value: { inputs: inputs.value, outputs: description.outputs } };
}

export interface DraftStage {
  readonly id: Id;
  readonly name: string;
  readonly operations: readonly GraphOperation[];
}

export interface DraftLayerResult {
  readonly id: Id;
  readonly name: string;
  readonly ok: boolean;
  readonly nodeIds: readonly Id[];
  readonly operationCount: number;
  readonly error?: string;
}

/**
 * Apply validated operation batches to a copy of the source graph one stage at
 * a time. The copy goes through the public SDK engine entry
 * (`createPreviewEngine.apply`), so the editor's own engine is only ever read,
 * never written, and a failure names the stage that broke.
 */
async function applyStagesToCopy(
  source: SoundGraph, modules: readonly NodeDefinition[], graphId: Id, stages: readonly DraftStage[],
): Promise<Result<{ draft: SoundGraph; layers: DraftLayerResult[] }>> {
  const draftCore = createAnaeCore(
    JSON.parse(JSON.stringify(source)) as SoundGraph,
    modules,
    { allowNodeLock: true, allowLayerLock: true },
  );
  if (!draftCore.ok) return draftCore;
  const draftEngine = createPreviewEngine(draftCore.value, {
    async startPreview() {
      return {
        ok: true,
        value: { stop() { /* drafts are not previewed through this engine */ }, finished: Promise.resolve({ ok: true, value: undefined }) },
      };
    },
  });
  let current = source;
  const layers: DraftLayerResult[] = [];
  for (const stage of stages) {
    if (stage.operations.length === 0) continue;
    const applied = await draftEngine.apply({
      schemaVersion: "0.2.0",
      type: "graph.apply",
      // One command id per stage: the Core rejects a reused id with new edits.
      commandId: `agent-draft-${stage.id}`,
      graphId,
      expectedRevision: current.revision,
      operations: stage.operations as [GraphOperation, ...GraphOperation[]],
    });
    if (!applied.ok) {
      layers.push({
        id: stage.id, name: stage.name, ok: false, nodeIds: [], operationCount: stage.operations.length,
        error: `${applied.error.code} · ${applied.error.message}`,
      });
      return failure("INVALID_GRAPH", `第 ${layers.length} 层「${stage.name}」失败：${applied.error.code} · ${applied.error.message}`);
    }
    current = applied.value;
    layers.push({
      id: stage.id, name: stage.name, ok: true, operationCount: stage.operations.length,
      nodeIds: stage.operations.flatMap(operation => operation.type === "node.add" ? [operation.node.id] : []),
    });
  }
  return { ok: true, value: { draft: current, layers } };
}

/** Single batch that keeps the SDK's own error codes (used by recipe updates). */
async function applyOperationsToCopy(
  source: SoundGraph, modules: readonly NodeDefinition[], graphId: Id, operations: readonly GraphOperation[],
): Promise<Result<SoundGraph>> {
  const draftCore = createAnaeCore(
    JSON.parse(JSON.stringify(source)) as SoundGraph,
    modules,
    { allowNodeLock: true, allowLayerLock: true },
  );
  if (!draftCore.ok) return draftCore;
  const draftEngine = createPreviewEngine(draftCore.value, {
    async startPreview() {
      return {
        ok: true,
        value: { stop() { /* drafts are not previewed through this engine */ }, finished: Promise.resolve({ ok: true, value: undefined }) },
      };
    },
  });
  const applied = await draftEngine.apply({
    schemaVersion: "0.2.0",
    type: "graph.apply",
    commandId: "agent-draft",
    graphId,
    expectedRevision: source.revision,
    operations: operations as [GraphOperation, ...GraphOperation[]],
  });
  if (!applied.ok) return applied;
  return { ok: true, value: applied.value };
}

/**
 * Validate the tool calls and build the draft on a copy. The source graph is
 * read once and never handed to the write path.
 */
export async function buildDraft(
  engine: DraftEngine, graphId: Id, calls: readonly DraftToolCall[],
): Promise<Result<DraftResult>> {
  // Re-validate at the boundary: callers may hand over parsed JSON from an
  // external reply, and a missing endpoint must become an error, not a throw.
  const parsedCalls = parseToolCalls(calls);
  if (!parsedCalls.ok) return parsedCalls;
  const safeCalls = parsedCalls.value;
  const source = await engine.readGraph(graphId);
  if (!source.ok) return source;
  const modules = await engine.listModules();
  if (!modules.ok) return modules;

  const nodes = new Map<Id, NodeInstance>(source.value.nodes.map(node => [node.id, node]));
  const connections: Connection[] = [...source.value.connections];
  let output = source.value.output;
  const addedNodes: Id[] = [];
  const addedConnections: Id[] = [];
  const operations: GraphOperation[] = [];

  for (let index = 0; index < safeCalls.length; index += 1) {
    const call = safeCalls[index]!;
    const path = `calls[${index}]`;
    switch (call.tool) {
      case "add-node": {
        if (nodes.has(call.nodeId)) {
          return failure("INVALID_GRAPH", `${path}.nodeId ${call.nodeId} already exists`);
        }
        const described = await engine.describeModule(call.moduleId, call.moduleVersion);
        if (!described.ok) {
          return failure("UNKNOWN_MODULE", `${path}.moduleId ${call.moduleId}@${call.moduleVersion} is not registered`);
        }
        const node = buildNode(call, path, source.value, modules.value, described.value);
        if (!node.ok) return node;
        nodes.set(call.nodeId, node.value);
        addedNodes.push(call.nodeId);
        operations.push({ type: "node.add", node: node.value });
        break;
      }
      case "connect": {
        const from = nodes.get(call.from.nodeId);
        if (from === undefined) return failure("NOT_FOUND", `${path}.from.nodeId ${call.from.nodeId} does not exist`);
        const to = nodes.get(call.to.nodeId);
        if (to === undefined) return failure("NOT_FOUND", `${path}.to.nodeId ${call.to.nodeId} does not exist`);
        if (from.locked === true || to.locked === true) {
          return failure("LOCKED_SCOPE", `${path} touches a locked node`);
        }
        if (layerLocked(source.value, layerOf(source.value, from.id)) || layerLocked(source.value, layerOf(source.value, to.id))) {
          return failure("LOCKED_SCOPE", `${path} touches a locked layer`);
        }
        const fromPorts = resolvePorts(from, modules.value);
        if (!fromPorts.ok) return fromPorts;
        const toPorts = resolvePorts(to, modules.value);
        if (!toPorts.ok) return toPorts;
        const outputPort = fromPorts.value.outputs.find(port => port.id === call.from.portId);
        if (outputPort === undefined) {
          return failure("INVALID_GRAPH", `${path}.from.portId ${call.from.portId} is not an output of ${from.moduleId}`);
        }
        const inputPort = toPorts.value.inputs.find(port => port.id === call.to.portId);
        if (inputPort === undefined) {
          return failure("INVALID_GRAPH", `${path}.to.portId ${call.to.portId} is not an input of ${to.moduleId}`);
        }
        if (outputPort.kind !== inputPort.kind) {
          return failure("INVALID_GRAPH", `${path} connects ${outputPort.kind} to ${inputPort.kind}`);
        }
        if (connections.some(connection => connection.to.nodeId === call.to.nodeId && connection.to.portId === call.to.portId)) {
          return failure("INVALID_GRAPH", `${path}.to ${call.to.nodeId}.${call.to.portId} is already connected`);
        }
        if (connections.some(connection => connection.id === call.connectionId)) {
          return failure("INVALID_GRAPH", `${path}.connectionId ${call.connectionId} already exists`);
        }
        const connection: Connection = { id: call.connectionId, from: { ...call.from }, to: { ...call.to } };
        connections.push(connection);
        addedConnections.push(call.connectionId);
        operations.push({ type: "connection.add", connection });
        break;
      }
      case "set-output": {
        const nextOutput = call.output;
        if (nextOutput !== null) {
          const node = nodes.get(nextOutput.nodeId);
          if (node === undefined) return failure("NOT_FOUND", `${path}.output.nodeId ${nextOutput.nodeId} does not exist`);
          const ports = resolvePorts(node, modules.value);
          if (!ports.ok) return ports;
          const port = ports.value.outputs.find(candidate => candidate.id === nextOutput.portId);
          if (port === undefined || port.kind !== "audio") {
            return failure("INVALID_GRAPH", `${path}.output.portId ${nextOutput.portId} is not an audio output of ${node.moduleId}`);
          }
        }
        output = nextOutput;
        operations.push({ type: "output.set", output: nextOutput });
        break;
      }
      default:
        return failure(
          "UNSUPPORTED_CAPABILITY",
          `${path}.tool ${String((call as { tool?: unknown }).tool)} is not an approved tool`,
        );
    }
  }

  if (operations.length === 0) return failure("INVALID_GRAPH", "草稿没有任何修改。");
  const draft = await applyOperationsToCopy(source.value, modules.value, graphId, operations);
  if (!draft.ok) return draft;
  const summary = [
    addedNodes.length === 0 ? "" : `新增节点 ${addedNodes.join("、")}`,
    addedConnections.length === 0 ? "" : `连线 ${addedConnections.join("、")}`,
    output === null ? "输出已断开" : `输出改为 ${output.nodeId}.${output.portId}`,
  ].filter(part => part.length > 0).join("；");
  return {
    ok: true,
    value: {
      source: source.value, draft: draft.value, operations, calls: safeCalls, summary,
      // Ordinary proposals have no plan layers; they run as one generated group.
      layers: [{ id: "generated", name: "生成", ok: true, nodeIds: addedNodes, operationCount: operations.length }],
    },
  };
}

/**
 * M4-15: build a draft from a recipe request. An empty graph receives the whole
 * recipe; a graph that already carries it only gets the operations that move the
 * recipe's own parameters, so a hand-tuned or locked sustained layer is left
 * alone and the SDK rejects a locked target.
 */
async function buildRecipeDraft(
  engine: DraftEngine, graphId: Id, request: RecipeRequest, calls: readonly DraftToolCall[],
): Promise<Result<DraftResult>> {
  const source = await engine.readGraph(graphId);
  if (!source.ok) return source;
  const modules = await engine.listModules();
  if (!modules.ok) return modules;
  const recipe = request.recipe;
  const existing = detectRecipe(source.value);
  const changes = Object.fromEntries(request.providedParameters.map(key => [key, request.parameters[key]!]));
  const info = (mode: "create" | "update"): RecipeDraftInfo => ({
    id: recipe.id, name: recipe.name, mode,
    parameters: mode === "create" ? { ...request.parameters } : { ...existing?.parameters, ...changes },
    notes: request.notes,
  });

  if (recipePresent(source.value, recipe)) {
    const { operations, changed } = recipeUpdateOperations(source.value, request);
    if (operations.length === 0) {
      return failure("INVALID_GRAPH", `${recipe.name}配方已经是这些参数，没有需要修改的地方。`);
    }
    const staged = await applyOperationsToCopy(source.value, modules.value, graphId, operations);
    if (!staged.ok) return staged;
    const infoValue = info("update");
    const changedLayer: DraftLayerResult = {
      id: "update", name: "配方参数", ok: true, nodeIds: [], operationCount: operations.length,
    };
    return {
      ok: true,
      value: {
        source: source.value, draft: staged.value, operations, calls,
        summary: `${recipeDescription(infoValue)}：调整${changed.join("、")}`,
        recipe: infoValue,
        layers: [changedLayer],
      },
    };
  }

  // A recipe can also join a project that already has nodes: the recipe's own
  // subgraph is appended, the existing nodes and wires stay, and only the
  // output moves to the recipe mixer. The draft shows all of that before apply.
  const layerId = layerOf(source.value, source.value.output?.nodeId);
  const expected = recipeNodes(recipe, request.parameters, layerId);
  const colliding = expected.map(node => node.id).filter(nodeId => source.value.nodes.some(node => node.id === nodeId));
  if (colliding.length > 0) {
    return failure("INVALID_GRAPH", `节点 ${colliding.join("、")} 已存在，无法放入${recipe.name}配方。`);
  }
  if (layerLocked(source.value, layerId)) {
    return failure("LOCKED_SCOPE", `声层 ${layerId} 已锁定，无法创建${recipe.name}配方。`);
  }
  const nodes = expected;
  const { connections, output } = recipeConnections(recipe);
  const operations: GraphOperation[] = [
    ...nodes.map(node => ({ type: "node.add" as const, node })),
    ...connections.map(connection => ({ type: "connection.add" as const, connection })),
    { type: "output.set", output },
  ];
  // The plan's layers become real build stages: each stage carries the nodes of
  // one layer plus the wires that land on them, so a failure names the layer.
  const groups = recipeLayerGroups(recipe);
  const stages: DraftStage[] = groups.map((group, index) => {
    const own = new Set(group.nodeIds);
    const last = index === groups.length - 1;
    return {
      id: group.id,
      name: group.name,
      operations: operations.filter(operation => {
        if (operation.type === "node.add") return own.has(operation.node.id);
        if (operation.type === "connection.add") return own.has(operation.connection.to.nodeId);
        return last && operation.type === "output.set";
      }),
    };
  });
  const staged = await applyStagesToCopy(source.value, modules.value, graphId, stages);
  if (!staged.ok) return staged;
  const infoValue = info("create");
  const kept = source.value.nodes.length;
  return {
    ok: true,
    value: {
      source: source.value, draft: staged.value.draft, operations, calls,
      summary: `${recipeDescription(infoValue)}：按 ${groups.length} 层新增 ${nodes.length} 个节点、${connections.length} 条连线，输出改为 ${output.nodeId}${kept === 0 ? '' : `；保留已有 ${kept} 个节点`}`,
      recipe: infoValue,
      layers: staged.value.layers,
    },
  };
}

/** M4-08d: apply one trusted repair batch to an already built draft. */
export async function applyDraftRepair(
  engine: DraftEngine, source: SoundGraph, operations: readonly GraphOperation[],
): Promise<Result<SoundGraph>> {
  const modules = await engine.listModules();
  if (!modules.ok) return modules;
  return applyOperationsToCopy(source, modules.value, source.graphId, operations);
}

/**
 * Entry point for an external reply: validate the proposal envelope and tool
 * whitelist first, then build the draft. A malformed or unknown tool never
 * reaches `buildDraft`'s graph logic. A single `add-node` whose module id sits
 * in the recipe namespace is resolved here, before any module lookup.
 */
export async function buildDraftFromProposal(
  engine: DraftEngine, graphId: Id, proposal: unknown,
): Promise<Result<DraftResult>> {
  const parsed = parseProposal(proposal);
  if (!parsed.ok) return parsed;
  const recipeCalls = parsed.value.tools.filter(call => parseRecipeRequest(call) !== null);
  if (recipeCalls.length === 0) return buildDraft(engine, graphId, parsed.value.tools);
  if (parsed.value.tools.length !== 1) {
    return failure("INVALID_GRAPH", "配方请求只能包含一个配方 add-node，不能和其他工具混在一起。");
  }
  const request = parseRecipeRequest(recipeCalls[0]!);
  if (request === null) return failure("INVALID_GRAPH", "配方请求无效。");
  if (!request.ok) return request;
  return buildRecipeDraft(engine, graphId, request.value, parsed.value.tools);
}
