// Fixed graphs for the shared-fill-entry prototype. One node, one id, one seed,
// one export setting; only the module version and the `duration` value change.

const fixed = Object.freeze({
  graphId: "m2r03-fill-entry",
  nodeId: "burst",
  seed: 31415,
  sampleRateHz: 48000,
  channels: 1,
  exportSeconds: 1,
  previewSeconds: 0.4,
  previewGain: 0.05,
});

function burstGraph(options = {}) {
  const parameters = options.parameters ?? {};
  return {
    schemaVersion: "0.2.0",
    graphId: fixed.graphId,
    revision: options.revision ?? 0,
    seed: fixed.seed,
    layers: [{ id: "main", name: "Main", locked: options.layerLocked === true }],
    nodes: [{
      id: fixed.nodeId,
      moduleId: options.moduleId ?? "anae.noise-burst",
      moduleVersion: options.moduleVersion ?? "0.1.0",
      layerId: "main",
      parameters,
      ...(options.locked === true ? { locked: true } : {}),
    }],
    connections: [],
    timeline: [],
    output: { nodeId: fixed.nodeId, portId: "audioOut" },
  };
}

// `inProject` marks the cases that also exist as .soundgraph files. NaN and
// Infinity stay in memory because JSON has no representation for them.
const cases = [
  { id: "missing", graph: burstGraph(), inProject: true },
  { id: "explicit-0.018", graph: burstGraph({ parameters: { duration: 0.018 } }), inProject: true },
  { id: "explicit-0.06", graph: burstGraph({ parameters: { duration: 0.06 } }), inProject: true },
  { id: "locked-missing", graph: burstGraph({ locked: true, layerLocked: true }), inProject: true },
  { id: "out-of-range", graph: burstGraph({ parameters: { duration: 0.004 } }), inProject: true },
  { id: "null", graph: burstGraph({ parameters: { duration: null } }), inProject: true },
  { id: "unknown-version", graph: burstGraph({ moduleVersion: "0.2.0" }), inProject: true },
  { id: "unknown-module", graph: burstGraph({ moduleId: "anae.nope" }), inProject: true },
  { id: "nan", graph: burstGraph({ parameters: { duration: Number.NaN } }), inProject: false },
  { id: "infinity", graph: burstGraph({ parameters: { duration: Number.POSITIVE_INFINITY } }), inProject: false },
];

export { burstGraph, cases, fixed };