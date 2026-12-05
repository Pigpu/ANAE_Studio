import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSoundPlan, planSystemPrompt, type SoundPlan } from '../../services/agent-runtime/src/plan.ts';
import { parsePlan } from '../../apps/anae-editor/src/plan-client.ts';
import type { ModuleCatalogEntry } from '../../services/agent-runtime/src/provider.ts';

/**
 * M4-08b: the model returns a design plan before any node exists. The plan is
 * checked here; an invalid plan must be rejected with a reason instead of being
 * shown as if it were usable.
 */

const catalog: ModuleCatalogEntry[] = [
  { id: 'anae.sawtooth', version: '0.1.0', inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [{ id: 'frequency', minimum: 20, maximum: 8000, default: 440, unit: 'Hz' }] },
  { id: 'anae.lowpass', version: '0.1.0', inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [] },
  { id: 'anae.recipe.forge', version: '0.1.0', inputs: [], outputs: [], parameters: [] },
];

const washerPlan = (): unknown => ({
  durationSeconds: 5,
  summary: '五秒的洗衣机运行声，四层同时存在。',
  layers: [
    { id: 'motor', name: '电机低鸣', role: '持续的低频底声', motion: '随转速缓慢起伏', modules: ['anae.sawtooth', 'anae.lowpass'] },
    { id: 'tumble', name: '衣物翻滚', role: '周期性的撞击', motion: '每一点一秒一次', sharesRhythmWith: 'motor', modules: ['anae.sawtooth'] },
  ],
});

test('a valid plan keeps its layers, rhythm link and duration', () => {
  const parsed = parseSoundPlan(washerPlan(), catalog);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.durationSeconds, 5);
  assert.equal(parsed.value.layers.length, 2);
  assert.equal(parsed.value.layers[1]?.sharesRhythmWith, 'motor');
  // The editor validates the same payload again before it reaches the panel.
  assert.equal(parsePlan(parsed.value).ok, true);
});

test('an invalid plan is rejected with a reason', () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ['not an object', 42, /must be an object/],
    ['duration out of range', { ...(washerPlan() as SoundPlan), durationSeconds: 90 }, /durationSeconds 90/],
    ['empty layers', { durationSeconds: 5, summary: 's', layers: [] }, /layers must be a non-empty array/],
    ['duplicate ids', { ...(washerPlan() as SoundPlan), layers: [(washerPlan() as SoundPlan).layers[0]!, (washerPlan() as SoundPlan).layers[0]!] }, /used twice/],
    ['malformed module id', { ...(washerPlan() as SoundPlan), layers: [{ ...(washerPlan() as SoundPlan).layers[0]!, modules: ['Bandpass'] }] }, /not a module id/],
    ['dangling rhythm', { ...(washerPlan() as SoundPlan), layers: [{ ...(washerPlan() as SoundPlan).layers[0]!, sharesRhythmWith: 'ghost' }] }, /not a layer/],
    ['too many layers', { ...(washerPlan() as SoundPlan), layers: Array.from({ length: 7 }, (_, index) => ({ id: `layer-${index}`, name: 'n', role: 'r', motion: 'm', modules: ['anae.sawtooth'] })) }, /at most 6/],
  ];
  for (const [label, value, pattern] of cases) {
    const parsed = parseSoundPlan(value, catalog);
    assert.equal(parsed.ok, false, label);
    if (!parsed.ok) assert.match(parsed.error.message, pattern, label);
  }
});

test('the plan prompt lists the modules the request may use', () => {
  const prompt = planSystemPrompt({ graph: { graphId: 'g', revision: 0, nodeCount: 0, modules: [], catalog, output: null } as never });
  assert.match(prompt, /anae\.sawtooth/);
  assert.match(prompt, /anae\.lowpass/);
  assert.doesNotMatch(prompt, /anae\.recipe\.forge/, 'recipes are not layer modules');
  assert.match(prompt, /sharesRhythmWith/);
});