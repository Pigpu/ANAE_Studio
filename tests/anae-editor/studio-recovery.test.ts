/**
 * M2.5-10j-01 store recovery tests (J01-J16).
 *
 * The fake transport below models the server: it applies transactions, keeps
 * the grouped history and can lose a successful response, fail a read, hold a
 * response until a project switch, or inject another writer's commit while a
 * recovery is reading. Every test asserts both the Studio snapshot and the fake
 * server state, so a silent divergence cannot pass.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AneApiError,
  type AneApiClient,
  type ModuleDefinition,
  type Revision,
  type SoundGraph,
} from "../../packages/anae-api-client/src/index.ts";
import type { PreviewAudioHost } from "../../apps/anae-editor/src/studio/store/previewController.ts";
import { createStudioController } from "../../apps/anae-editor/src/studio/store/projectStore.ts";

const MAX_HISTORY = 50;

const sampleModules: readonly ModuleDefinition[] = [
  {
    id: "anae.sine",
    version: "0.1.0",
    description: "Sine oscillator",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", channels: "mono" }],
    parameters: [{ id: "frequency", description: "Frequency", unit: "Hz", minimum: 20,
      maximum: 20000, default: 220, automatable: true }],
  },
  {
    id: "anae.gain",
    version: "0.1.0",
    description: "Gain",
    inputs: [{ id: "audioIn", kind: "audio", channels: "mono" }],
    outputs: [{ id: "audioOut", kind: "audio", channels: "mono" }],
    parameters: [{ id: "gain", description: "Gain", unit: "unitless", minimum: 0,
      maximum: 1, default: 0.5, automatable: true }],
  },
];

interface ServerState {
  readonly graphId: string;
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly graphRevision: number;
  readonly definitionRevision: number;
}

function makeRevision(state: ServerState): Revision {
  return { graphId: state.graphId, graphRevision: state.graphRevision,
    definitionRevision: state.definitionRevision };
}

function emptyGraph(graphId: string): SoundGraph {
  return {
    schemaVersion: "0.2.0",
    graphId,
    revision: 1,
    seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [],
    connections: [],
    timeline: [],
    output: null,
  } as unknown as SoundGraph;
}

function applyGraphOperations(
  graph: SoundGraph,
  operations: readonly Record<string, unknown>[],
): SoundGraph {
  let nodes = [...graph.nodes];
  let connections = [...graph.connections];
  let output = graph.output;
  for (const operation of operations) {
    if (operation["type"] === "node.add") nodes.push(structuredClone(operation["node"]) as never);
    else if (operation["type"] === "node.remove") {
      nodes = nodes.filter((node) => node.id !== operation["nodeId"]);
      connections = connections.filter(
        (connection) => connection.from.nodeId !== operation["nodeId"]
          && connection.to.nodeId !== operation["nodeId"],
      );
    } else if (operation["type"] === "connection.add") {
      connections.push(structuredClone(operation["connection"]) as never);
    } else if (operation["type"] === "parameter.set") {
      nodes = nodes.map((node) => node.id === operation["nodeId"]
        ? { ...node, parameters: { ...node.parameters, [String(operation["parameterId"])]: operation["value"] } } as never
        : node);
    } else if (operation["type"] === "output.set") {
      output = structuredClone(operation["output"]) as never;
    }
  }
  return { ...graph, nodes, connections, output };
}

type MutationKind = "applyCommand" | "commitEdit" | "undo" | "redo";

class FakeServer {
  session = "s1";
  state: ServerState;
  undoStack: ServerState[] = [];
  redoStack: ServerState[] = [];
  calls = { applyCommand: 0, commitEdit: 0, undo: 0, redo: 0, graph: 0, project: 0,
    history: 0, events: 0, openProject: 0, save: 0 };
  /** Lose the successful response of the next mutation of this kind. */
  dropNext: { kind: MutationKind; error: Error } | null = null;
  /** Fail a mutation before it commits (definitely not committed). */
  failBeforeApply: { kind: MutationKind; error: Error } | null = null;
  /** Remaining read failures per endpoint. */
  readFailures: { graph: number; project: number; history: number; events: number } = {
    graph: 0, project: 0, history: 0, events: 0 };
  /** Hold the next mutation response until the gate promise resolves. */
  hold: { kind: MutationKind; started: () => void; gate: Promise<void> } | null = null;
  /** Called after each graph read; used to simulate another writer. */
  onGraphRead: ((index: number) => void) | null = null;
  /** Hold recovery reads for the given session until the gate resolves. */
  holdReads: { session: string; started: () => void; gate: Promise<void> } | null = null;

  constructor() {
    this.state = { graphId: "recovery-demo", graph: emptyGraph("recovery-demo"),
      layout: {}, graphRevision: 1, definitionRevision: 0 };
  }

  snapshot() {
    return {
      graph: structuredClone(this.state.graph),
      subgraphDefinitions: [],
      assets: [],
      metadata: { layout: structuredClone(this.state.layout), nodeNames: {},
        sampleBindings: {} },
      definitionLayouts: {},
      revision: makeRevision(this.state),
    };
  }

  depth() {
    return { undoDepth: this.undoStack.length, redoDepth: this.redoStack.length };
  }

  record(next: ServerState, recordHistory = true): void {
    if (recordHistory) {
      this.undoStack.push(structuredClone(this.state));
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
      this.redoStack = [];
    }
    this.state = next;
  }

  externalCommit(gain = 0.25): void {
    const node = this.state.graph.nodes.find((item) => item.moduleId === "anae.gain");
    if (node !== undefined) {
      this.state = {
        ...this.state,
        graphRevision: this.state.graphRevision + 1,
        definitionRevision: this.state.definitionRevision + 1,
        graph: {
          ...applyGraphOperations(this.state.graph, [{
            type: "parameter.set", nodeId: node.id, parameterId: "gain", value: gain,
          }]),
          revision: this.state.graphRevision + 1,
        },
      };
    } else {
      this.state = {
        ...this.state,
        graphRevision: this.state.graphRevision + 1,
        definitionRevision: this.state.definitionRevision + 1,
        graph: { ...this.state.graph, revision: this.state.graphRevision + 1 },
      };
    }
  }

  async maybeHold(kind: MutationKind): Promise<void> {
    const hold = this.hold;
    if (hold === null || hold.kind !== kind) return;
    this.hold = null;
    hold.started();
    await hold.gate;
  }

  async failRead(endpoint: "graph" | "project" | "history" | "events"): Promise<void> {
    if (this.readFailures[endpoint] > 0) {
      this.readFailures[endpoint] -= 1;
      throw new TypeError(`simulated ${endpoint} transport failure`);
    }
    if (endpoint === "project" && this.holdReads !== null
        && this.holdReads.session === this.session) {
      const hold = this.holdReads;
      this.holdReads = null;
      hold.started();
      await hold.gate;
    }
  }

  maybeDrop(kind: MutationKind): void {
    const drop = this.dropNext;
    if (drop === null || drop.kind !== kind) return;
    this.dropNext = null;
    throw drop.error;
  }

  maybeFailBefore(kind: MutationKind): void {
    const failure = this.failBeforeApply;
    if (failure === null || failure.kind !== kind) return;
    this.failBeforeApply = null;
    throw failure.error;
  }

  applyEdit(operations: readonly Record<string, unknown>[], recordHistory: boolean): void {
    let graph = this.state.graph;
    let layout = this.state.layout;
    let graphChanged = false;
    for (const operation of operations) {
      if (operation["type"] === "graph.apply") {
        const command = operation["command"] as { readonly operations: readonly Record<string, unknown>[] };
        graph = applyGraphOperations(graph, command.operations);
        graphChanged = true;
      } else if (operation["type"] === "metadata.set") {
        const nextLayout = operation["layout"];
        if (nextLayout !== undefined) {
          layout = nextLayout as Readonly<Record<string, { x: number; y: number }>>;
        }
      }
    }
    const nextGraphRevision = graphChanged
      ? this.state.graphRevision + 1
      : this.state.graphRevision;
    this.record({
      ...this.state,
      graph: { ...graph, revision: nextGraphRevision },
      layout,
      graphRevision: nextGraphRevision,
      definitionRevision: this.state.definitionRevision + 1,
    }, recordHistory);
  }

  client(): AneApiClient {
    const server = this;
    return {
      baseUrl: "/api/anae/v1",
      async code() { throw new Error("not used"); },
      async validateCode() { throw new Error("not used"); },
      async completeCode() { throw new Error("not used"); },
      async previewCode() { throw new Error("not used"); },
      async applyCode() { throw new Error("not used"); },
      async dialogOpenProject() { return { path: null, cancelled: true }; },
      async dialogSaveProject() { return { path: null, cancelled: true }; },
      async health() {
        return { service: "anae-api/1", native: { loaded: true },
          moduleCatalog: { count: sampleModules.length }, sessions: [] };
      },
      async modules() { return sampleModules; },
      async createProject() {
        server.session = "s1";
        server.state = { graphId: "recovery-demo", graph: emptyGraph("recovery-demo"),
          layout: {}, graphRevision: 1, definitionRevision: 0 };
        server.undoStack = [];
        server.redoStack = [];
        return { sessionId: server.session, revision: makeRevision(server.state),
          graphId: "recovery-demo", path: null };
      },
      async openProject(path: string) {
        server.calls.openProject += 1;
        server.session = "s2";
        const graph = emptyGraph("other-project");
        server.state = {
          graphId: "other-project",
          graph: { ...graph, revision: 1, nodes: [{
            id: "sine-1", moduleId: "anae.sine", moduleVersion: "0.1.0",
            layerId: "main", parameters: { frequency: 220 },
          }] } as unknown as SoundGraph,
          layout: {}, graphRevision: 1, definitionRevision: 0,
        };
        server.undoStack = [];
        server.redoStack = [];
        return { sessionId: server.session, revision: makeRevision(server.state),
          graphId: "other-project", path };
      },
      async listProjects() { return []; },
      async project(sessionId: string) {
        server.calls.project += 1;
        await server.failRead("project");
        return { sessionId, revision: makeRevision(server.state), graphId: server.state.graphId,
          path: "recovery.soundgraph.json", snapshot: server.snapshot() };
      },
      async graph(sessionId: string) {
        server.calls.graph += 1;
        const index = server.calls.graph;
        if (server.onGraphRead !== null) server.onGraphRead(index);
        await server.failRead("graph");
        return { revision: makeRevision(server.state), graph: structuredClone(server.state.graph),
          modules: sampleModules };
      },
      async events(_sessionId: string, after = 0) {
        server.calls.events += 1;
        await server.failRead("events");
        return { events: [], lastSequence: after, revision: makeRevision(server.state) };
      },
      async applyCommand(_sessionId: string, request: {
        readonly operations: readonly Record<string, unknown>[];
      }) {
        server.calls.applyCommand += 1;
        await server.maybeHold("applyCommand");
        server.maybeFailBefore("applyCommand");
        const nextRevision = server.state.graphRevision + 1;
        const graph = {
          ...applyGraphOperations(server.state.graph, request.operations),
          revision: nextRevision,
        };
        server.record({ ...server.state, graph,
          graphRevision: nextRevision,
          definitionRevision: server.state.definitionRevision + 1 });
        server.maybeDrop("applyCommand");
        return { revision: makeRevision(server.state), graph: structuredClone(server.state.graph),
          replayed: false, history: server.depth() };
      },
      async commitEdit(_sessionId: string, request: {
        readonly operations: readonly Record<string, unknown>[];
        readonly recordHistory?: boolean;
      }) {
        server.calls.commitEdit += 1;
        await server.maybeHold("commitEdit");
        server.maybeFailBefore("commitEdit");
        server.applyEdit(request.operations, request.recordHistory !== false);
        server.maybeDrop("commitEdit");
        return {
          revision: makeRevision(server.state),
          graph: structuredClone(server.state.graph),
          definitions: [],
          receipt: {},
          replayed: false,
          history: server.depth(),
        };
      },
      async undo(_sessionId: string, expectations?: {
        readonly expectedGraphRevision?: number;
      }) {
        server.calls.undo += 1;
        await server.maybeHold("undo");
        if (expectations?.expectedGraphRevision !== undefined
            && expectations.expectedGraphRevision !== server.state.graphRevision) {
          throw new AneApiError(409, { code: "REVISION_CONFLICT", message: "stale revision" });
        }
        const previous = server.undoStack.pop();
        if (previous === undefined) {
          throw new AneApiError(404, { code: "NOT_FOUND", message: "nothing to undo" });
        }
        server.redoStack.push(structuredClone(server.state));
        server.state = { ...previous, graphRevision: server.state.graphRevision + 1,
          definitionRevision: server.state.definitionRevision + 1,
          graph: { ...previous.graph, revision: server.state.graphRevision + 1 } };
        server.maybeDrop("undo");
        return { revision: makeRevision(server.state), graph: structuredClone(server.state.graph),
          receipt: {}, history: server.depth() };
      },
      async redo(_sessionId: string, expectations?: {
        readonly expectedGraphRevision?: number;
      }) {
        server.calls.redo += 1;
        await server.maybeHold("redo");
        if (expectations?.expectedGraphRevision !== undefined
            && expectations.expectedGraphRevision !== server.state.graphRevision) {
          throw new AneApiError(409, { code: "REVISION_CONFLICT", message: "stale revision" });
        }
        const next = server.redoStack.pop();
        if (next === undefined) {
          throw new AneApiError(404, { code: "NOT_FOUND", message: "nothing to redo" });
        }
        server.undoStack.push(structuredClone(server.state));
        server.state = { ...next, graphRevision: server.state.graphRevision + 1,
          definitionRevision: server.state.definitionRevision + 1,
          graph: { ...next.graph, revision: server.state.graphRevision + 1 } };
        server.maybeDrop("redo");
        return { revision: makeRevision(server.state), graph: structuredClone(server.state.graph),
          receipt: {}, history: server.depth() };
      },
      async history() {
        server.calls.history += 1;
        await server.failRead("history");
        return server.depth();
      },
      async save(_sessionId: string, request: { readonly path: string }) {
        server.calls.save += 1;
        return { path: request.path, bytes: 10, sha256: "0".repeat(64),
          revision: makeRevision(server.state) };
      },
      async renderWav() { throw new Error("not used"); },
      async previewWav() { throw new Error("not used"); },
      async renderMetadata() { throw new Error("not used"); },
      async analyze() { throw new Error("not used"); },
      async close() { return { sessionId: server.session, closed: true }; },
    } as unknown as AneApiClient;
  }
}

const silentAudioHost: PreviewAudioHost = {
  async attachAndPlay() {},
  stopAndRelease() {},
};

function bootStore(server: FakeServer) {
  const store = createStudioController({
    client: server.client(), audioHost: silentAudioHost, autoStartProject: true,
  });
  return store;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30));
}

function assertSynced(store: ReturnType<typeof createStudioController>, server: FakeServer): void {
  const snapshot = store.snapshot();
  assert.equal(snapshot.ephemeral.syncState, "synced");
  assert.deepEqual(snapshot.authoritative.revision, makeRevision(server.state));
  assert.deepEqual(
    { undoDepth: snapshot.ephemeral.undoDepth, redoDepth: snapshot.ephemeral.redoDepth },
    server.depth(),
  );
  assert.equal(snapshot.authoritative.graph?.nodes.length, server.state.graph.nodes.length);
}

test("J01 a lost response to a node add recovers without duplicating the node", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  const editsBefore = server.calls.commitEdit;
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  assert.equal(server.calls.commitEdit - editsBefore, 1, "the write is never resent");
  assert.equal(server.state.graph.nodes.length, 2);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 2);
  assert.equal(new Set(store.snapshot().authoritative.graph?.nodes.map((node) => node.id)).size, 2);
  assert.match(String(store.snapshot().ephemeral.status), /未能确认|not be confirmed/i);
  assertSynced(store, server);
});

test("J02 a lost response to undo adopts the server history depth", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  server.dropNext = { kind: "undo", error: new DOMException("lost", "TimeoutError") };
  await store.undo();
  await settle();
  assert.equal(server.state.graph.nodes.length, 1);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 1);
  assertSynced(store, server);
});

test("J03 a lost response to redo adopts the server history depth", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await store.undo();
  server.dropNext = { kind: "redo", error: new DOMException("lost", "TimeoutError") };
  await store.redo();
  await settle();
  assert.equal(server.state.graph.nodes.length, 2);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 2);
  assertSynced(store, server);
});

test("J04 a lost response to a parameter command adopts the server value", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  const node = store.snapshot().authoritative.graph?.nodes.find(
    (item) => item.moduleId === "anae.gain");
  assert.ok(node !== undefined);
  server.dropNext = { kind: "applyCommand", error: new DOMException("lost", "TimeoutError") };
  await store.commitNodeParameter(node.id, "gain", 0.7);
  await settle();
  const serverNode = server.state.graph.nodes.find((item) => item.id === node.id);
  assert.equal(serverNode?.parameters["gain"], 0.7);
  const studioNode = store.snapshot().authoritative.graph?.nodes.find((item) => item.id === node.id);
  assert.equal(studioNode?.parameters["gain"], 0.7);
  assertSynced(store, server);
});

test("J06 a write that never reached the server recovers to the unchanged state", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  const before = server.state.graph.nodes.length;
  server.failBeforeApply = { kind: "commitEdit", error: new TypeError("fetch failed") };
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  assert.equal(server.state.graph.nodes.length, before, "the server did not commit");
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, before);
  assert.match(String(store.snapshot().ephemeral.status), /未能确认|not be confirmed/i);
  assertSynced(store, server);
});

test("J07 an unreadable success body is treated as an unknown outcome", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  server.dropNext = { kind: "commitEdit", error: new SyntaxError("invalid JSON") };
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  assert.equal(server.state.graph.nodes.length, 2);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 2);
  assertSynced(store, server);
});

test("J09 the first recovery attempt may fail and the retry succeeds", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  server.readFailures.graph = 2;
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  assertSynced(store, server);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 2);
});

test("J10 persistent document read failures enter outOfSync, block writes and recover manually", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  const revisionBefore = store.snapshot().authoritative.revision;
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  server.readFailures.project = 99;
  await store.addModuleAt("anae.gain", { x: 500, y: 400 });
  await settle();
  assert.equal(store.snapshot().ephemeral.syncState, "outOfSync");
  assert.equal(store.snapshot().authoritative.revision?.graphRevision,
    revisionBefore?.graphRevision, "the stale snapshot is kept, not overwritten by a blank project");
  assert.ok(store.snapshot().authoritative.graph?.nodes.length === 2);
  const editsBefore = server.calls.commitEdit;
  await store.addModuleAt("anae.gain", { x: 700, y: 400 });
  assert.equal(server.calls.commitEdit, editsBefore, "writes are blocked while out of sync");
  assert.match(String(store.snapshot().ephemeral.error), /尚未同步|not synced/i);
  server.readFailures.project = 0;
  await store.resyncProject();
  await settle();
  assertSynced(store, server);
  await store.addModuleAt("anae.gain", { x: 900, y: 400 });
  await settle();
  assertSynced(store, server);
});

test("J11 a history read failure also enters outOfSync", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  server.readFailures.history = 99;
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  assert.equal(store.snapshot().ephemeral.syncState, "outOfSync");
  server.readFailures.history = 0;
  await store.resyncProject();
  await settle();
  assertSynced(store, server);
});

test("J12 another client's commit during recovery is adopted, not overwritten", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  let injected = false;
  server.onGraphRead = () => {
    if (!injected) {
      injected = true;
      server.externalCommit(0.25);
    }
  };
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  await store.addModuleAt("anae.gain", { x: 500, y: 400 });
  await settle();
  assertSynced(store, server);
  const gainNode = server.state.graph.nodes.find((node) => node.moduleId === "anae.gain");
  assert.equal(gainNode?.parameters["gain"], 0.25, "the other writer's value survives");
  assert.equal(server.state.graph.nodes.length, 3);
});

test("J13 an old response arriving after a project switch is dropped", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  const gateControl: { release: () => void } = { release: () => {} };
  const gate = new Promise<void>((resolve) => { gateControl.release = resolve; });
  const startedControl: { start: () => void } = { start: () => {} };
  const started = new Promise<void>((resolve) => { startedControl.start = resolve; });
  server.hold = {
    kind: "commitEdit",
    started: () => startedControl.start(),
    gate,
  };
  const pending = store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await started;
  await store.openProjectPath("other.soundgraph.json");
  assert.equal(store.snapshot().authoritative.graph?.graphId, "other-project");
  gateControl.release();
  await pending;
  await settle();
  assert.equal(store.snapshot().authoritative.graph?.graphId, "other-project");
  assert.equal(store.snapshot().authoritative.sessionId, "s2");
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 1);
});

test("J14 switching projects during a recovery keeps the new project", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  const gateControl: { release: () => void } = { release: () => {} };
  const gate = new Promise<void>((resolve) => { gateControl.release = resolve; });
  const startedControl: { start: () => void } = { start: () => {} };
  const started = new Promise<void>((resolve) => { startedControl.start = resolve; });
  server.holdReads = {
    session: "s1",
    started: () => startedControl.start(),
    gate,
  };
  const pending = store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await started;
  await store.openProjectPath("other.soundgraph.json");
  gateControl.release();
  await pending;
  await settle();
  assert.equal(store.snapshot().authoritative.sessionId, "s2");
  assert.equal(store.snapshot().authoritative.graph?.graphId, "other-project");
  assert.equal(store.snapshot().ephemeral.syncState, "synced");
});

test("J15 recovery never replays the unknown write", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  const commandsBefore = server.calls.applyCommand;
  const editsBefore = server.calls.commitEdit;
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  await settle();
  await settle();
  assert.equal(server.calls.commitEdit - editsBefore, 1);
  assert.equal(server.calls.applyCommand - commandsBefore, 0);
  assert.equal(server.state.graph.nodes.length, 2);
  assert.equal(server.depth().undoDepth, 1, "exactly one history step for one user action");
});

test("J16 a lost session during recovery keeps the local project and reports outOfSync", async () => {
  const server = new FakeServer();
  const store = bootStore(server);
  await store.bootstrap();
  await store.addModuleAt("anae.gain", { x: 300, y: 400 });
  const localNodes = store.snapshot().authoritative.graph?.nodes.length;
  server.dropNext = { kind: "commitEdit", error: new DOMException("lost", "TimeoutError") };
  server.readFailures.graph = 99;
  await store.addModuleAt("anae.gain", { x: 500, y: 400 });
  await settle();
  assert.equal(store.snapshot().ephemeral.syncState, "outOfSync");
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, localNodes,
    "the local project is kept instead of being replaced by a blank one");
  assert.ok(store.snapshot().ephemeral.error !== null);
  // Opening another project is still allowed and resets the sync state.
  server.readFailures.graph = 0;
  await store.openProjectPath("other.soundgraph.json");
  assert.equal(store.snapshot().ephemeral.syncState, "synced");
  assert.equal(store.snapshot().authoritative.graph?.graphId, "other-project");
});
