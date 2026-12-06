import type { Id, NodeDefinition, Result, SoundGraph } from '../../../packages/contracts/src/index.ts';
import { subgraphSampleBindings, type SubgraphDefinition } from '../../../packages/soundgraph/src/index.ts';
import {
  parseCandidateProject, type CandidateLayoutPoint, type CandidateProject,
} from "./subgraph-project.ts";
import { parseProjectMetadata } from "./project-file.ts";
import type { SampleAsset, SampleBinding } from "./samples.ts";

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
        `Subgraph definition ${definition.id}@${definition.version} local node ${sampleNode.id} is an anae.sample-player; call ${call.id} cannot be migrated because the v3 trial candidate has no asset bytes or sample binding for internal samples. Keep the material and save as a v4 formal project with schemaVersion 0.3.0 definitions.`,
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
 * M2-R-13: the content identities a v4 project must embed because its subgraph
 * definitions reference them. Deduplicated in definition order; every id is
 * used by at least one sample slot, so saving must not drop it.
 */
export function definitionSampleAssetIds(definitions: readonly SubgraphDefinition[]): readonly Id[] {
  const ids: Id[] = [];
  const seen = new Set<Id>();
  for (const definition of definitions) {
    for (const sample of subgraphSampleBindings(definition)) {
      if (sample.assetId === undefined || seen.has(sample.assetId)) continue;
      seen.add(sample.assetId);
      ids.push(sample.assetId);
    }
  }
  return ids;
}

/**
 * M2-R-13: rewrite definition sample slots from a declared asset id to the
 * content id the session actually resolved (05f placeholder-id compatibility).
 * Only in-memory values change; the source file is never modified.
 */
export function remapDefinitionSampleAssets(
  definitions: readonly SubgraphDefinition[],
  resolved: ReadonlyMap<string, { readonly assetId: string }>,
): readonly SubgraphDefinition[] {
  return definitions.map(definition => {
    if (definition.schemaVersion !== "0.3.0" || definition.samples === undefined) return definition;
    return {
      ...definition,
      samples: definition.samples.map(sample => {
        if (sample.assetId === undefined) return sample;
        const asset = resolved.get(sample.assetId);
        return asset === undefined || asset.assetId === sample.assetId
          ? sample
          : { ...sample, assetId: asset.assetId };
      }),
    };
  });
}

/**
 * M2-R-13c: resolve the sample usage of one formal project from the bytes that
 * project itself embedded. The helper is deliberately pure and has no access to
 * the session sample cache, so a missing asset gives the same result in a cold
 * page and in a page that previously opened a complete project. Material that a
 * v4 file references but does not embed stays missing; the renderer then
 * reports the usual located INVALID_GRAPH.
 */
export interface FormalProjectSampleUsage {
  readonly nodes: SoundGraph["nodes"];
  readonly bindings: ReadonlyMap<Id, SampleAsset>;
  readonly resolvedBindings: Readonly<Record<Id, SampleBinding>>;
  readonly remappedDefinitions: readonly SubgraphDefinition[];
  readonly trialSampleAssets: ReadonlyMap<Id, SampleAsset>;
  readonly missingBinding?: string;
  readonly missingInternalSamples: readonly Id[];
}

export function resolveFormalProjectSampleUsage(
  project: FormalProject,
  resolvedAssets: ReadonlyMap<Id, SampleAsset>,
): FormalProjectSampleUsage {
  // File references can use declared aliases or content ids. Both indexes
  // contain only assets decoded from the current file.
  const resolvedByContent = new Map<Id, SampleAsset>();
  for (const asset of resolvedAssets.values()) resolvedByContent.set(asset.assetId, asset);
  const resolveAsset = (declaredId: Id): SampleAsset | undefined => (
    resolvedAssets.get(declaredId) ?? resolvedByContent.get(declaredId)
  );
  const formalBindings = project.sampleBindings as Readonly<Record<Id, Partial<SampleBinding>>>;
  const bindings = new Map<Id, SampleAsset>();
  const resolvedBindings: Record<Id, SampleBinding> = {};
  let missingBinding: string | undefined;
  const nodes = project.graph.nodes.map((node) => {
    if (node.moduleId !== "anae.sample-player") return node;
    const binding = formalBindings[node.id];
    if (binding === undefined) return node;
    const declaredId = typeof binding.assetId === "string" ? binding.assetId : "";
    const asset = declaredId.length === 0 ? undefined : resolveAsset(declaredId);
    if (asset === undefined) {
      missingBinding = `${node.id} 绑定的素材 ${binding.name || declaredId || "?"}`;
      return node;
    }
    resolvedBindings[node.id] = {
      assetId: asset.assetId,
      name: typeof binding.name === "string" && binding.name.length > 0 ? binding.name : asset.name,
      sampleRate: asset.sampleRate,
      durationSeconds: asset.durationSeconds,
      channels: asset.channels.length,
    };
    bindings.set(node.id, asset);
    return { ...node, parameters: { ...node.parameters, sampleId: asset.handle } };
  });
  // Resolve each original slot reference once. A verified content id can
  // also be a file alias for different bytes, so keep the resolved asset
  // when rewriting the slots and populating the content-keyed runtime map.
  const assetsBySlotReference = new Map<Id, SampleAsset>();
  const trialSampleAssets = new Map<Id, SampleAsset>();
  const missingInternalSamples: Id[] = [];
  for (const reference of definitionSampleAssetIds(project.subgraphDefinitions)) {
    const asset = resolveAsset(reference);
    if (asset === undefined) {
      missingInternalSamples.push(reference);
      continue;
    }
    assetsBySlotReference.set(reference, asset);
    trialSampleAssets.set(asset.assetId, asset);
  }
  const remappedDefinitions = remapDefinitionSampleAssets(project.subgraphDefinitions, assetsBySlotReference);
  return {
    nodes, bindings, resolvedBindings, remappedDefinitions, trialSampleAssets,
    ...(missingBinding === undefined ? {} : { missingBinding }),
    missingInternalSamples,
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