/**
 * M3-04 SoundPlan v1 public contract (TypeScript side).
 *
 * Two valid plans are shared with the Python contract tests and the JSON Schema
 * test as JSON documents (see `tests/fixtures/sound-plan-valid-*.json`); the
 * constants below are the source those documents were generated from.
 *
 * The defensive reader in `packages/anae-api-client/src/sound-plan.ts` is a
 * display guard, not the host validator: it rejects documents that cannot be
 * rendered (wrong version, missing identity, non-finite numbers) but it never
 * re-implements the host's semantic checks.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  SOUND_PLAN_ENGINE,
  SOUND_PLAN_METAL,
} from "../fixtures/sound-plan-valid.ts";
import {
  AneApiError,
  MAX_ENVELOPE_POINTS,
  MAX_PLAN_CONNECTIONS,
  MAX_PLAN_LAYERS,
  MAX_PLAN_TIMELINE_STAGES,
  SOUND_PLAN_SCHEMA_VERSION,
  createAneApiClient,
  parseSoundPlan,
  planLayerStatus,
  planSummaryLine,
  soundPlanFromDraftPayload,
  unknownPlanVersion,
  type SoundPlan,
} from "../../packages/anae-api-client/src/index.ts";

// The two shared documents are reused by the Python and JSON Schema contract
// tests; re-export them so this file is the one import point for M3-04 plans.
export { SOUND_PLAN_ENGINE, SOUND_PLAN_METAL };

function fixtureJson(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")) as unknown;
}

function planOf(value: unknown): SoundPlan {
  const parsed = parseSoundPlan(value);
  if (!parsed.ok) assert.fail(`${parsed.error.code} at ${parsed.error.path ?? "$"}: ${parsed.error.message}`);
  return parsed.value;
}

/* ------------------------------------------------------------------ */
/* Valid plans                                                         */
/* ------------------------------------------------------------------ */

test("the persisted metal one-shot plan parses and keeps every field", () => {
  const plan = planOf(SOUND_PLAN_METAL);

  assert.deepEqual(plan, SOUND_PLAN_METAL, "the reader must not drop or rewrite fields");
  assert.equal(plan.schemaVersion, SOUND_PLAN_SCHEMA_VERSION);
  assert.equal(plan.intent.designType, "oneshot");
  assert.equal(plan.intent.durationSeconds, 1.4);
  assert.equal(plan.layers.length, 2);
  assert.deepEqual(plan.layers.map(layer => layer.layerId), ["impact-transient", "metal-resonance"]);
  assert.deepEqual(plan.sharedNodes.map(node => node.nodeId), ["metal-mix"]);
  assert.equal(plan.connections.length, 2);
  assert.deepEqual(plan.output, { nodeId: "metal-mix", portId: "audioOut" });
  assert.equal(plan.timeline.length, 2);
  assert.equal(plan.controls.length, 0);
  assert.equal(plan.procedural, null);

  // Node proposals, envelope, targets, constraints and assumptions survive.
  const shared = plan.sharedNodes[0]!;
  assert.deepEqual(shared.parameters, { gain: 0.6 });
  assert.deepEqual(shared.envelopes["gain"]?.map(point => point.timeSeconds), [0, 0.05, 1.2]);
  assert.deepEqual(plan.layers[1]?.nodes?.[0]?.parameters, { frequency: 420, decay: 0.5, gain: 0.7 });
  assert.deepEqual(plan.targets.spectrum, { lowHz: 200, highHz: 12000, centroidStartHz: 4200, centroidEndHz: 1800 });
  assert.deepEqual(plan.intent.constraints?.[0], { kind: "hard", text: "必须有清晰瞬态", source: "user" });
  assert.deepEqual(plan.intent.assumptions?.[0], { field: "material", value: "steel", reason: "用户只说了金属" });
  assert.deepEqual(plan.constraints, { hard: ["必须有清晰瞬态"], soft: ["不要过长的尾音"] });
  assert.equal(plan.mapping?.summary.implemented, 2);
  assert.deepEqual(plan.support.unsupported.map(item => item.feature), ["deterministicSeed"]);
});

test("the persisted procedural engine plan parses with its dynamic behaviour", () => {
  const plan = planOf(SOUND_PLAN_ENGINE);

  assert.deepEqual(plan, SOUND_PLAN_ENGINE);
  assert.equal(plan.intent.designType, "procedural");
  assert.equal(plan.layers.length, 2);
  assert.deepEqual(plan.procedural?.states?.map(state => state.stateId), ["idle", "cruise", "accel"]);
  assert.deepEqual(plan.procedural?.transitions?.[0], { from: "idle", to: "accel", seconds: 0.8 });
  assert.deepEqual(plan.procedural?.events?.[0], {
    eventId: "load-step",
    label: "负载突增",
    controlId: "load",
    description: "脚步或坡道导致的负载跳变",
  });
  assert.deepEqual(plan.procedural?.random, { kind: "seeded", seed: 11, timingJitterMs: 4, levelJitterDb: 0.8 });
  assert.equal(plan.procedural?.previewSeconds, 5);
  assert.equal(plan.procedural?.continuous, true);

  // External controls are described but the host honestly marks them unsupported.
  assert.deepEqual(plan.controls.map(control => control.controlId), ["rpm", "load"]);
  assert.equal(plan.controls[0]?.support, "unsupported");
  assert.deepEqual(plan.support.unsupported.map(item => item.feature), [
    "externalContinuousControls",
    "stateTransitions",
    "externalEvents",
    "deterministicSeed",
  ]);
  assert.deepEqual(plan.mapping?.controls.map(control => control.status), ["unsupported", "unsupported"]);
});

test("the shared JSON fixtures are the same documents the constants describe", () => {
  assert.deepEqual(fixtureJson("sound-plan-valid-metal.json"), SOUND_PLAN_METAL);
  assert.deepEqual(fixtureJson("sound-plan-valid-engine.json"), SOUND_PLAN_ENGINE);
});

/* ------------------------------------------------------------------ */
/* Defensive reader                                                    */
/* ------------------------------------------------------------------ */

test("structurally unusable plans are rejected before rendering", () => {
  const { schemaVersion: _schemaVersion, ...withoutVersion } = SOUND_PLAN_METAL;
  const { planId: _planId, ...withoutPlanId } = SOUND_PLAN_METAL;
  const { durationSeconds: _duration, ...intentWithoutDuration } = SOUND_PLAN_METAL.intent;

  const cases: readonly {
    readonly label: string;
    readonly value: unknown;
    readonly code: string;
    readonly path: string;
  }[] = [
    { label: "not an object", value: 42, code: "INVALID_SCHEMA", path: "$" },
    { label: "null", value: null, code: "INVALID_SCHEMA", path: "$" },
    { label: "an array", value: [], code: "INVALID_SCHEMA", path: "$" },
    {
      label: "wrong schemaVersion",
      value: { ...SOUND_PLAN_METAL, schemaVersion: "0.9" },
      code: "PLAN_UNSUPPORTED_VERSION",
      path: "$.schemaVersion",
    },
    { label: "missing schemaVersion", value: withoutVersion, code: "PLAN_UNSUPPORTED_VERSION", path: "$.schemaVersion" },
    { label: "missing planId", value: withoutPlanId, code: "INVALID_SCHEMA", path: "$.planId" },
    {
      label: "layers is not an array",
      value: { ...SOUND_PLAN_METAL, layers: { "0": SOUND_PLAN_METAL.layers[0] } },
      code: "INVALID_SCHEMA",
      path: "$.layers",
    },
    {
      label: "layer without an id",
      value: { ...SOUND_PLAN_METAL, layers: [{ name: "无 id 声层" }] },
      code: "INVALID_SCHEMA",
      path: "$.layers[0].layerId",
    },
    {
      label: "infinite target",
      value: {
        ...SOUND_PLAN_METAL,
        targets: { ...SOUND_PLAN_METAL.targets, fundamentalHz: Number.POSITIVE_INFINITY },
      },
      code: "INVALID_SCHEMA",
      path: "$.targets.fundamentalHz",
    },
    {
      label: "NaN envelope point",
      value: {
        ...SOUND_PLAN_METAL,
        layers: [
          {
            ...SOUND_PLAN_METAL.layers[0]!,
            time: { startSeconds: Number.NaN, durationSeconds: 0.06 },
          },
          SOUND_PLAN_METAL.layers[1]!,
        ],
      },
      code: "INVALID_SCHEMA",
      path: "$.layers[0].time.startSeconds",
    },
    {
      label: "unknown designType",
      value: {
        ...SOUND_PLAN_METAL,
        intent: { ...intentWithoutDuration, designType: "song" },
      },
      code: "INVALID_SCHEMA",
      path: "$.intent.designType",
    },
    {
      label: "unknown plan status",
      value: { ...SOUND_PLAN_METAL, status: "rejected" },
      code: "INVALID_SCHEMA",
      path: "$.status",
    },
  ];

  for (const item of cases) {
    const parsed = parseSoundPlan(item.value);
    assert.equal(parsed.ok, false, item.label);
    if (parsed.ok) continue;
    assert.equal(parsed.error.code, item.code, item.label);
    assert.equal(parsed.error.path, item.path, item.label);
  }
});

test("the display reader does not re-implement the host validator", () => {
  // Duplicate ids and unknown modules are the Python host's job: they are
  // semantic rules that must not break rendering here.
  const duplicatedLayers: unknown = {
    ...SOUND_PLAN_METAL,
    layers: [SOUND_PLAN_METAL.layers[0]!, SOUND_PLAN_METAL.layers[0]!],
  };
  assert.equal(parseSoundPlan(duplicatedLayers).ok, true);

  const unknownModule: unknown = {
    ...SOUND_PLAN_METAL,
    sharedNodes: [
      { nodeId: "ghost-node", moduleId: "anae.ghost-module", moduleVersion: "9.9.9", parameters: {}, envelopes: {} },
    ],
  };
  assert.equal(parseSoundPlan(unknownModule).ok, true);
});

/* ------------------------------------------------------------------ */
/* Version guard                                                       */
/* ------------------------------------------------------------------ */

test("only schemaVersion 1.0 is a known plan version", () => {
  assert.equal(unknownPlanVersion("1.0"), false);
  assert.equal(unknownPlanVersion("0.9"), true);
  assert.equal(unknownPlanVersion(undefined), true);
  assert.equal(unknownPlanVersion(null), true);
  assert.equal(unknownPlanVersion(1), true);
  assert.equal(unknownPlanVersion({}), true);
  assert.equal(unknownPlanVersion({ schemaVersion: "0.9" }), true);
  assert.equal(unknownPlanVersion({ schemaVersion: SOUND_PLAN_SCHEMA_VERSION }), false);
  assert.equal(unknownPlanVersion(SOUND_PLAN_METAL), false);
});

test("an old-version fixture is recognised as read-only by both guards", () => {
  const oldVersion = fixtureJson("sound-plan-invalid-schema-version.json");
  assert.equal(unknownPlanVersion(oldVersion), true);
  const parsed = parseSoundPlan(oldVersion);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.error.code, "PLAN_UNSUPPORTED_VERSION");
    assert.equal(parsed.error.path, "$.schemaVersion");
  }
});

/* ------------------------------------------------------------------ */
/* Layer status and summary line                                       */
/* ------------------------------------------------------------------ */

test("a layer status comes from the host mapping, never from a model claim", () => {
  assert.equal(planLayerStatus(SOUND_PLAN_METAL, "impact-transient"), "implemented");
  assert.equal(planLayerStatus(SOUND_PLAN_METAL, "metal-resonance"), "implemented");
  assert.equal(planLayerStatus(SOUND_PLAN_METAL, "ghost-layer"), "unmapped");

  const mapping = SOUND_PLAN_METAL.mapping!;
  const partial: SoundPlan = {
    ...SOUND_PLAN_METAL,
    mapping: {
      ...mapping,
      layers: [
        { ...mapping.layers[0]!, status: "partial", reason: "缺少节点 metal-low" },
        mapping.layers[1]!,
      ],
    },
  };
  assert.equal(planLayerStatus(partial, "impact-transient"), "partial");

  // No mapping yet (the draft never got that far): every layer is unmapped.
  assert.equal(planLayerStatus({ ...SOUND_PLAN_METAL, mapping: null }, "metal-resonance"), "unmapped");
  const { mapping: _mapping, ...withoutMapping } = SOUND_PLAN_METAL;
  assert.equal(planLayerStatus(withoutMapping as unknown as SoundPlan, "metal-resonance"), "unmapped");
});

test("the summary line is factual for one-shot and procedural plans", () => {
  const oneshot = planSummaryLine(SOUND_PLAN_METAL);
  assert.match(oneshot, /一次性音效/);
  assert.match(oneshot, /2 个声层/);
  assert.match(oneshot, /1\.4 秒/);

  const procedural = planSummaryLine(SOUND_PLAN_ENGINE);
  assert.match(procedural, /程序化/);
  assert.match(procedural, /2 个声层/);
  assert.match(procedural, /持续运行/);
  assert.match(procedural, /试听 5 秒/);

  const { durationSeconds: _duration, ...intentWithoutDuration } = SOUND_PLAN_METAL.intent;
  const noDuration: SoundPlan = { ...SOUND_PLAN_METAL, intent: intentWithoutDuration };
  assert.match(planSummaryLine(noDuration), /时长未声明/);
});

/* ------------------------------------------------------------------ */
/* Payload extraction                                                  */
/* ------------------------------------------------------------------ */

test("a plan is picked out of plan.created / draft.created payloads", () => {
  assert.deepEqual(soundPlanFromDraftPayload({ plan: SOUND_PLAN_METAL }), SOUND_PLAN_METAL);
  assert.deepEqual(soundPlanFromDraftPayload({ draft: { plan: SOUND_PLAN_ENGINE } }), SOUND_PLAN_ENGINE);
  assert.deepEqual(
    soundPlanFromDraftPayload({
      draft: { plan: SOUND_PLAN_ENGINE },
      plan: SOUND_PLAN_ENGINE,
      mapping: SOUND_PLAN_ENGINE.mapping,
    }),
    SOUND_PLAN_ENGINE,
  );

  assert.equal(soundPlanFromDraftPayload({}), null);
  assert.equal(soundPlanFromDraftPayload(null), null);
  assert.equal(soundPlanFromDraftPayload(undefined), null);
  assert.equal(soundPlanFromDraftPayload("garbage"), null);
  assert.equal(soundPlanFromDraftPayload({ plan: "not a plan" }), null);
  assert.equal(soundPlanFromDraftPayload({ plan: { schemaVersion: "0.9" } }), null);
  assert.equal(soundPlanFromDraftPayload({ draft: {} }), null);
});

/* ------------------------------------------------------------------ */
/* Shared invalid fixtures (checked semantically by the Python tests)  */
/* ------------------------------------------------------------------ */

test("the invalid fixtures are small model-shaped documents for the host tests", () => {
  const duplicate = fixtureJson("sound-plan-invalid-duplicate-layer-id.json") as {
    planId?: unknown;
    layers: readonly { layerId?: string }[];
  };
  assert.equal(duplicate.planId, undefined, "invalid fixtures are model output, not host-bound plans");
  assert.equal(duplicate.layers[0]?.layerId, duplicate.layers[1]?.layerId);

  const unknownModule = fixtureJson("sound-plan-invalid-unknown-module.json") as {
    layers: readonly { nodes?: readonly { moduleId?: string }[] }[];
  };
  assert.equal(unknownModule.layers[0]?.nodes?.[0]?.moduleId, "anae.not-a-module");

  const frequency = fixtureJson("sound-plan-invalid-frequency-range.json") as {
    layers: readonly { nodes?: readonly { parameters?: { frequency?: number } }[] }[];
  };
  assert.equal(frequency.layers[0]?.nodes?.[0]?.parameters?.frequency, 9000);

  const dangling = fixtureJson("sound-plan-invalid-dangling-reference.json") as {
    layers: readonly { relations?: readonly { layerId?: string }[] }[];
  };
  assert.equal(dangling.layers[0]?.relations?.[0]?.layerId, "ghost");

  // JSON has no Infinity literal; `1e999` decodes to Infinity in both JS and
  // Python, which is exactly the non-finite value the host rejects.
  const nonFinite = fixtureJson("sound-plan-invalid-non-finite.json") as {
    targets?: { fundamentalHz?: number };
  };
  assert.equal(Number.isFinite(nonFinite.targets?.fundamentalHz), false);
  const withHostIdentity: unknown = {
    ...(nonFinite as Record<string, unknown>),
    planId: "plan-0000000000000000",
    status: "validated",
  };
  const rejected = parseSoundPlan(withHostIdentity);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.error.path, "$.targets.fundamentalHz");
});

/* ------------------------------------------------------------------ */
/* Budget constants and the HTTP client surface                        */
/* ------------------------------------------------------------------ */

test("the exported budgets mirror the host limits", () => {
  assert.equal(SOUND_PLAN_SCHEMA_VERSION, "1.0");
  assert.equal(MAX_PLAN_LAYERS, 8);
  assert.equal(MAX_PLAN_CONNECTIONS, 56);
  assert.equal(MAX_PLAN_TIMELINE_STAGES, 12);
  assert.equal(MAX_ENVELOPE_POINTS, 32);
  assert.ok(SOUND_PLAN_METAL.layers.length <= MAX_PLAN_LAYERS);
  assert.ok(SOUND_PLAN_METAL.connections.length <= MAX_PLAN_CONNECTIONS);
  assert.ok(SOUND_PLAN_METAL.timeline.length <= MAX_PLAN_TIMELINE_STAGES);
});

interface Call {
  readonly url: string;
  readonly method: string;
}

function clientWith(respond: (url: string) => unknown) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    return new Response(JSON.stringify(respond(url)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const client = createAneApiClient({ baseUrl: "http://localhost:5199/api/anae/v1", fetch: fakeFetch });
  return { client, calls };
}

test("the client lists the project plans and reads one plan", async () => {
  const list = clientWith(() => ({ ok: true, value: { plans: [SOUND_PLAN_METAL, SOUND_PLAN_ENGINE] } }));
  const plans = await list.client.listAgentPlans("session-metal");
  assert.equal(plans.length, 2);
  assert.equal(plans[0]?.planId, SOUND_PLAN_METAL.planId);
  assert.equal(list.calls[0]?.url, "http://localhost:5199/api/anae/v1/projects/session-metal/agent/plans");
  assert.equal(list.calls[0]?.method, "GET");

  const one = clientWith(url => url.endsWith(`/agent/plans/${SOUND_PLAN_METAL.planId}`)
    ? { ok: true, value: { plan: SOUND_PLAN_METAL } }
    : { ok: true, value: { plans: [] } });
  const result = await one.client.getAgentPlan("session-metal", SOUND_PLAN_METAL.planId);
  assert.deepEqual(result.plan, SOUND_PLAN_METAL);
  assert.equal(
    one.calls[0]?.url,
    `http://localhost:5199/api/anae/v1/projects/session-metal/agent/plans/${SOUND_PLAN_METAL.planId}`,
  );
});

test("a plan response without a plan object is reported as a protocol error", async () => {
  const { client } = clientWith(() => ({ ok: true, value: {} }));
  await assert.rejects(
    () => client.getAgentPlan("session-metal", SOUND_PLAN_METAL.planId),
    (error: unknown) => error instanceof AneApiError && error.status === 0,
  );
  await assert.rejects(() => client.getAgentPlan("session-metal", ""), TypeError);
});
