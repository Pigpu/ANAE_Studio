/**
 * M2-R-02b: compatibility, scope and determinism cases for the proposed module
 * behaviour query. Run with:
 *
 *   node --test work/m2-r-catalog/tests/*.test.ts
 *
 * These tests only read the repository's existing public packages; the
 * prototype lives under work/ and no public interface has been changed.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { NodeDefinition, NodeDefinition as Definition, PluginManifest } from "../../../packages/contracts/src/index.ts";
import { createPluginRegistry } from "../../../packages/plugin-sdk/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import {
  createBehaviorRegistry, queryModuleBehavior, validateBehaviorRecord,
  type ModuleBehavior,
} from "../prototype/behavior-catalog.ts";
import { noiseBehaviors, noiseBurst, whiteNoise } from "../prototype/descriptions.ts";

const resultsPath = new URL("../results/results.json", import.meta.url);
const results = JSON.parse(readFileSync(resultsPath, "utf8")) as {
  backendId: string;
  mode: string;
  rate: number;
  channels: number;
  cases: Record<string, unknown> & { id: string }[];
};

function caseRecord(caseId: string): Record<string, unknown> {
  const entry = results.cases.find((item) => item.id === caseId);
  assert.ok(entry, `Missing result case ${caseId}.`);
  return entry as unknown as Record<string, unknown>;
}

function readField(value: unknown, path: string): number | undefined {
  let current: unknown = value;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "number" ? current : undefined;
}

const definitions = baseNodeDefinitions();
const registry = createBehaviorRegistry(definitions, noiseBehaviors);
assert.ok(registry.ok, registry.ok ? "" : JSON.stringify(registry.error));
const measuredScope = { mode: "offline", sampleRateHz: 48000, channels: 1 } as const;

test("both noise sources answer as verified for the measured conditions", () => {
  for (const [id, behavior] of [["anae.white-noise", whiteNoise], ["anae.noise-burst", noiseBurst]] as const) {
    const answer = queryModuleBehavior(definitions, registry.value, id, "0.1.0", "webaudio", measuredScope);
    assert.equal(answer.status, "verified", `${id}: ${JSON.stringify(answer)}`);
    if (answer.status !== "verified") return;
    assert.deepEqual(answer.behavior, behavior);
    assert.deepEqual(answer.scope, [measuredScope]);
    assert.ok(answer.evidenceIds.length > 0);
    assert.equal(answer.behavior.timing.stop.at, id === "anae.white-noise" ? "render-end" : "parameter");
    assert.equal(answer.behavior.output.signal, "audio");
  }
});

test("unknown module, unknown version and unverified capability stay distinct", () => {
  const missingModule = queryModuleBehavior(definitions, registry.value, "anae.does-not-exist", "0.1.0", "webaudio");
  assert.equal(missingModule.status, "unknown-module");

  const missingVersion = queryModuleBehavior(definitions, registry.value, "anae.white-noise", "0.2.0", "webaudio");
  assert.equal(missingVersion.status, "unknown-version");
  if (missingVersion.status !== "unknown-version") return;
  assert.deepEqual(missingVersion.knownVersions, ["0.1.0"]);

  // A registered module with no behaviour record is a gap in the catalog, not
  // an unknown module: old catalogs answer every module this way.
  const gate = queryModuleBehavior(definitions, registry.value, "anae.gate", "0.1.0", "webaudio");
  assert.equal(gate.status, "unverified");
  if (gate.status !== "unverified") return;
  assert.equal(gate.reason, "no-record");
  assert.deepEqual(gate.knownVersions, ["0.1.0"]);
});

test("a backend that is not listed is unverified with a reason, not unknown", () => {
  const answer = queryModuleBehavior(definitions, registry.value, "anae.white-noise", "0.1.0", "native");
  assert.equal(answer.status, "unverified");
  if (answer.status !== "unverified") return;
  assert.equal(answer.reason, "backend-not-listed");
  assert.ok(answer.behavior, "the record is still returned so a consumer can show what is known");
});

test("a verified backend claim without its own measurement is not verified", () => {
  // Regression from the independent review: adding an unmeasured backend to the
  // record used to borrow the Web Audio measurements and answer `verified`.
  const unmeasuredBackend = "unmeasured-backend";
  const record: ModuleBehavior = {
    ...whiteNoise,
    backends: [...whiteNoise.backends, { id: unmeasuredBackend, status: "verified" }],
  };
  const built = createBehaviorRegistry(definitions, [record]);
  assert.ok(built.ok, built.ok ? "" : JSON.stringify(built.error));
  const answer = queryModuleBehavior(definitions, built.value, record.moduleId, "0.1.0", unmeasuredBackend);
  assert.equal(answer.status, "unverified", JSON.stringify(answer));
  if (answer.status !== "unverified") return;
  assert.equal(answer.reason, "no-matching-measurement");
  assert.deepEqual(answer.measuredScopes, []);
});

test("offline evidence does not certify live playback", () => {
  const answer = queryModuleBehavior(definitions, registry.value, "anae.white-noise", "0.1.0", "webaudio", {
    mode: "realtime",
  });
  assert.equal(answer.status, "unverified", JSON.stringify(answer));
  if (answer.status !== "unverified") return;
  assert.equal(answer.reason, "scope-not-covered");
  assert.deepEqual(answer.measuredScopes, [measuredScope]);
});

test("sample rate and channel scope are enforced", () => {
  for (const request of [
    { mode: "offline", sampleRateHz: 44100, channels: 1 },
    { mode: "offline", sampleRateHz: 48000, channels: 2 },
  ] as const) {
    const answer = queryModuleBehavior(definitions, registry.value, "anae.noise-burst", "0.1.0", "webaudio", request);
    assert.equal(answer.status, "unverified", `${JSON.stringify(request)}: ${JSON.stringify(answer)}`);
    if (answer.status !== "unverified") return;
    assert.equal(answer.reason, "scope-not-covered");
  }
  // A request without conditions stays valid and reports what was measured.
  const open = queryModuleBehavior(definitions, registry.value, "anae.noise-burst", "0.1.0", "webaudio");
  assert.equal(open.status, "verified");
  if (open.status !== "verified") return;
  assert.deepEqual(open.scope, [measuredScope]);
});

test("a record without measured evidence is not reported as verified", () => {
  const sourceOnly: ModuleBehavior = {
    ...whiteNoise,
    evidence: whiteNoise.evidence.filter((item) => item.kind === "source"),
  };
  const built = createBehaviorRegistry(definitions, [sourceOnly]);
  assert.ok(built.ok, built.ok ? "" : JSON.stringify(built.error));
  const answer = queryModuleBehavior(definitions, built.value, "anae.white-noise", "0.1.0", "webaudio");
  assert.equal(answer.status, "unverified");
  if (answer.status !== "unverified") return;
  assert.equal(answer.reason, "no-matching-measurement");
});

test("a backend-limited capability reports its limitations", () => {
  const definition: Definition = {
    id: "anae.test-limited", version: "0.1.0", description: "Synthetic module for the query states",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "amount", description: "Amount", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true }],
  };
  const record: ModuleBehavior = {
    ...whiteNoise,
    moduleId: "anae.test-limited",
    backends: [{ id: "webaudio", status: "limited", limitations: ["Offline rendering is not implemented."] }],
  };
  const built = createBehaviorRegistry([definition], [record]);
  assert.ok(built.ok, built.ok ? "" : JSON.stringify(built.error));
  const answer = queryModuleBehavior([definition], built.value, "anae.test-limited", "0.1.0", "webaudio");
  assert.equal(answer.status, "limited");
  if (answer.status !== "limited") return;
  assert.deepEqual(answer.limitations, ["Offline rendering is not implemented."]);
});

test("the current catalog still reads: no module carries behaviour fields yet", () => {
  assert.ok(definitions.length >= 20, "the registered catalog should be present");
  for (const definition of definitions) {
    assert.deepEqual(Object.keys(definition).sort(), ["description", "id", "inputs", "outputs", "parameters", "version"]);
    const answer = queryModuleBehavior(definitions, registry.value, definition.id, definition.version, "webaudio");
    assert.ok(["verified", "unverified"].includes(answer.status), `${definition.id}: ${answer.status}`);
  }
  const modules = new Set(definitions.map((definition) => definition.id));
  for (const id of ["anae.sine", "anae.gate", "anae.gain", "anae.lfo", "anae.delay", "anae.reverb"]) {
    assert.ok(modules.has(id), `${id} should still be registered`);
  }
});

test("old plugin registration is unaffected and a plugin cannot self-report verified behaviour", () => {
  const registryUnderTest = createPluginRegistry<unknown, unknown>("webaudio");
  const module: NodeDefinition = {
    id: "anae.test-tone", version: "0.1.0", description: "Plugin tone",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "frequency", description: "Frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true }],
  };
  // An old plugin that predates the behaviour field sends exactly this shape.
  const legacy = registryUnderTest.register({
    manifest: {
      schemaVersion: "0.1.0", id: "anae.test-plugin", version: "0.1.0", pluginApiVersion: "0.1.0",
      category: "generator", description: "Test plugin", backendIds: ["webaudio"], realtime: true, offline: true,
      modules: [module],
    },
    renderer: { backendId: "webaudio", createNode: () => ({ ok: true as const, value: {} }) },
  });
  assert.ok(legacy.ok, legacy.ok ? "" : JSON.stringify(legacy.error));

  // A newer plugin that adds the field is accepted by the current validator,
  // but its claim is not host-verified: no measured evidence, no record.
  const withClaim = registryUnderTest.register({
    manifest: {
      schemaVersion: "0.1.0", id: "anae.test-plugin-2", version: "0.1.0", pluginApiVersion: "0.1.0",
      category: "generator", description: "Test plugin with a claim", backendIds: ["webaudio"], realtime: true, offline: true,
      modules: [{ ...module, id: "anae.test-tone-2", behavior: { ...whiteNoise } } as unknown as NodeDefinition],
    },
    renderer: { backendId: "webaudio", createNode: () => ({ ok: true as const, value: {} }) },
  });
  assert.ok(withClaim.ok, withClaim.ok ? "" : JSON.stringify(withClaim.error));

  const registered = registryUnderTest.definitions();
  const claim = queryModuleBehavior(registered, registry.value, "anae.test-tone-2", "0.1.0", "webaudio");
  assert.equal(claim.status, "unverified");
  if (claim.status !== "unverified") return;
  assert.equal(claim.reason, "no-record");
});

test("records match the measured results they cite, including the run conditions", () => {
  for (const record of noiseBehaviors) {
    const ids = new Set<string>();
    for (const evidence of record.evidence) {
      if (evidence.kind !== "measured") continue;
      assert.equal(evidence.artifact, "work/m2-r-catalog/results/results.json");
      assert.equal(evidence.id.includes(" "), false);
      assert.ok(!ids.has(evidence.id), `${record.moduleId}: duplicate evidence id ${evidence.id}`);
      ids.add(evidence.id);
      assert.equal(evidence.backendId, results.backendId);
      assert.equal(evidence.mode, results.mode);
      assert.equal(evidence.sampleRateHz, results.rate);
      assert.equal(evidence.channels, results.channels);
      const actual = readField(caseRecord(evidence.caseId), evidence.field);
      assert.ok(actual !== undefined, `${record.moduleId}: ${evidence.caseId}.${evidence.field} is missing`);
      assert.ok(Math.abs(actual - evidence.value) <= evidence.tolerance,
        `${record.moduleId} ${evidence.caseId}.${evidence.field}: recorded ${evidence.value}, measured ${actual}`);
    }
  }
});

test("every measured case cited by a record passed", () => {
  const cited = new Set(noiseBehaviors.flatMap((record) => record.evidence
    .filter((evidence) => evidence.kind === "measured")
    .map((evidence) => (evidence as { caseId: string }).caseId)));
  for (const caseId of cited) {
    assert.equal(caseRecord(caseId).passed, true, `${caseId} did not pass in results.json`);
  }
});

test("the seed inputs name the noise colour rather than the module id", () => {
  for (const record of noiseBehaviors) {
    assert.deepEqual(record.determinism.seedInputs, ["graph.seed", "node.id", "noise.color"]);
    assert.match(record.determinism.note ?? "", /white/);
  }
});

test("the burst stop condition keeps the suggested default but no renderer fallback", () => {
  assert.equal(noiseBurst.timing.stop.at, "parameter");
  if (noiseBurst.timing.stop.at !== "parameter") return;
  const stop = noiseBurst.timing.stop;
  assert.equal(stop.parameterId, "duration");
  assert.equal(stop.required, true);
  assert.equal(stop.fallback, "none");
  assert.equal(stop.suggestedDefault, 0.018);
  assert.equal(stop.rounding, "sample");
});

test("repeated queries return the same value", () => {
  const first = queryModuleBehavior(definitions, registry.value, "anae.noise-burst", "0.1.0", "webaudio", measuredScope);
  const second = queryModuleBehavior(definitions, registry.value, "anae.noise-burst", "0.1.0", "webaudio", measuredScope);
  assert.deepEqual(first, second);
});

test("a record that points at a missing module, an unknown parameter or an undeclared backend is refused", () => {
  const missing = createBehaviorRegistry(definitions, [{ ...whiteNoise, moduleId: "anae.missing" }]);
  assert.equal(missing.ok, false);
  if (missing.ok) return;
  assert.equal(missing.error.code, "UNKNOWN_MODULE");

  const wrongParameter = createBehaviorRegistry(definitions, [{
    ...noiseBurst,
    timing: {
      ...noiseBurst.timing,
      stop: {
        at: "parameter", parameterId: "length", required: true, fallback: "none",
        suggestedDefault: 0.018, minimum: 0.005, maximum: 0.08, rounding: "sample",
      },
    },
  }]);
  assert.equal(wrongParameter.ok, false);
  if (wrongParameter.ok) return;
  assert.equal(wrongParameter.error.code, "INVALID_BEHAVIOR");

  const wrongDefault = createBehaviorRegistry(definitions, [{
    ...noiseBurst,
    timing: {
      ...noiseBurst.timing,
      stop: { ...noiseBurst.timing.stop, suggestedDefault: 0.02 } as typeof noiseBurst.timing.stop,
    },
  }]);
  assert.equal(wrongDefault.ok, false);
  if (wrongDefault.ok) return;
  assert.equal(wrongDefault.error.code, "INVALID_BEHAVIOR");

  const undeclaredBackend = createBehaviorRegistry(definitions, [{
    ...whiteNoise,
    evidence: [
      ...whiteNoise.evidence,
      {
        kind: "measured", id: "native-offline-peak", backendId: "native", mode: "offline",
        sampleRateHz: 48000, channels: 1, artifact: "work/m2-r-catalog/results/results.json",
        caseId: "white-continuous-3s", field: "peak", value: 0.25, tolerance: 0.0001,
      },
    ],
  }]);
  assert.equal(undeclaredBackend.ok, false);
  if (undeclaredBackend.ok) return;
  assert.equal(undeclaredBackend.error.code, "INVALID_BEHAVIOR");

  const duplicate = createBehaviorRegistry(definitions, [whiteNoise, whiteNoise]);
  assert.equal(duplicate.ok, false);
  if (duplicate.ok) return;
  assert.equal(duplicate.error.code, "DUPLICATE_BEHAVIOR");

  const mismatch = validateBehaviorRecord(whiteNoise, definitions.find((item) => item.id === "anae.sine"));
  assert.equal(mismatch?.code, "UNKNOWN_MODULE");
});

test("the plugin manifest type keeps its current shape", () => {
  // Compile-time check: the manifest below is a valid PluginManifest with no
  // behaviour field. If a future change made `behavior` required this fails.
  const manifest: PluginManifest = {
    schemaVersion: "0.1.0", id: "anae.type-check", version: "0.1.0", pluginApiVersion: "0.1.0",
    category: "effect", description: "Type check", backendIds: ["webaudio"], realtime: true, offline: false,
    modules: [],
  };
  assert.equal(manifest.modules.length, 0);
});