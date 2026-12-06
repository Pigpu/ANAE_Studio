import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { PreviewRequest, RenderRequest, Renderer, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import {
  buildDraft, repairDraftInstruction, type DraftToolCall,
} from '../../apps/anae-editor/src/agent-draft.ts';

/**
 * M4-08e: the three real failures from the washer runs are regressions now.
 * Each must name the failing call, leave the project untouched, and produce a
 * repair instruction the host can send back once.
 */

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function graph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'agent-draft', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
    connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
  };
}

function fakeRenderer(): Renderer {
  return {
    backendId: 'test-double',
    async render(request: RenderRequest) {
      return { ok: true, value: { graphId: request.graph.graphId, revision: request.graph.revision, artifact: { kind: 'fixture', id: 'fake-wav' } } };
    },
    async startPreview(_request: PreviewRequest) {
      return { ok: true, value: { stop() { /* test double */ }, finished: Promise.resolve({ ok: true, value: undefined }) } };
    },
  };
}

async function harness(initial: SoundGraph = graph()) {
  const core = valueOf(createAnaeCore(initial, baseNodeDefinitions(), { allowNodeLock: true, allowLayerLock: true }));
  return createPreviewEngine(core, fakeRenderer());
}

test('a connection to a node that was never added is rejected by path', async () => {
  const engine = await harness();
  const source = valueOf(await engine.readGraph('agent-draft'));
  const calls: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'motor-osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', parameters: { frequency: 60 } },
    { tool: 'connect', connectionId: 'motor-to-filter', from: { nodeId: 'motor-osc', portId: 'audioOut' }, to: { nodeId: 'motor-hum-filter', portId: 'audioIn' } },
  ];
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) {
    assert.equal(built.error.code, 'NOT_FOUND');
    assert.match(built.error.message, /calls\[1\]\.to\.nodeId motor-hum-filter/);
    // One repair attempt is offered and names the failing call.
    const repair = repairDraftInstruction('做一个滚筒洗衣机', built.error);
    assert.ok(repair !== null);
    assert.match(repair, /motor-hum-filter/);
    assert.match(repair, /node ids you added earlier/);
  }
  const after = valueOf(await engine.readGraph('agent-draft'));
  assert.deepEqual(after.nodes.map(node => node.id), source.nodes.map(node => node.id), 'the project is untouched');
  assert.equal(after.revision, source.revision);
});

test('undeclared bandpass parameters give the repair request the allowed names', async () => {
  const engine = await harness();
  for (const parameter of ['resonance', 'Q', 'centerFreq']) {
    const calls: DraftToolCall[] = [
      { tool: 'add-node', nodeId: 'tumble-band', moduleId: 'anae.bandpass', moduleVersion: '0.1.0', parameters: { frequency: 220, q: 0.8, [parameter]: 3 } },
    ];
    const built = await buildDraft(engine, 'agent-draft', calls);
    if (built.ok) assert.fail(`Unexpectedly accepted ${parameter}`);
    assert.equal(built.error.code, 'INVALID_GRAPH');
    assert.equal(built.error.message, `calls[0].parameters.${parameter} is not declared by anae.bandpass@0.1.0 (declared: frequency, q)`);
    const repair = repairDraftInstruction('做一个滚筒洗衣机', built.error);
    assert.ok(repair !== null);
    assert.match(repair, /only ids listed for that module/);
    assert.match(repair, /declared: frequency, q/);
  }
});

test('a second connection into one audio input is rejected by path', async () => {
  const engine = await harness();
  const calls: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', parameters: { inputs: 2 } },
    { tool: 'connect', connectionId: 'a', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
    { tool: 'connect', connectionId: 'b', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'mix', portId: 'in1' } },
  ];
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) {
    assert.match(built.error.message, /^calls\[2\]/);
    assert.match(built.error.message, /already connected/);
    assert.ok(repairDraftInstruction('做一个滚筒洗衣机', built.error) !== null);
  }
});

test('an error without a call path does not trigger a repair request', () => {
  assert.equal(repairDraftInstruction('x', { code: 'INTERNAL', message: 'provider exploded' }), null);
  assert.equal(repairDraftInstruction('x', { code: 'LOCKED_SCOPE', message: '声层 main 已锁定' }), null);
});