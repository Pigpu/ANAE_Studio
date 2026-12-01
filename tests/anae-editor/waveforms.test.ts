import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPluginRegistry } from '../../packages/plugin-sdk/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import { createWebAudioRenderer } from '../../packages/renderer-webaudio/src/index.ts';
import type { EngineCommand, GraphOperation, NodeDefinition, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { waveformPlugin } from '../../apps/anae-editor/src/oscillator-plugin.ts';

const ids = ['anae.triangle', 'anae.square', 'anae.sawtooth'] as const;
const expectedTypes: Record<(typeof ids)[number], OscillatorType> = {
  'anae.triangle': 'triangle',
  'anae.square': 'square',
  'anae.sawtooth': 'sawtooth',
};

const builtins: NodeDefinition[] = [{
  id: 'anae.gain', version: '0.1.0', description: 'Gain',
  inputs: [{ id: 'audioIn', kind: 'audio' }],
  outputs: [{ id: 'audioOut', kind: 'audio' }],
  parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.6, automatable: true }],
}];
const registry = createPluginRegistry<BaseAudioContext, OscillatorNode>('webaudio', builtins);
const registered = registry.register(waveformPlugin);
if (!registered.ok) throw new Error(registered.error.message);
const definitions = registry.definitions();

class Parameter {
  readonly events: number[] = [];
  setValueAtTime(value: number) { this.events.push(value); }
  linearRampToValueAtTime(value: number) { this.events.push(value); }
  cancelScheduledValues() { this.events.length = 0; }
  get baseValue() { return this.events[0]; }
}

class FakeNode {
  type: OscillatorType = 'sine';
  readonly frequency = new Parameter();
  readonly gain = new Parameter();
  readonly connections: FakeNode[] = [];
  starts = 0;
  stops = 0;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() {}
  start() { this.starts += 1; }
  stop() { this.stops += 1; }
}

function emptyGraph(): SoundGraph {
  return {
    schemaVersion: '0.1.0', graphId: 'waveform-test', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [], connections: [], timeline: [], output: null,
  };
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function engineWithDefinitions() {
  const core = valueOf(createAnaeCore(emptyGraph(), definitions));
  const blobs: Blob[] = [];
  const renderer = createWebAudioRenderer(blob => { blobs.push(blob); return 'wav'; }, registry.resolveRenderer);
  return { sdk: createPreviewEngine(core, renderer), blobs };
}

test('the SDK lists and describes the three waveform modules', async () => {
  const { sdk } = engineWithDefinitions();
  const list = valueOf(await sdk.listModules());
  for (const id of ids) {
    assert.ok(list.some(module => module.id === id && module.version === '0.1.0'));
    const definition = valueOf(await sdk.describeModule(id, '0.1.0'));
    assert.deepEqual(definition.inputs, []);
    assert.deepEqual(definition.outputs, [{ id: 'audioOut', kind: 'audio' }]);
    assert.deepEqual(definition.parameters, [{
      id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true,
    }]);
  }
});

test('the SDK adds, connects and renders each waveform with its oscillator type', async () => {
  for (const id of ids) {
    const oscillators: FakeNode[] = [];
    class Offline {
      readonly destination = new FakeNode();
      readonly sampleRate: number;
      readonly frames: number;
      constructor(_channels: number, frames: number, rate: number) { this.frames = frames; this.sampleRate = rate; }
      createOscillator() { const node = new FakeNode(); oscillators.push(node); return node; }
      createGain() { return new FakeNode(); }
      async startRendering() { return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) }; }
    }
    const original = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = Offline as unknown as typeof OfflineAudioContext;
    try {
      const { sdk, blobs } = engineWithDefinitions();
      const operations: [GraphOperation, ...GraphOperation[]] = [
        { type: 'node.add', node: { id: 'wave', moduleId: id, moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 }, envelopes: { frequency: [{ timeSeconds: 0, value: 440 }, { timeSeconds: 0.2, value: 880 }] } } },
        { type: 'node.add', node: { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } } },
        { type: 'connection.add', connection: { id: 'wave-amp', from: { nodeId: 'wave', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } } },
        { type: 'output.set', output: { nodeId: 'amp', portId: 'audioOut' } },
      ];
      const command: EngineCommand = {
        schemaVersion: '0.1.0', type: 'graph.apply', graphId: 'waveform-test', commandId: `add-${id}`, expectedRevision: 0, operations,
      };
      const saved = valueOf(await sdk.apply(command));
      const rendered = valueOf(await sdk.render({ graph: saved, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 }));
      assert.equal(rendered.artifact.kind, 'wav');
      assert.equal(oscillators.length, 1);
      assert.equal(oscillators[0]!.type, expectedTypes[id]);
      assert.equal(oscillators[0]!.frequency.baseValue, 440);
      assert.ok(oscillators[0]!.frequency.events.includes(880));
      assert.equal(blobs.length, 1);
      assert.equal(blobs[0]!.size, 44 + 24000 * 2);
    } finally {
      globalThis.OfflineAudioContext = original;
    }
  }
});

test('two instances of the same waveform keep independent frequencies', async () => {
  const { sdk } = engineWithDefinitions();
  const operations: [GraphOperation, ...GraphOperation[]] = [
    { type: 'node.add', node: { id: 'tri-a', moduleId: 'anae.triangle', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
    { type: 'node.add', node: { id: 'tri-b', moduleId: 'anae.triangle', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 660 } } },
    { type: 'output.set', output: { nodeId: 'tri-a', portId: 'audioOut' } },
  ];
  const saved = valueOf(await sdk.apply({
    schemaVersion: '0.1.0', type: 'graph.apply', graphId: 'waveform-test', commandId: 'two-triangles', expectedRevision: 0, operations,
  }));
  assert.equal(saved.nodes.find(node => node.id === 'tri-b')?.parameters.frequency, 660);

  const edited = valueOf(await sdk.apply({
    schemaVersion: '0.1.0', type: 'graph.apply', graphId: 'waveform-test', commandId: 'edit-tri-a', expectedRevision: 1,
    operations: [{ type: 'parameter.set', nodeId: 'tri-a', parameterId: 'frequency', value: 220 }],
  }));
  assert.equal(edited.nodes.find(node => node.id === 'tri-a')?.parameters.frequency, 220);
  assert.equal(edited.nodes.find(node => node.id === 'tri-b')?.parameters.frequency, 660);
});

test('the SDK rejects a frequency outside the new module range', async () => {
  const { sdk } = engineWithDefinitions();
  const saved = valueOf(await sdk.apply({
    schemaVersion: '0.1.0', type: 'graph.apply', graphId: 'waveform-test', commandId: 'add-square', expectedRevision: 0,
    operations: [
      { type: 'node.add', node: { id: 'square-a', moduleId: 'anae.square', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } } },
      { type: 'output.set', output: { nodeId: 'square-a', portId: 'audioOut' } },
    ],
  }));
  const result = await sdk.apply({
    schemaVersion: '0.1.0', type: 'graph.apply', graphId: 'waveform-test', commandId: 'bad-frequency', expectedRevision: saved.revision,
    operations: [{ type: 'parameter.set', nodeId: 'square-a', parameterId: 'frequency', value: 9000 }],
  });
  assert.equal(!result.ok && result.error.code, 'INVALID_GRAPH');
  const current = valueOf(await sdk.readGraph('waveform-test'));
  assert.equal(current.nodes.find(node => node.id === 'square-a')?.parameters.frequency, 440);
});