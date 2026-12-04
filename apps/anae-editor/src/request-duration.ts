import { renderDurationMaximum, renderDurationMinimum } from "../../../packages/renderer-webaudio/src/index.ts";

/**
 * M4-04b: an instruction may name a total length ("时长 5 秒"). That number is
 * the file length for the draft preview, the draft WAV and the applied export,
 * so it is parsed once, checked against the same bounded window the renderer
 * uses, and carried with the draft.
 */

export interface DurationRequest {
  /** Total length the text asked for, already inside the allowed window. */
  readonly seconds?: number;
  /** Why the number was changed or ignored, in plain words. */
  readonly note?: string;
  /** The text named a length that cannot be used at all. */
  readonly error?: string;
}

const totalLabel = /总时长|总长|时长|长度|\bduration\b/i;
const namedPattern = /(?:总时长|总长|时长|长度|\bduration\b)\s*(?:是|为|约|:|：|=)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:秒|sec\b|s\b)/i;
const trailingPattern = /(?:^|\s)([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:秒|sec\b|s\b)[。!！?？]?$/i;
const partLabel = /混响|余响|尾音|尾长|淡入|淡出|展开|起音|衰减|延迟|\b(?:reverb|tail|fade|attack|decay|delay)\b/i;
const partDuration = /(?:混响|余响|尾音|尾长|淡入|淡出|展开|起音|衰减|延迟|\b(?:reverb|tail|fade|attack|decay|delay)\b)\s*的?\s*(?:时长|长度|\bduration\b)/i;

function totalDurationClauses(instruction: string): string[] {
  return instruction.split(/[，,；;。\n]/).map(clause => clause.trim())
    .filter(clause => !partDuration.test(clause));
}

/** The number of seconds an instruction asks for, without range checks. */
export function parseDurationSeconds(instruction: string): number | null {
  const clauses = totalDurationClauses(instruction);
  const trailing = clauses.at(-1) ?? '';
  const match = clauses.map(clause => namedPattern.exec(clause)).find(item => item !== null)
    ?? (totalLabel.test(instruction) || partLabel.test(trailing) ? null : trailingPattern.exec(trailing));
  if (match === null) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/**
 * Resolve the instruction's length against the shared window. A number inside
 * the window is used as is; outside it is clamped with a note; a value that
 * cannot be a length at all is reported and ignored.
 */
export function resolveRequestedDuration(instruction: string): DurationRequest | null {
  const text = instruction.trim();
  if (text.length === 0) return null;
  const seconds = parseDurationSeconds(text);
  if (seconds === null) {
    // Only complain when the text clearly talked about a length.
    return totalDurationClauses(text).some(clause => totalLabel.test(clause))
      ? { error: '文字里提到了时长，但没有可用的数字；按工程分析时长处理。' }
      : null;
  }
  if (seconds <= 0) {
    return { error: `文字里的时长 ${seconds} 秒无效；按工程分析时长处理。` };
  }
  if (seconds < renderDurationMinimum) {
    return {
      seconds: renderDurationMinimum,
      note: `文字要求 ${seconds} 秒，低于 ${renderDurationMinimum.toFixed(2)} 秒下限，按 ${renderDurationMinimum.toFixed(2)} 秒处理。`,
    };
  }
  if (seconds > renderDurationMaximum) {
    return {
      seconds: renderDurationMaximum,
      note: `文字要求 ${seconds} 秒，超过 ${renderDurationMaximum.toFixed(2)} 秒上限，按 ${renderDurationMaximum.toFixed(2)} 秒处理。`,
    };
  }
  return { seconds };
}
