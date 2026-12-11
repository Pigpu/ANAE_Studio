import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AneApiError,
  createAneApiClient,
  type ApiFailure,
  type Revision,
  type SoundGraph,
} from "../../packages/anae-api-client/src/index.ts";

/* ------------------------------------------------------------------ */
/* Fake transport                                                      */
/* ------------------------------------------------------------------ */

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

interface FakeReply {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly json?: unknown;
  readonly bytes?: Uint8Array<ArrayBuffer>;
  readonly text?: string;
}

function fakeFetch(replies: readonly FakeReply[]): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const queue = [...replies];
  const transport = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init: init ?? {} });
    const reply = queue.shift();
    if (reply === undefined) throw new Error("unexpected fetch call");
    const headers = new Headers(reply.headers ?? {});
    const status = reply.status ?? 200;
    if (reply.json !== undefined) {
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify(reply.json), { status, headers });
    }
    const body = reply.bytes ?? new TextEncoder().encode(reply.text ?? "");
    return new Response(body, { status, headers });
  };
  return { fetch: transport as unknown as typeof fetch, calls };
}

function bodyOf(call: RecordedCall): unknown {
  const body = call.init.body;
  if (typeof body !== "string") throw new Error(`expected a JSON string body, got ${typeof body}`);
  return JSON.parse(body) as unknown;
}

function headerOf(call: RecordedCall, name: string): string | null {
  return new Headers(call.init.headers ?? {}).get(name);
}

function firstCall(calls: readonly RecordedCall[]): RecordedCall {
  const call = calls[0];
  assert.ok(call !== undefined, "expected at least one fetch call");
  return call;
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const revision: Revision = { graphId: "graph-1", graphRevision: 3, definitionRevision: 1 };

function graphFixture(): SoundGraph {
  return {
    schemaVersion: "0.2.0",
    graphId: "graph-1",
    revision: 3,
    seed: 42,
    layers: [],
    nodes: [],
    connections: [],
    timeline: [],
    output: null,
  };
}

/* ------------------------------------------------------------------ */
/* URL, envelope and request body mapping                              */
/* ------------------------------------------------------------------ */

test("defaults to the same-origin /api/anae/v1 base and unwraps the health envelope", async () => {
  const fake = fakeFetch([
    { json: { ok: true, value: { service: "anae-api/1", native: { loaded: true }, moduleCatalog: { count: 28 }, sessions: [] } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });
  assert.equal(client.baseUrl, "/api/anae/v1");

  const health = await client.health();
  assert.equal(health.service, "anae-api/1");
  assert.equal(health.native.loaded, true);
  assert.equal(health.moduleCatalog.count, 28);

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/healthz");
  assert.equal(call.init.method, "GET");
  assert.equal(headerOf(call, "accept"), "application/json");
  assert.equal(call.init.body, undefined);
});

test("accepts an absolute base URL (trailing slash and origin override) and encodes session ids", async () => {
  const payload = { ok: true, value: { revision, graph: graphFixture(), modules: [] } };
  const fake = fakeFetch([{ json: payload }, { json: payload }, { json: { ok: true, value: { service: "s", native: { loaded: false }, moduleCatalog: { count: 0 }, sessions: [] } } }]);
  const client = createAneApiClient({ baseUrl: "http://127.0.0.1:5199/api/anae/v1/", fetch: fake.fetch });
  assert.equal(client.baseUrl, "http://127.0.0.1:5199/api/anae/v1");

  await client.graph("session/with space");
  assert.equal(firstCall(fake.calls).url, "http://127.0.0.1:5199/api/anae/v1/projects/session%2Fwith%20space/graph");

  await client.graph("plain");
  assert.equal(fake.calls[1]?.url, "http://127.0.0.1:5199/api/anae/v1/projects/plain/graph");

  const originOnly = createAneApiClient({ baseUrl: "http://127.0.0.1:5000", fetch: fake.fetch });
  assert.equal(originOnly.baseUrl, "http://127.0.0.1:5000/api/anae/v1");
  await originOnly.health();
  assert.equal(fake.calls[2]?.url, "http://127.0.0.1:5000/api/anae/v1/healthz");
});

test("createProject POSTs a JSON body and returns the opened session summary", async () => {
  const value = { sessionId: "session-1", revision, graphId: "migration-plain", path: null };
  const fake = fakeFetch([{ json: { ok: true, value } }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const created = await client.createProject({ graphId: "migration-plain", seed: 7 });
  assert.deepEqual(created, value);

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects");
  assert.equal(call.init.method, "POST");
  assert.equal(headerOf(call, "content-type"), "application/json");
  assert.deepEqual(bodyOf(call), { graphId: "migration-plain", seed: 7 });
});

test("openProject posts the fixture path and keeps the diagnostics", async () => {
  const value = {
    sessionId: "session-2",
    revision: { graphId: "acceptance-plain", graphRevision: 2, definitionRevision: 0 },
    graphId: "acceptance-plain",
    path: "C:/sessions/plain.soundgraph.json",
    diagnostics: { diagnostics: [], revision: { graphId: "acceptance-plain", graphRevision: 2, definitionRevision: 0 } },
  };
  const fake = fakeFetch([{ json: { ok: true, value } }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const opened = await client.openProject("plain.soundgraph.json");
  assert.equal(opened.sessionId, "session-2");
  assert.deepEqual(opened.diagnostics, value.diagnostics);

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects/open");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(bodyOf(call), { path: "plain.soundgraph.json" });
});

test("modules and listProjects unwrap their array values", async () => {
  const module = {
    id: "anae.sine",
    version: "0.1.0",
    description: "Sine oscillator",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "frequency", description: "Frequency", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true }],
  };
  const fake = fakeFetch([
    { json: { ok: true, value: { modules: [module] } } },
    { json: { ok: true, value: { sessions: [{ sessionId: "s-1", revision, graphId: "g", path: null, closed: false }] } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const modules = await client.modules();
  assert.equal(modules.length, 1);
  assert.equal(modules[0]?.id, "anae.sine");
  assert.equal(firstCall(fake.calls).url, "/api/anae/v1/modules");

  const sessions = await client.listProjects();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.closed, false);
  assert.equal(fake.calls[1]?.url, "/api/anae/v1/projects");
});

/* ------------------------------------------------------------------ */
/* Commands, edits and events                                          */
/* ------------------------------------------------------------------ */

test("applyCommand posts operations, commandId and expectedRevision and returns graph+revision", async () => {
  const graph = graphFixture();
  const fake = fakeFetch([
    { json: { ok: true, value: { revision: { ...revision, graphRevision: 4 }, graph, replayed: false } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const result = await client.applyCommand("session-1", {
    operations: [{ type: "parameter.set", nodeId: "amp", parameterId: "gain", value: 0.2 }],
    commandId: "demo-1",
    expectedRevision: 3,
  });
  assert.equal(result.revision.graphRevision, 4);
  assert.equal(result.graph.graphId, "graph-1");
  assert.equal(result.replayed, false);

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects/session-1/commands");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(bodyOf(call), {
    operations: [{ type: "parameter.set", nodeId: "amp", parameterId: "gain", value: 0.2 }],
    commandId: "demo-1",
    expectedRevision: 3,
  });
});

test("commitEdit posts the edit ids and both expected revisions", async () => {
  const fake = fakeFetch([
    { json: { ok: true, value: { revision, graph: graphFixture(), definitions: [], receipt: { editId: "e-1" }, replayed: false } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const result = await client.commitEdit("session-1", {
    operations: [{ type: "node.remove", nodeId: "amp" }],
    editId: "e-1",
    expectedGraphRevision: 3,
    expectedDefinitionRevision: 1,
  });
  assert.deepEqual(result.receipt, { editId: "e-1" });

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects/session-1/edits");
  assert.deepEqual(bodyOf(call), {
    operations: [{ type: "node.remove", nodeId: "amp" }],
    editId: "e-1",
    expectedGraphRevision: 3,
    expectedDefinitionRevision: 1,
  });
});

test("save, undo and close map their JSON responses", async () => {
  const fake = fakeFetch([
    { json: { ok: true, value: { path: "C:/sessions/plain.soundgraph.json", bytes: 1024, sha256: "abc123", revision } } },
    { json: { ok: true, value: { revision: { ...revision, graphRevision: 2 }, graph: graphFixture(), receipt: null } } },
    { json: { ok: true, value: { sessionId: "session-1", closed: true } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const saved = await client.save("session-1", { path: "plain.soundgraph.json" });
  assert.equal(saved.bytes, 1024);
  assert.equal(saved.sha256, "abc123");
  assert.deepEqual(bodyOf(firstCall(fake.calls)), { path: "plain.soundgraph.json" });

  const undone = await client.undo("session-1");
  assert.equal(undone.revision.graphRevision, 2);
  assert.equal(fake.calls[1]?.url, "/api/anae/v1/projects/session-1/undo");

  const closed = await client.close("session-1");
  assert.equal(closed.closed, true);
  assert.equal(fake.calls[2]?.url, "/api/anae/v1/projects/session-1/close");
});

test("events sends the cursor as ?after and returns events plus lastSequence", async () => {
  const event = { sequence: 2, type: "graph.committed", revision, payload: {} };
  const page = { events: [event], lastSequence: 2, revision };
  const fake = fakeFetch([{ json: { ok: true, value: page } }, { json: { ok: true, value: page } }, { json: { ok: true, value: page } }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const first = await client.events("session-1");
  assert.equal(first.events.length, 1);
  assert.equal(first.lastSequence, 2);
  assert.equal(firstCall(fake.calls).url, "/api/anae/v1/projects/session-1/events?after=0");

  await client.events("session-1", 17);
  assert.equal(fake.calls[1]?.url, "/api/anae/v1/projects/session-1/events?after=17");

  // Invalid cursors collapse to the start of the log instead of being sent as NaN.
  await client.events("session-1", Number.NaN);
  assert.equal(fake.calls[2]?.url, "/api/anae/v1/projects/session-1/events?after=0");
});

/* ------------------------------------------------------------------ */
/* Error mapping                                                       */
/* ------------------------------------------------------------------ */

test("maps a 409 contract failure to AneApiError with the raw failure object", async () => {
  const failure: ApiFailure = {
    code: "REVISION_CONFLICT",
    message: "the project is at graph revision 4, not 3.",
    path: "/expectedRevision",
  };
  const fake = fakeFetch([{ status: 409, json: { ok: false, error: failure } }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  await assert.rejects(
    client.applyCommand("session-1", { operations: [{ type: "node.remove", nodeId: "amp" }], expectedRevision: 3 }),
    (error: unknown) => {
      assert.ok(error instanceof AneApiError);
      assert.equal(error.name, "AneApiError");
      assert.equal(error.status, 409);
      assert.equal(error.code, "REVISION_CONFLICT");
      assert.equal(error.path, "/expectedRevision");
      assert.equal(error.message, failure.message);
      assert.deepEqual(error.failure, failure);
      return true;
    },
  );
});

test("maps a 2xx response that still carries ok:false, and unreachable-JSON bodies", async () => {
  const fake = fakeFetch([
    { json: { ok: false, error: { code: "LOCKED_SCOPE", message: "the layer is locked." } } },
    { status: 500, text: "boom" },
    { status: 404, json: { ok: false, error: { code: "NOT_FOUND", message: "session is not open." } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  await assert.rejects(client.undo("session-1"), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 200);
    assert.equal(error.code, "LOCKED_SCOPE");
    assert.equal(error.path, undefined);
    return true;
  });

  await assert.rejects(client.graph("session-1"), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 500);
    assert.equal(error.code, "INTERNAL");
    assert.match(error.message, /HTTP 500/);
    assert.match(error.message, /boom/);
    return true;
  });

  await assert.rejects(client.project("gone"), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 404);
    assert.equal(error.code, "NOT_FOUND");
    return true;
  });
});

/* ------------------------------------------------------------------ */
/* WAV responses                                                       */
/* ------------------------------------------------------------------ */

const WAV_BYTES = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);

function wavHeaders(overrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    "content-type": "audio/wav",
    "X-ANAE-Graph-Id": "graph-1",
    "X-ANAE-Graph-Revision": "4",
    "X-ANAE-Definition-Revision": "1",
    "X-ANAE-Wav-Sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "X-ANAE-Frames": "12000",
    ...overrides,
  };
}

test("renderWav parses the revision/sha/frames headers and posts render options", async () => {
  const fake = fakeFetch([{ headers: wavHeaders(), bytes: WAV_BYTES }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const rendered = await client.renderWav("session-1", {
    durationSeconds: 0.25,
    channels: 1,
    sampleRate: 48000,
    expectedRevision: 3,
  });
  assert.ok(rendered.wav instanceof Blob);
  assert.equal(rendered.wav.type, "audio/wav");
  assert.equal(rendered.revision.graphId, "graph-1");
  assert.equal(rendered.revision.graphRevision, 4);
  assert.equal(rendered.revision.definitionRevision, 1);
  assert.equal(rendered.wavSha256, "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
  assert.equal(rendered.frames, 12000);
  assert.deepEqual(new Uint8Array(await rendered.wav.arrayBuffer()), WAV_BYTES);

  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects/session-1/render");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(bodyOf(call), { durationSeconds: 0.25, sampleRate: 48000, channels: 1, expectedRevision: 3 });
});

test("previewWav posts preview options to /preview and maps a 409 WAV failure", async () => {
  const fake = fakeFetch([
    { headers: wavHeaders({ "X-ANAE-Wav-Sha256": "sha-preview", "X-ANAE-Frames": "24000" }), bytes: WAV_BYTES },
    {
      status: 409,
      json: { ok: false, error: { code: "REVISION_CONFLICT", message: "stale expectedRevision.", path: "/expectedRevision" } },
    },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const preview = await client.previewWav("session-1", { durationSeconds: 0.5 });
  assert.equal(preview.wavSha256, "sha-preview");
  assert.equal(preview.frames, 24000);
  const call = firstCall(fake.calls);
  assert.equal(call.url, "/api/anae/v1/projects/session-1/preview");
  assert.deepEqual(bodyOf(call), { durationSeconds: 0.5 });

  await assert.rejects(client.renderWav("session-1", { expectedRevision: 99 }), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 409);
    assert.equal(error.code, "REVISION_CONFLICT");
    assert.equal(error.path, "/expectedRevision");
    return true;
  });
});

test("a successful WAV response without X-ANAE headers is a protocol failure", async () => {
  const fake = fakeFetch([{ headers: { "content-type": "audio/wav" }, bytes: WAV_BYTES }]);
  const client = createAneApiClient({ fetch: fake.fetch });

  await assert.rejects(client.renderWav("session-1"), (error: unknown) => {
    assert.ok(error instanceof AneApiError);
    assert.equal(error.status, 0);
    assert.equal(error.code, "INTERNAL");
    assert.match(error.message, /X-ANAE/);
    return true;
  });
});

/* ------------------------------------------------------------------ */
/* Remaining read/analysis endpoints                                   */
/* ------------------------------------------------------------------ */

test("project, analyze and renderMetadata map their JSON projections", async () => {
  const fake = fakeFetch([
    { json: { ok: true, value: { sessionId: "session-1", revision, graphId: "graph-1", path: null, snapshot: {}, samples: {} } } },
    {
      json: {
        ok: true,
        value: {
          revision,
          frames: 12000,
          channels: 1,
          sampleRate: 48000,
          durationSeconds: 0.25,
          peak: 0.12,
          rms: 0.08,
          frequencyEstimateHz: 220.0127,
          wavSha256: "abc",
        },
      },
    },
    { json: { ok: true, value: { revision, revisionAfter: revision, channels: 1, frames: 12000, wavSha256: "abc" } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const info = await client.project("session-1");
  assert.equal(info.sessionId, "session-1");

  const analysis = await client.analyze("session-1", { durationSeconds: 0.25 });
  assert.equal(analysis.frequencyEstimateHz, 220.0127);
  assert.equal(analysis.channels, 1);

  const metadata = await client.renderMetadata("session-1", { durationSeconds: 0.25 });
  assert.equal(metadata.frames, 12000);
  assert.equal(metadata.wavSha256, "abc");

  assert.equal(fake.calls[0]?.url, "/api/anae/v1/projects/session-1");
  assert.equal(fake.calls[1]?.url, "/api/anae/v1/projects/session-1/analyze");
  assert.deepEqual(bodyOf(fake.calls[2] as RecordedCall), { durationSeconds: 0.25 });
  assert.equal(fake.calls[2]?.url, "/api/anae/v1/projects/session-1/render/metadata");
});

test("code editor methods use documented routes and payloads", async () => {
  const completedRevision: Revision = { graphId: "graph-1", graphRevision: 4, definitionRevision: 1 };
  const fake = fakeFetch([
    { json: { ok: true, value: { language: "python", dialect: "anae-python/1", source: "import anae\n", revision, modules: [] } } },
    { json: { ok: true, value: { valid: true, dialect: "anae-python/1", sourceLength: 12, diagnostics: [] } } },
    {
      json: {
        ok: true,
        value: {
          context: { kind: "module", token: "no" },
          replaceStart: 1,
          replaceEnd: 3,
          items: [{ label: "noise.white", kind: "module", detail: "anae.white-noise@0.1.0", documentation: "", insertText: "noise.white", sortText: "noise.white" }],
        },
      },
    },
    { json: { ok: true, value: { valid: true, dialect: "anae-python/1", sourceLength: 12, diagnostics: [], graph: graphFixture(), stats: { nodes: 0, connections: 0, definitions: 0, samples: 0, layers: 0 } } } },
    { json: { ok: true, value: { revision: completedRevision, graph: graphFixture(), receipt: null, applied: { operations: 1 }, sourceRevision: revision } } },
  ]);
  const client = createAneApiClient({ fetch: fake.fetch });

  const code = await client.code("session-1");
  assert.equal(code.dialect, "anae-python/1");
  assert.equal(code.source, "import anae\n");
  assert.equal(fake.calls[0]?.url, "/api/anae/v1/projects/session-1/code");

  const validation = await client.validateCode("session-1", { source: "import anae\n" });
  assert.equal(validation.valid, true);
  assert.deepEqual(bodyOf(fake.calls[1] as RecordedCall), { source: "import anae\n" });

  const completion = await client.completeCode("session-1", { source: "no", offset: 2 });
  assert.equal(completion.items[0]?.label, "noise.white");
  assert.deepEqual(bodyOf(fake.calls[2] as RecordedCall), { source: "no", offset: 2 });

  const preview = await client.previewCode("session-1", { source: "import anae\n" });
  assert.equal(preview.valid, true);
  assert.equal(fake.calls[3]?.url, "/api/anae/v1/projects/session-1/code/preview");

  const applied = await client.applyCode("session-1", {
    source: "import anae\n",
    expectedRevision: 3,
    commandId: "editor-apply",
  });
  assert.equal(applied.revision.graphRevision, 4);
  assert.deepEqual(bodyOf(fake.calls[4] as RecordedCall), {
    source: "import anae\n",
    expectedRevision: 3,
    commandId: "editor-apply",
  });
  assert.equal(fake.calls[4]?.url, "/api/anae/v1/projects/session-1/code/apply");
});

test("rejects empty command/edit operations and empty session ids before fetching", async () => {
  const fake = fakeFetch([]);
  const client = createAneApiClient({ fetch: fake.fetch });

  await assert.rejects(client.applyCommand("session-1", { operations: [] }), TypeError);
  await assert.rejects(client.commitEdit("session-1", { operations: [] }), TypeError);
  await assert.rejects(client.graph("   "), TypeError);
  assert.equal(fake.calls.length, 0);
});
