import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeDefinition } from '../../packages/contracts/src/index.ts';
import { groupModules, moduleDisplayFor, moduleHint, moduleIdPrefix, moduleName } from '../../apps/anae-editor/src/module-palette.ts';

const definition = (id: string): NodeDefinition => ({
  id, version: '0.1.0', description: id, inputs: [], outputs: [], parameters: [],
});

test('groups known modules by category in the configured order', () => {
  const groups = groupModules([
    definition('anae.gain'), definition('anae.mixer'), definition('anae.sine'),
    definition('anae.triangle'), definition('anae.square'), definition('anae.sawtooth'),
  ]);

  assert.deepEqual(groups.map(group => group.title), ['声源', '信号处理', '路由与混音']);
  assert.deepEqual(groups[0]!.modules.map(module => module.id), ['anae.sine', 'anae.triangle', 'anae.square', 'anae.sawtooth']);
  assert.deepEqual(groups[1]!.modules.map(module => module.id), ['anae.gain']);
  assert.deepEqual(groups[2]!.modules.map(module => module.id), ['anae.mixer']);
});

test('hides empty categories and places unknown modules in 其他', () => {
  const groups = groupModules([definition('anae.gain'), definition('custom.filter')]);

  assert.deepEqual(groups.map(group => group.title), ['信号处理', '其他']);
  assert.deepEqual(groups[1]!.modules.map(module => module.id), ['custom.filter']);
});

test('falls back to the module ID and 未分类模块 for unknown modules', () => {
  assert.deepEqual(moduleDisplayFor('custom.filter'), {
    name: 'custom.filter', hint: '未分类模块', category: '其他', idPrefix: 'node',
  });
});

test('provides names, hints and ID prefixes for the new oscillators', () => {
  assert.equal(moduleName('anae.triangle'), '三角波振荡器');
  assert.equal(moduleHint('anae.square'), '明亮，奇次谐波丰富');
  assert.equal(moduleIdPrefix('anae.sawtooth'), 'saw');
  assert.deepEqual(groupModules([]), []);
});

test('places the FM synth in sources and the modal resonator in processing', () => {
  assert.equal(moduleName('anae.fm'), 'FM 合成器');
  assert.equal(moduleDisplayFor('anae.fm').category, '声源');
  assert.equal(moduleIdPrefix('anae.fm'), 'fm');
  assert.equal(moduleName('anae.modal-resonator'), '模态共振');
  assert.equal(moduleDisplayFor('anae.modal-resonator').category, '信号处理');
  assert.equal(moduleIdPrefix('anae.modal-resonator'), 'modal');
  const groups = groupModules([definition('anae.fm'), definition('anae.modal-resonator')]);
  assert.deepEqual(groups.map(group => group.title), ['声源', '信号处理']);
});