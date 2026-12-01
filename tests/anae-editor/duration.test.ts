import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, NodeInstance, SoundGraph } from '../../packages/contracts/src/index.ts';
import { analyzeGraphDuration } from '../../packages/renderer-webaudio/src/index.ts';

const sine = (id: string): NodeInstance => ({ id, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } });
const gain = (id: string, points?: Array<{ timeSeconds: number; value: number }>, level = 0.6): NodeInstance => ({
  id, moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: level },
  ...(points === undefined ? {} : { envelopes: { gain: points as never } }),
});
const mixer = (id: string, inputs = 2): NodeInstance => ({ id, moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs } });
const link = (id: string, from: string, to: string, port: string): Connection => ({ id, from: { nodeId: from, portId: 'audioOut' }, to: { nodeId: to, portId: port } });
function graph(nodes: readonly NodeInstance[], connections: readonly Connection[], output: SoundGraph['output']): SoundGraph {
  return { schemaVersion: '0.2.0', graphId: 'duration-test', revision: 0, seed: 42, layers: [{ id: 'main', name: 'Main', locked: false }], nodes, connections, timeline: [], output };
}
function duration(value: SoundGraph) {
  const result = analyzeGraphDuration(value);
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

test('a directly connected oscillator is continuous', () => {
  assert.deepEqual(duration(graph([sine('osc')], [], { nodeId: 'osc', portId: 'audioOut' })), { kind: 'continuous' });
});

test('a gain envelope ending at zero gives the natural end', () => {
  const short = graph([sine('osc'), gain('amp', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }])], [link('c', 'osc', 'amp', 'audioIn')], { nodeId: 'amp', portId: 'audioOut' });
  assert.deepEqual(duration(short), { kind: 'finite', seconds: 0.25 });
  const longer = graph([sine('osc'), gain('amp', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.5, value: 0 }])], short.connections, short.output);
  assert.deepEqual(duration(longer), { kind: 'finite', seconds: 0.5 });
});

test('a gain envelope whose last value is non-zero stays continuous', () => {
  const value = graph([sine('osc'), gain('amp', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0.2 }])], [link('c', 'osc', 'amp', 'audioIn')], { nodeId: 'amp', portId: 'audioOut' });
  assert.deepEqual(duration(value), { kind: 'continuous' });
});

test('chained gains take the earliest finite end and zero gain is silent', () => {
  const chained = graph([
    sine('osc'), gain('inner', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.4, value: 0 }]),
    gain('outer', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }]),
  ], [link('a', 'osc', 'inner', 'audioIn'), link('b', 'inner', 'outer', 'audioIn')], { nodeId: 'outer', portId: 'audioOut' });
  assert.deepEqual(duration(chained), { kind: 'finite', seconds: 0.25 });
  const silent = graph([sine('osc'), gain('amp', undefined, 0)], [link('c', 'osc', 'amp', 'audioIn')], { nodeId: 'amp', portId: 'audioOut' });
  assert.deepEqual(duration(silent), { kind: 'finite', seconds: 0 });
});

test('all finite mixer branches take the latest end, any continuous branch makes it manual', () => {
  const nodes = [sine('a'), sine('b'), gain('ga', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }]), gain('gb', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.4, value: 0 }]), mixer('mix')];
  const connections = [link('a', 'a', 'ga', 'audioIn'), link('b', 'b', 'gb', 'audioIn'), link('ga', 'ga', 'mix', 'in1'), link('gb', 'gb', 'mix', 'in2')];
  assert.deepEqual(duration(graph(nodes, connections, { nodeId: 'mix', portId: 'audioOut' })), { kind: 'finite', seconds: 0.4 });
  const continuous = graph([sine('a'), sine('b'), gain('ga', [{ timeSeconds: 0, value: 0.6 }, { timeSeconds: 0.25, value: 0 }]), mixer('mix')], [link('a', 'a', 'ga', 'audioIn'), link('b', 'b', 'mix', 'in2'), link('ga', 'ga', 'mix', 'in1')], { nodeId: 'mix', portId: 'audioOut' });
  assert.deepEqual(duration(continuous), { kind: 'continuous' });
});

test('a missing output is reported instead of guessed', () => {
  const result = analyzeGraphDuration(graph([sine('osc')], [], null));
  assert.equal(!result.ok && result.error.code, 'INVALID_GRAPH');
});