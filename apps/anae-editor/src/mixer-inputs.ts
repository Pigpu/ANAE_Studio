import { mixerDefaultInputs, mixerMaxInputs } from "../../../packages/soundgraph/src/index.ts";

export { mixerDefaultInputs, mixerMaxInputs };

export function mixerInputCount(parameters: Readonly<Record<string, number>>): number {
  const value = parameters.inputs;
  if (value === undefined) return mixerDefaultInputs;
  return Number.isInteger(value) && value >= 1 && value <= mixerMaxInputs ? value : mixerDefaultInputs;
}

export function nextMixerInputCount(current: number, delta: number): number {
  return Math.max(1, Math.min(mixerMaxInputs, Math.floor(current) + delta));
}

export function hiddenMixerPortIds(inputs: readonly { id: string }[], nextCount: number): string[] {
  const keep = Math.max(0, Math.min(inputs.length, Math.floor(nextCount)));
  return inputs.slice(keep).map(port => port.id);
}