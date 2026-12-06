import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageText, planCoverage } from '../../apps/anae-editor/src/plan-coverage.ts';
import type { SoundPlan } from '../../apps/anae-editor/src/plan-client.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

/** M4-08e: the finished draft is mapped back onto the planned layers. */

function graph(nodes: SoundGraph['nodes'], output: string, connections: SoundGraph['connections']): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'coverage', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [],
    output: { nodeId: output, portId: 'audioOut' },
  };
}

const node = (id: string, moduleId: string): SoundGraph['nodes'][number] => ({
  id, moduleId, moduleVersion: '0.1.0', layerId: 'main', parameters: {},
});

const plan: SoundPlan = {
  durationSeconds: 5,
  summary: '三层。',
  layers: [
    { id: 'motor', name: '电机低鸣', role: '持续低频', motion: '稳定', modules: ['anae.sawtooth'] },
    { id: 'tumble', name: '衣物翻滚', role: '周期撞击', motion: '每一点二秒', modules: ['anae.white-noise'] },
    { id: 'shell', name: '机壳振动', role: '高频共振', motion: '间歇', modules: ['anae.bandpass'] },
  ],
};

test('prefix attribution marks complete, missing and disconnected layers', () => {
  const draft = graph(
    [node('motor-osc', 'anae.sawtooth'), node('motor-gain', 'anae.gain'), node('tumble-noise', 'anae.white-noise'), node('orphan', 'anae.bandpass')],
    'motor-gain',
    [
      { id: 'a', from: { nodeId: 'motor-osc', portId: 'audioOut' }, to: { nodeId: 'motor-gain', portId: 'audioIn' } },
    ],
  );
  const coverage = planCoverage(draft, plan);
  assert.deepEqual(coverage.map(layer => [layer.id, layer.status]), [
    ['motor', 'complete'],
    ['tumble', 'disconnected'],
    ['shell', 'disconnected'],
  ]);
  // `orphan` fell back to the shell layer by module match; it has no wire to
  // the output, so the shell layer is a disconnected gap.
  const shell = coverage.find(layer => layer.id === 'shell');
  assert.deepEqual(shell?.nodeIds, ['orphan']);
  assert.equal(shell?.reachesOutput, false);
});

test('a layer with no nodes is a gap and the text names it', () => {
  const draft = graph([node('motor-osc', 'anae.sawtooth')], 'motor-osc', []);
  const coverage = planCoverage(draft, plan);
  assert.equal(coverage[1]?.status, 'missing');
  assert.equal(coverage[2]?.status, 'missing');
  const text = coverageText(coverage);
  assert.match(text, /完成 1 层/);
  assert.match(text, /衣物翻滚（没有节点）/);
  assert.match(text, /机壳振动（没有节点）/);
});

test('nodes that already existed never count as plan fulfilment', () => {
  // The default canvas keeps its oscillator; it must not be mistaken for the
  // planned motor layer just because the module matches.
  const draft = graph(
    [node('osc', 'anae.sawtooth'), node('motor-osc', 'anae.sawtooth')],
    'motor-osc',
    [],
  );
  const withKept = planCoverage(draft, plan);
  const withoutKept = planCoverage(draft, plan, ['osc']);
  assert.equal(withKept[0]?.status, 'disconnected', 'the kept node is not on the output path');
  assert.equal(withoutKept[0]?.status, 'complete');
  assert.deepEqual(withoutKept[0]?.nodeIds, ['motor-osc']);
});

test('when every layer is built the text lists them', () => {
  const draft = graph(
    [node('motor-osc', 'anae.sawtooth'), node('tumble-noise', 'anae.white-noise'), node('shell-band', 'anae.bandpass')],
    'motor-osc',
    [
      { id: 'a', from: { nodeId: 'tumble-noise', portId: 'audioOut' }, to: { nodeId: 'motor-osc', portId: 'audioIn' } },
      { id: 'b', from: { nodeId: 'shell-band', portId: 'audioOut' }, to: { nodeId: 'motor-osc', portId: 'audioIn' } },
    ],
  );
  const text = coverageText(planCoverage(draft, plan));
  assert.match(text, /完成 3 层/);
  assert.doesNotMatch(text, /缺口/);
});