// M2-R-02 first slice: graphs used to check the two noise sources' declared
// behaviour against actual Web Audio output. Program-generated reference graphs.
// Run with work/m2-r-catalog/verify/run.mjs (needs the editor and a headless Chrome).

const endpoint = (nodeId, portId) => ({ nodeId, portId });
const node = (id, module, parameters = {}) =>
  ({ id, moduleId: `anae.${module}`, moduleVersion: "0.1.0", layerId: "main", parameters });
const audio = (from, to, port = "audioIn") =>
  ({ id: `${from}-${to}`, from: endpoint(from, "audioOut"), to: endpoint(to, port) });

function graph(id, seed, nodes, connections, output) {
  return {
    schemaVersion: "0.2.0", graphId: `catalog-${id}`, revision: 0, seed,
    layers: [{ id: "main", name: "Main", locked: false }], nodes, connections, timeline: [],
    output: endpoint(output, "audioOut"),
  };
}

// 48 kHz mono. Durations are chosen so a window never sits on the render-level
// fade (renderer-webaudio applies an 8 ms rise and fall to every render).
const cases = [
  {
    id: "white-continuous-3s",
    durationSeconds: 3,
    graph: graph("white-3s", 31415, [node("noise", "white-noise")], [], "noise"),
  },
  {
    id: "white-continuous-3s-seed2",
    durationSeconds: 3,
    graph: graph("white-3s", 31416, [node("noise", "white-noise")], [], "noise"),
  },
  {
    // Same graph as the M2-R-01 dsp-baseline "continuous-noise" fixture, so the
    // fresh render can be compared with the WAV recorded earlier.
    id: "white-gain-0.2-1s",
    durationSeconds: 1,
    graph: graph("noise", 31415, [node("noise", "white-noise"), node("gain", "gain", { gain: 0.2 })],
      [audio("noise", "gain")], "gain"),
  },
  {
    id: "burst-60ms",
    durationSeconds: 1,
    graph: graph("burst-60", 31415, [node("burst", "noise-burst", { duration: 0.06 })], [], "burst"),
  },
  {
    // The registered default is 0.018 s. The renderer reads the stored value and
    // reports INVALID_GRAPH when it is missing, so a graph must carry it.
    id: "burst-default",
    durationSeconds: 0.5,
    graph: graph("burst-default", 31415, [node("burst", "noise-burst", { duration: 0.018 })], [], "burst"),
  },
  {
    id: "burst-80ms",
    durationSeconds: 1,
    graph: graph("burst-80", 31415, [node("burst", "noise-burst", { duration: 0.08 })], [], "burst"),
  },
];

// Cases rendered twice from the same graph: identical input must give identical
// PCM. The second entry names the case it is compared with.
const repeats = [
  { id: "white-continuous-3s-repeat", of: "white-continuous-3s" },
  { id: "burst-60ms-repeat", of: "burst-60ms" },
];

export { cases, repeats };