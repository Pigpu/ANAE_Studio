export const mixerMaxInputs = 8;
export const mixerDefaultInputs = 2;

export function mixerInputCount(parameters: Readonly<Record<string, number>>): number {
  const value = parameters.inputs;
  if (value === undefined || !Number.isFinite(value)) return mixerDefaultInputs;
  return Math.max(1, Math.min(mixerMaxInputs, Math.floor(value)));
}

export function nextMixerInputCount(current: number, delta: number): number {
  return Math.max(1, Math.min(mixerMaxInputs, Math.floor(current) + delta));
}

export function hiddenMixerPortIds(inputs: readonly { id: string }[], nextCount: number): string[] {
  const keep = Math.max(0, Math.min(inputs.length, Math.floor(nextCount)));
  return inputs.slice(keep).map(port => port.id);
}