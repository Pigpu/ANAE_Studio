import assert from "node:assert/strict";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  localAgentPath, localModelSettingsPath, qwenDefaultModel,
} from "../../../packages/agent-client/src/local-model-settings.ts";
import { createLocalModelRoutes } from "../src/local-model-settings.ts";
import { taskCreatedLogKeys, taskTerminalLogKeys } from "../src/task-log.ts";

const secret = "offline-fixture-only";
const instruction = "做一个半秒的科幻激光声，音高从高到低，尾部淡出";

function sse(content: string): Response {
  const events = [
    { model: qwenDefaultModel, choices: [{ delta: { content } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { completion_tokens: 2 } },
  ];
  const chunks = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(chunks, { headers: { "content-type": "text/event-stream" } });
}

interface Harness {
  readonly lines: Array<Record<string, unknown>>;
  readonly origin: string;
  close(): Promise<void>;
}

async function harness(
  behavior: "success" | "failure" | "cancel",
  verify?: (body: Record<string, unknown>) => void,
): Promise<Harness> {
  const directory = await mkdtemp(join(tmpdir(), "anae-local-log-"));
  const lines: Array<Record<string, unknown>> = [];
  const fetchModel: typeof fetch = async (input, init) => {
    const authorization = new Headers(init?.headers).get("authorization");
    if (authorization !== `Bearer ${secret}`) return new Response("rejected", { status: 401 });
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (body.max_tokens === 32) return sse("OK");
    verify?.(body);
    if (behavior === "failure") return new Response("upstream unavailable", { status: 500 });
    if (behavior === "cancel") {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      });
    }
    return sse(JSON.stringify({ tools: [{ tool: "set-output", output: null }] }));
  };
  const routes = await createLocalModelRoutes({
    settingsFile: join(directory, "settings.json"),
    fetchModel,
    log: line => lines.push(line),
    protection: {
      encrypt: async () => "protected-fixture",
      decrypt: async () => secret,
    },
  });
  const server = createServer((req, res) => { void routes(req, res, () => { res.writeHead(404).end(); }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const saved = await fetch(origin + localModelSettingsPath, {
    method: "PUT", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ apiKey: secret, model: qwenDefaultModel, remember: true }),
  });
  assert.equal(saved.status, 200);
  return {
    lines, origin,
    async close() {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await rm(join(directory, "settings.json"), { force: true });
      await rmdir(directory);
    },
  };
}

async function startTask(origin: string): Promise<string> {
  const response = await fetch(`${origin}${localAgentPath}/agent/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({
      graphId: "empty-canvas", expectedRevision: 1, instruction,
      graph: { graphId: "empty-canvas", revision: 1, nodeCount: 0, modules: [], output: null },
    }),
  });
  assert.equal(response.status, 202);
  return (await response.json() as { taskId: string }).taskId;
}

async function settle(origin: string, taskId: string): Promise<Record<string, unknown>> {
  const url = `${origin}${localAgentPath}/agent/tasks/${encodeURIComponent(taskId)}`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const snapshot = await (await fetch(url)).json() as Record<string, unknown>;
    if (snapshot.status !== "running") return snapshot;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("task did not settle");
}

function assertSafe(lines: Array<Record<string, unknown>>): void {
  const created = lines.filter(line => line.event === "task.created");
  const terminal = lines.filter(line => line.event === "task.terminal");
  assert.equal(created.length, 1, "exactly one task.created");
  assert.equal(terminal.length, 1, "exactly one task.terminal");
  for (const line of created) {
    assert.deepEqual(Object.keys(line).sort(), [...taskCreatedLogKeys].sort());
  }
  for (const line of terminal) {
    assert.deepEqual(Object.keys(line).sort(), [...taskTerminalLogKeys].sort());
  }
  const text = JSON.stringify(lines);
  assert.equal(text.includes(secret), false, "the key must not be logged");
  assert.equal(text.includes("Bearer"), false);
  assert.equal(text.includes(instruction), false, "the prompt must not be logged");
  assert.equal(text.includes("anae.sine"), false, "graph data must not be logged");
}

test("local Studio entry logs one created and one succeeded terminal line", async () => {
  const run = await harness("success");
  try {
    const taskId = await startTask(run.origin);
    const snapshot = await settle(run.origin, taskId);
    assert.equal(snapshot.status, "succeeded");
    assertSafe(run.lines);
    const created = run.lines.find(line => line.event === "task.created")!;
    const terminal = run.lines.find(line => line.event === "task.terminal")!;
    assert.equal(created.taskId, taskId);
    assert.equal(created.source, "real");
    assert.equal(created.provider, "openai-compatible");
    assert.equal(created.mode, "real");
    assert.equal(created.graphId, "empty-canvas");
    assert.equal(created.revision, 1);
    assert.equal(terminal.taskId, taskId);
    assert.equal(terminal.source, "real");
    assert.equal(terminal.status, "succeeded");
    assert.equal(terminal.model, qwenDefaultModel);
    assert.equal(typeof terminal.latencyMs, "number");
    assert.equal(terminal.errorCode, null);
  } finally {
    await run.close();
  }
});

test("a failed upstream logs one terminal line with its error code", async () => {
  const run = await harness("failure");
  try {
    const taskId = await startTask(run.origin);
    const snapshot = await settle(run.origin, taskId);
    assert.equal(snapshot.status, "failed");
    assertSafe(run.lines);
    const terminal = run.lines.find(line => line.event === "task.terminal")!;
    assert.equal(terminal.taskId, taskId);
    assert.equal(terminal.status, "failed");
    assert.equal(typeof terminal.errorCode, "string");
  } finally {
    await run.close();
  }
});

test("cancelling a local task logs one cancelled terminal line", async () => {
  const run = await harness("cancel");
  try {
    const taskId = await startTask(run.origin);
    await new Promise(resolve => setTimeout(resolve, 30));
    const cancelled = await fetch(`${run.origin}${localAgentPath}/agent/tasks/${taskId}/cancel`, {
      method: "POST", headers: { origin: run.origin },
    });
    assert.equal(cancelled.status, 200);
    const snapshot = await settle(run.origin, taskId);
    assert.equal(snapshot.status, "cancelled");
    assertSafe(run.lines);
    const terminal = run.lines.find(line => line.event === "task.terminal")!;
    assert.equal(terminal.taskId, taskId);
    assert.equal(terminal.status, "cancelled");
    assert.equal(terminal.errorCode, null);
  } finally {
    await run.close();
  }
});