import type { NodeDefinition, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { validateSoundGraph } from "../../../packages/soundgraph/src/index.ts";
import type { Point } from "./canvas-interaction.ts";

export const PROJECT_FILE_VERSION = 1;
const OUTPUT_ID = "$output";

export interface ProjectLayout {
  [id: string]: Point;
}

export interface ProjectFile {
  fileVersion: 1;
  graph: SoundGraph;
  layout: ProjectLayout;
}

export type ProjectResult =
  | { ok: true; project: ProjectFile }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPoint(value: unknown): value is Point {
  return isRecord(value) && typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function isEndpoint(value: unknown): boolean {
  return isRecord(value) && typeof value.nodeId === "string" && typeof value.portId === "string"
    && Object.keys(value).every(key => key === "nodeId" || key === "portId");
}

function isParameterMap(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every(item => typeof item === "number" && Number.isFinite(item));
}

function isEnvelopeMap(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return Object.values(value).every(points => Array.isArray(points) && points.length > 0 && points.every(point => (
    isRecord(point) && typeof point.timeSeconds === "number" && Number.isFinite(point.timeSeconds) && point.timeSeconds >= 0
    && typeof point.value === "number" && Number.isFinite(point.value)
  )));
}

function validateGraphShape(value: Record<string, unknown>): string | null {
  if (typeof value.schemaVersion !== "string") return "SoundGraph 缺少 schemaVersion。";
  if (typeof value.graphId !== "string" || value.graphId.length === 0) return "SoundGraph 缺少 graphId。";
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0) return "SoundGraph 的 revision 无效。";
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 4294967295) return "SoundGraph 的 seed 无效。";
  if (!Array.isArray(value.layers)) return "SoundGraph 缺少 layers 数组。";
  for (const layer of value.layers) {
    if (!isRecord(layer) || typeof layer.id !== "string" || typeof layer.name !== "string" || typeof layer.locked !== "boolean") {
      return "SoundGraph 的 layers 结构无效。";
    }
  }
  if (!Array.isArray(value.nodes)) return "SoundGraph 缺少 nodes 数组。";
  for (const node of value.nodes) {
    if (!isRecord(node) || typeof node.id !== "string" || typeof node.moduleId !== "string" || typeof node.moduleVersion !== "string") {
      return "SoundGraph 的节点结构无效。";
    }
    if (node.layerId !== undefined && typeof node.layerId !== "string") return `节点 ${String(node.id)} 的 layerId 无效。`;
    if (!isParameterMap(node.parameters)) return `节点 ${String(node.id)} 的 parameters 结构无效。`;
    if (node.envelopes !== undefined && !isEnvelopeMap(node.envelopes)) return `节点 ${String(node.id)} 的 envelopes 结构无效。`;
    if (node.locked !== undefined && typeof node.locked !== "boolean") return `节点 ${String(node.id)} 的 locked 结构无效。`;
  }
  if (!Array.isArray(value.connections)) return "SoundGraph 缺少 connections 数组。";
  for (const connection of value.connections) {
    if (!isRecord(connection) || typeof connection.id !== "string" || !isEndpoint(connection.from) || !isEndpoint(connection.to)) {
      return "SoundGraph 的 connections 结构无效。";
    }
  }
  if (!Array.isArray(value.timeline)) return "SoundGraph 缺少 timeline 数组。";
  if (value.output !== null && !isEndpoint(value.output)) return "SoundGraph 的 output 结构无效。";
  return null;
}

export function serializeProject(graph: SoundGraph, layout: ProjectLayout): string {
  return JSON.stringify({ fileVersion: PROJECT_FILE_VERSION, graph, layout }, null, 2);
}

export function parseProject(text: string, definitions: readonly NodeDefinition[]): ProjectResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "文件不是有效的 JSON。" };
  }
  if (!isRecord(value)) return { ok: false, error: "工程文件必须是一个对象。" };
  if (value.fileVersion !== PROJECT_FILE_VERSION) {
    return { ok: false, error: `不支持的工程文件版本：${String(value.fileVersion)}。` };
  }
  if (!isRecord(value.graph)) return { ok: false, error: "工程文件缺少 SoundGraph。" };
  if (!isRecord(value.layout)) return { ok: false, error: "工程文件缺少布局。" };

  const layout: ProjectLayout = {};
  for (const [id, point] of Object.entries(value.layout)) {
    if (id.length === 0 || !isPoint(point)) return { ok: false, error: `节点 ${id} 的布局坐标无效。` };
    layout[id] = { x: point.x, y: point.y };
  }

  const graph = value.graph as unknown as SoundGraph;
  const shapeError = validateGraphShape(value.graph);
  if (shapeError !== null) return { ok: false, error: shapeError };
  let validation: ReturnType<typeof validateSoundGraph>;
  try {
    validation = validateSoundGraph(graph, definitions);
  } catch {
    return { ok: false, error: "SoundGraph 结构损坏，无法校验。" };
  }
  if (!validation.ok) return { ok: false, error: `${validation.error.code} · ${validation.error.message}` };
  return { ok: true, project: { fileVersion: PROJECT_FILE_VERSION, graph, layout } };
}

export function layoutForGraph(graph: SoundGraph, layout: ProjectLayout): ProjectLayout {
  const result: ProjectLayout = {};
  graph.nodes.forEach((node, index) => {
    const saved = layout[node.id];
    result[node.id] = saved ? { ...saved } : { x: 45 + index * 240, y: 110 };
  });
  const output = layout[OUTPUT_ID];
  result[OUTPUT_ID] = output ? { ...output } : { x: 1010, y: 110 };
  return result;
}