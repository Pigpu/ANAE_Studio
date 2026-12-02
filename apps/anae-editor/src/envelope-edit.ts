import type { Envelope, EnvelopePoint } from "../../../packages/contracts/src/index.ts";

/**
 * Geometry and editing rules for the single-segment gain envelope drawn on a
 * gain card. The canvas draws a fixed time axis so dragging stays predictable,
 * and every rule here is pure so it can be tested without a browser.
 */

export const envelopeMinimumSeconds = 0.02;
export const envelopeMaximumSeconds = 2;
export const envelopeDefaultSeconds = 0.25;
export const envelopeKeyboardStepSeconds = 0.01;

/** The plotted width covers the whole export range, at ten milliseconds per pixel on a 200 px strip. */
export const envelopeAxisSeconds = envelopeMaximumSeconds;

export function clampEnvelopeSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return envelopeDefaultSeconds;
  return Math.min(envelopeMaximumSeconds, Math.max(envelopeMinimumSeconds, Math.round(seconds * 1000) / 1000));
}

/** A short sound: hold the node's gain at zero seconds, then fall to silence. */
export function createGainEnvelope(level: number, seconds = envelopeDefaultSeconds): Envelope {
  const start = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0.5;
  const end = clampEnvelopeSeconds(seconds);
  return [{ timeSeconds: 0, value: start }, { timeSeconds: end, value: 0 }];
}

/**
 * Index of the point where the sound becomes silent for good. Trailing zero
 * points form one silent run, so the handle belongs on its first point, not on
 * the last point of the curve.
 */
export function envelopeSilenceIndex(points: readonly EnvelopePoint[] | undefined): number | null {
  if (points === undefined || points.length === 0) return null;
  let index = points.length - 1;
  if (points[index]!.value !== 0) return null;
  while (index > 0 && points[index - 1]!.value === 0) index -= 1;
  return index;
}

/**
 * The time at which the envelope reaches silence, or null when it never does.
 * A zero gain with an all-zero curve is silent from the start, which matches how
 * the renderer reads the same envelope.
 */
export function envelopeSilenceSeconds(points: readonly EnvelopePoint[] | undefined, level?: number): number | null {
  if (points === undefined || points.length === 0) return null;
  if (level === 0 && points.every(point => point.value === 0)) return 0;
  const index = envelopeSilenceIndex(points);
  return index === null ? null : points[index]!.timeSeconds;
}

/**
 * Move the silence point along the time axis. Points inside the audible region
 * are kept; the trailing zero points after the silence point are dropped, so the
 * stored times stay strictly increasing.
 */
export function moveEnvelopeEnd(points: readonly EnvelopePoint[] | undefined, seconds: number): Envelope {
  const end = clampEnvelopeSeconds(seconds);
  if (points === undefined || points.length === 0) return createGainEnvelope(0.5, end);
  const index = envelopeSilenceIndex(points) ?? points.length - 1;
  const head: EnvelopePoint[] = points.slice(0, index).map(point => ({ timeSeconds: point.timeSeconds, value: point.value }));
  const target = points[index]!;
  // The moved point must stay strictly after the one before it.
  const previous = head.length > 0 ? head[head.length - 1]!.timeSeconds : -1;
  const time = Math.min(envelopeMaximumSeconds, Math.max(end, Math.round((previous + 0.001) * 1000) / 1000));
  return asEnvelope([...head, { timeSeconds: time, value: target.value }]);
}

function asEnvelope(points: EnvelopePoint[]): Envelope {
  const [first, ...rest] = points;
  if (first === undefined) throw new Error("An envelope needs at least one point.");
  return [first, ...rest];
}

/** Fraction of the axis covered by a time, clamped to 0–1. */
export function envelopeRatio(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.min(1, Math.max(0, seconds / envelopeAxisSeconds));
}

/** Time at a horizontal fraction of the strip. */
export function envelopeSecondsAtRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return envelopeDefaultSeconds;
  return clampEnvelopeSeconds(Math.min(1, Math.max(0, ratio)) * envelopeAxisSeconds);
}

/** X position in strip coordinates for a time. */
export function envelopeX(seconds: number, width: number): number {
  return envelopeRatio(seconds) * width;
}

/** Y position in strip coordinates for a parameter value inside its range. */
export function envelopeY(value: number, height: number, minimum = 0, maximum = 1): number {
  const span = maximum - minimum;
  const ratio = span === 0 ? 0 : (value - minimum) / span;
  return height - Math.min(1, Math.max(0, ratio)) * height;
}

/** SVG polyline points for the curve, starting at the left edge. */
export function envelopePolyline(
  points: readonly EnvelopePoint[] | undefined, width: number, height: number, minimum = 0, maximum = 1,
): string {
  if (points === undefined || points.length === 0) return "";
  return points
    .map(point => `${round(envelopeX(point.timeSeconds, width))},${round(envelopeY(point.value, height, minimum, maximum))}`)
    .join(" ");
}

/** Distance in seconds for one pixel of the strip, used by the keyboard steps. */
export function envelopeSecondsPerPixel(width: number): number {
  return width <= 0 ? 0 : envelopeAxisSeconds / width;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Format the silence time for the card label. */
export function envelopeLabel(seconds: number | null): string {
  return seconds === null ? "未归零" : `归零 ${seconds.toFixed(2)} 秒`;
}

export { type Envelope, type EnvelopePoint };