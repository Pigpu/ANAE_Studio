import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnaeCore } from '../../packages/anae-core/src/index.ts';
import { createPreviewEngine } from '../../packages/sdk/src/index.ts';
import type { NodeInstance, PreviewRequest, RenderRequest, Renderer, Result, SoundGraph } from '../../packages/contracts/src/index.ts';
import { baseNodeDefinitions } from '../../apps/anae-editor/src/engine.ts';
import { buildDraftFromProposal } from '../../apps/anae-editor/src/agent-draft.ts';
import {
  detectRecipe, parseRecipeRequest, recipeCatalogFor, recipeUpdateOperations, shieldExpansion, shieldSustain,
} from '../../apps/anae-editor/src/sound-recipes.ts';

/**
 * M4-15: the model only picks a recipe and a few numbers. These tests cover the
 * trusted side: range checks, graph building through the SDK, and follow-up
 * edits that leave a hand-tuned or locked sustained layer untouched.
 */

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function emptyGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'recipe-test', revision: 0, seed: 42,
    layers: [{ id: 'main', name: 'Main', locked: false }],
    nodes: [], connections: [], timeline: [], output: null,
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

async function harness(initial: SoundGraph) {
  const core = valueOf(createAnaeCore(initial, baseNodeDefinitions(), { allowNodeLock: true, allowLayerLock: true }));
  return createPreviewEngine(core, fakeRenderer());
}

const forgeRequest = (parameters: Record<string, number>) => ({
  tools: [{ tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.forge', moduleVersion: '0.1.0', parameters }],
});
const shieldRequest = (parameters: Record<string, number>) => ({
  tools: [{ tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.shield', moduleVersion: '0.1.0', parameters }],
});

function recipeRequestOf(moduleId: string, parameters: Record<string, number>) {
  const parsed = parseRecipeRequest({ tool: 'add-node', nodeId: 'recipe', moduleId, moduleVersion: '0.1.0', parameters });
  if (parsed === null) assert.fail(`${moduleId} is not a recipe request`);
  return parsed;
}

test('a recipe request carries defaults, clamps out-of-range values and rejects unknown parameters', () => {
  const forge = valueOf(recipeRequestOf('anae.recipe.forge', {}));
  assert.deepEqual(forge.parameters, { ringSeconds: 0.7 });
  assert.deepEqual(forge.notes, []);

  const clamped = valueOf(recipeRequestOf('anae.recipe.shield', { expandSeconds: 3, sustainLevel: 0.01 }));
  assert.deepEqual(clamped.parameters, { expandSeconds: 1.2, sustainLevel: 0.02 });
  assert.equal(clamped.notes.length, 2);
  assert.match(clamped.notes[0]!, /expandSeconds 3 超出 0\.3–1\.2/);

  const unknown = recipeRequestOf('anae.recipe.forge', { tailSeconds: 1 });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.error.message, /没有参数 tailSeconds/);

  assert.equal(parseRecipeRequest({ tool: 'add-node', nodeId: 'x', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: {} }), null);
});

test('the forge recipe builds a strike and a ring on an empty canvas', async () => {
  const engine = await harness(emptyGraph());
  const built = valueOf(await buildDraftFromProposal(engine, 'recipe-test', forgeRequest({ ringSeconds: 0.9 })));
  assert.equal(built.recipe?.id, 'forge');
  assert.equal(built.recipe?.mode, 'create');
  assert.deepEqual(built.recipe?.parameters, { ringSeconds: 0.9 });
  assert.equal(built.draft.nodes.length, 6);
  assert.equal(built.draft.connections.length, 6);
  assert.deepEqual(built.draft.output, { nodeId: 'forge-mix', portId: 'audioOut' });
  const metal = built.draft.nodes.find(node => node.id === 'forge-metal');
  assert.equal(metal?.parameters.decay, 0.9);
  assert.equal(built.source.nodes.length, 0, 'the formal graph stays empty');
  assert.equal(built.source.revision, 0);
});

test('the shield recipe drives three expansion curves from one duration and keeps its own sustain', async () => {
  const engine = await harness(emptyGraph());
  const built = valueOf(await buildDraftFromProposal(engine, 'recipe-test', shieldRequest({ expandSeconds: 0.9, sustainLevel: 0.08 })));
  assert.equal(built.recipe?.mode, 'create');
  assert.equal(built.draft.nodes.length, 9);
  const rise = built.draft.nodes.find(node => node.id === 'shield-rise');
  const band = built.draft.nodes.find(node => node.id === 'shield-band');
  const riseGain = built.draft.nodes.find(node => node.id === 'shield-rise-gain');
  const brightGain = built.draft.nodes.find(node => node.id === 'shield-band-gain');
  const holdGain = built.draft.nodes.find(node => node.id === 'shield-hold-gain');
  for (const envelope of [rise?.envelopes?.frequency, band?.envelopes?.frequency, riseGain?.envelopes?.gain, brightGain?.envelopes?.gain]) {
    assert.equal(envelope?.[envelope.length - 1]?.timeSeconds, 0.9);
  }
  assert.deepEqual(holdGain?.envelopes?.gain, shieldSustain(0.08));
  assert.equal(holdGain?.envelopes?.gain?.[0]?.value, 0.08);
});

test('a follow-up with a longer expansion rewrites only the expansion curves', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', shieldRequest({ expandSeconds: 0.45, sustainLevel: 0.06 })));
  // Hand-tune and lock the sustained layer, as M4-06 does in the browser.
  const tuned = JSON.parse(JSON.stringify(created.draft)) as SoundGraph;
  const hold = tuned.nodes.find(node => node.id === 'shield-hold')!;
  (hold.parameters as Record<string, number>).frequency = 110;
  (hold as { locked?: boolean }).locked = true;
  const holdGain = tuned.nodes.find(node => node.id === 'shield-hold-gain')!;
  (holdGain as { locked?: boolean }).locked = true;
  const before = JSON.stringify(holdGain.envelopes);

  const second = await harness(tuned);
  const updated = valueOf(await buildDraftFromProposal(second, 'recipe-test', shieldRequest({ expandSeconds: 0.9, sustainLevel: 0.06 })));
  assert.equal(updated.recipe?.mode, 'update');
  assert.equal(updated.operations.length, 4);
  assert.ok(updated.operations.every(operation => operation.type === 'envelope.set'));
  const touched = updated.operations.map(operation => (operation as { nodeId: string }).nodeId).sort();
  assert.deepEqual(touched, ['shield-band', 'shield-band-gain', 'shield-rise', 'shield-rise-gain']);
  const afterHold = updated.draft.nodes.find(node => node.id === 'shield-hold-gain')!;
  assert.equal(JSON.stringify(afterHold.envelopes), before, 'the locked sustain envelope is untouched');
  assert.equal(updated.draft.nodes.find(node => node.id === 'shield-hold')?.parameters.frequency, 110);
  assert.equal(updated.draft.nodes.find(node => node.id === 'shield-hold')?.locked, true);
  assert.equal(updated.draft.nodes.find(node => node.id === 'shield-rise')?.envelopes?.frequency?.at(-1)?.timeSeconds, 0.9);
});

test('a follow-up leaves omitted recipe parameters at their saved values', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', shieldRequest({ expandSeconds: 0.45, sustainLevel: 0.09 })));
  const second = await harness(created.draft);
  const updated = valueOf(await buildDraftFromProposal(second, 'recipe-test', shieldRequest({ expandSeconds: 0.9 })));
  assert.equal(updated.operations.length, 4);
  assert.equal(updated.recipe?.parameters.sustainLevel, 0.09);
  assert.deepEqual(updated.draft.nodes.find(node => node.id === 'shield-hold-gain')?.envelopes?.gain, shieldSustain(0.09));
});

test('an editor advertises the recipes it can actually turn into a draft', async () => {
  const blank = emptyGraph();
  assert.deepEqual(recipeCatalogFor(blank).map(item => item.id), ['anae.recipe.forge', 'anae.recipe.shield', 'anae.recipe.washer']);
  const engine = await harness(blank);
  const built = valueOf(await buildDraftFromProposal(engine, 'recipe-test', forgeRequest({ ringSeconds: 0.8 })));
  // The applied forge recipe can be adjusted, and the other recipes can still
  // be appended to the same project.
  assert.deepEqual(recipeCatalogFor(built.draft).map(item => item.id), ['anae.recipe.forge', 'anae.recipe.shield', 'anae.recipe.washer']);
  // A graph whose forge-metal was replaced keeps the ids but breaks the recipe,
  // so the forge is not advertised while the others still fit.
  const different = { ...built.draft, nodes: built.draft.nodes.map(node => node.id === 'forge-metal' ? { ...node, moduleId: 'anae.gain' } : node) };
  assert.deepEqual(recipeCatalogFor(different).map(item => item.id), ['anae.recipe.shield', 'anae.recipe.washer']);
  // A project that already occupies a recipe node id cannot receive that recipe.
  const occupied = { ...blank, nodes: [{ id: 'shield-hold', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } }] };
  assert.deepEqual(recipeCatalogFor(occupied).map(item => item.id), ['anae.recipe.forge', 'anae.recipe.washer']);
  const invalid = parseRecipeRequest({ tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.forge', moduleVersion: '9.0.0' });
  assert.ok(invalid && !invalid.ok);
});

test('a locked target rejects the update through the SDK', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', shieldRequest({ expandSeconds: 0.45 })));
  const tuned = JSON.parse(JSON.stringify(created.draft)) as SoundGraph;
  (tuned.nodes.find(node => node.id === 'shield-rise')! as { locked?: boolean }).locked = true;
  const second = await harness(tuned);
  const updated = await buildDraftFromProposal(second, 'recipe-test', shieldRequest({ expandSeconds: 0.9 }));
  assert.equal(updated.ok, false);
  if (!updated.ok) assert.equal(updated.error.code, 'LOCKED_SCOPE');
});

test('the forge ring length is one parameter on the applied recipe', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', forgeRequest({ ringSeconds: 0.7 })));
  const second = await harness(created.draft);
  const updated = valueOf(await buildDraftFromProposal(second, 'recipe-test', forgeRequest({ ringSeconds: 1.0 })));
  assert.equal(updated.recipe?.mode, 'update');
  assert.deepEqual(updated.operations, [{ type: 'parameter.set', nodeId: 'forge-metal', parameterId: 'decay', value: 1 }]);
  assert.equal(updated.draft.nodes.find(node => node.id === 'forge-metal')?.parameters.decay, 1);
});

test('an unchanged recipe request reports that there is nothing to change', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', shieldRequest({ expandSeconds: 0.45 })));
  const second = await harness(created.draft);
  const again = await buildDraftFromProposal(second, 'recipe-test', shieldRequest({ expandSeconds: 0.45 }));
  assert.equal(again.ok, false);
  if (!again.ok) assert.match(again.error.message, /没有需要修改的地方/);
});

test('a recipe joins a project that already has nodes and keeps them', async () => {
  const graph = emptyGraph();
  (graph.nodes as NodeInstance[]).push({ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } });
  graph.output = { nodeId: 'osc', portId: 'audioOut' };
  const engine = await harness(graph);
  const built = valueOf(await buildDraftFromProposal(engine, 'recipe-test', forgeRequest({ ringSeconds: 0.7 })));
  assert.equal(built.recipe?.mode, 'create');
  assert.equal(built.draft.nodes.length, 7, 'the existing oscillator stays in the project');
  assert.ok(built.draft.nodes.some(node => node.id === 'osc'));
  assert.deepEqual(built.draft.output, { nodeId: 'forge-mix', portId: 'audioOut' });
  assert.match(built.summary, /保留已有 1 个节点/);
  assert.equal(built.source.nodes.length, 1, 'the formal graph is untouched');
});

test('a recipe node id that already exists is reported instead of overwritten', async () => {
  const graph = emptyGraph();
  (graph.nodes as NodeInstance[]).push({ id: 'forge-metal', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.5 } });
  graph.output = { nodeId: 'forge-metal', portId: 'audioOut' };
  const engine = await harness(graph);
  const built = await buildDraftFromProposal(engine, 'recipe-test', forgeRequest({ ringSeconds: 0.7 }));
  assert.equal(built.ok, false);
  if (!built.ok) assert.match(built.error.message, /已存在/);
});

test('a recipe request must be the only tool in the reply', async () => {
  const engine = await harness(emptyGraph());
  const mixed = {
    tools: [
      { tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.forge', moduleVersion: '0.1.0', parameters: { ringSeconds: 0.7 } },
      { tool: 'set-output', output: null },
    ],
  };
  const built = await buildDraftFromProposal(engine, 'recipe-test', mixed);
  assert.equal(built.ok, false);
  if (!built.ok) assert.match(built.error.message, /只能包含一个配方/);
});

test('detection and curve helpers agree with what the builder writes', () => {
  const expand = shieldExpansion(0.45);
  assert.equal(expand.pitch.at(-1)?.timeSeconds, 0.45);
  assert.equal(expand.brightness.at(-1)?.value, 3200);
  assert.equal(shieldSustain(0.06).at(-1)?.timeSeconds, 1.9);
});

const washerRequest = (parameters: Record<string, number>) => ({
  tools: [{ tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.washer', moduleVersion: '0.1.0', parameters }],
});

test('the washer recipe builds four layers plus a master stage in five seconds', async () => {
  const engine = await harness(emptyGraph());
  const built = valueOf(await buildDraftFromProposal(engine, 'recipe-test', washerRequest({ drumRate: 0.9, shellLevel: 0.05 })));
  assert.equal(built.recipe?.id, 'washer');
  assert.equal(built.draft.nodes.length, 16);
  assert.deepEqual(built.draft.output, { nodeId: 'washer-master', portId: 'audioOut' });
  // Four sound layers plus the shared rhythm and mix stage run as five stages.
  assert.deepEqual(built.layers?.map(layer => layer.id), ['motor', 'tumble', 'water', 'shell', 'mix']);
  assert.ok(built.layers?.every(layer => layer.ok));
  const master = built.draft.nodes.find(node => node.id === 'washer-master');
  // The master fade ends at five seconds, which is what makes the render finite;
  // the browser round measures the actual 240,000 frames.
  assert.deepEqual(master?.envelopes?.gain?.at(-1), { timeSeconds: 5, value: 0 });
});

test('asking for a faster drum moves only the rumble rate and keeps the shell', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', washerRequest({ drumRate: 0.9, shellLevel: 0.05 })));
  const second = await harness(created.draft);
  const updated = valueOf(await buildDraftFromProposal(second, 'recipe-test', washerRequest({ drumRate: 1.3 })));
  assert.equal(updated.recipe?.mode, 'update');
  assert.deepEqual(updated.operations, [{ type: 'parameter.set', nodeId: 'washer-tumble-lfo', parameterId: 'rate', value: 1.3 }]);
  assert.equal(updated.draft.nodes.find(node => node.id === 'washer-tumble-lfo')?.parameters.rate, 1.3);
  const shell = updated.draft.nodes.find(node => node.id === 'washer-shell-gain');
  const before = created.draft.nodes.find(node => node.id === 'washer-shell-gain');
  assert.deepEqual(shell?.envelopes?.gain, before?.envelopes?.gain, 'the shell layer stays as it was');
});

test('changing both washer parameters produces two operations', async () => {
  const first = await harness(emptyGraph());
  const created = valueOf(await buildDraftFromProposal(first, 'recipe-test', washerRequest({ drumRate: 0.9, shellLevel: 0.05 })));
  const second = await harness(created.draft);
  const updated = valueOf(await buildDraftFromProposal(second, 'recipe-test', washerRequest({ drumRate: 1.2, shellLevel: 0.08 })));
  assert.equal(updated.operations.length, 2);
  assert.ok(updated.operations.some(operation => operation.type === 'parameter.set' && operation.nodeId === 'washer-tumble-lfo'));
  const shell = updated.draft.nodes.find(node => node.id === 'washer-shell-gain');
  assert.equal(shell?.envelopes?.gain?.[1]?.value, 0.08);
});
