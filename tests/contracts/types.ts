import type {
  AudioEngine, EngineCommand, ExecutionEvent, NodeDefinition, Renderer, Runtime, SoundGraph,
} from "../../packages/contracts/src/index";

const tone: NodeDefinition = {
  id: "example.tone",
  version: "0.1.0",
  description: "A tone",
  inputs: [{ id: "gate", kind: "event" }],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [
    { id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
  ],
};
const graph: SoundGraph = {
  schemaVersion: "0.2.0", graphId: "draft-tone", revision: 0, seed: 42,
  layers: [],
  nodes: [{ id: "osc", moduleId: tone.id, moduleVersion: tone.version, parameters: { frequency: 440 }, locked: false }],
  connections: [],
  timeline: [{ id: "hit", type: "trigger", timeSeconds: 0, target: { nodeId: "osc", portId: "gate" } }],
  output: { nodeId: "osc", portId: "audioOut" },
};
const change: EngineCommand = {
  schemaVersion: "0.2.0", type: "graph.apply", commandId: "edit-1", graphId: graph.graphId,
  expectedRevision: graph.revision, operations: [{ type: "parameter.set", nodeId: "osc", parameterId: "frequency", value: 880 }],
};
const lock: EngineCommand = {
  schemaVersion: "0.2.0", type: "graph.apply", commandId: "lock-1", graphId: graph.graphId,
  expectedRevision: graph.revision, operations: [{ type: "node.lock.set", nodeId: "osc", locked: true }],
};
const event: ExecutionEvent = {
  schemaVersion: "0.2.0", taskId: "task-1", sequence: 2, type: "graph.committed",
  payload: { graphId: graph.graphId, revision: 1, commandId: change.commandId, operations: change.operations },
};

const invalidCommand: EngineCommand = {
  ...change,
  // @ts-expect-error Commands require at least one operation.
  operations: [],
};

// @ts-expect-error A render progress event must carry render progress fields.
const invalidEvent: ExecutionEvent = { ...event, type: "render.progress" };

declare const mock: Runtime;
declare const real: Runtime;
const getEngine = (useMock: boolean): AudioEngine => (useMock ? mock : real).engine;

declare const renderer: Renderer;
const preview = renderer.startPreview({ render: { graph, durationSeconds: 0.2, sampleRateHz: 48000, channels: 1 }, gain: 0.05 });
void [getEngine, invalidCommand, invalidEvent, preview, lock];
