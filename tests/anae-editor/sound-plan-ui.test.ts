/**
 * M3-04 Studio readers: a mapping event is not a full mapping object, and saved
 * history may be older than the current contract. These readers must return the
 * fields that really arrived and `null` (no card, no crash) otherwise.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  SoundPlan,
  SoundPlanControlMapping,
  SoundPlanMapping,
} from "../../packages/anae-api-client/src/index.ts";
import {
  mappingSummaryLine,
  planConstraintLists,
  planMappingControl,
  soundPlanMappingView,
} from "../../apps/anae-editor/src/studio/agent/sound-plan-ui.ts";

function fullMapping(): SoundPlanMapping {
  return {
    checkedAt: "2026-12-14T00:00:05Z",
    graphRevision: 12,
    draftId: "d1",
    layers: [{
      layerId: "metal-resonance",
      status: "partial",
      nodeIds: ["metal-low"],
      connectionIds: [],
      parameterTargets: [{
        nodeId: "metal-low",
        parameterId: "frequency",
        plannedValue: 420,
        actualValue: 440,
        status: "mismatched",
      }],
      outputPath: true,
      missingNodeIds: ["metal-high"],
      missingConnectionIds: [],
      reason: "缺少节点 metal-high",
    }],
    shared: { nodeIds: [], status: "missing" },
    controls: [{
      controlId: "rpm",
      layerIds: ["engine-base"],
      status: "unsupported",
      wiredNodeIds: [],
      reason: "当前受限操作集没有外部参数/事件绑定",
    }],
    summary: { implemented: 0, partial: 1, missing: 0, unsupported: 1, total: 2 },
    unmappedNodeIds: ["helper-1"],
  };
}

test("a plan.mapping event payload becomes a readable mapping view", () => {
  const mapping = fullMapping();
  // This is the exact shape `plan.mapping` emits: no shared/unmappedNodeIds.
  const payload = {
    planId: "plan-0123456789abcdef",
    checkedAt: mapping.checkedAt,
    graphRevision: mapping.graphRevision,
    summary: mapping.summary,
    layers: mapping.layers,
    controls: mapping.controls,
  };
  const view = soundPlanMappingView(payload);
  assert.ok(view !== null);
  assert.equal(view.summary.total, 2);
  assert.equal(view.layers[0]?.status, "partial");
  assert.equal(view.controls[0]?.controlId, "rpm");
  assert.equal(view.graphRevision, 12);
  // A full mapping is assignable to the same view.
  const full = soundPlanMappingView(mapping);
  assert.equal(full?.unmappedNodeIds?.[0], "helper-1");
  assert.equal(full?.draftId, "d1");
});

test("a malformed or missing mapping is not rendered as a mapping", () => {
  assert.equal(soundPlanMappingView(null), null);
  assert.equal(soundPlanMappingView("mapping"), null);
  assert.equal(soundPlanMappingView({ layers: [] }), null);
  assert.equal(soundPlanMappingView({ layers: [], controls: [] }), null);
  // A mapping payload always carries the three arrays; an empty summary still
  // yields a renderable view (the summary line is simply omitted).
  assert.deepEqual(soundPlanMappingView({ summary: {}, layers: [], controls: [] }), {
    layers: [], controls: [], summary: {},
    checkedAt: null, graphRevision: null, draftId: null,
  });
});

test("the mapping summary line states implemented and partial counts honestly", () => {
  assert.equal(
    mappingSummaryLine({ implemented: 3, partial: 0, missing: 0, unsupported: 0, total: 3 }),
    "3/3 layers implemented",
  );
  assert.equal(
    mappingSummaryLine({ implemented: 1, partial: 1, missing: 0, unsupported: 1, total: 3 }),
    "1 partial, 1 unsupported",
  );
  assert.equal(
    mappingSummaryLine({ implemented: 0, partial: 0, missing: 2, unsupported: 0, total: 2 }),
    "2 missing",
  );
  assert.equal(mappingSummaryLine({}), null);
  assert.equal(mappingSummaryLine(null), null);
});

test("constraint buckets are read defensively and control mappings are found by id", () => {
  const plan = {
    constraints: { hard: ["时长不超过 2 秒", ""], soft: ["接近真实金属"] },
  } as unknown as SoundPlan;
  assert.deepEqual(planConstraintLists(plan), {
    hard: ["时长不超过 2 秒"],
    soft: ["接近真实金属"],
  });
  assert.deepEqual(planConstraintLists({} as SoundPlan), { hard: [], soft: [] });

  const control: SoundPlanControlMapping = {
    controlId: "rpm",
    layerIds: ["engine-base"],
    status: "unsupported",
    wiredNodeIds: [],
    reason: "外部控制未实现",
  };
  const view = soundPlanMappingView({
    layers: [], controls: [control],
    summary: { implemented: 0, partial: 0, missing: 0, unsupported: 1, total: 1 },
  });
  assert.equal(planMappingControl(view, "rpm")?.status, "unsupported");
  assert.equal(planMappingControl(view, "missing-control"), null);
  assert.equal(planMappingControl(null, "rpm"), null);
});
