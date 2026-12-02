import type { Point } from "./canvas-interaction.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rectFromPoints(first: Point, second: Point): Rect {
  return {
    x: Math.min(first.x, second.x),
    y: Math.min(first.y, second.y),
    width: Math.abs(second.x - first.x),
    height: Math.abs(second.y - first.y),
  };
}

export function rectIntersectsBox(rect: Rect, box: NodeBox): boolean {
  return box.x < rect.x + rect.width && box.x + box.width > rect.x
    && box.y < rect.y + rect.height && box.y + box.height > rect.y;
}

export function nodesInRect(rect: Rect, boxes: readonly NodeBox[]): string[] {
  if (rect.width <= 0 || rect.height <= 0) return [];
  return boxes.filter(box => rectIntersectsBox(rect, box)).map(box => box.id);
}