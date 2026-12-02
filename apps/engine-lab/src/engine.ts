import { createAnaeCore } from "../../../packages/anae-core/src/index.ts";
import { createPluginRegistry } from "../../../packages/plugin-sdk/src/index.ts";
import { createWebAudioRenderer } from "../../../packages/renderer-webaudio/src/index.ts";
import { createPreviewEngine } from "../../../packages/sdk/src/index.ts";
import type { SoundGraph } from "../../../packages/contracts/src/index.ts";
import { modules, toneGraph, triangleGraph } from "./example.ts";
import { trianglePlugin } from "./triangle-plugin.ts";

const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>("webaudio", modules);
const registered = registry.register(trianglePlugin);
if (!registered.ok) throw new Error(registered.error.message);
const definitions = registry.definitions();

const wavFiles = new Map<string, Blob>();
const renderer = createWebAudioRenderer((wav) => {
  const id = crypto.randomUUID();
  wavFiles.set(id, wav);
  return id;
}, registry.resolveRenderer);

function createExampleEngine(graph: SoundGraph) {
  const core = createAnaeCore(graph, definitions);
  if (!core.ok) throw new Error(core.error.message);
  return createPreviewEngine(core.value, renderer);
}

export const engine = createExampleEngine(toneGraph);
export const triangleEngine = createExampleEngine(triangleGraph);

export function takeWav(id: string): Blob | undefined {
  const wav = wavFiles.get(id);
  wavFiles.delete(id);
  return wav;
}
