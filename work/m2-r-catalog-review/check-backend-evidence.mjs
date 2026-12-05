import assert from "node:assert/strict";
import { baseNodeDefinitions } from "../../apps/anae-editor/src/engine.ts";
import { createBehaviorRegistry, queryModuleBehavior } from "../m2-r-catalog/prototype/behavior-catalog.ts";
import { whiteNoise } from "../m2-r-catalog/prototype/descriptions.ts";

const definitions = baseNodeDefinitions();
const unmeasuredBackend = "unmeasured-backend";
const record = {
  ...whiteNoise,
  backends: [...whiteNoise.backends, { id: unmeasuredBackend, status: "verified" }],
};
const registry = createBehaviorRegistry(definitions, [record]);
if (registry.ok) {
  const answer = queryModuleBehavior(
    definitions, registry.value, record.moduleId, record.moduleVersion, unmeasuredBackend,
  );
  console.log(JSON.stringify({ backend: unmeasuredBackend, status: answer.status }));
  assert.equal(answer.status, "unverified");
} else {
  console.log(JSON.stringify(registry.error));
  assert.equal(registry.error.code, "INVALID_BEHAVIOR");
}
