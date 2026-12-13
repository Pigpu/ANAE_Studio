// M2-R-14 public subgraph SDK tests.
//
// This file only imports public package entries (packages/contracts,
// packages/soundgraph, packages/renderer-webaudio, packages/sdk). It must never
// import apps/anae-editor: the point of the card is that an external consumer
// can author, query, validate, render, save and reopen subgraph projects
// without the application's private modules.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  EngineCommand, NodeDefinition, SoundGraph,
} from "../../packages/contracts/src/index.ts";
import type { SubgraphDefinition, SubgraphDefinitionV2 } from "../../packages/soundgraph/src/index.ts";
import {
  createPlanWebAudioRenderer,
} from "../../packages/renderer-webaudio/src/index.ts";
import {
  builtinModuleDefinitions, bundledPluginManifests, createSubgraphQuery, createSubgraphWorkspace,
  createSubgraphWorkspaceFromProject, catalogDependencyClosure, encodeBase64, contentIdentityOf,
  copySubgraphDefinition, decodePcm16Wav, derivePublicParameters, documentSampleHandles, documentToV4Project,
  editSubgraphDefinition, expandSubgraphDocument, findUnifiedModuleEntry, listUnifiedModuleCatalog,
  parseV4Project, planDefinitionUpgrade, prepareSubgraphDocumentExecution, renderSubgraphDocument,
  migrateDocumentDefinitions, normalizeDocumentDefinition, resolveV4ProjectAssets, resolveV4ProjectSamples, serializeV4Project, subgraphCallNode,
  subgraphDocumentDiagnostics, v4ProjectToDocument, validateSubgraphDocument, wrapSelection,
  type SubgraphDocument,
} from "../../packages/sdk/src/index.ts";

const modules: readonly NodeDefinition[] = builtinModuleDefinitions;
const layer = [{ id: "main", name: "Main", locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});

function emptyGraph(graphId = "sdk-graph", revision = 0): SoundGraph {
  return {
    schemaVersion: "0.2.0", graphId, revision, seed: 7, layers: layer,
    nodes: [], connections: [], timeline: [], output: null,
  };
}

function sourceDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-source",
    version: "0.1.0",
    description: "Parameterised sine source",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "osc", portId: "audioOut" } }],
    parameters: [{
      id: "pitch", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 330,
      automatable: true, targets: [{ nodeId: "osc", parameterId: "frequency", scale: 1, offset: 0 }],
    }],
    nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency: 330 } }],
    connections: [],
  };
}

function dualDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-dual",
    version: "0.1.0",
    description: "Two gain lanes",
    inputs: [
      { id: "audioA", kind: "audio", targets: [{ nodeId: "gainA", portId: "audioIn" }] },
      { id: "audioB", kind: "audio", targets: [{ nodeId: "gainB", portId: "audioIn" }] },
    ],
    outputs: [
      { id: "outA", kind: "audio", source: { nodeId: "gainA", portId: "audioOut" } },
      { id: "outB", kind: "audio", source: { nodeId: "gainB", portId: "audioOut" } },
    ],
    parameters: [],
    nodes: [
      { id: "gainA", moduleId: "anae.gain", moduleVersion: "0.1.0", parameters: { gain: 0.4 } },
      { id: "gainB", moduleId: "anae.gain", moduleVersion: "0.1.0", parameters: { gain: 0.7 } },
    ],
    connections: [],
  };
}

function controlProcessorDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-control-in",
    version: "0.1.0",
    description: "Gain with a shared control input",
    inputs: [
      { id: "audioIn", kind: "audio", targets: [{ nodeId: "gain", portId: "audioIn" }] },
      { id: "mod", kind: "control", required: false, targets: [{ nodeId: "gain", portId: "modulationIn" }] },
    ],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gain", portId: "audioOut" } }],
    parameters: [],
    nodes: [{ id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", parameters: { gain: 0.5 } }],
    connections: [],
  };
}

function lfoDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-control-out",
    version: "0.1.0",
    description: "Control source",
    inputs: [],
    outputs: [{ id: "controlOut", kind: "control", source: { nodeId: "lfo", portId: "controlOut" } }],
    parameters: [],
    nodes: [{ id: "lfo", moduleId: "anae.lfo", moduleVersion: "0.1.0", parameters: { rate: 3, depth: 0.5 } }],
    connections: [],
  };
}

function eventGateDefinition(): SubgraphDefinitionV2 {
  return {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-event-in",
    version: "0.1.0",
    description: "Audio gate opened by an external event input",
    inputs: [
      { id: "audioIn", kind: "audio", targets: [{ nodeId: "gate", portId: "audioIn" }] },
      { id: "open", kind: "event", required: false, targets: [{ nodeId: "gate", portId: "open" }] },
    ],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "gate", portId: "audioOut" } }],
    parameters: [],
    nodes: [{ id: "gate", moduleId: "anae.gate", moduleVersion: "0.1.0", parameters: {} }],
    connections: [],
  };
}

function sampleDefinition(assetId: string): SubgraphDefinition {
  return {
    schemaVersion: "0.3.0",
    id: "anae.subgraph.sdk-sample",
    version: "0.1.0",
    description: "One embedded sample voice",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "hit", portId: "audioOut" } }],
    parameters: [],
    nodes: [{ id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.2.0", parameters: { sampleId: 1, loop: 0 } }],
    connections: [],
    samples: [{ localNodeId: "hit", assetId }],
  };
}

function pcm16Wav(frames = 2400, sampleRate = 48000, frequency = 220): Uint8Array {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, frames * 2, true);
  for (let frame = 0; frame < frames; frame += 1) {
    view.setInt16(44 + frame * 2, Math.round(Math.sin((frame / sampleRate) * 2 * Math.PI * frequency) * 8000), true);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Wrap a selection into a definition and rewrite the host graph.
// ---------------------------------------------------------------------------

test("wrapSelection writes explicit ports/targets and host operations rebuild the rewritten graph through Core rules", () => {
  const graph: SoundGraph = {
    ...emptyGraph("wrap-source"),
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 330 } },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
    ],
    connections: [link("osc-gain", "osc", "audioOut", "gain", "audioIn")],
    output: { nodeId: "gain", portId: "audioOut" },
  };
  const wrapped = wrapSelection(graph, ["osc", "gain"], modules, {
    id: "anae.subgraph.wrap-source", version: "0.1.0",
    parameters: [{
      id: "pitch", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 330, automatable: true,
      targets: [{ nodeId: "osc", parameterId: "frequency", kind: "parameter", scale: 1, offset: 0 }],
    }],
  });
  assert.equal(wrapped.ok, true);
  if (!wrapped.ok) return;
  const definition = wrapped.value.definition as SubgraphDefinitionV2;
  assert.equal(definition.inputs.length, 0);
  assert.equal(definition.outputs.length, 1);
  assert.deepEqual(definition.outputs[0]!.source, { nodeId: "gain", portId: "audioOut" });
  assert.equal(definition.nodes.length, 2);
  assert.equal(definition.connections.length, 1);
  assert.deepEqual(definition.nodes.map((node) => node.layerId), [undefined, undefined]);
  assert.equal(wrapped.value.hostGraph.nodes.length, 1);
  assert.equal(wrapped.value.hostGraph.nodes[0]!.moduleId, "anae.subgraph.wrap-source");
  assert.deepEqual(wrapped.value.hostGraph.nodes[0]!.parameters, { pitch: 330 });
  assert.deepEqual(wrapped.value.hostGraph.output, { nodeId: wrapped.value.callNodeId, portId: definition.outputs[0]!.id });

  // The returned operations are ordinary graph.apply operations: build a
  // fresh Core-shaped document and verify the final graph equals hostGraph.
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [], assets: [] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const commit = workspace.value.commit({
    editId: "wrap-1",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [
      { type: "definition.put", definition },
      { type: "graph.apply", command: {
        schemaVersion: "0.2.0", type: "graph.apply", commandId: "wrap-cmd", graphId: graph.graphId,
        expectedRevision: 0, operations: wrapped.value.operations as unknown as EngineCommand["operations"],
      } },
    ],
  });
  assert.equal(commit.ok, true);
  if (!commit.ok) return;
  assert.equal(commit.value.graph.revision, 1);
  assert.deepEqual({ ...commit.value.graph, revision: 0 }, wrapped.value.hostGraph);
  assert.equal(commit.value.revision.definitionRevision, 1);
});

test("wrapSelection keeps multiple audio inputs and outputs with explicit internal mappings", () => {
  const graph: SoundGraph = {
    ...emptyGraph("wrap-dual"),
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
      { id: "noise", moduleId: "anae.white-noise", moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "left", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.3 } },
      { id: "right", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.6 } },
      { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
    ],
    connections: [
      link("osc-left", "osc", "audioOut", "left", "audioIn"),
      link("noise-right", "noise", "audioOut", "right", "audioIn"),
      link("left-mix", "left", "audioOut", "mix", "in1"),
      link("right-mix", "right", "audioOut", "mix", "in2"),
    ],
    output: { nodeId: "mix", portId: "audioOut" },
  };
  const wrapped = wrapSelection(graph, ["left", "right"], modules, {
    id: "anae.subgraph.wrap-dual", version: "0.1.0",
  });
  assert.equal(wrapped.ok, true);
  if (!wrapped.ok) return;
  const definition = wrapped.value.definition as SubgraphDefinitionV2;
  assert.equal(definition.inputs.length, 2);
  assert.equal(definition.outputs.length, 2);
  assert.deepEqual(definition.inputs.map((port) => port.kind), ["audio", "audio"]);
  assert.equal(definition.inputs.every((port) => port.targets.length === 1), true);
  // Each external lane stays connected through the call; the internal mapping
  // names the real internal input endpoint.
  assert.deepEqual(
    definition.inputs.flatMap((port) => port.targets),
    [{ nodeId: "left", portId: "audioIn" }, { nodeId: "right", portId: "audioIn" }],
  );
  assert.equal(wrapped.value.hostGraph.nodes.filter((node) => node.moduleId === "anae.subgraph.wrap-dual").length, 1);
  assert.equal(wrapped.value.hostGraph.connections.filter((connection) => connection.from.nodeId === wrapped.value.callNodeId).length, 2);
  assert.equal(wrapped.value.hostGraph.connections.filter((connection) => connection.to.nodeId === wrapped.value.callNodeId).length, 2);
});

test("wrapSelection keeps control and event boundaries optional", () => {
  const graph: SoundGraph = {
    ...emptyGraph("wrap-signals"),
    nodes: [
      { id: "lfo", moduleId: "anae.lfo", moduleVersion: "0.1.0", layerId: "main", parameters: { rate: 4, depth: 0.5 } },
      { id: "gate", moduleId: "anae.gate", moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "source", moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main", parameters: { atSeconds: 0.1 } },
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
    ],
    connections: [
      link("osc-gate", "osc", "audioOut", "gate", "audioIn"),
      link("source-open", "source", "eventOut", "gate", "open"),
    ],
    output: { nodeId: "gate", portId: "audioOut" },
  };
  const wrapped = wrapSelection(graph, ["gate"], modules, {
    id: "anae.subgraph.wrap-gate", version: "0.1.0",
  });
  assert.equal(wrapped.ok, true);
  if (!wrapped.ok) return;
  const definition = wrapped.value.definition as SubgraphDefinitionV2;
  const kinds = definition.inputs.map((port) => port.kind).sort();
  assert.deepEqual(kinds, ["audio", "event"]);
  const eventPort = definition.inputs.find((port) => port.kind === "event")!;
  assert.equal(eventPort.required, false);
  const audioPort = definition.inputs.find((port) => port.kind === "audio")!;
  assert.equal(audioPort.required, undefined); // audio inputs default to required
});

test("wrapSelection rejects unsafe selections with located diagnostics", () => {
  const graph: SoundGraph = {
    ...emptyGraph("wrap-reject"),
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
      { id: "gain", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "other", parameters: { gain: 0.5 }, locked: true },
      { id: "hit", moduleId: "anae.sample-player", moduleVersion: "0.1.0", layerId: "main", parameters: { sampleId: 3 } },
    ],
    connections: [],
    output: null,
  };
  const empty = wrapSelection(graph, [], modules, { version: "0.1.0" });
  assert.equal(empty.ok, false);
  const unknown = wrapSelection(graph, ["missing"], modules, { version: "0.1.0" });
  assert.equal(unknown.ok, false);
  const locked = wrapSelection(graph, ["gain"], modules, { version: "0.1.0" });
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.error.code, "LOCKED_SCOPE");
  const crossLayer = wrapSelection(graph, ["osc", "gain"], modules, { version: "0.1.0" });
  assert.equal(crossLayer.ok, false);
  const sample = wrapSelection(graph, ["hit"], modules, { version: "0.1.0" });
  assert.equal(sample.ok, false);
  if (!sample.ok) assert.match(sample.error.message, /sampleBindings/);

  const timelineGraph: SoundGraph = {
    ...graph,
    nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } }],
    timeline: [{ id: "hit", type: "trigger", timeSeconds: 0.1, target: { nodeId: "osc", portId: "audioOut" } }],
    output: { nodeId: "osc", portId: "audioOut" },
  };
  const timeline = wrapSelection(timelineGraph, ["osc"], modules, { version: "0.1.0" });
  assert.equal(timeline.ok, false);
  if (!timeline.ok) assert.equal(timeline.error.code, "UNSUPPORTED_CAPABILITY");
});

// ---------------------------------------------------------------------------
// Definition editing, copy and explicit version upgrades.
// ---------------------------------------------------------------------------

test("editSubgraphDefinition edits display text, targets, ports and public parameters", () => {
  const definition = controlProcessorDefinition();
  const edited = editSubgraphDefinition(definition, [
    { type: "description.set", description: "Renamed" },
    { type: "port.displayName.set", direction: "input", portId: "audioIn", displayName: "Main in" },
    { type: "input.targets.set", portId: "mod", targets: [{ nodeId: "gain", portId: "modulationIn" }] },
    { type: "parameter.add", parameter: {
      id: "level", description: "Level", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true,
      targets: [{ nodeId: "gain", parameterId: "gain" }],
    } },
    { type: "port.description.set", direction: "output", portId: "audioOut", description: "Main out" },
  ], modules);
  assert.equal(edited.ok, true);
  if (!edited.ok) return;
  assert.equal(edited.value.description, "Renamed");
  const editedPorts = edited.value as SubgraphDefinitionV2;
  assert.equal(editedPorts.inputs.find((port) => port.id === "audioIn")!.displayName, "Main in");
  assert.equal(editedPorts.inputs.find((port) => port.id === "audioIn")!.required, undefined);
  assert.equal(edited.value.parameters.length, 1);
  // M2-R-07a: an optional audio input must target a port with a defined
  // unconnected behaviour; a gain input has none, so the edit is rejected.
  const optionalGain = editSubgraphDefinition(definition, [
    { type: "port.required.set", portId: "audioIn", required: false },
  ], modules);
  assert.equal(optionalGain.ok, false);
  if (!optionalGain.ok) assert.match(optionalGain.error.message, /requires a source/);
  const invalidTarget = editSubgraphDefinition(definition, [
    { type: "input.targets.set", portId: "audioIn", targets: [{ nodeId: "missing", portId: "audioIn" }] },
  ], modules);
  assert.equal(invalidTarget.ok, false);
  const removedPort = editSubgraphDefinition(definition, [
    { type: "port.remove", direction: "output", portId: "audioOut" },
  ], modules);
  assert.equal(removedPort.ok, true);
  const legacy = editSubgraphDefinition({
    schemaVersion: "0.1.0", id: "anae.subgraph.legacy", version: "0.1.0", description: "",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [],
    nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency: 220 } }],
    connections: [], output: { nodeId: "osc", portId: "audioOut" },
  }, [{ type: "description.set", description: "x" }]);
  // M2-R-14c: description text is representable in the frozen 0.1.0 file shape
  // and is edited in place (returned as the normalized runtime view); port text
  // and structure still need an explicit 0.2.0 version.
  assert.equal(legacy.ok, true);
  if (legacy.ok) {
    assert.equal(legacy.value.schemaVersion, "0.2.0");
    assert.equal(legacy.value.description, "x");
  }
  const legacyStructural = editSubgraphDefinition({
    schemaVersion: "0.1.0", id: "anae.subgraph.legacy", version: "0.1.0", description: "",
    inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [],
    nodes: [{ id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency: 220 } }],
    connections: [], output: { nodeId: "osc", portId: "audioOut" },
  }, [{ type: "port.displayName.set", direction: "output", portId: "audioOut", displayName: "Out" }]);
  assert.equal(legacyStructural.ok, false);
  if (!legacyStructural.ok) assert.equal(legacyStructural.error.code, "UNSUPPORTED_CAPABILITY");
});

test("copySubgraphDefinition keeps the body under a new identity and refuses the same identity", () => {
  const copy = copySubgraphDefinition(sourceDefinition(), { id: "anae.subgraph.sdk-source-copy", version: "0.2.0" });
  assert.equal(copy.ok, true);
  if (!copy.ok) return;
  assert.equal(copy.value.id, "anae.subgraph.sdk-source-copy");
  assert.equal(copy.value.version, "0.2.0");
  assert.deepEqual(copy.value.parameters, sourceDefinition().parameters);
  const same = copySubgraphDefinition(sourceDefinition(), { version: "0.1.0" });
  assert.equal(same.ok, false);
  const badId = copySubgraphDefinition(sourceDefinition(), { id: "not-a-subgraph", version: "0.2.0" });
  assert.equal(badId.ok, false);
});

test("a new definition version never changes existing calls until an explicit upgrade is committed", () => {
  const v1 = sourceDefinition();
  const v2: SubgraphDefinitionV2 = {
    schemaVersion: "0.2.0",
    id: v1.id,
    version: "0.2.0",
    description: "Parameterised sine source with an output level",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "level", portId: "audioOut" } }],
    parameters: [
      v1.parameters[0]!,
      { id: "level", description: "Output level", unit: "linear", minimum: 0, maximum: 1, default: 0.5, automatable: true, targets: [{ nodeId: "level", parameterId: "gain", scale: 1, offset: 0 }] },
    ],
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency: 330 } },
      { id: "level", moduleId: "anae.gain", moduleVersion: "0.1.0", parameters: { gain: 0.5 } },
    ],
    connections: [link("osc-level", "osc", "audioOut", "level", "audioIn")],
  };
  const call = subgraphCallNode(v1, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = {
    ...emptyGraph("upgrade"),
    nodes: [call.value],
    output: { nodeId: "call", portId: "audioOut" },
  };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [v1] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const put = ws.commit({
    editId: "put-v2",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "definition.put", definition: v2 }],
  });
  assert.equal(put.ok, true);
  if (!put.ok) return;
  assert.equal(put.value.revision.definitionRevision, 1);
  // The existing call still points at 0.1.0: adding a version is not a silent upgrade.
  assert.equal(ws.readGraph().nodes[0]!.moduleVersion, "0.1.0");
  const impact = planDefinitionUpgrade(ws.readGraph(), ws.definitions(), modules, v2);
  assert.equal(impact.ok, true);
  if (!impact.ok) return;
  assert.deepEqual(impact.value.impact.affectedCallNodeIds, ["call"]);
  assert.equal(impact.value.impact.breaking.length, 0);

  // Removing an old version that instances still use is refused.
  const usedRemoval = ws.commit({
    editId: "remove-v1-in-use",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "definition.remove", id: v1.id, version: "0.1.0" }],
  });
  assert.equal(usedRemoval.ok, false);
  if (!usedRemoval.ok) assert.equal(usedRemoval.error.code, "LOCKED_SCOPE");

  const upgrade = ws.commit({
    editId: "upgrade-call",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "call.upgrade", callNodeIds: ["call"], to: { id: v2.id, version: "0.2.0" } }],
  });
  assert.equal(upgrade.ok, true);
  if (!upgrade.ok) return;
  const upgraded = ws.readGraph().nodes[0]!;
  assert.equal(upgraded.moduleVersion, "0.2.0");
  assert.equal(upgraded.parameters.pitch, 330);
  assert.equal(upgraded.parameters.level, 0.5);
  assert.deepEqual(ws.readGraph().output, { nodeId: "call", portId: "audioOut" });

  const removalUnused = ws.commit({
    editId: "remove-v1-now-unused",
    expectedGraphRevision: 1,
    expectedDefinitionRevision: 2,
    operations: [{ type: "definition.remove", id: v1.id, version: "0.1.0" }],
  });
  assert.equal(removalUnused.ok, true);
});

test("in-place definition edits are limited to presentation metadata while instances use the version", () => {
  const v1 = sourceDefinition();
  const call = subgraphCallNode(v1, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("locked-def"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [v1] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const rename = ws.commit({
    editId: "rename-port",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "definition.edit", id: v1.id, version: v1.version, edits: [
      { type: "port.displayName.set", direction: "input", portId: "unused", displayName: "x" },
    ] }],
  });
  // Port does not exist: located NOT_FOUND, nothing committed.
  assert.equal(rename.ok, false);
  if (!rename.ok) assert.equal(rename.error.code, "NOT_FOUND");
  assert.equal(ws.revision().definitionRevision, 0);

  const structural = ws.commit({
    editId: "structural-edit",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "definition.edit", id: v1.id, version: v1.version, edits: [
      { type: "parameter.add", parameter: { id: "extra", description: "x", unit: "linear", minimum: 0, maximum: 1, default: 0, automatable: false, targets: [{ nodeId: "osc", parameterId: "frequency" }] } },
    ] }],
  });
  assert.equal(structural.ok, false);
  if (!structural.ok) assert.equal(structural.error.code, "LOCKED_SCOPE");

  const description = ws.commit({
    editId: "description-edit",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "definition.edit", id: v1.id, version: v1.version, edits: [
      { type: "description.set", description: "in place" },
    ] }],
  });
  assert.equal(description.ok, true);
  if (description.ok) assert.equal(description.value.definitions[0]!.description, "in place");
});

// ---------------------------------------------------------------------------
// Calls, cross-subgraph wiring and nesting.
// ---------------------------------------------------------------------------

test("subgraphCallNode validates public parameter values and creates a plain call node", () => {
  const definition = sourceDefinition();
  const good = subgraphCallNode(definition, { id: "call", layerId: "main", parameters: { pitch: 440 } });
  assert.equal(good.ok, true);
  if (good.ok) assert.deepEqual(good.value.parameters, { pitch: 440 });
  const outOfRange = subgraphCallNode(definition, { id: "call", parameters: { pitch: 1 } });
  assert.equal(outOfRange.ok, false);
  const unknown = subgraphCallNode(definition, { id: "call", parameters: { wobble: 1 } });
  assert.equal(unknown.ok, false);
});

test("cross-subgraph control wiring is visible through the layered query", () => {
  const controlSource = lfoDefinition();
  const processor = controlProcessorDefinition();
  const graph: SoundGraph = {
    ...emptyGraph("control-wiring"),
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
      { id: "mod", moduleId: controlSource.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
      { id: "proc", moduleId: processor.id, moduleVersion: "0.1.0", layerId: "main", parameters: {} },
    ],
    connections: [
      link("osc-proc", "osc", "audioOut", "proc", "audioIn"),
      link("mod-proc", "mod", "controlOut", "proc", "mod"),
    ],
    output: { nodeId: "proc", portId: "audioOut" },
  };
  const document: SubgraphDocument = { graph, subgraphDefinitions: [controlSource, processor] };
  assert.equal(validateSubgraphDocument(document, modules).ok, true);
  const query = createSubgraphQuery(graph, document.subgraphDefinitions, modules);
  const links = query.controlSources();
  assert.equal(links.length, 1);
  assert.equal(links[0]!.sourceThrough?.definitionId, controlSource.id);
  assert.equal(links[0]!.targetThrough?.definitionId, processor.id);
  assert.equal(query.expandedGraph().connections.some((connection) => connection.to.portId === "modulationIn"), true);
  const expanded = expandSubgraphDocument(document, modules);
  assert.equal(expanded.ok, true);
});

test("nested definitions keep exact versions, dependency closure and instance paths queryable", () => {
  const inner = sourceDefinition();
  const outer: SubgraphDefinitionV2 = {
    schemaVersion: "0.2.0",
    id: "anae.subgraph.sdk-outer",
    version: "0.1.0",
    description: "Wraps the inner source",
    inputs: [],
    outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner-call", portId: "audioOut" } }],
    parameters: [{
      id: "pitch", description: "Pitch", unit: "Hz", minimum: 20, maximum: 8000, default: 220, automatable: true,
      targets: [{ nodeId: "inner-call", parameterId: "pitch", kind: "parameter", scale: 1, offset: 0 }],
    }],
    nodes: [{ id: "inner-call", moduleId: inner.id, moduleVersion: inner.version, parameters: { pitch: 220 } }],
    connections: [],
  };
  const graph: SoundGraph = {
    ...emptyGraph("nested"),
    nodes: [{ id: "outer", moduleId: outer.id, moduleVersion: outer.version, layerId: "main", parameters: { pitch: 440 } }],
    output: { nodeId: "outer", portId: "audioOut" },
  };
  const document: SubgraphDocument = { graph, subgraphDefinitions: [inner, outer] };
  assert.equal(validateSubgraphDocument(document, modules).ok, true);
  const query = createSubgraphQuery(graph, document.subgraphDefinitions, modules);
  assert.deepEqual(query.dependencyClosure(outer.id, outer.version), [{ id: inner.id, version: inner.version }]);
  const edges = query.dependencyEdges();
  assert.equal(edges.length, 1);
  assert.deepEqual(edges[0]!.from, { id: outer.id, version: outer.version });
  assert.deepEqual(edges[0]!.to, { id: inner.id, version: inner.version });
  const paths = query.instancePaths("outer");
  assert.equal(paths.length, 1);
  assert.deepEqual(paths[0]!.instancePath, ["outer", "inner-call"]);
  assert.equal(paths[0]!.localNodeId, "osc");
  const source = query.sourcesForExpandedNode(paths[0]!.expandedNodeId);
  assert.equal(source?.definitionId, inner.id);
  // The expanded graph reflects the instance public parameter through the
  // nested mapping.
  const expandedOsc = query.expandedGraph().nodes.find((node) => node.moduleId === "anae.sine");
  assert.equal(expandedOsc?.parameters.frequency, 440);
  assert.equal(query.expansionDiagnostic(), null);

  const recursive = { ...outer, nodes: [{ ...outer.nodes[0]!, moduleId: outer.id }] };
  const recursiveDocument: SubgraphDocument = { graph, subgraphDefinitions: [inner, recursive] };
  const diagnostics = subgraphDocumentDiagnostics(recursiveDocument, modules);
  assert.equal(diagnostics.length > 0, true);
  const unresolved: SubgraphDocument = { graph, subgraphDefinitions: [outer] };
  const unresolvedQuery = createSubgraphQuery(graph, unresolved.subgraphDefinitions, modules);
  assert.match(unresolvedQuery.expansionDiagnostic()?.message ?? "", /inner|sdk-source/);
});

// ---------------------------------------------------------------------------
// Internal samples and the v4 project round trip.
// ---------------------------------------------------------------------------

async function sampleProjectFixture(): Promise<{
  projectText: string; assetId: string; wavBytes: Uint8Array; document: SubgraphDocument;
}> {
  const wavBytes = pcm16Wav(2400, 48000, 220);
  const assetId = await contentIdentityOf(wavBytes);
  const definition = sampleDefinition(assetId);
  const document: SubgraphDocument = {
    graph: {
      ...emptyGraph("sample-project"),
      nodes: [
        { id: "a", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} },
        { id: "b", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} },
        { id: "mix", moduleId: "anae.mixer", moduleVersion: "0.1.0", layerId: "main", parameters: { inputs: 2 } },
      ],
      connections: [
        link("a-mix", "a", "audioOut", "mix", "in1"),
        link("b-mix", "b", "audioOut", "mix", "in2"),
      ],
      output: { nodeId: "mix", portId: "audioOut" },
    },
    subgraphDefinitions: [definition],
    assets: [{ assetId, name: "hit.wav", mimeType: "audio/wav", bytes: encodeBase64(wavBytes) }],
    layout: { a: { x: 10, y: 20 }, b: { x: 30, y: 20 }, mix: { x: 60, y: 20 }, "$output": { x: 90, y: 20 } },
    nodeNames: { a: "A" },
  };
  const text = serializeV4Project(document, modules);
  if (!text.ok) throw new Error(text.error.message);
  return { projectText: text.value, assetId, wavBytes, document };
}

test("v4 write/read round-trips graph, definitions, layout, names, assets and bindings", async () => {
  const fixture = await sampleProjectFixture();
  const parsed = parseV4Project(fixture.projectText, modules);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const project = parsed.value.project;
  assert.equal(project.format, "anae-project");
  assert.equal(project.fileVersion, 4);
  assert.deepEqual(project.graph, fixture.document.graph);
  assert.deepEqual(project.subgraphDefinitions, fixture.document.subgraphDefinitions);
  assert.deepEqual(project.layout, fixture.document.layout);
  assert.deepEqual(project.nodeNames, fixture.document.nodeNames);
  assert.equal(project.assets.length, 1);
  assert.equal(project.assets[0]!.assetId, fixture.assetId);
  assert.deepEqual(v4ProjectToDocument(project).subgraphDefinitions, fixture.document.subgraphDefinitions);
});

test("the v4 reader rejects silently-lossy shapes and names the legacy boundaries", async () => {
  const fixture = await sampleProjectFixture();
  const value = JSON.parse(fixture.projectText) as Record<string, unknown>;
  const unknownField = parseV4Project(JSON.stringify({ ...value, hiddenTimeline: [] }), modules);
  assert.equal(unknownField.ok, false);
  if (!unknownField.ok) {
    assert.equal(unknownField.error.code, "INVALID_SCHEMA");
    assert.equal(unknownField.error.path, "hiddenTimeline");
  }
  const lossyDefinition = JSON.parse(fixture.projectText) as Record<string, any>;
  lossyDefinition.subgraphDefinitions[0].schemaVersion = "0.2.0";
  const lossy = parseV4Project(JSON.stringify(lossyDefinition), modules);
  assert.equal(lossy.ok, false);
  if (!lossy.ok) assert.match(lossy.error.message, /silently drop/);

  const legacyV2 = parseV4Project(JSON.stringify({ fileVersion: 2, graph: emptyGraph(), layout: {} }), modules);
  assert.equal(legacyV2.ok, false);
  if (!legacyV2.ok) {
    assert.equal(legacyV2.error.code, "UNSUPPORTED_CAPABILITY");
    assert.match(legacyV2.error.message, /M2-R-10/);
  }
  const trialV3 = parseV4Project(JSON.stringify({ format: "anae-subgraph-candidate", fileVersion: 3 }), modules);
  assert.equal(trialV3.ok, false);
  if (!trialV3.ok) assert.match(trialV3.error.message, /trial/);
  const future = parseV4Project(JSON.stringify({ format: "anae-project", fileVersion: 5 }), modules);
  assert.equal(future.ok, false);
});

test("saving rejects internal sample material the file would lose", () => {
  const definition = sampleDefinition("0".repeat(64));
  const document: SubgraphDocument = {
    graph: {
      ...emptyGraph("lossy"),
      nodes: [{ id: "call", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} }],
      output: { nodeId: "call", portId: "audioOut" },
    },
    subgraphDefinitions: [definition],
  };
  const text = serializeV4Project(document, modules);
  assert.equal(text.ok, false);
  if (!text.ok) assert.match(text.error.message, /would drop the material/);
});

test("v4 sample resolution follows the approved alias/content rules and injects handles", async () => {
  const fixture = await sampleProjectFixture();
  const parsed = parseV4Project(fixture.projectText, modules);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const decoded = resolveV4ProjectAssets(parsed.value.project);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.equal(decoded.value.assets.length, 1);
  assert.equal(decoded.value.assets[0]!.channels.length, 1);
  assert.equal(decoded.value.assets[0]!.sampleRate, 48000);
  const usage = resolveV4ProjectSamples(parsed.value.project, decoded.value.byDeclaredId);
  assert.deepEqual(usage.missingInternalSamples, []);
  assert.equal(usage.remappedDefinitions[0]!.id, fixture.document.subgraphDefinitions[0]!.id);
  assert.equal(usage.sampleHandles.size, 1); // one slot key, one asset, one handle
  assert.equal([...usage.sampleHandles.values()][0], decoded.value.assets[0]!.handle);
  const preparation = prepareSubgraphDocumentExecution(
    { ...v4ProjectToDocument(parsed.value.project), subgraphDefinitions: usage.remappedDefinitions },
    modules,
    { sampleAssets: decoded.value.byDeclaredId },
  );
  assert.equal(preparation.ok, true);
  if (!preparation.ok) return;
  const sampleSource = preparation.value.sources.find((source) => source.sample !== undefined);
  assert.equal(sampleSource?.sample?.assetId, fixture.assetId);
  assert.equal(sampleSource?.sample?.handle, decoded.value.assets[0]!.handle);
  assert.equal(preparation.value.plan.order.length, 3); // two sample players + mixer

  // Declared file alias that differs from the content identity: the slot is
  // normalized to the resolved content id and the same handle is injected.
  const aliasId = "local-1234567890abcdef";
  const aliasDocument = JSON.parse(fixture.projectText) as Record<string, any>;
  const aliased = aliasDocument.subgraphDefinitions[0];
  aliased.samples[0].assetId = aliasId;
  const aliasedText = JSON.stringify(aliasDocument);
  const aliasedParsed = parseV4Project(aliasedText);
  assert.equal(aliasedParsed.ok, true);
  if (!aliasedParsed.ok) return;
  const aliasedDecoded = resolveV4ProjectAssets(aliasedParsed.value.project);
  assert.equal(aliasedDecoded.ok, true);
  if (!aliasedDecoded.ok) return;
  const aliasMap = new Map(aliasedDecoded.value.byDeclaredId);
  const contentAsset = [...aliasMap.values()][0]!;
  aliasMap.set(aliasId, contentAsset);
  const aliasUsage = resolveV4ProjectSamples(aliasedParsed.value.project, aliasMap);
  assert.deepEqual(aliasUsage.missingInternalSamples, []);
  assert.equal([...aliasUsage.sampleHandles.values()][0], contentAsset.handle);
  assert.equal(aliasUsage.sampleHandles.size, 1);

  // A genuinely missing internal asset is a located warning on read and stays
  // missing (never filled from a session cache).
  const missing: any = JSON.parse(fixture.projectText);
  missing.subgraphDefinitions[0].samples[0].assetId = "f".repeat(64);
  const missingRead = parseV4Project(JSON.stringify(missing));
  assert.equal(missingRead.ok, true);
  if (!missingRead.ok) return;
  assert.equal(missingRead.value.diagnostics.length, 1);
  assert.match(missingRead.value.diagnostics[0]!.path ?? "", /subgraphDefinitions\[0\]\.samples\[0\]\.assetId/);
  const missingUsage = resolveV4ProjectSamples(missingRead.value.project, new Map());
  assert.deepEqual(missingUsage.missingInternalSamples, ["f".repeat(64)]);
});

test("PCM16 WAV decoding and content identity are deterministic", async () => {
  const bytes = pcm16Wav(480, 48000, 220);
  const decoded = decodePcm16Wav(bytes);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.equal(decoded.value.frames, 480);
  assert.equal(decoded.value.sampleRate, 48000);
  assert.equal(decoded.value.channels.length, 1);
  const first = await contentIdentityOf(bytes);
  const second = await contentIdentityOf(bytes);
  assert.equal(first, second);
  assert.match(first, /^[0-9a-f]{64}$/);
  const bad = decodePcm16Wav(new Uint8Array([1, 2, 3]));
  assert.equal(bad.ok, false);
});

// ---------------------------------------------------------------------------
// Unified module catalog.
// ---------------------------------------------------------------------------

test("the unified catalog discovers built-in, plugin and subgraph modules from one entry point", () => {
  const definition = sourceDefinition();
  const catalog = listUnifiedModuleCatalog({
    subgraphDefinitions: [definition],
    conditions: { mode: "offline", sampleRateHz: 48000, channels: 1, path: "plan" },
  });
  assert.equal(catalog.entries.length, builtinModuleDefinitions.length + bundledPluginManifests.reduce((sum, manifest) => sum + manifest.modules.length, 0) + 1);
  assert.equal(catalog.summary.builtin, 25);
  assert.equal(catalog.summary.plugin, 3);
  assert.equal(catalog.summary.subgraph, 1);
  const source = findUnifiedModuleEntry(catalog, definition.id, definition.version);
  assert.ok(source !== null);
  assert.equal(source!.source, "subgraph");
  assert.equal(source!.measured.status, "structural");
  assert.deepEqual(source!.measured.evidenceIds, []);
  assert.equal(source!.measured.behavior, null);
  assert.equal(source!.structure.internal?.nodeCount, 1);
  assert.deepEqual(source!.structure.internal?.dependencies, []);
  assert.deepEqual(source!.declared.automatableParameters, ["pitch"]);
  const sine = findUnifiedModuleEntry(catalog, "anae.sine", "0.1.0");
  assert.ok(sine !== null);
  assert.equal(sine!.source, "builtin");
  assert.equal(sine!.measured.status, "verified");
  assert.equal(sine!.structure.ports.outputs[0]!.kind, "audio");
  const waveform = findUnifiedModuleEntry(catalog, "anae.triangle", "0.1.0");
  assert.ok(waveform !== null);
  assert.equal(waveform!.source, "plugin");
  assert.equal(waveform!.plugin?.id, "anae.waveform-plugin");
  assert.equal(waveform!.measured.status, "unverified");
  assert.equal(findUnifiedModuleEntry(catalog, "anae.sine", "9.9.9"), null);
  // The result is frozen all the way down.
  assert.throws(() => {
    (catalog.entries[0] as { moduleId: string }).moduleId = "changed";
  }, TypeError);
});

// ---------------------------------------------------------------------------
// Layered query read-only behavior.
// ---------------------------------------------------------------------------

test("subgraph query results are detached and deep-frozen", () => {
  const definition = sourceDefinition();
  const graph: SoundGraph = {
    ...emptyGraph("readonly"),
    nodes: [{ id: "call", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: { pitch: 330 } }],
    output: { nodeId: "call", portId: "audioOut" },
  };
  const query = createSubgraphQuery(graph, [definition], modules);
  const instances = query.instances();
  assert.equal(instances.length, 1);
  assert.throws(() => {
    (instances[0] as { callNodeId: string }).callNodeId = "changed";
  }, TypeError);
  assert.throws(() => {
    (query.expandedGraph().nodes[0] as { id: string }).id = "changed";
  }, TypeError);
  assert.equal(query.instance("missing"), null);
  assert.equal(graph.nodes[0]!.id, "call");
  const facts = query.definitions();
  assert.equal(facts.length, 1);
  assert.equal(query.definitionFacts(definition.id, definition.version)?.internalNodeCount, 1);
  assert.equal(query.definitionFacts(definition.id, "9.9.9"), null);
});

// ---------------------------------------------------------------------------
// Workspace transactions.
// ---------------------------------------------------------------------------

test("workspace enforces revision conflicts, edit replay and one graph revision per commit", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("tx"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const edit = {
    editId: "set-pitch",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "graph.apply", command: {
      schemaVersion: "0.2.0", type: "graph.apply", commandId: "cmd-pitch", graphId: "tx",
      expectedRevision: 0, operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 440 }],
    } }],
  } as const;
  const first = ws.commit(edit as never);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.value.revision.graphRevision, 1);
  assert.equal(first.value.replayed, false);
  const replay = ws.commit(edit as never);
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.value.replayed, true);
    assert.equal(replay.value.revision.graphRevision, 1);
  }
  const conflict = ws.commit({
    ...edit,
    editId: "stale",
  } as never);
  assert.equal(conflict.ok, false);
  if (!conflict.ok) assert.equal(conflict.error.code, "REVISION_CONFLICT");
  const reusedId = ws.commit({ ...edit, editId: "set-pitch", expectedGraphRevision: 1, expectedDefinitionRevision: 0,
    operations: [{ type: "graph.apply", command: { ...edit.operations[0].command, commandId: "cmd-other" } }] } as never);
  assert.equal(reusedId.ok, false);
  if (!reusedId.ok) assert.equal(reusedId.error.code, "INVALID_GRAPH");
});

test("a failing operation in a document edit rolls back every staged change", () => {
  const definition = sourceDefinition();
  const graph = emptyGraph("atomic");
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const failing = ws.commit({
    editId: "atomic-fail",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [
      { type: "definition.put", definition },
      { type: "graph.apply", command: {
        schemaVersion: "0.2.0", type: "graph.apply", commandId: "bad-cmd", graphId: "atomic",
        expectedRevision: 0, operations: [{ type: "parameter.set", nodeId: "missing", parameterId: "gain", value: 0.5 }],
      } },
    ],
  });
  assert.equal(failing.ok, false);
  assert.equal(ws.revision().definitionRevision, 0);
  assert.equal(ws.revision().graphRevision, 0);
  assert.equal(ws.definitions().length, 0);
  assert.equal(ws.readGraph().nodes.length, 0);
});

test("workspace preflight stages without committing and undo restores the previous state", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("preflight"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const edit = {
    editId: "preflight-set",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "graph.apply", command: {
      schemaVersion: "0.2.0", type: "graph.apply", commandId: "preflight-cmd", graphId: "preflight",
      expectedRevision: 0, operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 550 }],
    } }],
  } as const;
  const preflight = ws.preflight(edit as never);
  assert.equal(preflight.ok, true);
  if (!preflight.ok) return;
  assert.equal(preflight.value.revision.graphRevision, 1);
  assert.equal(ws.revision().graphRevision, 0);
  assert.equal(ws.readGraph().nodes[0]!.parameters.pitch, 330);
  assert.equal(ws.lastDocumentCommit(), undefined);
  const committed = ws.commit(edit as never);
  assert.equal(committed.ok, true);
  assert.equal(ws.readGraph().nodes[0]!.parameters.pitch, 550);
  const undone = ws.undo();
  assert.equal(undone.ok, true);
  // M2-R-14b: undo restores the content but advances both revisions, so no
  // request written before the undo can commit or replay.
  assert.equal(ws.revision().graphRevision, 2);
  assert.equal(ws.revision().definitionRevision, 1);
  assert.equal(ws.readGraph().nodes[0]!.parameters.pitch, 330);
  const secondUndo = ws.undo();
  assert.equal(secondUndo.ok, false);
});

test("workspace history walks back and replays graph and document operations (M2.5-10f-02)", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("history"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const key = `${definition.id}@${definition.version}`;

  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 0, redoDepth: 0 } });
  const named = ws.commit({
    editId: "history-name",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "metadata.set", nodeNames: { call: "Renamed" } }],
  } as never);
  assert.equal(named.ok, true);
  const laidOut = ws.commit({
    editId: "history-layout",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "metadata.set", definitionLayouts: { [key]: { osc: { x: 7, y: 8 } } } }],
  } as never);
  assert.equal(laidOut.ok, true);
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 2, redoDepth: 0 } });

  const firstUndo = ws.undo();
  assert.equal(firstUndo.ok, true);
  assert.deepEqual(ws.metadata().nodeNames, { call: "Renamed" });
  assert.deepEqual(ws.snapshot().definitionLayouts, {});
  const secondUndo = ws.undo();
  assert.equal(secondUndo.ok, true);
  assert.deepEqual(ws.metadata().nodeNames, {});
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 0, redoDepth: 2 } });

  const firstRedo = ws.redo();
  assert.equal(firstRedo.ok, true);
  assert.deepEqual(ws.metadata().nodeNames, { call: "Renamed" });
  const secondRedo = ws.redo();
  assert.equal(secondRedo.ok, true);
  assert.deepEqual(ws.snapshot().definitionLayouts, { [key]: { osc: { x: 7, y: 8 } } });
  const exhausted = ws.redo();
  assert.equal(exhausted.ok, false);
  if (exhausted.ok) return;
  assert.equal(exhausted.error.code, "NOT_FOUND");

  // A new edit drops the redo branch.
  const revision = ws.revision();
  const fresh = ws.commit({
    editId: "history-fresh",
    expectedGraphRevision: revision.graphRevision,
    expectedDefinitionRevision: revision.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Fresh" } }],
  } as never);
  assert.equal(fresh.ok, true);
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 3, redoDepth: 0 } });
  assert.equal(ws.redo().ok, false);
});

test("workspace echoes the post-commit history depth and honours recordHistory (M2.5-10h)", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("depth"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 0, redoDepth: 0 } });

  // A session-initialisation write does not occupy a history step, and is only
  // allowed while the session has no history at all (M2.5-10j-02).
  const revision = ws.revision();
  const baseline = ws.commit({
    editId: "depth-baseline",
    expectedGraphRevision: revision.graphRevision,
    expectedDefinitionRevision: revision.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Baseline" } }],
  } as never, { recordHistory: false });
  assert.equal(baseline.ok, true);
  if (!baseline.ok) return;
  assert.deepEqual(baseline.value.history, { undoDepth: 0, redoDepth: 0 });

  const firstRevision = ws.revision();
  const first = ws.commit({
    editId: "depth-one",
    expectedGraphRevision: firstRevision.graphRevision,
    expectedDefinitionRevision: firstRevision.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Renamed" } }],
  } as never);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.deepEqual(first.value.history, { undoDepth: 1, redoDepth: 0 });
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 1, redoDepth: 0 } });

  // Once history exists the baseline flag is rejected instead of corrupting it.
  const afterEdit = ws.revision();
  const rejected = ws.commit({
    editId: "depth-baseline-after",
    expectedGraphRevision: afterEdit.graphRevision,
    expectedDefinitionRevision: afterEdit.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Later" } }],
  } as never, { recordHistory: false });
  assert.equal(rejected.ok, false);
  if (rejected.ok) return;
  assert.equal(rejected.error.code, "INVALID_SCHEMA");
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 1, redoDepth: 0 } });

  const undone = ws.undo();
  assert.equal(undone.ok, true);
  if (!undone.ok) return;
  assert.deepEqual(undone.value.history, { undoDepth: 0, redoDepth: 1 });
  const redone = ws.redo();
  assert.equal(redone.ok, true);
  if (!redone.ok) return;
  assert.deepEqual(redone.value.history, { undoDepth: 1, redoDepth: 0 });
});

test("workspace keeps recordHistory=false to the empty-history baseline (M2.5-10j-02)", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("baseline"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;

  // Baseline writes on an empty history are allowed and add no step.
  const revision = ws.revision();
  const baseline = ws.applyGraph({
    schemaVersion: "0.2.0", type: "graph.apply", graphId: "baseline",
    commandId: "baseline-command", expectedRevision: revision.graphRevision,
    operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 330 }],
  } as never, { recordHistory: false });
  assert.equal(baseline.ok, true);
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 0, redoDepth: 0 } });

  // A recorded write creates the branch, then the baseline flag is rejected.
  const current = ws.revision();
  const recorded = ws.commit({
    editId: "recorded",
    expectedGraphRevision: current.graphRevision,
    expectedDefinitionRevision: current.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Recorded" } }],
  } as never);
  assert.equal(recorded.ok, true);
  const after = ws.revision();
  const rejected = ws.applyGraph({
    schemaVersion: "0.2.0", type: "graph.apply", graphId: "baseline",
    commandId: "late-baseline", expectedRevision: after.graphRevision,
    operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 440 }],
  } as never, { recordHistory: false });
  assert.equal(rejected.ok, false);
  if (rejected.ok) return;
  assert.equal(rejected.error.code, "INVALID_SCHEMA");
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 1, redoDepth: 0 } });

  // After undo the redo branch is protected as well.
  assert.equal(ws.undo().ok, true);
  const branch = ws.revision();
  const branchRejected = ws.commit({
    editId: "branch-baseline",
    expectedGraphRevision: branch.graphRevision,
    expectedDefinitionRevision: branch.definitionRevision,
    operations: [{ type: "metadata.set", nodeNames: { call: "Late" } }],
  } as never, { recordHistory: false });
  assert.equal(branchRejected.ok, false);
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 0, redoDepth: 1 } });
  assert.equal(ws.redo().ok, true);

  // Illegal types are rejected before any state changes.
  const typed = ws.revision();
  for (const bad of ["false", 0, null, [], {}]) {
    const result = ws.commit({
      editId: `bad-${String(bad)}`,
      expectedGraphRevision: typed.graphRevision,
      expectedDefinitionRevision: typed.definitionRevision,
      operations: [{ type: "metadata.set", nodeNames: { call: "Bad" } }],
    } as never, { recordHistory: bad as never });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error.code, "INVALID_SCHEMA");
  }
});

test("workspace rejects a history move from a stale revision (M2.5-10h)", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("stale"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const committed = ws.commit({
    editId: "stale-one",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "metadata.set", nodeNames: { call: "Renamed" } }],
  } as never);
  assert.equal(committed.ok, true);
  const current = ws.revision();
  const stale = ws.undo({
    expectedGraphRevision: current.graphRevision + 3,
    expectedDefinitionRevision: current.definitionRevision,
  });
  assert.equal(stale.ok, false);
  if (stale.ok) return;
  assert.equal(stale.error.code, "REVISION_CONFLICT");
  assert.deepEqual(ws.revision(), current);
  assert.deepEqual(ws.history(), { ok: true, value: { undoDepth: 1, redoDepth: 0 } });
  const fresh = ws.undo({
    expectedGraphRevision: current.graphRevision,
    expectedDefinitionRevision: current.definitionRevision,
  });
  assert.equal(fresh.ok, true);
});

test("workspace keeps Core lock rules and refuses structural changes of used definitions", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = { ...emptyGraph("locks"), nodes: [call.value], output: { nodeId: "call", portId: "audioOut" } };
  const workspace = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const ws = workspace.value;
  const lock = ws.commit({
    editId: "lock-call",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "graph.apply", command: {
      schemaVersion: "0.2.0", type: "graph.apply", commandId: "lock-cmd", graphId: "locks",
      expectedRevision: 0, operations: [{ type: "node.lock.set", nodeId: "call", locked: true }],
    } }],
  });
  // Workspace defaults match Core defaults: hosts must opt into node locking.
  assert.equal(lock.ok, false);
  if (!lock.ok) assert.equal(lock.error.code, "LOCKED_SCOPE");
  const optedIn = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules, allowNodeLock: true });
  assert.equal(optedIn.ok, true);
  if (!optedIn.ok) return;
  const locked = optedIn.value.commit({
    editId: "lock-call-2",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "graph.apply", command: {
      schemaVersion: "0.2.0", type: "graph.apply", commandId: "lock-cmd-2", graphId: "locks",
      expectedRevision: 0, operations: [{ type: "node.lock.set", nodeId: "call", locked: true }],
    } }],
  });
  assert.equal(locked.ok, true);
  const blocked = optedIn.value.applyGraph({
    schemaVersion: "0.2.0", type: "graph.apply", commandId: "edit-locked", graphId: "locks",
    expectedRevision: 1, operations: [{ type: "parameter.set", nodeId: "call", parameterId: "pitch", value: 440 }],
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.error.code, "LOCKED_SCOPE");
});

test("workspace from a v4 project keeps the file identity and reports missing sample material", async () => {
  const fixture = await sampleProjectFixture();
  const parsed = parseV4Project(fixture.projectText, modules);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const workspace = createSubgraphWorkspaceFromProject(parsed.value.project, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  assert.equal(workspace.value.assets().length, 1);
  assert.equal(workspace.value.readDocument().subgraphDefinitions.length, 1);
  const serialized = serializeV4Project(workspace.value.readDocument(), modules);
  assert.equal(serialized.ok, true);
  if (!serialized.ok) return;
  const reread = parseV4Project(serialized.value, modules);
  assert.equal(reread.ok, true);
  if (reread.ok) assert.deepEqual(reread.value.project.graph, fixture.document.graph);
});

// ---------------------------------------------------------------------------
// Execution preparation and the public renderer entry (fake offline context).
// ---------------------------------------------------------------------------

class FakeParam {
  readonly events: { kind: "set" | "ramp"; value: number; time: number }[] = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: "set", value, time }); return this; }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: "ramp", value, time }); return this; }
  cancelScheduledValues() { this.events.length = 0; return this; }
}
class FakeNode {
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) { this.connections.push(other); return other; }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}
class FakeOscillator extends FakeNode {
  readonly frequency = new FakeParam();
  type = "sine";
}
class FakeGain extends FakeNode {
  readonly gain = new FakeParam();
}
class FakeContext {
  static last: FakeContext | undefined;
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sampleRate: number;
  readonly frames: number;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames;
    this.sampleRate = sampleRate;
    FakeContext.last = this;
  }
  createOscillator() { return new FakeOscillator(); }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createBufferSource(): unknown { throw new Error("this fake context has no sample buffers"); }
  createBiquadFilter(): unknown { throw new Error("this fake context has no filters"); }
  async startRendering() {
    const frames = this.frames;
    return {
      sampleRate: this.sampleRate,
      getChannelData: () => new Float32Array(frames),
      numberOfChannels: 1,
      length: frames,
    };
  }
}

test("renderSubgraphDocument reuses the public plan renderer and exposes real scheduled event readings", async () => {
  const definition = eventGateDefinition();
  const graph: SoundGraph = {
    ...emptyGraph("event-render"),
    nodes: [
      { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 220 } },
      { id: "source", moduleId: "anae.event-source", moduleVersion: "0.1.0", layerId: "main", parameters: { atSeconds: 0.05, count: 1 } },
      { id: "call", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} },
    ],
    connections: [
      link("osc-call", "osc", "audioOut", "call", "audioIn"),
      link("source-call", "source", "eventOut", "call", "open"),
    ],
    output: { nodeId: "call", portId: "audioOut" },
  };
  const document: SubgraphDocument = { graph, subgraphDefinitions: [definition] };
  const prepared = prepareSubgraphDocumentExecution(document, modules);
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.value.plan.order.length, 3); // event source, sine, expanded gate
  const store: { wav?: Blob } = {};
  const renderer = createPlanWebAudioRenderer((wav) => {
    store.wav = wav;
    return "render-1";
  });
  const previousContext = globalThis.OfflineAudioContext;
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = FakeContext;
  try {
    const rendered = await renderSubgraphDocument(document, modules, renderer, {
      durationSeconds: 0.2, sampleRateHz: 48000, channels: 1,
    });
    assert.equal(rendered.ok, true);
    if (!rendered.ok) return;
    assert.equal(rendered.value.artifact.kind, "wav");
    assert.equal(rendered.value.revision, 0);
    assert.ok(store.wav !== undefined);
  } finally {
    (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = previousContext;
  }
  const context = FakeContext.last!;
  // The Gate schedules its gain automation at the resolved event time: that is
  // the real scheduling reading, not a hand-written expected value.
  const gateEvents = context.gains
    .flatMap((gain) => gain.gain.events)
    .filter((event) => event.kind === "set" && (event.value === 0 || event.value === 1));
  assert.equal(gateEvents.some((event) => event.value === 1 && Math.abs(event.time - 0.05) < 1e-6), true);
});

test("strict execution preparation rejects unconnected required inputs and unbound samples", async () => {
  const definition = eventGateDefinition();
  const graph: SoundGraph = {
    ...emptyGraph("strict"),
    nodes: [{ id: "call", moduleId: definition.id, moduleVersion: definition.version, layerId: "main", parameters: {} }],
    output: { nodeId: "call", portId: "audioOut" },
  };
  const loose = expandSubgraphDocument({ graph, subgraphDefinitions: [definition] }, modules);
  assert.equal(loose.ok, true);
  const strict = prepareSubgraphDocumentExecution({ graph, subgraphDefinitions: [definition] }, modules);
  assert.equal(strict.ok, false);
  if (!strict.ok) assert.equal(strict.error.code, "INVALID_GRAPH");

  const fixture = await sampleProjectFixture();
  const parsed = parseV4Project(fixture.projectText, modules);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const unbound = prepareSubgraphDocumentExecution(v4ProjectToDocument(parsed.value.project), modules);
  assert.equal(unbound.ok, false);
  if (!unbound.ok) assert.match(unbound.error.message, /sample|asset/i);
});

// ---------------------------------------------------------------------------
// Validation entry points.
// ---------------------------------------------------------------------------

test("document validation reports duplicate definitions, metadata paths and unknown dependencies", () => {
  const definition = sourceDefinition();
  const duplicate: SubgraphDocument = {
    graph: emptyGraph(),
    subgraphDefinitions: [definition, definition],
  };
  const duplicateDiagnostics = subgraphDocumentDiagnostics(duplicate, modules);
  assert.equal(duplicateDiagnostics.length > 0, true);
  assert.match(duplicateDiagnostics[0]!.message, /repeats/);

  const badMetadata: SubgraphDocument = {
    graph: emptyGraph(),
    subgraphDefinitions: [],
    layout: { ghost: { x: 1, y: 2 } },
  };
  const metadataDiagnostics = subgraphDocumentDiagnostics(badMetadata, modules);
  assert.equal(metadataDiagnostics.some((item) => item.path === "layout.ghost"), true);

  const missingDependency: SubgraphDocument = {
    graph: emptyGraph(),
    subgraphDefinitions: [{
      ...sourceDefinition(),
      nodes: [{ id: "inner", moduleId: "anae.subgraph.missing", moduleVersion: "1.0.0", parameters: {} }],
      connections: [],
      parameters: [],
      outputs: [{ id: "audioOut", kind: "audio", source: { nodeId: "inner", portId: "audioOut" } }],
    } as SubgraphDefinition],
  };
  const dependencyDiagnostics = subgraphDocumentDiagnostics(missingDependency, modules);
  assert.equal(dependencyDiagnostics.some((item) => /missing/.test(item.message)), true);
  assert.equal(catalogDependencyClosure([], "anae.subgraph.missing", "1.0.0").length, 0);
});

test("derivePublicParameters picks automatable controls and document sample handles mirror the catalog", () => {
  const derived = derivePublicParameters([
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", parameters: { frequency: 220 } },
  ], modules);
  assert.equal(derived.length, 1);
  assert.equal(derived[0]!.id, "frequency");
  assert.equal(derived[0]!.default, 220);
  assert.equal(derived[0]!.targets[0]!.nodeId, "osc");

  const definition = sampleDefinition("a".repeat(64));
  const document: SubgraphDocument = { graph: emptyGraph(), subgraphDefinitions: [definition] };
  const handles = documentSampleHandles(document, new Map([
    ["a".repeat(64), { assetId: "a".repeat(64), handle: 5, name: "a", sampleRate: 48000, durationSeconds: 0.1, channels: [new Float32Array(4)] }],
  ]));
  assert.equal(handles.size, 1);
  assert.equal([...handles.values()][0], 5);
});

test("prepareSubgraphDocumentExecution returns expansion sources and decoded sample handles", async () => {
  const fixture = await sampleProjectFixture();
  const parsed = parseV4Project(fixture.projectText, modules);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const decoded = resolveV4ProjectAssets(parsed.value.project);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  const usage = resolveV4ProjectSamples(parsed.value.project, decoded.value.byDeclaredId);
  const document: SubgraphDocument = {
    ...v4ProjectToDocument(parsed.value.project),
    subgraphDefinitions: usage.remappedDefinitions,
  };
  const prepared = prepareSubgraphDocumentExecution(document, modules, {
    sampleAssets: decoded.value.byDeclaredId,
  });
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  const sampleSources = prepared.value.sources.filter((source) => source.sample !== undefined);
  assert.equal(sampleSources.length, 2); // two instances of the same definition
  assert.equal(new Set(sampleSources.map((source) => source.sample?.handle)).size, 1);
  assert.deepEqual(sampleSources.map((source) => source.instancePath), [["a"], ["b"]]);
  const preparedWav = decodePcm16Wav(fixture.wavBytes);
  assert.equal(preparedWav.ok, true);

});

// ---------------------------------------------------------------------------
// M2-R-14a: approved legacy v4 definition shapes.
// ---------------------------------------------------------------------------

interface LegacyFixture {
  readonly id: string;
  readonly file: string;
  /** schemaVersion -> expected definition count in the original file. */
  readonly originalVersions: Readonly<Record<string, number>>;
  /** 0.1.0 definitions that must be normalized to the unified 0.2.0 port view. */
  readonly legacyNormalized: number;
}

const legacyV4Fixtures: readonly LegacyFixture[] = [
  { id: "v4-pilot", file: "tests/fixtures/handoff/v4-pilot.soundgraph.json", originalVersions: { "0.1.0": 1 }, legacyNormalized: 1 },
  { id: "chain-project", file: "tests/fixtures/handoff/anae-studio/cases/chain-project.json", originalVersions: { "0.2.0": 1 }, legacyNormalized: 0 },
  { id: "empty-mixer-project", file: "tests/fixtures/handoff/anae-studio/cases/empty-mixer-project.json", originalVersions: { "0.2.0": 1 }, legacyNormalized: 0 },
  { id: "mixed-definitions", file: "tests/fixtures/handoff/anae-studio/cases/mixed-definitions-v4.json", originalVersions: { "0.2.0": 1, "0.3.0": 1 }, legacyNormalized: 0 },
  { id: "wrapped-independent", file: "tests/fixtures/handoff/anae-studio/cases/wrapped-independent-v4.json", originalVersions: { "0.3.0": 1 }, legacyNormalized: 0 },
  // Stable snapshot of the 0.1.0-definition plan-mix project; the live
  // evidence/m2r10/saved copy is rewritten by the click probe, so tests read
  // this immutable fixture instead.
  { id: "m2r10-plan-mix", file: "tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json", originalVersions: { "0.1.0": 1 }, legacyNormalized: 1 },
];

function readLegacyFixture(fixture: LegacyFixture): { text: string; raw: Record<string, any> } | null {
  if (!existsSync(fixture.file)) return null;
  const text = readFileSync(fixture.file, "utf8");
  return { text, raw: JSON.parse(text) as Record<string, any> };
}

test("the public v4 reader accepts the approved 0.1.0/0.2.0/0.3.0 definition shapes in real projects", () => {
  for (const fixture of legacyV4Fixtures) {
    const value = readLegacyFixture(fixture);
    assert.ok(value !== null, `${fixture.id} fixture exists`);
    if (value === null) continue;
    const parsed = parseV4Project(value.text);
    assert.equal(parsed.ok, true, `${fixture.id}: ${parsed.ok ? "" : parsed.error.message}`);
    if (!parsed.ok) continue;
    const definitions = parsed.value.project.subgraphDefinitions;
    // Original approved shape is present in the fixture (guards fixture drift).
    for (const [schemaVersion, count] of Object.entries(fixture.originalVersions)) {
      const rawDefinitions = (value.raw.subgraphDefinitions ?? []) as { schemaVersion?: string }[];
      assert.equal(rawDefinitions.filter((definition) => definition.schemaVersion === schemaVersion).length, count,
        `${fixture.id} keeps ${count} ${schemaVersion} definition(s) in the file`);
    }
    // The public document uses the unified port view; no 0.1.0 definition survives.
    assert.equal(definitions.some((definition) => definition.schemaVersion === "0.1.0"), false,
      `${fixture.id} normalizes legacy definitions`);
    assert.equal(definitions.filter((definition) => definition.schemaVersion === "0.2.0").length,
      fixture.legacyNormalized + (fixture.originalVersions["0.2.0"] ?? 0), `${fixture.id} 0.2.0 count`);
    // 0.3.0 keeps its schemaVersion and samples.
    for (const definition of definitions) {
      if (definition.schemaVersion !== "0.3.0") continue;
      assert.equal(Array.isArray((definition as { samples?: readonly unknown[] }).samples), true,
        `${fixture.id} keeps definition samples`);
    }
    // 0.1.0's top-level output becomes the single output source, id/version kept.
    if (fixture.legacyNormalized > 0) {
      const rawDefinitions = (value.raw.subgraphDefinitions ?? []) as Record<string, any>[];
      const legacy = rawDefinitions.find((definition) => definition.schemaVersion === "0.1.0")!;
      const normalized = definitions.find((definition) => definition.id === legacy.id && definition.version === legacy.version)!;
      assert.equal(normalized.schemaVersion, "0.2.0");
      assert.deepEqual((normalized as SubgraphDefinitionV2).outputs[0]!.source, legacy.output);
      assert.equal((normalized as unknown as { output?: unknown }).output, undefined);
    }
    // Approved endpoint targets stay endpoint objects.
    for (const definition of definitions) {
      for (const port of (definition as SubgraphDefinitionV2).inputs ?? []) {
        for (const target of port.targets) {
          assert.deepEqual(Object.keys(target).sort(), ["nodeId", "portId"]);
        }
      }
    }
    // Normalization is idempotent.
    const again = normalizeDocumentDefinition(definitions[0]!);
    assert.deepEqual(again, definitions[0]);
  }
});

test("v4 read -> write keeps the original file shape for unmigrated definitions", () => {
  const fixtures: { fixture: LegacyFixture; text: string }[] = [];
  for (const fixture of legacyV4Fixtures) {
    const value = readLegacyFixture(fixture);
    if (value === null) continue;
    fixtures.push({ fixture, text: value.text });
  }
  for (const { fixture, text: originalText } of fixtures) {
    const parsed = parseV4Project(originalText);
    assert.equal(parsed.ok, true, fixture.id);
    if (!parsed.ok) continue;
    const document = v4ProjectToDocument(parsed.value.project);
    const originalDefinitions = (JSON.parse(originalText) as Record<string, any>).subgraphDefinitions as Record<string, any>[];
    if (fixture.legacyNormalized > 0) {
      assert.ok(document.definitionFormats !== undefined, `${fixture.id} keeps provenance`);
      const legacy = originalDefinitions.find((definition) => definition.schemaVersion === "0.1.0")!;
      const key = `${legacy.id}@${legacy.version}`;
      const format = document.definitionFormats![key];
      assert.equal(format?.schemaVersion, "0.1.0");
      assert.deepEqual(format?.rawDefinition, legacy);
    }
    const written = serializeV4Project(document, modules);
    assert.equal(written.ok, true, `${fixture.id} write: ${written.ok ? "" : written.error.message}`);
    if (!written.ok) continue;
    const writtenValue = JSON.parse(written.value) as Record<string, any>;
    const writtenDefinitions = writtenValue.subgraphDefinitions as Record<string, any>[];
    // Default save preserves the original schemaVersion per definition and does
    // not add the in-memory provenance field to the file.
    assert.deepEqual(writtenDefinitions.map((definition) => definition.schemaVersion),
      originalDefinitions.map((definition) => definition.schemaVersion), `${fixture.id} schemaVersions`);
    assert.equal("definitionFormats" in writtenValue, false, fixture.id);
    originalDefinitions.forEach((original, index) => {
      if (original.schemaVersion !== "0.1.0") return;
      const writtenDefinition = writtenDefinitions[index]!;
      assert.deepEqual(writtenDefinition.output, original.output, `${fixture.id} legacy output`);
      assert.equal((writtenDefinition.outputs[0] as Record<string, unknown>).source, undefined);
    });
    // The runtime view survives read -> write -> read unchanged.
    const reread = parseV4Project(written.value);
    assert.equal(reread.ok, true, `${fixture.id} re-read`);
    if (!reread.ok) continue;
    const rereadDocument = v4ProjectToDocument(reread.value.project);
    assert.deepEqual(rereadDocument.subgraphDefinitions, document.subgraphDefinitions, `${fixture.id} definitions`);
    assert.deepEqual(rereadDocument.definitionFormats, document.definitionFormats, `${fixture.id} provenance`);
    assert.deepEqual(rereadDocument.graph, document.graph, `${fixture.id} graph`);
    assert.deepEqual(rereadDocument.assets, document.assets, `${fixture.id} assets`);
    assert.deepEqual(rereadDocument.layout, document.layout, `${fixture.id} layout`);
    assert.deepEqual(rereadDocument.nodeNames, document.nodeNames, `${fixture.id} names`);
    assert.deepEqual(rereadDocument.sampleBindings, document.sampleBindings, `${fixture.id} bindings`);
    // Reading and writing never edits the source file on disk.
    assert.equal(readFileSync(fixture.file, "utf8"), originalText, `${fixture.id} source unchanged`);
  }
});

test("migrateDocumentDefinitions writes the canonical port view only when asked", () => {
  const value = readLegacyFixture(legacyV4Fixtures[0]!);
  assert.ok(value !== null);
  if (value === null) return;
  const parsed = parseV4Project(value.text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const document = v4ProjectToDocument(parsed.value.project);
  const migrated = migrateDocumentDefinitions(document);
  assert.equal(migrated.definitionFormats, undefined);
  assert.equal(migrated.subgraphDefinitions.every((definition) => definition.schemaVersion !== "0.1.0"), true);
  const written = serializeV4Project(migrated, modules);
  assert.equal(written.ok, true);
  if (!written.ok) return;
  const writtenJson = JSON.parse(written.value) as Record<string, any>;
  assert.equal(writtenJson.subgraphDefinitions.some((definition: Record<string, unknown>) => definition.schemaVersion === "0.1.0"), false);
  assert.equal(writtenJson.subgraphDefinitions.some((definition: Record<string, unknown>) => definition.output !== undefined), false);
  assert.ok(writtenJson.subgraphDefinitions[0].outputs[0].source !== undefined);
  const reread = parseV4Project(written.value);
  assert.equal(reread.ok, true);
  if (!reread.ok) return;
  assert.deepEqual(v4ProjectToDocument(reread.value.project).subgraphDefinitions, migrated.subgraphDefinitions);
});

test("a presentation-only edit of a legacy definition keeps the 0.1.0 write shape", () => {
  const value = readLegacyFixture(legacyV4Fixtures[0]!);
  assert.ok(value !== null);
  if (value === null) return;
  const parsed = parseV4Project(value.text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const document = v4ProjectToDocument(parsed.value.project);
  const edited = editSubgraphDefinition(document.subgraphDefinitions[0]!, [
    { type: "description.set", description: "Edited legacy description" },
  ]);
  assert.equal(edited.ok, true);
  if (!edited.ok) return;
  const editedDocument: SubgraphDocument = {
    ...document,
    subgraphDefinitions: [edited.value, ...document.subgraphDefinitions.slice(1)],
  };
  const written = serializeV4Project(editedDocument, modules);
  assert.equal(written.ok, true);
  if (!written.ok) return;
  const writtenJson = JSON.parse(written.value) as Record<string, any>;
  const writtenDefinition = writtenJson.subgraphDefinitions[0];
  assert.equal(writtenDefinition.schemaVersion, "0.1.0");
  assert.equal(writtenDefinition.description, "Edited legacy description");
  assert.ok(writtenDefinition.output !== undefined);
  const reread = parseV4Project(written.value);
  assert.equal(reread.ok, true);
  if (!reread.ok) return;
  assert.equal(reread.value.project.subgraphDefinitions[0]!.description, "Edited legacy description");
  assert.equal(v4ProjectToDocument(reread.value.project).definitionFormats !== undefined, true);
});

// ---------------------------------------------------------------------------
// M2-R-10a: optional per-definition layout (`definitionLayouts`).
// ---------------------------------------------------------------------------

const definitionLayoutFixture = "tests/fixtures/handoff/v4-pilot.soundgraph.json";

function layoutDocument(): { text: string; document: SubgraphDocument } {
  const text = readFileSync(definitionLayoutFixture, "utf8");
  const parsed = parseV4Project(text);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { text, document: v4ProjectToDocument(parsed.value.project) };
}

test("definitionLayouts round-trips through v4 read/write and is absent when unused", () => {
  const fixture = layoutDocument();
  const definition = fixture.document.subgraphDefinitions[0]!;
  const definitionKey = `${definition.id}@${definition.version}`;
  const localNodeId = (definition.nodes[0] as { id: string }).id;
  const withLayouts: SubgraphDocument = {
    ...fixture.document,
    definitionLayouts: {
      [definitionKey]: { [localNodeId]: { x: 341, y: 147 } },
    },
  };
  const written = serializeV4Project(withLayouts, modules);
  assert.equal(written.ok, true);
  if (!written.ok) return;
  const writtenJson = JSON.parse(written.value) as Record<string, unknown>;
  assert.deepEqual(writtenJson.definitionLayouts, { [definitionKey]: { [localNodeId]: { x: 341, y: 147 } } });
  const reread = parseV4Project(written.value);
  assert.equal(reread.ok, true);
  if (!reread.ok) return;
  assert.deepEqual(reread.value.project.definitionLayouts, withLayouts.definitionLayouts);
  assert.deepEqual(v4ProjectToDocument(reread.value.project).definitionLayouts, withLayouts.definitionLayouts);

  // A file without the field stays field-free on the default write path.
  const roundtrip = serializeV4Project(fixture.document, modules);
  assert.equal(roundtrip.ok, true);
  if (!roundtrip.ok) return;
  const roundtripJson = JSON.parse(roundtrip.value) as Record<string, unknown>;
  assert.equal("definitionLayouts" in roundtripJson, false);
  assert.equal("definitionLayouts" in fixture.document, false);
  assert.equal("definitionLayouts" in documentToV4Project(fixture.document), false);
});

test("definitionLayouts rejects malformed shapes with located diagnostics", () => {
  const fixture = layoutDocument();
  const definition = fixture.document.subgraphDefinitions[0]!;
  const key = `${definition.id}@${definition.version}`;
  const badShapes: { layouts: unknown; path: string }[] = [
    { layouts: { [key]: { node: { x: "1", y: 2 } } }, path: `definitionLayouts.${key}.node` },
    { layouts: { [key]: { node: { x: 1, y: 2, z: 3 } } }, path: `definitionLayouts.${key}.node.z` },
    { layouts: { "not-a-definition-key": { node: { x: 1, y: 2 } } }, path: "definitionLayouts.not-a-definition-key" },
    { layouts: "nope", path: "definitionLayouts" },
  ];
  for (const bad of badShapes) {
    const result = serializeV4Project({ ...fixture.document, definitionLayouts: bad.layouts as never }, modules);
    assert.equal(result.ok, false, JSON.stringify(bad));
    if (!result.ok) assert.equal(result.error.path, bad.path, JSON.stringify(bad));
  }
  // The strict unknown-field policy is unchanged for every other field.
  const written = serializeV4Project(fixture.document, modules);
  assert.equal(written.ok, true);
  if (!written.ok) return;
  const withUnknown = JSON.parse(written.value) as Record<string, unknown>;
  withUnknown.someFutureField = 1;
  const rejected = parseV4Project(JSON.stringify(withUnknown));
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.error.path, "someFutureField");
});

test("the authoring workspace keeps v4 provenance and definitionLayouts on readDocument", () => {
  const value = readLegacyFixture(legacyV4Fixtures[0]!);
  assert.ok(value !== null);
  if (value === null) return;
  const parsed = parseV4Project(value.text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const document = v4ProjectToDocument(parsed.value.project);
  const definition = document.subgraphDefinitions[0]!;
  const definitionKey = `${definition.id}@${definition.version}`;
  const localNodeId = (definition.nodes[0] as { id: string }).id;
  const definitionLayouts = { [definitionKey]: { [localNodeId]: { x: 220, y: 60 } } };
  const workspace = createSubgraphWorkspaceFromProject({
    ...parsed.value.project,
    definitionLayouts,
  }, { modules });
  assert.equal(workspace.ok, true);
  if (!workspace.ok) return;
  const fromWorkspace = workspace.value.readDocument();
  assert.deepEqual(fromWorkspace.definitionFormats, document.definitionFormats);
  assert.deepEqual(fromWorkspace.definitionLayouts, definitionLayouts);
  const written = serializeV4Project(fromWorkspace, modules);
  assert.equal(written.ok, true);
  if (!written.ok) return;
  const writtenJson = JSON.parse(written.value) as Record<string, any>;
  assert.equal(writtenJson.subgraphDefinitions[0].schemaVersion, "0.1.0");
  assert.equal(writtenJson.subgraphDefinitions[0].output !== undefined, true);
  assert.deepEqual(writtenJson.definitionLayouts, definitionLayouts);
  assert.equal(readFileSync(legacyV4Fixtures[0]!.file, "utf8"), value.text, "source file unchanged");
});
// M2.5-10d: the approved v4 `definitionLayouts` field is written through one
// document edit. Before this, `metadata.set` silently ignored the field, so the
// Studio could not persist an inner canvas layout at all.
test("metadata.set writes, validates and prunes definitionLayouts", () => {
  const definition = sourceDefinition();
  const call = subgraphCallNode(definition, { id: "call", layerId: "main" });
  assert.equal(call.ok, true);
  if (!call.ok) return;
  const graph: SoundGraph = {
    ...emptyGraph("layout-workspace"),
    nodes: [call.value],
    output: { nodeId: "call", portId: "audioOut" },
  };
  const created = createSubgraphWorkspace({ graph, subgraphDefinitions: [definition] }, { modules });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const ws = created.value;
  const key = `${definition.id}@${definition.version}`;
  const layout = { [key]: { osc: { x: 120, y: 240 } } };

  const written = ws.commit({
    editId: "layout-write",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 0,
    operations: [{ type: "metadata.set", definitionLayouts: layout }],
  });
  assert.equal(written.ok, true);
  if (!written.ok) return;
  assert.deepEqual(ws.readDocument().definitionLayouts, layout);
  assert.equal(written.value.revision.definitionRevision, 1);

  const unknownDefinition = ws.commit({
    editId: "layout-unknown-definition",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "metadata.set", definitionLayouts: { "anae.subgraph.ghost@0.1.0": { osc: { x: 1, y: 2 } } } }],
  });
  assert.equal(unknownDefinition.ok, false);
  if (!unknownDefinition.ok) {
    assert.equal(unknownDefinition.error.code, "INVALID_SCHEMA");
    assert.equal(unknownDefinition.error.path, "definitionLayouts.anae.subgraph.ghost@0.1.0");
  }
  assert.deepEqual(ws.readDocument().definitionLayouts, layout);

  const unknownNode = ws.commit({
    editId: "layout-unknown-node",
    expectedGraphRevision: 0,
    expectedDefinitionRevision: 1,
    operations: [{ type: "metadata.set", definitionLayouts: { [key]: { ghost: { x: 1, y: 2 } } } }],
  });
  assert.equal(unknownNode.ok, false);
  if (!unknownNode.ok) assert.equal(unknownNode.error.path, `definitionLayouts.${key}.ghost`);
  assert.deepEqual(ws.readDocument().definitionLayouts, layout);

  const undone = ws.undo();
  assert.equal(undone.ok, true);
  assert.deepEqual(ws.readDocument().definitionLayouts, {});

  // Re-apply, then remove the call and the definition: the layout key is pruned
  // in the same edit that removes the definition.
  const redoLayout = ws.commit({
    editId: "layout-write-2",
    expectedGraphRevision: 1,
    expectedDefinitionRevision: 2,
    operations: [{ type: "metadata.set", definitionLayouts: layout }],
  });
  assert.equal(redoLayout.ok, true);
  const dropCall = ws.commit({
    editId: "drop-call",
    expectedGraphRevision: 1,
    expectedDefinitionRevision: 3,
    operations: [{ type: "graph.apply", command: {
      schemaVersion: "0.2.0", type: "graph.apply", commandId: "drop-call", graphId: graph.graphId,
      expectedRevision: 1,
      operations: [{ type: "output.set", output: null }, { type: "node.remove", nodeId: "call" }],
    } }],
  });
  assert.equal(dropCall.ok, true);
  const removed = ws.commit({
    editId: "remove-definition",
    expectedGraphRevision: 2,
    expectedDefinitionRevision: 3,
    operations: [{ type: "definition.remove", id: definition.id, version: definition.version }],
  });
  assert.equal(removed.ok, true);
  if (!removed.ok) return;
  assert.deepEqual(ws.readDocument().definitionLayouts, {});
});
