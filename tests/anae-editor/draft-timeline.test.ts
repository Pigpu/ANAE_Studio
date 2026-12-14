/**
 * M3-03 draft execution timeline: only real events may light stages, durations
 * come from the server payload, and failed steps keep their diagnostics.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deriveDraftStages,
  draftTaskElapsedMs,
  type DraftTimelineEvent,
} from "../../apps/anae-editor/src/studio/agent/draft-timeline.ts";

function event(type: string, payload: Record<string, unknown> = {},
               at = "2026-12-14T00:00:00Z"): DraftTimelineEvent {
  return { type, at, payload };
}

test("a normal creation ends with every real stage done and server durations", () => {
  const stages = deriveDraftStages([
    event("draft.started", { stage: "started" }),
    event("context.prepared", { stage: "context", modules: 28, nodes: 0, durationMs: 4 }),
    event("model.requested", { stage: "model", attempt: 1 }),
    event("model.completed", { stage: "model", attempt: 1, model: "fake-chat",
                               durationMs: 320 }),
    event("validation.started", { stage: "validation", attempt: 1 }),
    event("execution.started", { stage: "execution", attempt: 1,
                                 mode: "appcontainer",
                                 isolation: { mode: "appcontainer", verified: true } }),
    event("execution.completed", { stage: "execution", attempt: 1,
                                   mode: "appcontainer",
                                   isolation: { mode: "appcontainer", verified: true },
                                   resources: { wallMs: 120, cpuMs: 40,
                                                peakMemoryBytes: 21000000,
                                                outputBytes: 0 },
                                   hostVerified: true, durationMs: 120 }),
    event("draft.building", { stage: "building" }),
    event("draft.created", { elapsedMs: 512 }),
    event("draft.completed", { elapsedMs: 512 }),
  ]);
  assert.deepEqual(stages.map((stage) => stage.id),
                   ["context", "model", "validation", "execution", "building"]);
  assert.deepEqual(stages.map((stage) => stage.status),
                   ["done", "done", "done", "done", "done"]);
  assert.equal(stages[0]!.durationMs, 4);
  assert.equal(stages[1]!.durationMs, 320);
  assert.equal(stages[3]!.durationMs, 120);
  assert.ok(stages[3]!.detail.some((line) => line.includes("appcontainer")));
  assert.ok(stages[3]!.detail.some((line) => line.includes("120 ms wall")));
  assert.equal(draftTaskElapsedMs([event("draft.completed", { elapsedMs: 512 })]), 512);
});

test("a repair round is visible only because repair events really arrived", () => {
  const stages = deriveDraftStages([
    event("context.prepared", { stage: "context", durationMs: 3 }),
    event("model.requested", { stage: "model", attempt: 1 }),
    event("model.completed", { stage: "model", attempt: 1, durationMs: 200 }),
    event("validation.started", { stage: "validation", attempt: 1 }),
    event("validation.failed", {
      stage: "validation", attempt: 1, durationMs: 2,
      error: { code: "DRAFT_VALIDATION_FAILED", message: "outside range" },
      diagnostics: [{ code: "OUT_OF_RANGE", message: "frequency=9000 outside [40, 2000] Hz" }],
    }),
    event("repair.started", { stage: "repair", attempt: 1, nextAttempt: 2,
                              budget: 1, diagnosticCount: 1 }),
    event("model.requested", { stage: "model", attempt: 2, repair: true }),
    event("model.completed", { stage: "model", attempt: 2, durationMs: 180 }),
    event("execution.started", { stage: "execution", attempt: 2,
                                 isolation: { mode: "appcontainer", verified: true } }),
    event("execution.completed", { stage: "execution", attempt: 2,
                                   isolation: { mode: "appcontainer", verified: true },
                                   durationMs: 90 }),
    event("draft.created", { elapsedMs: 700 }),
  ]);
  const validation = stages.find((stage) => stage.id === "validation")!;
  assert.equal(validation.status, "failed");
  assert.ok(validation.detail.some((line) => line.includes("OUT_OF_RANGE")));
  const repair = stages.find((stage) => stage.id === "repair")!;
  assert.equal(repair.status, "done");
  assert.equal(repair.attempts, 1);
  assert.ok(repair.detail.some((line) => line.includes("attempt 2/1"))
            || repair.detail.some((line) => line.includes("1 diagnostics")));
  const execution = stages.find((stage) => stage.id === "execution")!;
  assert.equal(execution.status, "done");
});

test("a cancelled task never shows completed stages", () => {
  const stages = deriveDraftStages([
    event("context.prepared", { stage: "context", durationMs: 3 }),
    event("model.requested", { stage: "model", attempt: 1 }),
    event("draft.cancelled", { elapsedMs: 1200 }),
  ]);
  assert.equal(stages.find((stage) => stage.id === "model")!.status, "skipped");
  assert.ok(!stages.some((stage) => stage.status === "done" && stage.id === "model"));
});

test("no events produce no stages and no fabricated elapsed time", () => {
  assert.deepEqual(deriveDraftStages([]), []);
  assert.equal(draftTaskElapsedMs([]), null);
});
