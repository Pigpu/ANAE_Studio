import type { Result } from "../../../packages/contracts/src/index.ts";
import type { GraphDuration } from "../../../packages/renderer-webaudio/src/index.ts";

export const exportDurationMinimum = 0.08;
export const exportDurationMaximum = 2;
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