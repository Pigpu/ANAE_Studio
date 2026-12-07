import type { NodeDefinition } from "../../../packages/contracts/src/index.ts";

/**
 * M2-R-10 canvas geometry helpers.
 *
 * The port layout is the single source of truth shared by the node card
 * template and the wire endpoint calculation (`coords` in App.vue). Card rows
 * are 22 px apart with the first row's centre 80 px below the card top, so the
 * same function answers "which row is this port on" and "where does its wire
 * end".
 */

/** Distance between two port rows on a node card. */
export const PORT_ROW_HEIGHT = 22;
/** Vertical centre of the first port row for the standard card header. */
export const PORT_FIRST_ROW_CENTER = 80;
/**
 * Default top of the port block below the card's top edge. The standard card
 * header ends around 69 px, so the first port row sits at 80.
 */
export const PORT_BLOCK_TOP = 70;
/**
 * Sample-player cards carry the imported-material line, and call-node titles
 * wrap to two lines, so their header is one text line taller. Their port block
 * starts below the node-ID line instead of on top of it.
 */
export const TALL_HEADER_PORT_BLOCK_TOP = 104;

/** Port-block top for one card, from the module shape (shared by template and wires). */
export function portBlockTopFor(moduleId: string): number {
  if (moduleId === "anae.mixer") return PORT_BLOCK_TOP;
  // The sample-player card shows the material line; call cards wrap their title.
  if (moduleId === "anae.sample-player" || moduleId.startsWith("anae.subgraph.")) return TALL_HEADER_PORT_BLOCK_TOP;
  return PORT_BLOCK_TOP;
}
/** How far the first parameter block starts below the card header. */
export const PARAMETER_BASE_TOP = 46;

export type PortKind = "audio" | "control" | "event";

export interface PortLike {
  readonly id: string;
  readonly kind: PortKind;
}

export interface PortRow {
  readonly port: PortLike;
  /** Zero-based row index; the wire endpoint is PORT_FIRST_ROW_CENTER + row * PORT_ROW_HEIGHT. */
  readonly row: number;
}

export interface PortLayout {
  readonly inputs: readonly PortRow[];
  readonly outputs: readonly PortRow[];
  /** Number of occupied rows; 0 when the node has no ports at all. */
  readonly rowCount: number;
}

/**
 * Rows on a non-mixer card.
 *
 * Inputs are stacked first in definition order (audio, then control, then
 * event — the caller passes them in that order). A lone output sits on row 0
 * next to the first input row, which is the pre-M2-R-10 look for one-output
 * modules. Several outputs are stacked below all inputs so call nodes with
 * multiple outputs never put two wires on the same point.
 */
const portKindRank: Readonly<Record<PortKind, number>> = { audio: 0, control: 1, event: 2 };

export function portLayoutOf(
  inputs: readonly PortLike[],
  outputs: readonly PortLike[],
): PortLayout {
  // Array.prototype.sort is stable, so definition order is kept inside a kind.
  const ordered = [...inputs].sort((left, right) => portKindRank[left.kind] - portKindRank[right.kind]);
  const inputRows: PortRow[] = ordered.map((port, index) => ({ port, row: index }));
  const multiOutput = outputs.length > 1;
  const outputRows: PortRow[] = outputs.map((port, index) => ({
    port, row: multiOutput ? inputs.length + index : 0,
  }));
  const allRows = [...inputRows, ...outputRows];
  return {
    inputs: inputRows,
    outputs: outputRows,
    rowCount: allRows.length === 0 ? 0 : Math.max(...allRows.map(row => row.row)) + 1,
  };
}

export function portRowFor(
  layout: PortLayout, side: "in" | "out", portId: string,
): PortRow | undefined {
  return (side === "in" ? layout.inputs : layout.outputs).find(row => row.port.id === portId);
}

/** Wire endpoint Y for one port; unknown ports fall back to the first row. */
export function portRowCenter(
  layout: PortLayout, side: "in" | "out", portId: string, blockTop: number = PORT_BLOCK_TOP,
): number {
  const row = portRowFor(layout, side, portId);
  return blockTop + (PORT_FIRST_ROW_CENTER - PORT_BLOCK_TOP) + (row?.row ?? 0) * PORT_ROW_HEIGHT;
}

/** Extra vertical space the parameter block needs below the first port row. */
export function parameterOffsetFor(layout: PortLayout): number {
  return Math.max(0, layout.rowCount - 1) * PORT_ROW_HEIGHT;
}

/**
 * Card height estimate for a call node, matching the measured flow content:
 * title bar (call-node titles can wrap to two lines), the stacked port rows,
 * then the public parameter rows. Plain modules keep their historical heights
 * (155/232) plus port-row growth, so only call cards use this estimate.
 *
 * Readings from the M2-R-10 probe (evidence/m2r10/ui-session.json):
 * - imported 0.1.0 definition, 1 output row + 2 public parameters: 310 px;
 * - energy-pulse call, same shape with a shorter title: 282 px.
 */
export function callNodeCardHeight(rowCount: number, parameterCount: number): number {
  const header = 104;
  const ports = rowCount * PORT_ROW_HEIGHT;
  const parameters = Math.max(0, parameterCount) * 92;
  return Math.max(155, header + ports + parameters);
}

/** Full definition list for one card, from a module definition. */
export function definitionPortLayout(definition: Pick<NodeDefinition, "inputs" | "outputs">): PortLayout {
  return portLayoutOf(definition.inputs, definition.outputs);
}