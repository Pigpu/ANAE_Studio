export interface Point { x: number; y: number }

export interface ViewportOrigin {
  left: number;
  top: number;
}

export interface ViewState {
  pan: Point;
  zoom: number;
}

export const minZoom = 0.25;
export const maxZoom = 2;

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(maxZoom, Math.max(minZoom, value));
}

export function panAt(origin: Point, start: Point, current: Point): Point {
  return { x: origin.x + current.x - start.x, y: origin.y + current.y - start.y };
}

export function screenToWorld(client: Point, viewport: ViewportOrigin, view: ViewState): Point {
  return {
    x: (client.x - viewport.left - view.pan.x) / view.zoom,
    y: (client.y - viewport.top - view.pan.y) / view.zoom,
  };
}

export function worldToScreen(world: Point, viewport: ViewportOrigin, view: ViewState): Point {
  return {
    x: viewport.left + view.pan.x + world.x * view.zoom,
    y: viewport.top + view.pan.y + world.y * view.zoom,
  };
}

export function zoomAt(view: ViewState, client: Point, viewport: ViewportOrigin, nextZoom: number): ViewState {
  const zoom = clampZoom(nextZoom);
  const localX = client.x - viewport.left;
  const localY = client.y - viewport.top;
  const world = screenToWorld(client, viewport, view);
  return {
    zoom,
    pan: { x: localX - world.x * zoom, y: localY - world.y * zoom },
  };
}