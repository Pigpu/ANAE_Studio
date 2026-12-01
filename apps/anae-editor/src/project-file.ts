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
  const validation = validateSoundGraph(graph, definitions);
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