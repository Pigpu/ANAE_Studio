// M2-R-14 candidate: layered, read-only subgraph query surface.
//
// Answers, from one authored graph plus its exact definition catalog:
//   * which call instances exist and which definition version each uses;
//   * exact-version definition usage and the dependency edges/closure;
//   * instance paths and local ids behind the expansion (expandSubgraphsWithSources);
//   * public parameters, control sources/targets, and the plain expanded graph.
//
// Every result is a detached deep-frozen copy. Nothing here mutates or caches
// the input, and expansion failures are surfaced as a located diagnostic
// instead of throwing.

import type {
  GraphQueryControlLink, GraphQueryPublicParameter, Id, NodeDefinition, SoundGraph,
} from "../../contracts/src/index.ts";
import {
  expandSubgraphsWithSources, isSubgraphModuleId, normalizeSubgraphDefinition,
  type SubgraphDefinition, type SubgraphExpansion, type SubgraphNodeSource,
} from "../../soundgraph/src/index.ts";
import { modulesWithDefinitions, moduleFor } from "./subgraph-authoring.ts";
import {
  definitionCatalogFacts, definitionDependencyClosure, definitionFactsOf,
} from "./subgraph-document.ts";
import { createGraphQuery } from "./query.ts";
import type {
  ProjectDiagnostic, SubgraphDefinitionFacts, SubgraphDependencyEdge, SubgraphInstanceView, SubgraphQuery,
  VersionedDefinitionRef,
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

/** Build the layered read-only query for one graph + exact definition catalog. */
export function createSubgraphQuery(
  graph: SoundGraph,
  definitions: readonly SubgraphDefinition[],
  modules: readonly NodeDefinition[],
): SubgraphQuery {
  const allModules = modulesWithDefinitions(modules, definitions);
  const baseQuery = createGraphQuery(graph, modules, { subgraphCatalog: definitions });
  const definitionsByKey = new Map(definitions.map((definition) => {
    const normalized = normalizeSubgraphDefinition(definition);
    return [`${normalized.id}@${normalized.version}`, normalized] as const;
  }));
  let expansion: { readonly value: SubgraphExpansion } | { readonly diagnostic: ProjectDiagnostic } | null = null;

  function expansionResult(): { readonly value: SubgraphExpansion } | { readonly diagnostic: ProjectDiagnostic } {
    if (expansion !== null) return expansion;
    try {
      const expanded = expandSubgraphsWithSources(graph, definitions, allModules, {
        requireInputsConnected: false,
        requireSamplesBound: false,
      });
      expansion = expanded.ok
        ? { value: { graph: snapshot(expanded.value.graph), sources: snapshot(expanded.value.sources) } }
        : { diagnostic: snapshot({
          code: expanded.error.code,
          message: expanded.error.message,
          ...(expanded.error.path === undefined ? {} : { path: expanded.error.path }),
        }) };
    } catch (error) {
      expansion = {
        diagnostic: snapshot({
          code: "INVALID_GRAPH" as const,
          message: `The graph could not be expanded: ${error instanceof Error ? error.message : "unreadable"}.`,
        }),
      };
    }
    return expansion;
  }

  function instanceOf(nodeId: Id): SubgraphInstanceView | null {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId);
    if (node === undefined || !isSubgraphModuleId(node.moduleId)) return null;
    const definition = definitionsByKey.get(`${node.moduleId}@${node.moduleVersion}`);
    const callModule = definition === undefined ? undefined : allModules.find((candidate) => (
      candidate.id === node.moduleId && candidate.version === node.moduleVersion
    ));
    const publicParameters: Record<Id, number> = {};
    for (const parameter of definition?.parameters ?? []) {
      publicParameters[parameter.id] = node.parameters[parameter.id] ?? parameter.default;
    }
    return snapshot({
      callNodeId: node.id,
      definitionId: node.moduleId,
      definitionVersion: node.moduleVersion,
      layerId: node.layerId ?? null,
      locked: node.locked === true,
      publicParameters,
      inputs: callModule?.inputs ?? [],
      outputs: callModule?.outputs ?? [],
      incomingConnectionIds: graph.connections
        .filter((connection) => connection.to.nodeId === node.id)
        .map((connection) => connection.id),
      outgoingConnectionIds: graph.connections
        .filter((connection) => connection.from.nodeId === node.id)
        .map((connection) => connection.id),
      definitionAvailable: definition !== undefined,
    });
  }

  const query: SubgraphQuery = {
    graphId: graph.graphId,
    graphRevision: graph.revision,
    instances() {
      return snapshot(graph.nodes
        .filter((node) => isSubgraphModuleId(node.moduleId))
        .map((node) => instanceOf(node.id)!));
    },
    instance(callNodeId) {
      return instanceOf(callNodeId);
    },
    definitionUsage(id, version) {
      return snapshot(graph.nodes
        .filter((node) => node.moduleId === id && (version === undefined || node.moduleVersion === version))
        .map((node) => instanceOf(node.id)!));
    },
    definitions() {
      return snapshot(definitionCatalogFacts(definitions).facts);
    },
    definitionFacts(id, version) {
      const definition = definitionsByKey.get(`${id}@${version}`);
      return definition === undefined ? null : snapshot(definitionFactsOf(definition));
    },
    dependencyEdges() {
      return snapshot(definitionCatalogFacts(definitions).edges);
    },
    dependencyClosure(id, version) {
      return snapshot(definitionDependencyClosure(definitions, id, version));
    },
    expansionSources() {
      const result = expansionResult();
      return "value" in result ? snapshot(result.value.sources) : [];
    },
    instancePaths(callNodeId) {
      const result = expansionResult();
      if (!("value" in result)) return [];
      return snapshot(result.value.sources.filter((source) => (
        callNodeId === undefined || source.instancePath[0] === callNodeId
      )));
    },
    sourcesForExpandedNode(expandedNodeId) {
      const result = expansionResult();
      if (!("value" in result)) return null;
      const source = result.value.sources.find((item: SubgraphNodeSource) => item.expandedNodeId === expandedNodeId);
      return source === undefined ? null : snapshot(source);
    },
    publicParameters() {
      return baseQuery.publicParameters();
    },
    controlSources() {
      return baseQuery.controlSources();
    },
    controlTargets(callNodeId) {
      return baseQuery.controlTargets(callNodeId);
    },
    expandedGraph() {
      const result = expansionResult();
      if (!("value" in result)) return snapshot(graph);
      return snapshot(result.value.graph);
    },
    expansionDiagnostic() {
      const result = expansionResult();
      return "diagnostic" in result ? snapshot(result.diagnostic) : null;
    },
  };
  return Object.freeze(query);
}

/** Definition-level facts for one catalog without building a full query. */
export function catalogDefinitionFacts(definitions: readonly SubgraphDefinition[]): {
  readonly facts: readonly SubgraphDefinitionFacts[];
  readonly edges: readonly SubgraphDependencyEdge[];
  readonly diagnostics: readonly ProjectDiagnostic[];
} {
  return snapshot(definitionCatalogFacts(definitions));
}

/** Exact-version dependency closure for one definition. */
export function catalogDependencyClosure(
  definitions: readonly SubgraphDefinition[], id: Id, version: string,
): readonly VersionedDefinitionRef[] {
  return snapshot(definitionDependencyClosure(definitions, id, version));
}
