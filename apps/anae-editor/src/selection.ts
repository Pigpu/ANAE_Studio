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

/** Lay out new cards in reading order without moving existing cards. */
export function placeNodeCards(
  cards: readonly Pick<NodeBox, "id" | "height">[], existing: readonly NodeBox[],
  area: Pick<Rect, "x" | "y" | "width">,
): Record<string, Point> {
  const width = 220;
  const gap = 40;
  const columns = Math.max(1, Math.floor((area.width + gap) / (width + gap)));
  const rowHeight = Math.max(155, ...cards.map(card => card.height)) + gap;
  const occupied = [...existing];
  const positions: Record<string, Point> = Object.create(null);
  let slot = 0;
  for (const card of cards) {
    for (;;) {
      const x = area.x + (slot % columns) * (width + gap);
      const y = area.y + Math.floor(slot / columns) * rowHeight;
      slot += 1;
      const candidate = { id: card.id, x, y, width, height: card.height };
      if (occupied.some(box => rectIntersectsBox({ x: x - gap / 2, y: y - gap / 2, width: width + gap, height: card.height + gap }, box))) continue;
      positions[card.id] = { x, y };
      occupied.push(candidate);
      break;
    }
  }
  return positions;
}
