import assert from "node:assert/strict";
import { test } from "node:test";
import { toneModules as modules, toneGraph } from "../fixtures/tone-graph.ts";
import { createAnaeCore } from "../../packages/anae-core/src/index.ts";
import type { EngineCommand, GraphOperation, PreviewRequest, RenderRequest, Result, SoundGraph } from "../../packages/contracts/src/index.ts";
import { createPreviewEngine } from "../../packages/sdk/src/index.ts";

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function frequencyOf(graph: SoundGraph) {
  return graph.nodes.find((node) => node.id === "osc")?.parameters.frequency;
}

function editFrequency(value: number): GraphOperation {
  return { type: "parameter.set", nodeId: "osc", parameterId: "frequency", value };
}

function command(commandId: string, expectedRevision: number, ...operations: EngineCommand["operations"]): EngineCommand {
  return { schemaVersion: "0.1.0", type: "graph.apply", graphId: toneGraph.graphId, commandId, expectedRevision, operations };
}

test("loads the example and rejects an unknown module or port", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  assert.equal(frequencyOf(valueOf(core.readGraph(toneGraph.graphId))), 440);

  const unknownModule = {
    ...toneGraph,
    nodes: toneGraph.nodes.map((node) => ({ ...node, moduleVersion: "9.0.0" })),
  };
  const missingModule = createAnaeCore(unknownModule, modules);
  assert.equal(!missingModule.ok && missingModule.error.code, "UNKNOWN_MODULE");

  const badPort = {
    ...toneGraph,
    connections: toneGraph.connections.map((link) => ({ ...link, to: { ...link.to, portId: "missing" } })),
  };
  const invalidLink = createAnaeCore(badPort, modules);
  assert.equal(!invalidLink.ok && invalidLink.error.code, "INVALID_GRAPH");
});

test("a successful edit makes a new snapshot and records a Core event", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const before = valueOf(core.readGraph(toneGraph.graphId));
  const after = valueOf(core.apply(command("edit-1", 0, editFrequency(880))));
  assert.equal(frequencyOf(before), 440);
  assert.equal(frequencyOf(after), 880);
  assert.equal(after.revision, 1);
  assert.deepEqual(core.lastCommit()?.payload, {
    commandId: "edit-1", graphId: toneGraph.graphId, revision: 1, operations: [editFrequency(880)],
  });
});

test("a bad edit rolls back a batch and does not create an event", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const result = core.apply(command("bad-edit", 0, editFrequency(880),
    { type: "parameter.set", nodeId: "amp", parameterId: "gain", value: 1.1 }));
  assert.equal(!result.ok && result.error.code, "INVALID_GRAPH");
  assert.equal(frequencyOf(valueOf(core.readGraph(toneGraph.graphId))), 440);
  assert.equal(valueOf(core.readGraph(toneGraph.graphId)).revision, 0);
  assert.equal(core.lastCommit(), undefined);

  for (const frequency of [9000, NaN, Infinity]) {
    const outsideRange = core.apply(command("bad-frequency", 0, editFrequency(frequency)));
    assert.equal(!outsideRange.ok && outsideRange.error.code, "INVALID_GRAPH");
  }
});

test("a stale revision and edits to locked layers are rejected", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  valueOf(core.apply(command("first", 0, editFrequency(880))));
  const stale = core.apply(command("stale", 0, editFrequency(660)));
  assert.equal(!stale.ok && stale.error.code, "REVISION_CONFLICT");

  const lockedGraph = { ...toneGraph, layers: toneGraph.layers.map((layer) => ({ ...layer, locked: true })) };
  const lockedCore = valueOf(createAnaeCore(lockedGraph, modules));
  const locked = lockedCore.apply(command("locked", 0, editFrequency(660)));
  assert.equal(!locked.ok && locked.error.code, "LOCKED_SCOPE");
});

test("a retry returns its original snapshot and does not replace the last commit", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const first = command("first", 0, editFrequency(880));
  valueOf(core.apply(first));
  valueOf(core.apply(command("second", 1, editFrequency(660))));
  assert.equal(valueOf(core.apply(first)).revision, 1);
  assert.equal(valueOf(core.readGraph(toneGraph.graphId)).revision, 2);
  assert.equal(core.lastCommit()?.payload.commandId, "second");

  const reusedId = core.apply(command("first", 0, editFrequency(330)));
  assert.equal(!reusedId.ok && reusedId.error.code, "INVALID_GRAPH");
});

test("a laser envelope is stored and a subsequent edit can clear it", () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const laser = valueOf(core.apply(command("laser", 0, editFrequency(1200), {
    type: "envelope.set", nodeId: "osc", parameterId: "frequency",
    points: [{ timeSeconds: 0, value: 1200 }, { timeSeconds: 0.12, value: 150 }],
  })));
  assert.equal(laser.nodes[0]?.envelopes?.frequency?.[1]?.value, 150);
  const tone = valueOf(core.apply(command("tone", 1, {
    type: "envelope.set", nodeId: "osc", parameterId: "frequency", points: null,
  })));
  assert.equal(tone.nodes[0]?.envelopes?.frequency, undefined);
});

test("the SDK previews the saved graph and refuses an old revision", async () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const delivered: PreviewRequest[] = [];
  const engine = createPreviewEngine(core, {
    async startPreview(request) {
      delivered.push(request);
      return { ok: true, value: { stop() {}, finished: Promise.resolve({ ok: true, value: undefined }) } };
    },
  });
  const before = valueOf(await engine.readGraph(toneGraph.graphId));
  const after = valueOf(await engine.apply(command("preview-edit", 0, editFrequency(880))));
  const preview = (graph: SoundGraph) => ({ render: { graph, durationSeconds: 0.2, sampleRateHz: 48000, channels: 1 as const }, gain: 1 });
  const old = await engine.startPreview(preview(before));
  assert.equal(!old.ok && old.error.code, "REVISION_CONFLICT");
  const modified = { ...after, nodes: after.nodes.map((node) => node.id === "osc" ? { ...node, parameters: { frequency: 660 } } : node) };
  assert.equal((await engine.startPreview(preview(modified))).ok, true);
  assert.equal(delivered.length, 1);
  const [request] = delivered;
  assert.ok(request);
  assert.equal(frequencyOf(request.render.graph), 880);
});

test("the SDK renders the saved revision even when the caller passes modified graph data", async () => {
  const core = valueOf(createAnaeCore(toneGraph, modules));
  const delivered: RenderRequest[] = [];
  const engine = createPreviewEngine(core, {
    async startPreview() {
      assert.fail("offline rendering should not start live playback");
    },
    async render(request) {
      delivered.push(request);
      return { ok: true, value: {
        graphId: request.graph.graphId, revision: request.graph.revision, artifact: { kind: "wav", id: "tone-wav" },
      } };
    },
  });
  const after = valueOf(await engine.apply(command("render-edit", 0, editFrequency(880))));
  const format = { durationSeconds: 0.2, sampleRateHz: 48000, channels: 1 as const };
  const stale = await engine.render({ ...format, graph: toneGraph });
  assert.equal(!stale.ok && stale.error.code, "REVISION_CONFLICT");
  assert.equal(delivered.length, 0);

  const modified = { ...after, nodes: [] };
  const rendered = valueOf(await engine.render({ ...format, graph: modified }));
  assert.equal(rendered.revision, after.revision);
  assert.deepEqual(delivered, [{ ...format, graph: after }]);
});

test("SDK wiring commits atomically and rejects invalid connections", async () => {
  const { createAnaeCore } = await import("../../packages/anae-core/src/index.ts");
  const { createPreviewEngine } = await import("../../packages/sdk/src/index.ts");
  const { modules, toneGraph } = await import("../fixtures/tone-graph.ts").then((fixture) => ({
    modules: fixture.toneModules, toneGraph: fixture.toneGraph,
  }));
  const initial = { ...toneGraph, nodes: [], connections: [], output: null };
  const result = createAnaeCore(initial, modules); assert.equal(result.ok, true); if (!result.ok) return;
  const engine = createPreviewEngine(result.value, { startPreview: async () => ({ ok: false, error: { code: "UNSUPPORTED_CAPABILITY", message: "test" } }) });
  const command = (id: string, revision: number, operations: import("../../packages/contracts/src/index.ts").EngineCommand["operations"]): import("../../packages/contracts/src/index.ts").EngineCommand => ({ schemaVersion: "0.1.0", type: "graph.apply", commandId: id, graphId: initial.graphId, expectedRevision: revision, operations });
  const first = await engine.apply(command("wire1", 0, [{ type: "node.add", node: toneGraph.nodes[0]! }, { type: "output.set", output: { nodeId: "osc", portId: "audioOut" } }]));
  assert.equal(first.ok, true);
  const ops: import("../../packages/contracts/src/index.ts").EngineCommand["operations"] = [{ type: "node.add", node: { ...toneGraph.nodes[1]!, parameters: { gain: 0.25 } } }, { type: "connection.add", connection: toneGraph.connections[0]! }, { type: "output.set", output: toneGraph.output }];
  const second = await engine.apply(command("wire2", 1, ops)); assert.equal(second.ok, true);
  const before = await engine.readGraph(initial.graphId); const event = engine.lastCommit();
  const bad = await engine.apply(command("bad", 2, [{ type: "output.set", output: { nodeId: "osc", portId: "audioOut" } }, { type: "connection.add", connection: { id: "cycle", from: { nodeId: "amp", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } } }]));
  assert.equal(bad.ok, false); if (!bad.ok) assert.equal(bad.error.code, "INVALID_GRAPH");
  assert.deepEqual(await engine.readGraph(initial.graphId), before); assert.deepEqual(engine.lastCommit(), event);
  assert.deepEqual(await engine.apply(command("wire2", 1, ops)), second);
  const stale = await engine.apply(command("stale", 1, ops)); assert.equal(stale.ok, false); if (!stale.ok) assert.equal(stale.error.code, "REVISION_CONFLICT");
});

