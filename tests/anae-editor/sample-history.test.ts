import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';
import type { SampleAsset, SampleBinding } from '../../apps/anae-editor/src/samples.ts';
import {
  lockedSampleBindingChange, resolveSampleBindings, sameSampleBindings, snapshotSampleBindings,
} from '../../apps/anae-editor/src/sample-history.ts';

function asset(assetId: string, name: string, durationSeconds: number): SampleAsset {
  return {
    handle: 1,
    assetId,
    name,
    mimeType: 'audio/wav',
    bytes: new ArrayBuffer(0),
    sampleRate: 48000,
    durationSeconds,
    channels: [new Float32Array(1)],
  };
}

function binding(assetId: string, name: string, durationSeconds: number): SampleBinding {
  return { assetId, name, sampleRate: 48000, durationSeconds, channels: 1 };
}

const a = asset('a'.repeat(64), 'a.wav', 0.3);
const b = asset('b'.repeat(64), 'b.wav', 0.4);
const bindings = (value: SampleAsset) => ({ sample: binding(value.assetId, value.name, value.durationSeconds) });

test('snapshots are independent copies and detect a different asset identity', () => {
  const before = bindings(a);
  const snapshot = snapshotSampleBindings(before);
  const after = bindings(b);
  assert.deepEqual(snapshot, before);
  assert.notEqual(snapshot.sample, before.sample);
  assert.equal(sameSampleBindings(snapshot, before), true);
  assert.equal(sameSampleBindings(snapshot, after), false);
});

test('the same numeric node handle resolves to different assets through the binding', () => {
  // Both graphs keep sampleId 1; only the binding identity changes.
  const before = resolveSampleBindings(bindings(a), assetId => assetId === a.assetId ? a : undefined);
  const after = resolveSampleBindings(bindings(b), assetId => assetId === b.assetId ? b : undefined);
  assert.equal(before.get('sample')?.durationSeconds, 0.3);
  assert.equal(after.get('sample')?.durationSeconds, 0.4);
  assert.equal(before.get('sample')?.handle, after.get('sample')?.handle);
});

test('undo restores the binding removed with a deleted node, redo removes it again', () => {
  const deleted = {};
  assert.equal(resolveSampleBindings(deleted, () => a).size, 0);
  const restored = resolveSampleBindings(snapshotSampleBindings(bindings(a)), assetId => assetId === a.assetId ? a : undefined);
  assert.equal(restored.get('sample')?.assetId, a.assetId);
  assert.deepEqual([...restored.keys()], ['sample']);
});

test('a missing asset keeps its metadata but does not resolve in the engine', () => {
  const snapshot = snapshotSampleBindings(bindings(a));
  assert.deepEqual(snapshot.sample, binding(a.assetId, a.name, a.durationSeconds));
  assert.equal(resolveSampleBindings(snapshot, () => undefined).size, 0);
});

const sampleNode: SoundGraph['nodes'][number] = {
  id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 },
};

test('node lock protects additions, removals and replacements of same-handle bindings', () => {
  const graph = { nodes: [{ ...sampleNode, locked: true }], layers: [{ id: 'main', name: 'Main', locked: false }] };
  assert.equal(lockedSampleBindingChange(graph, bindings(a), {}), 'sample');
  assert.equal(lockedSampleBindingChange(graph, {}, bindings(a)), 'sample');
  assert.equal(lockedSampleBindingChange(graph, bindings(a), bindings(b)), 'sample');
  assert.equal(lockedSampleBindingChange(graph, bindings(a), bindings(a)), undefined);
});

test('a layer lock protects only bindings that would change in its layer', () => {
  const graph = {
    nodes: [sampleNode, { ...sampleNode, id: 'other-sample', layerId: 'other' }],
    layers: [{ id: 'main', name: 'Main', locked: true }, { id: 'other', name: 'Other', locked: false }],
  };
  const other = bindings(b).sample;
  assert.equal(lockedSampleBindingChange(graph, bindings(a), { ...bindings(b), 'other-sample': other }), 'sample');
  assert.equal(lockedSampleBindingChange(graph, bindings(a), { ...bindings(a), 'other-sample': other }), undefined);
});
