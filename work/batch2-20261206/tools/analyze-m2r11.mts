// M2-R-11 evidence analysis: browser WAV pairs, event traces after expansion,
// and timeline rewrite stability.
//
//   node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r11/render-input.json
//   node work/batch2-20261206/tools/analyze-m2r11.mts

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SoundGraph } from "../../../packages/contracts/src/index.ts";
import { expandSubgraphs } from "../../../packages/soundgraph/src/index.ts";
import { createWebAudioRenderer } from "../../../packages/renderer-webaudio/src/index.ts";
import { planDefinitions } from "../../../tests/fixtures/plan-render/harness.ts";
import { compareWavs, describeComparison, getChannelData, readWavFile } from "../../../work/m2-r-07-09/tools/wav.mjs";
import { m211Catalog, pairs } from "./fixtures-m2r11.mts";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = resolve(here, "../evidence/m2r11");
const renderDir = join(evidence, "render");
const results = JSON.parse(readFileSync(join(renderDir, "results.json"), "utf8")) as {
  inputSha256: string;
  renders: { name: string; ok: boolean; error?: string; wav?: string; sha256?: string }[];
};
const byName = new Map(results.renders.map(render => [render.name, render]));
function wav(name: string) {
  const entry = byName.get(name);
  if (entry === undefined || entry.ok !== true || entry.wav === undefined) {
    throw new Error(`render ${name} did not succeed: ${entry?.error ?? "missing"}`);
  }
  return readWavFile(join(renderDir, entry.wav));
}
function compare(left: string, right: string) {
  const a = wav(left);
  const b = wav(right);
  return { left, right, ...compareWavs(a, b), detail: describeComparison(compareWavs(a, b)) };
}
function segments(values: Float32Array, sampleRateHz: number, threshold = 0.005) {
  const windowFrames = Math.max(1, Math.round(sampleRateHz * 0.002));
  const audible: Array<{ fromSeconds: number; toSeconds: number }> = [];
  for (let start = 0; start < values.length; start += windowFrames) {
    const end = Math.min(values.length, start + windowFrames);
    let energy = 0;
    for (let index = start; index < end; index += 1) energy += values[index]! * values[index]!;
    const rms = Math.sqrt(energy / Math.max(1, end - start));
    if (rms <= threshold) continue;
    const previous = audible[audible.length - 1];
    if (previous !== undefined && Math.abs(previous.toSeconds - start / sampleRateHz) < 1e-9) {
      previous.toSeconds = end / sampleRateHz;
    } else {
      audible.push({ fromSeconds: start / sampleRateHz, toSeconds: end / sampleRateHz });
    }
  }
  return audible;
}

// Event trace evidence: render the expanded graph with a fake context and
// compare the gate AudioParam schedule against the flat reference.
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
function valueOf<T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function traceOf(context: OfflineContext): Array<{ value: number; time: number }> {
  const gate = context.gains.find(node => (
    node.gain.events.length >= 1 && node.gain.events.every(event => event.kind === "set") && node.gain.events[0]!.value === 0
  ));
  if (gate === undefined) throw new Error("gate gain was not scheduled");
  return gate.gain.events.map(event => ({ value: event.value, time: event.time }));
}
async function renderTrace(graph: SoundGraph): Promise<Array<{ value: number; time: number }>> {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = OfflineContext as unknown as typeof OfflineAudioContext;
  try {
    const renderer = createWebAudioRenderer(() => "wav");
    const rendered = await renderer.render({ graph, durationSeconds: 1, sampleRateHz: 48000, channels: 1 });
    if (!rendered.ok) throw new Error(`${rendered.error.code}: ${rendered.error.message}`);
    return traceOf(OfflineContext.last!);
  } finally {
    globalThis.OfflineAudioContext = original;
  }
}
function expanded(graph: SoundGraph): SoundGraph {
  return valueOf(expandSubgraphs(graph, m211Catalog, planDefinitions));
}

const pairResults = [];
const traceResults = [];
for (const pair of pairs) {
  const comparison = compare(pair.flatName, pair.wrappedName);
  const flatTrace = await renderTrace(pair.flat);
  const wrappedTrace = await renderTrace(expanded(pair.wrapped));
  const expandedGraph = expanded(pair.wrapped);
  pairResults.push({ pair: pair.name, ...comparison });
  traceResults.push({
    pair: pair.name,
    flatTrace,
    wrappedTrace,
    tracesMatch: JSON.stringify(flatTrace) === JSON.stringify(wrappedTrace),
    expandedNodeCount: expandedGraph.nodes.length,
    expandedConnectionCount: expandedGraph.connections.length,
    expandedTimeline: expandedGraph.timeline,
    expansionStable: JSON.stringify(expandedGraph) === JSON.stringify(expanded(pair.wrapped)),
  });
}

const externalSamples = getChannelData(wav("wrapped-external"))[0]!;
const timelineSamples = getChannelData(wav("wrapped-timeline"))[0]!;
const externalWindow = segments(externalSamples, 48000);
const checks = {
  allWavPairsByteIdentical: pairResults.every(item => (item as { byteIdentical?: boolean }).byteIdentical === true),
  allTracesMatch: traceResults.every(item => item.tracesMatch),
  expansionDeterministic: traceResults.every(item => item.expansionStable),
  externalEventWindow: externalWindow.length === 1
    && Math.abs(externalWindow[0]!.fromSeconds - 0.1) < 0.004
    && Math.abs(externalWindow[0]!.toSeconds - 0.7) < 0.004,
  timelineRewriteTargetsInternal: (traceResults.find(item => item.pair === "timeline-across-boundary")?.expandedTimeline ?? [])
    .every(event => event.target.nodeId.startsWith("sg-")),
  timelineSamplesMatchExternal: timelineSamples.length === externalSamples.length
    && timelineSamples.every((value, index) => value === externalSamples[index]),
};
const analysis = {
  analysis: "m2-r-11-subgraph-event-boundary",
  generatedAt: new Date().toISOString(),
  runCommand: "node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r11/render-input.json && node work/batch2-20261206/tools/analyze-m2r11.mts",
  renderInputSha256: results.inputSha256,
  runConditions: {
    backend: "webaudio", executionPath: "plan (editor preview adapter)",
    browser: "Chrome 158 headless-new", mode: "offline", sampleRateHz: 48000, channels: 1,
  },
  wavPairs: pairResults,
  traces: traceResults,
  externalWindow,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(join(evidence, "analysis.json"), `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ allPassed: analysis.allPassed, checks, pairs: pairResults.map(item => ({ pair: item.pair, byteIdentical: item.byteIdentical })) }, null, 2));
if (!analysis.allPassed) process.exitCode = 1;