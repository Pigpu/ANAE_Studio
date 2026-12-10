import {
  AneApiError,
  type AneApiClient,
  type EventRecord,
  type Revision,
} from "../../../../../packages/anae-api-client/src/index.ts";

export interface EventStreamSnapshot {
  readonly sessionId: string | null;
  readonly cursor: number;
  readonly events: readonly EventRecord[];
  readonly lastRevision: Revision | null;
  readonly connected: boolean;
}

export interface EventPollOutcome {
  readonly stale: boolean;
  readonly added: readonly EventRecord[];
  readonly cursor: number;
  readonly revision: Revision | null;
  readonly error?: unknown;
}

export interface EventSubscriber {
  snapshot(): EventStreamSnapshot;
  attach(sessionId: string): void;
  reset(): void;
  pollOnce(): Promise<EventPollOutcome>;
  startPolling(intervalMs?: number): void;
  stopPolling(): void;
  subscribe(listener: (state: EventStreamSnapshot) => void): () => void;
}

/**
 * Transport-agnostic session event subscriber.
 * Currently backed by `GET /projects/{sid}/events?after=cursor`, and designed
 * so a future SSE / WebSocket transport can swap in without changing UI code.
 *
 * Guarantees:
 * - Cursor starts at 0 for each newly attached/reopened session.
 * - Empty pages keep the existing cursor unchanged.
 * - Duplicate event sequences are ignored.
 * - Responses from a superseded session epoch are discarded.
 * - In-flight polls do not race with each other.
 */
export function createEventSubscriber(client: Pick<AneApiClient, "events">): EventSubscriber {
  let sessionId: string | null = null;
  let cursor = 0;
  let events: EventRecord[] = [];
  let lastRevision: Revision | null = null;
  let connected = false;
  let epoch = 0;
  let seenSequences = new Set<number>();
  let inFlight: Promise<EventPollOutcome> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(state: EventStreamSnapshot) => void>();

  function currentSnapshot(): EventStreamSnapshot {
    return {
      sessionId,
      cursor,
      events: [...events],
      lastRevision,
      connected,
    };
  }

  function emit(): void {
    const snap = currentSnapshot();
    for (const listener of listeners) listener(snap);
  }

  function stopPolling(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function clearState(nextSessionId: string | null): void {
    epoch += 1;
    sessionId = nextSessionId;
    cursor = 0;
    events = [];
    lastRevision = null;
    connected = false;
    seenSequences = new Set<number>();
    inFlight = null;
    emit();
  }

  async function pollOnce(): Promise<EventPollOutcome> {
    if (sessionId === null) {
      return { stale: true, added: [], cursor: 0, revision: null };
    }
    if (inFlight !== null) return inFlight;

    const targetSession = sessionId;
    const targetEpoch = epoch;
    const requestCursor = cursor;

    let task: Promise<EventPollOutcome> | null = null;
    const run = async (): Promise<EventPollOutcome> => {
      try {
        const page = await client.events(targetSession, requestCursor);
        if (targetEpoch !== epoch || sessionId !== targetSession) {
          return { stale: true, added: [], cursor, revision: lastRevision };
        }

        const added: EventRecord[] = [];
        for (const record of page.events) {
          if (seenSequences.has(record.sequence)) continue;
          seenSequences.add(record.sequence);
          added.push(record);
        }
        if (added.length > 0) {
          events = [...events, ...added];
        }

        // Preserve cursor on empty pages; advance monotonically when server advances.
        if (page.lastSequence > cursor) {
          cursor = page.lastSequence;
        } else if (page.events.length === 0 && page.lastSequence < cursor && page.lastSequence === 0) {
          // Cursor invalidation safeguard if a backend session log was unexpectedly reset.
          cursor = 0;
          seenSequences = new Set<number>();
        }

        lastRevision = page.revision;
        connected = true;
        emit();
        return { stale: false, added, cursor, revision: lastRevision };
      } catch (error) {
        if (targetEpoch !== epoch || sessionId !== targetSession) {
          return { stale: true, added: [], cursor, revision: lastRevision };
        }
        connected = false;
        emit();
        if (error instanceof AneApiError && error.status === 404) {
          return { stale: false, added: [], cursor, revision: lastRevision };
        }
        return { stale: false, added: [], cursor, revision: lastRevision, error };
      } finally {
        if (inFlight === task) {
          inFlight = null;
        }
      }
    };

    task = run();
    inFlight = task;
    return task;
  }

  return {
    snapshot: currentSnapshot,
    attach(nextSessionId: string): void {
      stopPolling();
      clearState(nextSessionId);
    },
    reset(): void {
      stopPolling();
      clearState(null);
    },
    pollOnce,
    startPolling(intervalMs = 2500): void {
      stopPolling();
      if (sessionId === null) return;
      timer = setInterval(() => {
        void pollOnce();
      }, Math.max(500, intervalMs));
    },
    stopPolling,
    subscribe(listener: (state: EventStreamSnapshot) => void): () => void {
      listeners.add(listener);
      listener(currentSnapshot());
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
