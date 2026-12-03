import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import { toneModules as modules, toneGraph } from '../fixtures/tone-graph.ts';
import type { EngineCommand, GraphOperation, SoundGraph } from '../../packages/contracts/src/index.ts';

test('SDK keeps repeated gain nodes independent and renderer follows the saved output chain', async () => {
  const coreResult = createAnaeCore(toneGraph, modules); assert.ok(coreResult.ok);
  const events: Array<[string, number]> = [];
  class Parameter { setValueAtTime(v: number) { events.push(['set', v]); } linearRampToValueAtTime(v: number) { events.push(['ramp', v]); } }
  class Node { gain = new Parameter(); frequency = new Parameter(); connect(other: Node) { return other; } disconnect() {} start() {} stop() {} }
  class Offline { destination = new Node(); sampleRate: number; constructor(_channels: number, _frames: number, rate: number) { this.sampleRate = rate; } createOscillator() { return new Node(); } createGain() { return new Node(); } async startRendering() { return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(24000) }; } }
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = Offline as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => 'wav');
    const sdk = createPreviewEngine(coreResult.value, renderer);
    const ops: [GraphOperation, ...GraphOperation[]] = [
      { type: 'node.add', node: { id: 'amp2', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'tone', parameters: { gain: 0.5 }, envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.2, value: 0.25 }] } } },
      { type: 'parameter.set', nodeId: 'amp', parameterId: 'gain', value: 0.5 },
      { type: 'connection.add', connection: { id: 'second', from: { nodeId: 'amp', portId: 'audioOut' }, to: { nodeId: 'amp2', portId: 'audioIn' } } },
      { type: 'output.set', output: { nodeId: 'amp2', portId: 'audioOut' } },
    ];
    const command: EngineCommand = { schemaVersion: '0.1.0', type: 'graph.apply', commandId: 'serial', graphId: toneGraph.graphId, expectedRevision: 0, operations: ops };
    const applied = await sdk.apply(command); assert.ok(applied.ok);
    const edit = await sdk.apply({ ...command, commandId: 'second-gain', expectedRevision: 1, operations: [{ type: 'parameter.set', nodeId: 'amp2', parameterId: 'gain', value: 0.25 }] }); assert.ok(edit.ok);
    assert.equal(edit.value.nodes.find(n => n.id === 'amp')?.parameters.gain, 0.5);
    assert.equal(edit.value.nodes.find(n => n.id === 'amp2')?.parameters.gain, 0.25);
    const withIdle: SoundGraph = { ...edit.value, nodes: [...edit.value.nodes, { ...toneGraph.nodes[0]!, id: 'unused' }] };
    const result = await renderer.render({ graph: withIdle, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.ok(result.ok); assert.deepEqual(events.slice(0, 5), [['set', 440], ['set', 0.5], ['set', 0.25], ['set', 0.5], ['ramp', 0.25]]);
    const broken = await renderer.render({ graph: { ...withIdle, connections: withIdle.connections.filter(c => c.id !== 'second') }, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.equal(broken.ok, false); if (!broken.ok) assert.equal(broken.error.code, 'UNSUPPORTED_CAPABILITY');
  } finally { globalThis.OfflineAudioContext = original; }
});

