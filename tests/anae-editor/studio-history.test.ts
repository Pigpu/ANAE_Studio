/**
 * M2.5-10h store history: one user action = one atomic document transaction,
 * and the store mirrors the authoritative history depth from the server instead
 * of guessing it.
 *
 * The fake client below is a small server model: it applies document
 * transactions atomically, keeps a grouped history with the same 50-entry cap,
 * echoes `history` on every mutation and supports undo/redo with revision
 * expectations. The tests assert both the store state and the server state, so
 * a silent divergence cannot pass.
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

function makeRevision(graphRevision: number, definitionRevision = 0): Revision {
  return { graphId: "history-demo", graphRevision, definitionRevision };
}

const sampleModules: readonly ModuleDefinition[] = [
  {
    id: "anae.sine",
    version: "0.1.0",
    description: "Sine oscillator",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", channels: "mono" }],
    parameters: [
      { id: "frequency", description: "Frequency", unit: "Hz", minimum: 20,
        maximum: 20000, default: 220, automatable: true },
    ],
  },
  {
    id: "anae.gain",
    version: "0.1.0",
    description: "Gain",
    inputs: [{ id: "audioIn", kind: "audio", channels: "mono" }],
    outputs: [{ id: "audioOut", kind: "audio", channels: "mono" }],
    parameters: [
      { id: "gain", description: "Gain", unit: "unitless", minimum: 0, maximum: 1,
        default: 0.5, automatable: true },
    ],
  },
];

interface ServerState {
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly graphRevision: number;
  readonly definitionRevision: number;
}

function emptyGraph(): SoundGraph {
  return {
    schemaVersion: "0.2.0",
    graphId: "history-demo",
    revision: 1,
    seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [],
    connections: [],
    timeline: [],
    output: null,
  } as unknown as SoundGraph;
}

function cloneState(state: ServerState): ServerState {
  return structuredClone(state);
}

function createFakeServer() {
  let state: ServerState = {
    graph: emptyGraph(),
    layout: {},
    graphRevision: 1,
    definitionRevision: 0,
  };
  let undoStack: ServerState[] = [];
  let redoStack: ServerState[] = [];
  let editCalls = 0;
  let commandCalls = 0;
  let undoCalls = 0;
  let redoCalls = 0;
  let externalEdits = 0;
  const lastEditOperations: unknown[] = [];

  const snapshot = () => ({
    graph: structuredClone(state.graph),
    subgraphDefinitions: [],
    assets: [],
    metadata: { layout: structuredClone(state.layout), nodeNames: {}, sampleBindings: {} },
    definitionLayouts: {},
    revision: makeRevision(state.graphRevision, state.definitionRevision),
  });

  const record = (next: ServerState, recordHistory: boolean): void => {
    if (recordHistory) {
      undoStack.push(cloneState(state));
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack = [];
    }
    state = next;
  };

  const applyGraphOperations = (
    graph: SoundGraph,
    operations: readonly Record<string, unknown>[],
  ): SoundGraph => {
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
  };

  const client = {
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
      state = { graph: emptyGraph(), layout: {}, graphRevision: 1, definitionRevision: 0 };
      undoStack = [];
      redoStack = [];
      return { sessionId: "history-session", revision: makeRevision(1), graphId: "history-demo", path: null };
    },
    async openProject(path: string) {
      undoStack = [];
      redoStack = [];
      return { sessionId: "history-session", revision: makeRevision(state.graphRevision), graphId: "history-demo", path };
    },
    async listProjects() { return []; },
    async project() {
      return { sessionId: "history-session", snapshot: snapshot(),
        samples: [], revision: makeRevision(state.graphRevision, state.definitionRevision) };
    },
    async graph() {
      return { revision: makeRevision(state.graphRevision, state.definitionRevision),
        graph: structuredClone(state.graph), modules: sampleModules };
    },
    async events(_sessionId: string, after = 0) {
      return { events: [], lastSequence: after,
        revision: makeRevision(state.graphRevision, state.definitionRevision) };
    },
    async applyCommand(_sessionId: string, request: {
      readonly operations: readonly Record<string, unknown>[];
    }) {
      commandCalls += 1;
      const graph = applyGraphOperations(state.graph, request.operations);
      const next: ServerState = {
        ...state, graph,
        graphRevision: state.graphRevision + 1,
        definitionRevision: state.definitionRevision + 1,
      };
      record(next, true);
      return { revision: makeRevision(state.graphRevision, state.definitionRevision),
        graph: structuredClone(state.graph), replayed: false,
        history: { undoDepth: undoStack.length, redoDepth: redoStack.length } };
    },
    async commitEdit(_sessionId: string, request: {
      readonly operations: readonly Record<string, unknown>[];
      readonly recordHistory?: boolean;
    }) {
      editCalls += 1;
      lastEditOperations.length = 0;
      lastEditOperations.push(...request.operations);
      let graph = state.graph;
      let layout = state.layout;
      let graphChanged = false;
      for (const operation of request.operations) {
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
      const next: ServerState = {
        ...state, graph, layout,
        graphRevision: graphChanged ? state.graphRevision + 1 : state.graphRevision,
        definitionRevision: state.definitionRevision + 1,
      };
      record(next, request.recordHistory !== false);
      return {
        revision: makeRevision(state.graphRevision, state.definitionRevision),
        graph: structuredClone(state.graph),
        definitions: [],
        receipt: {},
        replayed: false,
        history: { undoDepth: undoStack.length, redoDepth: redoStack.length },
      };
    },
    async undo(_sessionId: string, expectations?: {
      readonly expectedGraphRevision?: number;
      readonly expectedDefinitionRevision?: number;
    }) {
      undoCalls += 1;
      if (expectations?.expectedGraphRevision !== undefined
          && expectations.expectedGraphRevision !== state.graphRevision) {
        throw new AneApiError(409, { code: "REVISION_CONFLICT", message: "stale graph revision" });
      }
      const previous = undoStack.pop();
      if (previous === undefined) {
        throw new AneApiError(404, { code: "NOT_FOUND", message: "There is no earlier workspace state to undo." });
      }
      redoStack.push(cloneState(state));
      state = { ...previous, graphRevision: state.graphRevision + 1,
        definitionRevision: state.definitionRevision + 1 };
      return { revision: makeRevision(state.graphRevision, state.definitionRevision),
        graph: structuredClone(state.graph), receipt: {},
        history: { undoDepth: undoStack.length, redoDepth: redoStack.length } };
    },
    async redo(_sessionId: string, expectations?: {
      readonly expectedGraphRevision?: number;
    }) {
      redoCalls += 1;
      if (expectations?.expectedGraphRevision !== undefined
          && expectations.expectedGraphRevision !== state.graphRevision) {
        throw new AneApiError(409, { code: "REVISION_CONFLICT", message: "stale graph revision" });
      }
      const next = redoStack.pop();
      if (next === undefined) {
        throw new AneApiError(404, { code: "NOT_FOUND", message: "There is no undone workspace state to redo." });
      }
      undoStack.push(cloneState(state));
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      state = { ...next, graphRevision: state.graphRevision + 1,
        definitionRevision: state.definitionRevision + 1 };
      return { revision: makeRevision(state.graphRevision, state.definitionRevision),
        graph: structuredClone(state.graph), receipt: {},
        history: { undoDepth: undoStack.length, redoDepth: redoStack.length } };
    },
    async history() {
      return { undoDepth: undoStack.length, redoDepth: redoStack.length };
    },
    async save() { throw new Error("not used"); },
    async renderWav() { throw new Error("not used"); },
    async previewWav() { throw new Error("not used"); },
    async renderMetadata() { throw new Error("not used"); },
    async analyze() { throw new Error("not used"); },
    async close() { return { sessionId: "history-session", closed: true }; },
  } as unknown as AneApiClient;

  return {
    client,
    state: () => ({
      graphRevision: state.graphRevision,
      definitionRevision: state.definitionRevision,
      nodes: state.graph.nodes.map((node) => node.id),
      undoDepth: undoStack.length,
      redoDepth: redoStack.length,
    }),
    stats: () => ({ editCalls, commandCalls, undoCalls, redoCalls, externalEdits }),
    lastEditOperations,
    /** Simulate another writer committing to the same session. */
    externalEdit: () => {
      externalEdits += 1;
      undoStack.push(cloneState(state));
      state = { ...state, graphRevision: state.graphRevision + 1,
        definitionRevision: state.definitionRevision + 1,
        graph: { ...state.graph, revision: state.graphRevision + 1 } };
    },
  };
}

const silentAudioHost: PreviewAudioHost = {
  async attachAndPlay() {},
  stopAndRelease() {},
};

async function bootStore(server: ReturnType<typeof createFakeServer>) {
  const store = createStudioController({
    client: server.client, audioHost: silentAudioHost, autoStartProject: true,
  });
  await store.bootstrap();
  return store;
}

test("one user action is one atomic transaction with one history step", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  assert.equal(store.snapshot().ephemeral.undoDepth, 0, "the starter project is not a user step");
  assert.equal(server.state().undoDepth, 0);

  await store.addModuleAt("anae.gain", { x: 320, y: 240 });
  assert.equal(server.state().nodes.length, 2);
  assert.equal(server.stats().editCalls, 2, "startup baseline plus one user transaction");
  assert.equal(server.stats().commandCalls, 0, "the add no longer needs a second request");
  assert.equal(store.snapshot().ephemeral.undoDepth, 1);
  assert.equal(server.state().undoDepth, 1, "store depth mirrors the server depth");
  const editOperations = server.lastEditOperations as readonly { readonly type: string }[];
  assert.deepEqual(editOperations.map((operation) => operation.type), ["graph.apply", "metadata.set"]);

  await store.undo();
  assert.equal(server.stats().undoCalls, 1, "one undo request per user action");
  assert.equal(store.snapshot().ephemeral.undoDepth, 0);
  assert.equal(store.snapshot().ephemeral.redoDepth, 1);
  assert.deepEqual(server.state().nodes, ["sine-1"]);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, 1);
});

test("25 compound adds and a parameter edit undo one action at a time", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  for (let index = 0; index < 25; index += 1) {
    await store.addModuleAt("anae.gain", { x: 300 + index, y: 400 });
  }
  await store.commitNodeParameter("sine-1", "frequency", 500);
  assert.equal(server.state().undoDepth, 26);
  assert.equal(store.snapshot().ephemeral.undoDepth, 26);

  for (let index = 0; index < 25; index += 1) {
    await store.undo();
  }
  assert.equal(store.snapshot().ephemeral.undoDepth, 1);
  assert.equal(server.state().undoDepth, 1);
  assert.equal(store.snapshot().authoritative.revision?.graphRevision, server.state().graphRevision);
  assert.equal(store.snapshot().authoritative.revision?.definitionRevision, server.state().definitionRevision);
  assert.equal(server.stats().undoCalls, 25, "no partial group requests");

  await store.undo();
  assert.equal(store.snapshot().ephemeral.undoDepth, 0);
  assert.equal(server.state().undoDepth, 0);
  assert.equal(store.snapshot().authoritative.revision?.graphRevision, server.state().graphRevision);
  assert.deepEqual(server.state().nodes, ["sine-1"]);
});

test("26 compound adds then 25 undos leave exactly one action on both sides", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  for (let index = 0; index < 26; index += 1) {
    await store.addModuleAt("anae.gain", { x: 300 + index, y: 400 });
  }
  assert.equal(server.state().undoDepth, 26);
  for (let index = 0; index < 25; index += 1) {
    await store.undo();
  }
  assert.equal(store.snapshot().ephemeral.undoDepth, 1);
  assert.equal(server.state().undoDepth, 1);
  assert.equal(server.state().nodes.length, 2, "only the first add remains undoable");
  await store.undo();
  assert.equal(store.snapshot().ephemeral.undoDepth, 0);
  assert.equal(server.state().undoDepth, 0);
  assert.equal(server.state().nodes.length, 1);
});

test("the 50-entry cap drops whole actions, never half of one", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  for (let index = 0; index < 55; index += 1) {
    await store.addModuleAt("anae.gain", { x: 100 + index, y: 300 });
  }
  assert.equal(server.state().undoDepth, MAX_HISTORY);
  assert.equal(store.snapshot().ephemeral.undoDepth, MAX_HISTORY);
  for (let index = 0; index < MAX_HISTORY; index += 1) {
    await store.undo();
  }
  assert.equal(store.snapshot().ephemeral.undoDepth, 0);
  assert.equal(server.state().undoDepth, 0);
  // 55 adds, 50 retained steps: five earliest actions stay in the document.
  assert.equal(server.state().nodes.length, 6);
  const depth = store.snapshot().ephemeral.undoDepth;
  await store.undo();
  assert.equal(store.snapshot().ephemeral.undoDepth, depth, "empty history does not call the server");
  assert.equal(store.snapshot().authoritative.revision?.graphRevision, server.state().graphRevision);
});

test("a new edit after undo clears the redo branch on both sides", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  await store.addModuleAt("anae.gain", { x: 320, y: 240 });
  await store.undo();
  assert.equal(store.snapshot().ephemeral.redoDepth, 1);
  assert.equal(server.state().redoDepth, 1);
  await store.addModuleAt("anae.gain", { x: 360, y: 280 });
  assert.equal(store.snapshot().ephemeral.redoDepth, 0);
  assert.equal(server.state().redoDepth, 0);
  const before = server.stats().redoCalls;
  await store.redo();
  assert.equal(server.stats().redoCalls, before, "no redo request once the branch is gone");
});

test("a revision conflict on undo resyncs instead of leaving a half-applied state", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  await store.addModuleAt("anae.gain", { x: 320, y: 240 });
  // Another writer commits, so the store's revision is stale.
  server.externalEdit();
  await store.undo();
  assert.equal(store.snapshot().ephemeral.error, null);
  assert.match(String(store.snapshot().ephemeral.status), /同步|synced|同期/i);
  assert.equal(store.snapshot().authoritative.revision?.graphRevision, server.state().graphRevision);
  assert.equal(store.snapshot().ephemeral.undoDepth, server.state().undoDepth);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, server.state().nodes.length);
});

test("a rejected transaction changes neither the graph nor the history", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  await store.addModuleAt("anae.gain", { x: 320, y: 240 });
  const before = {
    depth: store.snapshot().ephemeral.undoDepth,
    revision: store.snapshot().authoritative.revision,
    nodes: store.snapshot().authoritative.graph?.nodes.length,
  };
  const failingClient = server.client as unknown as {
    commitEdit: () => Promise<never>;
  };
  const original = failingClient.commitEdit;
  failingClient.commitEdit = async () => {
    throw new AneApiError(409, { code: "REVISION_CONFLICT", message: "stale revision" });
  };
  try {
    await store.addModuleAt("anae.gain", { x: 400, y: 320 });
  } finally {
    failingClient.commitEdit = original;
  }
  assert.equal(store.snapshot().ephemeral.undoDepth, before.depth);
  assert.deepEqual(store.snapshot().authoritative.revision, before.revision);
  assert.equal(store.snapshot().authoritative.graph?.nodes.length, before.nodes);
  assert.ok(store.snapshot().ephemeral.error !== null, "the failure is reported");
});

test("opening another project starts a fresh history", async () => {
  const server = createFakeServer();
  const store = await bootStore(server);
  await store.addModuleAt("anae.gain", { x: 320, y: 240 });
  assert.equal(store.snapshot().ephemeral.undoDepth, 1);
  await store.openProjectPath("demo.soundgraph.json");
  assert.equal(store.snapshot().ephemeral.undoDepth, 0);
  assert.equal(store.snapshot().ephemeral.redoDepth, 0);
  assert.equal(server.state().undoDepth, 0);
});
