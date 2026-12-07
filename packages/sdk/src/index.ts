import type { AnaeCore } from "../../anae-core/src/index.ts";
import type { AudioEngine, GraphRevision, PortDefinition, Renderer, Result, SoundGraph } from "../../contracts/src/index.ts";
import { effectiveInputPorts } from "../../soundgraph/src/index.ts";

// M2-R-04c candidate: read-only structure and module behaviour queries.
export {
  createGraphQuery, describeModuleBehavior, executionCapabilities, queryModuleBehavior, controlTargets,
  type GraphQuery, type GraphQueryConditions, type GraphQueryOptions,
} from "./query.ts";
export { builtinModuleBehaviors } from "./module-behaviors.ts";

// M2-R-14 candidate: public subgraph authoring, document, v4 project, unified
// catalog and layered query SDK. All additive; the existing preview engine and
// query entry points keep their approved behavior.
export * from "./subgraph-types.ts";
export * from "./subgraph-authoring.ts";
export * from "./subgraph-document.ts";
export * from "./project-v4.ts";
export * from "./subgraph-query.ts";
export * from "./module-discovery.ts";
export * from "./wav-decode.ts";
export * from "./subgraph-workspace.ts";

// M2-R-09: catalog view over the registered NodeDefinition list, backed by the
// same queryModuleBehavior() call an external consumer can make directly.
export {
  listModuleCatalog,
  type ModuleCatalog, type ModuleCatalogEntry, type ModuleCatalogPorts, type ModuleCatalogSummary,
} from "./module-catalog.ts";

export interface NodePorts {
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
}

type PreviewEngine = Pick<AudioEngine, "readGraph" | "listModules" | "describeModule" | "apply" | "startPreview" | "render">
  & Pick<AnaeCore, "lastCommit">
  & {
    listNodePorts(graphId: string, nodeId: string): Promise<Result<NodePorts>>;
  };

export function createPreviewEngine(
  core: AnaeCore,
  renderer: Pick<Renderer, "startPreview"> & Partial<Pick<Renderer, "render">>,
): PreviewEngine {
  function currentGraph(reference: GraphRevision): Result<SoundGraph> {
    const current = core.readGraph(reference.graphId);
    if (!current.ok) return current;
    if (reference.revision !== current.value.revision) {
      return { ok: false, error: { code: "REVISION_CONFLICT", message: "Rendering requires the current graph revision." } };
    }
    return current;
  }

  return {
    async readGraph(graphId) {
      return core.readGraph(graphId);
    },
    async listModules() {
      return core.listModules();
    },
    async describeModule(id, version) {
      return core.describeModule(id, version);
    },
    async listNodePorts(graphId, nodeId) {
      const graph = core.readGraph(graphId);
      if (!graph.ok) return graph;
      const node = graph.value.nodes.find(item => item.id === nodeId);
      if (node === undefined) {
        return { ok: false, error: { code: "NOT_FOUND", message: `Node ${nodeId} was not found.` } };
      }
      const modules = core.listModules();
      if (!modules.ok) return modules;
      const definition = modules.value.find(item => item.id === node.moduleId && item.version === node.moduleVersion);
      if (definition === undefined) {
        return { ok: false, error: { code: "UNKNOWN_MODULE", message: `Unknown module ${node.moduleId}@${node.moduleVersion}.` } };
      }
      const inputs = effectiveInputPorts(node, definition);
      if (!inputs.ok) return inputs;
      return { ok: true, value: { inputs: inputs.value, outputs: definition.outputs } };
    },
    async apply(command) {
      return core.apply(command);
    },
    async startPreview(request, signal) {
      const current = currentGraph(request.render.graph);
      if (!current.ok) return current;
      return renderer.startPreview({ ...request, render: { ...request.render, graph: current.value } }, signal);
    },
    async render(request, context) {
      if (renderer.render === undefined) {
        return { ok: false, error: { code: "UNSUPPORTED_CAPABILITY", message: "This renderer does not support offline rendering." } };
      }
      const current = currentGraph(request.graph);
      if (!current.ok) return current;
      return renderer.render({ ...request, graph: current.value }, context);
    },
    lastCommit: core.lastCommit,
  };
}
