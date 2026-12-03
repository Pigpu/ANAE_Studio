import type { Id, NodeDefinition, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import {
  expandSubgraphs, isSubgraphModuleId, type SubgraphDefinition,
} from "../../../packages/soundgraph/src/index.ts";

export const candidateFormat = 'anae-subgraph-candidate';
export const candidateFileVersion = 3;

export interface CandidateLayoutPoint {
  readonly x: number;
  readonly y: number;
}

export interface CandidateProject {
  readonly format: typeof candidateFormat;
  readonly fileVersion: typeof candidateFileVersion;
  /** Editable host graph; subgraph calls are still present. */
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
}

export interface ParsedCandidateProject {
  readonly source: CandidateProject;
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly definitions: readonly SubgraphDefinition[];
}

function failure(code: "INVALID_SCHEMA" | "INVALID_GRAPH" | "UNKNOWN_MODULE", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isEndpoint(value: unknown): boolean {
  return isRecord(value) && typeof value.nodeId === 'string' && value.nodeId.length > 0
    && typeof value.portId === 'string' && value.portId.length > 0;
}

function validateNode(value: unknown): string | null {
  if (!isRecord(value)) return 'node is not an object';
  if (typeof value.id !== 'string' || value.id.length === 0) return 'node id is missing';
  if (typeof value.moduleId !== 'string' || value.moduleId.length === 0) return `node ${value.id} moduleId is missing`;
  if (typeof value.moduleVersion !== 'string' || value.moduleVersion.length === 0) return `node ${value.id} moduleVersion is missing`;
  if (value.layerId !== undefined && typeof value.layerId !== 'string') return `node ${value.id} layerId is invalid`;
  if (!isRecord(value.parameters)) return `node ${value.id} parameters are missing`;
  for (const [key, parameter] of Object.entries(value.parameters)) {
    if (!isFiniteNumber(parameter)) return `node ${value.id} parameter ${key} is not a finite number`;
  }
  if (value.envelopes !== undefined) {
    if (!isRecord(value.envelopes)) return `node ${value.id} envelopes are invalid`;
    for (const [key, points] of Object.entries(value.envelopes)) {
      if (!Array.isArray(points) || points.length === 0) return `node ${value.id} envelope ${key} is empty`;
      for (const point of points) {
        if (!isRecord(point) || !isFiniteNumber(point.timeSeconds) || point.timeSeconds < 0 || !isFiniteNumber(point.value)) {
          return `node ${value.id} envelope ${key} has an invalid point`;
        }
      }
    }
  }
  if (value.locked !== undefined && typeof value.locked !== 'boolean') return `node ${value.id} locked is invalid`;
  return null;
}

function validateConnection(value: unknown): string | null {
  if (!isRecord(value)) return 'connection is not an object';
  if (typeof value.id !== 'string' || value.id.length === 0) return 'connection id is missing';
  if (!isEndpoint(value.from) || !isEndpoint(value.to)) return `connection ${value.id} endpoints are invalid`;
  return null;
}

function validateGraphShape(value: unknown): string | null {
  if (!isRecord(value)) return 'graph is not an object';
  if (value.schemaVersion !== '0.1.0' && value.schemaVersion !== '0.2.0') return 'graph schemaVersion is invalid';
  if (typeof value.graphId !== 'string' || value.graphId.length === 0) return 'graph graphId is missing';
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0) return 'graph revision is invalid';
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 4294967295) return 'graph seed is invalid';
  if (!Array.isArray(value.layers)) return 'graph layers are missing';
  for (const layer of value.layers) {
    if (!isRecord(layer) || typeof layer.id !== 'string' || typeof layer.name !== 'string' || typeof layer.locked !== 'boolean') {
      return 'graph layer is invalid';
    }
  }
  if (!Array.isArray(value.nodes)) return 'graph nodes are missing';
  for (const node of value.nodes) {
    const error = validateNode(node);
    if (error !== null) return error;
  }
  if (!Array.isArray(value.connections)) return 'graph connections are missing';
  for (const connection of value.connections) {
    const error = validateConnection(connection);
    if (error !== null) return error;
  }
  if (!Array.isArray(value.timeline)) return 'graph timeline is missing';
  for (const event of value.timeline) {
    if (!isRecord(event) || typeof event.id !== 'string' || typeof event.type !== 'string'
      || !isFiniteNumber(event.timeSeconds) || event.timeSeconds < 0) return 'graph timeline event is invalid';
    if (event.type === 'trigger' && !isEndpoint(event.target)) return `timeline event ${event.id} target is invalid`;
    if (event.type === 'parameter.set') {
      if (typeof event.nodeId !== 'string' || typeof event.parameterId !== 'string' || !isFiniteNumber(event.value)) {
        return `timeline event ${event.id} parameter payload is invalid`;
      }
    }
    if (event.type !== 'trigger' && event.type !== 'parameter.set') return `timeline event ${event.id} type is invalid`;
  }
  if (value.output !== null && !isEndpoint(value.output)) return 'graph output is invalid';
  return null;
}

export function isCandidateProjectText(text: string): boolean {
  try {
    const value = JSON.parse(text) as unknown;
    return isRecord(value) && value.format === candidateFormat;
  } catch {
    return false;
  }
}

export function serializeCandidateProject(
  graph: SoundGraph,
  layout: Readonly<Record<Id, CandidateLayoutPoint>>,
  catalog: readonly SubgraphDefinition[],
): Result<string> {
  const shape = validateGraphShape(graph);
  if (shape !== null) return failure('INVALID_SCHEMA', `Candidate graph is invalid: ${shape}.`);
  const used = new Set<string>();
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    const key = `${node.moduleId}@${node.moduleVersion}`;
    if (!catalog.some(definition => `${definition.id}@${definition.version}` === key)) {
      return failure('UNKNOWN_MODULE', `Subgraph ${key} is not in the candidate definition catalog.`);
    }
    used.add(key);
  }
  const definitions = catalog.filter(definition => used.has(`${definition.id}@${definition.version}`));
  const project: CandidateProject = {
    format: candidateFormat,
    fileVersion: candidateFileVersion,
    graph,
    layout,
    subgraphDefinitions: definitions,
  };
  return { ok: true, value: JSON.stringify(project, null, 2) };
}

function parseDefinitions(value: unknown): Result<readonly SubgraphDefinition[]> {
  if (!Array.isArray(value)) return failure('INVALID_SCHEMA', 'Candidate project is missing subgraph definitions.');
  const definitions: SubgraphDefinition[] = [];
  const keys = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)
      || item.schemaVersion !== '0.1.0'
      || typeof item.id !== 'string' || item.id.length === 0
      || typeof item.version !== 'string' || item.version.length === 0
      || !Array.isArray(item.nodes) || !Array.isArray(item.connections)
      || !Array.isArray(item.inputs) || !Array.isArray(item.outputs)
      || !Array.isArray(item.parameters)
      || !isEndpoint(item.output)) {
      return failure('INVALID_SCHEMA', 'Candidate project contains a malformed subgraph definition.');
    }
    for (const node of item.nodes) {
      const error = validateNode(node);
      if (error !== null) return failure('INVALID_SCHEMA', `Subgraph definition ${item.id} has ${error}.`);
    }
    for (const connection of item.connections) {
      const error = validateConnection(connection);
      if (error !== null) return failure('INVALID_SCHEMA', `Subgraph definition ${item.id} has ${error}.`);
    }
    for (const parameter of item.parameters) {
      if (!isRecord(parameter) || typeof parameter.id !== 'string'
        || !isFiniteNumber(parameter.minimum) || !isFiniteNumber(parameter.maximum)
        || !isFiniteNumber(parameter.default) || !Array.isArray(parameter.targets)) {
        return failure('INVALID_SCHEMA', `Subgraph definition ${item.id} has a malformed public parameter.`);
      }
    }
    const key = `${item.id}@${item.version}`;
    if (keys.has(key)) return failure('INVALID_SCHEMA', `Candidate project repeats subgraph definition ${key}.`);
    keys.add(key);
    definitions.push(item as unknown as SubgraphDefinition);
  }
  return { ok: true, value: definitions };
}

function parseLayout(value: unknown): Result<Readonly<Record<Id, CandidateLayoutPoint>>> {
  if (!isRecord(value)) return failure('INVALID_SCHEMA', 'Candidate project is missing its layout.');
  const layout: Record<Id, CandidateLayoutPoint> = {};
  for (const [id, point] of Object.entries(value)) {
    if (!isRecord(point) || typeof point.x !== 'number' || !Number.isFinite(point.x)
      || typeof point.y !== 'number' || !Number.isFinite(point.y)) {
      return failure('INVALID_SCHEMA', `Candidate layout for ${id} is invalid.`);
    }
    layout[id] = { x: point.x, y: point.y };
  }
  return { ok: true, value: layout };
}

/**
 * Candidate reader: the file carries the editable call graph and the exact
 * definition catalog; the expanded graph is derived on read and never stored.
 */
export function parseCandidateProject(
  text: string, definitions: readonly NodeDefinition[],
): Result<ParsedCandidateProject> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure('INVALID_SCHEMA', 'Candidate project is not valid JSON.');
  }
  if (!isRecord(value)) return failure('INVALID_SCHEMA', 'Candidate project must be an object.');
  if (value.format !== candidateFormat) {
    return failure('INVALID_SCHEMA', 'The file is not an ANAE subgraph candidate project.');
  }
  if (value.fileVersion !== candidateFileVersion) {
    return failure('INVALID_SCHEMA', `Unsupported candidate project file version: ${String(value.fileVersion)}.`);
  }
  if (!isRecord(value.graph)) return failure('INVALID_SCHEMA', 'Candidate project is missing its graph.');
  const shape = validateGraphShape(value.graph);
  if (shape !== null) return failure('INVALID_SCHEMA', `Candidate graph is invalid: ${shape}.`);
  const parsedDefinitions = parseDefinitions(value.subgraphDefinitions);
  if (!parsedDefinitions.ok) return parsedDefinitions;
  const parsedLayout = parseLayout(value.layout);
  if (!parsedLayout.ok) return parsedLayout;
  let expanded: ReturnType<typeof expandSubgraphs>;
  try {
    expanded = expandSubgraphs(value.graph as unknown as SoundGraph, parsedDefinitions.value, definitions);
  } catch {
    return failure('INVALID_GRAPH', 'Candidate graph could not be expanded.');
  }
  if (!expanded.ok) return expanded;
  return {
    ok: true,
    value: {
      source: value as unknown as CandidateProject,
      graph: expanded.value,
      layout: parsedLayout.value,
      definitions: parsedDefinitions.value,
    },
  };
}