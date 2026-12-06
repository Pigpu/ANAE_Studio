import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Result } from '../../packages/contracts/src/index.ts';
import type { GraphDuration } from '../../packages/renderer-webaudio/src/index.ts';
import { planDraftDuration, planExportDuration, settleDuration, silentDurationMessage } from '../../apps/anae-editor/src/export-duration.ts';

const duration = (value: GraphDuration): Result<GraphDuration> => ({ ok: true, value });

test('a continuous graph asks for a manual duration', () => {
  assert.deepEqual(planExportDuration(duration({ kind: 'continuous' })), { mode: 'manual' });
});

test('a finite graph inside the export range is exported automatically', () => {
  assert.deepEqual(planExportDuration(duration({ kind: 'finite', seconds: 0.25 })), { mode: 'auto', seconds: 0.25 });
  assert.deepEqual(planExportDuration(duration({ kind: 'finite', seconds: 0.08 })), { mode: 'auto', seconds: 0.08 });
  assert.deepEqual(planExportDuration(duration({ kind: 'finite', seconds: 2 })), { mode: 'auto', seconds: 2 });
});

test('the automatic duration is settled onto whole samples', () => {
  assert.equal(settleDuration(0.25, 48000), 0.25);
  assert.equal(settleDuration(0.25, 44100), 11025 / 44100);
  assert.equal(settleDuration(0.25, 44100) * 44100, 11025);
  // 0.1 s is a whole number of 48 kHz frames but not of 44.1 kHz frames.
  assert.equal(settleDuration(0.1, 48000) * 48000, 4800);
  assert.equal(settleDuration(0.1, 44100) * 44100, 4410);
  assert.equal(settleDuration(0.257, 44100) * 44100, 11334);
  assert.ok(settleDuration(0.257, 44100) >= 0.257);
  // Same graph, same analysis, different rates: the dialog value follows the rate.
  const analysis = duration({ kind: 'finite', seconds: 0.257 });
  const at48 = planExportDuration(analysis, 48000);
  const at44 = planExportDuration(analysis, 44100);
  assert.equal(at48.mode === 'auto' ? at48.seconds * 48000 : 0, Math.ceil(0.257 * 48000));
  assert.equal(at44.mode === 'auto' ? at44.seconds * 44100 : 0, Math.ceil(0.257 * 44100));
  assert.notEqual(at48.mode === 'auto' && at44.mode === 'auto' ? at48.seconds : 0, at44.mode === 'auto' ? at44.seconds : 1);
});

test('a duration pushed over the shared ceiling by sample settling is reported', () => {
  const plan = planExportDuration(duration({ kind: 'finite', seconds: 30 }), 44100);
  assert.equal(plan.mode, 'auto');
  const over = planExportDuration(duration({ kind: 'finite', seconds: 30.000001 }), 44100);
  assert.equal(over.mode, 'error');
  // A five second sound sits well inside the window.
  assert.deepEqual(planExportDuration(duration({ kind: 'finite', seconds: 5 })), { mode: 'auto', seconds: 5 });
});

test('a fully silent graph is reported and cannot be exported automatically', () => {
  assert.deepEqual(planExportDuration(duration({ kind: 'finite', seconds: 0 })), { mode: 'silent', message: silentDurationMessage });
  assert.match(silentDurationMessage, /全程静音/);
});

test('a finite graph outside the export range is an error with the measured value', () => {
  const tooLong = planExportDuration(duration({ kind: 'finite', seconds: 30.5 }));
  assert.equal(tooLong.mode, 'error');
  assert.match(tooLong.mode === 'error' ? tooLong.message : '', /30\.500 秒/);
  assert.equal(planExportDuration(duration({ kind: 'finite', seconds: 0.04 })).mode, 'error');
});

test('an analysis failure keeps the renderer error message', () => {
  const plan = planExportDuration({ ok: false, error: { code: 'INVALID_GRAPH', message: 'The graph has no output.' } });
  assert.deepEqual(plan, { mode: 'error', message: 'The graph has no output.' });
});
test('draft duration follows the formal plan for short sounds, tails and continuous tones', () => {
  assert.equal(planDraftDuration(duration({ kind: 'finite', seconds: 0.5 }), 48000, 0.5), 0.5);
  assert.equal(planDraftDuration(duration({ kind: 'finite', seconds: 1.16 }), 48000, 0.5), 1.16);
  assert.equal(planDraftDuration(duration({ kind: 'finite', seconds: 1.8 }), 48000, 0.5), 1.8);
  assert.equal(planDraftDuration(duration({ kind: 'continuous' }), 48000, 1.5), 1.5);
  assert.equal(planDraftDuration(duration({ kind: 'continuous' }), 48000, 0.01), 0.5, 'an invalid manual value falls back to the default');
  assert.equal(planDraftDuration(duration({ kind: 'finite', seconds: 0 }), 48000, 0.5), 0.5);
  assert.equal(planDraftDuration({ ok: false, error: { code: 'INVALID_GRAPH', message: 'no output' } }, 48000, 0.5), 0.5);
});
