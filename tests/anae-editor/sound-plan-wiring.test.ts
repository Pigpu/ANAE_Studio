/**
 * M3-04 Studio wiring: the SoundPlan card's state comes from real draft-task
 * events and the saved creative history, never from model text.
 *
 * These tests drive the composable the panel uses and check the four paths that
 * matter for the UI contract:
 *
 * - `plan.created` / `plan.mapping` are kept while the draft is still running;
 * - `draft.created` prefers its authoritative plan+mapping pair but falls back
 *   to what `plan.created` already delivered;
 * - a plan cancelled during planning leaves no plan card and no active stage;
 * - a plan restored from project history renders read-only, while an old saved
 *   record without a plan leaves the card absent (not broken);
 * - saving the project history keeps the loaded plan records.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectScope } from "vue";
import type {
  AgentConversation,
  AgentSoundDraft,
  AneApiClient,
  ProjectHistoryBundle,
  ProjectHistoryPlanRecord,
  ProjectHistorySaved,
  SoundPlan,
  SoundPlanMapping,
} from "../../packages/anae-api-client/src/index.ts";
import { useAgentChat } from "../../apps/anae-editor/src/studio/agent/useAgentChat.ts";

const CONVERSATION_ID = "conv-new";

function tick(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

function planFixture(overrides: Readonly<Record<string, unknown>> = {}): SoundPlan {
  return {
    schemaVersion: "1.0",
    planId: "plan-0123456789abcdef",
    planRevision: 1,
    createdAt: "2026-12-14T00:00:00Z",
    status: "validated",
    project: { sessionId: "session-B", graphId: "g", fileName: "B.soundgraph" },
    conversationId: CONVERSATION_ID,
    requestId: "req-1",
    taskId: "task-1",
    runId: null,
    baseGraphRevision: 1,
    baseDefinitionRevision: 1,
    draftId: null,
    appliedRevision: null,
    appliedAt: null,
    model: null,
    intent: {
      summary: "一声短促的金属碰撞",
      requestText: "做一声金属碰撞",
      designType: "oneshot",
      durationSeconds: 1.2,
      material: "steel",
    },
    targets: { peakDbfs: -6 },
    layers: [
      { layerId: "metal-resonance", name: "金属共振", role: "非谐波模态共振" },
    ],
    sharedNodes: [],
    connections: [],
    output: null,
    timeline: [{ stageId: "hit", startSeconds: 0, endSeconds: 0.3 }],
    controls: [],
    constraints: { hard: ["时长不超过 2 秒"], soft: [] },
    procedural: null,
    support: { host: "anae-sound-plan/1", contract: "anae-sound-plan/1",
               features: {}, unsupported: [] },
    diagnostics: [],
    mapping: null,
    ...overrides,
  } as unknown as SoundPlan;
}

function mappingFixture(): SoundPlanMapping {
  return {
    checkedAt: "2026-12-14T00:00:05Z",
    graphRevision: 12,
    draftId: "d1",
    layers: [{
      layerId: "metal-resonance",
      status: "implemented",
      nodeIds: ["metal-low"],
      connectionIds: [],
      parameterTargets: [],
      outputPath: true,
      missingNodeIds: [],
      missingConnectionIds: [],
      reason: "",
    }],
    shared: { nodeIds: [], status: "missing" },
    controls: [],
    summary: { implemented: 1, partial: 0, missing: 0, unsupported: 0, total: 1 },
    unmappedNodeIds: [],
  };
}

function draftFixture(): AgentSoundDraft {
  return {
    draftId: "d1",
    conversationId: CONVERSATION_ID,
    instruction: "做一声金属碰撞",
    summary: "金属碰撞",
    operations: [],
    operationCount: 0,
    code: null,
    diff: null,
    baseGraphRevision: 1,
    draftGraphRevision: 2,
    model: null,
    provider: null,
    usage: null,
    latencyMs: null,
    createdAt: "2026-12-14T00:00:01Z",
    status: "created",
  };
}

function historyPlanRecord(overrides: Partial<{
  conversationId: string | null;
  plan: SoundPlan;
  mapping: SoundPlanMapping | null;
  draftId: string | null;
}> = {}): ProjectHistoryPlanRecord {
  const plan = overrides.plan ?? planFixture();
  return {
    planId: plan.planId,
    plan,
    mapping: overrides.mapping ?? null,
    draftId: overrides.draftId ?? null,
    status: "validated",
    createdAt: "2026-12-14T00:00:00Z",
    updatedAt: "2026-12-14T00:00:00Z",
    appliedRevision: null,
    appliedAt: null,
    conversationId: overrides.conversationId === undefined
      ? CONVERSATION_ID
      : overrides.conversationId,
  };
}

function bundleFor(
  conversationId: string,
  plans: readonly ProjectHistoryPlanRecord[] = [],
): ProjectHistoryBundle {
  const saved: ProjectHistoryBundle = {
    format: "anae-project-history",
    version: 1,
    project: {
      key: "",
      path: "C:/B.soundgraph",
      fileName: "B.soundgraph",
      graphId: "g",
      createdAt: "2026-12-14T00:00:00Z",
      fileSha256: null,
    },
    savedAt: "2026-12-14T00:00:01Z",
    conversations: [{
      id: conversationId,
      title: "金属碰撞",
      createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:01Z",
      messages: [{
        id: "m1",
        role: "user",
        text: "做一声金属碰撞",
        createdAt: "2026-12-14T00:00:00Z",
        status: "completed",
        attachments: [],
      }],
    }],
    runs: [],
    drafts: [],
    ...(plans.length > 0 ? { plans } : {}),
    checkpoints: [],
  };
  return saved;
}

function makeClient() {
  const history = new Map<string, {
    promise: Promise<{ bundle: ProjectHistoryBundle; status: unknown }>;
    resolve: (value: { bundle: ProjectHistoryBundle; status: unknown }) => void;
  }>();
  const saves: ProjectHistoryBundle[] = [];
  let draftTaskEvents: Array<Record<string, unknown>> = [];
  let routeAction: "chat" | "project" | "draft" = "draft";

  const historyFor = (sessionId: string) => {
    const existing = history.get(sessionId);
    if (existing !== undefined) return existing;
    let resolve!: (value: { bundle: ProjectHistoryBundle; status: unknown }) => void;
    const promise = new Promise<{ bundle: ProjectHistoryBundle; status: unknown }>((done) => {
      resolve = done;
    });
    const entry = { promise, resolve };
    history.set(sessionId, entry);
    return entry;
  };

  const client = {
    historyFor,
    saves,
    setRoute(action: "chat" | "project" | "draft") { routeAction = action; },
    setDraftTaskEvents(events: Array<Record<string, unknown>>) { draftTaskEvents = events; },
    async projectHistory(sessionId: string) {
      return historyFor(sessionId).promise;
    },
    async importAgentConversation(payload: {
      id?: string; title?: string; createdAt?: string; updatedAt?: string;
      messages: AgentConversation["messages"];
    }) {
      return {
        id: payload.id ?? CONVERSATION_ID,
        title: payload.title ?? "",
        createdAt: payload.createdAt ?? "2026-12-14T00:00:00Z",
        updatedAt: payload.updatedAt ?? "2026-12-14T00:00:00Z",
        messages: payload.messages,
      } satisfies AgentConversation;
    },
    async saveProjectHistory(_sessionId: string, bundle: ProjectHistoryBundle) {
      saves.push(bundle);
      return {
        savedAt: "2026-12-14T02:00:00Z",
        path: bundle.project.path,
        projectKey: "ph-test",
        bytes: 1,
        conversations: bundle.conversations.length,
        drafts: bundle.drafts.length,
        runs: bundle.runs.length,
        plans: bundle.plans?.length ?? 0,
      } satisfies ProjectHistorySaved;
    },
    async clearProjectHistory() { return { removed: true }; },
    async routeAgentMessage() {
      return {
        action: routeAction,
        instruction: "做一声金属碰撞",
        reason: "model",
        context: "",
        model: "mock",
        provider: "mock",
        usage: null,
        latencyMs: 10,
      };
    },
    async createAgentConversation(title = "") {
      return {
        id: CONVERSATION_ID,
        title,
        createdAt: "2026-12-14T00:00:00Z",
        updatedAt: "2026-12-14T00:00:00Z",
        messages: [],
      } satisfies AgentConversation;
    },
    async startSoundDraftTask() {
      return { taskId: "task-1", conversationId: CONVERSATION_ID, sessionId: "session-B" };
    },
    async streamSoundDraftTask(_taskId: string, _sessionId: string, options: {
      onEvent: (event: Record<string, unknown>) => void;
    }) {
      for (const event of draftTaskEvents) options.onEvent(event);
    },
    async cancelSoundDraftTask() { return { taskId: "task-1", cancelled: true }; },
    async getAgentConversation() {
      return {
        id: CONVERSATION_ID,
        title: "",
        createdAt: "2026-12-14T00:00:00Z",
        updatedAt: "2026-12-14T00:00:00Z",
        messages: [],
      } satisfies AgentConversation;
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

async function openProject(
  fake: ReturnType<typeof makeClient>,
  agent: ReturnType<typeof useAgentChat>,
  bundle: ProjectHistoryBundle,
): Promise<void> {
  fake.historyFor("session-B").resolve({
    bundle,
    status: { state: "ok", message: "", savedAt: bundle.savedAt },
  });
  await agent.setProjectScope({
    sessionId: "session-B",
    path: "C:/B.soundgraph",
    graphRevision: 1,
  });
  await tick();
}

function draftEvent(sequence: number, type: string, payload: Record<string, unknown>) {
  return { sequence, type, timestamp: `2026-12-14T00:00:0${sequence}Z`, payload };
}

test("plan.created and plan.mapping stay visible before and after draft.created", async () => {
  const { fake, agent, scope } = setup();
  try {
    await openProject(fake, agent, bundleFor("conv-new"));
    agent.settings.value = { configured: true } as never;
    const plan = planFixture();
    const mapping = mappingFixture();
    fake.setDraftTaskEvents([
      draftEvent(1, "plan.started", { stage: "plan", label: "制定声音设计计划" }),
      draftEvent(2, "plan.created", {
        stage: "plan", plan, planId: plan.planId, layerCount: 1, designType: "oneshot",
      }),
      draftEvent(3, "plan.mapping", {
        ...mapping, stage: "mapping", planId: plan.planId,
      }),
      draftEvent(4, "draft.created", {
        stage: "created", draft: draftFixture(), plan, mapping: null,
      }),
    ]);
    assert.equal(await agent.send({ text: "做一声金属碰撞" }), true);
    assert.equal(agent.soundPlan.value?.planId, plan.planId);
    assert.equal(agent.soundPlanRestored.value, false);
    // `draft.created` carried no mapping, so the `plan.mapping` view survives.
    assert.equal(agent.soundPlanMapping.value?.summary.total, 1);
    assert.equal(agent.soundDraft.value?.draftId, "d1");
  } finally {
    scope.stop();
  }
});

test("draft.created prefers its authoritative plan and mapping pair", async () => {
  const { fake, agent, scope } = setup();
  try {
    await openProject(fake, agent, bundleFor("conv-new"));
    agent.settings.value = { configured: true } as never;
    const stalePlan = planFixture();
    const authoritativePlan = planFixture({
      planId: "plan-fedcba9876543210",
      intent: {
        summary: "程序化引擎声",
        requestText: "做引擎声",
        designType: "procedural",
      },
      layers: [
        { layerId: "engine-base", name: "引擎基频", role: "基频" },
        { layerId: "mechanical", name: "机械噪声", role: "噪声层" },
      ],
    });
    const authoritativeMapping: SoundPlanMapping = {
      ...mappingFixture(),
      summary: { implemented: 2, partial: 0, missing: 0, unsupported: 0, total: 2 },
      layers: [],
    };
    fake.setDraftTaskEvents([
      draftEvent(1, "plan.created", {
        stage: "plan", plan: stalePlan, planId: stalePlan.planId, layerCount: 1,
      }),
      draftEvent(2, "draft.created", {
        stage: "created", draft: draftFixture(),
        plan: authoritativePlan, mapping: authoritativeMapping,
      }),
    ]);
    assert.equal(await agent.send({ text: "做引擎声" }), true);
    assert.equal(agent.soundPlan.value?.planId, "plan-fedcba9876543210");
    assert.equal(agent.soundPlan.value?.intent.designType, "procedural");
    assert.equal(agent.soundPlanMapping.value?.summary.total, 2);
    await agent.saveProjectHistory("C:/B.soundgraph");
    const saved = fake.saves.at(-1)!;
    const authoritative = saved.plans?.find(
      (record) => record.planId === "plan-fedcba9876543210");
    assert.ok(authoritative !== undefined);
    assert.equal(authoritative.draftId, "d1");
    assert.equal(authoritative.plan.intent.designType, "procedural");
  } finally {
    scope.stop();
  }
});

test("cancelling during planning leaves no plan card and no running stage", async () => {
  const { fake, agent, scope } = setup();
  try {
    await openProject(fake, agent, bundleFor("conv-new"));
    agent.settings.value = { configured: true } as never;
    fake.setDraftTaskEvents([
      draftEvent(1, "plan.started", { stage: "plan", label: "制定声音设计计划" }),
      draftEvent(2, "model.requested", { stage: "model", phase: "plan" }),
      draftEvent(3, "plan.cancelled", { stage: "plan", label: "计划已取消" }),
      draftEvent(4, "draft.cancelled", { stage: "cancelled", label: "已取消" }),
    ]);
    // The cancelled task reports false (no draft was produced); the panel state
    // still has to collapse honestly.
    await agent.send({ text: "做一声金属碰撞" });
    assert.equal(agent.soundPlan.value, null);
    assert.equal(agent.soundPlanMapping.value, null);
    assert.equal(agent.draftTaskPhase.value, "cancelled");
    assert.equal(agent.drafting.value, false);
    const planStage = agent.draftStages.value.find((stage) => stage.id === "plan");
    assert.equal(planStage?.status, "skipped");
    assert.ok(!agent.draftStages.value.some((stage) => stage.status === "active"));
  } finally {
    scope.stop();
  }
});

test("a saved plan is restored read-only, and old records without plans stay absent", async () => {
  const { fake, agent, scope } = setup();
  try {
    const plan = planFixture();
    await openProject(fake, agent,
      bundleFor("conv-new", [historyPlanRecord({ plan, mapping: mappingFixture() })]));
    assert.equal(agent.soundPlan.value?.planId, plan.planId);
    assert.equal(agent.soundPlanRestored.value, true);
    assert.equal(agent.soundPlanMapping.value?.summary.total, 1);
    assert.equal(agent.soundDraft.value, null);
  } finally {
    scope.stop();
  }

  const second = setup();
  try {
    await openProject(second.fake, second.agent, bundleFor("conv-new"));
    assert.equal(second.agent.soundPlan.value, null);
    assert.equal(second.agent.soundPlanRestored.value, false);
  } finally {
    second.scope.stop();
  }
});

test("saving the project history preserves plans loaded from that project", async () => {
  const { fake, agent, scope } = setup();
  try {
    const plan = planFixture();
    await openProject(fake, agent, bundleFor("conv-new", [historyPlanRecord({ plan })]));
    assert.equal(await agent.saveProjectHistory("C:/B.soundgraph"), true);
    const saved = fake.saves.at(-1)!;
    assert.equal(saved.plans?.length, 1);
    assert.equal(saved.plans?.[0]?.planId, plan.planId);
    assert.equal(saved.plans?.[0]?.status, "validated");
    assert.ok(saved.conversations.length > 0);
  } finally {
    scope.stop();
  }
});
