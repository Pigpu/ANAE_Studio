import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { baseNodeDefinitions, openEngine, openTrialEngine } from "../../apps/anae-editor/src/engine.ts";
import { parseProject, serializeProject } from "../../apps/anae-editor/src/project-file.ts";
import { parseCandidateProject, serializeCandidateProject } from "../../apps/anae-editor/src/subgraph-project.ts";
import { expandSubgraphs, subgraphNodeId } from "../../packages/soundgraph/src/index.ts";
import { fixtures } from "./fixtures.mjs";

const output = new URL("../../work/m2-r-baseline/", import.meta.url);
const chrome = "http://127.0.0.1:9354";
const editor = "http://127.0.0.1:5191";
const rate = 48000;
const frames = rate;
const value = result => {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.value;
};

async function rebuild(fixture) {
  const { graph, definitions, edit } = fixture;
  const empty = { ...graph, revision: 0, layers: [], nodes: [], connections: [], timeline: [], output: null };
  const sdk = value(definitions ? openTrialEngine(empty, definitions) : openEngine(empty, undefined, "plan"));
  const operations = [
    ...graph.layers.map(layer => ({ type: "layer.add", layer })),
    ...graph.nodes.map(({ envelopes, ...node }) => ({ type: "node.add", node })),
    ...graph.nodes.flatMap(node => Object.entries(node.envelopes ?? {}).map(
      ([parameterId, points]) => ({ type: "envelope.set", nodeId: node.id, parameterId, points }),
    )),
    ...graph.connections.map(connection => ({ type: "connection.add", connection })),
    ...graph.timeline.map(event => ({ type: "timeline.add", event })),
    { type: "output.set", output: graph.output },
  ];
  const command = { type: "graph.apply", schemaVersion: graph.schemaVersion, graphId: graph.graphId };
  const rebuilt = value(await sdk.apply({ ...command, commandId: "rebuild", expectedRevision: 0, operations }));
  assert.deepEqual(rebuilt, { ...graph, revision: 1 });
  const edited = edit && value(await sdk.apply({
    ...command, commandId: "edit-public-parameter", expectedRevision: 1, operations: [edit],
  }));
  if (edited) {
    const expanded = value(expandSubgraphs(edited, definitions, baseNodeDefinitions()));
    const amp = expanded.nodes.find(node => node.id === subgraphNodeId("pulse-a", "amp"));
    assert.equal(amp?.parameters.gain, 0.5);
    assert.equal(amp.envelopes.gain[0].value, 0.5);
  }
  return { rebuilt, edited };
}

async function renderInChrome(graphs) {
  const browser = await (await fetch(`${chrome}/json/version`)).json();
  const page = await (await fetch(`${chrome}/json/new?${editor}/`, { method: "PUT" })).json();
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    let id = 0;
    function evaluate(expression) {
      return new Promise((resolve, reject) => {
        const request = ++id;
        const timeout = setTimeout(() => reject(new Error("Chrome evaluation timed out.")), 20000);
        const receive = event => {
          const response = JSON.parse(event.data);
          if (response.id !== request) return;
          clearTimeout(timeout);
          socket.removeEventListener("message", receive);
          const error = response.error ?? response.result?.exceptionDetails;
          if (error) reject(new Error(error.exception?.description ?? JSON.stringify(error)));
          else resolve(response.result.result.value);
        };
        socket.addEventListener("message", receive);
        socket.send(JSON.stringify({
          id: request, method: "Runtime.evaluate",
          params: { expression, returnByValue: true, awaitPromise: true },
        }));
      });
    }
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await evaluate(`location.origin === "${editor}" && document.readyState === "complete"`)) break;
      if (attempt === 39) throw new Error("Vite editor did not load.");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    const buffers = [];
    for (const request of graphs) {
      const base64 = await evaluate(`(async ({graph, definitions, channels}) => {
        const {openEngine, openTrialEngine, takeWav} = await import("/src/engine.ts");
        const value = result => {
          if (!result.ok) throw new Error(JSON.stringify(result.error));
          return result.value;
        };
        const sdk = value(definitions ? openTrialEngine(graph, definitions) : openEngine(graph, undefined, "plan"));
        const result = value(await sdk.render({graph, channels, sampleRateHz: ${rate}, durationSeconds: 1}));
        const data = new Uint8Array(await takeWav(result.artifact.id).arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < data.length; offset += 8192) {
          binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
        }
        return btoa(binary);
      })(${JSON.stringify(request)})`);
      buffers.push(Buffer.from(base64, "base64"));
    }
    return { browser: browser.Browser, buffers };
  } finally {
    socket.close();
    await fetch(`${chrome}/json/close/${page.id}`).catch(() => {});
  }
}

function decode(wav, channels) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), channels);
  assert.equal(wav.readUInt32LE(24), rate);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.length, 44 + frames * channels * 2);
  return Array.from({ length: channels }, (_, channel) =>
    Int16Array.from({ length: frames }, (_, i) => wav.readInt16LE(44 + (i * channels + channel) * 2)));
}

function difference(left, right) {
  let max = 0;
  let changed = 0;
  for (let i = 0; i < left.length; i++) {
    const delta = Math.abs(left[i] - right[i]);
    if (delta > 0) changed++;
    max = Math.max(max, delta);
  }
  return { max, changed };
}

const rms = (samples, start, end) => {
  const window = samples.subarray(Math.round(start * rate), Math.round(end * rate));
  return Math.sqrt(window.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / window.length);
};
const magnitude = (samples, frequency, start, duration) => {
  const startFrame = Math.round(start * rate);
  const count = Math.round(duration * rate);
  let sine = 0;
  let cosine = 0;
  for (let i = 0; i < count; i++) {
    const phase = 2 * Math.PI * frequency * i / rate;
    sine += samples[startFrame + i] * Math.sin(phase);
    cosine += samples[startFrame + i] * Math.cos(phase);
  }
  return 2 * Math.hypot(sine, cosine) / count / 32768;
};
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);

const measure = {
  envelope([signal]) {
    const low = magnitude(signal, 440, 0.15, 0.1);
    const high = magnitude(signal, 440, 0.65, 0.1);
    near(low, 0.28, 0.006);
    near(high, 0.4, 0.004);
    assert.ok(magnitude(signal, 430, 0.65, 0.1) < 0.002);
    return { frequencyHz: 440, low, high };
  },
  "continuous-noise"([signal], [otherSeed]) {
    const windows = [0.15, 0.45, 0.75].map(start => rms(signal, start, start + 0.1));
    // Web Audio's continuous white-noise source scales the uniform draw by 0.25.
    // The fixture's following gain multiplies that range by 0.2.
    const expectedRms = 0.25 * 0.2 / Math.sqrt(3);
    windows.forEach(level => near(level, expectedRms, 0.0015));
    assert.ok(signal.every(sample => Math.abs(sample) <= Math.ceil(0.05 * 32768)));
    assert.ok(difference(signal, otherSeed).changed > frames * 0.9);
    return { expectedRms, windows };
  },
  impulse([signal]) {
    assert.ok(rms(signal, 0.005, 0.025) > 0.05);
    assert.equal(rms(signal, 0.061, 0.95), 0);
    return { onsetRms: rms(signal, 0.005, 0.025), tailRms: 0 };
  },
  "periodic-gate"([signal]) {
    const active = [0.1, 0.4, 0.7].map(start => rms(signal, start + 0.02, start + 0.08));
    const quiet = [0.01, 0.22, 0.52, 0.82].map(start => rms(signal, start, start + 0.05));
    active.forEach(level => near(level, 0.4 / Math.sqrt(2), 0.004));
    quiet.forEach(level => assert.equal(level, 0));
    return { active, quiet };
  },
  "shared-modulation"([signal]) {
    const levels = [120, 280].map(hz =>
      [0.125, 0.375, 0.625, 0.875].map(center => magnitude(signal, hz, center - 0.025, 0.05)));
    for (const [upper, lower, nextUpper, nextLower] of levels) {
      near(upper, 0.18, 0.006);
      near(lower, 0.036, 0.006);
      near(nextUpper, upper, 0.002);
      near(nextLower, lower, 0.002);
    }
    return { levels };
  },
  "delay-tail"([signal]) {
    const first = rms(signal, 0.078, 0.105);
    const second = rms(signal, 0.158, 0.185);
    assert.equal(rms(signal, 0.01, 0.07), 0);
    assert.ok(first > 0.03);
    near(second / first, 0.45, 0.03);
    return { first, second, decayRatio: second / first };
  },
  subgraph([left, right], [editedLeft, editedRight]) {
    const leftRatio = rms(editedLeft, 0.015, 0.09) / rms(left, 0.015, 0.09);
    near(leftRatio, 2, 0.01);
    assert.ok(rms(right, 0.015, 0.09) > 0.01);
    const rightDelta = difference(right, editedRight);
    assert.ok(rightDelta.max <= 1);
    return { leftRatio, rightDelta };
  },
};

await mkdir(output, { recursive: true });
const requests = [];
for (const fixture of fixtures) {
  const { id, graph, definitions, channels = 1 } = fixture;
  const { rebuilt, edited } = await rebuild(fixture);
  const pair = [[id, graph], [`${id}-rebuilt`, rebuilt]];
  if (edited) pair.push([`${id}-edited`, edited]);
  if (id === "continuous-noise") pair.push([`${id}-other-seed`, { ...graph, seed: graph.seed + 1 }]);
  for (const [name, snapshot] of pair) {
    const file = definitions
      ? value(serializeCandidateProject(snapshot, {}, definitions))
      : serializeProject(snapshot, {});
    const restored = definitions
      ? value(parseCandidateProject(file, baseNodeDefinitions())).source
      : parseProject(file, baseNodeDefinitions()).project;
    assert.deepEqual(restored?.graph, snapshot);
    await writeFile(new URL(`${name}.soundgraph`, output), file + "\n");
    requests.push({ id: name, graph: restored.graph, definitions: restored.subgraphDefinitions, channels });
  }
}

const { browser, buffers } = await renderInChrome(requests);
const signals = new Map();
for (const [i, request] of requests.entries()) {
  await writeFile(new URL(`${request.id}.wav`, output), buffers[i]);
  signals.set(request.id, decode(buffers[i], request.channels));
}

const cases = [];
for (const { id } of fixtures) {
  const original = signals.get(id);
  const rebuilt = signals.get(`${id}-rebuilt`);
  const pcm = original.map((channel, i) => difference(channel, rebuilt[i]));
  try {
    pcm.forEach(result => assert.ok(result.max <= 1, JSON.stringify(pcm)));
    const observed = measure[id](original, signals.get(`${id}-other-seed`) ?? signals.get(`${id}-edited`));
    cases.push({ id, passed: true, pcm, observed });
  } catch (error) {
    cases.push({ id, passed: false, pcm, error: error.message });
  }
}

const evidence = { browser, rate, frames, cases };
await writeFile(new URL("results.json", output), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify(evidence, null, 2));
if (cases.some(result => !result.passed)) process.exitCode = 1;
