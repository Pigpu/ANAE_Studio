// Isolated prototype engine: analysis, live preview and offline export all go
// through prepareExecution(), the single fill entry defined in prepare.mjs.
//
// The engine never edits the source graph. It keeps the preparation result so a
// caller can show which values were filled, from which module version and from
// which catalog field, and it records whether anything touched the source, its
// revision, its locks or a command/undo log.

import {
  analyzePlanDuration,
  analyzePlanExportDuration,
  createPlanWebAudioPreview,
  createPlanWebAudioRenderer,
} from "../../../packages/renderer-webaudio/src/index.ts";
import { prepareExecution } from "./prepare.mjs";

const timeout = (milliseconds) => new Promise((resolve) => {
  setTimeout(() => resolve({ ok: false, error: { code: "INTERNAL", message: "Preview did not finish." } }), milliseconds);
});

export function createFillEngine(sourceGraph, definitions, options = {}) {
  const rules = options.rules;
  const storage = new Map();
  const history = [];
  const contextHost = {};
  const purposes = [];
  const sourceBefore = JSON.stringify(sourceGraph);
  let observation;
  let lastPreparation;

  const renderer = createPlanWebAudioRenderer(
    (blob) => {
      const id = `wav-${storage.size + 1}`;
      storage.set(id, blob);
      return id;
    },
    undefined,
    undefined,
    (value) => { observation = value; },
    contextHost,
  );
  const preview = createPlanWebAudioPreview(
    undefined,
    undefined,
    (value) => { observation = value; },
    contextHost,
  );

  function prepare(purpose) {
    purposes.push(purpose);
    lastPreparation = prepareExecution(sourceGraph, definitions, { purpose, rules });
    return lastPreparation;
  }

  function report() {
    const derived = lastPreparation?.ok === true ? lastPreparation.plan.snapshot : null;
    return {
      sourceUnchanged: JSON.stringify(sourceGraph) === sourceBefore,
      sourceRevision: sourceGraph.revision,
      derivedRevision: derived?.revision ?? null,
      historyLength: history.length,
      purposes: [...purposes],
      sourceLocks: sourceGraph.nodes.map((node) => ({ nodeId: node.id, locked: node.locked === true })),
      derivedLocks: derived?.nodes.map((node) => ({ nodeId: node.id, locked: node.locked === true })) ?? null,
      fills: lastPreparation?.fills ?? [],
    };
  }

  return {
    /** Open: prepare once and report the fills a host could show. */
    open() {
      const prepared = prepare("open");
      return prepared.ok
        ? {
          ok: true,
          fills: prepared.fills,
          sourceRevision: prepared.sourceRevision,
          derivedRevision: prepared.derivedRevision,
          derivedDuration: prepared.plan.snapshot.nodes[0]?.parameters?.duration ?? null,
        }
        : { ok: false, error: prepared.error, fills: prepared.fills };
    },

    /** Duration analysis for the graph editor. */
    analyze(sampleRateHz) {
      const prepared = prepare("duration");
      if (!prepared.ok) return { ok: false, error: prepared.error, fills: prepared.fills };
      const analysis = analyzePlanDuration(prepared.plan);
      const exported = analyzePlanExportDuration(prepared.plan, undefined, sampleRateHz);
      return {
        ok: analysis.ok && exported.ok,
        fills: prepared.fills,
        analysis: analysis.ok ? analysis.value : { error: analysis.error },
        export: exported.ok ? exported.value : { error: exported.error },
        error: analysis.ok ? (exported.ok ? null : exported.error) : analysis.error,
      };
    },

    /** Offline export. Returns the WAV blob captured by the prototype host. */
    async render({ durationSeconds, sampleRateHz, channels }) {
      const prepared = prepare("render");
      if (!prepared.ok) return { ok: false, error: prepared.error, fills: prepared.fills };
      const result = await renderer.render({ plan: prepared.plan, durationSeconds, sampleRateHz, channels });
      if (!result.ok) return { ok: false, error: result.error, fills: prepared.fills };
      const blob = storage.get(result.value.artifact.id);
      return {
        ok: true,
        fills: prepared.fills,
        artifactId: result.value.artifact.id,
        bytes: blob?.size ?? 0,
        blob,
      };
    },

    /** Live preview: start, hold briefly, stop, then wait for the sources to end. */
    async preview({ durationSeconds, sampleRateHz, channels, gain, holdMilliseconds = 150 }) {
      const prepared = prepare("preview");
      if (!prepared.ok) return { ok: false, error: prepared.error, fills: prepared.fills };
      observation = undefined;
      const started = await preview.startPreview({
        render: { plan: prepared.plan, durationSeconds, sampleRateHz, channels },
        gain,
      });
      if (!started.ok) return { ok: false, error: started.error, fills: prepared.fills };
      const session = started.value;
      const context = contextHost.context;
      const stateAtStart = context?.state ?? "none";
      const startedAt = context?.currentTime ?? null;
      await new Promise((resolve) => { setTimeout(resolve, holdMilliseconds); });
      const clockAtStop = context?.currentTime ?? null;
      const stopStartedAt = performance.now();
      session.stop();
      const finished = await Promise.race([session.finished, timeout(3000)]);
      const stopElapsedMs = Math.round(performance.now() - stopStartedAt);
      return {
        ok: true,
        fills: prepared.fills,
        session: {
          sampleRate: observation?.sampleRate ?? null,
          stateAtStart,
          clockAtStart: startedAt,
          clockAtStop,
          stopElapsedMs,
          finished: finished.ok
            ? { ok: true }
            : { ok: false, error: finished.error },
          stoppedCleanly: finished.ok === true,
          contextStateAfterStop: context?.state ?? "none",
        },
      };
    },

    /** Close the shared preview context and report the state before and after. */
    async closePreviewContext() {
      const context = contextHost.context;
      if (context === undefined) return { closed: true, stateBefore: "none", stateAfter: "none" };
      const stateBefore = context.state;
      await context.close().catch(() => {});
      delete contextHost.context;
      return { closed: true, stateBefore, stateAfter: context.state };
    },

    report,
  };
}