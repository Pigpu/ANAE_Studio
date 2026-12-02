import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection, ContractError, NodeDefinition, NodeInstance, SoundGraph } from "../../contracts/src/index.ts";
import { validateSoundGraph } from "./index.ts";

const definitions: readonly NodeDefinition[] = [
  {
    id: "anae.sine",
    version: "0.1.0",
    description: "Generates a sine tone.",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
    ],
  },
  {
    id: "anae.gain",
    version: "0.1.0",
    description: "Adjusts the audio level.",
    inputs: [{ id: "audioIn", kind: "audio" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "gain", description: "Amplitude", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true },
    ],
  },
];

const oscillator: NodeInstance = {
  id: "osc",
  moduleId: "anae.sine",
  moduleVersion: "0.1.0",
  parameters: { frequency: 440 },
};

const gain: NodeInstance = {
  id: "amp",
  moduleId: "anae.gain",
  moduleVersion: "0.1.0",
  parameters: { gain: 0.6 },
};

const connection: Connection = {
  id: "sine-to-gain",
  from: { nodeId: "osc", portId: "audioOut" },
  to: { nodeId: "amp", portId: "audioIn" },
};

const toneGraph: SoundGraph = {
  schemaVersion: "0.2.0",
  graphId: "soundgraph-test-tone",
  revision: 0,
  seed: 42,
  layers: [],
  nodes: [oscillator, gain],
  connections: [connection],
  timeline: [],
  output: { nodeId: "amp", portId: "audioOut" },
};

function expectRejection(graph: SoundGraph, code: ContractError["code"], message: RegExp): void {
  const result = validateSoundGraph(graph, definitions);
  if (result.ok) assert.fail("Expected the graph to be rejected.");
  assert.equal(result.error.code, code);
  assert.match(result.error.message, message);
}

test("accepts a 440 Hz oscillator connected to a gain node without editing the graph", () => {
  const input = structuredClone(toneGraph);
  assert.equal(validateSoundGraph(input, definitions).ok, true);
  assert.deepEqual(input, toneGraph);
});

test("accepts a node lock in schema 0.2.0 and rejects non-boolean lock states", () => {
  assert.equal(validateSoundGraph({ ...toneGraph, nodes: [{ ...oscillator, locked: true }, gain] }, definitions).ok, true);
  const invalid = { ...toneGraph, nodes: [{ ...oscillator, locked: "yes" } as unknown as NodeInstance, gain] };
  expectRejection(invalid, "INVALID_GRAPH", /non-boolean lock state/);
});

test("keeps reading legacy 0.1.0 graphs but rejects lock fields in them", () => {
  const legacy = { ...toneGraph, schemaVersion: "0.1.0" as const };
  assert.equal(validateSoundGraph(legacy, definitions).ok, true);
  expectRejection({ ...legacy, nodes: [{ ...oscillator, locked: false }, gain] }, "INVALID_SCHEMA", /cannot carry a lock/);
});

test("rejects an instance of an unknown module", () => {
  const graph = { ...toneGraph, nodes: [{ ...oscillator, moduleId: "anae.unknown" }, gain] };
  expectRejection(graph, "UNKNOWN_MODULE", /Unknown module anae\.unknown@/);
});

test("rejects a connection to a missing input port", () => {
  const graph = {
    ...toneGraph,
    connections: [{ ...connection, to: { ...connection.to, portId: "wrongInput" } }],
  };
  expectRejection(graph, "INVALID_GRAPH", /Invalid connection sine-to-gain/);
});

test("rejects an oscillator frequency outside its defined range", () => {
  const graph = { ...toneGraph, nodes: [{ ...oscillator, parameters: { frequency: 9000 } }, gain] };
  expectRejection(graph, "INVALID_GRAPH", /osc\.frequency.*outside its range/);
});
