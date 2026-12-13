import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampZoom, connectionRemoveOperation, maxZoom, minZoom, panAt, screenToWorld, WIRE_HIT_WIDTH_PX, wireHitStrokeWidth, worldToScreen, zoomAt } from '../../apps/anae-editor/src/canvas-interaction.ts';

const viewport = { left: 250, top: 200 };

test('screen and world coordinates round trip with pan and zoom', () => {
  const view = { pan: { x: 120, y: 60 }, zoom: 1.5 };
  const world = { x: -40, y: 300 };
  const screen = worldToScreen(world, viewport, view);

  assert.deepEqual(screen, { x: 310, y: 710 });
  assert.deepEqual(screenToWorld(screen, viewport, view), world);
});

test('zooming keeps the pointer over the same world point', () => {
  const view = { pan: { x: 30, y: -20 }, zoom: 1 };
  const pointer = { x: 500, y: 400 };
  const world = screenToWorld(pointer, viewport, view);
  const next = zoomAt(view, pointer, viewport, 2);

  assert.deepEqual(world, { x: 220, y: 220 });
  assert.equal(next.zoom, 2);
  assert.deepEqual(screenToWorld(pointer, viewport, next), world);
});

test('zoom is clamped between 25 and 200 percent', () => {
  const view = { pan: { x: 0, y: 0 }, zoom: 1 };
  const pointer = { x: 500, y: 400 };

  assert.equal(clampZoom(Number.NaN), 1);
  assert.equal(clampZoom(-1), minZoom);
  assert.equal(clampZoom(5), maxZoom);
  assert.equal(zoomAt(view, pointer, viewport, 5).zoom, maxZoom);
  assert.equal(zoomAt(view, pointer, viewport, 0.01).zoom, minZoom);
});

test('panning moves the screen offset without changing world coordinates', () => {
  const view = { pan: { x: 0, y: 0 }, zoom: 1.25 };
  const world = { x: 640, y: 360 };
  const before = worldToScreen(world, viewport, view);
  const pan = panAt({ x: 0, y: 0 }, { x: 700, y: 450 }, { x: 820, y: 510 });
  const after = worldToScreen(world, viewport, { pan, zoom: view.zoom });

  assert.deepEqual(pan, { x: 120, y: 60 });
  assert.deepEqual(screenToWorld(after, viewport, { pan, zoom: view.zoom }), world);
  assert.deepEqual({ x: after.x - before.x, y: after.y - before.y }, pan);
});

test('coordinates outside the old canvas are not clamped', () => {
  const view = { pan: { x: 600, y: 400 }, zoom: 1.25 };
  const world = screenToWorld({ x: -500, y: -500 }, viewport, view);

  assert.ok(world.x < 0);
  assert.ok(world.y < 0);
  assert.deepEqual(screenToWorld(worldToScreen(world, viewport, view), viewport, view), world);
});
test('wire hit width keeps a constant screen target at any zoom', () => {
  assert.equal(wireHitStrokeWidth(1), WIRE_HIT_WIDTH_PX);
  assert.equal(wireHitStrokeWidth(0.5), WIRE_HIT_WIDTH_PX * 2);
  assert.equal(wireHitStrokeWidth(2), WIRE_HIT_WIDTH_PX / 2);
  assert.equal(wireHitStrokeWidth(0), WIRE_HIT_WIDTH_PX, 'invalid zoom falls back to 1x');
  assert.equal(wireHitStrokeWidth(Number.NaN), WIRE_HIT_WIDTH_PX);
});

test('connection removal is one public graph operation', () => {
  assert.deepEqual(connectionRemoveOperation('osc-amp'), {
    type: 'connection.remove',
    connectionId: 'osc-amp',
  });
});
