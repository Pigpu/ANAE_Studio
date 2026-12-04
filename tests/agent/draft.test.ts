import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { PreviewRequest, RenderRequest, Renderer, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { planDefinitions } from '../fixtures/plan-render/harness.ts';
import {
  DRAFT_INSTRUCTION, buildDraft, buildDraftFromProposal, draftStaleReason, mockToolCallsFor, repairDraftInstruction, type DraftToolCall,
} from '../../apps/anae-editor/src/agent-draft.ts';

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
  const core = valueOf(createAnaeCore(initial, planDefinitions, { allowNodeLock: true, allowLayerLock: true }));
  const engine = createPreviewEngine(core, fakeRenderer());
  return { core, engine };
}

test('one instruction becomes a validated draft gain on a copy', async () => {
  const { engine } = await harness();
  const source = valueOf(await engine.readGraph('agent-draft'));
  const calls = valueOf(mockToolCallsFor(DRAFT_INSTRUCTION, source));
  assert.equal(calls.length, 3);

  const built = valueOf(await buildDraft(engine, 'agent-draft', calls));
  const draft = built.draft;
  assert.equal(draft.revision, source.revision + 1);
  assert.equal(draft.nodes.length, 2);
  const gain = draft.nodes.find(node => node.id === 'agent-gain');
  assert.ok(gain);
  assert.equal(gain!.moduleId, 'anae.gain');
  assert.equal(gain!.parameters.gain, 0.25);
  assert.deepEqual(draft.connections, [{
    id: 'osc-agent-gain',
    from: { nodeId: 'osc', portId: 'audioOut' },
    to: { nodeId: 'agent-gain', portId: 'audioIn' },
  }]);
  assert.deepEqual(draft.output, { nodeId: 'agent-gain', portId: 'audioOut' });
  assert.equal(built.operations.length, 3);
  assert.match(built.summary, /agent-gain/);
});

test('the source graph keeps its nodes, connections and revision', async () => {
  const { engine } = await harness();
  const before = valueOf(await engine.readGraph('agent-draft'));
  const calls = valueOf(mockToolCallsFor(DRAFT_INSTRUCTION, before));
  valueOf(await buildDraft(engine, 'agent-draft', calls));
  const after = valueOf(await engine.readGraph('agent-draft'));
  assert.deepEqual(after, before);
  assert.equal(after.revision, 0);
  assert.equal(after.nodes.length, 1);
  assert.equal(after.connections.length, 0);
});

test('an occupied input can get a repair request without replacing the existing wire', async () => {
  const source = graph();
  const firstEngine = (await harness(source)).engine;
  const initial = valueOf(await buildDraft(firstEngine, source.graphId, valueOf(mockToolCallsFor(DRAFT_INSTRUCTION, source))));
  const { engine } = await harness(initial.draft);
  const conflicting: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'activation', moduleId: 'anae.sine', moduleVersion: '0.1.0' },
    { tool: 'connect', connectionId: 'activation-occupied', from: { nodeId: 'activation', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' } },
  ];
  const result = await buildDraft(engine, source.graphId, conflicting);
  assert.ok(!result.ok);
  assert.deepEqual(valueOf(await engine.readGraph(source.graphId)), initial.draft);
  const request = '做一个能量护盾展开的音效，要展开过程和护盾持续功能两个部分';
  const repair = repairDraftInstruction(request, result.error);
  assert.ok(repair?.startsWith(request));
  assert.match(repair ?? '', /agent-gain\.audioIn is already connected/);
  assert.match(repair ?? '', /newly added mixer/);
  assert.equal(repairDraftInstruction(request, { code: 'LOCKED_SCOPE', message: 'calls[1] touches a locked node' }), null);
});

test('an unknown port is rejected with its path and leaves the source alone', async () => {
  const { engine } = await harness();
  const calls: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 0.25 } },
    {
      tool: 'connect', connectionId: 'osc-agent-gain',
      from: { nodeId: 'osc', portId: 'audioOut' },
      to: { nodeId: 'agent-gain', portId: 'audioInn' },
    },
  ];
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) {
    assert.equal(built.error.code, 'INVALID_GRAPH');
    assert.match(built.error.message, /calls\[1\]\.to\.portId audioInn/);
  }
  assert.equal(valueOf(await engine.readGraph('agent-draft')).nodes.length, 1);

  const badSource: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0' },
    {
      tool: 'connect', connectionId: 'osc-agent-gain',
      from: { nodeId: 'osc', portId: 'audioIn' },
      to: { nodeId: 'agent-gain', portId: 'audioIn' },
    },
  ];
  const reversed = await buildDraft(engine, 'agent-draft', badSource);
  assert.equal(reversed.ok, false);
  if (!reversed.ok) assert.match(reversed.error.message, /calls\[1\]\.from\.portId audioIn/);
});

test('an unknown module is rejected before any write', async () => {
  const { engine } = await harness();
  const calls: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'laser', moduleId: 'anae.laser', moduleVersion: '0.1.0', parameters: {} },
  ];
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) assert.match(built.error.code, /UNKNOWN_MODULE|INVALID_GRAPH/);
  assert.equal(valueOf(await engine.readGraph('agent-draft')).nodes.length, 1);
});

test('an out-of-range or undeclared parameter is rejected before any write', async () => {
  const { engine } = await harness();
  const loud: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 2 } },
  ];
  const tooLoud = await buildDraft(engine, 'agent-draft', loud);
  assert.equal(tooLoud.ok, false);
  if (!tooLoud.ok) assert.match(tooLoud.error.message, /calls\[0\]\.parameters\.gain is outside/);

  const unknown: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { volume: 0.5 } },
  ];
  const undeclared = await buildDraft(engine, 'agent-draft', unknown);
  assert.equal(undeclared.ok, false);
  if (!undeclared.ok) assert.match(undeclared.error.message, /calls\[0\]\.parameters\.volume is not declared/);

  const missing: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.unknown', moduleVersion: '0.1.0' },
  ];
  const unregistered = await buildDraft(engine, 'agent-draft', missing);
  assert.equal(unregistered.ok, false);
  if (!unregistered.ok) assert.equal(unregistered.error.code, 'UNKNOWN_MODULE');
  assert.equal(valueOf(await engine.readGraph('agent-draft')).nodes.length, 1);
});

test('a locked node or layer rejects the draft', async () => {
  const { engine } = await harness();
  const locked = valueOf(await engine.apply({
    schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'lock-osc', graphId: 'agent-draft', expectedRevision: 0,
    operations: [{ type: 'node.lock.set', nodeId: 'osc', locked: true }],
  }));
  assert.equal(locked.revision, 1);
  const calls = valueOf(mockToolCallsFor(DRAFT_INSTRUCTION, locked));
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) {
    assert.equal(built.error.code, 'LOCKED_SCOPE');
    assert.match(built.error.message, /locked node/);
  }
  assert.equal(valueOf(await engine.readGraph('agent-draft')).revision, 1);
});

test('a duplicate input connection is rejected', async () => {
  const { engine } = await harness();
  const calls: DraftToolCall[] = [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 0.25 } },
    {
      tool: 'connect', connectionId: 'osc-agent-gain',
      from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' },
    },
    {
      tool: 'connect', connectionId: 'osc-agent-gain-2',
      from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' },
    },
  ];
  const built = await buildDraft(engine, 'agent-draft', calls);
  assert.equal(built.ok, false);
  if (!built.ok) assert.match(built.error.message, /already connected/);
});

test('the mock model only answers the supported instruction and needs an output', async () => {
  const { engine } = await harness();
  const source = valueOf(await engine.readGraph('agent-draft'));
  const unknown = mockToolCallsFor('把混响调大一点', source);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.error.code, 'UNSUPPORTED_CAPABILITY');

  const silent: SoundGraph = { ...source, output: null };
  const noOutput = mockToolCallsFor(DRAFT_INSTRUCTION, silent);
  assert.equal(noOutput.ok, false);
  if (!noOutput.ok) assert.equal(noOutput.error.code, 'INVALID_GRAPH');
});

test('a reverb proposal uses the registered wet parameter, not mix', async () => {
  const { engine } = await harness();
  const reverb = await buildDraftFromProposal(engine, 'agent-draft', {
    tools: [
      { tool: 'add-node', nodeId: 'space', moduleId: 'anae.reverb', moduleVersion: '0.1.0', parameters: { wet: 0.25, tailSeconds: 0.8 } },
      { tool: 'connect', connectionId: 'osc-space', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'space', portId: 'audioIn' } },
      { tool: 'set-output', output: { nodeId: 'space', portId: 'audioOut' } },
    ],
  });
  assert.equal(reverb.ok, true);
  if (reverb.ok) {
    assert.equal(reverb.value.draft.nodes.find(node => node.id === 'space')?.parameters.wet, 0.25);
  }

  const wrongName = await buildDraftFromProposal(engine, 'agent-draft', {
    tools: [{ tool: 'add-node', nodeId: 'space-2', moduleId: 'anae.reverb', moduleVersion: '0.1.0', parameters: { mix: 0.25 } }],
  });
  assert.equal(wrongName.ok, false, 'mix is not a registered reverb parameter');
  assert.equal(valueOf(await engine.readGraph('agent-draft')).nodes.length, 1);
});

test('an external proposal rejects unknown tools and missing endpoints without throwing', async () => {
  const { engine } = await harness();
  const before = valueOf(await engine.readGraph('agent-draft'));

  const unknown = await buildDraftFromProposal(engine, 'agent-draft', { tools: [{ tool: 'delete-everything' }] });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.equal(unknown.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.match(unknown.error.message, /tools\[0\]\.tool/);
  }

  const missingEndpoint = await buildDraftFromProposal(engine, 'agent-draft', {
    tools: [{ tool: 'connect', connectionId: 'c1', from: { nodeId: 'osc' }, to: { nodeId: 'agent-gain', portId: 'audioIn' } }],
  });
  assert.equal(missingEndpoint.ok, false);
  if (!missingEndpoint.ok) {
    assert.equal(missingEndpoint.error.code, 'INVALID_SCHEMA');
    assert.match(missingEndpoint.error.message, /tools\[0\]\.from/);
  }

  const extraField = await buildDraftFromProposal(engine, 'agent-draft', {
    tools: [{ tool: 'set-output', output: null, drop: true }],
  });
  assert.equal(extraField.ok, false);
  if (!extraField.ok) assert.match(extraField.error.message, /not a set-output field/);

  assert.deepEqual(valueOf(await engine.readGraph('agent-draft')), before);
});

test('the stale-draft guard explains project switches and later edits', () => {
  assert.equal(draftStaleReason({ graphId: 'g', revision: 3 }, { graphId: 'g', revision: 3 }), null);
  assert.match(draftStaleReason({ graphId: 'other', revision: 3 }, { graphId: 'g', revision: 3 }) ?? '', /工程已切换/);
  assert.match(draftStaleReason({ graphId: 'g', revision: 4 }, { graphId: 'g', revision: 3 }) ?? '', /工程已修改/);
});
