// M2-R-14 candidate: one public module catalog entry point over built-in DSP
// modules, plugin-manifest modules and versioned subgraph definitions.
//
// The catalog keeps four layers separate so a consumer can tell facts from
// claims from evidence from taste:
//   structure  - ports, parameters and internal shape (read from declarations);
//   declared   - what the declaration claims (plugin manifest capabilities);
//   measured   - the same answer queryModuleBehavior() returns; subgraphs are
//                `structural` and can never claim a measurement they do not have;
//   labels     - descriptive/subjective tags.
//
// The result is detached and deep-frozen, and the measured layer reuses
// listModuleCatalog so it cannot disagree with the per-module query.

import type {
  Id, MeasurementScope, ModuleBehavior, ModuleBehaviorQuery, NodeDefinition, PluginManifest, Version,
} from "../../contracts/src/index.ts";
import {
  subgraphCallDefinition, validateSubgraphDefinition, type SubgraphDefinition,
} from "../../soundgraph/src/index.ts";
import { builtinModuleBehaviors } from "./module-behaviors.ts";
import { listModuleCatalog, type ModuleCatalogEntry } from "./module-catalog.ts";
import { builtinModuleDefinitions, bundledPluginManifests } from "./builtin-modules.ts";
import { definitionFactsOf } from "./subgraph-document.ts";
import type { GraphQueryConditions } from "./query.ts";
import type {
  UnifiedModuleCatalog, UnifiedModuleCatalogEntry, UnifiedModuleCatalogOptions,
} from "./subgraph-types.ts";

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  return value;
}

function snapshot<T>(value: T): T {
  return deepFreeze(JSON.parse(JSON.stringify(value)) as T);
}

function moduleKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

function measuredLayer(entry: ModuleCatalogEntry): UnifiedModuleCatalogEntry["measured"] {
  return {
    status: entry.status,
    reason: entry.unverifiedReason,
    diagnostic: entry.diagnostic,
    evidenceIds: entry.evidenceIds,
    measuredScopes: entry.measuredScopes as readonly MeasurementScope[],
    limitations: entry.limitations,
    behavior: entry.behavior as ModuleBehavior | null,
  };
}

function declarationEntry(
  definition: NodeDefinition,
  source: "builtin" | "plugin",
  plugin: { readonly id: Id; readonly version: Version } | null,
  manifest: PluginManifest | null,
): UnifiedModuleCatalogEntry {
  return {
    moduleId: definition.id,
    moduleVersion: definition.version,
    source,
    plugin,
    structure: {
      ports: { inputs: definition.inputs, outputs: definition.outputs },
      parameters: definition.parameters,
      internal: null,
    },
    declared: {
      backendIds: manifest?.backendIds ?? [],
      realtime: manifest?.realtime ?? null,
      offline: manifest?.offline ?? null,
      category: manifest?.category ?? null,
      automatableParameters: definition.parameters
        .filter((parameter) => parameter.automatable)
        .map((parameter) => parameter.id),
      inputKinds: [...new Set(definition.inputs.map((port) => port.kind))],
      outputKinds: [...new Set(definition.outputs.map((port) => port.kind))],
    },
    measured: {
      status: "structural",
      reason: null,
      diagnostic: null,
      evidenceIds: [],
      measuredScopes: [],
      limitations: [],
      behavior: null,
    },
    labels: {
      description: definition.description,
      role: null,
      tags: source === "builtin" ? ["builtin", "dsp"] : ["plugin", "dsp"],
    },
  };
}

function catalogEntry(
  definition: NodeDefinition,
  entry: ModuleCatalogEntry,
  source: "builtin" | "plugin",
  plugin: { readonly id: Id; readonly version: Version } | null,
  manifest: PluginManifest | null,
): UnifiedModuleCatalogEntry {
  const base = declarationEntry(definition, source, plugin, manifest);
  return {
    ...base,
    measured: measuredLayer(entry),
    labels: {
      ...base.labels,
      role: entry.behavior?.role ?? null,
      tags: source === "builtin"
        ? ["builtin", "dsp", ...(entry.behavior?.role === undefined ? [] : [entry.behavior.role])]
        : ["plugin", manifest?.category ?? "plugin", ...(entry.behavior?.role === undefined ? [] : [entry.behavior.role])],
    },
  };
}

function entryFromSubgraph(
  definition: SubgraphDefinition, allDefinitions: readonly SubgraphDefinition[],
): UnifiedModuleCatalogEntry {
  const call = subgraphCallDefinition(definition);
  const facts = definitionFactsOf(definition);
  let validationDiagnostic: string | null = null;
  try {
    const validation = validateSubgraphDefinition(definition, undefined, allDefinitions);
    if (!validation.ok) validationDiagnostic = validation.error.message;
  } catch (error) {
    validationDiagnostic = error instanceof Error ? error.message : "unreadable definition";
  }
  return {
    moduleId: call.id,
    moduleVersion: call.version,
    source: "subgraph",
    plugin: null,
    structure: {
      ports: { inputs: call.inputs, outputs: call.outputs },
      parameters: call.parameters,
      internal: {
        nodeCount: facts.internalNodeCount,
        connectionCount: facts.internalConnectionCount,
        dependencies: facts.dependencies,
        sampleAssetIds: facts.sampleAssetIds,
      },
    },
    declared: {
      backendIds: [],
      realtime: null,
      offline: null,
      category: null,
      automatableParameters: call.parameters
        .filter((parameter) => parameter.automatable)
        .map((parameter) => parameter.id),
      inputKinds: [...new Set(call.inputs.map((port) => port.kind))],
      outputKinds: [...new Set(call.outputs.map((port) => port.kind))],
    },
    measured: {
      status: "structural",
      reason: null,
      diagnostic: validationDiagnostic,
      evidenceIds: [],
      measuredScopes: [],
      limitations: [],
      behavior: null,
    },
    labels: {
      description: call.description,
      role: null,
      tags: ["subgraph"],
    },
  };
}

/**
 * One catalog entry per exact `id@version` across built-in modules, plugin
 * manifest modules and subgraph definitions. Built-in and plugin DSP entries
 * reuse the behaviour catalog; subgraph entries are always `structural`.
 */
export function listUnifiedModuleCatalog(options: UnifiedModuleCatalogOptions = {}): UnifiedModuleCatalog {
  const modules = options.modules ?? builtinModuleDefinitions;
  const plugins = options.plugins ?? bundledPluginManifests;
  const definitions = options.subgraphDefinitions ?? [];
  const backendId = options.backendId ?? "webaudio";
  const conditions: GraphQueryConditions = options.conditions ?? {};
  const records = options.behaviors ?? builtinModuleBehaviors;

  const pluginModules: { definition: NodeDefinition; manifest: PluginManifest }[] = [];
  for (const manifest of plugins) {
    for (const definition of manifest.modules) pluginModules.push({ definition, manifest });
  }
  const declaredDefinitions = [...modules, ...pluginModules.map((item) => item.definition)];
  const catalog = listModuleCatalog(declaredDefinitions, backendId, conditions, records);
  const catalogByKey = new Map(catalog.entries.map((entry) => [
    moduleKey(entry.moduleId, entry.moduleVersion), entry,
  ]));
  const declaredByKey = new Map(declaredDefinitions.map((definition) => [
    moduleKey(definition.id, definition.version), definition,
  ]));
  const pluginByKey = new Map(pluginModules.map((item) => [
    moduleKey(item.definition.id, item.definition.version), item.manifest,
  ]));

  const entries: UnifiedModuleCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const definition of modules) {
    const key = moduleKey(definition.id, definition.version);
    if (seen.has(key)) continue;
    seen.add(key);
    const catalogValue = catalogByKey.get(key);
    const measuredEntry = catalogValue !== undefined;
    entries.push(measuredEntry
      ? catalogEntry(definition, catalogValue, "builtin", null, null)
      : declarationEntry(definition, "builtin", null, null));
  }
  for (const { definition, manifest } of pluginModules) {
    const key = moduleKey(definition.id, definition.version);
    if (seen.has(key)) continue;
    seen.add(key);
    const catalogValue = catalogByKey.get(key);
    entries.push(catalogValue !== undefined
      ? catalogEntry(definition, catalogValue, "plugin", { id: manifest.id, version: manifest.version }, manifest)
      : declarationEntry(definition, "plugin", { id: manifest.id, version: manifest.version }, manifest));
  }
  for (const definition of definitions) {
    const key = moduleKey(definition.id, definition.version);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entryFromSubgraph(definition, definitions));
  }
  void declaredByKey;
  void pluginByKey;

  const summary = {
    total: entries.length,
    builtin: entries.filter((entry) => entry.source === "builtin").length,
    plugin: entries.filter((entry) => entry.source === "plugin").length,
    subgraph: entries.filter((entry) => entry.source === "subgraph").length,
    verified: entries.filter((entry) => entry.measured.status === "verified").length,
    limited: entries.filter((entry) => entry.measured.status === "limited").length,
    unverified: entries.filter((entry) => entry.measured.status === "unverified").length,
    structural: entries.filter((entry) => entry.measured.status === "structural").length,
  };
  return snapshot({ backendId, conditions: conditions.mode ?? null, entries, summary });
}

/** Exact `id@version` lookup in a unified catalog. */
export function findUnifiedModuleEntry(
  catalog: UnifiedModuleCatalog, id: Id, version: Version,
): UnifiedModuleCatalogEntry | null {
  const entry = catalog.entries.find((item) => item.moduleId === id && item.moduleVersion === version);
  return entry === undefined ? null : snapshot(entry);
}

export type { ModuleBehaviorQuery };
export { builtinModuleDefinitions, bundledPluginManifests };