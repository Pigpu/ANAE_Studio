import assert from "node:assert/strict";
import { test } from "node:test";
import { modules, toneGraph } from "../../apps/engine-lab/src/example.ts";
import { planLocalAudioCommand } from "../../apps/engine-lab/src/local-command.ts";
import { createAnaeCore } from "../../packages/anae-core/src/index.ts";

test("text edits apply through Core and keep unrelated sound settings", () => {
  const core = createAnaeCore(toneGraph, modules);
  assert.ok(core.ok);
  const apply = (instruction: string, revision: number) => {
    const snapshot = core.value.readGraph(toneGraph.graphId);
    assert.ok(snapshot.ok);
    const plan = planLocalAudioCommand(instruction, snapshot.value);
    assert.ok(plan.ok);
    const result = core.value.apply({
      schemaVersion: "0.1.0", type: "graph.apply", commandId: `edit-${revision}`,
      graphId: toneGraph.graphId, expectedRevision: revision, operations: plan.value.operations,
    });
    assert.ok(result.ok);
    return { graph: result.value, laser: plan.value.laser };
  };

  const laser = apply("做一个激光音", 0);
  assert.equal(laser.laser?.durationSeconds, 0.2);
  const pitch = laser.graph.nodes[0]?.envelopes?.frequency;
  assert.equal(pitch?.[0].value, 1200);
  assert.equal(pitch?.at(-1)?.value, 150);

  const muted = apply("把音量调到 0%", 1);
  assert.ok(muted.graph.nodes[1]?.envelopes?.gain?.every((point) => point.value === 0));

  const gain = apply("把音量调到 40%", 2);
  assert.equal(gain.graph.nodes[1]?.parameters.gain, 0.4);
  assert.deepEqual(gain.graph.nodes[0], laser.graph.nodes[0]);
  assert.deepEqual(gain.graph.nodes[1]?.envelopes?.gain, [
    { timeSeconds: 0, value: 0.4 },
    { timeSeconds: 0.06, value: 0.4 },
    { timeSeconds: 0.2, value: 0 },
  ]);

  const tone = apply("将音调设为 880 Hz。", 3);
  assert.equal(tone.graph.revision, 4);
  assert.equal(tone.graph.nodes[0]?.parameters.frequency, 880);
  assert.equal(tone.graph.nodes[0]?.envelopes?.frequency, undefined);
  assert.equal(tone.graph.nodes[1]?.parameters.gain, 0.4);
});

test("Core rejects a recognized numeric instruction outside the module range", () => {
  const core = createAnaeCore(toneGraph, modules);
  assert.ok(core.ok);
  const plan = planLocalAudioCommand("把频率改成 9000 Hz", toneGraph);
  assert.ok(plan.ok);
  const result = core.value.apply({
    schemaVersion: "0.1.0", type: "graph.apply", commandId: "out-of-range",
    graphId: toneGraph.graphId, expectedRevision: 0, operations: plan.value.operations,
  });
  assert.equal(!result.ok && result.error.code, "INVALID_GRAPH");
  assert.deepEqual(core.value.readGraph(toneGraph.graphId), {
    ok: true, value: { ...toneGraph, schemaVersion: "0.2.0" },
  });
});

test("a compound or unsupported instruction does not produce an edit", () => {
  for (const input of ["", "把尾音做成混响", "频率调到 880 Hz，音量调到 40%"]) {
    const plan = planLocalAudioCommand(input, toneGraph);
    assert.equal(!plan.ok && plan.error.code, "UNSUPPORTED_CAPABILITY");
  }
});
