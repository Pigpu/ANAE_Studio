import type {
  ChannelPolicy, Envelope, Id, NodeDefinition, NodeInstance, ParameterDefinition,
  PortDefinition, Result, SoundGraph,
} from "../../../packages/contracts/src/index.ts";
import {
  expandSubgraphs, isSubgraphModuleId, isSubgraphSampleAssetId, normalizeSubgraphDefinition,
  subgraphSampleBindings, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphDefinitionV1, type SubgraphDefinitionV2, type SubgraphDefinitionV3,
  type SubgraphInputPort, type SubgraphOutputPort, type SubgraphSampleBinding,
} from "../../../packages/soundgraph/src/index.ts";

export const candidateFormat = 'anae-subgraph-candidate';
export const candidateFileVersion = 3;

export interface CandidateLayoutPoint {
  readonly x: number;
  readonly y: number;
}

export interface CandidateProject {
  readonly format: typeof candidateFormat;
  readonly fileVersion: typeof candidateFileVersion;
  /** Editable host graph; subgraph calls are still present. */
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly subgraphDefinitions: readonly SubgraphDefinition[];
}

export interface ParsedCandidateProject {
  readonly source: CandidateProject;
  readonly graph: SoundGraph;
  readonly layout: Readonly<Record<Id, CandidateLayoutPoint>>;
  readonly definitions: readonly SubgraphDefinition[];
}

function failure(code: "INVALID_SCHEMA" | "INVALID_GRAPH" | "UNKNOWN_MODULE", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** `nodes[0].output` style path so a failure names the exact field. */
export function atPath(prefix: string, suffix: string): string {
  return prefix.length === 0 ? suffix : `${prefix}.${suffix}`;
}

const nodePortKinds = ["audio", "control", "event"] as const;
const channelPolicies = ["mono", "stereo", "input"] as const;
const parameterUnits = ["Hz", "s", "dB", "linear", "ratio", "semitone", "unitless"] as const;
const targetKinds = ["parameter", "envelope-start"] as const;

function isEndpoint(value: unknown): boolean {
  return isRecord(value) && typeof value.nodeId === 'string' && value.nodeId.length > 0
    && typeof value.portId === 'string' && value.portId.length > 0;
}

function validateEndpoint(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.nodeId)) return `${path}.nodeId is missing`;
  if (!isNonEmptyString(value.portId)) return `${path}.portId is missing`;
  return null;
}

function validatePort(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  if (typeof value.kind !== 'string' || !(nodePortKinds as readonly string[]).includes(value.kind)) {
    return `${path}.kind is invalid`;
  }
  return null;
}

function validateNode(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  if (!isNonEmptyString(value.moduleId)) return `${path}.moduleId is missing`;
  if (!isNonEmptyString(value.moduleVersion)) return `${path}.moduleVersion is missing`;
  if (value.layerId !== undefined && typeof value.layerId !== 'string') return `${path}.layerId is invalid`;
  if (!isRecord(value.parameters)) return `${path}.parameters are missing`;
  for (const [key, parameter] of Object.entries(value.parameters)) {
    if (!isFiniteNumber(parameter)) return `${path}.parameters.${key} is not a finite number`;
  }
  if (value.envelopes !== undefined) {
    if (!isRecord(value.envelopes)) return `${path}.envelopes are invalid`;
    for (const [key, points] of Object.entries(value.envelopes)) {
      if (!Array.isArray(points) || points.length === 0) return `${path}.envelopes.${key} is empty`;
      for (const point of points) {
        if (!isRecord(point) || !isFiniteNumber(point.timeSeconds) || point.timeSeconds < 0 || !isFiniteNumber(point.value)) {
          return `${path}.envelopes.${key} has an invalid point`;
        }
      }
    }
  }
  if (value.locked !== undefined && typeof value.locked !== 'boolean') return `${path}.locked is invalid`;
  return null;
}

function validateConnection(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  const from = validateEndpoint(value.from, `${path}.from`);
  if (from !== null) return from;
  return validateEndpoint(value.to, `${path}.to`);
}

function validateTarget(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.nodeId)) return `${path}.nodeId is missing`;
  if (!isNonEmptyString(value.parameterId)) return `${path}.parameterId is missing`;
  if (value.kind !== undefined && (typeof value.kind !== 'string' || !(targetKinds as readonly string[]).includes(value.kind))) {
    return `${path}.kind is invalid`;
  }
  if (value.scale !== undefined && !isFiniteNumber(value.scale)) return `${path}.scale is not a finite number`;
  if (value.offset !== undefined && !isFiniteNumber(value.offset)) return `${path}.offset is not a finite number`;
  return null;
}

function validateParameter(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  if (value.description !== undefined && typeof value.description !== 'string') return `${path}.description is invalid`;
  if (value.unit !== undefined && (typeof value.unit !== 'string' || !(parameterUnits as readonly string[]).includes(value.unit))) {
    return `${path}.unit is invalid`;
  }
  if (!isFiniteNumber(value.minimum)) return `${path}.minimum is not a finite number`;
  if (!isFiniteNumber(value.maximum)) return `${path}.maximum is not a finite number`;
  if (value.minimum > value.maximum) return `${path}.minimum is greater than maximum`;
  if (!isFiniteNumber(value.default)) return `${path}.default is not a finite number`;
  if (value.default < value.minimum || value.default > value.maximum) return `${path}.default is outside its range`;
  if (value.automatable !== undefined && typeof value.automatable !== 'boolean') return `${path}.automatable is invalid`;
  if (!Array.isArray(value.targets)) return `${path}.targets are missing`;
  for (let index = 0; index < value.targets.length; index += 1) {
    const error = validateTarget(value.targets[index], `${path}.targets[${index}]`);
    if (error !== null) return error;
  }
  return null;
}

function normalizeNode(value: Record<string, unknown>): NodeInstance {
  const node: NodeInstance = {
    id: value.id as string,
    moduleId: value.moduleId as string,
    moduleVersion: value.moduleVersion as string,
    ...(typeof value.layerId === 'string' ? { layerId: value.layerId } : {}),
    parameters: { ...(value.parameters as Record<Id, number>) },
    ...(isRecord(value.envelopes)
      ? {
        envelopes: Object.fromEntries(Object.entries(value.envelopes).map(([key, points]) => [
          key,
          (points as readonly { timeSeconds: number; value: number }[])
            .map(point => ({ timeSeconds: point.timeSeconds, value: point.value })) as unknown as Envelope,
        ])),
      }
      : {}),
    ...(typeof value.locked === 'boolean' ? { locked: value.locked } : {}),
  };
  return node;
}

function normalizeParameter(value: Record<string, unknown>): SubgraphDefinition["parameters"][number] {
  return {
    id: value.id as string,
    description: typeof value.description === 'string' ? value.description : '',
    unit: (typeof value.unit === 'string' ? value.unit : 'unitless') as ParameterDefinition["unit"],
    minimum: value.minimum as number,
    maximum: value.maximum as number,
    default: value.default as number,
    automatable: typeof value.automatable === 'boolean' ? value.automatable : true,
    targets: (value.targets as readonly Record<string, unknown>[]).map(target => ({
      nodeId: target.nodeId as string,
      parameterId: target.parameterId as string,
      ...(target.kind === undefined ? {} : { kind: target.kind as 'parameter' | 'envelope-start' }),
      ...(target.scale === undefined ? {} : { scale: target.scale as number }),
      ...(target.offset === undefined ? {} : { offset: target.offset as number }),
    })),
  };
}

/**
 * The legacy reader branch keeps the original 0.1.0 rules and diagnostics.
 * Every rejection names the failing path, and nothing throws on `null`, arrays
 * or wrong element types.
 */
export function parseDefinitionValue(
  value: unknown, prefix = "",
): Result<SubgraphDefinition> {
  if (!isRecord(value)) return failure('INVALID_SCHEMA', `${prefix.length === 0 ? 'Subgraph definition' : prefix} is not an object`);
  if (value.schemaVersion === '0.3.0') return parsePortDefinitionValue(value, prefix, '0.3.0');
  if (value.schemaVersion === '0.2.0') {
    if (value.samples !== undefined) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, 'samples')} requires schemaVersion 0.3.0`);
    }
    return parsePortDefinitionValue(value, prefix, '0.2.0');
  }
  if (value.schemaVersion !== '0.1.0') {
    return failure('INVALID_SCHEMA', `${atPath(prefix, 'schemaVersion')} must be 0.1.0, 0.2.0 or 0.3.0`);
  }
  return parseLegacyDefinitionValue(value, prefix);
}

function parseLegacyDefinitionValue(
  value: Record<string, unknown>, prefix = "",
): Result<SubgraphDefinition> {
  if (value.samples !== undefined) {
    return failure('INVALID_SCHEMA', `${atPath(prefix, 'samples')} requires schemaVersion 0.3.0`);
  }
  if (!isNonEmptyString(value.id)) return failure('INVALID_SCHEMA', `${atPath(prefix, 'id')} is missing`);
  if (!isNonEmptyString(value.version)) return failure('INVALID_SCHEMA', `${atPath(prefix, 'version')} is missing`);
  if (value.description !== undefined && typeof value.description !== 'string') {
    return failure('INVALID_SCHEMA', `${atPath(prefix, 'description')} is invalid`);
  }
  for (const field of ['inputs', 'outputs', 'parameters', 'nodes', 'connections'] as const) {
    if (!Array.isArray(value[field])) return failure('INVALID_SCHEMA', `${atPath(prefix, field)} is missing`);
  }

  const inputs = value.inputs as unknown[];
  for (let index = 0; index < inputs.length; index += 1) {
    const error = validatePort(inputs[index], `${atPath(prefix, 'inputs')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const outputs = value.outputs as unknown[];
  for (let index = 0; index < outputs.length; index += 1) {
    const error = validatePort(outputs[index], `${atPath(prefix, 'outputs')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawParameters = value.parameters as unknown[];
  for (let index = 0; index < rawParameters.length; index += 1) {
    const error = validateParameter(rawParameters[index], `${atPath(prefix, 'parameters')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawNodes = value.nodes as unknown[];
  for (let index = 0; index < rawNodes.length; index += 1) {
    const error = validateNode(rawNodes[index], `${atPath(prefix, 'nodes')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawConnections = value.connections as unknown[];
  for (let index = 0; index < rawConnections.length; index += 1) {
    const error = validateConnection(rawConnections[index], `${atPath(prefix, 'connections')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const outputError = validateEndpoint(value.output, atPath(prefix, 'output'));
  if (outputError !== null) return failure('INVALID_SCHEMA', outputError);

  const definition: SubgraphDefinitionV1 = {
    schemaVersion: '0.1.0',
    id: value.id,
    version: value.version,
    description: typeof value.description === 'string' ? value.description : '',
    inputs: (inputs as Record<string, unknown>[]).map(port => ({ id: port.id as string, kind: port.kind as PortDefinition["kind"] })),
    outputs: (outputs as Record<string, unknown>[]).map(port => ({ id: port.id as string, kind: port.kind as PortDefinition["kind"] })),
    parameters: (rawParameters as Record<string, unknown>[]).map(normalizeParameter),
    nodes: (rawNodes as Record<string, unknown>[]).map(normalizeNode),
    connections: (rawConnections as Record<string, unknown>[]).map(connection => ({
      id: connection.id as string,
      from: {
        nodeId: (connection.from as Record<string, unknown>).nodeId as string,
        portId: (connection.from as Record<string, unknown>).portId as string,
      },
      to: {
        nodeId: (connection.to as Record<string, unknown>).nodeId as string,
        portId: (connection.to as Record<string, unknown>).portId as string,
      },
    })),
    output: {
      nodeId: (value.output as Record<string, unknown>).nodeId as string,
      portId: (value.output as Record<string, unknown>).portId as string,
    },
  };

  const nodeIds = new Set<string>();
  for (let index = 0; index < definition.nodes.length; index += 1) {
    const node = definition.nodes[index]!;
    if (nodeIds.has(node.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `nodes[${index}]`)}.id '${node.id}' is duplicated`);
    }
    nodeIds.add(node.id);
  }
  const connectionIds = new Set<string>();
  for (let index = 0; index < definition.connections.length; index += 1) {
    const connection = definition.connections[index]!;
    if (connectionIds.has(connection.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `connections[${index}]`)}.id '${connection.id}' is duplicated`);
    }
    connectionIds.add(connection.id);
    for (const side of ['from', 'to'] as const) {
      if (!nodeIds.has(connection[side].nodeId)) {
        return failure(
          'INVALID_SCHEMA',
          `${atPath(prefix, `connections[${index}].${side}.nodeId`)} '${connection[side].nodeId}' does not reference a node`,
        );
      }
    }
  }
  if (!nodeIds.has(definition.output.nodeId)) {
    return failure('INVALID_SCHEMA', `${atPath(prefix, 'output.nodeId')} '${definition.output.nodeId}' does not reference a node`);
  }

  const parameterIds = new Set<string>();
  for (let index = 0; index < definition.parameters.length; index += 1) {
    const parameter = definition.parameters[index]!;
    if (parameterIds.has(parameter.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `parameters[${index}]`)}.id '${parameter.id}' is duplicated`);
    }
    parameterIds.add(parameter.id);
    for (let targetIndex = 0; targetIndex < parameter.targets.length; targetIndex += 1) {
      const target = parameter.targets[targetIndex]!;
      const targetPath = atPath(prefix, `parameters[${index}].targets[${targetIndex}]`);
      if (!nodeIds.has(target.nodeId)) {
        return failure('INVALID_SCHEMA', `${targetPath}.nodeId '${target.nodeId}' does not reference a node`);
      }
    }
  }
  return { ok: true, value: definition };
}

function optionalText(value: Record<string, unknown>, field: string, path: string): string | null {
  if (value[field] !== undefined && typeof value[field] !== 'string') return `${path}.${field} is invalid`;
  return null;
}

function channelPolicyError(value: Record<string, unknown>, path: string): string | null {
  if (value.channels === undefined) return null;
  if (typeof value.channels !== 'string' || !(channelPolicies as readonly string[]).includes(value.channels)) {
    return `${path}.channels is invalid`;
  }
  if (value.kind !== 'audio') return `${path}.channels is only valid on audio ports`;
  return null;
}

function validateInputPort(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  if (typeof value.kind !== 'string' || !(nodePortKinds as readonly string[]).includes(value.kind)) {
    return `${path}.kind is invalid`;
  }
  const text = optionalText(value, 'displayName', path) ?? optionalText(value, 'description', path);
  if (text !== null) return text;
  if (value.required !== undefined && typeof value.required !== 'boolean') return `${path}.required is invalid`;
  const channel = channelPolicyError(value, path);
  if (channel !== null) return channel;
  if (!Array.isArray(value.targets) || value.targets.length === 0) return `${path}.targets is missing`;
  for (let index = 0; index < value.targets.length; index += 1) {
    const error = validateEndpoint(value.targets[index], `${path}.targets[${index}]`);
    if (error !== null) return error;
  }
  return null;
}

function validateOutputPort(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} is not an object`;
  if (!isNonEmptyString(value.id)) return `${path}.id is missing`;
  if (typeof value.kind !== 'string' || !(nodePortKinds as readonly string[]).includes(value.kind)) {
    return `${path}.kind is invalid`;
  }
  const text = optionalText(value, 'displayName', path) ?? optionalText(value, 'description', path);
  if (text !== null) return text;
  const channel = channelPolicyError(value, path);
  if (channel !== null) return channel;
  return validateEndpoint(value.source, `${path}.source`);
}

function normalizeConnection(value: Record<string, unknown>): {
  id: string;
  from: { nodeId: string; portId: string };
  to: { nodeId: string; portId: string };
} {
  const from = value.from as Record<string, unknown>;
  const to = value.to as Record<string, unknown>;
  return {
    id: value.id as string,
    from: { nodeId: from.nodeId as string, portId: from.portId as string },
    to: { nodeId: to.nodeId as string, portId: to.portId as string },
  };
}

/**
 * M2-R-13 reader for the internal sample slots of a 0.3.0 definition. Structural
 * checks and local references are reported here with the definition path; the
 * shared definition validator re-checks the same rules when the project is
 * expanded or a definition is used programmatically.
 */
function parseSampleBindings(
  value: Record<string, unknown>, prefix: string, nodeIds: ReadonlySet<string>,
): Result<readonly SubgraphSampleBinding[] | undefined> {
  const samplePlayerIds = new Set<string>();
  for (const node of (value.nodes as Record<string, unknown>[])) {
    if (node.moduleId === 'anae.sample-player') samplePlayerIds.add(node.id as string);
  }
  if (value.samples === undefined) {
    if (samplePlayerIds.size > 0) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, 'samples')} is missing; every anae.sample-player node needs a samples entry`);
    }
    return { ok: true, value: undefined };
  }
  if (!Array.isArray(value.samples)) return failure('INVALID_SCHEMA', `${atPath(prefix, 'samples')} is not an array`);
  const bindings: SubgraphSampleBinding[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.samples.length; index += 1) {
    const raw = value.samples[index];
    const path = `${atPath(prefix, 'samples')}[${index}]`;
    if (!isRecord(raw)) return failure('INVALID_SCHEMA', `${path} is not an object`);
    if (!isNonEmptyString(raw.localNodeId)) return failure('INVALID_SCHEMA', `${path}.localNodeId is missing`);
    if (raw.assetId !== undefined && !isSubgraphSampleAssetId(raw.assetId)) {
      return failure('INVALID_SCHEMA', `${path}.assetId is not a content identity`);
    }
    if (raw.name !== undefined && typeof raw.name !== 'string') return failure('INVALID_SCHEMA', `${path}.name is invalid`);
    if (seen.has(raw.localNodeId)) {
      return failure('INVALID_SCHEMA', `${path}.localNodeId '${raw.localNodeId}' is duplicated`);
    }
    seen.add(raw.localNodeId);
    if (!nodeIds.has(raw.localNodeId)) {
      return failure('INVALID_SCHEMA', `${path}.localNodeId '${raw.localNodeId}' does not reference a node`);
    }
    if (!samplePlayerIds.has(raw.localNodeId)) {
      return failure('INVALID_SCHEMA', `${path}.localNodeId '${raw.localNodeId}' is not an anae.sample-player node`);
    }
    bindings.push({
      localNodeId: raw.localNodeId,
      ...(raw.assetId === undefined ? {} : { assetId: raw.assetId }),
      ...(raw.name === undefined ? {} : { name: raw.name }),
    });
  }
  for (const id of samplePlayerIds) {
    if (!seen.has(id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, 'samples')} has no entry for sample-player node '${id}'`);
    }
  }
  return { ok: true, value: bindings };
}

/**
 * M2-R-07 reader for the unified 0.2.0 definition: any number of Audio,
 * Control and Event inputs and outputs, stable port IDs, explicit internal
 * target/source mappings and optional display names. Display names are
 * metadata only, so renaming one leaves every saved connection valid.
 *
 * M2-R-13 adds the 0.3.0 branch: same port model plus optional internal sample
 * slots (`samples`). The definition version is never rewritten on save.
 */
function parsePortDefinitionValue(
  value: Record<string, unknown>, prefix = '', schemaVersion: '0.2.0' | '0.3.0' = '0.2.0',
): Result<SubgraphDefinition> {
  if (!isNonEmptyString(value.id)) return failure('INVALID_SCHEMA', `${atPath(prefix, 'id')} is missing`);
  if (!isNonEmptyString(value.version)) return failure('INVALID_SCHEMA', `${atPath(prefix, 'version')} is missing`);
  if (value.description !== undefined && typeof value.description !== 'string') {
    return failure('INVALID_SCHEMA', `${atPath(prefix, 'description')} is invalid`);
  }
  for (const field of ['inputs', 'outputs', 'parameters', 'nodes', 'connections'] as const) {
    if (!Array.isArray(value[field])) return failure('INVALID_SCHEMA', `${atPath(prefix, field)} is missing`);
  }

  const rawInputs = value.inputs as unknown[];
  for (let index = 0; index < rawInputs.length; index += 1) {
    const error = validateInputPort(rawInputs[index], `${atPath(prefix, 'inputs')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawOutputs = value.outputs as unknown[];
  for (let index = 0; index < rawOutputs.length; index += 1) {
    const error = validateOutputPort(rawOutputs[index], `${atPath(prefix, 'outputs')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawParameters = value.parameters as unknown[];
  for (let index = 0; index < rawParameters.length; index += 1) {
    const error = validateParameter(rawParameters[index], `${atPath(prefix, 'parameters')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawNodes = value.nodes as unknown[];
  for (let index = 0; index < rawNodes.length; index += 1) {
    const error = validateNode(rawNodes[index], `${atPath(prefix, 'nodes')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }
  const rawConnections = value.connections as unknown[];
  for (let index = 0; index < rawConnections.length; index += 1) {
    const error = validateConnection(rawConnections[index], `${atPath(prefix, 'connections')}[${index}]`);
    if (error !== null) return failure('INVALID_SCHEMA', error);
  }

  const inputs: SubgraphInputPort[] = (rawInputs as Record<string, unknown>[]).map(port => ({
    id: port.id as string,
    kind: port.kind as PortDefinition['kind'],
    ...(typeof port.displayName === 'string' ? { displayName: port.displayName } : {}),
    ...(typeof port.description === 'string' ? { description: port.description } : {}),
    ...(typeof port.required === 'boolean' ? { required: port.required } : {}),
    ...(typeof port.channels === 'string' ? { channels: port.channels as ChannelPolicy } : {}),
    targets: (port.targets as Record<string, unknown>[]).map(target => ({
      nodeId: target.nodeId as string,
      portId: target.portId as string,
    })),
  }));
  const outputs: SubgraphOutputPort[] = (rawOutputs as Record<string, unknown>[]).map(port => ({
    id: port.id as string,
    kind: port.kind as PortDefinition['kind'],
    ...(typeof port.displayName === 'string' ? { displayName: port.displayName } : {}),
    ...(typeof port.description === 'string' ? { description: port.description } : {}),
    ...(typeof port.channels === 'string' ? { channels: port.channels as ChannelPolicy } : {}),
    source: {
      nodeId: (port.source as Record<string, unknown>).nodeId as string,
      portId: (port.source as Record<string, unknown>).portId as string,
    },
  }));

  const definition: SubgraphDefinitionV2 = {
    schemaVersion: '0.2.0',
    id: value.id,
    version: value.version,
    description: typeof value.description === 'string' ? value.description : '',
    inputs,
    outputs,
    parameters: (rawParameters as Record<string, unknown>[]).map(normalizeParameter),
    nodes: (rawNodes as Record<string, unknown>[]).map(normalizeNode),
    connections: (rawConnections as Record<string, unknown>[]).map(normalizeConnection),
  };

  const nodeIds = new Set<string>();
  for (let index = 0; index < definition.nodes.length; index += 1) {
    const node = definition.nodes[index]!;
    if (nodeIds.has(node.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `nodes[${index}]`)}.id '${node.id}' is duplicated`);
    }
    nodeIds.add(node.id);
  }
  const portIds = new Set<string>();
  for (const [index, port] of definition.inputs.entries()) {
    if (portIds.has(port.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `inputs[${index}]`)}.id '${port.id}' is duplicated`);
    }
    portIds.add(port.id);
    for (let targetIndex = 0; targetIndex < port.targets.length; targetIndex += 1) {
      const target = port.targets[targetIndex]!;
      if (!nodeIds.has(target.nodeId)) {
        return failure(
          'INVALID_SCHEMA',
          `${atPath(prefix, `inputs[${index}].targets[${targetIndex}].nodeId`)} '${target.nodeId}' does not reference a node`,
        );
      }
    }
  }
  for (const [index, port] of definition.outputs.entries()) {
    if (portIds.has(port.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `outputs[${index}]`)}.id '${port.id}' is duplicated`);
    }
    portIds.add(port.id);
    if (!nodeIds.has(port.source.nodeId)) {
      return failure(
        'INVALID_SCHEMA',
        `${atPath(prefix, `outputs[${index}].source.nodeId`)} '${port.source.nodeId}' does not reference a node`,
      );
    }
  }
  const connectionIds = new Set<string>();
  for (let index = 0; index < definition.connections.length; index += 1) {
    const connection = definition.connections[index]!;
    if (connectionIds.has(connection.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `connections[${index}]`)}.id '${connection.id}' is duplicated`);
    }
    connectionIds.add(connection.id);
    for (const side of ['from', 'to'] as const) {
      if (!nodeIds.has(connection[side].nodeId)) {
        return failure(
          'INVALID_SCHEMA',
          `${atPath(prefix, `connections[${index}].${side}.nodeId`)} '${connection[side].nodeId}' does not reference a node`,
        );
      }
    }
  }
  const parameterIds = new Set<string>();
  for (let index = 0; index < definition.parameters.length; index += 1) {
    const parameter = definition.parameters[index]!;
    if (parameterIds.has(parameter.id)) {
      return failure('INVALID_SCHEMA', `${atPath(prefix, `parameters[${index}]`)}.id '${parameter.id}' is duplicated`);
    }
    parameterIds.add(parameter.id);
    for (let targetIndex = 0; targetIndex < parameter.targets.length; targetIndex += 1) {
      const target = parameter.targets[targetIndex]!;
      if (!nodeIds.has(target.nodeId)) {
        return failure(
          'INVALID_SCHEMA',
          `${atPath(prefix, `parameters[${index}].targets[${targetIndex}].nodeId`)} '${target.nodeId}' does not reference a node`,
        );
      }
    }
  }
  if (schemaVersion === '0.3.0') {
    const samples = parseSampleBindings(value, prefix, nodeIds);
    if (!samples.ok) return samples;
    const { schemaVersion: _discarded, ...structural } = definition;
    const withSamples: SubgraphDefinitionV3 = {
      schemaVersion: '0.3.0',
      ...structural,
      ...(samples.value === undefined ? {} : { samples: samples.value }),
    };
    return { ok: true, value: withSamples };
  }
  return { ok: true, value: definition };
}

/**
 * Second half of definition validation: every local node must resolve to a
 * registered module and every public parameter target must name a parameter
 * that module declares. Kept separate so callers can report the trial rules
 * (no samples, no events, one layer) before module registration.
 */
export function validateDefinitionModules(
  definition: SubgraphDefinition, definitions: readonly NodeDefinition[], prefix = "",
): Result<SubgraphDefinition> {
  const normalized = normalizeSubgraphDefinition(definition);
  const moduleOf = (node: NodeInstance): NodeDefinition | undefined => definitions.find(
    candidate => candidate.id === node.moduleId && candidate.version === node.moduleVersion,
  );
  for (let index = 0; index < normalized.nodes.length; index += 1) {
    const node = normalized.nodes[index]!;
    if (moduleOf(node) === undefined) {
      return failure('UNKNOWN_MODULE', `${atPath(prefix, `nodes[${index}]`)} uses unregistered module ${node.moduleId}@${node.moduleVersion}`);
    }
  }
  for (let index = 0; index < normalized.parameters.length; index += 1) {
    const parameter = normalized.parameters[index]!;
    for (let targetIndex = 0; targetIndex < parameter.targets.length; targetIndex += 1) {
      const target = parameter.targets[targetIndex]!;
      const node = normalized.nodes.find(candidate => candidate.id === target.nodeId);
      if (node === undefined) continue;
      const module = moduleOf(node);
      if (module === undefined) continue;
      if (!module.parameters.some(candidate => candidate.id === target.parameterId)) {
        return failure(
          'INVALID_SCHEMA',
          `${atPath(prefix, `parameters[${index}].targets[${targetIndex}].parameterId`)} '${target.parameterId}' is not declared by ${node.moduleId}@${node.moduleVersion}`,
        );
      }
    }
  }
  return { ok: true, value: definition };
}

function validateGraphShape(value: unknown): string | null {
  if (!isRecord(value)) return 'graph is not an object';
  if (value.schemaVersion !== '0.1.0' && value.schemaVersion !== '0.2.0') return 'graph schemaVersion is invalid';
  if (typeof value.graphId !== 'string' || value.graphId.length === 0) return 'graph graphId is missing';
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0) return 'graph revision is invalid';
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 4294967295) return 'graph seed is invalid';
  if (!Array.isArray(value.layers)) return 'graph layers are missing';
  for (const layer of value.layers) {
    if (!isRecord(layer) || typeof layer.id !== 'string' || typeof layer.name !== 'string' || typeof layer.locked !== 'boolean') {
      return 'graph layer is invalid';
    }
  }
  if (!Array.isArray(value.nodes)) return 'graph nodes are missing';
  for (let index = 0; index < value.nodes.length; index += 1) {
    const error = validateNode(value.nodes[index], `graph.nodes[${index}]`);
    if (error !== null) return error;
  }
  if (!Array.isArray(value.connections)) return 'graph connections are missing';
  for (let index = 0; index < value.connections.length; index += 1) {
    const error = validateConnection(value.connections[index], `graph.connections[${index}]`);
    if (error !== null) return error;
  }
  if (!Array.isArray(value.timeline)) return 'graph timeline is missing';
  for (const event of value.timeline) {
    if (!isRecord(event) || typeof event.id !== 'string' || typeof event.type !== 'string'
      || !isFiniteNumber(event.timeSeconds) || event.timeSeconds < 0) return 'graph timeline event is invalid';
    if (event.type === 'trigger' && !isEndpoint(event.target)) return `timeline event ${event.id} target is invalid`;
    if (event.type === 'parameter.set') {
      if (typeof event.nodeId !== 'string' || typeof event.parameterId !== 'string' || !isFiniteNumber(event.value)) {
        return `timeline event ${event.id} parameter payload is invalid`;
      }
    }
    if (event.type !== 'trigger' && event.type !== 'parameter.set') return `timeline event ${event.id} type is invalid`;
  }
  if (value.output !== null && !isEndpoint(value.output)) return 'graph output is invalid';
  return null;
}

export function isCandidateProjectText(text: string): boolean {
  try {
    const value = JSON.parse(text) as unknown;
    return isRecord(value) && value.format === candidateFormat;
  } catch {
    return false;
  }
}

function definitionHasInternalSamples(definition: SubgraphDefinition): boolean {
  return definition.nodes.some(node => node.moduleId === 'anae.sample-player')
    || subgraphSampleBindings(definition).length > 0;
}

export function serializeCandidateProject(
  graph: SoundGraph,
  layout: Readonly<Record<Id, CandidateLayoutPoint>>,
  catalog: readonly SubgraphDefinition[],
): Result<string> {
  const shape = validateGraphShape(graph);
  if (shape !== null) return failure('INVALID_SCHEMA', `Candidate graph is invalid: ${shape}.`);
  const used = new Set<string>();
  for (const node of graph.nodes) {
    if (!isSubgraphModuleId(node.moduleId)) continue;
    const key = `${node.moduleId}@${node.moduleVersion}`;
    if (!catalog.some(definition => `${definition.id}@${definition.version}` === key)) {
      return failure('UNKNOWN_MODULE', `Subgraph ${key} is not in the candidate definition catalog.`);
    }
    used.add(key);
  }
  const definitions = catalog.filter(definition => used.has(`${definition.id}@${definition.version}`));
  // The v3 trial wrapper carries no embedded asset bytes, so saving a
  // definition with internal samples here would silently drop the material.
  for (const definition of definitions) {
    if (definitionHasInternalSamples(definition)) {
      return failure(
        'INVALID_SCHEMA',
        `Subgraph definition ${definition.id}@${definition.version} has internal samples; the v3 trial wrapper cannot carry asset bytes. Save the project as a v4 formal project instead.`,
      );
    }
  }
  const project: CandidateProject = {
    format: candidateFormat,
    fileVersion: candidateFileVersion,
    graph,
    layout,
    subgraphDefinitions: definitions,
  };
  return { ok: true, value: JSON.stringify(project, null, 2) };
}

function parseDefinitions(value: unknown): Result<readonly SubgraphDefinition[]> {
  if (!Array.isArray(value)) return failure('INVALID_SCHEMA', 'Candidate project is missing subgraph definitions.');
  const definitions: SubgraphDefinition[] = [];
  const keys = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const parsed = parseDefinitionValue(value[index], `subgraphDefinitions[${index}]`);
    if (!parsed.ok) return parsed;
    const definition = parsed.value;
    const key = `${definition.id}@${definition.version}`;
    if (keys.has(key)) return failure('INVALID_SCHEMA', `Candidate project repeats subgraph definition ${key}.`);
    keys.add(key);
    definitions.push(definition);
  }
  return { ok: true, value: definitions };
}

function parseLayout(value: unknown): Result<Readonly<Record<Id, CandidateLayoutPoint>>> {
  if (!isRecord(value)) return failure('INVALID_SCHEMA', 'Candidate project is missing its layout.');
  const layout: Record<Id, CandidateLayoutPoint> = {};
  for (const [id, point] of Object.entries(value)) {
    if (!isRecord(point) || typeof point.x !== 'number' || !Number.isFinite(point.x)
      || typeof point.y !== 'number' || !Number.isFinite(point.y)) {
      return failure('INVALID_SCHEMA', `Candidate layout for ${id} is invalid.`);
    }
    layout[id] = { x: point.x, y: point.y };
  }
  return { ok: true, value: layout };
}

/**
 * Candidate reader: the file carries the editable call graph and the exact
 * definition catalog; the expanded graph is derived on read and never stored.
 */
export function parseCandidateProject(
  text: string, definitions: readonly NodeDefinition[],
): Result<ParsedCandidateProject> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure('INVALID_SCHEMA', 'Candidate project is not valid JSON.');
  }
  if (!isRecord(value)) return failure('INVALID_SCHEMA', 'Candidate project must be an object.');
  if (value.format !== candidateFormat) {
    return failure('INVALID_SCHEMA', 'The file is not an ANAE subgraph candidate project.');
  }
  if (value.fileVersion !== candidateFileVersion) {
    return failure('INVALID_SCHEMA', `Unsupported candidate project file version: ${String(value.fileVersion)}.`);
  }
  if (!isRecord(value.graph)) return failure('INVALID_SCHEMA', 'Candidate project is missing its graph.');
  const shape = validateGraphShape(value.graph);
  if (shape !== null) return failure('INVALID_SCHEMA', `Candidate graph is invalid: ${shape}.`);
  const parsedDefinitions = parseDefinitions(value.subgraphDefinitions);
  if (!parsedDefinitions.ok) return parsedDefinitions;
  const parsedLayout = parseLayout(value.layout);
  if (!parsedLayout.ok) return parsedLayout;
  let expanded: ReturnType<typeof expandSubgraphs>;
  try {
    // Reading a project is an authoring step: a required input may still be
    // unconnected while the author edits. Execution preparation expands again
    // with the default strict rule and reports the missing source there.
    expanded = expandSubgraphs(
      value.graph as unknown as SoundGraph, parsedDefinitions.value, definitions,
      { requireInputsConnected: false, requireSamplesBound: false },
    );
  } catch {
    return failure('INVALID_GRAPH', 'Candidate graph could not be expanded.');
  }
  if (!expanded.ok) return expanded;
  return {
    ok: true,
    value: {
      source: value as unknown as CandidateProject,
      graph: expanded.value,
      layout: parsedLayout.value,
      definitions: parsedDefinitions.value,
    },
  };
}