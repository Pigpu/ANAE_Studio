import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nodesInRect, rectFromPoints, rectIntersectsBox } from '../../apps/anae-editor/src/selection.ts';

const box = (id: string, x: number, y: number, width = 220, height = 155) => ({ id, x, y, width, height });

test('a marquee normalized from two corners has positive width and height', () => {
  assert.deepEqual(rectFromPoints({ x: 100, y: 120 }, { x: 40, y: 60 }), { x: 40, y: 60, width: 60, height: 60 });
  assert.deepEqual(rectFromPoints({ x: 10, y: 20 }, { x: 30, y: 40 }), { x: 10, y: 20, width: 20, height: 20 });
});

test('a node is selected when its card overlaps the marquee', () => {
  const rect = { x: 100, y: 100, width: 400, height: 200 };
  assert.deepEqual(nodesInRect(rect, [
    box('inside', 150, 120),
    box('partial-left', 20, 120),
    box('partial-bottom', 300, 250),
    box('outside', 600, 400),
    box('touching-left', -120, 120),
  ]), ['inside', 'partial-left', 'partial-bottom']);
});

test('an empty marquee or a node outside its bounds selects nothing', () => {
  assert.deepEqual(nodesInRect({ x: 50, y: 50, width: 0, height: 0 }, [box('node', 0, 0)]), []);
  assert.equal(rectIntersectsBox({ x: 0, y: 0, width: 10, height: 10 }, box('node', 0, 0)), true);
  assert.equal(rectIntersectsBox({ x: 0, y: -10, width: 10, height: 10 }, box('node', 0, 0)), false);
});