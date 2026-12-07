import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SubgraphDefinition } from '../../packages/soundgraph/src/index.ts';
import {
  definitionLayoutKey, layoutAfterSave, layoutForDefinition, pruneDefinitionLayouts, sameDefinitionLayouts,
  sanitizeDefinitionLayouts, withDefinitionLayout,
} from '../../apps/anae-editor/src/definition-layouts.ts';

const definition = (id: string, version: string, nodeIds: string[]): SubgraphDefinition => ({
  schemaVersion: '0.2.0',
  id,
  version,
  description: `${id}@${version}`,
  inputs: [],
  outputs: [{ id: 'audioOut', kind: 'audio', source: { nodeId: nodeIds[0]!, portId: 'audioOut' } }],
  parameters: [],
  nodes: nodeIds.map(nodeId => ({ id: nodeId, moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } })),
  connections: [],
} as unknown as SubgraphDefinition);

test('layoutForDefinition reads one version and returns a detached copy', () => {
  const layouts = { 'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 } } };
  const layout = layoutForDefinition(layouts, { id: 'anae.subgraph.a', version: '0.1.0' });
  assert.deepEqual(layout, { sine: { x: 220, y: 60 } });
  assert.equal(layoutForDefinition(layouts, { id: 'anae.subgraph.a', version: '0.1.1' }), undefined);
  (layout as Record<string, { x: number; y: number }>).sine = { x: 0, y: 0 };
  assert.deepEqual(layouts['anae.subgraph.a@0.1.0'], { sine: { x: 220, y: 60 } });
});

test('withDefinitionLayout writes one version and keeps other versions untouched', () => {
  const original = {
    'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 } },
    'anae.subgraph.a@0.1.1': { sine: { x: 300, y: 80 } },
  };
  const next = withDefinitionLayout(original, { id: 'anae.subgraph.a', version: '0.1.2' }, { sine: { x: 341, y: 147 } });
  assert.deepEqual(next['anae.subgraph.a@0.1.0'], original['anae.subgraph.a@0.1.0']);
  assert.deepEqual(next['anae.subgraph.a@0.1.1'], original['anae.subgraph.a@0.1.1']);
  assert.deepEqual(next['anae.subgraph.a@0.1.2'], { sine: { x: 341, y: 147 } });
  assert.deepEqual(original['anae.subgraph.a@0.1.0'], { sine: { x: 220, y: 60 } });
  assert.equal(definitionLayoutKey({ id: 'anae.subgraph.a', version: '0.1.2' }), 'anae.subgraph.a@0.1.2');
});

test('layoutAfterSave is version-isolated: the edited source version is not overwritten', () => {
  const layouts = { 'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 } } };
  const saved = layoutAfterSave(layouts, { id: 'anae.subgraph.a', version: '0.1.1' }, { sine: { x: 341, y: 147 } });
  assert.deepEqual(saved['anae.subgraph.a@0.1.0'], { sine: { x: 220, y: 60 } });
  assert.deepEqual(saved['anae.subgraph.a@0.1.1'], { sine: { x: 341, y: 147 } });
});

test('pruneDefinitionLayouts drops stale versions, stale nodes and invalid points', () => {
  const definitions = [definition('anae.subgraph.a', '0.1.0', ['sine', 'gain'])];
  const pruned = pruneDefinitionLayouts({
    'anae.subgraph.a@0.1.0': {
      sine: { x: 220, y: 60 } as never,
      removedNode: { x: 1, y: 2 },
      broken: { x: Number.NaN, y: 0 } as never,
    },
    'anae.subgraph.a@0.9.9': { sine: { x: 5, y: 6 } },
    'anae.subgraph.gone@0.1.0': { sine: { x: 7, y: 8 } },
  }, definitions);
  assert.deepEqual(pruned, { 'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 } } });
});

test('sanitizeDefinitionLayouts keeps valid entries and ignores malformed ones', () => {
  const sanitized = sanitizeDefinitionLayouts({
    'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 }, bad: { x: 'nope', y: 1 }, broken: [] },
    'not-a-key': { sine: { x: 1, y: 2 } },
    'anae.subgraph.b@0.1.0': [],
  });
  assert.deepEqual(sanitized, { 'anae.subgraph.a@0.1.0': { sine: { x: 220, y: 60 } } });
  assert.deepEqual(sanitizeDefinitionLayouts(undefined), {});
  assert.deepEqual(sanitizeDefinitionLayouts([1, 2]), {});
});

test('sameDefinitionLayouts compares maps deterministically', () => {
  assert.equal(sameDefinitionLayouts(undefined, {}), true);
  assert.equal(sameDefinitionLayouts({ 'a@0.1.0': { n: { x: 1, y: 2 } } }, { 'a@0.1.0': { n: { x: 1, y: 2 } } }), true);
  assert.equal(sameDefinitionLayouts({ 'a@0.1.0': { n: { x: 1, y: 2 } } }, { 'a@0.1.0': { n: { x: 2, y: 2 } } }), false);
});