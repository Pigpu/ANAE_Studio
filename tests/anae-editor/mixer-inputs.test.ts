import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenMixerPortIds, mixerDefaultInputs, mixerInputCount, mixerMaxInputs, nextMixerInputCount } from '../../apps/anae-editor/src/mixer-inputs.ts';

const ports = Array.from({ length: mixerMaxInputs }, (_, index) => ({ id: `in${index + 1}` }));

test('defaults to two mixer inputs when the count is missing or not finite', () => {
  assert.equal(mixerInputCount({}), mixerDefaultInputs);
  assert.equal(mixerInputCount({ inputs: Number.NaN }), mixerDefaultInputs);
  assert.equal(mixerInputCount({ inputs: Number.POSITIVE_INFINITY }), mixerDefaultInputs);
});

test('clamps the mixer input count to one through eight whole inputs', () => {
  assert.equal(mixerInputCount({ inputs: 0 }), 1);
  assert.equal(mixerInputCount({ inputs: 3.7 }), 3);
  assert.equal(mixerInputCount({ inputs: 9 }), mixerMaxInputs);
  assert.equal(mixerInputCount({ inputs: 8 }), 8);
});

test('lists the ports hidden after a reduction', () => {
  assert.deepEqual(hiddenMixerPortIds(ports, 2), ['in3', 'in4', 'in5', 'in6', 'in7', 'in8']);
  assert.deepEqual(hiddenMixerPortIds(ports, 7), ['in8']);
  assert.deepEqual(hiddenMixerPortIds(ports, 8), []);
});

test('steps the count within one through eight', () => {
  assert.equal(nextMixerInputCount(2, 1), 3);
  assert.equal(nextMixerInputCount(8, 1), 8);
  assert.equal(nextMixerInputCount(1, -1), 1);
  assert.equal(nextMixerInputCount(3, -1), 2);
});