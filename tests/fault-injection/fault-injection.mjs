/**
 * M2.5-10j-01 real-service fault injection (H16 regression).
 *
 * Starts the real FastAPI service on a free port, drives the real Studio
 * Controller and loses responses at the fetch layer. Unlike the store unit
 * tests, this exercises the real HTTP transaction, receipt and history paths.
 *
 * Usage:
 *   node tests/fault-injection/fault-injection.mjs --out work/m2-5-closeout/10j/fault
 *
 * Environment:
 *   ANAE_PYTHON       Python interpreter (default .venv/Scripts/python.exe)
 *   ANAE_NATIVE_LIBRARY  native engine path (default work/m2-5-native-engine/build/anae-native.dll)
 */

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createAneApiClient } from "../../packages/anae-api-client/src/index.ts";
import { createStudioController } from "../../apps/anae-editor/src/studio/store/projectStore.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const OUT = resolve(outIndex >= 0 ? args[outIndex + 1] : "work/m2-5-closeout/10j/fault");
const PYTHON = process.env.ANAE_PYTHON ?? join(ROOT, ".venv", "Scripts", "python.exe");
const NATIVE = process.env.ANAE_NATIVE_LIBRARY
  ?? join(ROOT, "work", "m2-5-native-engine", "build", "anae-native.dll");

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolvePort(address.port));
    });
    server.on("error", reject);
  });
}

async function waitHealth(base, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/anae/v1/healthz`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 200));
  }
  throw new Error("service did not become healthy");
}

async function startService(sessions) {
  const port = await freePort();
  const logPath = join(OUT, "service.log");
  const { openSync } = await import("node:fs");
  const logFd = openSync(logPath, "a");
  const process = spawn(PYTHON, [
    "-B", "-m", "uvicorn", "app:create_app", "--factory",
    "--app-dir", join(ROOT, "services", "anae-api"),
    "--host", "127.0.0.1", "--port", String(port),
  ], {
    cwd: ROOT,
    env: {
      ...globalThis.process.env,
      PYTHONPATH: join(ROOT, "packages", "anae-core", "python"),
      ANAE_SESSIONS_DIR: sessions,
      ANAE_API_UI_DIR: join(ROOT, "apps", "anae-editor", "dist"),
      ANAE_NATIVE_LIBRARY: NATIVE,
    },
    stdio: ["ignore", logFd, logFd],
  });
  const base = `http://127.0.0.1:${port}`;
  await waitHealth(base);
  return { process, base, logPath };
}

const audioHost = { async attachAndPlay() {}, stopAndRelease() {} };

function studio(baseUrl) {
  const client = createAneApiClient({ baseUrl: `${baseUrl}/api/anae/v1` });
  const controller = createStudioController({ client, audioHost, autoStartProject: true });
  return { client, controller };
}

function pathOf(url) {
  try {
    return new URL(String(url)).pathname;
  } catch {
    return String(url);
  }
}

/**
 * Install a fetch wrapper with a scripted fault plan. The plan is shared with
 * the scenario so tests can inspect how often a read or write happened.
 */
function installFaults() {
  const raw = globalThis.fetch;
  const plan = {
    drop: null,            // { suffix, error }
    failReads: {},         // suffix -> remaining count
    externalOnce: null,    // () => Promise<void>
    holdProjectRead: null, // { started, gate }
    sessionLost: false,
  };
  globalThis.fetch = async (url, init) => {
    const path = pathOf(url);
    if (plan.sessionLost) {
      throw new TypeError("session lost (simulated server restart)");
    }
    if (plan.holdProjectRead !== null && /\/projects\/[^/]+$/.test(path)) {
      const hold = plan.holdProjectRead;
      plan.holdProjectRead = null;
      hold.started();
      await hold.gate;
    }
    if (plan.failReads[path] !== undefined && plan.failReads[path] > 0) {
      plan.failReads[path] -= 1;
      throw new TypeError(`simulated transport failure for ${path}`);
    }
    const response = await raw(url, init);
    if (plan.externalOnce !== null && path.endsWith("/graph")) {
      const external = plan.externalOnce;
      plan.externalOnce = null;
      await external();
    }
    if (plan.drop !== null && path.endsWith(plan.drop.suffix) && response.ok) {
      const drop = plan.drop;
      plan.drop = null;
      await response.text();
      throw drop.error;
    }
    return response;
  };
  return {
    plan,
    restore() {
      globalThis.fetch = raw;
    },
  };
}

function dropError(kind) {
  return kind === "timeout"
    ? new DOMException("response lost", "TimeoutError")
    : new TypeError("connection reset");
}

async function settle() {
  await new Promise((resolveSleep) => setTimeout(resolveSleep, 250));
}

async function serverState(client, sessionId) {
  const graph = await client.graph(sessionId);
  const history = await client.history(sessionId);
  return { revision: graph.revision, depth: history, nodes: graph.graph.nodes.length };
}

function sameRevision(a, b) {
  return a !== null && b !== null
    && a.graphId === b.graphId
    && a.graphRevision === b.graphRevision
    && a.definitionRevision === b.definitionRevision;
}

function sameDepth(a, b) {
  return a.undoDepth === b.undoDepth && a.redoDepth === b.redoDepth;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const sessions = await mkdtemp(join(tmpdir(), "anae-fault-sessions-"));
  const service = await startService(sessions);
  const faults = installFaults();
  const scenarioResults = [];
  try {
    // A saved project used by the project-switch scenarios.
    const bootstrapClient = createAneApiClient({ baseUrl: `${service.base}/api/anae/v1` });
    const other = await bootstrapClient.createProject({ graphId: "other-project", seed: 42 });
    await bootstrapClient.applyCommand(other.sessionId, {
      operations: [{ type: "node.add", node: {
        id: "sine-1", moduleId: "anae.sine", moduleVersion: "0.1.0",
        layerId: "main", parameters: { frequency: 220 } } }],
      commandId: "other-baseline",
      expectedRevision: other.revision.graphRevision,
      recordHistory: false,
    });
    await bootstrapClient.save(other.sessionId, { path: "other.soundgraph.json" });
    await bootstrapClient.close(other.sessionId);
    const otherPath = "other.soundgraph.json";

    // S1-S3: the Tech Leader scenarios (lost undo / redo / edits response).
    for (const action of ["undo", "redo", "edits"]) {
      const { client, controller } = studio(service.base);
      await controller.bootstrap();
      const sessionId = controller.snapshot().authoritative.sessionId;
      await controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      if (action === "redo") await controller.undo();
      const suffix = action === "edits" ? "/edits" : `/${action}`;
      faults.plan.drop = { suffix, error: dropError("timeout") };
      if (action === "edits") await controller.addModuleAt("anae.gain", { x: 450, y: 400 });
      else await controller[action]();
      await settle();
      const snapshot = controller.snapshot();
      const server = await serverState(client, sessionId);
      const ok = snapshot.ephemeral.syncState === "synced"
        && sameRevision(snapshot.authoritative.revision, server.revision)
        && sameDepth({ undoDepth: snapshot.ephemeral.undoDepth,
          redoDepth: snapshot.ephemeral.redoDepth }, server.depth)
        && snapshot.authoritative.graph?.nodes.length === server.nodes
        && snapshot.ephemeral.error === null;
      const detail = `studio ${JSON.stringify(snapshot.authoritative.revision)} `
        + `depth ${snapshot.ephemeral.undoDepth}/${snapshot.ephemeral.redoDepth} `
        + `sync ${snapshot.ephemeral.syncState} server ${JSON.stringify(server)}`;
      record(`S-${action}-lost-response`, ok, detail);
      scenarioResults.push({ action, ok, detail });
      await controller.dispose();
    }

    // S4: the first recovery attempt fails, the retry succeeds.
    {
      const { client, controller } = studio(service.base);
      await controller.bootstrap();
      const sessionId = controller.snapshot().authoritative.sessionId;
      await controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      faults.plan.drop = { suffix: "/edits", error: dropError("timeout") };
      const graphPath = `/api/anae/v1/projects/${sessionId}/graph`;
      faults.plan.failReads = { [graphPath]: 2 };
      await controller.addModuleAt("anae.gain", { x: 450, y: 400 });
      await settle();
      const snapshot = controller.snapshot();
      const server = await serverState(client, sessionId);
      const ok = snapshot.ephemeral.syncState === "synced"
        && sameRevision(snapshot.authoritative.revision, server.revision)
        && snapshot.authoritative.graph?.nodes.length === 3;
      record("S4-retry-after-failed-recovery", ok,
        `sync ${snapshot.ephemeral.syncState} studio ${JSON.stringify(snapshot.authoritative.revision)} `
        + `server ${JSON.stringify(server)}`);
      faults.plan.failReads = {};
      await controller.dispose();
    }

    // S5: persistent document read failure -> outOfSync, blocked writes, manual resync.
    {
      const { client, controller } = studio(service.base);
      await controller.bootstrap();
      const sessionId = controller.snapshot().authoritative.sessionId;
      await controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      const projectPath = `/api/anae/v1/projects/${sessionId}`;
      faults.plan.drop = { suffix: "/edits", error: dropError("timeout") };
      faults.plan.failReads = { [projectPath]: 99 };
      await controller.addModuleAt("anae.gain", { x: 450, y: 400 });
      await settle();
      const outOfSync = controller.snapshot().ephemeral.syncState === "outOfSync";
      const keptNodes = controller.snapshot().authoritative.graph?.nodes.length === 2;
      const revisionBefore = controller.snapshot().authoritative.revision;
      await controller.addModuleAt("anae.gain", { x: 600, y: 400 });
      const blocked = controller.snapshot().authoritative.revision === revisionBefore;
      faults.plan.failReads = {};
      await controller.resyncProject();
      await settle();
      const server = await serverState(client, sessionId);
      const recovered = controller.snapshot().ephemeral.syncState === "synced"
        && sameRevision(controller.snapshot().authoritative.revision, server.revision);
      record("S5-persistent-read-failure", outOfSync && keptNodes && blocked && recovered,
        `outOfSync ${outOfSync} kept ${keptNodes} blocked ${blocked} recovered ${recovered}`);
      await controller.dispose();
    }

    // S6: another client commits while the recovery reads.
    {
      const { client, controller } = studio(service.base);
      await controller.bootstrap();
      const sessionId = controller.snapshot().authoritative.sessionId;
      await controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      const second = createAneApiClient({ baseUrl: `${service.base}/api/anae/v1` });
      faults.plan.drop = { suffix: "/edits", error: dropError("timeout") };
      faults.plan.externalOnce = async () => {
        const graph = await second.graph(sessionId);
        await second.applyCommand(sessionId, {
          operations: [{ type: "parameter.set", nodeId: "gain-1",
            parameterId: "gain", value: 0.25 }],
          commandId: "external-during-recovery",
          expectedRevision: graph.revision.graphRevision,
        });
      };
      await controller.addModuleAt("anae.gain", { x: 450, y: 400 });
      await settle();
      const snapshot = controller.snapshot();
      const server = await serverState(client, sessionId);
      const gain = snapshot.authoritative.graph?.nodes.find((node) => node.id === "gain-1");
      const ok = snapshot.ephemeral.syncState === "synced"
        && sameRevision(snapshot.authoritative.revision, server.revision)
        && gain?.parameters["gain"] === 0.25
        && server.nodes === 3;
      record("S6-external-commit-during-recovery", ok,
        `sync ${snapshot.ephemeral.syncState} gain ${gain?.parameters["gain"]} serverNodes ${server.nodes}`);
      await controller.dispose();
    }

    // S7: the user opens another project while the recovery is reading.
    {
      const { controller } = studio(service.base);
      await controller.bootstrap();
      const started = { resolve: () => {} };
      const startedPromise = new Promise((resolveStarted) => { started.resolve = resolveStarted; });
      const gateControl = { release: () => {} };
      const gate = new Promise((resolveGate) => { gateControl.release = resolveGate; });
      faults.plan.drop = { suffix: "/edits", error: dropError("timeout") };
      faults.plan.holdProjectRead = { started: () => started.resolve(), gate };
      const pending = controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      await startedPromise;
      await controller.openProjectPath(otherPath);
      gateControl.release();
      await pending;
      await settle();
      const snapshot = controller.snapshot();
      const ok = snapshot.authoritative.graph?.graphId === "other-project"
        && snapshot.ephemeral.syncState === "synced";
      record("S7-project-switch-during-recovery", ok,
        `graphId ${snapshot.authoritative.graph?.graphId} sync ${snapshot.ephemeral.syncState}`);
      await controller.dispose();
    }

    // S8: the session disappears during recovery; the local project is kept and
    // opening a saved project still works.
    {
      const { controller } = studio(service.base);
      await controller.bootstrap();
      await controller.addModuleAt("anae.gain", { x: 300, y: 400 });
      const localNodes = controller.snapshot().authoritative.graph?.nodes.length;
      faults.plan.drop = { suffix: "/edits", error: dropError("timeout") };
      faults.plan.sessionLost = true;
      await controller.addModuleAt("anae.gain", { x: 450, y: 400 });
      await settle();
      const outOfSync = controller.snapshot().ephemeral.syncState === "outOfSync";
      const kept = controller.snapshot().authoritative.graph?.nodes.length === localNodes;
      faults.plan.sessionLost = false;
      await controller.openProjectPath(otherPath);
      const recovered = controller.snapshot().authoritative.graph?.graphId === "other-project"
        && controller.snapshot().ephemeral.syncState === "synced";
      record("S8-session-lost-during-recovery", outOfSync && kept && recovered,
        `outOfSync ${outOfSync} kept ${kept} reopened ${recovered}`);
      await controller.dispose();
    }
  } finally {
    faults.restore();
    service.process.kill();
    await new Promise((resolveExit) => {
      service.process.once("exit", resolveExit);
      setTimeout(resolveExit, 5000);
    });
    await rm(sessions, { recursive: true, force: true }).catch(() => {});
  }

  const payload = { ok: results.every((item) => item.ok), results, scenarios: scenarioResults };
  await writeFile(join(OUT, "results.json"), JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify({ ok: payload.ok, passed: results.filter((item) => item.ok).length,
    total: results.length, out: OUT }));
  return payload.ok ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
