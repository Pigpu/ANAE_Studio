import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from "../../contracts/src/index.ts";
import { createAnaeCore } from "./index.ts";

const graphId = "core-test-tone";
const nodeId = "osc";
const frequencyParameter = "frequency";

const definitions: readonly NodeDefinition[] = [{
  id: "anae.sine",
  version: "0.1.0",
  description: "Generates a sine tone.",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [
    { id: frequencyParameter, description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
  ],
}, {
  id: "anae.gain",
  version: "0.1.0",
  description: "Scales an audio signal.",
  inputs: [{ id: "audioIn", kind: "audio" }],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [
    { id: "gain", description: "Amplitude", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true },
  ],
}];

const initialGraph: SoundGraph = {
  schemaVersion: "0.2.0",
  graphId,
  revision: 0,
  seed: 42,
  layers: [{ id: "tone", name: "Tone", locked: false }],
  nodes: [{ id: nodeId, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "tone", parameters: { frequency: 440 } }],
  connections: [],
  timeline: [],
  output: { nodeId, portId: "audioOut" },
};

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function frequencyOf(graph: SoundGraph) {
  return graph.nodes.find((node) => node.id === nodeId)?.parameters[frequencyParameter];
}

function changeFrequency(commandId: string, expectedRevision: number, value: number): EngineCommand {
  return {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId, expectedRevision,
    operations: [{ type: "parameter.set", nodeId, parameterId: frequencyParameter, value }],
  };
}

function removeNode(commandId: string, expectedRevision: number, id: string): EngineCommand {
  return {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId, expectedRevision,
    operations: [{ type: "node.remove", nodeId: id }],
  };
}

function lockNode(commandId: string, expectedRevision: number, id: string, locked: boolean): EngineCommand {
  return {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId, expectedRevision,
    operations: [{ type: "node.lock.set", nodeId: id, locked }],
  };
}

function gainNode(id: string, gain: number, layerId = "tone") {
  return { id, moduleId: "anae.gain", moduleVersion: "0.1.0", layerId, parameters: { gain } };
}

function chainedGraph(): SoundGraph {
  return {
    ...initialGraph,
    nodes: [...initialGraph.nodes, gainNode("amp", 0.5)],
    connections: [{ id: "osc-to-amp", from: { nodeId, portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } }],
    output: { nodeId: "amp", portId: "audioOut" },
  };
}

function lockedTargetGraph(): SoundGraph {
  return {
    ...initialGraph,
    layers: [
      { id: "tone", name: "Tone", locked: false },
      { id: "locked", name: "Locked", locked: true },
    ],
    nodes: [
      { id: nodeId, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "tone", parameters: { frequency: 440 } },
      gainNode("locked-amp", 0.5, "locked"),
    ],
    connections: [{ id: "osc-locked-amp", from: { nodeId, portId: "audioOut" }, to: { nodeId: "locked-amp", portId: "audioIn" } }],
    output: { nodeId: "locked-amp", portId: "audioOut" },
  };
}

test("saves a legal edit as the next revision and records the committed operation", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions));
  const before = valueOf(core.readGraph(graphId));
  const command = changeFrequency("raise-pitch", 0, 880);

  const saved = valueOf(core.apply(command));
  assert.equal(frequencyOf(before), 440);
  assert.equal(frequencyOf(saved), 880);
  assert.equal(saved.revision, 1);
  assert.deepEqual(core.readGraph(graphId), { ok: true, value: saved });
  assert.deepEqual(core.lastCommit(), {
    schemaVersion: "0.2.0", taskId: "raise-pitch", sequence: 1, type: "graph.committed",
    payload: { graphId, revision: 1, commandId: "raise-pitch", operations: command.operations },
  });
});

test("rejects an invalid batch without keeping its earlier edit", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions));
  const first = changeFrequency("invalid-batch", 0, 880);
  const invalid = changeFrequency("invalid-frequency", 0, 9000);

  const result = core.apply({ ...first, operations: [first.operations[0], invalid.operations[0]] });
  assert.equal(!result.ok && result.error.code, "INVALID_GRAPH");
  assert.deepEqual(valueOf(core.readGraph(graphId)), initialGraph);
  assert.equal(core.lastCommit(), undefined);
});

test("rejects an edit based on an old revision without replacing the current graph", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions));
  const saved = valueOf(core.apply(changeFrequency("first-save", 0, 880)));
  const commit = core.lastCommit();

  const result = core.apply(changeFrequency("stale-save", 0, 660));
  assert.equal(!result.ok && result.error.code, "REVISION_CONFLICT");
  assert.deepEqual(valueOf(core.readGraph(graphId)), saved);
  assert.deepEqual(core.lastCommit(), commit);
});

test("rejects a valid frequency edit on a locked layer", () => {
  const lockedGraph = { ...initialGraph, layers: [{ id: "tone", name: "Tone", locked: true }] };
  const core = valueOf(createAnaeCore(lockedGraph, definitions));

  const result = core.apply(changeFrequency("locked-edit", 0, 880));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), lockedGraph);
  assert.equal(core.lastCommit(), undefined);
});

test("replaying a command returns its saved revision without replacing the latest commit", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions));
  const first = changeFrequency("first-edit", 0, 880);
  const firstSaved = valueOf(core.apply(first));
  const latest = valueOf(core.apply(changeFrequency("second-edit", 1, 660)));
  const latestCommit = core.lastCommit();

  assert.deepEqual(valueOf(core.apply(first)), firstSaved);
  assert.deepEqual(valueOf(core.readGraph(graphId)), latest);
  assert.deepEqual(core.lastCommit(), latestCommit);

  const reusedId = core.apply(changeFrequency("first-edit", 0, 330));
  assert.equal(!reusedId.ok && reusedId.error.code, "INVALID_GRAPH");
});

test("removes a node with its connections and clears an output that referenced it", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions));
  const command = removeNode("remove-amp", 0, "amp");

  const saved = valueOf(core.apply(command));
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.nodes.map(node => node.id), [nodeId]);
  assert.deepEqual(saved.connections, []);
  assert.equal(saved.output, null);
  assert.deepEqual(valueOf(core.readGraph(graphId)), saved);
  assert.deepEqual(core.lastCommit()?.payload.operations, command.operations);
});

test("removes only connections that touch the deleted node and keeps an unrelated output", () => {
  const graph: SoundGraph = {
    ...initialGraph,
    nodes: [
      ...initialGraph.nodes,
      gainNode("amp", 0.5), gainNode("amp2", 0.25),
      { id: "spare-osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "tone", parameters: { frequency: 880 } },
      gainNode("spare-amp", 0.75),
    ],
    connections: [
      { id: "osc-amp", from: { nodeId, portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } },
      { id: "amp-amp2", from: { nodeId: "amp", portId: "audioOut" }, to: { nodeId: "amp2", portId: "audioIn" } },
      { id: "spare", from: { nodeId: "spare-osc", portId: "audioOut" }, to: { nodeId: "spare-amp", portId: "audioIn" } },
    ],
    output: { nodeId: "amp2", portId: "audioOut" },
  };
  const core = valueOf(createAnaeCore(graph, definitions));

  const saved = valueOf(core.apply(removeNode("remove-middle-amp", 0, "amp")));
  assert.deepEqual(saved.nodes.map(node => node.id), [nodeId, "amp2", "spare-osc", "spare-amp"]);
  assert.deepEqual(saved.connections.map(connection => connection.id), ["spare"]);
  assert.deepEqual(saved.output, { nodeId: "amp2", portId: "audioOut" });
  assert.equal(saved.revision, 1);
});

test("rejects removing a node that does not exist", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions));

  const result = core.apply(removeNode("remove-missing", 0, "ghost"));
  assert.equal(!result.ok && result.error.code, "NOT_FOUND");
  assert.deepEqual(valueOf(core.readGraph(graphId)), chainedGraph());
  assert.equal(core.lastCommit(), undefined);
});

test("rejects removing a node on a locked layer", () => {
  const lockedGraph = { ...chainedGraph(), layers: [{ id: "tone", name: "Tone", locked: true }] };
  const core = valueOf(createAnaeCore(lockedGraph, definitions));

  const result = core.apply(removeNode("remove-locked", 0, "amp"));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), lockedGraph);
  assert.equal(core.lastCommit(), undefined);
});

test("rejects removing a source whose connection ends in a locked layer", () => {
  const graph = lockedTargetGraph();
  const core = valueOf(createAnaeCore(graph, definitions));

  const result = core.apply(removeNode("remove-source-of-locked", 0, nodeId));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), graph);
  assert.equal(core.lastCommit(), undefined);
});

test("rejects removing a destination whose connection starts in a locked layer", () => {
  const graph: SoundGraph = {
    ...initialGraph,
    layers: [
      { id: "tone", name: "Tone", locked: false },
      { id: "locked", name: "Locked", locked: true },
    ],
    nodes: [
      { id: nodeId, moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "locked", parameters: { frequency: 440 } },
      gainNode("amp", 0.5),
    ],
    connections: [{ id: "locked-osc-amp", from: { nodeId, portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } }],
    output: { nodeId: "amp", portId: "audioOut" },
  };
  const core = valueOf(createAnaeCore(graph, definitions));

  const result = core.apply(removeNode("remove-target-of-locked", 0, "amp"));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), graph);
  assert.equal(core.lastCommit(), undefined);
});

test("rolls back a legal edit when a later node removal hits a locked connection", () => {
  const graph = lockedTargetGraph();
  const core = valueOf(createAnaeCore(graph, definitions));
  const saved = valueOf(core.apply(changeFrequency("legal-before-locked-remove", 0, 660)));
  const commit = core.lastCommit();
  const command: EngineCommand = {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId: "legal-then-locked-remove", expectedRevision: saved.revision,
    operations: [
      { type: "parameter.set", nodeId, parameterId: "frequency", value: 880 },
      { type: "node.remove", nodeId },
    ],
  };

  const result = core.apply(command);
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  const current = valueOf(core.readGraph(graphId));
  assert.deepEqual(current, saved);
  assert.equal(current.revision, 1);
  assert.equal(current.nodes.find(node => node.id === nodeId)?.parameters.frequency, 660);
  assert.deepEqual(core.lastCommit(), commit);
  assert.deepEqual(commit?.payload.operations, [{ type: "parameter.set", nodeId, parameterId: "frequency", value: 660 }]);
});

test("rejects extra fields on node.remove", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions));
  const command = removeNode("remove-extra-field", 0, "amp");
  const operations: [GraphOperation, ...GraphOperation[]] = [{ ...command.operations[0], reason: "unexpected" } as unknown as GraphOperation];

  const result = core.apply({ ...command, operations });
  assert.equal(!result.ok && result.error.code, "INVALID_GRAPH");
  assert.deepEqual(valueOf(core.readGraph(graphId)), chainedGraph());
});

test("rolls back a cascading removal when a later operation in the batch fails", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions));
  const remove = removeNode("remove-then-fail", 0, "amp");
  const later = { type: "parameter.set", nodeId: "amp", parameterId: "gain", value: 0.25 } as const;
  const operations: [GraphOperation, ...GraphOperation[]] = [remove.operations[0], later];

  const result = core.apply({ ...remove, operations });
  assert.equal(!result.ok && result.error.code, "NOT_FOUND");
  assert.deepEqual(valueOf(core.readGraph(graphId)), chainedGraph());
  assert.equal(core.lastCommit(), undefined);
});

test("denies node locking without host permission", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions));

  const result = core.apply(lockNode("lock-denied", 0, nodeId, true));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), initialGraph);
  assert.equal(core.lastCommit(), undefined);
});

test("locks a node and protects its parameters, removal and output", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions, { allowNodeLock: true }));
  const locked = valueOf(core.apply(lockNode("lock-osc", 0, nodeId, true)));
  assert.equal(locked.revision, 1);
  assert.equal(locked.nodes.find(node => node.id === nodeId)?.locked, true);

  const edit = core.apply(changeFrequency("edit-locked-osc", 1, 880));
  assert.equal(!edit.ok && edit.error.code, "LOCKED_SCOPE");
  const remove = core.apply(removeNode("remove-locked-osc", 1, nodeId));
  assert.equal(!remove.ok && remove.error.code, "LOCKED_SCOPE");
  const clearOutput = core.apply({
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId: "clear-locked-output", expectedRevision: 1,
    operations: [{ type: "output.set", output: null }],
  });
  assert.equal(!clearOutput.ok && clearOutput.error.code, "LOCKED_SCOPE");

  const unlocked = valueOf(core.apply(lockNode("unlock-osc", 1, nodeId, false)));
  assert.equal(unlocked.revision, 2);
  assert.equal(unlocked.nodes.find(node => node.id === nodeId)?.locked, false);
  const edited = valueOf(core.apply(changeFrequency("edit-unlocked-osc", 2, 880)));
  assert.equal(edited.nodes.find(node => node.id === nodeId)?.parameters.frequency, 880);
});

test("protects connections and adjacent nodes when a node is locked", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions, { allowNodeLock: true }));
  valueOf(core.apply(lockNode("lock-chain-osc", 0, nodeId, true)));

  const removeConnection = core.apply({
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId: "remove-locked-line", expectedRevision: 1,
    operations: [{ type: "connection.remove", connectionId: "osc-to-amp" }],
  });
  assert.equal(!removeConnection.ok && removeConnection.error.code, "LOCKED_SCOPE");
  const removeAdjacent = core.apply(removeNode("remove-adjacent-amp", 1, "amp"));
  assert.equal(!removeAdjacent.ok && removeAdjacent.error.code, "LOCKED_SCOPE");
});

test("rolls back a batch that locks a node and then edits its connection", () => {
  const core = valueOf(createAnaeCore(chainedGraph(), definitions, { allowNodeLock: true }));
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: "parameter.set", nodeId, parameterId: "frequency", value: 880 },
    { type: "node.lock.set", nodeId, locked: true },
    { type: "connection.remove", connectionId: "osc-to-amp" },
  ];
  const command: EngineCommand = {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId: "lock-then-break", expectedRevision: 0, operations,
  };

  const result = core.apply(command);
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), chainedGraph());
  assert.equal(core.lastCommit(), undefined);
});

test("a locked layer still protects node lock changes", () => {
  const layerLocked = { ...chainedGraph(), layers: [{ id: "tone", name: "Tone", locked: true }] };
  const core = valueOf(createAnaeCore(layerLocked, definitions, { allowNodeLock: true }));

  const result = core.apply(lockNode("lock-in-locked-layer", 0, "amp", true));
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(core.readGraph(graphId)), layerLocked);
});

test("rejects locked nodes without permission on node.add", () => {
  const operations: [GraphOperation, ...GraphOperation[]] = [{
    type: "node.add",
    node: { id: "locked-new", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "tone", parameters: { frequency: 440 }, locked: true },
  }];
  const command: EngineCommand = {
    schemaVersion: "0.2.0", type: "graph.apply", graphId, commandId: "add-locked-denied", expectedRevision: 0, operations,
  };
  const denied = valueOf(createAnaeCore(initialGraph, definitions));
  const result = denied.apply(command);
  assert.equal(!result.ok && result.error.code, "LOCKED_SCOPE");
  assert.deepEqual(valueOf(denied.readGraph(graphId)), initialGraph);

  const allowed = valueOf(createAnaeCore(initialGraph, definitions, { allowNodeLock: true }));
  const saved = valueOf(allowed.apply(command));
  assert.equal(saved.nodes.find(node => node.id === "locked-new")?.locked, true);
});

test("rejects malformed lock operations and unknown nodes", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions, { allowNodeLock: true }));
  const missing = core.apply(lockNode("lock-missing", 0, "ghost", true));
  assert.equal(!missing.ok && missing.error.code, "NOT_FOUND");

  const invalidValue = core.apply({
    ...lockNode("lock-invalid", 0, nodeId, true),
    operations: [{ type: "node.lock.set", nodeId, locked: "yes" } as unknown as GraphOperation],
  });
  assert.equal(!invalidValue.ok && invalidValue.error.code, "INVALID_GRAPH");

  const extraField = core.apply({
    ...lockNode("lock-extra", 0, nodeId, true),
    operations: [{ type: "node.lock.set", nodeId, locked: true, reason: "x" } as unknown as GraphOperation],
  });
  assert.equal(!extraField.ok && extraField.error.code, "INVALID_GRAPH");
});

test("repeated lock requests commit a new revision and still update the state", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions, { allowNodeLock: true }));
  valueOf(core.apply(lockNode("lock-first", 0, nodeId, true)));
  const second = valueOf(core.apply(lockNode("lock-second", 1, nodeId, true)));

  assert.equal(second.revision, 2);
  assert.equal(second.nodes.find(node => node.id === nodeId)?.locked, true);
  assert.equal(core.lastCommit()?.schemaVersion, "0.2.0");
});

test("legacy 0.1.0 graphs accept legacy commands and migrate to 0.2.0", () => {
  const legacyGraph: SoundGraph = { ...initialGraph, schemaVersion: "0.1.0" };
  const core = valueOf(createAnaeCore(legacyGraph, definitions));
  const legacyCommand: EngineCommand = { ...changeFrequency("legacy-edit", 0, 880), schemaVersion: "0.1.0" };

  const saved = valueOf(core.apply(legacyCommand));
  assert.equal(saved.schemaVersion, "0.2.0");
  assert.equal(saved.revision, 1);
  assert.equal(saved.nodes.find(node => node.id === nodeId)?.parameters.frequency, 880);
  assert.equal(core.lastCommit()?.schemaVersion, "0.2.0");
});

test("0.2.0 graphs reject legacy commands, and legacy commands reject lock operations", () => {
  const core = valueOf(createAnaeCore(initialGraph, definitions, { allowNodeLock: true }));
  const legacyCommand: EngineCommand = { ...changeFrequency("legacy-rejected", 0, 880), schemaVersion: "0.1.0" };
  const rejected = core.apply(legacyCommand);
  assert.equal(!rejected.ok && rejected.error.code, "INVALID_SCHEMA");

  const legacyGraph: SoundGraph = { ...initialGraph, schemaVersion: "0.1.0" };
  const legacyCore = valueOf(createAnaeCore(legacyGraph, definitions, { allowNodeLock: true }));
  const lockCommand: EngineCommand = {
    schemaVersion: "0.1.0", type: "graph.apply", graphId, commandId: "legacy-lock", expectedRevision: 0,
    operations: [{ type: "node.lock.set", nodeId, locked: true }],
  };
  const legacyLock = legacyCore.apply(lockCommand);
  assert.equal(!legacyLock.ok && legacyLock.error.code, "INVALID_SCHEMA");
});
