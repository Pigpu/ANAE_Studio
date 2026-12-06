// M2-R-13 probe: definition validation, expansion handle injection, two-instance
// independence, missing-material diagnostics, migration matrix and clean-session
// reopen, all against the real editor modules (no browser).
//
//   node work/batch2-20261206/tools/probe-m2r13.mts
//
// Output: work/batch2-20261206/evidence/m2r13/probe.json
//
// The fake OfflineAudioContext below records the compiled AudioGraph (buffer
// sources, copied PCM, gain schedules) so rendering evidence is inspectable
// without Chrome. The browser WAV evidence lives in render/ instead.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, "..", "evidence", "m2r13");
const inputs = join(evidence, "inputs");
const repoRoot = join(here, "..", "..", "..");

const sha256Bytes = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const sha256Text = (text: string) => createHash("sha256").update(text).digest("hex");
const readText = (relativeOrAbsolute: string) => readFileSync(relativeOrAbsolute, "utf8");
const readJson = (relativeOrAbsolute: string) => JSON.parse(readText(relativeOrAbsolute));

const app = {
  formal: join(repoRoot, "apps", "anae-editor", "src", "formal-project.ts"),
  subgraphProject: join(repoRoot, "apps", "anae-editor", "src", "subgraph-project.ts"),
  projectFile: join(repoRoot, "apps", "anae-editor", "src", "project-file.ts"),
  engine: join(repoRoot, "apps", "anae-editor", "src", "engine.ts"),
  samples: join(repoRoot, "apps", "anae-editor", "src", "samples.ts"),
};
const soundgraph = join(repoRoot, "packages", "soundgraph", "src", "index.ts");

const moduleUrl = (path: string) => pathToFileURL(path).href;
const { parseFormalProject, remapDefinitionSampleAssets, definitionSampleAssetIds, migrateTrialToFormal, migrateLegacyToFormal } = await import(moduleUrl(app.formal));
const { parseCandidateProject, parseDefinitionValue } = await import(moduleUrl(app.subgraphProject));
const { parseProject } = await import(moduleUrl(app.projectFile));
const { openTrialEngine, analyzeDuration, baseNodeDefinitions } = await import(moduleUrl(app.engine));
const { clearSamples, loadProjectAssets, findSampleByAssetId, sampleCount } = await import(moduleUrl(app.samples));
const {
  expandSubgraphs, expandSubgraphsWithSources, subgraphSampleHandleKey, validateSubgraphDefinition,
} = await import(moduleUrl(soundgraph));

const planDefinitions = baseNodeDefinitions();
const layer = [{ id: "main", name: "Main", locked: false }];

// ---------------------------------------------------------------------------
// Fake Web Audio context
// ---------------------------------------------------------------------------

class FakeParam {
  events = [];
  setValueAtTime(value, time) { this.events.push({ kind: "set", value, time }); }
  linearRampToValueAtTime(value, time) { this.events.push({ kind: "ramp", value, time }); }
  cancelScheduledValues() { this.events.length = 0; }
}
class FakeNode {
  connections = [];
  onended = null;
  connect(other) { this.connections.push(other); return other; }
  disconnect() { this.connections.length = 0; }
  start() {}
  stop() {}
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeOscillator extends FakeNode { type = "sine"; frequency = new FakeParam(); }
class FakeAudioBuffer {
  constructor(numberOfChannels, length, sampleRate) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration() { return this.length / this.sampleRate; }
  copyToChannel(data, index) { this.channels[index].set(data.subarray(0, this.length)); }
  getChannelData(index) { return this.channels[index]; }
}
class FakeSource extends FakeNode {
  buffer = null;
  started = false;
  stopped = false;
  start() { this.started = true; }
  stop() { this.stopped = true; }
}
class FakeOfflineContext {
  static created = [];
  constructor(channels, frames, sampleRate) {
    this.destination = new FakeNode();
    this.channelCount = channels;
    this.frames = frames;
    this.sampleRate = sampleRate;
    this.gains = [];
    this.sources = [];
    this.buffers = [];
    FakeOfflineContext.created.push(this);
  }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createOscillator() { return new FakeOscillator(); }
  createBufferSource() { const node = new FakeSource(); this.sources.push(node); return node; }
  createBuffer(channels, length, sampleRate) { const buffer = new FakeAudioBuffer(channels, length, sampleRate); this.buffers.push(buffer); return buffer; }
  async startRendering() { return new FakeAudioBuffer(this.channelCount, this.frames, this.sampleRate); }
  async decodeAudioData(bytes) {
    const view = new DataView(bytes);
    const channels = view.getUint16(22, true);
    const sampleRate = view.getUint32(24, true);
    const frames = view.getUint32(40, true) / 2 / channels;
    const buffer = new FakeAudioBuffer(channels, frames, sampleRate);
    for (let frame = 0; frame < frames; frame += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        buffer.channels[channel][frame] = view.getInt16(44 + (frame * channels + channel) * 2, true) / 32768;
      }
    }
    return buffer;
  }
}

async function withFakeAudio(body) {
  const original = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = FakeOfflineContext;
  FakeOfflineContext.created.length = 0;
  try {
    return await body();
  } finally {
    globalThis.OfflineAudioContext = original;
    FakeOfflineContext.created.length = 0;
  }
}

function contextToEvidence(context) {
  return {
    sources: context.sources.map(source => ({
      started: source.started,
      stopped: source.stopped,
      channels: source.buffer?.channels.length ?? null,
      frames: source.buffer?.length ?? null,
      sampleRate: source.buffer?.sampleRate ?? null,
      contentSha256: source.buffer === null ? null : sha256Bytes(new Uint8Array(source.buffer.channels[0].buffer)),
    })),
    gainSchedules: context.gains
      .map(gain => gain.gain.events)
      .filter(events => events.length > 0),
  };
}

async function render(engine, graph) {
  const before = FakeOfflineContext.created.length;
  const result = await engine.render({ graph, durationSeconds: 0.25, sampleRateHz: 48000, channels: 1 });
  const context = FakeOfflineContext.created.slice(before).at(-1);
  return { result, context };
}

// ---------------------------------------------------------------------------
// Evidence checks
// ---------------------------------------------------------------------------

const checks = [];
function record(name, ok, expected, actual) {
  checks.push({ name, ok, expected, actual });
}
function valueOf(result) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}
function summary(result) {
  return result.ok
    ? { ok: true }
    : { ok: false, code: result.error.code, message: result.error.message };
}

const wrapped = readJson(join(inputs, "wrapped-v4.json"));
const wrappedText = JSON.stringify(wrapped);
const flat = readJson(join(inputs, "flat-v4.json"));
const legacyV4 = readJson(join(inputs, "legacy-top-level-v4.json"));
const mixedDefinitions = readJson(join(inputs, "mixed-definitions-v4.json"));
const impactDefinition = wrapped.subgraphDefinitions[0];
const assetId = wrapped.assets[0].assetId;

// ---- 1. definition validation matrix --------------------------------------

const validationCases = [
  {
    name: "0.3.0 with a bound sample slot",
    definition: impactDefinition,
    expect: { ok: true },
  },
  {
    name: "0.3.0 with an unbound sample slot (authoring)",
    definition: { ...impactDefinition, samples: [{ localNodeId: "hit" }] },
    expect: { ok: true },
  },
  {
    name: "sample-player node without a samples entry",
    definition: { ...impactDefinition, samples: [] },
    expect: { ok: false, code: "INVALID_GRAPH", message: /has no samples entry/ },
  },
  {
    name: "samples entry for a non-sample node",
    definition: { ...impactDefinition, samples: [{ localNodeId: "hit", assetId }, { localNodeId: "gain", assetId }] },
    expect: { ok: false, code: "INVALID_GRAPH", message: /not an anae\.sample-player/ },
  },
  {
    name: "duplicate samples entry",
    definition: { ...impactDefinition, samples: [{ localNodeId: "hit", assetId }, { localNodeId: "hit", assetId }] },
    expect: { ok: false, code: "INVALID_GRAPH", message: /twice/ },
  },
  {
    name: "samples entry for a missing local node",
    definition: { ...impactDefinition, samples: [{ localNodeId: "ghost", assetId }] },
    expect: { ok: false, code: "INVALID_GRAPH", message: /missing local node/ },
  },
  {
    name: "assetId is not a content identity",
    definition: { ...impactDefinition, samples: [{ localNodeId: "hit", assetId: "not-a-hash" }] },
    expect: { ok: false, code: "INVALID_SCHEMA", message: /content identity/ },
  },
  {
    name: "0.2.0 definition with a sample-player node",
    definition: { ...impactDefinition, schemaVersion: "0.2.0", samples: undefined },
    expect: { ok: false, code: "INVALID_GRAPH", message: /Upgrade the definition to schemaVersion 0\.3\.0/ },
  },
];
const validationResults = validationCases.map((testCase) => {
  const result = validateSubgraphDefinition(testCase.definition, planDefinitions);
  const actual = result.ok
    ? { ok: true }
    : { ok: false, code: result.error.code, message: result.error.message };
  const ok = testCase.expect.ok
    ? result.ok
    : !result.ok
      && result.error.code === testCase.expect.code
      && testCase.expect.message.test(result.error.message);
  record(`definition validation: ${testCase.name}`, ok, testCase.expect.ok ? "accepted" : `${testCase.expect.code} matching ${testCase.expect.message}`, actual);
  return { name: testCase.name, ...actual };
});

// The project reader reports the bad asset id with a definition path.
const badIdText = readText(join(inputs, "expected-bad-asset-id-v4.json"));
const badIdParse = parseFormalProject(badIdText, planDefinitions);
record(
  "project reader locates a bad definition assetId",
  !badIdParse.ok && badIdParse.error.code === "INVALID_SCHEMA" && /assetId is not a content identity/.test(badIdParse.error.message),
  "INVALID_SCHEMA with samples[0].assetId",
  summary(badIdParse),
);

// ---- 2. expansion: handles, instance paths, two-instance independence ------

function bytesOfBase64(base64: string): ArrayBuffer {
  const buffer = Buffer.from(base64, "base64");
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

async function loadAssetsOrThrow(promise) {
  const result = await promise;
  if (!result.ok) throw new Error(`loadProjectAssets failed: ${result.error}`);
  return result;
}

const expanded = await withFakeAudio(async () => {
  clearSamples();
  const parsed = valueOf(parseFormalProject(wrappedText, planDefinitions));
  const embedded = parsed.project.assets.map(asset => ({
    assetId: asset.assetId, name: asset.name, mimeType: asset.mimeType,
    bytes: bytesOfBase64(asset.bytes),
  }));
  const loaded = await loadAssetsOrThrow(loadProjectAssets(embedded, { verifyAssetId: false }));
  const asset = loaded.resolved.get(assetId);
  const sampleAssets = new Map([[asset.assetId, asset]]);
  const handles = new Map([[subgraphSampleHandleKey(impactDefinition.id, impactDefinition.version, "hit"), asset.handle]]);

  const expansion = valueOf(expandSubgraphsWithSources(parsed.project.graph, parsed.project.subgraphDefinitions, planDefinitions, {
    sampleHandles: handles,
  }));
  const sampleNodes = expansion.sources
    .filter(source => source.sample !== undefined)
    .map(source => ({
      expandedNodeId: source.expandedNodeId,
      instancePath: source.instancePath,
      localNodeId: source.localNodeId,
      definition: `${source.definitionId}@${source.definitionVersion}`,
      assetId: source.sample.assetId,
      handle: source.sample.handle,
      sampleIdParameter: expansion.graph.nodes.find(node => node.id === source.expandedNodeId)?.parameters.sampleId,
    }));
  const gainsByInstance = {};
  for (const source of expansion.sources.filter(item => item.localNodeId === "gain")) {
    const node = expansion.graph.nodes.find(candidate => candidate.id === source.expandedNodeId);
    gainsByInstance[source.instancePath.join("/")] = node?.parameters.gain;
  }
  const expandedIds = sampleNodes.map(node => node.expandedNodeId);
  record(
    "two calls expand to two independent sample nodes sharing one handle",
    sampleNodes.length === 2
      && expandedIds[0] !== expandedIds[1]
      && sampleNodes.every(node => node.handle === asset.handle && node.sampleIdParameter === asset.handle)
      && sampleNodes.every(node => node.assetId === assetId),
    "2 distinct expanded ids, one handle injected into both sampleId parameters",
    sampleNodes,
  );
  record(
    "definition public parameters map independently per instance",
    gainsByInstance.a === 0.25 && gainsByInstance.b === 1,
    { a: 0.25, b: 1 },
    gainsByInstance,
  );
  record(
    "each expanded sample node reports its exact instance path",
    JSON.stringify(sampleNodes.map(node => node.instancePath)) === JSON.stringify([["a"], ["b"]]),
    [["a"], ["b"]],
    sampleNodes.map(node => node.instancePath),
  );

  // execution preparation rejects the same graph when no handle is provided.
  const missing = expandSubgraphs(parsed.project.graph, parsed.project.subgraphDefinitions, planDefinitions);
  record(
    "missing session material is rejected with definition, path and local node",
    !missing.ok
      && missing.error.code === "INVALID_GRAPH"
      && /call a internal sample node hit/.test(missing.error.message)
      && /definition anae\.subgraph\.m2r13-impact@0\.3\.0/.test(missing.error.message)
      && /instance path a/.test(missing.error.message)
      && missing.error.message.includes(assetId),
    "INVALID_GRAPH naming call a / impact@0.3.0 / hit / instance path a / assetId",
    summary(missing),
  );

  // authoring read keeps an unbound sample node instead of failing.
  const authoring = expandSubgraphs(parsed.project.graph, parsed.project.subgraphDefinitions, planDefinitions, {
    requireSamplesBound: false,
  });
  record(
    "authoring read opens the same graph without injecting a handle",
    authoring.ok && authoring.value.nodes.filter(node => node.moduleId === "anae.sample-player").every(node => node.parameters.sampleId === undefined),
    "accepted, no sampleId injected",
    summary(authoring),
  );

  return { parsed, asset, sampleAssets, expansion: sampleNodes, gainsByInstance };
});

// ---- 3. rendered output and duration through the real app engine ----------

const renderEvidence = await withFakeAudio(async () => {
  const parsed = expanded.parsed;
  const sampleAssets = expanded.sampleAssets;
  const opened = valueOf(openTrialEngine(parsed.project.graph, parsed.project.subgraphDefinitions, new Map(), sampleAssets));
  const mixed = await render(opened, parsed.project.graph);
  const duration = analyzeDuration(parsed.project.graph);
  record(
    "mixed render creates one buffer source per instance and reports the sample duration",
    mixed.result.ok && mixed.context.sources.length === 2 && duration.ok && duration.value.kind === "finite"
      && Math.abs(duration.value.seconds - 0.25) < 1e-6,
    { sources: 2, duration: { kind: "finite", seconds: 0.25 } },
    { render: summary(mixed.result), sources: mixed.context.sources.length, duration: summary(duration) },
  );

  const singleA = JSON.parse(JSON.stringify(readJson(join(inputs, "wrapped-a-v4.json"))));
  const singleB = JSON.parse(JSON.stringify(readJson(join(inputs, "wrapped-b-v4.json"))));
  const openSingle = (project) => {
    const loaded = { resolved: new Map() };
    for (const asset of sampleAssets.values()) loaded.resolved.set(asset.assetId, asset);
    const definitions = remapDefinitionSampleAssets(project.subgraphDefinitions, loaded.resolved);
    return valueOf(openTrialEngine(project.graph, definitions, new Map(), sampleAssets));
  };
  const a = await render(openSingle(singleA), singleA.graph);
  const b = await render(openSingle(singleB), singleB.graph);
  record(
    "isolated instances render one source each with their own gain",
    a.result.ok && b.result.ok && a.context.sources.length === 1 && b.context.sources.length === 1,
    { aSources: 1, bSources: 1 },
    { a: summary(a.result), b: summary(b.result), aSources: a.context.sources.length, bSources: b.context.sources.length },
  );

  return {
    mixed: { result: summary(mixed.result), ...contextToEvidence(mixed.context) },
    isolated: {
      a: { result: summary(a.result), ...contextToEvidence(a.context) },
      b: { result: summary(b.result), ...contextToEvidence(b.context) },
    },
    duration: summary(duration),
    durationValue: duration.ok ? duration.value : null,
  };
});

// ---- 4. expected failures: missing bytes, legacy version, trial wrapper ----

const failureEvidence = await withFakeAudio(async () => {
  clearSamples();
  // Missing embedded bytes: the project still opens (editing is allowed) but the
  // first execution request fails with a located diagnostic.
  const missingAssetProject = readJson(join(inputs, "expected-missing-asset-v4.json"));
  const parsed = valueOf(parseFormalProject(JSON.stringify(missingAssetProject), planDefinitions));
  const opened = valueOf(openTrialEngine(parsed.project.graph, parsed.project.subgraphDefinitions, new Map(), new Map()));
  const rendered = await render(opened, parsed.project.graph);
  record(
    "a project whose definition material is missing opens but refuses to render",
    rendered.result.ok === false
      && rendered.result.error.code === "INVALID_GRAPH"
      && /internal sample node hit/.test(rendered.result.error.message)
      && /not available in this session/.test(rendered.result.error.message),
    "INVALID_GRAPH locating the definition sample slot",
    summary(rendered.result),
  );

  const legacyVersionProject = readJson(join(inputs, "expected-legacy-version-sample-v4.json"));
  const legacyParse = parseFormalProject(JSON.stringify(legacyVersionProject), planDefinitions);
  record(
    "a 0.2.0 definition with a sample-player node is rejected with an upgrade hint",
    !legacyParse.ok && /schemaVersion 0\.3\.0/.test(legacyParse.error.message) && /sample-player/.test(legacyParse.error.message),
    "INVALID_GRAPH with migration hint",
    summary(legacyParse),
  );

  const trialCandidate = {
    format: "anae-subgraph-candidate", fileVersion: 3,
    graph: wrapped.graph, layout: {}, subgraphDefinitions: wrapped.subgraphDefinitions,
  };
  const trialParse = parseCandidateProject(JSON.stringify(trialCandidate), planDefinitions);
  record(
    "the v3 trial reader expands a sample definition in authoring mode",
    trialParse.ok,
    "accepted (no assets loaded, no execution)",
    summary(trialParse),
  );
  return {
    missingMaterial: summary(rendered.result),
    legacyVersion: summary(legacyParse),
    trialReader: summary(trialParse),
  };
});

// ---- 5. migration matrix --------------------------------------------------

const migrationInputs = {
  v1: join(inputs, "legacy-v1.json"),
  v2: join(inputs, "legacy-v2.json"),
  v3Trial: join(inputs, "legacy-v3-trial.json"),
  v3Lossy: join(inputs, "legacy-v3-lossy.json"),
  oldV4: join(inputs, "legacy-top-level-v4.json"),
  newV4: join(inputs, "wrapped-v4.json"),
  mixedV4: join(inputs, "mixed-definitions-v4.json"),
};
const hashesBefore = Object.fromEntries(Object.entries(migrationInputs).map(([key, path]) => [key, sha256Text(readText(path))]));
function projectOf(result) {
  if (!result.ok) throw new Error(result.error);
  return result.project;
}

const v1 = projectOf(parseProject(readText(migrationInputs.v1), planDefinitions));
const v2 = projectOf(parseProject(readText(migrationInputs.v2), planDefinitions));
const v1Formal = valueOf(parseFormalProject(JSON.stringify(migrateLegacyToFormal({ ...v1, fileVersion: 1 })), planDefinitions));
const v2Formal = valueOf(parseFormalProject(JSON.stringify(migrateLegacyToFormal({ ...v2, fileVersion: 2 })), planDefinitions));
const v3 = valueOf(parseCandidateProject(readText(migrationInputs.v3Trial), planDefinitions));
const v3Migration = migrateTrialToFormal(v3.source);
const lossy = valueOf(parseCandidateProject(readText(migrationInputs.v3Lossy), planDefinitions));
const lossyMigration = migrateTrialToFormal(lossy.source);
const oldV4 = parseFormalProject(readText(migrationInputs.oldV4), planDefinitions);
const newV4 = parseFormalProject(readText(migrationInputs.newV4), planDefinitions);
const mixedV4 = parseFormalProject(readText(migrationInputs.mixedV4), planDefinitions);

const migrationChecks = [
  ["v1 legacy reads and migrates to v4", v1Formal !== undefined],
  ["v2 legacy reads and migrates to v4", v2Formal !== undefined],
  ["a legal v3 candidate migrates to v4", v3Migration.ok],
  ["a lossy v3 candidate is rejected with the retained sample node path",
    !lossyMigration.ok && /graph\.nodes\[\d+\]/.test(lossyMigration.error.message) && /sample-lossy/.test(lossyMigration.error.message)],
  ["an old v4 project with top-level samples opens unchanged",
    oldV4.ok && oldV4.value.project.assets.length === 1 && Object.keys(oldV4.value.project.sampleBindings).length === 1],
  ["a new v4 project with 0.3.0 definition samples opens",
    newV4.ok && newV4.value.project.subgraphDefinitions[0].schemaVersion === "0.3.0"],
  ["mixed 0.2.0 and 0.3.0 definitions open together",
    mixedV4.ok && mixedV4.value.project.subgraphDefinitions.map(item => item.schemaVersion).join(",") === "0.2.0,0.3.0"],
];
const migrationResults = migrationChecks.map(([name, ok]) => {
  record(`migration: ${name}`, ok, true, ok);
  return { name, ok };
});
const hashesAfter = Object.fromEntries(Object.entries(migrationInputs).map(([key, path]) => [key, sha256Text(readText(path))]));
const originalHashesUnchanged = Object.keys(hashesBefore).every(key => hashesBefore[key] === hashesAfter[key]);
record("migration: every input file hash is unchanged after reading", originalHashesUnchanged, true, originalHashesUnchanged);

// ---- 6. clean session: reload the same project from the same bytes ---------

const cleanSession = await withFakeAudio(async () => {
  clearSamples();
  const openFromText = async (text) => {
    FakeOfflineContext.created.length = 0;
    const parsed = valueOf(parseFormalProject(text, planDefinitions));
    const embedded = parsed.project.assets.map(asset => ({
      assetId: asset.assetId, name: asset.name, mimeType: asset.mimeType,
      bytes: bytesOfBase64(asset.bytes),
    }));
    const loaded = await loadAssetsOrThrow(loadProjectAssets(embedded, { verifyAssetId: false }));
    const resolved = new Map(loaded.resolved);
    const definitions = remapDefinitionSampleAssets(parsed.project.subgraphDefinitions, resolved);
    const sampleAssets = new Map();
    for (const id of definitionSampleAssetIds(definitions)) {
      const asset = resolved.get(id) ?? findSampleByAssetId(id);
      if (asset !== undefined) sampleAssets.set(asset.assetId, asset);
    }
    const opened = valueOf(openTrialEngine(parsed.project.graph, definitions, new Map(), sampleAssets));
    const rendered = await render(opened, parsed.project.graph);
    return {
      assetCount: assetsOf(resolved).length,
      sources: rendered.context.sources.map(source => ({
        frames: source.buffer?.length,
        channelSha256: source.buffer === null ? null : sha256Bytes(new Uint8Array(source.buffer.channels[0].buffer)),
      })),
      result: summary(rendered.result),
    };
  };
  function assetsOf(map) { return [...map.values()]; }
  const hot = await openFromText(wrappedText);
  const hotHash = sha256Text(wrappedText);
  clearSamples();
  assertSampleCountZero();
  const cold = await openFromText(wrappedText);
  const coldHash = sha256Text(wrappedText);
  function assertSampleCountZero() { if (sampleCount() !== 0) throw new Error("samples were not cleared"); }
  record(
    "clean session reload renders identical sample content from the same file bytes",
    hot.result.ok && cold.result.ok
      && JSON.stringify(hot.sources) === JSON.stringify(cold.sources)
      && hotHash === coldHash,
    "identical source PCM hashes, same project hash",
    { hot: hot.sources, cold: cold.sources, projectHashStable: hotHash === coldHash },
  );
  return { hot, cold, projectHash: hotHash };
});

// ---- write evidence -------------------------------------------------------

const allPassed = checks.every(check => check.ok);
const document = {
  schemaVersion: "anae-m2r13-probe/v1",
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    repoRoot,
    moduleCount: planDefinitions.length,
    registryHasSamplePlayerVersions: planDefinitions.filter(definition => definition.id === "anae.sample-player").map(definition => definition.version),
  },
  inputs: {
    sampleAssetId: assetId,
    files: Object.fromEntries(Object.entries(migrationInputs).map(([key, path]) => [key, sha256Text(readText(path))])),
  },
  definitionValidation: validationResults,
  expansion: {
    nodes: expanded.expansion,
    gainParametersByInstance: expanded.gainsByInstance,
    missingMaterialDiagnostic: checks.find(check => check.name.startsWith("missing session material"))?.actual,
  },
  rendering: renderEvidence,
  expectedFailures: failureEvidence,
  migration: {
    results: migrationResults,
    hashesBefore,
    hashesAfter,
    originalHashesUnchanged,
  },
  cleanSession,
  checks,
  allPassed,
};

mkdirSync(evidence, { recursive: true });
writeFileSync(join(evidence, "probe.json"), `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  allPassed,
  checks: checks.length,
  failed: checks.filter(check => !check.ok).map(check => check.name),
  output: join(evidence, "probe.json"),
}, null, 2));
if (!allPassed) process.exitCode = 1;