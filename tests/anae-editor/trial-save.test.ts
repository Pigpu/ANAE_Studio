import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trialPasteBlocker, trialSaveBlocker } from '../../apps/anae-editor/src/trial-save.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

function graph(nodes: SoundGraph['nodes']): Pick<SoundGraph, 'nodes'> {
  return { nodes };
}

const osc = { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } };
const sample = { id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } };

test('trial save refuses sample nodes, bindings and custom node names', () => {
  assert.equal(trialSaveBlocker({ graph: graph([osc]), sampleBindings: {}, nodeNames: {} }), null);
  assert.match(trialSaveBlocker({ graph: graph([osc, sample]), sampleBindings: {}, nodeNames: {} }) ?? '', /素材采样节点/);
  assert.match(trialSaveBlocker({
    graph: graph([osc]),
    sampleBindings: { sample: { assetId: 'tone' } },
    nodeNames: {},
  }) ?? '', /素材绑定/);
  assert.match(trialSaveBlocker({
    graph: graph([osc]),
    sampleBindings: {},
    nodeNames: { osc: '主振荡器' },
  }) ?? '', /节点名称/);
});

test('trial paste refuses sample nodes and custom names', () => {
  assert.equal(trialPasteBlocker({ nodes: [osc], names: {} }), null);
  assert.match(trialPasteBlocker({ nodes: [osc, sample], names: {} }) ?? '', /素材节点/);
  assert.match(trialPasteBlocker({ nodes: [osc], names: { osc: '自定义' } }) ?? '', /节点名称/);
});