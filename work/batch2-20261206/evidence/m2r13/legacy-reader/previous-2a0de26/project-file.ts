import type { NodeDefinition, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { validateSoundGraph } from "../../../packages/soundgraph/src/index.ts";
import type { Point } from "./canvas-interaction.ts";
import type { SampleBinding } from "./samples.ts";

export const PROJECT_FILE_VERSION = 2;
export const LEGACY_PROJECT_FILE_VERSION = 1;
export const MAX_PROJECT_ASSET_BYTES = 16 * 1024 * 1024;
const OUTPUT_ID = "$output";

export interface ProjectLayout {
  [id: string]: Point;
}

export type NodeNames = Record<string, string>;
export type SampleBindings = Record<string, SampleBinding>;

/** Raw sample bytes carried by a portable project file. */
export interface ProjectAsset {
  readonly assetId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: string;
}

export interface ProjectFile {
  fileVersion: 1 | 2;
  graph: SoundGraph;
  layout: ProjectLayout;
  nodeNames: NodeNames;
  sampleBindings: SampleBindings;
  assets: readonly ProjectAsset[];
}

export type ProjectResult =
  | { ok: true; project: ProjectFile }
  | { ok: false; error: string };

export interface ProjectMetadata {
  readonly layout: ProjectLayout;
  readonly nodeNames: NodeNames;
  readonly sampleBindings: SampleBindings;
  readonly assets: readonly ProjectAsset[];
}

export type ProjectMetadataResult =
  | { ok: true; metadata: ProjectMetadata }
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

function isSampleBinding(value: unknown): value is SampleBinding {
  return isRecord(value)
    && typeof value.assetId === "string" && value.assetId.length > 0 && value.assetId.length <= 256
    && typeof value.name === "string" && value.name.trim().length > 0
    && typeof value.sampleRate === "number" && Number.isFinite(value.sampleRate) && value.sampleRate >= 8000 && value.sampleRate <= 192000
    && typeof value.durationSeconds === "number" && Number.isFinite(value.durationSeconds) && value.durationSeconds > 0
    && Number.isSafeInteger(value.channels) && (value.channels as number) >= 1 && (value.channels as number) <= 8;
}

export function encodeBase64(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < data.length; offset += chunk) {
    binary += String.fromCharCode(...data.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

export function decodeBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function isBase64(text: string): boolean {
  return text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text);
}

function base64Bytes(text: string): number {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

function parseAssets(value: unknown): ProjectAsset[] | string {
  if (!Array.isArray(value)) return "assets 结构无效。";
  const assets: ProjectAsset[] = [];
  const ids = new Set<string>();
  let total = 0;
  for (const item of value) {
    if (!isRecord(item)
      || typeof item.assetId !== "string" || item.assetId.length === 0 || item.assetId.length > 256
      || typeof item.name !== "string" || item.name.trim().length === 0
      || typeof item.mimeType !== "string"
      || typeof item.bytes !== "string" || !isBase64(item.bytes)) {
      return "工程素材结构无效。";
    }
    if (ids.has(item.assetId)) return `工程素材 ${item.assetId} 重复。`;
    ids.add(item.assetId);
    total += base64Bytes(item.bytes);
    if (total > MAX_PROJECT_ASSET_BYTES) return "工程素材超过 16 MB 上限。";
    assets.push({ assetId: item.assetId, name: item.name.trim(), mimeType: item.mimeType, bytes: item.bytes });
  }
  return assets;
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

function parseLayout(value: unknown): ProjectLayout | string {
  if (!isRecord(value)) return "工程文件缺少布局。";
  const layout: ProjectLayout = {};
  for (const [id, point] of Object.entries(value)) {
    if (id.length === 0 || !isPoint(point)) return `节点 ${id} 的布局坐标无效。`;
    layout[id] = { x: point.x, y: point.y };
  }
  return layout;
}

function parseNodeNames(value: unknown, graph: SoundGraph): NodeNames | string {
  const nodeNames: NodeNames = {};
  if (value === undefined) return nodeNames;
  if (!isRecord(value)) return "nodeNames 结构无效。";
  for (const [id, name] of Object.entries(value)) {
    if (typeof name !== "string") return `节点 ${id} 的名称无效。`;
    const trimmed = name.trim();
    if (trimmed.length > 0 && graph.nodes.some(node => node.id === id)) nodeNames[id] = trimmed;
  }
  return nodeNames;
}

function parseSampleBindings(value: unknown, graph: SoundGraph): SampleBindings | string {
  const sampleBindings: SampleBindings = {};
  if (value === undefined) return sampleBindings;
  if (!isRecord(value)) return "sampleBindings 结构无效。";
  for (const [id, binding] of Object.entries(value)) {
    if (!graph.nodes.some(node => node.id === id)) continue;
    if (!isSampleBinding(binding)) return `节点 ${id} 的素材绑定无效。`;
    sampleBindings[id] = {
      assetId: binding.assetId,
      name: binding.name.trim(),
      sampleRate: binding.sampleRate,
      durationSeconds: binding.durationSeconds,
      channels: binding.channels,
    };
  }
  return sampleBindings;
}

/** Shared project-wrapper metadata rules used by v1/v2 and the v4 proof reader. */
export function parseProjectMetadata(value: Record<string, unknown>, graph: SoundGraph): ProjectMetadataResult {
  const layout = parseLayout(value.layout);
  if (typeof layout === "string") return { ok: false, error: layout };
  const nodeNames = parseNodeNames(value.nodeNames, graph);
  if (typeof nodeNames === "string") return { ok: false, error: nodeNames };
  const sampleBindings = parseSampleBindings(value.sampleBindings, graph);
  if (typeof sampleBindings === "string") return { ok: false, error: sampleBindings };
  const assets = value.assets === undefined ? [] : parseAssets(value.assets);
  if (typeof assets === "string") return { ok: false, error: assets };
  return { ok: true, metadata: { layout, nodeNames, sampleBindings, assets } };
}

export function serializeProject(
  graph: SoundGraph, layout: ProjectLayout, nodeNames: NodeNames = {}, sampleBindings: SampleBindings = {},
  assets: readonly ProjectAsset[] = [],
): string {
  const total = assets.reduce((sum, asset) => sum + base64Bytes(asset.bytes), 0);
  if (total > MAX_PROJECT_ASSET_BYTES) throw new Error("工程素材超过 16 MB 上限，未保存。");
  const file: Record<string, unknown> = {
    fileVersion: assets.length > 0 ? PROJECT_FILE_VERSION : LEGACY_PROJECT_FILE_VERSION,
    graph,
    layout,
  };
  if (Object.keys(nodeNames).length > 0) file.nodeNames = nodeNames;
  const bindings = Object.fromEntries(
    Object.entries(sampleBindings).filter(([nodeId]) => graph.nodes.some(node => node.id === nodeId)),
  );
  if (Object.keys(bindings).length > 0) file.sampleBindings = bindings;
  if (assets.length > 0) file.assets = assets;
  return JSON.stringify(file, null, 2);
}

export function parseProject(text: string, definitions: readonly NodeDefinition[]): ProjectResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "文件不是有效的 JSON。" };
  }
  if (!isRecord(value)) return { ok: false, error: "工程文件必须是一个对象。" };
  if (value.fileVersion !== LEGACY_PROJECT_FILE_VERSION && value.fileVersion !== PROJECT_FILE_VERSION) {
    return { ok: false, error: `不支持的工程文件版本：${String(value.fileVersion)}。` };
  }
  if (!isRecord(value.graph)) return { ok: false, error: "工程文件缺少 SoundGraph。" };
  const layout = parseLayout(value.layout);
  if (typeof layout === "string") return { ok: false, error: layout };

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

  const nodeNames = parseNodeNames(value.nodeNames, graph);
  if (typeof nodeNames === "string") return { ok: false, error: nodeNames };
  const sampleBindings = parseSampleBindings(value.sampleBindings, graph);
  if (typeof sampleBindings === "string") return { ok: false, error: sampleBindings };
  const assets = value.assets === undefined ? [] : parseAssets(value.assets);
  if (typeof assets === "string") return { ok: false, error: assets };
  return {
    ok: true,
    project: {
      fileVersion: value.fileVersion as 1 | 2,
      graph, layout, nodeNames, sampleBindings, assets,
    },
  };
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