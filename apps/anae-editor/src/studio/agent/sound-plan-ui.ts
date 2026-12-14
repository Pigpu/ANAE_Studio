/**
 * Studio-side readers for the M3-04 SoundPlan contract.
 *
 * The public contract types live in `packages/anae-api-client/src/sound-plan.ts`
 * (re-exported from the package entry); this module only adapts the two shapes
 * the panel actually receives:
 *
 * - `plan.mapping` events carry `checkedAt` / `graphRevision` / `summary` /
 *   `layers` / `controls`, but not the full `shared` / `unmappedNodeIds` /
 *   `draftId` triple that `draft.created` carries. A mapping *view* keeps
 *   exactly the fields that really arrived instead of inventing the rest.
 * - history and restored plans are typed as the full contract, but a saved
 *   bundle may be older; every reader returns `null` instead of throwing so an
 *   old draft simply renders no plan card.
 *
 * Nothing here is a security boundary: the Python host validator remains the
 * authority about what a plan may contain.
 */

import type {
  SoundPlan,
  SoundPlanConstraintBuckets,
  SoundPlanControlMapping,
  SoundPlanLayerMapping,
  SoundPlanMapping,
  SoundPlanMappingSummary,
} from "../../../../../packages/anae-api-client/src/index.ts";

type SoundPlanMappingControlEntry = SoundPlanMapping["controls"][number];

/**
 * A mapping as far as the Studio has really received it.
 *
 * `plan.mapping` is emitted before `draft.created` and omits the fields that
 * need the finished draft (`shared`, `unmappedNodeIds`, `draftId`); a full
 * `SoundPlanMapping` is assignable to this view.
 */
export type SoundPlanMappingView = Pick<
  SoundPlanMapping,
  "layers" | "controls" | "summary"
> & Partial<Pick<SoundPlanMapping, "checkedAt" | "graphRevision" | "draftId"
  | "shared" | "unmappedNodeIds">>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Read a mapping from a `plan.mapping` payload or from `payload.mapping` of a
 * `draft.created` event. Returns `null` when the value cannot be rendered.
 */
export function soundPlanMappingView(value: unknown): SoundPlanMappingView | null {
  if (!isRecord(value)) return null;
  const layers = value["layers"];
  const controls = value["controls"];
  const summary = value["summary"];
  if (!Array.isArray(layers) || !Array.isArray(controls) || !isRecord(summary)) {
    return null;
  }
  const checkedAt = value["checkedAt"];
  const graphRevision = finiteNumberOrNull(value["graphRevision"]);
  const draftId = typeof value["draftId"] === "string" ? value["draftId"] : null;
  const shared = isRecord(value["shared"]) ? value["shared"] : undefined;
  const unmappedNodeIds = Array.isArray(value["unmappedNodeIds"])
    ? value["unmappedNodeIds"].filter((item): item is string => typeof item === "string")
    : undefined;
  return {
    layers: layers as readonly SoundPlanLayerMapping[],
    controls: controls as readonly SoundPlanMappingControlEntry[],
    summary: summary as unknown as SoundPlanMappingSummary,
    checkedAt: typeof checkedAt === "string" ? checkedAt : null,
    graphRevision,
    draftId,
    ...(shared === undefined ? {} : { shared: shared as unknown as SoundPlanMapping["shared"] }),
    ...(unmappedNodeIds === undefined ? {} : { unmappedNodeIds }),
  };
}

/**
 * One honest line for a mapping summary. The host counts how many planned
 * layers really exist in the candidate graph; no mapping means no line.
 */
export function mappingSummaryLine(summary: unknown): string | null {
  if (!isRecord(summary)) return null;
  const count = (key: string): number => Math.max(0, Math.round(finiteNumberOrNull(summary[key]) ?? 0));
  const implemented = count("implemented");
  const partial = count("partial");
  const missing = count("missing");
  const unsupported = count("unsupported");
  const total = finiteNumberOrNull(summary["total"])
    ?? implemented + partial + missing + unsupported;
  if (total <= 0) return null;
  if (partial + missing + unsupported === 0) {
    return `${implemented}/${total} layers implemented`;
  }
  const parts: string[] = [];
  if (partial > 0) parts.push(`${partial} partial`);
  if (missing > 0) parts.push(`${missing} missing`);
  if (unsupported > 0) parts.push(`${unsupported} unsupported`);
  return parts.join(", ");
}

/** Defensive read of the two constraint buckets (a saved bundle may be older). */
export function planConstraintLists(plan: SoundPlan): SoundPlanConstraintBuckets {
  const constraints: unknown = plan.constraints;
  if (!isRecord(constraints)) return { hard: [], soft: [] };
  const list = (value: unknown): readonly string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string" && item !== "")
      : [];
  return { hard: list(constraints["hard"]), soft: list(constraints["soft"]) };
}

/** Look up the mapping entry of one planned control (if a mapping exists). */
export function planMappingControl(
  mapping: SoundPlanMappingView | null | undefined,
  controlId: string,
): SoundPlanMappingControlEntry | null {
  if (mapping === null || mapping === undefined) return null;
  const controls: readonly SoundPlanControlMapping[] = mapping.controls;
  return controls.find((entry) => entry.controlId === controlId) ?? null;
}
