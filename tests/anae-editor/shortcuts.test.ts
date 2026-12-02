import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortcutAction, type ShortcutContext } from '../../apps/anae-editor/src/shortcuts.ts';

const context = (overrides: Partial<ShortcutContext> = {}): ShortcutContext => ({
  renameOpen: false,
  clearOpen: false,
  exportOpen: false,
  selectionSize: 2,
  hasClipboard: true,
  ...overrides,
});
const key = (value: string, overrides: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({
  key: value,
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  ...overrides,
});

test('undo and redo keep working while the export dialog is open', () => {
  const open = context({ exportOpen: true });
  assert.equal(shortcutAction(key('z'), open), 'undo');
  assert.equal(shortcutAction(key('Z'), open), 'undo');
  assert.equal(shortcutAction(key('y'), open), 'redo');
  assert.equal(shortcutAction(key('z', { shiftKey: true }), open), 'redo');
  assert.equal(shortcutAction(key('z', { ctrlKey: false, metaKey: true }), open), 'undo');
});

test('copy, paste and delete stay out of the canvas while the export dialog is open', () => {
  const open = context({ exportOpen: true });
  assert.equal(shortcutAction(key('c'), open), null);
  assert.equal(shortcutAction(key('v'), open), null);
  assert.equal(shortcutAction({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, open), null);
});

test('rename and clear confirmations block every canvas shortcut', () => {
  for (const modal of [{ renameOpen: true }, { clearOpen: true }]) {
    const blocked = context(modal);
    assert.equal(shortcutAction(key('z'), blocked), null);
    assert.equal(shortcutAction(key('y'), blocked), null);
    assert.equal(shortcutAction(key('c'), blocked), null);
    assert.equal(shortcutAction(key('v'), blocked), null);
    assert.equal(shortcutAction({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, blocked), null);
  }
});

test('canvas copy, paste and delete need a selection or clipboard', () => {
  assert.equal(shortcutAction(key('c'), context({ selectionSize: 0 })), null);
  assert.equal(shortcutAction(key('c'), context()), 'copy');
  assert.equal(shortcutAction(key('v'), context({ hasClipboard: false })), null);
  assert.equal(shortcutAction(key('v'), context()), 'paste');
  assert.equal(shortcutAction({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, context({ selectionSize: 0 })), null);
  assert.equal(shortcutAction({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, context()), 'delete');
});

test('unmodified keys other than Delete are ignored', () => {
  assert.equal(shortcutAction(key('c', { ctrlKey: false }), context()), null);
  assert.equal(shortcutAction(key('z', { ctrlKey: false }), context()), null);
  assert.equal(shortcutAction({ key: 'Escape', ctrlKey: false, metaKey: false, shiftKey: false }, context()), null);
});