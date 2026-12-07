// M2-R-14b regression: exact-version structure protection covers nested
// definitions, and undo invalidates old edit/command requests.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  builtinModuleDefinitions as modules, createSubgraphWorkspace,
  expandSubgraphDocument, subgraphCallNode,
} from '../../packages/sdk/src/index.ts';

const endpoint = (nodeId: string) => ({ nodeId, portId: 'audioOut' });
const tone = (id: string, frequency: number) => ({
  id, moduleId: 'anae.sine', moduleVersion: '0.1.0', parameters: { frequency },
});
const inner = {
  id: 'anae.subgraph.test-inner', version: '0.1.0', schemaVersion: '0.2.0',
  description: 'Nested guard test', inputs: [],
  outputs: [{ id: 'audioOut', kind: 'audio', source: endpoint('tone-low') }],
  nodes: [tone('tone-low', 220), tone('tone-high', 440)], connections: [], parameters: [],
} as const;
const outer = {
  ...inner, id: 'anae.subgraph.test-outer',
  outputs: [{ id: 'audioOut', kind: 'audio', source: endpoint('child') }],
  nodes: [{ id: 'child', moduleId: inner.id, moduleVersion: inner.version, parameters: {} }],
} as const;

function requireOk<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function open(direct: boolean) {
  const instance = requireOk(subgraphCallNode(direct ? inner as never : outer as never, { id: 'call', layerId: 'main' }));
  const graph: SoundGraph = {
    schemaVersion: '0.2.0', graphId: 'version-guards', revision: 0, seed: 7,
    layers: [{ id: 'main', name: 'Main', locked: false }], nodes: [instance],
    output: endpoint('call'), connections: [], timeline: [],
  };
  return requireOk(createSubgraphWorkspace({ graph, subgraphDefinitions: [inner as never, outer as never] }, { modules }));
}

function outputFrequency(workspace: ReturnType<typeof open>): number {
  const expanded = requireOk(expandSubgraphDocument({
    graph: workspace.readGraph(), subgraphDefinitions: workspace.definitions(),
  }, modules));
  const graph = ((expanded as { graph?: SoundGraph }).graph ?? expanded) as unknown as SoundGraph;
  return graph.nodes.find((node) => node.id === graph.output!.nodeId)!.parameters.frequency as number;
}

test('undone graph command IDs are rejected across both entry points', () => {
  for (const initial of ['graph', 'document']) for (const retry of ['graph', 'document']) {
    const workspace = open(false);
    const command = { schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'cross', graphId: 'version-guards', expectedRevision: 0,
      operations: [{ type: 'node.add', node: tone('extra', 440) }] };
    const edit = (cmd: typeof command, id: string) => ({ editId: id, expectedGraphRevision: cmd.expectedRevision,
      expectedDefinitionRevision: workspace.revision().definitionRevision, operations: [{ type: 'graph.apply', command: cmd }] });
    const send = (route: string, cmd: typeof command, id: string) => route === 'graph'
      ? workspace.applyGraph(cmd as never) : workspace.commit(edit(cmd, id) as never);
    assert.equal(send(initial, command, 'initial').ok, true);
    assert.equal(send(initial, command, 'initial').ok, true);
    assert.equal(workspace.undo().ok, true);
    const before = workspace.snapshot();
    const refreshed = { ...command, expectedRevision: workspace.revision().graphRevision };
    for (const candidate of [command, refreshed]) {
      assert.equal(send(retry, candidate, 'retry').ok, false);
      assert.equal(workspace.preflight(edit(candidate, 'preflight') as never).ok, false);
      assert.deepEqual(workspace.snapshot(), before);
    }
    assert.equal(send(retry, { ...refreshed, commandId: 'new' }, 'new').ok, true);
  }
});

const structuralEdit = {
  type: 'definition.edit', id: inner.id, version: inner.version,
  edits: [{ type: 'output.source.set', portId: 'audioOut', source: endpoint('tone-high') }],
} as const;
const putOperation = {
  type: 'definition.put',
  definition: { ...inner, outputs: [{ ...inner.outputs[0], source: endpoint('tone-high') }] },
} as const;
const metadataEdit = {
  type: 'definition.edit', id: inner.id, version: inner.version,
  edits: [{ type: 'description.set', description: 'Presentation-only' }],
} as const;

test('nested and direct references reject in-place structural edits atomically', () => {
  for (const direct of [true, false]) {
    for (const operation of [structuralEdit, putOperation] as const) {
      const workspace = open(direct);
      const beforeRevision = workspace.revision();
      const before = outputFrequency(workspace);
      const result = workspace.commit({
        editId: `${operation.type}-${direct}`, expectedGraphRevision: 0, expectedDefinitionRevision: 0,
        operations: [operation as never],
      });
      assert.equal(result.ok, false, JSON.stringify(result));
      if (!result.ok) assert.equal(result.error.code, 'LOCKED_SCOPE');
      assert.deepEqual(workspace.revision(), beforeRevision);
      assert.equal(outputFrequency(workspace), before);
      assert.equal(workspace.readGraph().nodes[0]!.moduleVersion, '0.1.0');
    }
  }
});

test('presentation metadata stays editable and a new version plus explicit call upgrade is allowed', () => {
  const workspace = open(false);
  const renamed = workspace.commit({
    editId: 'metadata', expectedGraphRevision: 0, expectedDefinitionRevision: 0, operations: [metadataEdit as never],
  });
  assert.equal(renamed.ok, true);
  const innerV2 = { ...inner, version: '0.2.0', outputs: [{ ...inner.outputs[0], source: endpoint('tone-high') }] };
  const outerV2 = {
    ...outer, version: '0.2.0',
    nodes: [{ id: 'child', moduleId: inner.id, moduleVersion: '0.2.0', parameters: {} }],
    outputs: [{ ...outer.outputs[0], source: endpoint('child') }],
  };
  const upgrade = workspace.commit({
    editId: 'explicit-upgrade', expectedGraphRevision: 0, expectedDefinitionRevision: 1,
    operations: [
      { type: 'definition.put', definition: innerV2 as never },
      { type: 'definition.put', definition: outerV2 as never },
      { type: 'call.upgrade', callNodeIds: ['call'], to: { id: outer.id, version: '0.2.0' } },
    ],
  });
  assert.equal(upgrade.ok, true, JSON.stringify(upgrade));
  assert.equal(workspace.readGraph().nodes[0]!.moduleVersion, '0.2.0');
  assert.equal(outputFrequency(workspace), 440);
});

test('undo advances revisions and invalidates old definition and graph requests', () => {
  const workspace = open(false);
  const rename = { editId: 'rename', expectedGraphRevision: 0, expectedDefinitionRevision: 0, operations: [metadataEdit as never] };
  const first = workspace.commit(rename as never);
  assert.equal(first.ok, true);
  assert.equal((workspace.commit(rename as never) as { value: { replayed: boolean } }).value.replayed, true);
  const stale = workspace.commit({ ...rename, editId: 'stale' } as never);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, 'REVISION_CONFLICT');
  const undone = workspace.undo();
  assert.equal(undone.ok, true);
  const revision = workspace.revision();
  assert.ok(revision.graphRevision >= 1 && revision.definitionRevision >= 2);
  const replayAfterUndo = workspace.commit(rename as never);
  assert.equal(replayAfterUndo.ok, false);
  const staleAfterUndo = workspace.commit({ ...rename, editId: 'stale-2' } as never);
  assert.equal(staleAfterUndo.ok, false);
  assert.equal(workspace.commit({
    editId: 'fresh', expectedGraphRevision: revision.graphRevision,
    expectedDefinitionRevision: revision.definitionRevision, operations: [metadataEdit as never],
  }).ok, true);

  const graphWorkspace = open(false);
  const command = {
    schemaVersion: '0.2.0' as const, type: 'graph.apply' as const, commandId: 'graph-cmd', graphId: 'version-guards',
    expectedRevision: 0,
    operations: [{ type: 'node.add' as const, node: tone('extra', 550) }],
  };
  const applied = graphWorkspace.applyGraph(command as never);
  assert.equal(applied.ok, true);
  assert.equal(graphWorkspace.applyGraph(command as never).ok, true);
  assert.equal(graphWorkspace.undo().ok, true);
  const replayAfterUndoGraph = graphWorkspace.applyGraph(command as never);
  assert.equal(replayAfterUndoGraph.ok, false);
  assert.equal(graphWorkspace.applyGraph({
    ...command, commandId: 'graph-cmd-fresh', expectedRevision: graphWorkspace.revision().graphRevision,
  } as never).ok, true);
});

test('a failing graph.apply in a definition edit leaves the whole document unchanged', () => {
  const workspace = open(false);
  const before = workspace.readDocument();
  const failed = workspace.commit({
    editId: 'atomic-failure', expectedGraphRevision: 0, expectedDefinitionRevision: 0,
    operations: [
      { type: 'definition.put', definition: { ...inner, version: '0.2.0' } as never },
      {
        type: 'graph.apply',
        command: {
          schemaVersion: '0.2.0', type: 'graph.apply', commandId: 'bad', graphId: 'version-guards',
          expectedRevision: 0, operations: [{ type: 'node.remove', nodeId: 'missing-node' }],
        },
      } as never,
    ],
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(workspace.readDocument(), before);
  assert.deepEqual(workspace.revision(), { graphId: 'version-guards', graphRevision: 0, definitionRevision: 0 });
});
