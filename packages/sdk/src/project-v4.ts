// M2-R-14 candidate: public v4 project import/export for authored subgraph
// documents, implemented inside packages (no apps/anae-editor import).
//
// The approved wrapper is `format: "anae-project"`, `fileVersion: 4` with
// call graph, layout, node names, sample bindings, embedded assets and exact
// subgraph definitions. This reader is strict on purpose: it rejects unknown
// fields instead of letting a later reader silently drop them, and it names
// files that belong to the older v1/v2 and trial v3 entries. Legacy reads stay
// with the M2-R-10 host entry.
//
// Sample boundary: the reader exposes how the editor resolves material (file
// declaration alias first, then content id) and can decode PCM16 WAV bytes
// itself. Other audio containers are host-decoded; pass the decoded results to
// resolveV4ProjectSamples().

import type { Id, NodeDefinition, Result, SoundGraph } from "../../contracts/src/index.ts";
import {
  isSubgraphSampleAssetId, normalizeSubgraphDefinition, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphSampleBinding,
} from "../../soundgraph/src/index.ts";
import { clone, failure, modulesWithDefinitions } from "./subgraph-authoring.ts";
import {
  documentMetadataDiagnostics, definitionFactsOf, graphShapeDiagnostics, subgraphDocumentDiagnostics,
  validateSubgraphDocument,
} from "./subgraph-document.ts";
import type {
  ProjectDiagnostic, ProjectFileDetection, ProjectFileKind, ProjectReadResult, ProjectSampleUsage,
  DefinitionLayouts, ResolvedSampleAsset, SubgraphDefinitionFormat, SubgraphDefinitionFormats, V4Project, V4ProjectAsset, V4SampleBinding,
  SubgraphDocument, SubgraphProjectMetadata,
} from "./subgraph-types.ts";
import {
  base64ByteLength, contentIdentityOf, decodeBase64, decodePcm16Wav,
} from "./wav-decode.ts";

const MAX_PROJECT_ASSET_BYTES = 16 * 1024 * 1024;
const projectKeys = [
  "format", "fileVersion", "graph", "layout", "nodeNames", "sampleBindings", "assets", "subgraphDefinitions", "definitionLayouts",
] as const;
const nodeKeys = ["id", "moduleId", "moduleVersion", "layerId", "parameters", "envelopes", "locked"] as const;
const inputPortKeys = ["id", "kind", "displayName", "description", "required", "channels", "targets"] as const;
/** The frozen 0.1.0 port shape: id/kind plus the additive channel policy; no targets/source. */
const legacyPortKeys = ["id", "kind", "channels"] as const;
const outputPortKeys = ["id", "kind", "displayName", "description", "channels", "source"] as const;
const parameterKeys = ["id", "description", "unit", "minimum", "maximum", "default", "automatable", "targets"] as const;
const targetKeys = ["nodeId", "parameterId", "kind", "scale", "offset"] as const;
const endpointKeys = ["nodeId", "portId"] as const;
const connectionKeys = ["id", "from", "to"] as const;
const sampleKeys = ["localNodeId", "assetId", "name"] as const;
const assetKeys = ["assetId", "name", "mimeType", "bytes"] as const;
const bindingKeys = ["assetId", "name", "sampleRate", "durationSeconds", "channels"] as const;
const pointKeys = ["x", "y"] as const;

function diagnostic(code: ProjectDiagnostic["code"], message: string, path?: string): ProjectDiagnostic {
  return { code, message, ...(path === undefined ? {} : { path }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function extraKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): ProjectDiagnostic[] {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => diagnostic("INVALID_SCHEMA", `${path} has an unknown field ${key}.`, path.length === 0 ? key : `${path}.${key}`));
}

/** Read the project family without running any validation. */
export function detectProjectFile(text: string): ProjectFileDetection {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "unknown", format: null, fileVersion: null };
  }
  if (!isRecord(value)) return { kind: "unknown", format: null, fileVersion: null };
  const format = value.format;
  const fileVersion = value.fileVersion;
  let kind: ProjectFileKind = "unknown";
  if (format === "anae-project" && fileVersion === 4) kind = "v4";
  else if (format === "anae-project") kind = "unknown";
  else if (format === "anae-subgraph-candidate" || fileVersion === 3) kind = "trial-v3";
  else if (fileVersion === 1 || fileVersion === 2) kind = "legacy-v1-v2";
  return { kind, format, fileVersion };
}

/** Whether a text is the approved v4 wrapper (without validating its body). */
export function isV4ProjectText(text: string): boolean {
  return detectProjectFile(text).kind === "v4";
}

function boundaryFailure(detection: ProjectFileDetection): Result<never> {
  if (detection.kind === "legacy-v1-v2") {
    return failure(
      "UNSUPPORTED_CAPABILITY",
      `Project file version ${String(detection.fileVersion)} is the legacy v1/v2 wrapper; the public v4 reader does not read it. Keep the source file and open it through the M2-R-10 host entry, which owns v1/v2 reads and v3 migration.`,
      "fileVersion",
    );
  }
  if (detection.kind === "trial-v3") {
    return failure(
      "UNSUPPORTED_CAPABILITY",
      `The file is the trial subgraph candidate (format ${String(detection.format)}, fileVersion ${String(detection.fileVersion)}). It carries no embedded assets or sample bindings; open and convert it through the M2-R-10 host entry instead of the public v4 reader.`,
      "fileVersion",
    );
  }
  return failure(
    "INVALID_SCHEMA",
    `The file is not an ANAE v4 formal project (format ${String(detection.format)}, fileVersion ${String(detection.fileVersion)}).`,
    "format",
  );
}

interface RawRead {
  readonly project: V4Project;
  readonly diagnostics: readonly ProjectDiagnostic[];
}

function readLayout(value: unknown): { readonly layout: Readonly<Record<Id, { x: number; y: number }>>; readonly problems: ProjectDiagnostic[] } {
  const problems: ProjectDiagnostic[] = [];
  const layout: Record<Id, { x: number; y: number }> = {};
  if (!isRecord(value)) {
    problems.push(diagnostic("INVALID_SCHEMA", "V4 project is missing its layout object.", "layout"));
    return { layout, problems };
  }
  for (const [id, point] of Object.entries(value)) {
    if (!isRecord(point)) {
      problems.push(diagnostic("INVALID_SCHEMA", `layout.${id} is not a point.`, `layout.${id}`));
      continue;
    }
    problems.push(...extraKeys(point, pointKeys, `layout.${id}`));
    if (!isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
      problems.push(diagnostic("INVALID_SCHEMA", `layout.${id} is not a finite point.`, `layout.${id}`));
      continue;
    }
    layout[id] = { x: point.x, y: point.y };
  }
  return { layout, problems };
}

/** M2-R-10a: validate one canvas point map (subgraph-internal node layout). */
function readPointMap(
  value: unknown, path: string,
): { readonly points: Record<Id, { readonly x: number; readonly y: number }>; readonly problems: ProjectDiagnostic[] } {
  const problems: ProjectDiagnostic[] = [];
  const points: Record<Id, { x: number; y: number }> = {};
  if (!isRecord(value)) {
    return { points, problems: [diagnostic("INVALID_SCHEMA", `${path} is not an object.`, path)] };
  }
  for (const [localNodeId, point] of Object.entries(value)) {
    const pointPath = `${path}.${localNodeId}`;
    if (localNodeId.length === 0) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} has an empty node id.`, path));
      continue;
    }
    if (!isRecord(point)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${pointPath} is not a point.`, pointPath));
      continue;
    }
    problems.push(...extraKeys(point, pointKeys, pointPath));
    if (!isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${pointPath} is not a finite point.`, pointPath));
      continue;
    }
    points[localNodeId] = { x: point.x, y: point.y };
  }
  return { points, problems };
}

/**
 * M2-R-10a: optional `definitionLayouts`:
 * `Record<"definitionId@version", Record<localNodeId, {x,y}>>`.
 * Key syntax is checked; the local node ids are kept even when they no longer
 * resolve, so a canvas can save after structural definition edits without the
 * reader rejecting the file (the canvas prunes stale entries itself).
 */
function readDefinitionLayouts(value: unknown): {
  readonly layouts?: DefinitionLayouts;
  readonly problems: ProjectDiagnostic[];
} {
  if (value === undefined) return { problems: [] };
  if (!isRecord(value)) {
    return { problems: [diagnostic("INVALID_SCHEMA", "definitionLayouts is not an object.", "definitionLayouts")] };
  }
  const problems: ProjectDiagnostic[] = [];
  const layouts: Record<string, Record<Id, { readonly x: number; readonly y: number }>> = {};
  for (const [key, pointMap] of Object.entries(value)) {
    const at = key.lastIndexOf("@");
    if (at <= 0 || at === key.length - 1) {
      problems.push(diagnostic(
        "INVALID_SCHEMA",
        `definitionLayouts.${key} is not a definition id@version key.`,
        `definitionLayouts.${key}`,
      ));
      continue;
    }
    const pointResult = readPointMap(pointMap, `definitionLayouts.${key}`);
    problems.push(...pointResult.problems);
    if (pointResult.problems.length === 0) layouts[key] = pointResult.points;
  }
  return { layouts, problems };
}

function readNodeNames(value: unknown): { readonly names: Readonly<Record<Id, string>>; readonly problems: ProjectDiagnostic[] } {
  if (value === undefined) return { names: {}, problems: [] };
  if (!isRecord(value)) {
    return { names: {}, problems: [diagnostic("INVALID_SCHEMA", "nodeNames is not an object.", "nodeNames")] };
  }
  const names: Record<Id, string> = {};
  const problems: ProjectDiagnostic[] = [];
  for (const [id, name] of Object.entries(value)) {
    if (typeof name !== "string") {
      problems.push(diagnostic("INVALID_SCHEMA", `nodeNames.${id} is not a string.`, `nodeNames.${id}`));
      continue;
    }
    names[id] = name;
  }
  return { names, problems };
}

function readSampleBindings(value: unknown): {
  readonly bindings: Readonly<Record<Id, V4SampleBinding>>;
  readonly problems: ProjectDiagnostic[];
} {
  if (value === undefined) return { bindings: {}, problems: [] };
  if (!isRecord(value)) {
    return { bindings: {}, problems: [diagnostic("INVALID_SCHEMA", "sampleBindings is not an object.", "sampleBindings")] };
  }
  const bindings: Record<Id, V4SampleBinding> = {};
  const problems: ProjectDiagnostic[] = [];
  for (const [id, binding] of Object.entries(value)) {
    const path = `sampleBindings.${id}`;
    if (!isRecord(binding)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} is not an object.`, path));
      continue;
    }
    problems.push(...extraKeys(binding, bindingKeys, path));
    const assetId = binding.assetId;
    const name = binding.name;
    const sampleRate = binding.sampleRate;
    const durationSeconds = binding.durationSeconds;
    const channels = binding.channels;
    if (typeof assetId !== "string" || assetId.length === 0 || assetId.length > 256
      || typeof name !== "string" || name.trim().length === 0
      || !isFiniteNumber(sampleRate) || sampleRate < 8000 || sampleRate > 192000
      || !isFiniteNumber(durationSeconds) || durationSeconds <= 0
      || !Number.isSafeInteger(channels) || (channels as number) < 1 || (channels as number) > 8) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} is invalid.`, path));
      continue;
    }
    bindings[id] = {
      assetId,
      name: name.trim(),
      sampleRate,
      durationSeconds,
      channels: channels as number,
    };
  }
  return { bindings, problems };
}

function readAssets(value: unknown): { readonly assets: readonly V4ProjectAsset[]; readonly problems: ProjectDiagnostic[] } {
  if (value === undefined) return { assets: [], problems: [] };
  if (!Array.isArray(value)) {
    return { assets: [], problems: [diagnostic("INVALID_SCHEMA", "assets is not an array.", "assets")] };
  }
  const assets: V4ProjectAsset[] = [];
  const problems: ProjectDiagnostic[] = [];
  const ids = new Set<Id>();
  let totalBytes = 0;
  for (const [index, asset] of value.entries()) {
    const path = `assets[${index}]`;
    if (!isRecord(asset)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} is not an object.`, path));
      continue;
    }
    problems.push(...extraKeys(asset, assetKeys, path));
    if (typeof asset.assetId !== "string" || asset.assetId.length === 0 || asset.assetId.length > 256
      || typeof asset.name !== "string" || asset.name.trim().length === 0
      || typeof asset.mimeType !== "string"
      || typeof asset.bytes !== "string") {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} is invalid.`, path));
      continue;
    }
    if (ids.has(asset.assetId)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path} repeats asset ${asset.assetId}.`, `${path}.assetId`));
      continue;
    }
    ids.add(asset.assetId);
    totalBytes += base64ByteLength(asset.bytes);
    if (totalBytes > MAX_PROJECT_ASSET_BYTES) {
      problems.push(diagnostic("INVALID_SCHEMA", "Project assets exceed the 16 MB limit.", "assets"));
      break;
    }
    assets.push({ assetId: asset.assetId, name: asset.name.trim(), mimeType: asset.mimeType, bytes: asset.bytes });
  }
  return { assets, problems };
}

function checkEndpointShape(value: unknown, path: string): ProjectDiagnostic[] {
  if (!isRecord(value)) return [diagnostic("INVALID_SCHEMA", `${path} is not an endpoint object.`, path)];
  const problems = extraKeys(value, endpointKeys, path);
  if (typeof value.nodeId !== "string" || value.nodeId.length === 0) {
    problems.push(diagnostic("INVALID_SCHEMA", `${path}.nodeId is missing.`, `${path}.nodeId`));
  }
  if (typeof value.portId !== "string" || value.portId.length === 0) {
    problems.push(diagnostic("INVALID_SCHEMA", `${path}.portId is missing.`, `${path}.portId`));
  }
  return problems;
}

function checkDefinitionShape(value: unknown, path: string): ProjectDiagnostic[] {
  if (!isRecord(value)) return [diagnostic("INVALID_SCHEMA", `${path} is not an object.`, path)];
  const problems: ProjectDiagnostic[] = [];
  const schemaVersion = value.schemaVersion;
  const allowed = ["schemaVersion", "id", "version", "description", "inputs", "outputs", "parameters", "nodes", "connections", "samples"];
  if (schemaVersion === "0.1.0") allowed.push("output");
  else if (schemaVersion === "0.3.0") allowed.push("samples");
  else if (schemaVersion !== "0.2.0") {
    problems.push(diagnostic(
      "INVALID_SCHEMA",
      `${path}.schemaVersion must be 0.1.0, 0.2.0 or 0.3.0.`,
      `${path}.schemaVersion`,
    ));
    return problems;
  }
  problems.push(...extraKeys(value, allowed, path));
  if (schemaVersion !== "0.3.0" && value.samples !== undefined) {
    problems.push(diagnostic(
      "INVALID_SCHEMA",
      `${path}.samples requires schemaVersion 0.3.0; an earlier reader would silently drop the material.`,
      `${path}.samples`,
    ));
  }
  if (!Array.isArray(value.inputs) || !Array.isArray(value.outputs) || !Array.isArray(value.parameters)
    || !Array.isArray(value.nodes) || !Array.isArray(value.connections)) {
    if (!Array.isArray(value.inputs)) problems.push(diagnostic("INVALID_SCHEMA", `${path}.inputs is missing.`, `${path}.inputs`));
    if (!Array.isArray(value.outputs)) problems.push(diagnostic("INVALID_SCHEMA", `${path}.outputs is missing.`, `${path}.outputs`));
    if (!Array.isArray(value.parameters)) problems.push(diagnostic("INVALID_SCHEMA", `${path}.parameters is missing.`, `${path}.parameters`));
    if (!Array.isArray(value.nodes)) problems.push(diagnostic("INVALID_SCHEMA", `${path}.nodes is missing.`, `${path}.nodes`));
    if (!Array.isArray(value.connections)) problems.push(diagnostic("INVALID_SCHEMA", `${path}.connections is missing.`, `${path}.connections`));
    return problems;
  }
  for (const [index, port] of value.inputs.entries()) {
    const portPath = `${path}.inputs[${index}]`;
    if (!isRecord(port)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${portPath} is not an object.`, portPath));
      continue;
    }
    if (schemaVersion === "0.1.0") {
      // 0.1.0 definitions are frozen legacy: a PortDefinition list (zero
      // inputs are required by the shared validator) and a top-level output.
      problems.push(...extraKeys(port, legacyPortKeys, portPath));
      continue;
    }
    problems.push(...extraKeys(port, inputPortKeys, portPath));
    if (!Array.isArray(port.targets)) problems.push(diagnostic("INVALID_SCHEMA", `${portPath}.targets is missing.`, `${portPath}.targets`));
    else {
      // One external input maps to internal *ports*; the target shape is the
      // approved endpoint {nodeId, portId}, not the parameter-target shape.
      for (const [targetIndex, target] of port.targets.entries()) {
        const targetPath = `${portPath}.targets[${targetIndex}]`;
        if (!isRecord(target)) {
          problems.push(diagnostic("INVALID_SCHEMA", `${targetPath} is not an object.`, targetPath));
          continue;
        }
        problems.push(...checkEndpointShape(target, targetPath));
      }
    }
  }
  for (const [index, port] of value.outputs.entries()) {
    const portPath = `${path}.outputs[${index}]`;
    if (!isRecord(port)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${portPath} is not an object.`, portPath));
      continue;
    }
    if (schemaVersion === "0.1.0") {
      // The legacy single output is declared by the top-level `output`
      // endpoint; outputs[] only lists id/kind/channels.
      problems.push(...extraKeys(port, legacyPortKeys, portPath));
      continue;
    }
    problems.push(...extraKeys(port, outputPortKeys, portPath));
    problems.push(...checkEndpointShape(port.source, `${portPath}.source`));
  }
  for (const [index, parameter] of value.parameters.entries()) {
    const parameterPath = `${path}.parameters[${index}]`;
    if (!isRecord(parameter)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${parameterPath} is not an object.`, parameterPath));
      continue;
    }
    problems.push(...extraKeys(parameter, parameterKeys, parameterPath));
    if (!Array.isArray(parameter.targets)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${parameterPath}.targets is missing.`, `${parameterPath}.targets`));
    }
  }
  for (const [index, node] of value.nodes.entries()) {
    const nodePath = `${path}.nodes[${index}]`;
    if (!isRecord(node)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${nodePath} is not an object.`, nodePath));
      continue;
    }
    problems.push(...extraKeys(node, nodeKeys, nodePath));
    if (!isRecord(node.parameters)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${nodePath}.parameters is missing.`, `${nodePath}.parameters`));
    }
  }
  for (const [index, connection] of value.connections.entries()) {
    const connectionPath = `${path}.connections[${index}]`;
    if (!isRecord(connection)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${connectionPath} is not an object.`, connectionPath));
      continue;
    }
    problems.push(...extraKeys(connection, connectionKeys, connectionPath));
    problems.push(...checkEndpointShape(connection.from, `${connectionPath}.from`));
    problems.push(...checkEndpointShape(connection.to, `${connectionPath}.to`));
  }
  if (schemaVersion === "0.3.0" && value.samples !== undefined) {
    if (!Array.isArray(value.samples)) {
      problems.push(diagnostic("INVALID_SCHEMA", `${path}.samples is not an array.`, `${path}.samples`));
    } else {
      for (const [index, sample] of value.samples.entries()) {
        const samplePath = `${path}.samples[${index}]`;
        if (!isRecord(sample)) {
          problems.push(diagnostic("INVALID_SCHEMA", `${samplePath} is not an object.`, samplePath));
          continue;
        }
        problems.push(...extraKeys(sample, sampleKeys, samplePath));
        if (typeof sample.localNodeId !== "string" || sample.localNodeId.length === 0) {
          problems.push(diagnostic("INVALID_SCHEMA", `${samplePath}.localNodeId is missing.`, `${samplePath}.localNodeId`));
        }
        if (sample.assetId !== undefined && !isSubgraphSampleAssetId(sample.assetId)) {
          problems.push(diagnostic("INVALID_SCHEMA", `${samplePath}.assetId is not a content identity.`, `${samplePath}.assetId`));
        }
      }
    }
  }
  if (schemaVersion === "0.1.0") problems.push(...checkEndpointShape(value.output, `${path}.output`));
  return problems;
}

function rawRead(record: Record<string, unknown>): Result<RawRead> {
  const problems: ProjectDiagnostic[] = [];
  problems.push(...extraKeys(record, projectKeys, ""));
  const graphProblems = graphShapeDiagnostics(record.graph);
  problems.push(...graphProblems);
  const layout = readLayout(record.layout);
  problems.push(...layout.problems);
  const nodeNames = readNodeNames(record.nodeNames);
  problems.push(...nodeNames.problems);
  const sampleBindings = readSampleBindings(record.sampleBindings);
  problems.push(...sampleBindings.problems);
  const assets = readAssets(record.assets);
  problems.push(...assets.problems);
  const definitionLayouts = readDefinitionLayouts(record.definitionLayouts);
  problems.push(...definitionLayouts.problems);
  if (!Array.isArray(record.subgraphDefinitions)) {
    problems.push(diagnostic("INVALID_SCHEMA", "V4 project is missing subgraphDefinitions.", "subgraphDefinitions"));
  } else {
    for (const [index, definition] of record.subgraphDefinitions.entries()) {
      problems.push(...checkDefinitionShape(definition, `subgraphDefinitions[${index}]`));
    }
  }
  if (problems.length > 0) {
    const first = problems[0]!;
    return failure(first.code, first.message, first.path);
  }
  const project: V4Project = {
    format: "anae-project",
    fileVersion: 4,
    graph: record.graph as SoundGraph,
    layout: layout.layout,
    nodeNames: nodeNames.names,
    sampleBindings: sampleBindings.bindings,
    assets: assets.assets,
    subgraphDefinitions: record.subgraphDefinitions as readonly SubgraphDefinition[],
    ...(definitionLayouts.layouts === undefined || Object.keys(definitionLayouts.layouts).length === 0
      ? {}
      : { definitionLayouts: definitionLayouts.layouts }),
  };
  return { ok: true, value: { project, diagnostics: [] } };
}

/**
 * Read one approved v4 project. The strict shape check runs first, then the
 * exact-version definition rules; module-port checks run only when the caller
 * supplies the registered definitions. Missing internal sample assets are
 * reported as located warnings (the approved format keeps the file readable and
 * lets the host report the material gap when opening or rendering).
 */
export function parseV4Project(
  text: string, modules?: readonly NodeDefinition[],
): Result<ProjectReadResult> {
  const detection = detectProjectFile(text);
  if (detection.kind !== "v4") return boundaryFailure(detection);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure("INVALID_SCHEMA", "The v4 project is not valid JSON.");
  }
  if (!isRecord(value)) return failure("INVALID_SCHEMA", "The v4 project must be an object.");
  const raw = rawRead(value);
  if (!raw.ok) return raw;
  const readProject = raw.value.project;
  const readDefinitions = readProject.subgraphDefinitions;
  const allModules = modules === undefined ? undefined : modulesWithDefinitions(modules, readDefinitions);
  const diagnostics: ProjectDiagnostic[] = [];
  for (const [index, definition] of readDefinitions.entries()) {
    let validation: Result<void>;
    try {
      validation = validateSubgraphDefinition(definition, allModules, readDefinitions);
    } catch (error) {
      validation = {
        ok: false,
        error: {
          code: "INVALID_SCHEMA",
          message: `Definition ${String((definition as { id?: unknown }).id)} is malformed: ${error instanceof Error ? error.message : "unreadable"}.`,
        },
      };
    }
    if (!validation.ok) {
      return failure(validation.error.code, validation.error.message, `subgraphDefinitions[${index}]`);
    }
  }
  // Public document form: 0.1.0 definitions normalized to the unified port view
  // (id/version semantics of 0.2.0/0.3.0 preserved), with the original file
  // shape kept as in-memory provenance so a default save preserves 0.1.0.
  const definitionFormats = provenanceFromDefinitions(readDefinitions);
  const project: V4Project = {
    ...readProject,
    subgraphDefinitions: normalizeDocumentDefinitions(readDefinitions),
    ...(definitionFormats === undefined ? {} : { definitionFormats }),
  };
  const definitions = project.subgraphDefinitions;
  const document = v4ProjectToDocument(project);
  const metadata = documentMetadataDiagnostics(document);
  if (metadata.length > 0) {
    const first = metadata[0]!;
    return failure(first.code, first.message, first.path);
  }
  if (allModules !== undefined) {
    const documentProblems = subgraphDocumentDiagnostics(document, modules ?? []);
    if (documentProblems.length > 0) {
      const first = documentProblems[0]!;
      return failure(first.code, first.message, first.path);
    }
  }
  const embedded = new Set(project.assets.map((asset) => asset.assetId));
  for (const [index, definition] of definitions.entries()) {
    for (const [sampleIndex, sample] of sampleBindingsOf(definition).entries()) {
      if (sample.assetId === undefined || embedded.has(sample.assetId)) continue;
      diagnostics.push(diagnostic(
        "INVALID_SCHEMA",
        `Definition ${definition.id}@${definition.version} sample ${sample.localNodeId} references asset ${sample.assetId}, which the file does not embed. Keep the file and report the missing material when opening or rendering.`,
        `subgraphDefinitions[${index}].samples[${sampleIndex}].assetId`,
      ));
    }
  }
  return { ok: true, value: { project: clone(project), diagnostics } };
}

function sampleBindingsOf(definition: SubgraphDefinition): readonly SubgraphSampleBinding[] {
  return (definition as { samples?: readonly SubgraphSampleBinding[] }).samples ?? [];
}

/**
 * Canonical public-document form of one definition read from a v4 file.
 *
 * The approved wrapper can legitimately contain all three definition schema
 * versions:
 *   * 0.1.0 - frozen legacy shape with a top-level `output` endpoint and
 *             `inputs[]`/`outputs[]` as plain port descriptors (no `source`);
 *   * 0.2.0 - the unified port model (`inputs[].targets`, `outputs[].source`);
 *   * 0.3.0 - 0.2.0 plus definition-local `samples[]`.
 *
 * Public authoring/query functions work on the unified port view, so a read
 * normalizes 0.1.0 through `normalizeSubgraphDefinition` (the same conversion
 * the execution path already uses): the top-level `output` becomes the single
 * `outputs[0].source`, and the schemaVersion becomes 0.2.0. id, version,
 * nodes, connections, parameters and the call graph are untouched. 0.2.0 and
 * 0.3.0 definitions are already canonical and are returned unchanged.
 *
 * Saving keeps the original file shape for definitions the author did not
 * explicitly migrate: a 0.1.0 definition is written back as 0.1.0 (top-level
 * `output`, plain port descriptors) even though the runtime view is normalized.
 * Only `migrateDocumentDefinitions()` writes the canonical 0.2.0 shape for a
 * legacy definition. See the M2-R-14c proposal for the compatibility contract.
 */
export function normalizeDocumentDefinition(definition: SubgraphDefinition): SubgraphDefinition {
  if (definition.schemaVersion === "0.1.0") {
    return normalizeSubgraphDefinition(definition) as SubgraphDefinition;
  }
  return definition;
}

/** Normalize every definition of a document to the canonical public form. */
export function normalizeDocumentDefinitions(
  definitions: readonly SubgraphDefinition[],
): readonly SubgraphDefinition[] {
  return definitions.map(normalizeDocumentDefinition);
}

function normalizedDocument(document: SubgraphDocument): SubgraphDocument {
  return {
    ...document,
    subgraphDefinitions: normalizeDocumentDefinitions(document.subgraphDefinitions),
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** `${definition.id}@${definition.version}`, the definitionLayouts key syntax. */
export function definitionFormatKey(definition: { readonly id: Id; readonly version: string }): string {
  return `${definition.id}@${definition.version}`;
}

/**
 * Original-file-shape provenance for definitions the runtime had to normalize
 * (today only frozen 0.1.0 definitions). Canonical 0.2.0/0.3.0 definitions need
 * no entry because writing them back is identity.
 */
function provenanceFromDefinitions(
  definitions: readonly SubgraphDefinition[],
): SubgraphDefinitionFormats | undefined {
  const formats: Record<string, SubgraphDefinitionFormat> = {};
  for (const raw of definitions) {
    if (stableJson(normalizeDocumentDefinition(raw)) === stableJson(raw)) continue;
    formats[definitionFormatKey(raw)] = { schemaVersion: raw.schemaVersion, rawDefinition: clone(raw) };
  }
  return Object.keys(formats).length === 0 ? undefined : formats;
}

/**
 * Presentation-only edits can be merged back into the preserved file shape.
 * The result is accepted only when its normalized runtime view is identical to
 * the edited runtime definition; structural changes therefore fall back to the
 * canonical shape (and the version lock requires a new version anyway).
 */
function patchPreservedDefinition(
  raw: SubgraphDefinition, runtime: SubgraphDefinition,
): SubgraphDefinition | null {
  if (raw.id !== runtime.id || raw.version !== runtime.version) return null;
  const draft = clone(raw) as unknown as Record<string, unknown>;
  draft.description = runtime.description;
  if (raw.schemaVersion !== "0.1.0") {
    for (const direction of ["inputs", "outputs"] as const) {
      const rawPorts = (draft[direction] as Record<string, unknown>[] | undefined) ?? [];
      const runtimePorts = ((runtime as unknown as Record<string, unknown>)[direction] as {
        id: Id; displayName?: string; description?: string;
      }[]) ?? [];
      draft[direction] = rawPorts.map((port) => {
        const match = runtimePorts.find((candidate) => candidate.id === port.id);
        if (match === undefined) return port;
        const updated = { ...port };
        if (match.displayName === undefined) delete updated.displayName;
        else updated.displayName = match.displayName;
        if (match.description === undefined) delete updated.description;
        else updated.description = match.description;
        return updated;
      });
    }
  }
  const candidate = draft as unknown as SubgraphDefinition;
  return stableJson(normalizeDocumentDefinition(candidate)) === stableJson(runtime) ? candidate : null;
}

/**
 * Definitions as they should be written: the preserved original shape for an
 * unmodified/only-presentation-edited legacy definition, the canonical shape
 * otherwise. Never includes runtime-only fields.
 */
export function preservedDefinitions(document: SubgraphDocument): readonly SubgraphDefinition[] {
  const formats = document.definitionFormats ?? {};
  return document.subgraphDefinitions.map((runtime) => {
    const format = formats[definitionFormatKey(runtime)];
    if (format === undefined) return normalizeDocumentDefinition(runtime);
    const raw = clone(format.rawDefinition);
    if (stableJson(normalizeDocumentDefinition(raw)) === stableJson(runtime)) return raw;
    const patched = patchPreservedDefinition(raw, runtime);
    return patched ?? normalizeDocumentDefinition(runtime);
  });
}

/**
 * Explicit migration: drop the in-memory provenance and write every definition
 * in the canonical public port view (0.1.0 -> 0.2.0). This is the only public
 * way a legacy definition leaves its original file shape.
 */
export function migrateDocumentDefinitions(document: SubgraphDocument): SubgraphDocument {
  const { definitionFormats: _discarded, ...rest } = document;
  return {
    ...rest,
    subgraphDefinitions: normalizeDocumentDefinitions(document.subgraphDefinitions),
  };
}

/**
 * The authored part of a v4 project, with a normalized runtime definition view
 * plus the original-shape provenance needed to write the file back unchanged.
 */
export function v4ProjectToDocument(project: V4Project): SubgraphDocument {
  const definitionLayouts = project.definitionLayouts;
  const formats = project.definitionFormats ?? provenanceFromDefinitions(project.subgraphDefinitions);
  return {
    graph: clone(project.graph),
    subgraphDefinitions: clone(normalizeDocumentDefinitions(project.subgraphDefinitions)),
    assets: clone(project.assets),
    layout: clone(project.layout),
    nodeNames: clone(project.nodeNames),
    sampleBindings: clone(project.sampleBindings),
    ...(formats === undefined ? {} : { definitionFormats: clone(formats) }),
    ...(definitionLayouts === undefined || Object.keys(definitionLayouts).length === 0
      ? {}
      : { definitionLayouts: clone(definitionLayouts) }),
  };
}

function metadataOf(document: SubgraphDocument): SubgraphProjectMetadata {
  return {
    layout: clone(document.layout ?? {}),
    nodeNames: clone(document.nodeNames ?? {}),
    sampleBindings: clone(document.sampleBindings ?? {}),
  };
}

/**
 * Assemble the wrapper value for a file. Definitions keep the approved file
 * shape (legacy 0.1.0 preserved, current versions unchanged); the in-memory
 * `definitionFormats` provenance is intentionally not part of the wrapper.
 */
export function documentToV4Project(document: SubgraphDocument): V4Project {
  const definitionLayouts = document.definitionLayouts;
  return {
    format: "anae-project",
    fileVersion: 4,
    graph: clone(document.graph),
    ...metadataOf(document),
    assets: clone(document.assets ?? []),
    subgraphDefinitions: clone(preservedDefinitions(document)),
    ...(definitionLayouts === undefined || Object.keys(definitionLayouts).length === 0
      ? {}
      : { definitionLayouts: clone(definitionLayouts) }),
  };
}

/**
 * Serialize one authored document as the approved v4 wrapper. Saving is
 * strict: internal sample material must be embedded (otherwise a later reader
 * would silently lose the sound), and every metadata reference must resolve.
 * By default unmodified legacy definitions keep their original schemaVersion
 * and file shape so already-published readers can still open the file; call
 * migrateDocumentDefinitions() first for an explicit migration.
 */
export function serializeV4Project(
  document: SubgraphDocument, modules?: readonly NodeDefinition[],
): Result<string> {
  const canonical = normalizedDocument(document);
  const project = documentToV4Project(canonical);
  const layoutProblems = readDefinitionLayouts(document.definitionLayouts).problems;
  if (layoutProblems.length > 0) {
    const first = layoutProblems[0]!;
    return failure(first.code, first.message, first.path);
  }
  // The written definitions must be a legal approved file shape (0.1.0 included).
  for (const [index, definition] of project.subgraphDefinitions.entries()) {
    const shapeProblems = checkDefinitionShape(definition, `subgraphDefinitions[${index}]`);
    if (shapeProblems.length > 0) {
      const first = shapeProblems[0]!;
      return failure(first.code, first.message, first.path);
    }
  }
  if (modules !== undefined) {
    const validation = validateSubgraphDocument(canonical, modules, { requireEmbeddedAssets: true });
    if (!validation.ok) return validation;
  } else {
    const graphProblems = graphShapeDiagnostics(canonical.graph);
    if (graphProblems.length > 0) {
      const first = graphProblems[0]!;
      return failure(first.code, first.message, first.path);
    }
    for (const [index, definition] of canonical.subgraphDefinitions.entries()) {
      const shapeProblems = checkDefinitionShape(definition, `subgraphDefinitions[${index}]`);
      if (shapeProblems.length > 0) {
        const first = shapeProblems[0]!;
        return failure(first.code, first.message, first.path);
      }
      let validation: Result<void>;
      try {
        validation = validateSubgraphDefinition(definition, undefined, canonical.subgraphDefinitions);
      } catch (error) {
        validation = {
          ok: false,
          error: {
            code: "INVALID_SCHEMA",
            message: `Definition ${String((definition as { id?: unknown }).id)} is malformed: ${error instanceof Error ? error.message : "unreadable"}.`,
          },
        };
      }
      if (!validation.ok) {
        return failure(validation.error.code, validation.error.message, `subgraphDefinitions[${index}]`);
      }
    }
    const metadata = documentMetadataDiagnostics(canonical);
    if (metadata.length > 0) {
      const first = metadata[0]!;
      return failure(first.code, first.message, first.path);
    }
    const embedded = new Set(project.assets.map((asset) => asset.assetId));
    for (const [index, definition] of canonical.subgraphDefinitions.entries()) {
      for (const [sampleIndex, sample] of sampleBindingsOf(definition).entries()) {
        if (sample.assetId === undefined || embedded.has(sample.assetId)) continue;
        return failure(
          "INVALID_SCHEMA",
          `Definition ${definition.id}@${definition.version} sample ${sample.localNodeId} needs embedded asset ${sample.assetId}; saving without it would drop the material.`,
          `subgraphDefinitions[${index}].samples[${sampleIndex}].assetId`,
        );
      }
    }
  }
  return { ok: true, value: JSON.stringify(project, null, 2) };
}

/** Every definition-local sample slot the file must be able to resolve. */
export function projectSampleClosure(project: V4Project): readonly {
  readonly assetId: Id;
  readonly definitionId: Id;
  readonly definitionVersion: string;
  readonly localNodeId: Id;
}[] {
  const entries: { assetId: Id; definitionId: Id; definitionVersion: string; localNodeId: Id }[] = [];
  const seen = new Set<string>();
  for (const definition of project.subgraphDefinitions) {
    for (const sample of sampleBindingsOf(definition)) {
      if (sample.assetId === undefined) continue;
      const key = `${sample.assetId}\u0000${definition.id}@${definition.version}\u0000${sample.localNodeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        assetId: sample.assetId,
        definitionId: definition.id,
        definitionVersion: definition.version,
        localNodeId: sample.localNodeId,
      });
    }
  }
  return entries;
}

export interface V4AssetDecodeOptions {
  readonly startHandle?: number;
  /** Host decoder for containers other than PCM16 WAV. */
  readonly decode?: (asset: V4ProjectAsset, bytes: Uint8Array) => Result<Omit<ResolvedSampleAsset, "assetId" | "handle" | "name">>;
}

export interface V4DecodedAssets {
  /** Declared file alias -> resolved asset (content identity, session handle). */
  readonly byDeclaredId: ReadonlyMap<Id, ResolvedSampleAsset>;
  /** Content identity -> resolved asset, deduplicated by handle. */
  readonly byContentId: ReadonlyMap<Id, ResolvedSampleAsset>;
  readonly assets: readonly ResolvedSampleAsset[];
}

/**
 * Decode the embedded material of one v4 project into numeric session handles.
 * PCM16 WAV is decoded here; any other container must be provided through
 * `options.decode` (see the proposal's sample boundary).
 */
export function resolveV4ProjectAssets(
  project: V4Project, options: V4AssetDecodeOptions = {},
): Result<V4DecodedAssets> {
  const byDeclaredId = new Map<Id, ResolvedSampleAsset>();
  const byContentId = new Map<Id, ResolvedSampleAsset>();
  const assets: ResolvedSampleAsset[] = [];
  let nextHandle = options.startHandle ?? 1;
  for (const [index, asset] of project.assets.entries()) {
    const path = `assets[${index}]`;
    const bytes = decodeBase64(asset.bytes);
    if (!bytes.ok) return failure(bytes.error.code, bytes.error.message, `${path}.bytes`);
    const isWav = asset.mimeType === "audio/wav" || asset.mimeType === "audio/x-wav";
    let decoded: Result<Omit<ResolvedSampleAsset, "assetId" | "handle" | "name">>;
    if (options.decode !== undefined) {
      decoded = options.decode(asset, bytes.value);
    } else if (isWav) {
      const wav = decodePcm16Wav(bytes.value);
      if (!wav.ok) return failure(wav.error.code, `${asset.name}: ${wav.error.message}`, `${path}.bytes`);
      decoded = {
        ok: true,
        value: {
          sampleRate: wav.value.sampleRate,
          durationSeconds: wav.value.durationSeconds,
          channels: wav.value.channels,
        },
      };
    } else {
      return failure(
        "UNSUPPORTED_CAPABILITY",
        `Asset ${asset.assetId} (${asset.mimeType}) is not PCM16 WAV; the public decoder needs the host to decode it and pass the result through options.decode.`,
        `${path}.mimeType`,
      );
    }
    if (!decoded.ok) return decoded;
    const existing = byContentId.get(asset.assetId);
    const resolved: ResolvedSampleAsset = existing ?? {
      assetId: asset.assetId,
      handle: nextHandle++,
      name: asset.name,
      sampleRate: decoded.value.sampleRate,
      durationSeconds: decoded.value.durationSeconds,
      channels: decoded.value.channels,
    };
    byDeclaredId.set(asset.assetId, resolved);
    if (existing === undefined) {
      byContentId.set(asset.assetId, resolved);
      assets.push(resolved);
    }
  }
  return { ok: true, value: { byDeclaredId, byContentId, assets } };
}

/**
 * Mirror the approved editor resolution rules for one v4 project:
 * 1. look up the file declaration alias in this file's verified bytes, then
 * 2. look up the content identity, and
 * 3. register each selected material once by content identity.
 * The session cache is never consulted; a missing asset gives the same result
 * in a cold and in a warm session.
 */
export function resolveV4ProjectSamples(
  project: V4Project,
  resolvedAssets: ReadonlyMap<Id, ResolvedSampleAsset>,
): ProjectSampleUsage {
  const byContentId = new Map<Id, ResolvedSampleAsset>();
  for (const asset of resolvedAssets.values()) byContentId.set(asset.assetId, asset);
  const resolveAsset = (declaredId: Id): ResolvedSampleAsset | undefined => (
    resolvedAssets.get(declaredId) ?? byContentId.get(declaredId)
  );
  const bindings = new Map<Id, ResolvedSampleAsset>();
  const resolvedBindings: Record<Id, V4SampleBinding> = {};
  let missingBinding: string | undefined;
  const nodes = project.graph.nodes.map((node) => {
    if (node.moduleId !== "anae.sample-player") return node;
    const binding = project.sampleBindings[node.id];
    if (binding === undefined) return node;
    const asset = resolveAsset(binding.assetId);
    if (asset === undefined) {
      missingBinding = `${node.id} references missing asset ${binding.assetId}`;
      return node;
    }
    resolvedBindings[node.id] = {
      assetId: asset.assetId,
      name: binding.name.length > 0 ? binding.name : asset.name,
      sampleRate: asset.sampleRate,
      durationSeconds: asset.durationSeconds,
      channels: asset.channels.length,
    };
    bindings.set(node.id, asset);
    return { ...node, parameters: { ...node.parameters, sampleId: asset.handle } };
  });
  const assetsBySlotReference = new Map<Id, ResolvedSampleAsset>();
  const definitionSampleAssets = new Map<Id, ResolvedSampleAsset>();
  const sampleHandles = new Map<string, number>();
  const missingInternalSamples: Id[] = [];
  const remappedDefinitions = project.subgraphDefinitions.map((definition) => {
    const samples = sampleBindingsOf(definition);
    if (samples.length === 0) return definition;
    const remapped: SubgraphSampleBinding[] = [];
    let changed = false;
    for (const sample of samples) {
      if (sample.assetId === undefined) {
        remapped.push(sample);
        continue;
      }
      const asset = resolveAsset(sample.assetId);
      if (asset === undefined) {
        if (!missingInternalSamples.includes(sample.assetId)) missingInternalSamples.push(sample.assetId);
        remapped.push(sample);
        continue;
      }
      assetsBySlotReference.set(sample.assetId, asset);
      definitionSampleAssets.set(asset.assetId, asset);
      const key = `${definition.id}@${definition.version}\u0000${sample.localNodeId}`;
      sampleHandles.set(key, asset.handle);
      if (asset.assetId === sample.assetId) {
        remapped.push(sample);
      } else {
        changed = true;
        remapped.push({ ...sample, assetId: asset.assetId });
      }
    }
    if (!changed) return definition;
    return { ...definition, samples: remapped } as SubgraphDefinition;
  });
  void assetsBySlotReference;
  return {
    nodes,
    bindings,
    resolvedBindings,
    remappedDefinitions,
    definitionSampleAssets,
    sampleHandles,
    ...(missingBinding === undefined ? {} : { missingBinding }),
    missingInternalSamples,
  };
}


/** Facts for one definition in a v4 project (thin wrapper for consumers). */
export function projectDefinitionFacts(project: V4Project): readonly ReturnType<typeof definitionFactsOf>[] {
  return project.subgraphDefinitions.map(definitionFactsOf);
}