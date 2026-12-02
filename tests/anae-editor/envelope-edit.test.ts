import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampEnvelopeSeconds, createGainEnvelope, envelopeAxisSeconds, envelopeDefaultSeconds, envelopeKeyboardStepSeconds,
  envelopeLabel, envelopeMaximumSeconds, envelopeMinimumSeconds, envelopePolyline, envelopeRatio, envelopeSecondsAtRatio,
  envelopeSecondsPerPixel, envelopeSilenceIndex, envelopeSilenceSeconds, envelopeX, envelopeY, moveEnvelopeEnd,
} from '../../apps/anae-editor/src/envelope-edit.ts';

test('a new gain envelope holds the level and falls to silence', () => {
  assert.deepEqual(createGainEnvelope(0.5), [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: envelopeDefaultSeconds, value: 0 }]);
  // The start level is clamped into the gain range.
  assert.deepEqual(createGainEnvelope(2)[0], { timeSeconds: 0, value: 1 });
  assert.deepEqual(createGainEnvelope(-1)[0], { timeSeconds: 0, value: 0 });
  assert.deepEqual(createGainEnvelope(Number.NaN)[0], { timeSeconds: 0, value: 0.5 });
});

test('the silence time is the first point of the trailing silent run', () => {
  assert.equal(envelopeSilenceSeconds([{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0 }]), 0.25);
  assert.equal(envelopeSilenceSeconds([{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.25, value: 0.1 }]), null);
  // A trailing zero run means the sound ended at its first point, not its last.
  assert.equal(envelopeSilenceSeconds([
    { timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }, { timeSeconds: 1.5, value: 0 },
  ]), 0.25);
  assert.equal(envelopeSilenceIndex([
    { timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }, { timeSeconds: 1.5, value: 0 },
  ]), 1);
  // Sounding again after a silent stretch moves the handle to the last silence.
  assert.equal(envelopeSilenceSeconds([
    { timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }, { timeSeconds: 0.5, value: 0.6 }, { timeSeconds: 1, value: 0 },
  ]), 1);
  // A zero gain with an all-zero curve is silent from the start.
  assert.equal(envelopeSilenceSeconds([{ timeSeconds: 0.1, value: 0 }, { timeSeconds: 0.4, value: 0 }], 0), 0);
  // Without the level the run starts at its first point.
  assert.equal(envelopeSilenceSeconds([{ timeSeconds: 0.1, value: 0 }, { timeSeconds: 0.4, value: 0 }]), 0.1);
  assert.equal(envelopeSilenceIndex([{ timeSeconds: 0.1, value: 0 }, { timeSeconds: 0.4, value: 0 }]), 0);
  assert.equal(envelopeSilenceSeconds([]), null);
  assert.equal(envelopeSilenceSeconds(undefined), null);
});

test('moving the silence point keeps the audible points and drops the trailing zeros', () => {
  const old = [
    { timeSeconds: 0, value: 0.6 },
    { timeSeconds: 0.25, value: 0 },
    { timeSeconds: 1.5, value: 0 },
  ];
  // The old curve is silent from 0.25 s, so dragging edits that point and the
  // redundant later zero disappears, leaving strictly increasing times.
  assert.deepEqual(moveEnvelopeEnd(old, 0.68), [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.68, value: 0 }]);
  // A curve that sounds again keeps its interior points untouched.
  const resounding = [
    { timeSeconds: 0, value: 0.6 },
    { timeSeconds: 0.25, value: 0 },
    { timeSeconds: 0.5, value: 0.6 },
    { timeSeconds: 1, value: 0 },
  ];
  assert.deepEqual(moveEnvelopeEnd(resounding, 1.2), [
    { timeSeconds: 0, value: 0.6 },
    { timeSeconds: 0.25, value: 0 },
    { timeSeconds: 0.5, value: 0.6 },
    { timeSeconds: 1.2, value: 0 },
  ]);
  // Times stay strictly increasing even when the target is before the previous point.
  const early = moveEnvelopeEnd(resounding, 0.1);
  assert.deepEqual(early.map(point => point.timeSeconds), [0, 0.25, 0.5, 0.501]);
  // A curve that never reaches zero is edited at its last point.
  assert.deepEqual(moveEnvelopeEnd([{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.3, value: 0.2 }], 0.9), [
    { timeSeconds: 0, value: 0.6 },
    { timeSeconds: 0.9, value: 0.2 },
  ]);
});

test('moving the end point stays inside the export range and keeps time order', () => {
  const base = createGainEnvelope(0.5, 0.25);
  assert.deepEqual(moveEnvelopeEnd(base, 0.6), [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.6, value: 0 }]);
  // Below the minimum and above the maximum the value is clamped.
  assert.equal(moveEnvelopeEnd(base, 0.001)[1]!.timeSeconds, envelopeMinimumSeconds);
  assert.equal(moveEnvelopeEnd(base, 9)[1]!.timeSeconds, envelopeMaximumSeconds);
  // A non-finite time falls back to the default instead of writing NaN.
  assert.equal(moveEnvelopeEnd(base, Number.NaN)[1]!.timeSeconds, envelopeDefaultSeconds);
  // Times are rounded to the millisecond so the saved curve is stable.
  assert.equal(moveEnvelopeEnd(base, 0.3123456)[1]!.timeSeconds, 0.312);

  const threePoints = [
    { timeSeconds: 0, value: 0.5 },
    { timeSeconds: 0.1, value: 0.25 },
    { timeSeconds: 0.4, value: 0 },
  ];
  assert.deepEqual(moveEnvelopeEnd(threePoints, 0.2), [
    { timeSeconds: 0, value: 0.5 },
    { timeSeconds: 0.1, value: 0.25 },
    { timeSeconds: 0.2, value: 0 },
  ]);
  // An empty or missing envelope starts a fresh one at the requested time.
  assert.deepEqual(moveEnvelopeEnd([], 0.3), [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.3, value: 0 }]);
  assert.deepEqual(moveEnvelopeEnd(undefined, 0.4), [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.4, value: 0 }]);
});

test('strip coordinates map times and values onto the plot', () => {
  assert.equal(envelopeAxisSeconds, 2);
  assert.equal(envelopeRatio(1), 0.5);
  assert.equal(envelopeRatio(-1), 0);
  assert.equal(envelopeRatio(5), 1);
  assert.equal(envelopeSecondsAtRatio(0.5), 1);
  assert.equal(envelopeSecondsAtRatio(0), envelopeMinimumSeconds);
  assert.equal(envelopeSecondsAtRatio(1), envelopeMaximumSeconds);
  assert.equal(envelopeX(1, 200), 100);
  assert.equal(envelopeY(1, 40), 0);
  assert.equal(envelopeY(0, 40), 40);
  assert.equal(envelopeY(0.5, 40), 20);
  // A parameter range other than 0–1 maps onto the same strip.
  assert.equal(envelopeY(500, 40, 20, 980), 20);
  assert.equal(envelopeSecondsPerPixel(200), envelopeAxisSeconds / 200);
  assert.equal(envelopeSecondsPerPixel(0), 0);
});

test('the polyline follows the points and stays empty without an envelope', () => {
  assert.equal(envelopePolyline(undefined, 200, 40), '');
  assert.equal(envelopePolyline([{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.5, value: 0 }], 200, 40), '0,20 50,40');
  // Points past the axis are clamped to the right edge.
  assert.equal(envelopePolyline([{ timeSeconds: 0, value: 1 }, { timeSeconds: 4, value: 0 }], 200, 40), '0,0 200,40');
});

test('the keyboard step is ten milliseconds and the label reads in seconds', () => {
  assert.equal(envelopeKeyboardStepSeconds, 0.01);
  assert.equal(envelopeLabel(0.25), '归零 0.25 秒');
  assert.equal(envelopeLabel(null), '未归零');
  assert.equal(clampEnvelopeSeconds(0.005), envelopeMinimumSeconds);
  assert.equal(clampEnvelopeSeconds(Number.POSITIVE_INFINITY), envelopeDefaultSeconds);
});