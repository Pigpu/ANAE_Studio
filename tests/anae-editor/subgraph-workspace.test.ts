import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition, PortDefinition } from '../../packages/contracts/src/index.ts';
import {
  callNodeCardHeight, definitionPortLayout, PARAMETER_BASE_TOP, parameterOffsetFor, portBlockTopFor, portLayoutOf,
  portRowCenter, portRowFor, PORT_BLOCK_TOP, PORT_FIRST_ROW_CENTER, PORT_ROW_HEIGHT, TALL_HEADER_PORT_BLOCK_TOP,
} from '../../apps/anae-editor/src/subgraph-workspace.ts';

const port = (id: string, kind: PortDefinition['kind']): PortDefinition => ({ id, kind });

/** shape of the editor's ana.e.gain definition: audio input plus a control input */
const gainPorts = {
  inputs: [port('audioIn', 'audio'), port('modulationIn', 'control')],
  outputs: [port('audioOut', 'audio')],
};

const gatePorts = {
  inputs: [port('audioIn', 'audio'), port('open', 'event'), port('close', 'event')],
  outputs: [port('audioOut', 'audio')],
};

const samplePlayer020Ports = {
  inputs: [port('start', 'event'), port('stop', 'event')],
  outputs: [port('audioOut', 'audio')],
};

/** A call node with several external ports: two audio inputs, two audio outputs. */
const callPorts = {
  inputs: [port('audioIn', 'audio'), port('audioIn2', 'audio')],
  outputs: [port('audioOut', 'audio'), port('audioOut2', 'audio')],
};

test('a lone output shares row 0 with the first input row', () => {
  assert.equal(PORT_FIRST_ROW_CENTER, 80);
  assert.equal(PORT_ROW_HEIGHT, 22);
  assert.equal(PARAMETER_BASE_TOP, 46);

  const gain = portLayoutOf(gainPorts.inputs, gainPorts.outputs);
  assert.deepEqual(gain.inputs.map(row => [row.port.id, row.row]), [['audioIn', 0], ['modulationIn', 1]]);
  assert.deepEqual(gain.outputs.map(row => [row.port.id, row.row]), [['audioOut', 0]]);
  assert.equal(gain.rowCount, 2);
});

test('control and event inputs stack on their own rows below audio inputs', () => {
  const gate = portLayoutOf(gatePorts.inputs, gatePorts.outputs);
  assert.deepEqual(gate.inputs.map(row => [row.port.id, row.row]), [['audioIn', 0], ['open', 1], ['close', 2]]);
  assert.equal(gate.rowCount, 3);

  const player = portLayoutOf(samplePlayer020Ports.inputs, samplePlayer020Ports.outputs);
  assert.deepEqual(player.inputs.map(row => [row.port.id, row.row]), [['start', 0], ['stop', 1]]);
  assert.equal(player.rowCount, 2);
});

test('input kinds are grouped audio, control, event regardless of definition order', () => {
  const mixed = portLayoutOf(
    [port('start', 'event'), port('audioIn', 'audio'), port('modulationIn', 'control'), port('stop', 'event')],
    [],
  );
  assert.deepEqual(mixed.inputs.map(row => row.port.id), ['audioIn', 'modulationIn', 'start', 'stop']);
  assert.deepEqual(mixed.inputs.map(row => row.row), [0, 1, 2, 3]);
});

test('multiple call outputs stack below the input rows instead of overlapping', () => {
  const call = portLayoutOf(callPorts.inputs, callPorts.outputs);
  assert.deepEqual(call.outputs.map(row => [row.port.id, row.row]), [['audioOut', 2], ['audioOut2', 3]]);
  assert.equal(call.rowCount, 4);
  assert.equal(portRowCenter(call, 'in', 'audioIn'), 80);
  assert.equal(portRowCenter(call, 'in', 'audioIn2'), 102);
  assert.equal(portRowCenter(call, 'out', 'audioOut'), 124);
  assert.equal(portRowCenter(call, 'out', 'audioOut2'), 146);
});

test('port row lookup falls back to the first row for unknown ports', () => {
  const layout = portLayoutOf(callPorts.inputs, callPorts.outputs);
  assert.equal(portRowFor(layout, 'in', 'audioIn2')?.row, 1);
  assert.equal(portRowFor(layout, 'in', 'missing'), undefined);
  assert.equal(portRowCenter(layout, 'out', 'missing'), PORT_FIRST_ROW_CENTER);
  assert.equal(portLayoutOf([], []).rowCount, 0);
});

test('tall-header cards move their first port row below the material or title line', () => {
  assert.equal(portBlockTopFor('anae.gain'), PORT_BLOCK_TOP);
  assert.equal(portBlockTopFor('anae.mixer'), PORT_BLOCK_TOP);
  assert.equal(portBlockTopFor('anae.sample-player'), TALL_HEADER_PORT_BLOCK_TOP);
  assert.equal(portBlockTopFor('anae.subgraph.user-abc'), TALL_HEADER_PORT_BLOCK_TOP);

  const player = portLayoutOf(samplePlayer020Ports.inputs, samplePlayer020Ports.outputs);
  assert.equal(portRowCenter(player, 'in', 'start'), 80);
  assert.equal(portRowCenter(player, 'in', 'start', TALL_HEADER_PORT_BLOCK_TOP), 114);
  assert.equal(portRowCenter(player, 'in', 'stop', TALL_HEADER_PORT_BLOCK_TOP), 136);
  assert.equal(portRowCenter(player, 'out', 'audioOut', TALL_HEADER_PORT_BLOCK_TOP), 114);
});

test('parameters move below the last occupied port row', () => {
  assert.equal(parameterOffsetFor(portLayoutOf([], [])), 0);
  assert.equal(parameterOffsetFor(portLayoutOf(gainPorts.inputs, gainPorts.outputs)), 22);
  assert.equal(parameterOffsetFor(portLayoutOf(gatePorts.inputs, gatePorts.outputs)), 44);
  assert.equal(parameterOffsetFor(portLayoutOf(callPorts.inputs, callPorts.outputs)), 66);
});

test('call card height grows with port rows and public parameters', () => {
  const oneRowTwoParameters = callNodeCardHeight(1, 2);
  const twoRowsTwoParameters = callNodeCardHeight(2, 2);
  const fourRowsThreeParameters = callNodeCardHeight(4, 3);
  assert.ok(oneRowTwoParameters >= 155);
  assert.ok(twoRowsTwoParameters > oneRowTwoParameters);
  assert.ok(fourRowsThreeParameters > twoRowsTwoParameters);
  // Calibrated against the browser reading for a one-row, two-parameter call
  // card in the M2-R-10 Phase 0 probe (310 px).
  assert.ok(oneRowTwoParameters >= 300, `expected >= 300, got ${oneRowTwoParameters}`);
  assert.equal(callNodeCardHeight(1, 0), callNodeCardHeight(1, 0));
});

test('definitionPortLayout reads the definition port lists', () => {
  const definition: Pick<NodeDefinition, 'inputs' | 'outputs'> = callPorts;
  const layout = definitionPortLayout(definition);
  assert.equal(layout.inputs.length, 2);
  assert.equal(layout.outputs.length, 2);
  assert.equal(layout.rowCount, 4);
});