/**
 * Pure reduction of real draft-task events into the staged execution timeline
 * shown in the Agent panel (M3-03).
 *
 * Only stages that a real `draft.*`, `validation.*`, `repair.*` or
 * `execution.*` event reported become visible. Model text is never used to
 * invent a step, and durations come from the server payload when present
 * (falling back to the client-received event order otherwise).
 */

export type DraftStageId =
  | "context"
  | "model"
  | "validation"
  | "repair"
  | "execution"
  | "building";

export type DraftStageStatus = "pending" | "active" | "done" | "failed" | "skipped";

export interface DraftTimelineEvent {
  readonly type: string;
  readonly at: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface DraftStage {
  readonly id: DraftStageId;
  readonly status: DraftStageStatus;
  /** Server-measured duration of the completed step, in milliseconds. */
  readonly durationMs: number | null;
  /** Detail lines that really arrived with the events (diagnostics, mode...). */
  readonly detail: readonly string[];
  /** How many times this stage started (the repair loop can revisit stages). */
  readonly attempts: number;
}

export const DRAFT_STAGE_ORDER: readonly DraftStageId[] = [
  "context",
  "model",
  "validation",
  "repair",
  "execution",
  "building",
];

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function addDetail(sink: string[], text: string | null): void {
  if (text === null || sink.includes(text)) return;
  if (sink.length < 3) sink.push(text);
}

/**
 * Fold the received events into an ordered stage list.
 *
 * A stage appears with the first event that really belongs to it. `done` means
 * the server reported that stage as finished; `failed` means it reported a
 * failure there; `skipped` is only used when the whole task was cancelled.
 */
export function deriveDraftStages(
  events: readonly DraftTimelineEvent[],
): readonly DraftStage[] {
  const statuses = new Map<DraftStageId, DraftStageStatus>();
  const durations = new Map<DraftStageId, number | null>();
  const details = new Map<DraftStageId, string[]>();
  const attempts = new Map<DraftStageId, number>();
  const seen = new Set<DraftStageId>();

  const ensure = (id: DraftStageId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    statuses.set(id, "pending");
    durations.set(id, null);
    details.set(id, []);
    attempts.set(id, 0);
  };
  const start = (id: DraftStageId): void => {
    ensure(id);
    const index = DRAFT_STAGE_ORDER.indexOf(id);
    for (const prior of DRAFT_STAGE_ORDER.slice(0, index)) {
      if (statuses.get(prior) === "active") statuses.set(prior, "done");
    }
    statuses.set(id, "active");
    attempts.set(id, (attempts.get(id) ?? 0) + 1);
  };
  const finish = (id: DraftStageId, payload: Readonly<Record<string, unknown>>): void => {
    ensure(id);
    statuses.set(id, "done");
    const value = numberOrNull(payload["durationMs"]);
    if (value !== null) durations.set(id, value);
  };
  const fail = (id: DraftStageId, payload: Readonly<Record<string, unknown>>): void => {
    ensure(id);
    statuses.set(id, "failed");
    const value = numberOrNull(payload["durationMs"]);
    if (value !== null) durations.set(id, value);
    const diagnostics = payload["diagnostics"];
    if (Array.isArray(diagnostics)) {
      for (const item of diagnostics.slice(0, 3)) {
        if (item === null || typeof item !== "object") continue;
        const record = item as Readonly<Record<string, unknown>>;
        const code = stringOrNull(record["code"]);
        const message = stringOrNull(record["message"]);
        if (code !== null && message !== null) addDetail(details.get(id)!, `${code}: ${message}`);
        else if (code !== null) addDetail(details.get(id)!, code);
      }
    }
    const error = payload["error"];
    if (error !== null && typeof error === "object") {
      addDetail(details.get(id)!,
                stringOrNull((error as Readonly<Record<string, unknown>>)["message"]));
    }
  };
  const addIsolation = (id: DraftStageId, payload: Readonly<Record<string, unknown>>): void => {
    const isolation = payload["isolation"];
    if (isolation === null || typeof isolation !== "object") return;
    const record = isolation as Readonly<Record<string, unknown>>;
    const mode = stringOrNull(record["mode"]);
    const verified = record["verified"] === true;
    if (mode === null) return;
    addDetail(details.get(id)!,
              verified ? `${mode} · verified` : `${mode} · resource limits only`);
  };

  for (const event of events) {
    const payload = event.payload;
    switch (event.type) {
      case "draft.started":
        break;
      case "context.prepared":
        ensure("context");
        finish("context", payload);
        addDetail(details.get("context")!,
                  numberOrNull(payload["modules"]) === null
                    ? null
                    : `${payload["modules"]} modules`);
        addDetail(details.get("context")!,
                  numberOrNull(payload["nodes"]) === null
                    ? null
                    : `${payload["nodes"]} nodes`);
        break;
      case "model.requested":
        start("model");
        break;
      case "model.completed": {
        ensure("model");
        finish("model", payload);
        const model = stringOrNull(payload["model"]);
        if (model !== null) addDetail(details.get("model")!, model);
        break;
      }
      case "validation.started":
        start("validation");
        break;
      case "validation.failed":
        fail("validation", payload);
        break;
      case "repair.started": {
        ensure("repair");
        statuses.set("repair", "active");
        attempts.set("repair", (attempts.get("repair") ?? 0) + 1);
        const next = numberOrNull(payload["nextAttempt"]);
        const budget = numberOrNull(payload["budget"]);
        if (next !== null && budget !== null) {
          addDetail(details.get("repair")!, `attempt ${next}/${budget}`);
        }
        const count = numberOrNull(payload["diagnosticCount"]);
        if (count !== null && count > 0) addDetail(details.get("repair")!, `${count} diagnostics`);
        break;
      }
      case "repair.completed":
        finish("repair", payload);
        break;
      case "execution.started":
        start("execution");
        addIsolation("execution", payload);
        break;
      case "execution.completed":
        finish("execution", payload);
        addIsolation("execution", payload);
        {
          const resources = payload["resources"];
          if (resources !== null && typeof resources === "object") {
            const record = resources as Readonly<Record<string, unknown>>;
            const wall = numberOrNull(record["wallMs"]);
            const cpu = numberOrNull(record["cpuMs"]);
            if (wall !== null) addDetail(details.get("execution")!, `${wall} ms wall`);
            if (cpu !== null) addDetail(details.get("execution")!, `${cpu} ms CPU`);
          }
        }
        break;
      case "execution.failed":
        fail("execution", payload);
        addIsolation("execution", payload);
        break;
      case "draft.building":
        start("building");
        break;
      case "draft.created":
      case "draft.completed": {
        for (const id of seen) {
          if (statuses.get(id) === "active") statuses.set(id, "done");
        }
        break;
      }
      case "draft.cancelled": {
        for (const id of seen) {
          if (statuses.get(id) === "active") statuses.set(id, "skipped");
        }
        break;
      }
      case "draft.failed": {
        for (const id of seen) {
          if (statuses.get(id) === "active") statuses.set(id, "skipped");
        }
        break;
      }
      default:
        break;
    }
  }
  return DRAFT_STAGE_ORDER.filter((id) => seen.has(id)).map((id) => ({
    id,
    status: statuses.get(id) ?? "pending",
    durationMs: durations.get(id) ?? null,
    detail: [...(details.get(id) ?? [])],
    attempts: attempts.get(id) ?? 1,
  }));
}

/** Total elapsed time the server reported for a finished draft, if any. */
export function draftTaskElapsedMs(
  events: readonly DraftTimelineEvent[],
): number | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const value = numberOrNull(events[index]!.payload["elapsedMs"]);
    if (value !== null) return value;
  }
  return null;
}
