import type { Point } from "./canvas-interaction.ts";
import type { SubgraphDefinition } from "../../../packages/soundgraph/src/index.ts";
import type { DefinitionLayouts } from "../../../packages/sdk/src/index.ts";

export type { DefinitionLayouts };

/**
 * M2-R-10a: definition-internal node layouts.
 *
 * A v4 project stores one layout map per exact definition version:
 *   definitionLayouts: Record<"definitionId@version", Record<localNodeId, {x,y}>>
 *
 * The map is session state inside the editor and is written through the public
 * SDK field `SubgraphDocument.definitionLayouts`. Version isolation is the
 * rule: saving an internally edited definition as a new version writes the new
 * version's key and never overwrites an existing version's coordinates.
 */

export type NodeLayout = Readonly<Record<string, Point>>;

export function definitionLayoutKey(reference: { readonly id: string; readonly version: string }): string {
  return `${reference.id}@${reference.version}`;
}

function isFinitePoint(value: unknown): value is Point {
  return typeof value === "object" && value !== null
    && Number.isFinite((value as { x?: unknown }).x)
    && Number.isFinite((value as { y?: unknown }).y);
}

function cloneLayout(layout: Readonly<Record<string, Point>>): Record<string, Point> {
  const clone: Record<string, Point> = {};
  for (const [nodeId, point] of Object.entries(layout)) clone[nodeId] = { x: point.x, y: point.y };
  return clone;
}

/** Read one version's layout; absent means "lay out with the deterministic grid". */
export function layoutForDefinition(
  layouts: DefinitionLayouts | undefined, reference: { readonly id: string; readonly version: string },
): NodeLayout | undefined {
  const layout = layouts?.[definitionLayoutKey(reference)];
  return layout === undefined ? undefined : cloneLayout(layout);
}

/** Copy the map and set (or replace) one version's layout. */
export function withDefinitionLayout(
  layouts: DefinitionLayouts | undefined,
  reference: { readonly id: string; readonly version: string },
  layout: Readonly<Record<string, Point>>,
): DefinitionLayouts {
  const next: Record<string, Record<string, Point>> = {};
  for (const [key, value] of Object.entries(layouts ?? {})) next[key] = cloneLayout(value);
  next[definitionLayoutKey(reference)] = cloneLayout(layout);
  return next;
}

/**
 * Write the edited canvas layout to the version that is being saved (the new
 * version), leaving every existing version key untouched.
 */
export function layoutAfterSave(
  layouts: DefinitionLayouts | undefined,
  savedReference: { readonly id: string; readonly version: string },
  layout: Readonly<Record<string, Point>>,
): DefinitionLayouts {
  return withDefinitionLayout(layouts, savedReference, layout);
}

/**
 * Keep only layouts whose definition version is still in the catalog and whose
 * local node ids still exist in that definition. Unknown/stale entries are
 * dropped so a save cannot leak orphaned layout data.
 */
export function pruneDefinitionLayouts(
  layouts: DefinitionLayouts | undefined, definitions: readonly SubgraphDefinition[],
): DefinitionLayouts {
  const result: Record<string, Record<string, Point>> = {};
  for (const [key, layout] of Object.entries(layouts ?? {})) {
    const separator = key.lastIndexOf("@");
    if (separator <= 0) continue;
    const definition = definitions.find(item => `${item.id}@${item.version}` === key);
    if (definition === undefined) continue;
    const nodeIds = new Set(definition.nodes.map(node => node.id));
    const filtered: Record<string, Point> = {};
    for (const [nodeId, point] of Object.entries(layout)) {
      if (!nodeIds.has(nodeId) || !isFinitePoint(point)) continue;
      filtered[nodeId] = { x: point.x, y: point.y };
    }
    if (Object.keys(filtered).length > 0) result[key] = filtered;
  }
  return result;
}

/**
 * Normalize a project-file value into the editor's map. Invalid points and
 * malformed keys are dropped; this keeps an opened file usable even when a
 * hand-edited map contains junk (the SDK is stricter and reports paths).
 */
export function sanitizeDefinitionLayouts(value: unknown): Record<string, Record<string, Point>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const result: Record<string, Record<string, Point>> = {};
  for (const [key, layout] of Object.entries(value as Record<string, unknown>)) {
    const separator = key.lastIndexOf("@");
    if (separator <= 0 || typeof layout !== "object" || layout === null || Array.isArray(layout)) continue;
    const points: Record<string, Point> = {};
    for (const [nodeId, point] of Object.entries(layout as Record<string, unknown>)) {
      if (nodeId.length === 0 || !isFinitePoint(point)) continue;
      points[nodeId] = { x: (point as Point).x, y: (point as Point).y };
    }
    if (Object.keys(points).length > 0) result[key] = points;
  }
  return result;
}

/** Stable comparison for tests and change detection. */
export function sameDefinitionLayouts(left: DefinitionLayouts | undefined, right: DefinitionLayouts | undefined): boolean {
  return JSON.stringify(left ?? {}) === JSON.stringify(right ?? {});
}