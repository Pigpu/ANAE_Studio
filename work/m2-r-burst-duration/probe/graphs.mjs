// Fixed short-burst graphs for the M2-R-03 duration probe.
//
// One node, one id, one seed and one export setting; only the `duration` value
// changes between cases. `exportSeconds` is the render/export window used for
// every case that renders.

const graphId = "m2r03-burst";
const nodeId = "burst";
const seed = 31415;
const exportSeconds = 1;
const sampleRateHz = 48000;
const channels = 1;

function burstGraph(parameters) {
  return {
    schemaVersion: "0.2.0",
    graphId,
    revision: 0,
    seed,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [{
      id: nodeId,
      moduleId: "anae.noise-burst",
      moduleVersion: "0.1.0",
      layerId: "main",
      parameters,
    }],
    connections: [],
    timeline: [],
    output: { nodeId, portId: "audioOut" },
  };
}

// `json` is the shape a file can carry; the in-memory cases keep non-finite
// numbers, which JSON turns into `null`.
const cases = [
  { id: "missing", parameters: {}, json: "{}", note: "no duration value at all" },
  { id: "explicit-default", parameters: { duration: 0.018 }, note: "the catalog suggestion, written out" },
  { id: "explicit-valid", parameters: { duration: 0.06 }, note: "legal non-default value" },
  { id: "below-min", parameters: { duration: 0.004 }, note: "below the 0.005 s minimum" },
  { id: "above-max", parameters: { duration: 0.081 }, note: "above the 0.08 s maximum" },
  { id: "nan", parameters: { duration: Number.NaN }, note: "in-memory only; JSON carries null" },
  { id: "infinity", parameters: { duration: Number.POSITIVE_INFINITY }, note: "in-memory only; JSON carries null" },
  { id: "null", parameters: { duration: null }, note: "what a NaN or Infinity looks like after a JSON round trip" },
];

const fixed = { graphId, nodeId, seed, exportSeconds, sampleRateHz, channels };

export { burstGraph, cases, fixed };