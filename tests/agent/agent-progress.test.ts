import assert from "node:assert/strict";
import test from "node:test";
import type { ExecutionEvent } from "../../packages/contracts/src/index.ts";
import { emptyProgress, planLines, reduceProgress, replaySteps } from "../../packages/agent-client/src/progress.ts";

function event(taskId: string, sequence: number, type: string, payload: Record<string, unknown> = {}): ExecutionEvent {
  return { schemaVersion: "0.2.0", taskId, sequence, type, payload } as unknown as ExecutionEvent;
}

const started = (task: string, sequence: number) => event(task, sequence, "agent.started", { graphId: "anae-editor", revision: 1 });
const plan = (task: string, sequence: number) => event(task, sequence, "agent.plan", { summary: "向模型请求建议" });
const toolStart = (task: string, sequence: number) => event(task, sequence, "agent.tool.started", { summary: "model.complete" });
const toolDone = (task: string, sequence: number) => event(task, sequence, "agent.tool.finished", { outcome: { status: "succeeded", summary: "3 个工具建议" } });
const success = (task: string, sequence: number) => event(task, sequence, "agent.succeeded", {});

test("a normal task becomes ordered steps and stops at the terminal event", () => {
  let state = emptyProgress("task-1");
  state = reduceProgress(state, [started("task-1", 1), plan("task-1", 2)]);
  assert.deepEqual(state.steps.map(step => step.title), ["开始处理", "制定计划"]);
  assert.equal(state.terminal, false);
  state = reduceProgress(state, [toolStart("task-1", 3), toolDone("task-1", 4), success("task-1", 5)]);
  assert.deepEqual(state.steps.map(step => step.title), ["开始处理", "制定计划", "请求模型建议", "模型建议完成", "任务完成"]);
  assert.equal(state.terminal, true);
  assert.equal(state.cursor, 5);
  assert.equal(state.steps.some(step => step.status === "running"), false, "no step may stay running after the terminal event");

  const replay = reduceProgress(state, [success("task-1", 5)]);
  assert.equal(replay, state, "a finished task must not accept more events");
});

test("duplicate pages and gaps do not duplicate or skip steps", () => {
  let state = emptyProgress("task-1");
  state = reduceProgress(state, [started("task-1", 1)]);
  const duplicate = reduceProgress(state, [started("task-1", 1)]);
  assert.equal(duplicate.steps.length, 1, "the same event is not shown twice");

  const gapped = reduceProgress(duplicate, [toolDone("task-1", 3)]);
  assert.equal(gapped.steps.length, 1, "a gap stops progress at the last contiguous event");
  assert.deepEqual(gapped.pending.map(item => item.sequence), [3]);
  const filled = reduceProgress(gapped, [plan("task-1", 2)]);
  assert.deepEqual(filled.steps.map(step => step.sequence), [1, 2, 3], "the buffered event is delivered in order");
  assert.equal(filled.terminal, false);
});

test("events from another task are ignored", () => {
  let state = emptyProgress("task-1");
  state = reduceProgress(state, [started("task-1", 1)]);
  const foreign = reduceProgress(state, [success("task-2", 1), started("task-2", 2)]);
  assert.deepEqual(foreign.steps.map(step => step.sequence), [1]);
  assert.equal(foreign.terminal, false);
});

test("cancel marks the progress as cancelled once", () => {
  let state = emptyProgress("task-1");
  state = reduceProgress(state, [started("task-1", 1), toolStart("task-1", 2)]);
  state = reduceProgress(state, [event("task-1", 3, "agent.cancelled", { reason: "cancelled by caller" })]);
  assert.equal(state.terminal, true);
  assert.equal(state.steps.at(-1)?.status, "cancelled");
  assert.equal(state.steps.length, 3);
});

test("plan lines follow the validated operation order", () => {
  assert.deepEqual(planLines([{ type: "node.add" }, { type: "connection.add" }, { type: "output.set" }]), [
    "1. 添加模块", "2. 连接端口", "3. 设置输出",
  ]);
});
test("replay steps follow the validated operation order and carry their targets", () => {
  const steps = replaySteps([
    { type: "node.add", node: { id: "sine-1" } },
    { type: "connection.add", connection: { id: "c1", to: { nodeId: "gain-1" } } },
    { type: "parameter.set", nodeId: "gain-1", parameterId: "gain" },
    { type: "output.set", output: { nodeId: "gain-1" } },
  ]);
  assert.deepEqual(steps.map(step => step.kind), ["node", "connection", "parameter", "output"]);
  assert.equal(steps[0]!.nodeId, "sine-1");
  assert.equal(steps[1]!.connectionId, "c1");
  assert.equal(steps[2]!.nodeId, "gain-1");
  assert.match(steps[2]!.label, /gain-1\.gain/);
});
