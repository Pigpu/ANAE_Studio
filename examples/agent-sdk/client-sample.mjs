// Studio integration sample for the Agent task client (M4-14).
//   $env:ANAE_API="http://127.0.0.1:8788"; node examples/agent-sdk/client-sample.mjs
// It uses the same client Studio should import: packages/agent-client.
import { AgentTaskClient, mergeEvents, terminalEventCount } from "../../packages/agent-client/src/index.ts";

const endpoint = process.env.ANAE_API ?? "http://127.0.0.1:8788";
const instruction = "在输出前加一个增益，把音量调低";
const summary = {
  graphId: "studio-sample",
  revision: 0,
  nodeCount: 1,
  modules: ["anae.sine@0.1.0"],
  catalog: [
    {
      id: "anae.sine", version: "0.1.0", inputs: [],
      outputs: [{ id: "audioOut", kind: "audio" }],
      parameters: [{ id: "frequency", minimum: 20, maximum: 8000, default: 440, unit: "Hz" }],
    },
    {
      id: "anae.gain", version: "0.1.0",
      inputs: [{ id: "audioIn", kind: "audio" }, { id: "modulationIn", kind: "control" }],
      outputs: [{ id: "audioOut", kind: "audio" }],
      parameters: [{ id: "gain", minimum: 0, maximum: 1, default: 0.5, unit: "linear" }],
    },
  ],
  output: { nodeId: "osc", portId: "audioOut" },
};

const client = new AgentTaskClient({ endpoint, pollMs: 100, timeoutMs: 15000 });
const health = await client.health();
if (!health.ok) {
  console.error(`health failed: ${health.error.code} ${health.error.message}`);
  process.exit(1);
}

const created = await client.createTask({ instruction, summary });
if (!created.ok) {
  console.error(`createTask failed: ${created.error.code} ${created.error.message}`);
  process.exit(1);
}
const taskId = created.value.taskId;

// First page, then the same page again: events at or below the cursor are
// duplicates and must not be delivered twice.
const first = await client.events(taskId, 0);
const again = await client.events(taskId, 0);
if (!first.ok || !again.ok) {
  console.error("events failed");
  process.exit(1);
}
const mergedFirst = mergeEvents([], first.value.events, 0);
const replay = mergeEvents(mergedFirst.events, again.value.events, mergedFirst.cursor);

const terminal = await client.waitForTerminal(taskId);
if (!terminal.ok) {
  console.error(`waitForTerminal failed: ${terminal.error.code} ${terminal.error.message}`);
  process.exit(1);
}

// Read the remaining page after the terminal state, keeping the same cursor.
const tail = await client.events(taskId, replay.cursor);
const merged = tail.ok
  ? mergeEvents(mergedFirst.events, tail.value.events, replay.cursor, replay.pending)
  : replay;
const delivered = [...mergedFirst.events, ...merged.events];

// Synthetic gap: 1 and 3 arrive first. The cursor stays at 1, 3 is buffered,
// and 2 releases both in order once it arrives.
const event = (sequence, type) => ({ schemaVersion: "0.2.0", taskId: "gap-demo", sequence, type, payload: {} });
const gapped = mergeEvents([], [event(1, "agent.started"), event(3, "agent.succeeded")], 0);
const filled = mergeEvents([], [event(2, "agent.plan")], gapped.cursor, gapped.pending);
const gapDemo = {
  firstPageEvents: gapped.events.map(item => item.sequence),
  cursorAfterGap: gapped.cursor,
  gapReported: gapped.gap,
  buffered: gapped.pending.map(item => item.sequence),
  deliveredAfterFill: filled.events.map(item => item.sequence),
  cursorAfterFill: filled.cursor,
  terminalEventsAfterFill: terminalEventCount(filled.events),
};

// A second task is cancelled right after it is accepted.
const second = await client.createTask({ instruction, summary });
let cancelStatus = "not-created";
let secondTerminal = "not-created";
if (second.ok) {
  const cancelled = await client.cancel(second.value.taskId);
  const settled = await client.waitForTerminal(second.value.taskId, { timeoutMs: 5000 });
  cancelStatus = cancelled.ok ? (cancelled.value.accepted ? "accepted" : `already-${cancelled.value.terminal ?? "finished"}`) : "failed";
  secondTerminal = settled.ok ? settled.value.status : "unknown";
}

const report = {
  endpoint,
  health: health.value,
  first: {
    taskId,
    source: terminal.value.source,
    status: terminal.value.status,
    model: terminal.value.result?.model ?? null,
    tools: Array.isArray(terminal.value.result?.tools) ? terminal.value.result.tools.length : 0,
    eventSequences: delivered.map(item => item.sequence),
    cursor: merged.cursor,
    duplicatesDropped: replay.duplicates,
    terminalEvents: terminalEventCount(delivered),
  },
  gapDemo,
  cancel: { taskId: second.ok ? second.value.taskId : null, cancelStatus, terminal: secondTerminal },
};

const ok = report.first.status === "succeeded"
  && report.first.terminalEvents === 1
  && report.first.cursor === report.first.eventSequences.at(-1)
  && gapDemo.cursorAfterGap === 1
  && gapDemo.gapReported === true
  && gapDemo.deliveredAfterFill.join(",") === "2,3"
  && gapDemo.cursorAfterFill === 3
  && report.cancel.terminal === "cancelled";
console.log(JSON.stringify({ ok, ...report }, null, 2));
process.exit(ok ? 0 : 1);