import type { Id, NodeDefinition, Plugin, PluginRegistry, Version } from "../../contracts/src/index.ts";

type RendererBinding<TContext, TNode> = NonNullable<Plugin<TContext, TNode>["renderer"]>;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function moduleKey(id: Id, version: Version): string {
  return `${id}@${version}`;
}

function validDefinition(definition: NodeDefinition): boolean {
  if (!definition || typeof definition.id !== "string" || !idPattern.test(definition.id)
    || typeof definition.version !== "string" || !versionPattern.test(definition.version)
    || typeof definition.description !== "string" || !definition.description.trim()
    || !Array.isArray(definition.inputs) || !Array.isArray(definition.outputs)
    || !Array.isArray(definition.parameters)) return false;

  for (const ports of [definition.inputs, definition.outputs]) {
    if (ports.some((port) => !port || typeof port.id !== "string" || !idPattern.test(port.id)
      || !["audio", "control", "event"].includes(port.kind))
      || new Set(ports.map((port) => port.id)).size !== ports.length) return false;
  }
  return definition.parameters.every((parameter) => parameter && typeof parameter.id === "string"
    && idPattern.test(parameter.id) && typeof parameter.description === "string" && Boolean(parameter.description.trim())
    && ["Hz", "s", "dB", "linear", "ratio", "semitone", "unitless"].includes(parameter.unit)
    && typeof parameter.automatable === "boolean"
    && [parameter.minimum, parameter.default, parameter.maximum].every(Number.isFinite)
    && parameter.minimum <= parameter.default && parameter.default <= parameter.maximum)
    && new Set(definition.parameters.map((parameter) => parameter.id)).size === definition.parameters.length;
}

export function createPluginRegistry<TContext, TNode>(backendId: Id, builtins: readonly NodeDefinition[] = []) {
  const definitions = new Map(builtins.map((definition) => [
    moduleKey(definition.id, definition.version), structuredClone(definition),
  ]));
  const renderers = new Map<string, RendererBinding<TContext, TNode>["createNode"]>();
  const plugins = new Set<string>();
  const registry: PluginRegistry<TContext, TNode> = {
    register({ manifest, renderer }) {
      if (!manifest || manifest.schemaVersion !== "0.1.0" || manifest.pluginApiVersion !== "0.1.0"
        || !Array.isArray(manifest.modules) || manifest.modules.length === 0
        || !Array.isArray(manifest.backendIds) || typeof manifest.id !== "string" || !idPattern.test(manifest.id)
        || typeof manifest.version !== "string" || !versionPattern.test(manifest.version)) {
        return { ok: false, error: { code: "INVALID_SCHEMA", message: "Invalid or empty plugin manifest." } };
      }
      if (renderer?.backendId !== backendId || typeof renderer.createNode !== "function"
        || !manifest.backendIds.includes(backendId) || !manifest.realtime || !manifest.offline) {
        return { ok: false, error: { code: "UNSUPPORTED_CAPABILITY", message: "This host requires live and offline rendering." } };
      }

      const pluginKey = moduleKey(manifest.id, manifest.version);
      const proposed = new Map<string, NodeDefinition>();
      for (const definition of manifest.modules) {
        if (!validDefinition(definition)) {
          return { ok: false, error: { code: "INVALID_SCHEMA", message: "Invalid module definition." } };
        }
        const key = moduleKey(definition.id, definition.version);
        if (plugins.has(pluginKey) || definitions.has(key) || proposed.has(key)) {
          return { ok: false, error: { code: "INVALID_GRAPH", message: `Plugin or module already registered: ${key}.` } };
        }
        proposed.set(key, structuredClone(definition));
      }
      const createNode = renderer.createNode.bind(renderer);
      plugins.add(pluginKey);
      for (const [key, definition] of proposed) {
        definitions.set(key, definition);
        renderers.set(key, createNode);
      }
      return { ok: true, value: structuredClone([...proposed.values()]) };
    },
  };

  return {
    ...registry,
    definitions: () => structuredClone([...definitions.values()]),
    resolveRenderer: (id: Id, version: Version) => renderers.get(moduleKey(id, version)),
  };
}
