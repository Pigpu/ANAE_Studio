# ANAE Agent Execution Events · `anae-agent/1`

Status: candidate contract submitted by M3-01 (Programmer self-test complete,
awaiting Tech Leader review). The transport is HTTP SSE
(`GET /api/anae/v1/agent/runs/{runId}/events?after=<sequence>`); the envelope is
transport-neutral so a future transport can carry the same events.

This contract has two layers:

1. **M3-01 events** — emitted today by the real model chat.
2. **Reserved authoring/render events** — frozen names and semantics for
   M3-02..M3-11, not emitted in M3-01. The Studio aura only reacts to layer 1
   today; the reserved layer exists so later work does not invent a second
   vocabulary.

## 1. Envelope

Every event is one JSON object:

```json
{
  "eventId": "run-1a2b:3",
  "runId": "run-1a2b",
  "conversationId": "conv-9c8d",
  "sequence": 3,
  "timestamp": "2026-12-13T10:00:00Z",
  "type": "model.delta",
  "payload": { "text": "Hel" }
}
```

| Field | Rule |
| --- | --- |
| `eventId` | Unique per event; `"<runId>:<sequence>"` |
| `runId` | Unique id of one execution; all events of a run share it |
| `conversationId` | Conversation the run belongs to |
| `sequence` | Starts at 1 and strictly increases within a run |
| `timestamp` | UTC ISO-8601 seconds |
| `type` | One of the frozen names below |
| `payload` | Type-specific; unknown fields must be ignored by readers |

Rules:

- events of one run are append-only and never renumbered;
- no event may be appended after a terminal event;
- servers may drop nothing silently: a client that resumes with `after=N`
  receives every event with `sequence > N`, in order;
- a client following a run **must** ignore events whose `runId` differs and
  must ignore non-increasing `sequence` values (duplicates, late frames after
  reconnect). This is what prevents an old run from polluting a new
  conversation;
- `payload.partialText` on terminal cancellation/failure is informational; the
  authoritative partial answer is the persisted assistant message.

## 2. M3-01 events

| Type | When | Payload |
| --- | --- | --- |
| `agent.started` | Run accepted, before provider I/O | `{conversationId, providerId, kind, profileId, model, mock}` |
| `model.requested` | Request handed to the adapter | `{providerId, kind, model, messageCount, context:{messages,characters,trimmedMessages,historyLimitMessages,historyLimitCharacters}, stream:true, parameters:{temperature?,topP?,maxOutputTokens?,thinking?}}` |
| `model.delta` | Each text fragment from the model | `{text}` |
| `model.reasoning` | Each provider-supplied thinking fragment (optional; absent when the service exposes none) | `{text}` |
| `model.usage` | Provider reported usage (0–1 per run) | `{input_tokens, output_tokens, total_tokens, reported:true, synthetic:false}` |
| `model.completed` | Provider finished normally | `{finishReason, latencyMs, firstTokenMs, usage}` |
| `agent.completed` | Turn committed | `{messageId, usage, finishReason, latencyMs}` |
| `agent.cancelled` | User stopped the run | `{reason:"user"\|"host", partialText, messageId}` |
| `agent.failed` | Run ended with a public error | `{error:{code,message,retryable,detail?}, messageId, partialText}` |

Terminal events: `agent.completed`, `agent.cancelled`, `agent.failed`. Exactly
one per run.

Typical order:

```
agent.started → model.requested → [model.reasoning*] → model.delta* → [model.usage] →
model.completed → agent.completed
```

Failure/cancel after any prefix:

```
agent.started → model.requested → model.delta* → agent.cancelled
agent.started → model.requested → agent.failed
```

`model.usage` is absent when the provider does not report it; readers must
render "unknown", not zero. A mock profile sets `synthetic: true`; UIs must
label that as a test value.

`model.reasoning` is not chat content. Readers render it in a separate
collapsible block labelled as model-provided thinking and never append it to
the assistant answer. The persisted assistant message carries the same text in
its `reasoning` field.

## 3. Lifecycle mapping (Studio running light)

| Event | Studio state |
| --- | --- |
| `agent.started` | aura `activating` → running |
| `model.requested` / first `model.delta` | aura `working`, streaming text |
| last delta / `agent.completed` | aura returns to idle, reply committed |
| `agent.cancelled` | aura exits immediately; partial answer shown as stopped |
| `agent.failed` | aura exits; error surfaced; conversation usable again |

The aura is never driven by a timer. If the SSE connection dies before a
terminal event, the client must mark the run failed (`STREAM_INTERRUPTED`) and
leave running state; a run cannot remain "working" forever.

## 4. Reserved authoring events (not emitted in M3-01)

These names and payload intents are frozen for M3-02..M3-11. They describe
**real host operations only**; a model statement alone never produces one.

| Type | Payload intent |
| --- | --- |
| `plan.created` | `{planId, summary, layers[], durationSeconds?}` — a host-validated plan |
| `node.visited` | `{nodeId, reason}` — the agent inspected a node |
| `node.created` | `{nodeId, moduleId, moduleVersion, layerId, parameters}` |
| `node.removed` | `{nodeId}` |
| `connection.created` | `{connectionId, from:{nodeId,portId}, to:{nodeId,portId}}` |
| `connection.removed` | `{connectionId}` |
| `parameter.changed` | `{nodeId, parameterId, from, to, unit}` |
| `subgraph.created` | `{definitionId, version, nodeIds[]}` |
| `subgraph.entered` | `{definitionId, version}` |
| `render.started` | `{renderId, durationSeconds, sampleRate, channels}` |
| `render.completed` | `{renderId, frames, sampleRate, wavSha256, elapsedMs}` |
| `analysis.completed` | `{renderId, metrics:{peak,rms,spectralCentroidHz,…}}` |
| `optimization.started` | `{optimizationId, baseline, budget}` |
| `candidate.created` | `{candidateId, label, revision, renderId?}` |

Design constraints for these events (M3-02 input):

- every event corresponds to an operation that actually happened on the
  authoritative project or renderer; visualisation never invents nodes;
- playback speed is decoupled from execution speed: a viewer may merge or skip
  events, and a "skip animation" switch must exist;
- users may disable canvas auto-follow; animation must not reorder real project
  transactions;
- the final canvas always equals the authoritative project snapshot;
- a confirmed agent draft is one undoable transaction, not a replay of the
  animation.

## 5. Versioning

`anae-agent/1` covers this document and
[`agent-model-provider.md`](agent-model-provider.md). Adding an event type or
an optional payload field is compatible; renaming/removing a field or changing
the meaning of a sequence is a breaking change and bumps the generation string
reported by `GET /settings.contractVersion`.
