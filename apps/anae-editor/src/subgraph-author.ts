import type { NodeDefinition, NodeInstance, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import {
  normalizeSubgraphDefinition, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphDefinitionV1,
} from "../../../packages/soundgraph/src/index.ts";
import { parseDefinitionValue, validateDefinitionModules } from "./subgraph-project.ts";

export interface AuthorDefinitionOptions {
  /** Explicit ID. Omitted or empty means: derive it from the written definition. */
  readonly id?: string;
  readonly version: string;
  readonly description?: string;
  readonly existingDefinitions?: readonly SubgraphDefinition[];
}

interface ParameterCandidate {
  readonly node: NodeInstance;
  readonly definition: NodeDefinition;
  readonly parameter: NodeDefinition["parameters"][number];
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: "INVALID_GRAPH", message } };
}

function safeIdPart(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[^A-Za-z0-9]+/, "");
  return safe.length > 0 ? safe : "node";
}

function stableHash(text: string): string {
  let first = 2166136261;
  let second = 2166136261 ^ 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first ^= code;
    first = Math.imul(first, 16777619);
    second ^= code;
    second = Math.imul(second, 2246822519);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

function sortedRecord<T>(record: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

/**
 * Canonical form of everything the exporter writes, without the ID itself.
 * The output endpoint is part of it: two definitions that differ only in which
 * node feeds the output are different sounds and must not share an ID.
 *
 * The legacy 0.1.0 branch is kept byte-for-byte so existing content-addressed
 * IDs stay stable; the 0.2.0 branch adds the external port bindings.
 */
function canonicalDefinitionMaterial(definition: SubgraphDefinition): string {
  if (definition.schemaVersion === "0.2.0" || definition.schemaVersion === "0.3.0") {
    return JSON.stringify({
      schemaVersion: definition.schemaVersion,
      version: definition.version,
      description: definition.description,
      inputs: definition.inputs.map(port => ({
        id: port.id,
        kind: port.kind,
        displayName: port.displayName ?? "",
        description: port.description ?? "",
        required: port.required ?? null,
        channels: port.channels ?? "input",
        targets: port.targets.map(target => ({ nodeId: target.nodeId, portId: target.portId })),
      })),
      outputs: definition.outputs.map(port => ({
        id: port.id,
        kind: port.kind,
        displayName: port.displayName ?? "",
        description: port.description ?? "",
        channels: port.channels ?? "input",
        source: { nodeId: port.source.nodeId, portId: port.source.portId },
      })),
      parameters: definition.parameters.map(parameter => ({
        id: parameter.id,
        description: parameter.description,
        unit: parameter.unit,
        minimum: parameter.minimum,
        maximum: parameter.maximum,
        default: parameter.default,
        automatable: parameter.automatable,
        targets: parameter.targets.map(target => ({
          nodeId: target.nodeId,
          parameterId: target.parameterId,
          kind: target.kind ?? "parameter",
          scale: target.scale ?? 1,
          offset: target.offset ?? 0,
        })),
      })),
      nodes: definition.nodes.map(node => ({
        id: node.id,
        moduleId: node.moduleId,
        moduleVersion: node.moduleVersion,
        layerId: node.layerId ?? null,
        parameters: sortedRecord(node.parameters),
        envelopes: node.envelopes === undefined
          ? null
          : sortedRecord(Object.fromEntries(Object.entries(node.envelopes).map(([key, points]) => [
            key,
            points.map(point => ({ timeSeconds: point.timeSeconds, value: point.value })),
          ]))),
        locked: node.locked ?? false,
      })),
      connections: definition.connections.map(connection => ({
        id: connection.id,
        from: { nodeId: connection.from.nodeId, portId: connection.from.portId },
        to: { nodeId: connection.to.nodeId, portId: connection.to.portId },
      })),
      ...(definition.schemaVersion === "0.3.0"
        ? {
          samples: (definition.samples ?? []).map(sample => ({
            localNodeId: sample.localNodeId,
            assetId: sample.assetId ?? null,
            name: sample.name ?? "",
          })),
        }
        : {}),
    });
  }
  return JSON.stringify({
    schemaVersion: definition.schemaVersion,
    version: definition.version,
    description: definition.description,
    inputs: definition.inputs.map(port => ({ id: port.id, kind: port.kind })),
    outputs: definition.outputs.map(port => ({ id: port.id, kind: port.kind })),
    parameters: definition.parameters.map(parameter => ({
      id: parameter.id,
      description: parameter.description,
      unit: parameter.unit,
      minimum: parameter.minimum,
      maximum: parameter.maximum,
      default: parameter.default,
      automatable: parameter.automatable,
      targets: parameter.targets.map(target => ({
        nodeId: target.nodeId,
        parameterId: target.parameterId,
        kind: target.kind ?? "parameter",
        scale: target.scale ?? 1,
        offset: target.offset ?? 0,
      })),
    })),
    nodes: definition.nodes.map(node => ({
      id: node.id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
      layerId: node.layerId ?? null,
      parameters: sortedRecord(node.parameters),
      envelopes: node.envelopes === undefined
        ? null
        : sortedRecord(Object.fromEntries(Object.entries(node.envelopes).map(([key, points]) => [
          key,
          points.map(point => ({ timeSeconds: point.timeSeconds, value: point.value })),
        ]))),
      locked: node.locked ?? false,
    })),
    connections: definition.connections.map(connection => ({
      id: connection.id,
      from: { nodeId: connection.from.nodeId, portId: connection.from.portId },
      to: { nodeId: connection.to.nodeId, portId: connection.to.portId },
    })),
    output: { nodeId: definition.output.nodeId, portId: definition.output.portId },
  });
}

/** Content-addressed ID so independent exports with different sound do not collide. */
export function definitionContentId(definition: SubgraphDefinition): string {
  return `anae.subgraph.user-${stableHash(canonicalDefinitionMaterial(definition))}`;
}

/**
 * Minimal trial authoring: one layer, zero external inputs, one audio output,
 * and exactly two numeric public parameters. The source graph is read only.
 * The ID is derived from the definition that will actually be written, so a
 * different output endpoint produces a different ID. Multi-port authoring and
 * the ordinary canvas arrive in M2-R-10; this path keeps writing the reviewed
 * 0.1.0 shape so existing files and IDs are unaffected.
 */
export function definitionFromSelection(
  graph: SoundGraph,
  selectedIds: readonly string[],
  definitions: readonly NodeDefinition[],
  options: AuthorDefinitionOptions,
): Result<SubgraphDefinitionV1> {
  const selected = new Set(selectedIds);
  const nodes = graph.nodes.filter(node => selected.has(node.id));
  if (nodes.length === 0) return failure("请先选择至少一个节点。");
  const layers = new Set(nodes.map(node => node.layerId ?? ""));
  if (layers.size !== 1) return failure("选区跨声层，首版只允许封装同一层的节点。");
  for (const node of nodes) {
    if (node.moduleId === "anae.sample-player") return failure(`选区包含采样节点 ${node.id}；首版子图不封装素材。`);
    if (node.moduleId.startsWith("anae.subgraph.")) return failure(`选区包含嵌套子图 ${node.id}；首版不支持嵌套。`);
    const definition = definitions.find(item => item.id === node.moduleId && item.version === node.moduleVersion);
    if (definition === undefined) return failure(`找不到模块 ${node.moduleId}@${node.moduleVersion}。`);
    if (definition.inputs.some(port => port.kind === "event") || definition.outputs.some(port => port.kind === "event")) {
      return failure(`节点 ${node.id} 使用事件端口；首版子图不支持事件依赖。`);
    }
  }
  const incoming = graph.connections.filter(connection => selected.has(connection.to.nodeId) && !selected.has(connection.from.nodeId));
  if (incoming.length > 0) return failure(`选区有来自外部的入边 ${incoming[0]!.id}；首版只支持零输入子图。`);
  const outgoing = graph.connections.filter(connection => selected.has(connection.from.nodeId) && !selected.has(connection.to.nodeId));
  if (outgoing.length > 1) return failure("选区有多个外部输出，首版只允许一个音频输出。");
  let output: { nodeId: string; portId: string } | undefined;
  if (outgoing.length === 1) {
    output = { nodeId: outgoing[0]!.from.nodeId, portId: outgoing[0]!.from.portId };
  } else if (graph.output !== null && selected.has(graph.output.nodeId)) {
    output = { nodeId: graph.output.nodeId, portId: graph.output.portId };
  }
  if (output === undefined) return failure("选区没有可用的音频出口；请选中链路末端或连同输出节点一起封装。");
  if (output.portId !== "audioOut") return failure(`出口 ${output.portId} 不是首版支持的 audioOut。`);

  const parameters: ParameterCandidate[] = [];
  for (const node of nodes) {
    const definition = definitions.find(item => item.id === node.moduleId && item.version === node.moduleVersion)!;
    for (const parameter of definition.parameters) {
      if (!Number.isFinite(parameter.minimum) || !Number.isFinite(parameter.maximum)) continue;
      if (parameter.id === "inputs" || parameter.id === "sampleId") continue;
      parameters.push({ node, definition, parameter });
    }
  }
  if (parameters.length < 2) return failure("选区至少需要两个合法的数值参数，才能提供两个公开控件。");
  const chosen = parameters.slice(0, 2);
  const seen = new Set<string>();
  const publicParameters: SubgraphDefinition["parameters"][number][] = [];
  for (const { node, parameter } of chosen) {
    let id = parameter.id;
    if (seen.has(id)) id = `${safeIdPart(node.id)}_${parameter.id}`;
    seen.add(id);
    const value = node.parameters[parameter.id] ?? parameter.default;
    if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
      return failure(`参数 ${node.id}.${parameter.id} 的当前值 ${String(value)} 不在 ${parameter.minimum}–${parameter.maximum} 内。`);
    }
    publicParameters.push({
      id,
      description: `${node.id}.${parameter.id}`,
      unit: parameter.unit,
      minimum: parameter.minimum,
      maximum: parameter.maximum,
      default: value,
      automatable: true,
      targets: [{ nodeId: node.id, parameterId: parameter.id, kind: "parameter" as const, offset: 0, scale: 1 }],
    });
  }

  const internalConnections = graph.connections
    .filter(connection => selected.has(connection.from.nodeId) && selected.has(connection.to.nodeId))
    .map(connection => ({
      id: connection.id,
      from: { ...connection.from },
      to: { ...connection.to },
    }));
  const draft: SubgraphDefinitionV1 = {
    schemaVersion: "0.1.0",
    id: "",
    version: options.version,
    description: options.description ?? `由 ${nodes.length} 个节点封装的用户子图`,
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    nodes: nodes.map(node => JSON.parse(JSON.stringify(node)) as NodeInstance),
    connections: internalConnections,
    parameters: publicParameters,
    output: { nodeId: output.nodeId, portId: "audioOut" },
  };
  const explicit = options.id?.trim() ?? "";
  const id = explicit.length > 0 ? explicit : definitionContentId(draft);
  if (options.existingDefinitions?.some(item => item.id === id && item.version === draft.version)) {
    return failure(`子图定义 ${id}@${draft.version} 已存在，相同内容无需重复导出。`);
  }
  const written: SubgraphDefinitionV1 = { ...draft, id };
  const valid = validateSubgraphDefinition(written);
  if (!valid.ok) return valid;
  return { ok: true, value: written };
}

/**
 * Shared with the project reader: `parseDefinitionValue` reports the exact
 * failing path for `null` entries, bad endpoints and bad parameter mappings
 * before any nested field is read. Nothing here throws.
 */
export function validateImportedDefinition(
  value: unknown,
  existing: readonly SubgraphDefinition[],
  definitions?: readonly NodeDefinition[],
): Result<SubgraphDefinition> {
  const parsed = parseDefinitionValue(value);
  if (!parsed.ok) return parsed;
  const definition = parsed.value;
  if (existing.some(item => item.id === definition.id && item.version === definition.version)) {
    return failure(`子图定义 ${definition.id}@${definition.version} 已存在，内容不会被替换。`);
  }
  for (let index = 0; index < definition.nodes.length; index += 1) {
    const node = definition.nodes[index]!;
    // M2-R-13: the 0.3.0 schema carries its own sample slots and the event
    // boundary is supported since M2-R-11, so the first-slice authoring bans
    // only apply to the legacy shapes this importer was written for.
    if (definition.schemaVersion === "0.3.0") continue;
    if (node.moduleId === "anae.sample-player") {
      return failure(`nodes[${index}] (${node.id}) 是采样节点；首版子图不封装素材。`);
    }
    if (node.moduleId === "anae.gate") {
      return failure(`nodes[${index}] (${node.id}) 是事件节点；首版子图不支持事件依赖。`);
    }
  }
  if (definition.schemaVersion !== "0.3.0") {
    if (new Set(definition.nodes.map(node => node.layerId ?? "")).size > 1) {
      return failure("导入的定义跨声层；首版子图只允许一层。");
    }
    if (definition.parameters.length < 2) {
      return failure("导入的定义少于两个公开数值参数；首版要求两个可调控件。");
    }
  }
  if (definitions !== undefined) {
    const modules = validateDefinitionModules(definition, definitions);
    if (!modules.ok) return modules;
  }
  const valid = validateSubgraphDefinition(definition, definitions);
  if (!valid.ok) return valid;
  return { ok: true, value: definition };
}