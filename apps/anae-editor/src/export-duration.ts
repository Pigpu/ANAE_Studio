import type { Result } from "../../../packages/contracts/src/index.ts";
import { renderDurationMaximum, renderDurationMinimum, type GraphDuration } from "../../../packages/renderer-webaudio/src/index.ts";

/**
 * Preview, draft and export share one bounded window with the renderer, so a
 * five second sound effect cannot be accepted in one place and rejected in
 * another.
 */
export const exportDurationMinimum = renderDurationMinimum;
export const exportDurationMaximum = renderDurationMaximum;
export const defaultManualDuration = 0.5;
export const silentDurationMessage = "当前工程全程静音，没有可导出的声音。请先调整增益或包络，再打开导出。";

export type ExportDurationPlan =
  | { mode: "auto"; seconds: number }
  | { mode: "manual" }
  | { mode: "silent"; message: string }
  | { mode: "error"; message: string };

/**
 * Round the analyzed end up to whole samples so the exported file includes the
 * first silent sample after the sound. Analysis works in seconds; the render
 * works in frames.
 */
export function settleDuration(seconds: number, sampleRateHz: number): number {
  return Math.ceil(seconds * sampleRateHz - 1e-6) / sampleRateHz;
}

export function planExportDuration(analysis: Result<GraphDuration>, sampleRateHz = 48000): ExportDurationPlan {
  if (!analysis.ok) return { mode: "error", message: analysis.error.message };
  const value = analysis.value;
  if (value.kind === "continuous") return { mode: "manual" };
  if (value.seconds === 0) return { mode: "silent", message: silentDurationMessage };
  const seconds = settleDuration(value.seconds, sampleRateHz);
  if (seconds < exportDurationMinimum || seconds > exportDurationMaximum) {
    return {
      mode: "error",
      message: `自动时长 ${seconds.toFixed(3)} 秒，超出 ${exportDurationMinimum}–${exportDurationMaximum} 秒的导出范围。`,
    };
  }
  return { mode: "auto", seconds };
}

/**
 * Draft preview and export use the same duration plan as the formal canvas:
 * finite sounds take the analyzed end (including a reverb tail), continuous
 * sounds use the manual export duration, and silent/error drafts keep a short
 * default so the UI still has something to render.
 */
export function planDraftDuration(
  analysis: Result<GraphDuration>, sampleRateHz: number, manualSeconds: number,
): number {
  const plan = planExportDuration(analysis, sampleRateHz);
  if (plan.mode === "auto") return plan.seconds;
  if (plan.mode === "manual") {
    return Number.isFinite(manualSeconds)
      && manualSeconds >= exportDurationMinimum && manualSeconds <= exportDurationMaximum
      ? manualSeconds
      : defaultManualDuration;
  }
  return defaultManualDuration;
}