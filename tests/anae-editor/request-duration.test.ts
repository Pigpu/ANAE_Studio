import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDurationSeconds, resolveRequestedDuration } from '../../apps/anae-editor/src/request-duration.ts';
import { exportDurationMaximum, exportDurationMinimum, planDraftDuration } from '../../apps/anae-editor/src/export-duration.ts';

/**
 * M4-04b: a length written in the instruction becomes the total file length for
 * the draft preview, the draft WAV and the applied export. These tests cover the
 * parse, the shared window and the fallbacks.
 */

test('a total length written in the instruction is read', () => {
  assert.equal(parseDurationSeconds('做一个滚筒洗衣机运行的声音，时长 5 秒'), 5);
  assert.equal(parseDurationSeconds('做一个滚筒洗衣机运行的声音，时长5秒'), 5);
  assert.equal(parseDurationSeconds('做一个雨声 5 秒'), 5);
  assert.equal(parseDurationSeconds('make a five second hum, duration 2.5s'), 2.5);
  assert.equal(parseDurationSeconds('做一个打铁音效'), null);
  assert.equal(parseDurationSeconds('做一个半秒的激光声'), null);
});

test('effect and envelope times do not set the total render length', () => {
  assert.equal(resolveRequestedDuration('混响时长 1 秒'), null);
  assert.equal(resolveRequestedDuration('护盾展开 0.7 秒'), null);
  assert.deepEqual(resolveRequestedDuration('混响 1 秒，总时长 5 秒'), { seconds: 5 });
  assert.deepEqual(resolveRequestedDuration('混响 1 秒 总时长 5 秒'), { seconds: 5 });
  assert.deepEqual(resolveRequestedDuration('做一个护盾展开的音效时长 5 秒'), { seconds: 5 });
});

test('an in-range length is used as the total duration', () => {
  assert.deepEqual(resolveRequestedDuration('做一个滚筒洗衣机运行的声音，时长 5 秒'), { seconds: 5 });
  assert.deepEqual(resolveRequestedDuration('做一个短声，时长 0.08 秒'), { seconds: 0.08 });
  assert.deepEqual(resolveRequestedDuration(`做一个长声，时长 ${exportDurationMaximum} 秒`), { seconds: exportDurationMaximum });
});

test('an out-of-range length is clamped with a note instead of being ignored', () => {
  const short = resolveRequestedDuration('做一个呻吟，时长 0.01 秒');
  assert.equal(short?.seconds, exportDurationMinimum);
  assert.match(short?.note ?? '', /低于 0\.08 秒下限/);

  const long = resolveRequestedDuration('做一个呻吟，时长 40 秒');
  assert.equal(long?.seconds, exportDurationMaximum);
  assert.match(long?.note ?? '', /超过 30\.00 秒上限/);
});

test('an unusable length is reported and falls back to the analysed plan', () => {
  const zero = resolveRequestedDuration('做一个滚筒声，时长 0 秒');
  assert.equal(zero?.seconds, undefined);
  assert.match(zero?.error ?? '', /无效/);
  assert.match(resolveRequestedDuration('时长 -5 秒')?.error ?? '', /无效/);

  const text = resolveRequestedDuration('做一个滚筒声，时长很久');
  assert.equal(text?.seconds, undefined);
  assert.match(text?.error ?? '', /没有可用的数字/);

  // No mention of a length at all is not an error.
  assert.equal(resolveRequestedDuration('做一个滚筒洗衣机运行的声音'), null);
});

test('the explicit duration overrides the analysed plan for continuous and finite graphs', () => {
  // The washing machine draft is continuous: without a length it would use the
  // canvas manual value, with one it uses the requested total.
  assert.equal(planDraftDuration({ ok: true, value: { kind: 'continuous' } }, 48000, 0.5), 0.5);
  // A finite sound with a reverb tail keeps its own tail length; the explicit
  // total is the file length and simply pads or trims around it.
  assert.equal(planDraftDuration({ ok: true, value: { kind: 'finite', seconds: 1.16 } }, 48000, 0.5), 1.16);
});
