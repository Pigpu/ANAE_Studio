import type { SoundGraph } from "../../../packages/contracts/src/index.ts";
import { validateSoundGraph } from "../../../packages/soundgraph/src/index.ts";
import { modules, toneGraph } from "./example.ts";

export const validationExamples = {
  valid: {
    label: "正常配方（440 Hz）",
    createGraph: () => toneGraph,
  },
  unknownModule: {
    label: "振荡器引用未知模块",
    createGraph: () => ({
      ...toneGraph,
      nodes: toneGraph.nodes.map((node) => node.id === "osc" ? { ...node, moduleId: "anae.unknown" } : node),
    }),
  },
  wrongPort: {
    label: "连线接到不存在的输入口",
    createGraph: () => ({
      ...toneGraph,
      connections: toneGraph.connections.map((connection) => connection.id === "sine-to-gain"
        ? { ...connection, to: { ...connection.to, portId: "wrongInput" } }
        : connection),
    }),
  },
  invalidFrequency: {
    label: "频率越界（9000 Hz）",
    createGraph: () => ({
      ...toneGraph,
      nodes: toneGraph.nodes.map((node) => node.id === "osc"
        ? { ...node, parameters: { ...node.parameters, frequency: 9000 } }
        : node),
    }),
  },
} satisfies Record<string, { label: string; createGraph(): SoundGraph }>;

export type ValidationExample = keyof typeof validationExamples;

export function checkValidationExample(example: ValidationExample) {
  const graph = structuredClone(validationExamples[example].createGraph());
  return validateSoundGraph(graph, modules);
}
