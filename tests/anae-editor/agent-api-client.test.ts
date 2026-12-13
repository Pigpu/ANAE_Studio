import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AneApiError,
  createAneApiClient,
  type AgentEvent,
} from "../../packages/anae-api-client/src/index.ts";

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, value }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function failureResponse(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(frames: readonly string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function eventFrame(sequence: number, type: string, payload: Record<string, unknown>,
                    runId = "run-1"): string {
  return `id: ${sequence}\ndata: ${JSON.stringify({
    eventId: `${runId}:${sequence}`,
    runId,
    conversationId: "conv-1",
    sequence,
    timestamp: "2026-12-13T10:00:00Z",
    type,
    payload,
  })}\n\n`;
}

function clientWith(response: Response | ((url: string) => Response)) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({
      url,
      method,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return typeof response === "function" ? response(url) : response.clone();
  }) as typeof fetch;
  const client = createAneApiClient({ baseUrl: "http://localhost:5199/api/anae/v1", fetch: fakeFetch });
  return { client, calls };
}

test("agent settings and profile lifecycle use the documented routes", async () => {
  const settings = { activeProfileId: "p1", profiles: [], configured: true };
  const { client, calls } = clientWith(jsonResponse(settings));
  assert.deepEqual(await client.agentSettings(), settings);
  assert.equal(calls[0]?.url, "http://localhost:5199/api/anae/v1/agent/settings");
  assert.equal(calls[0]?.method, "GET");

  await client.saveAgentProfile({ kind: "local", baseUrl: "http://127.0.0.1:11434/v1", modelId: "m" });
  assert.equal(calls[1]?.method, "POST");
  assert.equal(calls[1]?.url, "http://localhost:5199/api/anae/v1/agent/settings/profiles");
  assert.deepEqual(calls[1]?.body, { kind: "local", baseUrl: "http://127.0.0.1:11434/v1", modelId: "m" });

  await client.saveAgentProfile({ name: "renamed" }, "p1");
  assert.equal(calls[2]?.method, "PATCH");
  assert.equal(calls[2]?.url, "http://localhost:5199/api/anae/v1/agent/settings/profiles/p1");

  await client.activateAgentProfile("p1");
  assert.equal(calls[3]?.method, "POST");
  assert.equal(calls[3]?.url, "http://localhost:5199/api/anae/v1/agent/settings/active");
  assert.deepEqual(calls[3]?.body, { profileId: "p1" });

  await client.deleteAgentProfile("p1");
  assert.equal(calls[4]?.method, "DELETE");
  assert.equal(calls[4]?.url, "http://localhost:5199/api/anae/v1/agent/settings/profiles/p1");
});

test("connection test, model list and capabilities map their payloads", async () => {
  const result = { ok: true, message: "connected", model: "m", latencyMs: 10, detail: null, profileId: "p1",
    capabilities: { streaming: true, tools: false, json_mode: false, usage_reporting: true,
      model_listing: true, max_context_tokens: null, supported_parameters: ["temperature"] } };
  const { client, calls } = clientWith(jsonResponse(result));
  assert.deepEqual(await client.testAgentConnection({ profileId: "p1" }), result);
  assert.equal(calls[0]?.method, "POST");
  assert.equal(calls[0]?.url, "http://localhost:5199/api/anae/v1/agent/settings/test");

  const models = { models: [{ id: "a" }, { id: "b" }], supported: true, message: "" };
  const second = clientWith(jsonResponse(models));
  const list = await second.client.agentModels("p 1");
  assert.equal(list.supported, true);
  assert.equal(second.calls[0]?.url,
    "http://localhost:5199/api/anae/v1/agent/models?profileId=p%201");
  assert.equal(second.calls[0]?.method, "GET");
});

test("a failed connection test is a 200 value, not a thrown error", async () => {
  const result = { ok: false, message: "bad key", model: null, latencyMs: 3, detail: null,
    profileId: "p1", capabilities: { streaming: false, tools: false, json_mode: false,
      usage_reporting: false, model_listing: false, max_context_tokens: null, supported_parameters: [] } };
  const { client } = clientWith(jsonResponse(result));
  const value = await client.testAgentConnection({ profileId: "p1" });
  assert.equal(value.ok, false);
  assert.equal(value.message, "bad key");
});

test("model listing for an unsaved draft posts the candidate fields", async () => {
  const result = { models: [{ id: "qwen3.8-omni-flash" }], supported: true, message: "" };
  const { client, calls } = clientWith(jsonResponse(result));
  const value = await client.listAgentModelsForDraft({
    kind: "cloud",
    baseUrl: "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1",
    modelId: "qwen3.8-omni-flash",
    apiKey: "test-key-0123456789abcdef",
  });
  assert.equal(value.supported, true);
  assert.equal(calls[0]?.method, "POST");
  assert.equal(calls[0]?.url, "http://localhost:5199/api/anae/v1/agent/models");
  assert.equal((calls[0]?.body as Record<string, unknown>)["modelId"], "qwen3.8-omni-flash");
});

test("a per-message thinking override is sent with the message", async () => {
  const start = { runId: "run-1", conversationId: "conv-1", userMessageId: "u1",
    providerId: "openai-compatible", kind: "cloud", model: "m" };
  const { client, calls } = clientWith(jsonResponse(start));
  await client.sendAgentMessage("conv-1", { text: "think", thinking: true });
  assert.deepEqual(calls[0]?.body, { text: "think", thinking: true });
});

test("conversation and run calls carry the right bodies", async () => {
  const conversation = { id: "conv-1", title: "", createdAt: "", updatedAt: "", messages: [] };
  const { client, calls } = clientWith(jsonResponse(conversation));
  assert.deepEqual(await client.createAgentConversation(), conversation);
  assert.equal(calls[0]?.method, "POST");
  assert.deepEqual(calls[0]?.body, { title: "" });

  const start = { runId: "run-1", conversationId: "conv-1", userMessageId: "u1",
    providerId: "openai-compatible", kind: "local", model: "m" };
  const second = clientWith(jsonResponse(start));
  const sent = await second.client.sendAgentMessage("conv-1", {
    text: "hello",
    attachments: [{ kind: "image", name: "a.png" }],
  });
  assert.equal(sent.runId, "run-1");
  assert.equal(second.calls[0]?.url,
    "http://localhost:5199/api/anae/v1/agent/conversations/conv-1/messages");
  assert.deepEqual(second.calls[0]?.body, {
    text: "hello",
    attachments: [{ kind: "image", name: "a.png" }],
  });

  const third = clientWith(jsonResponse({ runId: "run-1", status: "cancelled", cancelled: true }));
  const cancelled = await third.client.cancelAgentRun("run-1");
  assert.equal(cancelled.cancelled, true);
  assert.equal(third.calls[0]?.url, "http://localhost:5199/api/anae/v1/agent/runs/run-1/cancel");
});

test("API failures surface as AneApiError with the contract code", async () => {
  const { client } = clientWith(failureResponse("API_KEY_INVALID", "bad key", 401));
  await assert.rejects(client.agentSettings(), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 401);
    assert.equal(error.failure.code, "API_KEY_INVALID");
    return true;
  });
});

test("streaming delivers ordered deltas and stops at the terminal event", async () => {
  const frames = [
    ": ping\n\n",
    eventFrame(1, "agent.started", { providerId: "p", model: "m" }),
    eventFrame(2, "model.requested", { model: "m", providerId: "p" }),
    eventFrame(3, "model.delta", { text: "Hel" }),
    eventFrame(4, "model.delta", { text: "lo" }),
    eventFrame(5, "agent.completed", {}),
    eventFrame(6, "model.delta", { text: "ignored" }),
  ];
  const { client, calls } = clientWith(sseResponse(frames));
  const received: AgentEvent[] = [];
  await client.streamAgentRun("run-1", { onEvent: (event) => received.push(event) });
  assert.deepEqual(received.map((event) => event.type),
    ["agent.started", "model.requested", "model.delta", "model.delta", "agent.completed"]);
  assert.equal(received.filter((event) => event.type === "model.delta")
    .map((event) => event.payload["text"]).join(""), "Hello");
  assert.equal(calls[0]?.url,
    "http://localhost:5199/api/anae/v1/agent/runs/run-1/events?after=0");
  assert.equal(calls[0]?.headers["accept"], "text/event-stream");
});

test("reasoning frames arrive as model.reasoning events", async () => {
  const frames = [
    eventFrame(1, "agent.started", { providerId: "p", model: "m" }),
    eventFrame(2, "model.reasoning", { text: "think" }),
    eventFrame(3, "model.delta", { text: "answer" }),
    eventFrame(4, "agent.completed", {}),
  ];
  const { client } = clientWith(sseResponse(frames));
  const received: AgentEvent[] = [];
  await client.streamAgentRun("run-1", { onEvent: (event) => received.push(event) });
  assert.deepEqual(received.map((event) => event.type),
    ["agent.started", "model.reasoning", "model.delta", "agent.completed"]);
  assert.equal(received[1]?.payload["text"], "think");
});

test("frames split across chunks are reassembled", async () => {
  const whole = eventFrame(2, "model.delta", { text: "split" });
  const frames = [
    eventFrame(1, "agent.started", { providerId: "p", model: "m" }),
    whole.slice(0, 17),
    whole.slice(17, 40),
    whole.slice(40),
    eventFrame(3, "agent.completed", {}),
  ];
  const { client } = clientWith(sseResponse(frames));
  const received: AgentEvent[] = [];
  await client.streamAgentRun("run-1", { onEvent: (event) => received.push(event) });
  assert.equal(received.length, 3);
  assert.equal(received[1]?.payload["text"], "split");
});

test("duplicate and out-of-order frames are dropped by the client", async () => {
  const frames = [
    eventFrame(1, "agent.started", { providerId: "p", model: "m" }),
    eventFrame(3, "model.delta", { text: "b" }),
    eventFrame(3, "model.delta", { text: "b" }),
    eventFrame(2, "model.delta", { text: "a" }),
    eventFrame(4, "agent.completed", {}),
  ];
  const { client } = clientWith(sseResponse(frames));
  const received: AgentEvent[] = [];
  await client.streamAgentRun("run-1", { onEvent: (event) => received.push(event) });
  assert.deepEqual(received.map((event) => event.sequence), [1, 3, 4]);
});

test("a resume after sequence N only asks for later events", async () => {
  const { client, calls } = clientWith(sseResponse([eventFrame(6, "agent.completed", {})]));
  await client.streamAgentRun("run-1", { after: 5, onEvent: () => undefined });
  assert.equal(calls[0]?.url,
    "http://localhost:5199/api/anae/v1/agent/runs/run-1/events?after=5");
});

test("an event from another run is a protocol error", async () => {
  const { client } = clientWith(sseResponse([
    eventFrame(1, "agent.started", { providerId: "p", model: "m" }, "run-other"),
  ]));
  await assert.rejects(client.streamAgentRun("run-1", { onEvent: () => undefined }),
    (error: unknown) => {
      assert.ok(error instanceof AneApiError);
      assert.match(error.failure.message, /another run/);
      return true;
    });
});

test("a stream HTTP error keeps its contract code", async () => {
  const { client } = clientWith(failureResponse("RUN_ACTIVE", "busy", 409));
  await assert.rejects(client.streamAgentRun("run-1", { onEvent: () => undefined }),
    (error: unknown) => {
      assert.ok(error instanceof AneApiError);
      assert.equal(error.status, 409);
      assert.equal(error.failure.code, "RUN_ACTIVE");
      return true;
    });
});
