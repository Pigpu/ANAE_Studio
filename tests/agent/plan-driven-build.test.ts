import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt } from '../../services/agent-runtime/src/provider.ts';
import type { SoundPlan } from '../../services/agent-runtime/src/plan.ts';

/**
 * M4-08e: the build prompt only carries the plan when the host sends the
 * validated plan, and the ablation variants stay distinguishable.
 */

const plan: SoundPlan = {
  durationSeconds: 5,
  summary: '五秒洗衣机。',
  layers: [
    { id: 'motor', name: '电机低鸣', role: '持续低频', motion: '随转速起伏', modules: ['anae.sawtooth'] },
    { id: 'shell', name: '机壳振动', role: '金属共振', motion: '间歇出现', sharesRhythmWith: 'motor', modules: ['anae.white-noise'] },
  ],
};

test('the legacy prompt carries neither features nor a plan', () => {
  const prompt = buildPrompt([], { promptVersion: 'legacy' });
  assert.doesNotMatch(prompt, /Design plan/);
  assert.doesNotMatch(prompt, /first implement the audible features/);
});

test('the features-first prompt asks for layers before trimming, without a plan', () => {
  const prompt = buildPrompt([], { promptVersion: 'features' });
  assert.match(prompt, /first implement the audible features/);
  assert.match(prompt, /plan layer id as the prefix/);
  assert.doesNotMatch(prompt, /Design plan/);
});

test('a validated plan is embedded with its layer ids', () => {
  const prompt = buildPrompt([], { promptVersion: 'features', plan });
  assert.match(prompt, /Design plan \(validated by the host\)/);
  assert.match(prompt, /"id":"motor"/);
  assert.match(prompt, /"id":"shell"/);
  assert.match(prompt, /never merge two planned layers/);
});

test('the recipe section is still added when recipes are offered', () => {
  const prompt = buildPrompt([
    { id: 'anae.recipe.forge', version: '0.1.0', inputs: [], outputs: [], parameters: [] },
  ], { promptVersion: 'features', plan });
  assert.match(prompt, /anae\.recipe\.forge/);
  assert.match(prompt, /Design plan/);
});