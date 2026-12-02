import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLaserOperations, laserPreset } from "../../apps/engine-lab/src/laser-sound.ts";

test("laser configuration compiles to repeatable pitch and gain envelopes", () => {
  const parameters = { startHz: 1800, endHz: 450, durationSeconds: 0.4, decayStartRatio: 0.25, gain: 0.4 };
  const first = buildLaserOperations(parameters);
  assert.ok(first.ok);
  assert.deepEqual(buildLaserOperations(parameters), first);
  const [, , pitch, gain] = first.value;
  assert.ok(pitch?.type === "envelope.set" && pitch.points !== null);
  assert.ok(gain?.type === "envelope.set" && gain.points !== null);
  const points = pitch.points;
  assert.deepEqual(points[0], { timeSeconds: 0, value: 1800 });
  assert.equal(points[6]?.value, 900);
  assert.equal(points.at(-1)?.value, 450);
  assert.ok(Math.abs((points.at(-1)?.timeSeconds ?? 0) - 0.36) < 1e-12);
  assert.ok(points.slice(1).every((point, index) =>
    point.value < points[index]!.value && point.timeSeconds > points[index]!.timeSeconds));
  assert.deepEqual(gain.points, [
    { timeSeconds: 0, value: 0.4 },
    { timeSeconds: 0.1, value: 0.4 },
    { timeSeconds: 0.4, value: 0 },
  ]);
});

test("laser configuration rejects invalid sweep, time, decay and gain", () => {
  for (const override of [
    { startHz: 8001 }, { endHz: 19 }, { endHz: laserPreset.startHz }, { endHz: 1800 },
    { durationSeconds: 0.07 }, { durationSeconds: Infinity },
    { decayStartRatio: 0 }, { decayStartRatio: 1 }, { gain: -0.01 }, { gain: NaN },
  ]) {
    const result = buildLaserOperations({ ...laserPreset, ...override });
    assert.equal(!result.ok && result.error.code, "INVALID_GRAPH");
  }
});
