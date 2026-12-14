/**
 * M3-02 repair tests: project-scope ownership, late responses and draft round-trip.
 *
 * Every async write is checked against the scope epoch; these tests use
 * controllable promises to force A -> B and A -> B -> A orderings that the
 * browser reproduction exposed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectScope } from "vue";
import type {
  AgentConversation,
  AneApiClient,
  ProjectHistoryBundle,
} from "../../packages/anae-api-client/src/index.ts";
import { useAgentChat } from "../../apps/anae-editor/src/studio/agent/useAgentChat.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function conversationOf(bundle: ProjectHistoryBundle): AgentConversation {
  const saved = bundle.conversations[0]!;
  return {
    id: saved.id,
    title: saved.title,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    messages: saved.messages.map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
      runId: message.runId ?? null,
      status: "completed",
      model: message.model ?? null,
      provider: message.provider ?? null,
      usage: null,
      error: null,
      attachments: [],
      ...(message.draft ? { draft: message.draft } : {}),
    })),
  };
}

function bundleFor(path: string, conversationId: string, extraDraft = false): ProjectHistoryBundle {
  const draft = extraDraft ? {
    draftId: "draft-metal",
    conversationId,
    baseGraphRevision: 4,
    status: "applied" as const,
    createdAt: "2026-12-14T01:00:00Z",
    summary: "金属碰撞",
    operationCount: 3,
    code: "project = anae.Project()\n# 388 chars",
    instruction: "做一声金属碰撞",
    operations: [{ type: "output.set", output: { nodeId: "metal-1", portId: "audioOut" } }],
    draftGraphRevision: 5,
    model: "mock",
    provider: "mock",
    usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    latencyMs: 1234,
  } : undefined;
  const messageDraft = draft ? {
    draftId: draft.draftId, summary: draft.summary,
    operationCount: draft.operationCount, baseGraphRevision: draft.baseGraphRevision,
    status: draft.status,
  } : undefined;
  return {
    format: "anae-project-history",
    version: 1,
    project: { key: "", path, fileName: "p.soundgraph", graphId: "g",
               createdAt: "2026-12-14T00:00:00Z", fileSha256: null },
    savedAt: "2026-12-14T01:00:00Z",
    conversations: [{
      id: conversationId,
      title: "金属碰撞",
      createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T01:00:00Z",
      messages: [
        { id: "m1", role: "user", text: "做一声金属碰撞",
          createdAt: "2026-12-14T00:00:00Z", status: "completed", attachments: [] },
        { id: "m2", role: "assistant", text: "草稿已生成",
          createdAt: "2026-12-14T00:00:01Z", status: "completed",
          runId: "run-real", model: "mock", provider: "mock",
          usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
          attachments: [], ...(messageDraft ? { draft: messageDraft } : {}) },
      ],
    }],
    runs: [{ runId: "run-real", conversationId, status: "completed",
             providerId: "mock", model: "mock",
             startedAt: "2026-12-14T00:00:00Z",
             finishedAt: "2026-12-14T00:00:01Z", latencyMs: 1000,
             firstTokenMs: 40,
             usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } }],
    drafts: draft ? [draft] : [],
    checkpoints: [],
  };
}

function makeClient() {
  const history = new Map<string, ReturnType<typeof deferred<{ bundle: ProjectHistoryBundle; status: unknown }>>>();
  const saves: ProjectHistoryBundle[] = [];
  const sentBodies: unknown[] = [];
  let routeAction: "chat" | "project" | "draft" = "chat";
  let routeContext = "CTX";
  let startedTask = false;
  let draftTaskEvents: Array<Record<string, unknown>> = [];
  const historyFor = (sessionId: string) => {
    const existing = history.get(sessionId);
    if (existing !== undefined) return existing;
    const created = deferred<{ bundle: ProjectHistoryBundle; status: unknown }>();
    history.set(sessionId, created);
    return created;
  };
  const client = {
    historyFor,
    saves,
    sentBodies,
    setRoute(action: "chat" | "project" | "draft", context = "CTX") {
      routeAction = action; routeContext = context;
    },
    setDraftTaskEvents(events: Array<Record<string, unknown>>) { draftTaskEvents = events; },
    startedTask: () => startedTask,
    async projectHistory(sessionId: string) {
      return historyFor(sessionId).promise;
    },
    async importAgentConversation(payload: { id?: string; title?: string;
      createdAt?: string; updatedAt?: string; messages: AgentConversation["messages"] }) {
      return conversationOf({
        ...bundleFor("C:/B.soundgraph", payload.id ?? "conv-imported"),
        conversations: [{
          id: payload.id ?? "conv-imported",
          title: payload.title ?? "",
          createdAt: payload.createdAt ?? "2026-12-14T00:00:00Z",
          updatedAt: payload.updatedAt ?? "2026-12-14T00:00:00Z",
          messages: payload.messages as never,
        }],
      });
    },
    async saveProjectHistory(sessionId: string, bundle: ProjectHistoryBundle) {
      saves.push(bundle);
      return { savedAt: "2026-12-14T02:00:00Z", path: bundle.project.path,
               projectKey: "ph-test", bytes: 1, conversations: bundle.conversations.length,
               drafts: bundle.drafts.length, runs: bundle.runs.length };
    },
    async clearProjectHistory() { return { removed: true }; },
    async routeAgentMessage(_sessionId: string, _request: unknown) {
      return { action: routeAction, instruction: "做一声金属碰撞", reason: "model",
               context: routeAction === "draft" ? "" : routeContext,
               model: "mock", provider: "mock", usage: null, latencyMs: 10 };
    },
    async createAgentConversation(title = "") {
      return { id: "conv-new", title, createdAt: "2026-12-14T00:00:00Z",
               updatedAt: "2026-12-14T00:00:00Z", messages: [] };
    },
    async startSoundDraftTask() {
      startedTask = true;
      return { taskId: "task-1", conversationId: "conv-new", sessionId: "session-B" };
    },
    async streamSoundDraftTask(_taskId: string, _sessionId: string, options: {
      onEvent: (event: Record<string, unknown>) => void; signal?: AbortSignal;
    }) {
      for (const event of draftTaskEvents) options.onEvent(event);
    },
    async cancelSoundDraftTask() { return { taskId: "task-1", cancelled: true }; },
    async sendAgentMessage(_id: string, body: unknown) {
      sentBodies.push(body);
      return { runId: "run-1", conversationId: "conv-new", userMessageId: "u1",
               providerId: "mock", kind: "mock", model: "mock" };
    },
    async streamAgentRun(_runId: string, options: {
      onEvent: (event: Record<string, unknown>) => void;
    }) {
      options.onEvent({ eventId: "e1", runId: "run-1", conversationId: "conv-new",
                        sequence: 1, timestamp: "2026-12-14T00:00:00Z",
                        type: "agent.completed", payload: {} });
    },
    async getAgentConversation() {
      return { id: "conv-new", title: "", createdAt: "2026-12-14T00:00:00Z",
               updatedAt: "2026-12-14T00:00:00Z", messages: [] };
    },
    async applySoundDraft() { throw new Error("not used"); },
    async discardSoundDraft() { throw new Error("not used"); },
  };
  return client as unknown as AneApiClient & typeof client;
}

function setup() {
  const fake = makeClient();
  const scope = effectScope(true);
  const agent = scope.run(() => useAgentChat({ client: fake }))!;
  return { fake, agent, scope };
}

test("a delayed history response from project A never lands in project B (A -> B)", async () => {
  const { fake, agent, scope } = setup();
  try {
    const a = fake.historyFor("session-A");
    void agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                 graphRevision: 1 });
    await agent.setProjectScope({ sessionId: "session-B", path: null, graphRevision: 0 });
    a.resolve({ bundle: bundleFor("C:/A.soundgraph", "conv-A"), status: {
      state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z" } });
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(agent.conversation.value, null);
    assert.equal(agent.historyConversations.value.length, 0);
    // B is unsaved; give it a saved scope and save it. A's conversation must
    // never appear in B's request.
    fake.historyFor("session-B").resolve({
      bundle: { ...bundleFor("C:/B.soundgraph", "conv-B"), conversations: [], drafts: [] },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z" } });
    await agent.setProjectScope({ sessionId: "session-B", path: "C:/B.soundgraph",
                                  graphRevision: 1 });
    await agent.saveProjectHistory("C:/B.soundgraph");
    assert.equal(fake.saves.length, 1);
    const request = fake.saves[0]!;
    assert.equal(request.project.path, "C:/B.soundgraph");
    assert.equal(request.conversations.length, 0);
    assert.ok(!JSON.stringify(request).includes("conv-A"));
  } finally {
    scope.stop();
  }
});

test("A -> B -> A returns only the new A scope's history", async () => {
  const { fake, agent, scope } = setup();
  try {
    const firstA = fake.historyFor("session-A");
    void agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                 graphRevision: 1 });
    await agent.setProjectScope({ sessionId: "session-B", path: null, graphRevision: 0 });
    fake.historyFor("session-A").resolve({
      bundle: bundleFor("C:/A.soundgraph", "conv-A2"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z" } });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 2 });
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(agent.conversation.value?.id, "conv-A2");
    firstA.reject(new Error("late failure"));
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(agent.historyConversations.value.length, 0);
  } finally {
    scope.stop();
  }
});

test("a saved draft keeps code, operations and real metadata across reload + resave", async () => {
  const { fake, agent, scope } = setup();
  try {
    const bundle = bundleFor("C:/A.soundgraph", "conv-A", true);
    fake.historyFor("session-A").resolve({
      bundle, status: { state: "ok", message: "", savedAt: bundle.savedAt } });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 3 });
    await agent.saveProjectHistory("C:/A.soundgraph");
    const first = fake.saves.at(-1)!;
    assert.equal(first.drafts[0]?.code, "project = anae.Project()\n# 388 chars");
    assert.equal(first.drafts[0]?.operations?.length, 1);
    assert.equal(first.drafts[0]?.status, "applied");
    assert.equal(first.drafts[0]?.instruction, "做一声金属碰撞");
    assert.equal(first.drafts[0]?.latencyMs, 1234);
    // Simulate a reload: clear the scope, load the same bundle again, save.
    await agent.setProjectScope(null);
    fake.historyFor("session-A").resolve({
      bundle, status: { state: "ok", message: "", savedAt: bundle.savedAt } });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 3 });
    await agent.saveProjectHistory("C:/A.soundgraph");
    const second = fake.saves.at(-1)!;
    assert.equal(second.drafts[0]?.code, first.drafts[0]?.code);
    assert.deepEqual(second.drafts[0]?.operations, first.drafts[0]?.operations);
    assert.equal(second.drafts[0]?.createdAt, first.drafts[0]?.createdAt);
    assert.deepEqual(second.runs[0], first.runs[0]);
  } finally {
    scope.stop();
  }
});

test("unified send lets the model choose a draft without a UI mode", async () => {
  const { fake, agent, scope } = setup();
  try {
    agent.settings.value = { configured: true } as never;
    fake.setRoute("draft");
    fake.setDraftTaskEvents([
      { sequence: 1, type: "model.requested", timestamp: "2026-12-14T00:00:00Z", payload: {} },
      { sequence: 2, type: "draft.created", timestamp: "2026-12-14T00:00:01Z",
        payload: { draft: { draftId: "d1", conversationId: "conv-new",
                            instruction: "做一声金属碰撞", summary: "金属",
                            operations: [], operationCount: 0, code: "x", diff: null,
                            baseGraphRevision: 1, draftGraphRevision: 2,
                            model: "mock", provider: "mock", usage: null,
                            latencyMs: 10, createdAt: "2026-12-14T00:00:00Z",
                            status: "created" } } },
      { sequence: 3, type: "draft.completed", timestamp: "2026-12-14T00:00:01Z", payload: {} },
    ]);
    fake.historyFor("session-B").resolve({
      bundle: { ...bundleFor("C:/B.soundgraph", "conv"), conversations: [], drafts: [], runs: [] },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z" } });
    await agent.setProjectScope({ sessionId: "session-B", path: "C:/B.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(await agent.send({ text: "做一声金属碰撞" }), true);
    assert.ok(fake.startedTask());
    assert.equal(agent.soundDraft.value?.draftId, "d1");
    assert.equal(fake.sentBodies.length, 0);
  } finally {
    scope.stop();
  }
});

test("unified send passes read-only project context into a streaming chat", async () => {
  const { fake, agent, scope } = setup();
  try {
    agent.settings.value = { configured: true } as never;
    fake.setRoute("project", "PROJECT-CONTEXT");
    fake.historyFor("session-B").resolve({
      bundle: { ...bundleFor("C:/B.soundgraph", "conv"), conversations: [], drafts: [], runs: [] },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z" } });
    await agent.setProjectScope({ sessionId: "session-B", path: "C:/B.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(await agent.send({ text: "这个工程有哪些节点？" }), true);
    assert.equal(fake.startedTask(), false);
    const body = fake.sentBodies[0] as { context?: string; text?: string };
    assert.equal(body.text, "这个工程有哪些节点？");
    assert.equal(body.context, "PROJECT-CONTEXT");
  } finally {
    scope.stop();
  }
});
