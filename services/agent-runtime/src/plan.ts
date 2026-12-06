import type { Result } from "../../../packages/contracts/src/index.ts";
import {
  isRecipeEntry, type GraphSummary, type ModuleCatalogEntry, type ProviderInput, type TextProvider, type TokenUsage,
} from "./provider.ts";

/**
 * M4-08b: before any node is built, the model describes the sound as a small,
 * checkable design plan. The plan names the layers, what each layer does, how it
 * moves in time and which modules it will use. It is validated here, in the
 * trusted host, and only then shown in the conversation.
 */

export interface SoundPlanLayer {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** How this layer changes over the total duration. */
  readonly motion: string;
  /** Another layer that drives the same rhythm, when there is one. */
  readonly sharesRhythmWith?: string;
  /** Modules this layer is expected to use, from the request's catalog. */
  readonly modules: readonly string[];
}

export interface SoundPlan {
  readonly durationSeconds: number;
  readonly summary: string;
  readonly layers: readonly SoundPlanLayer[];
}

export interface PlanReply {
  readonly plan: SoundPlan;
  readonly model: string;
  readonly latencyMs: number;
  readonly usage?: TokenUsage;
}

const maximumLayers = 6;
const maximumText = 160;

function failure(code: "INVALID_SCHEMA" | "UNSUPPORTED_CAPABILITY" | "INTERNAL" | "CANCELLED", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, field: string, maximum = maximumText): Result<string> {
  if (typeof value !== "string" || value.trim().length === 0) return failure("INVALID_SCHEMA", `${field} is empty`);
  const trimmed = value.trim();
  if (trimmed.length > maximum) return failure("INVALID_SCHEMA", `${field} is longer than ${maximum} characters`);
  return { ok: true, value: trimmed };
}

const layerIdPattern = /^[a-z][a-z0-9-]{0,23}$/;

/** Validate one model reply as a sound design plan for this request's catalog. */
export function parseSoundPlan(value: unknown, catalog: readonly ModuleCatalogEntry[]): Result<SoundPlan> {
  if (!isRecord(value)) return failure("INVALID_SCHEMA", "plan must be an object");
  const duration = value.durationSeconds;
  if (typeof duration !== "number" || !Number.isFinite(duration)) return failure("INVALID_SCHEMA", "durationSeconds is missing");
  if (duration < 0.08 || duration > 30) return failure("INVALID_SCHEMA", `durationSeconds ${duration} is outside 0.08–30`);
  const summary = text(value.summary, "summary", 400);
  if (!summary.ok) return summary;
  if (!Array.isArray(value.layers) || value.layers.length === 0) return failure("INVALID_SCHEMA", "layers must be a non-empty array");
  if (value.layers.length > maximumLayers) return failure("INVALID_SCHEMA", `layers must hold at most ${maximumLayers} entries`);
  const layers: SoundPlanLayer[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of value.layers.entries()) {
    const path = `layers[${index}]`;
    if (!isRecord(raw)) return failure("INVALID_SCHEMA", `${path} must be an object`);
    if (typeof raw.id !== "string" || !layerIdPattern.test(raw.id)) return failure("INVALID_SCHEMA", `${path}.id must be a short lowercase id`);
    if (ids.has(raw.id)) return failure("INVALID_SCHEMA", `${path}.id ${raw.id} is used twice`);
    ids.add(raw.id);
    const name = text(raw.name, `${path}.name`);
    if (!name.ok) return name;
    const role = text(raw.role, `${path}.role`);
    if (!role.ok) return role;
    const motion = text(raw.motion, `${path}.motion`);
    if (!motion.ok) return motion;
    if (!Array.isArray(raw.modules) || raw.modules.length === 0) return failure("INVALID_SCHEMA", `${path}.modules is empty`);
    if (raw.modules.length > 8) return failure("INVALID_SCHEMA", `${path}.modules holds more than 8 entries`);
    for (const moduleId of raw.modules) {
      // The plan is a design note, not the build; a well-formed id that the
      // request did not offer is still allowed here because the build step
      // validates every module against the real registry.
      if (typeof moduleId !== "string" || !/^anae\.[a-z0-9.-]+$/.test(moduleId)) {
        return failure("INVALID_SCHEMA", `${path}.modules lists ${String(moduleId)}, which is not a module id`);
      }
    }
    let shares: string | undefined;
    if (raw.sharesRhythmWith !== undefined && raw.sharesRhythmWith !== null) {
      const shared = text(raw.sharesRhythmWith, `${path}.sharesRhythmWith`, 24);
      if (!shared.ok) return shared;
      shares = shared.value;
    }
    layers.push({
      id: raw.id, name: name.value, role: role.value, motion: motion.value,
      ...(shares === undefined ? {} : { sharesRhythmWith: shares }),
      modules: raw.modules as string[],
    });
  }
  for (const layer of layers) {
    if (layer.sharesRhythmWith !== undefined && !ids.has(layer.sharesRhythmWith)) {
      return failure("INVALID_SCHEMA", `layers.${layer.id}.sharesRhythmWith points at ${layer.sharesRhythmWith}, which is not a layer`);
    }
    if (layer.sharesRhythmWith === layer.id) return failure("INVALID_SCHEMA", `layers.${layer.id} shares its rhythm with itself`);
  }
  return { ok: true, value: { durationSeconds: duration, summary: summary.value, layers } };
}

/** System prompt for the plan step; the catalog rides in the user message. */
export function planSystemPrompt(input: { readonly graph: GraphSummary }): string {
  const catalog = (input.graph.catalog ?? []).filter(entry => !isRecipeEntry(entry));
  return [
    "You plan a sound effect before any audio node is built.",
    "Describe the sound as a small JSON object and nothing else:",
    '{"durationSeconds":5,"summary":"one sentence","layers":[{"id":"motor","name":"电机低鸣","role":"what it is","motion":"how it changes over time","sharesRhythmWith":null,"modules":["anae.sawtooth","anae.lowpass"]}]}',
    "Rules:",
    "- durationSeconds is the total file length the user asked for; when the user gave no length use 5.",
    "- 1 to 6 layers. ids are short lowercase words with dashes, unique, and name, role and motion are plain sentences.",
    "- modules must come from graph.catalog; do not include recipe modules in a layer.",
    "- When two layers follow one rhythm, set sharesRhythmWith to the other layer's id.",
    "- Name the separate sounds you can hear (a hum, a repeating knock, a water wash, a rattle) as separate layers instead of merging them into one blob.",
    "- A machine makes several sounds at once. A washing machine run, for example, is a motor hum, tumbling clothes, moving water and a rattling shell; the tumbling and the hum follow the drum rhythm. Give each of them its own layer.",
    "- Give each layer a role sentence and a motion sentence that says how it changes over the total duration.",
    "- Write name, role and motion in the same language as the user's instruction.",
    "- Reply with JSON only, no tool calls and no prose.",
    `Offered modules: ${catalog.map(entry => entry.id).join(", ")}.`,
  ].join("\n");
}

/** Pull the first JSON object out of a reply, tolerating fences and lead-ins. */
export function parseJsonObject(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return undefined;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
}

/** Ask the provider for a plan and validate the reply. */
export async function requestSoundPlan(
  provider: TextProvider, input: ProviderInput,
): Promise<Result<PlanReply>> {
  if (provider.completeText === undefined) {
    return failure("UNSUPPORTED_CAPABILITY", "This provider cannot produce a design plan.");
  }
  const reply = await provider.completeText(input, planSystemPrompt(input));
  if (!reply.ok) return reply;
  // Structured output still arrives as text; accept a fenced block or a short
  // lead-in and parse the JSON object itself, never the reasoning stream.
  const parsed = parseJsonObject(reply.value.content);
  if (parsed === undefined) {
    return failure("INVALID_SCHEMA", reply.value.content.trim() ? "设计计划不是有效的 JSON。" : "模型没有返回设计计划。");
  }
  const plan = parseSoundPlan(parsed, input.graph.catalog ?? []);
  if (!plan.ok) return plan;
  return {
    ok: true,
    value: {
      plan: plan.value, model: reply.value.model, latencyMs: reply.value.latencyMs,
      ...(reply.value.usage === undefined ? {} : { usage: reply.value.usage }),
    },
  };
}
