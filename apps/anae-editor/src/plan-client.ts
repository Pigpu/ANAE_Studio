import type { Result } from "../../../packages/contracts/src/index.ts";

/**
 * M4-08b: ask the local agent entry for a sound design plan before any node is
 * built. The reply is validated again in the editor; a malformed plan never
 * reaches the conversation as if it were usable.
 */

export interface SoundPlanLayer {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly motion: string;
  readonly sharesRhythmWith?: string;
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
  /** Mode the backend actually used for this plan step. */
  readonly mode?: string;
  readonly usage?: { readonly promptTokens: number; readonly completionTokens: number; readonly totalTokens: number };
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: "INVALID_SCHEMA", message } };
}

const layerIdPattern = /^[a-z][a-z0-9-]{0,23}$/;

/** Validate the plan payload the local entry returned. */
export function parsePlan(value: unknown): Result<SoundPlan> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return failure("设计计划不是对象。");
  const plan = value as Record<string, unknown>;
  const duration = plan.durationSeconds;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0.08 || duration > 30) {
    return failure("设计计划的总时长无效。");
  }
  if (typeof plan.summary !== "string" || plan.summary.trim().length === 0) return failure("设计计划缺少摘要。");
  if (!Array.isArray(plan.layers) || plan.layers.length === 0 || plan.layers.length > 6) {
    return failure("设计计划需要 1 到 6 个声层。");
  }
  const ids = new Set<string>();
  const layers: SoundPlanLayer[] = [];
  for (const [index, raw] of plan.layers.entries()) {
    if (raw === null || typeof raw !== "object") return failure(`第 ${index + 1} 个声层不是对象。`);
    const layer = raw as Record<string, unknown>;
    if (typeof layer.id !== "string" || !layerIdPattern.test(layer.id)) return failure(`第 ${index + 1} 个声层的 id 无效。`);
    if (ids.has(layer.id)) return failure(`声层 id ${layer.id} 重复。`);
    ids.add(layer.id);
    for (const key of ["name", "role", "motion"] as const) {
      if (typeof layer[key] !== "string" || (layer[key] as string).trim().length === 0) {
        return failure(`声层 ${layer.id} 缺少 ${key}。`);
      }
    }
    if (!Array.isArray(layer.modules) || layer.modules.some(item => typeof item !== "string")) {
      return failure(`声层 ${layer.id} 的模块列表无效。`);
    }
    layers.push({
      id: layer.id,
      name: (layer.name as string).trim(),
      role: (layer.role as string).trim(),
      motion: (layer.motion as string).trim(),
      ...(typeof layer.sharesRhythmWith === "string" ? { sharesRhythmWith: layer.sharesRhythmWith } : {}),
      modules: layer.modules as string[],
    });
  }
  for (const layer of layers) {
    if (layer.sharesRhythmWith !== undefined && !ids.has(layer.sharesRhythmWith)) {
      return failure(`声层 ${layer.id} 指向了不存在的节奏层 ${layer.sharesRhythmWith}。`);
    }
  }
  return { ok: true, value: { durationSeconds: duration, summary: plan.summary.trim(), layers } };
}

/** One plan request against the local agent entry (isolated, no public contract). */
export async function requestPlan(
  endpoint: string, instruction: string, graph: unknown, options: { readonly thinking?: boolean; readonly signal?: AbortSignal } = {},
): Promise<Result<PlanReply>> {
  const base = endpoint.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/plan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction, graph, ...(options.thinking === true ? { thinking: true } : {}) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    return {
      ok: false,
      error: {
        code: options.signal?.aborted ? "CANCELLED" : "INTERNAL",
        message: error instanceof Error && error.name === "AbortError" ? "设计计划请求已取消。" : "无法连接设计计划入口。",
      },
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return failure("设计计划入口没有返回 JSON。");
  }
  if (body === null || typeof body !== "object") return failure("设计计划入口返回了空内容。");
  const payload = body as Record<string, unknown>;
  if (payload.ok !== true) {
    const error = payload.error as { code?: unknown; message?: unknown } | undefined;
    return {
      ok: false,
      error: {
        code: error?.code === "CANCELLED" || error?.code === "INTERNAL" || error?.code === "UNSUPPORTED_CAPABILITY"
          ? error.code
          : "INVALID_SCHEMA",
        message: typeof error?.message === "string" ? error.message : "设计计划被拒绝。",
      },
    };
  }
  const parsed = parsePlan(payload.plan);
  if (!parsed.ok) return parsed;
  const usage = payload.usage as { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined;
  return {
    ok: true,
    value: {
      plan: parsed.value,
      model: typeof payload.model === "string" ? payload.model : "unknown",
      latencyMs: typeof payload.latencyMs === "number" ? payload.latencyMs : 0,
      ...(typeof payload.mode === "string" ? { mode: payload.mode } : {}),
      ...(typeof usage?.promptTokens === "number" && typeof usage.completionTokens === "number" && typeof usage.totalTokens === "number"
        ? { usage: { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.totalTokens } }
        : {}),
    },
  };
}
