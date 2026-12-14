/**
 * M3-02 second round: save / save-as history synchronisation.
 *
 * The reported bug: after "save A -> wait -> save-as B", Studio wrote the
 * latest history to B using A's savedAt version, got HISTORY_CONFLICT twice
 * (the second time after clearing the version), and B kept only the old copy.
 * These tests drive the same composable entry the Studio save hook uses.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectScope } from "vue";
import type {
  AgentConversation,
  AneApiClient,
  ProjectHistoryBundle,
  ProjectHistoryExpectation,
  ProjectHistorySaved,
  ProjectHistorySnapshot,
} from "../../packages/anae-api-client/src/index.ts";
import { useAgentChat } from "../../apps/anae-editor/src/studio/agent/useAgentChat.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function bundle(conversationId: string, path = "C:/A.soundgraph"): ProjectHistoryBundle {
  return {
    format: "anae-project-history",
    version: 1,
    project: { key: "ph-test", path, fileName: "A.soundgraph", graphId: "g",
               createdAt: "2026-12-14T00:00:00Z", fileSha256: null },
    savedAt: "2026-12-14T00:00:00Z",
    revision: 1,
    writeId: "hw-aaaaaaaaaaaaaaaa",
    conversations: [{
      id: conversationId,
      title: conversationId,
      createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:00Z",
      messages: [{ id: `${conversationId}-m1`, role: "user", text: conversationId,
                   createdAt: "2026-12-14T00:00:00Z", status: "completed",
                   attachments: [] }],
    }],
    runs: [],
    drafts: [],
    checkpoints: [],
  };
}

function conversationOf(saved: ProjectHistoryBundle): AgentConversation {
  const value = saved.conversations[0]!;
  return {
    id: value.id,
    title: value.title,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    messages: value.messages.map((message) => ({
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
    })),
  };
}

interface SaveCall {
  readonly sessionId: string;
  readonly bundle: ProjectHistoryBundle;
  readonly expected: ProjectHistoryExpectation;
}

function makeClient() {
  const snapshots = new Map<string, ProjectHistorySnapshot>();
  const saves: SaveCall[] = [];
  let failNextSave: { code: string; message: string } | null = null;
  const client = {
    saves,
    setSnapshot(sessionId: string, snapshot: ProjectHistorySnapshot) {
      snapshots.set(sessionId, snapshot);
    },
    failNextSave(error: { code: string; message: string } | null) { failNextSave = error; },
    async importAgentConversation(payload: {
      id?: string; title?: string; createdAt?: string; updatedAt?: string;
      messages: AgentConversation["messages"];
    }): Promise<AgentConversation> {
      return {
        id: payload.id ?? "conv-imported",
        title: payload.title ?? "",
        createdAt: payload.createdAt ?? "2026-12-14T00:00:00Z",
        updatedAt: payload.updatedAt ?? "2026-12-14T00:00:00Z",
        messages: payload.messages,
      };
    },
    async projectHistory(sessionId: string): Promise<ProjectHistorySnapshot> {
      const snapshot = snapshots.get(sessionId);
      if (snapshot === undefined) {
        return {
          bundle: bundle("none"),
          status: { state: "missing", message: "no saved history", savedAt: null,
                    versionId: null, revision: 0 },
        };
      }
      return snapshot;
    },
    async saveProjectHistory(sessionId: string, value: ProjectHistoryBundle,
                             expected: ProjectHistoryExpectation = {}) {
      if (failNextSave !== null) {
        const failure = failNextSave;
        failNextSave = null;
        throw Object.assign(new Error(failure.message), { code: failure.code });
      }
      saves.push({ sessionId, bundle: value, expected });
      const result: ProjectHistorySaved = {
        savedAt: "2026-12-14T02:00:00Z",
        versionId: "hw-bbbbbbbbbbbbbbbb",
        revision: 2,
        path: value.project.path,
        projectKey: "ph-test",
        bytes: 1,
        conversations: value.conversations.length,
        drafts: value.drafts.length,
        runs: value.runs.length,
      };
      return result;
    },
  };
  return client as unknown as AneApiClient & typeof client;
}

function setup() {
  const fake = makeClient();
  const scope = effectScope(true);
  const agent = scope.run(() => useAgentChat({ client: fake }))!;
  return { fake, agent, scope };
}

function savedInfo(versionId: string | null, copied = false, state = "ok",
                    extra: Readonly<Record<string, unknown>> = {}) {
  return {
    state,
    copied,
    savedAt: "2026-12-14T02:00:00Z",
    versionId,
    revision: 2,
    projectKey: "ph-test",
    previousFileShaMatched: true,
    needsRelink: false,
    fileSha256: null,
    ...extra,
  };
}

test("first save binds the real path and syncs history with the target version", async () => {
  const { fake, agent, scope } = setup();
  try {
    await agent.setProjectScope({ sessionId: "session-A", path: null, graphRevision: 1 });
    agent.conversation.value = {
      id: "conv-unsaved", title: "", createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:00Z",
      messages: [{ id: "conv-unsaved-m1", role: "user", text: "首存前的对话",
                   createdAt: "2026-12-14T00:00:00Z", runId: null, status: "sent",
                   model: null, provider: null, usage: null, error: null,
                   attachments: [] }],
    };
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A",
      path: "C:/A.soundgraph",
      graphRevision: 2,
      history: savedInfo(null, false, "missing"),
    });
    assert.equal(synced, true);
    assert.equal(agent.project.value?.path, "C:/A.soundgraph",
                 "a first save must bind project.path so retry entry exists");
    assert.equal(fake.saves.length, 1);
    assert.equal(fake.saves[0]!.expected.expectedVersionId, null);
    assert.equal(fake.saves[0]!.bundle.project.path, "C:/A.soundgraph");
    assert.equal(fake.saves[0]!.bundle.conversations[0]?.id, "conv-unsaved");
    assert.equal(agent.historyStatus.value?.versionId, "hw-bbbbbbbbbbbbbbbb");
    assert.equal(agent.historySync.value.historySaved, true);
  } finally {
    scope.stop();
  }
});

test("save-as syncs to B with B's version, never A's stale savedAt", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-A", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    // The loaded conversation is archived when the user starts a new one, so the
    // save-as bundle must contain both the archived and the unsaved conversation.
    agent.newConversation();
    agent.conversation.value = {
      id: "conv-new", title: "", createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:00Z",
      messages: [{ id: "conv-new-m1", role: "user", text: "新的对话",
                   createdAt: "2026-12-14T00:00:00Z", runId: null, status: "sent",
                   model: null, provider: null, usage: null, error: null,
                   attachments: [] }],
    };
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A",
      path: "C:/B.soundgraph",
      graphRevision: 2,
      history: savedInfo("hw-cccccccccccccccc", true, "ok"),
    });
    assert.equal(synced, true);
    assert.equal(agent.project.value?.path, "C:/B.soundgraph");
    assert.equal(fake.saves.length, 1);
    const call = fake.saves[0]!;
    assert.equal(call.sessionId, "session-A");
    assert.equal(call.bundle.project.path, "C:/B.soundgraph");
    assert.equal(call.expected.expectedVersionId, "hw-cccccccccccccccc");
    assert.notEqual(call.expected.expectedVersionId, "hw-aaaaaaaaaaaaaaaa");
    assert.ok(call.bundle.conversations.some((item) => item.id === "conv-new"),
              "unsaved conversation must be copied to B");
    assert.ok(call.bundle.conversations.some((item) => item.id === "conv-A"));
  } finally {
    scope.stop();
  }
});

test("a conflict refuses the write and retry keeps refusing while the server differs", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    // Another window appended a message: same conversation id, newer content.
    const base = bundle("conv-old", "C:/A.soundgraph");
    const extra = {
      id: "conv-old-m2", role: "assistant" as const, text: "another window reply",
      createdAt: "2026-12-14T00:30:00Z", status: "completed", attachments: [],
    };
    const external = {
      ...base,
      conversations: [{
        ...base.conversations[0]!,
        messages: [...base.conversations[0]!.messages, extra],
      }],
    };
    fake.setSnapshot("session-A", {
      bundle: { ...external, revision: 2, writeId: "hw-bbbbbbbbbbbbbbbb" },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:30:00Z",
                versionId: "hw-bbbbbbbbbbbbbbbb", revision: 2 },
    });
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-bbbbbbbbbbbbbbbb", false, "ok"),
    });
    assert.equal(synced, false, "an ordinary save must not overwrite newer history");
    assert.equal(fake.saves.length, 0, "no history write may be sent");
    assert.equal(agent.historyConflict.value?.kind, "changed");
    assert.equal(agent.historySync.value.projectSaved, true);
    assert.equal(agent.historySync.value.historySaved, false);
    assert.equal(agent.conversation.value?.messages.length, 1,
                 "the local conversation must be preserved, not replaced");
    // Retrying while the server is still ahead must not bypass protection.
    const retried = await agent.retryProjectHistory();
    assert.equal(retried, false);
    assert.equal(fake.saves.length, 0);
    assert.equal(agent.historyConflict.value?.kind, "changed");
  } finally {
    scope.stop();
  }
});

test("a cleared server history is never restored by an old local window", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    // Another window cleared the history: the server now has no bundle.
    fake.setSnapshot("session-A", {
      bundle: { ...bundle("none", "C:/A.soundgraph"), conversations: [], drafts: [],
                runs: [] },
      status: { state: "missing", message: "cleared", savedAt: null,
                versionId: null, revision: 0 },
    });
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: { state: "missing", copied: false, savedAt: null, versionId: null,
                 revision: 0, projectKey: "ph-test" },
    });
    assert.equal(synced, false);
    assert.equal(fake.saves.length, 0, "cleared history must not be resurrected");
    assert.equal(agent.historyConflict.value?.kind, "cleared");
    assert.equal(agent.historySync.value.historySaved, false);
    assert.equal(agent.conversation.value?.messages.length, 1,
                 "the local content stays in memory for recovery");
  } finally {
    scope.stop();
  }
});

test("a same-id draft status change is treated as a server conflict", async () => {
  const { fake, agent, scope } = setup();
  try {
    const loaded = bundle("conv-draft", "C:/A.soundgraph");
    const draft = {
      draftId: "draft-shared", conversationId: "conv-draft",
      baseGraphRevision: 3, status: "created" as const,
      createdAt: "2026-12-14T00:00:00Z", summary: "金属", operationCount: 1,
      code: "x", diagnostics: [], operations: [],
    };
    fake.setSnapshot("session-A", {
      bundle: { ...loaded, drafts: [draft] },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 3 });
    await new Promise((done) => setTimeout(done, 0));
    const externalDraft = { ...draft, status: "applied" as const };
    fake.setSnapshot("session-A", {
      bundle: { ...loaded, drafts: [externalDraft], revision: 2,
                writeId: "hw-bbbbbbbbbbbbbbbb" },
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:30:00Z",
                versionId: "hw-bbbbbbbbbbbbbbbb", revision: 2 },
    });
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 4,
      history: savedInfo("hw-bbbbbbbbbbbbbbbb", false, "ok"),
    });
    assert.equal(synced, false);
    assert.equal(fake.saves.length, 0);
    assert.equal(agent.historyConflict.value?.kind, "changed");
    assert.equal(agent.draftArchive.value[0]?.status, "created",
                 "local draft state is preserved for recovery");
  } finally {
    scope.stop();
  }
});

test("a transient write failure can be retried when the server still matches the base", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    fake.failNextSave({ code: "HISTORY_WRITE_FAILED", message: "disk busy" });
    const first = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-aaaaaaaaaaaaaaaa", false, "ok"),
    });
    assert.equal(first, false);
    assert.equal(agent.historySync.value.historySaved, false);
    assert.equal(agent.historyConflict.value, null,
                 "a transient write error is not a content conflict");
    const retried = await agent.retryProjectHistory();
    assert.equal(retried, true);
    assert.equal(fake.saves.at(-1)?.expected.expectedVersionId,
                 "hw-aaaaaaaaaaaaaaaa");
    assert.equal(agent.historyConflict.value, null);
  } finally {
    scope.stop();
  }
});

test("an ordinary save with no external change still writes with the local base version", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-aaaaaaaaaaaaaaaa", false, "ok"),
    });
    assert.equal(synced, true);
    assert.equal(fake.saves.length, 1);
    assert.equal(fake.saves[0]?.expected.expectedVersionId,
                 "hw-aaaaaaaaaaaaaaaa");
    assert.equal(agent.historyConflict.value, null);
  } finally {
    scope.stop();
  }
});

test("retry without a bound project path reports a clear error instead of guessing", async () => {
  const { agent, scope } = setup();
  try {
    await agent.setProjectScope({ sessionId: "session-A", path: null, graphRevision: 1 });
    assert.equal(await agent.retryProjectHistory(), false);
    assert.ok((agent.historyError.value ?? "").length > 0);
  } finally {
    scope.stop();
  }
});

test("late history write from project A never lands in B after save-as rebind", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-A"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/B.soundgraph", graphRevision: 2,
      history: savedInfo("hw-cccccccccccccccc", true, "ok"),
    });
    // A late save for the old path must be refused by the scope check.
    const write = agent.saveProjectHistory("C:/A.soundgraph", { sessionId: "session-B" });
    assert.equal(await write, false);
    assert.equal(fake.saves.filter((call) => call.sessionId === "session-B").length, 0);
  } finally {
    scope.stop();
  }
});

test("a trusted same-path save relinks the new project SHA with the local base version", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    // The project file SHA changed, so a plain read would report mismatch; the
    // save response tells the client that this was its own trusted save.
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "mismatch", message: "project file changed",
                savedAt: null, versionId: null, revision: 0 },
    });
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-aaaaaaaaaaaaaaaa", false, "ok",
                         { needsRelink: true, previousFileShaMatched: true }),
    });
    assert.equal(synced, true);
    assert.equal(fake.saves.length, 1);
    assert.equal(fake.saves[0]?.expected.expectedVersionId,
                 "hw-aaaaaaaaaaaaaaaa",
                 "the relink must reuse the local base version, not a fresh one");
    assert.equal(agent.historyConflict.value, null);
    assert.equal(agent.historyError.value, null);
  } finally {
    scope.stop();
  }
});

test("a failed relink write can be retried without reading a mismatched history", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "mismatch", message: "project file changed",
                savedAt: null, versionId: null, revision: 0 },
    });
    fake.failNextSave({ code: "HISTORY_WRITE_FAILED", message: "disk busy" });
    const first = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-aaaaaaaaaaaaaaaa", false, "ok",
                         { needsRelink: true, previousFileShaMatched: true }),
    });
    assert.equal(first, false);
    assert.equal(fake.saves.length, 0);
    assert.equal(agent.historyConflict.value, null,
                 "a transient write failure is not a content conflict");
    const retried = await agent.retryProjectHistory();
    assert.equal(retried, true);
    assert.equal(fake.saves.at(-1)?.expected.expectedVersionId,
                 "hw-aaaaaaaaaaaaaaaa");
    assert.equal(agent.historyError.value, null);
  } finally {
    scope.stop();
  }
});

test("an external project replacement is refused instead of adopting old history", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    const synced = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo(null, false, "mismatch",
                         { previousFileShaMatched: false, needsRelink: false }),
    });
    assert.equal(synced, false);
    assert.equal(fake.saves.length, 0, "no history write may be sent");
    assert.equal(agent.historyConflict.value?.kind, "unreadable");
    assert.equal(agent.historySync.value.projectSaved, true);
    assert.equal(agent.historySync.value.historySaved, false);
    assert.equal(agent.conversation.value?.messages.length, 1);
  } finally {
    scope.stop();
  }
});

test("repeated trusted saves chain their versions without conflicts", async () => {
  const { fake, agent, scope } = setup();
  try {
    fake.setSnapshot("session-A", {
      bundle: bundle("conv-old", "C:/A.soundgraph"),
      status: { state: "ok", message: "", savedAt: "2026-12-14T00:00:00Z",
                versionId: "hw-aaaaaaaaaaaaaaaa", revision: 1 },
    });
    await agent.setProjectScope({ sessionId: "session-A", path: "C:/A.soundgraph",
                                  graphRevision: 1 });
    await new Promise((done) => setTimeout(done, 0));
    const first = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 2,
      history: savedInfo("hw-aaaaaaaaaaaaaaaa", false, "ok",
                         { needsRelink: true, previousFileShaMatched: true }),
    });
    assert.equal(first, true);
    const second = await agent.handleProjectSaved({
      sessionId: "session-A", path: "C:/A.soundgraph", graphRevision: 3,
      history: savedInfo("hw-bbbbbbbbbbbbbbbb", false, "ok",
                         { needsRelink: true, previousFileShaMatched: true }),
    });
    assert.equal(second, true);
    assert.equal(fake.saves.at(-1)?.expected.expectedVersionId,
                 "hw-bbbbbbbbbbbbbbbb");
    assert.equal(agent.historyConflict.value, null);
  } finally {
    scope.stop();
  }
});
