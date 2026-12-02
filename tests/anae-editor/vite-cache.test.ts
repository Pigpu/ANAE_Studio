import assert from 'node:assert/strict';
import { test } from 'node:test';
import editorConfig from '../../vite.anae-editor.config.ts';
import clapConfig from '../../benchmarks/clap/vite.config.ts';

test('the editor and CLAP use separate Vite dependency caches', () => {
  const editorCache = editorConfig.cacheDir;
  const clapCache = clapConfig.cacheDir;
  assert.equal(typeof editorCache, 'string');
  assert.equal(typeof clapCache, 'string');
  assert.notEqual(editorCache, clapCache);
  assert.match(editorCache!, /\.vite-editor$/);
  assert.match(clapCache!, /\.vite-clap$/);
  assert.notEqual(editorConfig.root, clapConfig.root);
});