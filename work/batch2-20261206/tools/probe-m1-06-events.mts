// M1-06 event trace probe: compiles the same graph snapshots the browser
// renders and records the gate AudioParam events from a fake Web Audio context.
//
//   node work/batch2-20261206/tools/probe-m1-06-events.mts
//
// The output is evidence for "offline render, duration analysis and realtime
// preview share one event scheduling semantics"; the browser WAV comparison is
// produced separately by render.mjs + analyze-m1-06.mts.

import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Result, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { buildExecutionPlan, validateSoundGraph } from "../../../packages/soundgraph/src/index.ts";
import {
  analyzeExportDuration, analyzeGraphDuration, createPlanWebAudioRenderer, createWebAudioPreview,
  createWebAudioRenderer,
} from "../../../packages/renderer-webaudio/src/index.ts";
import { baseNodeDefinitions } from "../../../apps/anae-editor/src/engine.ts";
import {
  eventDriven, fanOut, fanOutTimeline, m106Definitions, repeated, repeatedTimeline, timelineBaseline, unconnected,
} from "./fixtures-m1-06.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m1-06");

class Parameter {
  readonly events: Array<{ kind: "set" | "ramp"; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: "set", value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: "ramp", value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  onended: (() => void) | null = null;
  connect(_other: FakeNode) { return _other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeOscillator extends FakeNode { readonly frequency = new Parameter(); }
class FakeGain extends FakeNode { readonly gain = new Parameter(); }
class OfflineContext {
  static last: OfflineContext | undefined;
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames; this.sampleRate = sampleRate; OfflineContext.last = this;
  }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  async startRendering() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.frames) };
  }
}
class PreviewContext {
  static instances: PreviewContext[] = [];
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate = 48000;
  state = "running";
  currentTime = 0;
  constructor() { PreviewContext.instances.push(this); }
  async resume() {}
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createOscillator() { return new FakeOscillator(); }
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function traces(context: OfflineContext | PreviewContext): Record<string, Array<{ value: number; time: number }>> {
  const collected: Record<string, Array<{ value: number; time: number }>> = {};
  const gates = context.gains.filter(node => (
    node.gain.events.length >= 1 && node.gain.events.every(event => event.kind === "set") && node.gain.events[0]!.value === 0
  ));
  gates.forEach((node, index) => {
    collected[`gate${index + 1}`] = node.gain.events.map(event => ({ value: event.value, time: event.time }));
  });
  return collected;
}

async function legacyTrace(graph: SoundGraph, durationSeconds = 1): Promise<Record<string, Array<{ value: number; time: number }>>> {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => "wav");
    const result = await renderer.render({ graph, durationSeconds, sampleRateHz: 48000, channels: 1 });
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return traces(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

async function planTrace(graph: SoundGraph, durationSeconds = 1): Promise<Record<string, Array<{ value: number; time: number }>>> {
  const plan = valueOf(buildExecutionPlan(graph, m106Definitions));
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createPlanWebAudioRenderer(() => "wav");
    const result = await renderer.render({ plan, durationSeconds, sampleRateHz: 48000, channels: 1 });
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return traces(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const run = async () => {
  const start = performance.now();
  const eventTrace = await legacyTrace(eventDriven());
  const timelineTrace = await legacyTrace(timelineBaseline());
  const planEventTrace = await planTrace(eventDriven());
  const repeatTrace = await legacyTrace(repeated(), 0.8);
  const repeatTimelineTrace = await legacyTrace(repeatedTimeline(), 0.8);
  const fanOutTrace = await legacyTrace(fanOut(), 0.8);
  const fanOutTimelineTrace = await legacyTrace(fanOutTimeline(), 0.8);
  const unconnectedTrace = await legacyTrace(unconnected(), 0.6);

  const originalPreview = globalThis.AudioContext;
  globalThis.AudioContext = PreviewContext as unknown as typeof AudioContext;
  PreviewContext.instances = [];
  let previewTrace: Record<string, Array<{ value: number; time: number }>> = {};
  let replayTrace: Record<string, Array<{ value: number; time: number }>> = {};
  let previewOk = false;
  try {
    const preview = createWebAudioPreview();
    const request = { render: { graph: eventDriven(), durationSeconds: 1, sampleRateHz: 48000, channels: 1 as const }, gain: 1 };
    const first = await preview.startPreview(request);
    previewOk = first.ok;
    if (first.ok) {
      const raw = traces(PreviewContext.instances[PreviewContext.instances.length - 1]!);
      const offset = (raw.gate1?.[0]?.time ?? 0);
      previewTrace = Object.fromEntries(Object.entries(raw).map(([key, value]) => [
        key, value.map(event => ({ value: event.value, time: Math.round((event.time - offset) * 1e9) / 1e9 })),
      ]));
      first.value.stop();
      const second = await preview.startPreview(request);
      if (second.ok) {
        const rawReplay = traces(PreviewContext.instances[PreviewContext.instances.length - 1]!);
        const replayOffset = (rawReplay.gate1?.[0]?.time ?? 0);
        replayTrace = Object.fromEntries(Object.entries(rawReplay).map(([key, value]) => [
          key, value.map(event => ({ value: event.value, time: Math.round((event.time - replayOffset) * 1e9) / 1e9 })),
        ]));
        second.value.stop();
      }
    }
  } finally {
    globalThis.AudioContext = originalPreview;
  }

  const durationEvents = valueOf(analyzeGraphDuration(eventDriven()));
  const durationTimeline = valueOf(analyzeGraphDuration(timelineBaseline()));
  const exportEvents = valueOf(analyzeExportDuration(eventDriven(), undefined, 48000));
  const exportTimeline = valueOf(analyzeExportDuration(timelineBaseline(), undefined, 48000));

  const registration = baseNodeDefinitions().find(definition => definition.id === "anae.event-source");
  const checks = {
    productRegistration: registration !== undefined,
    timelineBaselineValid: validateSoundGraph(timelineBaseline(), m106Definitions).ok,
    eventGraphValid: validateSoundGraph(eventDriven(), m106Definitions).ok,
    legacyPathMatchesTimeline: same(eventTrace, timelineTrace),
    planPathMatchesTimeline: same(planEventTrace, timelineTrace),
    repeatedMatchesTimeline: same(repeatTrace, repeatTimelineTrace),
    fanOutMatchesTimeline: same(fanOutTrace, fanOutTimelineTrace),
    unconnectedStaysClosed: same(unconnectedTrace, { gate1: [{ value: 0, time: 0 }] }),
    durationMatchesTimeline: same(durationEvents, durationTimeline),
    exportDurationMatchesTimeline: same(exportEvents, exportTimeline),
    previewMatchesOffline: previewOk && same(previewTrace, eventTrace),
    replayDeterministic: same(replayTrace, previewTrace),
  };

  const evidenceDoc = {
    probe: "m1-06-event-connections",
    generatedAt: new Date().toISOString(),
    runCommand: "node work/batch2-20261206/tools/probe-m1-06-events.mts",
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    runConditions: {
      backend: "webaudio",
      executionPath: "legacy+plan (same compile)", mode: "offline+preview fake context",
      sampleRateHz: 48000, channels: 1,
      note: "Gate AudioParam events are captured from a fake Web Audio context; browser WAV evidence is in evidence/m1-06/render.",
    },
    eventSemantics: {
      eventKind: "trigger (valueless)",
      timestampBase: "seconds from instance/render start",
      ordering: "time ascending, then origin rank (timeline before connection), then project order / per-source sequence; later event wins",
      repeatedTriggers: "intervalSeconds x count on anae.event-source",
      distribution: "one event output may fan out to several event inputs",
      payload: "unsupported: triggers carry no data",
    },
    definitions: { productModules: baseNodeDefinitions().length, eventSource: registration ?? null },
    traces: {
      eventDriven: eventTrace, timelineBaseline: timelineTrace, planEventDriven: planEventTrace,
      repeated: repeatTrace, repeatedTimeline: repeatTimelineTrace,
      fanOut: fanOutTrace, fanOutTimeline: fanOutTimelineTrace,
      unconnected: unconnectedTrace, preview: previewTrace, previewReplay: replayTrace,
    },
    durations: { eventDriven: durationEvents, timeline: durationTimeline, exportEventDriven: exportEvents, exportTimeline },
    checks,
    allPassed: Object.values(checks).every(Boolean),
    elapsedMs: Math.round(performance.now() - start),
  };
  writeFileSync(join(evidence, "event-evidence.json"), `${JSON.stringify(evidenceDoc, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ allPassed: evidenceDoc.allPassed, checks, traces: { eventDriven: eventTrace, repeated: repeatTrace } }, null, 2));
  if (!evidenceDoc.allPassed) process.exitCode = 1;
};

await run();