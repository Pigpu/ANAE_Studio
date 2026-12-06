import { energyPulseDefinition, energyPulseMixGraph } from "../fixtures/plan-render/harness.ts";

const endpoint = (nodeId, portId) => ({ nodeId, portId });
const node = (id, module, parameters = {}, layerId = "main") =>
  ({ id, moduleId: `anae.${module}`, moduleVersion: "0.1.0", layerId, parameters });
const audio = (from, to, port = "audioIn") =>
  ({ id: `${from}-${to}`, from: endpoint(from, "audioOut"), to: endpoint(to, port) });
const control = (from, to) =>
  ({ id: `${from}-${to}`, from: endpoint(from, "controlOut"), to: endpoint(to, "modulationIn") });
const layer = id => ({ id, name: id, locked: false });

function graph(id, nodes, connections, output, timeline = [], layers = [layer("main")]) {
  return { schemaVersion: "0.2.0", graphId: `dsp-${id}`, revision: 0, seed: 31415,
    layers, nodes, connections, timeline, output: endpoint(output, "audioOut") };
}

const sine = frequency => node("sine", "sine", { frequency });
const burst = duration => node("burst", "noise-burst", { duration });
const trigger = (id, timeSeconds, portId) =>
  ({ id, timeSeconds, type: "trigger", target: endpoint("gate", portId) });
const fixtures = [
  {
    id: "envelope",
    graph: graph("envelope", [
      sine(440),
      { ...node("gain", "gain", { gain: 0.2 }),
        envelopes: { gain: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.5, value: 0.4 }] } },
    ], [audio("sine", "gain")], "gain"),
  },
  {
    id: "continuous-noise",
    graph: graph("noise", [node("noise", "white-noise"), node("gain", "gain", { gain: 0.2 })],
      [audio("noise", "gain")], "gain"),
  },
  { id: "impulse", graph: graph("impulse", [burst(0.06)], [], "burst") },
  {
    id: "periodic-gate",
    graph: graph("gate", [
      sine(300), node("gain", "gain", { gain: 0.4 }), node("gate", "gate"),
    ], [audio("sine", "gain"), audio("gain", "gate")], "gate",
    [0.1, 0.4, 0.7].flatMap((time, i) =>
      [trigger(`open-${i}`, time, "open"), trigger(`close-${i}`, time + 0.1, "close")])),
  },
  {
    id: "shared-modulation",
    graph: graph("shared", [
      node("a", "sine", { frequency: 120 }, "branch-a"), node("gain-a", "gain", { gain: 0.18 }, "branch-a"),
      node("b", "sine", { frequency: 280 }, "branch-b"), node("gain-b", "gain", { gain: 0.18 }, "branch-b"),
      node("lfo", "lfo", { rate: 2, depth: 0.8 }), node("mix", "mixer", { inputs: 2 }),
    ], [
      audio("a", "gain-a"), audio("b", "gain-b"), audio("gain-a", "mix", "in1"), audio("gain-b", "mix", "in2"),
      control("lfo", "gain-a"), control("lfo", "gain-b"),
    ], "mix", [], [layer("main"), layer("branch-a"), layer("branch-b")]),
  },
  {
    id: "delay-tail",
    graph: graph("tail", [
      burst(0.02), node("delay", "delay", { timeMs: 80, feedback: 0.45, wet: 1 }),
    ], [audio("burst", "delay")], "delay"),
  },
  {
    id: "subgraph",
    channels: 2,
    definitions: [energyPulseDefinition],
    graph: energyPulseMixGraph({ pitchHz: 660, intensity: 0.25 }, { pitchHz: 330, intensity: 0.35 }),
    edit: { type: "parameter.set", nodeId: "pulse-a", parameterId: "intensity", value: 0.5 },
  },
];

export { fixtures };
