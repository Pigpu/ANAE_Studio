import type { EngineCommand, Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { buildLaserOperations, laserPreset, type LaserParameters } from "./laser-sound.ts";

interface LocalAudioPlan {
  operations: EngineCommand["operations"];
  laser?: LaserParameters;
}

const frequencyInstruction = /^(?:把|将)?(?:频率|音调)\s*(?:改成|调到|设为|设置为)?\s*(\d+(?:\.\d+)?)\s*(?:hz|赫兹)?$/i;
const gainInstruction = /^(?:把|将)?(?:增益|音量)\s*(?:改成|调到|设为|设置为)?\s*(\d+(?:\.\d+)?)\s*(%|％)?$/;

export function planLocalAudioCommand(instruction: string, graph: SoundGraph): Result<LocalAudioPlan> {
  const text = instruction.trim().replace(/[。！!]$/, "").trim();
  const amplifier = graph.nodes.find((node) => node.id === "amp");

  if (/^(?:(?:做|生成)(?:一[个段])?)?\s*激光音(?:效)?$/.test(text)) {
    const laser = { ...laserPreset, gain: amplifier?.parameters.gain ?? laserPreset.gain };
    const plan = buildLaserOperations(laser);
    if (!plan.ok) return plan;
    return { ok: true, value: { operations: plan.value, laser } };
  }

  const frequency = frequencyInstruction.exec(text)?.[1];
  if (frequency !== undefined) {
    return { ok: true, value: { operations: [
      { type: "parameter.set", nodeId: "osc", parameterId: "frequency", value: Number(frequency) },
      { type: "envelope.set", nodeId: "osc", parameterId: "frequency", points: null },
    ] } };
  }

  const gain = gainInstruction.exec(text);
  if (gain?.[1] !== undefined) {
    const value = Number(gain[1]) / (gain[2] ? 100 : 1);
    const operations: EngineCommand["operations"] = [{ type: "parameter.set", nodeId: "amp", parameterId: "gain", value }];
    const [start, decayStart, end] = amplifier?.envelopes?.gain ?? [];
    if (start !== undefined && decayStart !== undefined && end !== undefined) {
      return { ok: true, value: { operations: [...operations,
        { type: "envelope.set", nodeId: "amp", parameterId: "gain", points: [
          { ...start, value }, { ...decayStart, value }, end,
        ] },
      ] } };
    }
    return { ok: true, value: { operations } };
  }

  return { ok: false, error: {
    code: "UNSUPPORTED_CAPABILITY",
    message: "目前每次支持一条指令，例如「把频率改成 880 Hz」「把音量调到 40%」或「做一个激光音」。",
  } };
}
