/**
 * Clamped layout sizing math for ANAE Studio's resizable Left, Right, and Bottom docks.
 *
 * Each dock starts at its default (maximum) size and can be shrunk down to the confirmed
 * minimum bounds (matching the reference red-box sizes) — never smaller than minimum,
 * and never larger than default.
 */

export const LEFT_DOCK_MIN_WIDTH = 204;
export const LEFT_DOCK_DEFAULT_WIDTH = 248;
export const LEFT_DOCK_MAX_WIDTH = LEFT_DOCK_DEFAULT_WIDTH;

export const RIGHT_DOCK_MIN_WIDTH = 272;
export const RIGHT_DOCK_DEFAULT_WIDTH = 316;
export const RIGHT_DOCK_MAX_WIDTH = RIGHT_DOCK_DEFAULT_WIDTH;

export const BOTTOM_DOCK_MIN_HEIGHT = 112;
export const BOTTOM_DOCK_DEFAULT_HEIGHT = 190;
export const BOTTOM_DOCK_MAX_HEIGHT = BOTTOM_DOCK_DEFAULT_HEIGHT;

export const CENTER_STAGE_MIN_WIDTH = 340;
export const MAIN_WORKBENCH_MIN_HEIGHT = 260;

export interface DockLayoutSizes {
  readonly leftWidth: number;
  readonly rightWidth: number;
  readonly bottomHeight: number;
}

export function defaultDockLayoutSizes(): DockLayoutSizes {
  return {
    leftWidth: LEFT_DOCK_DEFAULT_WIDTH,
    rightWidth: RIGHT_DOCK_DEFAULT_WIDTH,
    bottomHeight: BOTTOM_DOCK_DEFAULT_HEIGHT,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return max;
  return Math.max(min, Math.min(Math.max(min, max), Math.round(value)));
}

export function clampLeftDockWidth(
  candidate: number,
  viewportWidth: number,
  currentRightWidth: number,
): number {
  const maxByViewport = viewportWidth - currentRightWidth - CENTER_STAGE_MIN_WIDTH;
  const effectiveMax = Math.min(LEFT_DOCK_MAX_WIDTH, Math.max(LEFT_DOCK_MIN_WIDTH, maxByViewport));
  return clamp(candidate, LEFT_DOCK_MIN_WIDTH, effectiveMax);
}

export function clampRightDockWidth(
  candidate: number,
  viewportWidth: number,
  currentLeftWidth: number,
): number {
  const maxByViewport = viewportWidth - currentLeftWidth - CENTER_STAGE_MIN_WIDTH;
  const effectiveMax = Math.min(RIGHT_DOCK_MAX_WIDTH, Math.max(RIGHT_DOCK_MIN_WIDTH, maxByViewport));
  return clamp(candidate, RIGHT_DOCK_MIN_WIDTH, effectiveMax);
}

export function clampBottomDockHeight(candidate: number, viewportHeight: number): number {
  const maxByViewport = viewportHeight - 82 - MAIN_WORKBENCH_MIN_HEIGHT;
  const effectiveMax = Math.min(BOTTOM_DOCK_MAX_HEIGHT, Math.max(BOTTOM_DOCK_MIN_HEIGHT, maxByViewport));
  return clamp(candidate, BOTTOM_DOCK_MIN_HEIGHT, effectiveMax);
}

export function clampAllDockSizes(
  sizes: Partial<DockLayoutSizes>,
  viewportWidth: number,
  viewportHeight: number,
): DockLayoutSizes {
  const defaults = defaultDockLayoutSizes();
  const leftWidth = clampLeftDockWidth(
    sizes.leftWidth ?? defaults.leftWidth,
    viewportWidth,
    sizes.rightWidth ?? defaults.rightWidth,
  );
  const rightWidth = clampRightDockWidth(sizes.rightWidth ?? defaults.rightWidth, viewportWidth, leftWidth);
  const bottomHeight = clampBottomDockHeight(sizes.bottomHeight ?? defaults.bottomHeight, viewportHeight);
  return { leftWidth, rightWidth, bottomHeight };
}
