import type { EngineCommand, Envelope, Result } from "../../../packages/contracts/src/index.ts";

export interface LaserParameters {
  startHz: number;
  endHz: number;
  durationSeconds: number;
  decayStartRatio: number;
  gain: number;
}

export const laserPreset: Readonly<LaserParameters> = {
  startHz: 1200,
  endHz: 150,
  durationSeconds: 0.2,
  decayStartRatio: 0.3,
  gain: 0.6,
};

function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function buildLaserOperations(parameters: LaserParameters): Result<EngineCommand["operations"]> {
  const { startHz, endHz, durationSeconds, decayStartRatio, gain } = parameters;
  if (!inRange(startHz, 20, 8000) || !inRange(endHz, 20, 8000) || endHz >= startHz) {
    return { ok: false, error: {
      code: "INVALID_GRAPH",
      message: "Laser frequencies must be between 20 and 8000 Hz, with the end lower than the start.",
    } };
  }
  if (!inRange(durationSeconds, 0.08, 2) || !inRange(decayStartRatio, 0.01, 0.99) || !inRange(gain, 0, 1)) {
    return { ok: false, error: {
      code: "INVALID_GRAPH",
      message: "Set duration to 0.08–2 s, decay start to 1–99%, and gain to 0–1.",
    } };
  }

  const sweepSeconds = durationSeconds * 0.9;
  const segments = 12;
  // Approximate an exponential sweep with the contract's linear envelope segments.
  const frequency: Envelope = [
    { timeSeconds: 0, value: startHz },
    ...Array.from({ length: segments - 1 }, (_, index) => {
      const progress = (index + 1) / segments;
      return { timeSeconds: sweepSeconds * progress, value: startHz * (endHz / startHz) ** progress };
    }),
    { timeSeconds: sweepSeconds, value: endHz },
  ];
  return { ok: true, value: [
    { type: "parameter.set", nodeId: "osc", parameterId: "frequency", value: startHz },
    { type: "parameter.set", nodeId: "amp", parameterId: "gain", value: gain },
    { type: "envelope.set", nodeId: "osc", parameterId: "frequency", points: frequency },
    { type: "envelope.set", nodeId: "amp", parameterId: "gain", points: [
      { timeSeconds: 0, value: gain },
      { timeSeconds: durationSeconds * decayStartRatio, value: gain },
      { timeSeconds: durationSeconds, value: 0 },
    ] },
  ] };
}
