import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkLayers, describeCheck, measureSamples, reachableFromOutput, repairForClipping,
} from '../../apps/anae-editor/src/draft-check.ts';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';

/** M4-08d: the draft is measured before it is shown as finished. */

function graph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'check', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [
      { id: 'motor', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 60 } },
      { id: 'motor-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.4 } },
      { id: 'orphan', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 900 } },
      { id: 'out-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } },
    ],
    connections: [
      { id: 'a', from: { nodeId: 'motor', portId: 'audioOut' }, to: { nodeId: 'motor-gain', portId: 'audioIn' } },
      { id: 'b', from: { nodeId: 'motor-gain', portId: 'audioOut' }, to: { nodeId: 'out-gain', portId: 'audioIn' } },
    ],
    timeline: [],
    output: { nodeId: 'out-gain', portId: 'audioOut' },
  };
}

test('reachability walks back from the output and flags an unconnected layer', () => {
  const reached = reachableFromOutput(graph());
  assert.deepEqual([...reached].sort(), ['motor', 'motor-gain', 'out-gain']);
  const layers = checkLayers(graph(), [
    { id: 'motor', name: '电机', nodeIds: ['motor', 'motor-gain'] },
    { id: 'shell', name: '机壳', nodeIds: ['orphan'] },
  ]);
  assert.equal(layers[0]?.reachesOutput, true);
  assert.equal(layers[1]?.reachesOutput, false);
});

test('sample measurement counts near-full-scale samples', () => {
  const samples = [new Float32Array([0, 0.5, 1, -0.995])];
  const measured = measureSamples(samples);
  assert.equal(measured.frames, 4);
  assert.equal(measured.peak, 1);
  assert.equal(measured.nearFullScale, 2);
  assert.ok(measured.rms > 0.5 && measured.rms < 0.8);
});

test('a clipping draft is repaired by lowering the output gain once', () => {
  const repair = repairForClipping(graph(), { peak: 1, rms: 0.4, nearFullScale: 120, frames: 1000 }, 'main');
  assert.equal(repair.operations.length, 1);
  assert.deepEqual(repair.operations[0], { type: 'parameter.set', nodeId: 'out-gain', parameterId: 'gain', value: 0.425 });
  assert.match(repair.note, /总增益/);
  // No clipping means no operations at all.
  assert.equal(repairForClipping(graph(), { peak: 0.6, rms: 0.2, nearFullScale: 0, frames: 1000 }, 'main').operations.length, 0);
});

test('a clipping draft without an output gain gets one trim stage', () => {
  const source = graph();
  const mixerOutput: SoundGraph = {
    ...source,
    nodes: [
      ...source.nodes.filter(node => node.id !== 'out-gain'),
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 1 } },
    ],
    connections: [
      { id: 'a', from: { nodeId: 'motor', portId: 'audioOut' }, to: { nodeId: 'motor-gain', portId: 'audioIn' } },
      { id: 'b', from: { nodeId: 'motor-gain', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
    ],
    output: { nodeId: 'mix', portId: 'audioOut' },
  };
  const repair = repairForClipping(mixerOutput, { peak: 1, rms: 0.5, nearFullScale: 10, frames: 1000 }, 'main');
  assert.deepEqual(repair.operations.map(operation => operation.type), ['node.add', 'connection.add', 'output.set']);
  assert.match(repair.note, /增益/);
});

test('the check line names the layers and the repair', () => {
  const line = describeCheck({
    peak: 0.71, rms: 0.2, nearFullScale: 0, audible: true, repaired: true, repairNote: '把总增益降到 0.85',
    layers: [{ id: 'motor', name: '电机', nodeIds: ['motor'], reachesOutput: true }],
  });
  assert.match(line, /峰值 0\.710/);
  assert.match(line, /电机已接到输出/);
  assert.match(line, /已修正一次/);
});