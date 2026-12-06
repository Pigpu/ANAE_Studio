import type { Id, NodeDefinition, Result, SoundGraph } from '../../../packages/contracts/src/index.ts';
import type { SubgraphDefinition } from '../../../packages/soundgraph/src/index.ts';
import {
  parseCandidateProject, type CandidateLayoutPoint, type CandidateProject,
} from "./subgraph-project.ts";
import { parseProjectMetadata } from "./project-file.ts";

export const formalFormat = 'anae-project';
export const formalFileVersion = 4;

export interface FormalProject {
  readonly format: typeof formalFormat;
  readonly fileVersion: typeof formalFileVersion;
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly nodeNames: Readonly<Record<Id, string>>;
  readonly sampleBindings: Readonly<Record<Id, unknown>>;
  readonly assets: readonly unknown[];
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
}

export interface LegacyProjectLike {
  readonly fileVersion: 1 | 2;
  readonly graph: SoundGraph;
  readonly layout?: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly nodeNames?: Readonly<Record<Id, string>>;
  readonly sampleBindings?: Readonly<Record<Id, unknown>>;
  readonly assets?: readonly unknown[];
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: 'INVALID_SCHEMA', message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function migrateTrialToFormal(trial: CandidateProject): Result<FormalProject> {
  for (const call of trial.graph.nodes) {
    if (!call.moduleId.startsWith('anae.subgraph.')) continue;
    const definition = trial.subgraphDefinitions.find(item => item.id === call.moduleId && item.version === call.moduleVersion);
    if (definition === undefined) continue;
    const sampleNode = definition.nodes.find(node => node.moduleId === 'anae.sample-player');
    if (sampleNode !== undefined) {
      return failure(
        `Subgraph definition ${definition.id}@${definition.version} local node ${sampleNode.id} is an anae.sample-player; call ${call.id} cannot be migrated because the first subgraph scope does not support sample nodes inside a definition.`,
      );
    }
  }
  for (let index = 0; index < trial.graph.nodes.length; index += 1) {
    const node = trial.graph.nodes[index]!;
    if (node.moduleId === 'anae.sample-player') {
      return failure(
        `graph.nodes[${index}] (${node.id}) is an anae.sample-player, but the v3 trial candidate has no asset bytes or sample binding; migrating would lose the material.`,
      );
    }
  }
  return {
    ok: true,
    value: {
      format: formalFormat,
      fileVersion: formalFileVersion,
      graph: clone(trial.graph),
      layout: clone(trial.layout),
      nodeNames: {},
      sampleBindings: {},
      assets: [],
      subgraphDefinitions: clone(trial.subgraphDefinitions),
    },
  };
}

export function serializeFormalProject(project: FormalProject): string {
  return JSON.stringify(project, null, 2);
}

/**
 * Detect a v4 project before running its full validation.
 */
export function isFormalProjectText(text: string): boolean {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    return value !== null && typeof value === "object"
      && value.format === formalFormat && value.fileVersion === formalFileVersion;
  } catch {
    return false;
  }
}

export function migrateLegacyToFormal(project: LegacyProjectLike): FormalProject {
  return {
    format: formalFormat,
    fileVersion: formalFileVersion,
    graph: clone(project.graph),
    layout: clone(project.layout ?? {}),
    nodeNames: clone(project.nodeNames ?? {}),
    sampleBindings: clone(project.sampleBindings ?? {}),
    assets: clone(project.assets ?? []),
    subgraphDefinitions: [],
  };
}

/**
 * Read-only proof for the proposed v4 wrapper: the call graph and definitions
 * are the source of truth; the expanded graph is derived on read.
 */
export function parseFormalProject(
  text: string, definitions: readonly NodeDefinition[],
): Result<{ project: FormalProject; graph: SoundGraph }> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure('Formal project is not valid JSON.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return failure('Formal project must be an object.');
  }
  const record = value as Record<string, unknown>;
  if (record.format !== formalFormat) return failure('The file is not an ANAE formal project.');
  if (record.fileVersion !== formalFileVersion) {
    return failure(`Unsupported formal project file version: ${String(record.fileVersion)}.`);
  }
  if (!Array.isArray(record.subgraphDefinitions)) return failure('Formal project is missing subgraph definitions.');
  const candidateText = JSON.stringify({
    format: 'anae-subgraph-candidate',
    fileVersion: 3,
    graph: record.graph,
    layout: record.layout,
    subgraphDefinitions: record.subgraphDefinitions,
  });
  const candidate = parseCandidateProject(candidateText, definitions);
  if (!candidate.ok) return candidate;
  const source = candidate.value.source.graph;
  const metadata = parseProjectMetadata(record, source);
  if (!metadata.ok) return failure(metadata.error);
  const nodeIds = new Set(source.nodes.map(node => node.id));
  if (isRecord(record.nodeNames)) {
    for (const id of Object.keys(record.nodeNames)) {
      if (!nodeIds.has(id)) return failure(`nodeNames.${id} does not reference a node.`);
    }
  }
  if (isRecord(record.layout)) {
    for (const id of Object.keys(record.layout)) {
      if (id !== '$output' && !nodeIds.has(id)) return failure(`layout.${id} does not reference a node.`);
    }
  }
  if (isRecord(record.sampleBindings)) {
    for (const [id, binding] of Object.entries(record.sampleBindings)) {
      const node = source.nodes.find(item => item.id === id);
      if (node === undefined || node.moduleId !== 'anae.sample-player') {
        return failure(`sampleBindings.${id} does not reference a sample-player node.`);
      }
      if (!isRecord(binding) || typeof binding.assetId !== 'string') {
        return failure(`sampleBindings.${id} is invalid.`);
      }
      if (!metadata.metadata.assets.some(asset => asset.assetId === binding.assetId)) {
        return failure(`sampleBindings.${id}.assetId does not reference an embedded asset.`);
      }
    }
  }
  return {
    ok: true,
    value: {
      project: {
        format: formalFormat,
        fileVersion: formalFileVersion,
        graph: source,
        layout: metadata.metadata.layout,
        nodeNames: metadata.metadata.nodeNames,
        sampleBindings: metadata.metadata.sampleBindings,
        assets: metadata.metadata.assets,
        subgraphDefinitions: candidate.value.definitions,
      },
      graph: candidate.value.graph,
    },
  };
}