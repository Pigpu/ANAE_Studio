import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection, ContractError, NodeDefinition, NodeInstance, SoundGraph } from "../../contracts/src/index.ts";
import {
  expandSubgraphs, subgraphConnectionId, subgraphNodeId, subgraphParameterOperations,
  type SubgraphDefinition, validateSoundGraph,
} from "./index.ts";
import { buildExecutionPlan } from "./execution-plan.ts";

const definitions: readonly NodeDefinition[] = [
  {
    id: "anae.sine",
    version: "0.1.0",
    description: "Generates a sine tone.",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true },
    ],
  },
  {
    id: "anae.gain",
    version: "0.1.0",
    description: "Adjusts the audio level.",
    inputs: [{ id: "audioIn", kind: "audio" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [
      { id: "gain", description: "Amplitude", unit: "linear", minimum: 0, maximum: 1, default: 0.6, automatable: true },
    ],
  },
];

const oscillator: NodeInstance = {
  id: "osc",
  moduleId: "anae.sine",
  moduleVersion: "0.1.0",
  parameters: { frequency: 440 },
};

const gain: NodeInstance = {
  id: "amp",
  moduleId: "anae.gain",
  moduleVersion: "0.1.0",
  parameters: { gain: 0.6 },
};

const connection: Connection = {
  id: "sine-to-gain",
  from: { nodeId: "osc", portId: "audioOut" },
  to: { nodeId: "amp", portId: "audioIn" },
};

const toneGraph: SoundGraph = {
  schemaVersion: "0.2.0",
  graphId: "soundgraph-test-tone",
  revision: 0,
  seed: 42,
  layers: [],
  nodes: [oscillator, gain],
  connections: [connection],
  timeline: [],
  output: { nodeId: "amp", portId: "audioOut" },
};

function expectRejection(graph: SoundGraph, code: ContractError["code"], message: RegExp): void {
  const result = validateSoundGraph(graph, definitions);
  if (result.ok) assert.fail("Expected the graph to be rejected.");
  assert.equal(result.error.code, code);
  assert.match(result.error.message, message);
}

test("accepts a 440 Hz oscillator connected to a gain node without editing the graph", () => {
  const input = structuredClone(toneGraph);
  assert.equal(validateSoundGraph(input, definitions).ok, true);
  assert.deepEqual(input, toneGraph);
});

test("accepts a node lock in schema 0.2.0 and rejects non-boolean lock states", () => {
  assert.equal(validateSoundGraph({ ...toneGraph, nodes: [{ ...oscillator, locked: true }, gain] }, definitions).ok, true);
  const invalid = { ...toneGraph, nodes: [{ ...oscillator, locked: "yes" } as unknown as NodeInstance, gain] };
  expectRejection(invalid, "INVALID_GRAPH", /non-boolean lock state/);
});

test("keeps reading legacy 0.1.0 graphs but rejects lock fields in them", () => {
  const legacy = { ...toneGraph, schemaVersion: "0.1.0" as const };
  assert.equal(validateSoundGraph(legacy, definitions).ok, true);
  expectRejection({ ...legacy, nodes: [{ ...oscillator, locked: false }, gain] }, "INVALID_SCHEMA", /cannot carry a lock/);
});

test("rejects an instance of an unknown module", () => {
  const graph = { ...toneGraph, nodes: [{ ...oscillator, moduleId: "anae.unknown" }, gain] };
  expectRejection(graph, "UNKNOWN_MODULE", /Unknown module anae\.unknown@/);
});

test("rejects a connection to a missing input port", () => {
  const graph = {
    ...toneGraph,
    connections: [{ ...connection, to: { ...connection.to, portId: "wrongInput" } }],
  };
  expectRejection(graph, "INVALID_GRAPH", /Invalid connection sine-to-gain/);
});

test("rejects an oscillator frequency outside its defined range", () => {
  const graph = { ...toneGraph, nodes: [{ ...oscillator, parameters: { frequency: 9000 } }, gain] };
  expectRejection(graph, "INVALID_GRAPH", /osc\.frequency.*outside its range/);
});

test("keeps distinct input endpoints that contain dots apart", () => {
  const dottedDefinitions: readonly NodeDefinition[] = [
    ...definitions,
    {
      id: "test.custom", version: "0.1.0", description: "Custom dotted input",
      inputs: [{ id: "b.audioIn", kind: "audio" }],
      outputs: [{ id: "audioOut", kind: "audio" }],
      parameters: [],
    },
  ];
  const dotted: SoundGraph = {
    ...toneGraph,
    nodes: [
      oscillator,
      { ...gain, id: "a.b" },
      { id: "a", moduleId: "test.custom", moduleVersion: "0.1.0", parameters: {} },
    ],
    connections: [
      { id: "to-dotted-gain", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "a.b", portId: "audioIn" } },
      { id: "to-custom", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "a", portId: "b.audioIn" } },
    ],
    output: { nodeId: "a.b", portId: "audioOut" },
  };
  assert.equal(validateSoundGraph(dotted, dottedDefinitions).ok, true);

  const duplicate: SoundGraph = {
    ...dotted,
    connections: [
      ...dotted.connections,
      { id: "to-dotted-gain-again", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "a.b", portId: "audioIn" } },
    ],
  };
  const duplicateResult = validateSoundGraph(duplicate, dottedDefinitions);
  assert.equal(duplicateResult.ok, false);
  if (!duplicateResult.ok) {
    assert.equal(duplicateResult.error.code, "INVALID_GRAPH");
    assert.match(duplicateResult.error.message, /Input a\.b\.audioIn already has a source/);
  }
});

const planDefinitions: readonly NodeDefinition[] = [
  {
    id: "anae.sine", version: "0.1.0", description: "Sine",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "frequency", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: "anae.lfo", version: "0.1.0", description: "LFO",
    inputs: [], outputs: [{ id: "controlOut", kind: "control" }],
    parameters: [{ id: "rate", description: "Rate", unit: "Hz", minimum: 0.1, maximum: 20, default: 4, automatable: false }],
  },
  {
    id: "anae.gain", version: "0.1.0", description: "Gain",
    inputs: [{ id: "audioIn", kind: "audio" }, { id: "modulationIn", kind: "control" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "gain", description: "Gain", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true }],
  },
  {
    id: "anae.mixer", version: "0.1.0", description: "Mixer",
    inputs: [{ id: "in1", kind: "audio" }, { id: "in2", kind: "audio" }],
    outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [{ id: "inputs", description: "Inputs", unit: "unitless", minimum: 1, maximum: 2, default: 2, automatable: false }],
  },
  {
    id: "anae.trigger", version: "0.1.0", description: "Trigger source",
    inputs: [{ id: "triggerIn", kind: "event" }], outputs: [{ id: "audioOut", kind: "audio" }],
    parameters: [],
  },
];

function planGraph(): SoundGraph {
  return {
    schemaVersion: "0.2.0", graphId: "plan-test", revision: 2, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 440 } },
      { id: "lfo", moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate: 4 } },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
      { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
    ],
    connections: [
      { id: "osc-gain", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "gain", portId: "audioIn" } },
      { id: "lfo-gain", from: { nodeId: "lfo", portId: "controlOut" }, to: { nodeId: "gain", portId: "modulationIn" } },
      { id: "osc-mix", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "mix", portId: "in2" } },
      { id: "gain-mix", from: { nodeId: "gain", portId: "audioOut" }, to: { nodeId: "mix", portId: "in1" } },
    ],
    timeline: [], output: { nodeId: "mix", portId: "audioOut" },
  };
}

test("builds a stable topological plan with audio, control and shared sources", () => {
  const graph = planGraph();
  const before = JSON.stringify(graph);
  const plan = buildExecutionPlan(graph, planDefinitions);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.value.order.map(node => node.id), ["osc", "lfo", "gain", "mix"]);
  assert.deepEqual(plan.value.order.map(node => `${node.moduleId}@${node.moduleVersion}`), [
    "anae.sine@0.1.0", "anae.lfo@0.1.0", "anae.gain@0.1.0", "anae.mixer@0.1.0",
  ]);
  assert.deepEqual(plan.value.snapshot.connections.map(connection => connection.id), ["osc-gain", "lfo-gain", "osc-mix", "gain-mix"]);
  assert.deepEqual(plan.value.snapshot.output, { nodeId: "mix", portId: "audioOut" });
  assert.equal(plan.value.order.filter(node => node.id === "osc").length, 1);
  assert.equal(Object.isFrozen(plan.value), true);
  assert.equal(Object.isFrozen(plan.value.order), true);
  const repeat = buildExecutionPlan(graph, planDefinitions);
  assert.deepEqual(repeat, plan);
  assert.equal(JSON.stringify(graph), before);
});

test("execution plans are isolated from the source graph and each other", () => {
  const firstGraph = planGraph();
  const secondGraph = { ...planGraph(), graphId: "plan-second", output: { nodeId: "gain", portId: "audioOut" } as const };
  const first = buildExecutionPlan(firstGraph, planDefinitions);
  const second = buildExecutionPlan(secondGraph, planDefinitions);
  assert.ok(first.ok && second.ok);
  if (!first.ok || !second.ok) return;
  assert.deepEqual(first.value.snapshot.output, { nodeId: "mix", portId: "audioOut" });
  assert.deepEqual(second.value.snapshot.output, { nodeId: "gain", portId: "audioOut" });
  (firstGraph.nodes[0]!.parameters as Record<string, number>).frequency = 880;
  assert.equal(first.value.order[0]?.id, "osc");
  assert.equal(first.value.snapshot.connections.length, 4);
  assert.throws(() => { (first.value.order as unknown as NodeInstance[]).push(firstGraph.nodes[0]!); });
});

test("an execution plan rejects a missing output and cycles while validation keeps its old behavior", () => {
  const noOutput = { ...planGraph(), output: null };
  assert.equal(validateSoundGraph(noOutput, planDefinitions).ok, true);
  const missing = buildExecutionPlan(noOutput, planDefinitions);
  assert.equal(!missing.ok && missing.error.code, "INVALID_GRAPH");
  if (!missing.ok) assert.match(missing.error.message, /output/);

  const cyclic: SoundGraph = {
    ...planGraph(),
    nodes: [
      { id: "one", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
      { id: "two", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
    ],
    connections: [
      { id: "one-two", from: { nodeId: "one", portId: "audioOut" }, to: { nodeId: "two", portId: "audioIn" } },
      { id: "two-one", from: { nodeId: "two", portId: "audioOut" }, to: { nodeId: "one", portId: "audioIn" } },
    ],
    output: { nodeId: "two", portId: "audioOut" },
  };
  const cycle = buildExecutionPlan(cyclic, planDefinitions);
  assert.equal(!cycle.ok && cycle.error.code, "INVALID_GRAPH");
  if (!cycle.ok) assert.match(cycle.error.message, /cycle/);
});

test("invalid graphs return the validation error without a plan", () => {
  const unknown = { ...planGraph(), nodes: [{ ...planGraph().nodes[0]!, moduleVersion: "9.0.0" }, ...planGraph().nodes.slice(1)] };
  const result = buildExecutionPlan(unknown, planDefinitions);
  assert.equal(!result.ok && result.error.code, "UNKNOWN_MODULE");
});

test("the plan snapshot keeps render data and same-time event order", () => {
  const base = planGraph();
  const gainWithEnvelope = {
    ...base.nodes[2]!,
    parameters: { gain: 0.5 },
    envelopes: { gain: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.5, value: 0.8 }] },
  };
  const source = structuredClone({
    ...base,
    schemaVersion: "0.2.0" as const,
    revision: 9,
    seed: 9876,
    nodes: [
      base.nodes[0]!,
      base.nodes[1]!,
      gainWithEnvelope,
      base.nodes[3]!,
      { id: "empty-gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "trigger", moduleId: "anae.trigger", moduleVersion: "0.1.0", layerId: "main", parameters: {} },
    ],
    timeline: [
      { id: "event-first", type: "trigger" as const, timeSeconds: 1, target: { nodeId: "trigger", portId: "triggerIn" } },
      { id: "event-second", type: "trigger" as const, timeSeconds: 1, target: { nodeId: "trigger", portId: "triggerIn" } },
    ],
  }) as SoundGraph;
  for (const schemaVersion of ["0.1.0", "0.2.0"] as const) {
    const graph = { ...source, schemaVersion };
    const plan = buildExecutionPlan(graph, planDefinitions);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const snapshot = plan.value.snapshot;
    assert.equal(snapshot.schemaVersion, schemaVersion);
    assert.equal(snapshot.revision, 9);
    assert.equal(snapshot.seed, 9876);
    assert.deepEqual(snapshot.timeline.map(event => event.id), ["event-first", "event-second"]);
    const gain = snapshot.nodes.find(node => node.id === "gain");
    assert.deepEqual(gain?.parameters, { gain: 0.5 });
    assert.deepEqual(gain?.envelopes?.gain, [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.5, value: 0.8 }]);
    const empty = snapshot.nodes.find(node => node.id === "empty-gain");
    assert.deepEqual(empty?.parameters, {});
    assert.equal(plan.value.order.find(node => node.id === "gain")?.moduleId, "anae.gain");
    assert.deepEqual(snapshot.connections, source.connections);
    assert.deepEqual(snapshot.output, source.output);
    assert.equal(Object.isFrozen(snapshot), true);
    assert.equal(Object.isFrozen(snapshot.nodes[0]), true);
    assert.equal(Object.isFrozen(gain?.envelopes), true);
    assert.throws(() => { (snapshot.nodes[0]!.parameters as Record<string, number>).frequency = 1; });
  }

  const plan = buildExecutionPlan(source, planDefinitions);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const frequency = plan.value.snapshot.nodes[0]!.parameters.frequency;
  (source.nodes[0]!.parameters as Record<string, number>).frequency = 880;
  (source.nodes[2]!.envelopes!.gain as unknown as Array<{ value: number }>)[1]!.value = 1;
  (source.timeline as unknown as Array<unknown>).push({ id: "late" });
  (source as unknown as { seed: number }).seed = 1;
  assert.equal(plan.value.snapshot.nodes[0]!.parameters.frequency, frequency);
  assert.equal(plan.value.snapshot.seed, 9876);
  assert.deepEqual(plan.value.snapshot.timeline.map(event => event.id), ["event-first", "event-second"]);
});

const energyPulseDefinition: SubgraphDefinition = {
  schemaVersion: "0.1.0",
  id: "anae.subgraph.energy-pulse",
  version: "0.1.0",
  description: "Sine and a short gain envelope",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [
    {
      id: "pitchHz", description: "Pulse pitch", unit: "Hz", minimum: 40, maximum: 2000, default: 440, automatable: false,
      targets: [{ nodeId: "osc", parameterId: "frequency" }],
    },
    {
      id: "intensity", description: "Pulse intensity", unit: "ratio", minimum: 0, maximum: 1, default: 0.8, automatable: false,
      targets: [
        { nodeId: "amp", parameterId: "gain" },
        { nodeId: "amp", parameterId: "gain", kind: "envelope-start" },
      ],
    },
  ],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 440 } },
    {
      id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.8 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
    },
  ],
  connections: [{ id: "osc-amp", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } }],
  output: { nodeId: "amp", portId: "audioOut" },
};

function subgraphHostGraph(): SoundGraph {
  return {
    schemaVersion: "0.2.0", graphId: "subgraph-host", revision: 3, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [
      { id: "pulse-a", moduleId: energyPulseDefinition.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "pulse-b", moduleId: energyPulseDefinition.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
    ],
    connections: [
      { id: "a-mix", from: { nodeId: "pulse-a", portId: "audioOut" }, to: { nodeId: "mix", portId: "in1" } },
      { id: "b-mix", from: { nodeId: "pulse-b", portId: "audioOut" }, to: { nodeId: "mix", portId: "in2" } },
    ],
    timeline: [], output: { nodeId: "mix", portId: "audioOut" },
  };
}

test("expands two subgraph calls into stable, non-conflicting internal nodes", () => {
  const host = subgraphHostGraph();
  const beforeHost = JSON.stringify(host);
  const beforeDefinition = JSON.stringify(energyPulseDefinition);
  const expanded = expandSubgraphs(host, [energyPulseDefinition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const graph = expanded.value;
  const aOsc = subgraphNodeId("pulse-a", "osc");
  const aAmp = subgraphNodeId("pulse-a", "amp");
  const bOsc = subgraphNodeId("pulse-b", "osc");
  const bAmp = subgraphNodeId("pulse-b", "amp");
  assert.deepEqual(graph.nodes.map(node => node.id), ["mix", aOsc, aAmp, bOsc, bAmp]);
  const legalId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  assert.ok(graph.nodes.every(node => legalId.test(node.id)));
  assert.ok(graph.connections.every(connection => legalId.test(connection.id)));
  assert.ok(graph.connections.every(connection => legalId.test(connection.from.nodeId) && legalId.test(connection.to.nodeId)));
  assert.equal(new Set(graph.nodes.map(node => node.id)).size, graph.nodes.length);
  assert.equal(new Set(graph.connections.map(connection => connection.id)).size, graph.connections.length);
  assert.equal(graph.nodes.some(node => node.moduleId.startsWith("anae.subgraph.")), false);
  assert.deepEqual(graph.nodes.filter(node => node.id.startsWith("sg-")).map(node => node.layerId), ["main", "main", "main", "main"]);
  assert.deepEqual(graph.connections.find(connection => connection.id === "a-mix"), {
    id: "a-mix",
    from: { nodeId: aAmp, portId: "audioOut" },
    to: { nodeId: "mix", portId: "in1" },
  });
  assert.deepEqual(graph.connections.find(connection => connection.id === "b-mix"), {
    id: "b-mix",
    from: { nodeId: bAmp, portId: "audioOut" },
    to: { nodeId: "mix", portId: "in2" },
  });
  const internalConnection = subgraphConnectionId("pulse-a", "osc-amp");
  assert.deepEqual(graph.connections.find(connection => connection.id === internalConnection), {
    id: internalConnection,
    from: { nodeId: aOsc, portId: "audioOut" },
    to: { nodeId: aAmp, portId: "audioIn" },
  });
  const repeated = expandSubgraphs(host, [energyPulseDefinition], planDefinitions);
  assert.deepEqual(repeated, expanded);
  assert.equal(JSON.stringify(host), beforeHost);
  assert.equal(JSON.stringify(energyPulseDefinition), beforeDefinition);
});

test("a single subgraph call can be the host output and its endpoint is remapped", () => {
  const host: SoundGraph = {
    schemaVersion: "0.2.0", graphId: "subgraph-direct", revision: 0, seed: 42,
    layers: [{ id: "main", name: "Main", locked: false }],
    nodes: [{ id: "pulse-a", moduleId: energyPulseDefinition.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} }],
    connections: [],
    timeline: [],
    output: { nodeId: "pulse-a", portId: "audioOut" },
  };
  const expanded = expandSubgraphs(host, [energyPulseDefinition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  assert.deepEqual(expanded.value.output, {
    nodeId: subgraphNodeId("pulse-a", "amp"),
    portId: "audioOut",
  });
  assert.equal(expanded.value.nodes.some(node => node.id === "pulse-a"), false);
  assert.equal(validateSoundGraph(expanded.value, planDefinitions).ok, true);

  const badPort = { ...host, output: { nodeId: "pulse-a", portId: "wrong" } };
  const rejected = expandSubgraphs(badPort, [energyPulseDefinition], planDefinitions);
  assert.equal(!rejected.ok && rejected.error.code, "INVALID_GRAPH");
  if (!rejected.ok) assert.match(rejected.error.message, /has no output port/);
});

test("expanded IDs stay legal and stable for long call and local IDs", () => {
  const callId = `long-${"a".repeat(120)}`;
  const localId = `local-${"b".repeat(120)}`;
  const nodeId = subgraphNodeId(callId, localId);
  const connectionId = subgraphConnectionId(callId, localId);
  const legal = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  assert.equal(legal.test(nodeId), true);
  assert.equal(legal.test(connectionId), true);
  assert.ok(nodeId.length <= 128 && connectionId.length <= 128);
  assert.equal(subgraphNodeId(callId, localId), nodeId);
  assert.notEqual(subgraphNodeId(callId, `${localId}-other`), nodeId);
});

test("rejects a sample player inside a used subgraph definition with call and local node paths", () => {
  const sampleDefinition: SubgraphDefinition = {
    ...energyPulseDefinition,
    parameters: energyPulseDefinition.parameters.filter(parameter => parameter.id !== 'pitchHz'),
    nodes: energyPulseDefinition.nodes.map(node => node.id === 'osc'
      ? { ...node, moduleId: 'anae.sample-player', parameters: { sampleId: 1 } }
      : node),
  };
  const expanded = expandSubgraphs(subgraphHostGraph(), [sampleDefinition], planDefinitions);
  assert.equal(expanded.ok, false);
  if (expanded.ok) return;
  assert.equal(expanded.error.code, 'INVALID_GRAPH');
  assert.match(expanded.error.message, /anae\.subgraph\.energy-pulse@0\.1\.0/);
  assert.match(expanded.error.message, /local node osc/);
  assert.match(expanded.error.message, /call pulse-a/);
});

test("expands public subgraph parameters into internal values for one instance only", () => {
  const host = {
    ...subgraphHostGraph(),
    nodes: subgraphHostGraph().nodes.map(node => node.id === "pulse-a" ? { ...node, parameters: { pitchHz: 660, intensity: 0.3 } } : node),
  };
  const expanded = expandSubgraphs(host, [energyPulseDefinition], planDefinitions);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  const find = (id: string) => expanded.value.nodes.find(node => node.id === id);
  assert.deepEqual(find(subgraphNodeId("pulse-a", "osc"))?.parameters, { frequency: 660 });
  assert.deepEqual(find(subgraphNodeId("pulse-a", "amp"))?.parameters, { gain: 0.3 });
  assert.deepEqual(find(subgraphNodeId("pulse-a", "amp"))?.envelopes?.gain, [{ timeSeconds: 0, value: 0.3 }, { timeSeconds: 0.12, value: 0 }]);
  assert.deepEqual(find(subgraphNodeId("pulse-b", "osc"))?.parameters, { frequency: 440 });
  assert.deepEqual(find(subgraphNodeId("pulse-b", "amp"))?.parameters, { gain: 0.8 });
  assert.deepEqual(find(subgraphNodeId("pulse-b", "amp"))?.envelopes?.gain, [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }]);

  const operations = subgraphParameterOperations(energyPulseDefinition, "pulse-a", { pitchHz: 660, intensity: 0.5 }, planDefinitions);
  assert.equal(operations.ok, true);
  if (!operations.ok) return;
  assert.deepEqual(operations.value, [
    { type: "parameter.set", nodeId: subgraphNodeId("pulse-a", "osc"), parameterId: "frequency", value: 660 },
    { type: "parameter.set", nodeId: subgraphNodeId("pulse-a", "amp"), parameterId: "gain", value: 0.5 },
    {
      type: "envelope.set", nodeId: subgraphNodeId("pulse-a", "amp"), parameterId: "gain",
      points: [{ timeSeconds: 0, value: 0.5 }, { timeSeconds: 0.12, value: 0 }],
    },
  ]);
});

test("rejects invalid, unknown, missing and duplicate public parameter mappings", () => {
  const invalidHost = {
    ...subgraphHostGraph(),
    nodes: subgraphHostGraph().nodes.map(node => node.id === "pulse-a" ? { ...node, parameters: { pitchHz: 3000 } } : node),
  };
  const invalid = expandSubgraphs(invalidHost, [energyPulseDefinition], planDefinitions);
  assert.equal(!invalid.ok && invalid.error.code, "INVALID_GRAPH");
  if (!invalid.ok) assert.match(invalid.error.message, /outside its range/);

  const unknownHost = {
    ...subgraphHostGraph(),
    nodes: subgraphHostGraph().nodes.map(node => node.id === "pulse-a" ? { ...node, parameters: { volume: 1 } } : node),
  };
  const unknown = expandSubgraphs(unknownHost, [energyPulseDefinition], planDefinitions);
  assert.equal(!unknown.ok && unknown.error.code, "INVALID_GRAPH");
  if (!unknown.ok) assert.match(unknown.error.message, /Unknown subgraph parameter/);

  const missingTarget: SubgraphDefinition = {
    ...energyPulseDefinition,
    parameters: energyPulseDefinition.parameters.map(parameter => (
      parameter.id === "pitchHz"
        ? { ...parameter, targets: [{ nodeId: "missing", parameterId: "frequency" }] }
        : parameter
    )),
  };
  const missingResult = expandSubgraphs(subgraphHostGraph(), [missingTarget], planDefinitions);
  assert.equal(!missingResult.ok && missingResult.error.code, "INVALID_GRAPH");
  if (!missingResult.ok) assert.match(missingResult.error.message, /target node missing/);

  const duplicateTarget: SubgraphDefinition = {
    ...energyPulseDefinition,
    parameters: energyPulseDefinition.parameters.map(parameter => (
      parameter.id === "intensity"
        ? { ...parameter, targets: [...parameter.targets, { nodeId: "amp", parameterId: "gain" }] }
        : parameter
    )),
  };
  const duplicateResult = expandSubgraphs(subgraphHostGraph(), [duplicateTarget], planDefinitions);
  assert.equal(!duplicateResult.ok && duplicateResult.error.code, "INVALID_GRAPH");
  if (!duplicateResult.ok) assert.match(duplicateResult.error.message, /mapped twice/);
});

test("subgraph expansion reports missing, mismatched, invalid and colliding references", () => {
  const missing = {
    ...subgraphHostGraph(),
    nodes: subgraphHostGraph().nodes.map(node => node.id === "pulse-a" ? { ...node, moduleId: "anae.subgraph.unknown" } : node),
  };
  const missingResult = expandSubgraphs(missing, [energyPulseDefinition], planDefinitions);
  assert.equal(!missingResult.ok && missingResult.error.code, "UNKNOWN_MODULE");
  if (!missingResult.ok) assert.match(missingResult.error.message, /Unknown subgraph/);

  const mismatch = {
    ...subgraphHostGraph(),
    nodes: subgraphHostGraph().nodes.map(node => node.id === "pulse-a" ? { ...node, moduleVersion: "9.9.9" } : node),
  };
  const mismatchResult = expandSubgraphs(mismatch, [energyPulseDefinition], planDefinitions);
  assert.equal(!mismatchResult.ok && mismatchResult.error.code, "UNKNOWN_MODULE");
  if (!mismatchResult.ok) assert.match(mismatchResult.error.message, /not available/);

  const badOutput: SubgraphDefinition = { ...energyPulseDefinition, output: { nodeId: "missing", portId: "audioOut" } };
  const badOutputResult = expandSubgraphs(subgraphHostGraph(), [badOutput], planDefinitions);
  assert.equal(!badOutputResult.ok && badOutputResult.error.code, "INVALID_GRAPH");
  if (!badOutputResult.ok) assert.match(badOutputResult.error.message, /output node/);

  const collision = {
    ...subgraphHostGraph(),
    nodes: [...subgraphHostGraph().nodes, { id: subgraphNodeId("pulse-a", "osc"), moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } }],
  };
  const collisionResult = expandSubgraphs(collision, [energyPulseDefinition], planDefinitions);
  assert.equal(!collisionResult.ok && collisionResult.error.code, "INVALID_GRAPH");
  if (!collisionResult.ok) assert.match(collisionResult.error.message, /collides/);
});
