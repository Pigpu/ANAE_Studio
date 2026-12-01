import type { AnaeCore } from "../../anae-core/src/index.ts";
import type { AudioEngine, GraphRevision, Renderer, Result, SoundGraph } from "../../contracts/src/index.ts";

type PreviewEngine = Pick<AudioEngine, "readGraph" | "listModules" | "describeModule" | "apply" | "startPreview" | "render">
  & Pick<AnaeCore, "lastCommit">;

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
