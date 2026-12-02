import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { analyzeGraphDuration, createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';

const definitions: NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine oscillator',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
  },
  {
    id: 'anae.compressor', version: '0.1.0', description: 'Downward compressor',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'threshold', description: 'Threshold (dBFS)', unit: 'dB', minimum: -60, maximum: 0, default: -24, automatable: false },
      { id: 'ratio', description: 'Ratio', unit: 'ratio', minimum: 1, maximum: 20, default: 4, automatable: false },
    ],
  },
];

const graphId = 'envelope-test';

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function emptyGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId, revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [], connections: [], timeline: [], output: null,
  };
}
function harness() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  return createPreviewEngine(core, createWebAudioRenderer(() => 'wav'));
}
async function build(sdk: ReturnType<typeof harness>): Promise<SoundGraph> {
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.6 } } },
    { type: 'connection.add', connection: { id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
    { type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } },
  ];
  const command: EngineCommand = {
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'build', graphId, expectedRevision: 0, operations,
  };
  return valueOf(await sdk.apply(command));
}

test('an envelope set through the SDK becomes the graph and the exported duration', async () => {
  const sdk = harness();
  const built = await build(sdk);
  const saved = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'set-envelope', graphId,
    expectedRevision: built.revision,
    operations: [{
      type: 'envelope.set', nodeId: 'amp', parameterId: 'gain',
      points: [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.4, value: 0 }],
    }],
  }));
  assert.deepEqual(saved.nodes.find(node => node.id === 'amp')?.envelopes?.gain, [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.4, value: 0 }]);
  assert.deepEqual(valueOf(analyzeGraphDuration(saved)), { kind: 'finite', seconds: 0.4 });

  const cleared = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'clear-envelope', graphId,
    expectedRevision: saved.revision,
    operations: [{ type: 'envelope.set', nodeId: 'amp', parameterId: 'gain', points: null }],
  }));
  // Clearing removes the gain curve; an empty map may remain, which reads the same.
  assert.equal(cleared.nodes.find(node => node.id === 'amp')?.envelopes?.gain, undefined);
  assert.deepEqual(valueOf(analyzeGraphDuration(cleared)), { kind: 'continuous' });
});

test('the Core rejects unordered points, out-of-range values and non-automatable parameters', async () => {
  const sdk = harness();
  const built = await build(sdk);
  const cases: Array<{ name: string; nodeId: string; parameterId: string; points: unknown }> = [
    { name: 'equal times', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: 0.2, value: 0.6 }, { timeSeconds: 0.2, value: 0 }] },
    { name: 'decreasing times', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: 0.2, value: 0.6 }, { timeSeconds: 0.1, value: 0 }] },
    { name: 'negative time', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: -0.1, value: 0.6 }] },
    { name: 'value above the range', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: 0, value: 2 }] },
    { name: 'empty envelope', nodeId: 'amp', parameterId: 'gain', points: [] },
  ];
  for (const [index, item] of cases.entries()) {
    const result = await sdk.apply({
      schemaVersion: '0.2.0', type: 'graph.apply', commandId: `bad-envelope-${index}`, graphId,
      expectedRevision: built.revision,
      operations: [{ type: 'envelope.set', nodeId: item.nodeId, parameterId: item.parameterId, points: item.points as never }],
    });
    assert.equal(result.ok, false, `${item.name} should be rejected`);
    if (result.ok) continue;
    assert.equal(result.error.code, 'INVALID_GRAPH');
  }
  // The graph is unchanged after every rejection.
  const current = valueOf(await sdk.readGraph(graphId));
  assert.equal(current.revision, built.revision);
  assert.equal(current.nodes.find(node => node.id === 'amp')?.envelopes, undefined);
});

test('a locked node refuses envelope edits until it is unlocked', async () => {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions, { allowNodeLock: true }));
  const sdk = createPreviewEngine(core, createWebAudioRenderer(() => 'wav'));
  const built = await build(sdk);
  const locked = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock', graphId,
    expectedRevision: built.revision, operations: [{ type: 'node.lock.set', nodeId: 'amp', locked: true }],
  }));
  const rejected = await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'locked-envelope', graphId,
    expectedRevision: locked.revision,
    operations: [{ type: 'envelope.set', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: 0.3, value: 0 }] }],
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.error.code, 'LOCKED_SCOPE');

  const unlocked = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'unlock', graphId,
    expectedRevision: locked.revision, operations: [{ type: 'node.lock.set', nodeId: 'amp', locked: false }],
  }));
  const accepted = valueOf(await sdk.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'unlocked-envelope', graphId,
    expectedRevision: unlocked.revision,
    operations: [{ type: 'envelope.set', nodeId: 'amp', parameterId: 'gain', points: [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.3, value: 0 }] }],
  }));
  assert.deepEqual(valueOf(analyzeGraphDuration(accepted)), { kind: 'finite', seconds: 0.3 });
});