import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeGraphDuration, type DecodedSample, type GraphDuration } from '../../packages/renderer-webaudio/src/index.ts';
import type { NodeInstance, SoundGraph } from '../../packages/contracts/src/index.ts';

const sampleA: DecodedSample = { sampleRate: 48000, durationSeconds: 0.4, channels: [new Float32Array(19200)] };
const sampleB: DecodedSample = { sampleRate: 48000, durationSeconds: 0.8, channels: [new Float32Array(38400)] };
const player = (id: string): NodeInstance => ({
  id, moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 },
});
function graph(nodeId: string): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'sample-binding-test', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [player(nodeId)],
    connections: [], timeline: [], output: { nodeId, portId: 'audioOut' },
  };
}
function valueOf(result: ReturnType<typeof analyzeGraphDuration>): GraphDuration {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

test('the same numeric handle resolves by node identity', () => {
  const identities: string[] = [];
  const resolver = (_handle: number, nodeId?: string) => {
    if (nodeId !== undefined) identities.push(nodeId);
    return nodeId === 'sample' ? sampleA : undefined;
  };
  assert.deepEqual(valueOf(analyzeGraphDuration(graph('sample'), undefined, resolver)), { kind: 'finite', seconds: 0.4 });
  assert.deepEqual(identities, ['sample']);
});

test('an unbound node reports a missing sample even when the handle exists elsewhere', () => {
  const resolver = (_handle: number, nodeId?: string) => nodeId === 'bound' ? sampleA : undefined;
  const result = analyzeGraphDuration(graph('old-node'), undefined, resolver);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error.message, /Sample 1 is missing/);
});

test('two nodes carrying handle 1 can point at different assets', () => {
  const resolver = (_handle: number, nodeId?: string) => nodeId === 'a' ? sampleA : nodeId === 'b' ? sampleB : undefined;
  assert.deepEqual(valueOf(analyzeGraphDuration(graph('a'), undefined, resolver)), { kind: 'finite', seconds: 0.4 });
  assert.deepEqual(valueOf(analyzeGraphDuration(graph('b'), undefined, resolver)), { kind: 'finite', seconds: 0.8 });
});