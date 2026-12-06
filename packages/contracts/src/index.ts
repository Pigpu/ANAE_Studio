export type SchemaVersion = "0.1.0" | "0.2.0";
export type CurrentSchemaVersion = "0.2.0";
export type PluginSchemaVersion = "0.1.0";
export type Id = string;
export type Version = string;

export interface GraphRevision {
  graphId: Id;
  revision: number;
}

export interface Endpoint {
  nodeId: Id;
  portId: Id;
}

/**
 * M2-R-07 candidate: declared channel policy for an audio port.
 * `input` means the port follows its source; `mono`/`stereo` are claims about
 * the signal a port carries. This is additive metadata on the runtime module
 * catalog and is not serialized in the SoundGraph file format.
 */
export type ChannelPolicy = "mono" | "stereo" | "input";

export interface PortDefinition {
  id: Id;
  kind: "audio" | "control" | "event";
  channels?: ChannelPolicy;
}

export interface ParameterDefinition {
  id: Id;
  description: string;
  unit: "Hz" | "s" | "dB" | "linear" | "ratio" | "semitone" | "unitless";
  minimum: number;
  maximum: number;
  default: number;
  automatable: boolean;
}

export interface NodeDefinition {
  id: Id;
  version: Version;
  description: string;
  inputs: readonly PortDefinition[];
  outputs: readonly PortDefinition[];
  parameters: readonly ParameterDefinition[];
}

export interface EnvelopePoint {
  timeSeconds: number;
  value: number;
}

export type Envelope = readonly [EnvelopePoint, ...EnvelopePoint[]];

export interface NodeInstance {
  id: Id;
  moduleId: Id;
  moduleVersion: Version;
  layerId?: Id;
  parameters: Readonly<Record<Id, number>>;
  envelopes?: Readonly<Record<Id, Envelope>>;
  locked?: boolean;
}

export interface Layer {
  id: Id;
  name: string;
  locked: boolean;
}

export interface Connection {
  id: Id;
  from: Endpoint;
  to: Endpoint;
}

export type TimelineEvent =
  | { id: Id; type: "trigger"; timeSeconds: number; target: Endpoint }
  | { id: Id; type: "parameter.set"; timeSeconds: number; nodeId: Id; parameterId: Id; value: number };

export interface SoundGraph extends GraphRevision {
  schemaVersion: SchemaVersion;
  seed: number;
  layers: readonly Layer[];
  nodes: readonly NodeInstance[];
  connections: readonly Connection[];
  timeline: readonly TimelineEvent[];
  output: Endpoint | null;
}

export interface PluginManifest {
  schemaVersion: PluginSchemaVersion;
  id: Id;
  version: Version;
  pluginApiVersion: PluginSchemaVersion;
  category: "generator" | "effect" | "modulator" | "analyzer" | "recipe" | "adapter";
  description: string;
  backendIds: readonly Id[];
  realtime: boolean;
  offline: boolean;
  modules: readonly NodeDefinition[];
}

export type GraphOperation =
  | { type: "node.add"; node: NodeInstance }
  | { type: "node.remove"; nodeId: Id }
  | { type: "node.lock.set"; nodeId: Id; locked: boolean }
  | { type: "connection.add"; connection: Connection }
  | { type: "connection.remove"; connectionId: Id }
  | { type: "parameter.set"; nodeId: Id; parameterId: Id; value: number }
  | { type: "envelope.set"; nodeId: Id; parameterId: Id; points: Envelope | null }
  | { type: "layer.add"; layer: Layer }
  | { type: "layer.lock.set"; layerId: Id; locked: boolean }
  | { type: "timeline.add"; event: TimelineEvent }
  | { type: "timeline.remove"; eventId: Id }
  | { type: "output.set"; output: Endpoint | null };

export interface EngineCommand {
  schemaVersion: SchemaVersion;
  type: "graph.apply";
  commandId: Id;
  graphId: Id;
  expectedRevision: number;
  operations: readonly [GraphOperation, ...GraphOperation[]];
}

export interface CreateGraphRequest {
  schemaVersion: SchemaVersion;
  graphId: Id;
  seed: number;
}

export interface ContractError {
  code: "INVALID_SCHEMA" | "INVALID_GRAPH" | "UNKNOWN_MODULE" | "NOT_FOUND"
    | "REVISION_CONFLICT" | "LOCKED_SCOPE" | "UNSUPPORTED_CAPABILITY" | "CANCELLED" | "INTERNAL";
  message: string;
  path?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: ContractError };

export interface Artifact<K extends string = "wav" | "stem-wav" | "parameter-json" | "fixture"> {
  kind: K;
  id: Id;
}

export interface RenderRequest {
  graph: SoundGraph;
  durationSeconds: number;
  sampleRateHz: number;
  channels: 1 | 2;
}

export interface PreviewRequest {
  render: RenderRequest;
  gain: number;
}

export interface RenderResult extends GraphRevision {
  artifact: Artifact<"wav" | "fixture">;
}

export interface AgentRunRequest extends Omit<EngineCommand, "type" | "commandId" | "operations"> {
  instruction: string;
}

export type Evaluation =
  | { source: "fixture"; label: string }
  | { source: "measured"; evaluatorId: Id; metric: string; score: number };

export interface Event<T extends string, P> {
  schemaVersion: SchemaVersion;
  taskId: Id;
  sequence: number;
  type: T;
  payload: P;
}

export type EngineEvent =
  | Event<"graph.committed", GraphRevision & { commandId: Id; operations: EngineCommand["operations"] }>
  | Event<"engine.command.failed", { commandId: Id; error: ContractError }>
  | Event<"render.progress", GraphRevision & { fraction: number }>
  | Event<"render.completed", RenderResult>;

export type AgentExecutionEvent =
  | Event<"agent.started", GraphRevision & { mode: "mock" | "real" }>
  | Event<"agent.plan", { summary: string }>
  | Event<"agent.tool.started", { callId: Id; tool: Id; summary: string }>
  | Event<"agent.tool.finished", {
      callId: Id;
      outcome: { status: "succeeded"; summary: string } | { status: "failed"; error: ContractError };
    }>
  | Event<"agent.evaluation", GraphRevision & { evaluation: Evaluation }>
  | Event<"agent.optimization.iteration", GraphRevision & { iteration: number; evaluation: Evaluation }>
  | Event<"agent.succeeded", GraphRevision>
  | Event<"agent.failed", { error: ContractError }>
  | Event<"agent.cancelled", { reason: string }>;

export type ExecutionEvent = EngineEvent | AgentExecutionEvent;

export interface PreviewSession {
  stop(): void;
  finished: Promise<Result<void>>;
}

export interface RenderContext {
  signal?: AbortSignal;
  onProgress?(fraction: number): void;
}

export interface Renderer {
  readonly backendId: Id;
  render(request: RenderRequest, context?: RenderContext): Promise<Result<RenderResult>>;
  startPreview(request: PreviewRequest, signal?: AbortSignal): Promise<Result<PreviewSession>>;
}

export interface Plugin<TContext = unknown, TNode = unknown> {
  readonly manifest: PluginManifest;
  readonly renderer?: {
    readonly backendId: Id;
    createNode(instance: NodeInstance, context: TContext): Result<TNode>;
  };
}

export interface PluginRegistry<TContext = unknown, TNode = unknown> {
  register(plugin: Plugin<TContext, TNode>): Result<readonly NodeDefinition[]>;
}

export type DawFormat = "wav-stems" | "parameter-json";

export interface DawCapabilities {
  schemaVersion: SchemaVersion;
  adapterId: Id;
  targetVersions: readonly string[];
  formats: readonly [DawFormat, ...DawFormat[]];
}

export interface DawExportRequest {
  graph: SoundGraph;
  targetVersion?: string;
  formats: readonly [DawFormat, ...DawFormat[]];
  artifacts: readonly Artifact[];
}

export interface DawExportResult {
  artifacts: readonly [Artifact, ...Artifact[]];
  warnings: readonly string[];
}

export interface DawAdapter {
  describe(): DawCapabilities;
  export(request: DawExportRequest, signal?: AbortSignal): Promise<Result<DawExportResult>>;
}

export interface AudioEngine {
  createGraph(request: CreateGraphRequest): Promise<Result<SoundGraph>>;
  readGraph(graphId: Id): Promise<Result<SoundGraph>>;
  listModules(): Promise<Result<readonly NodeDefinition[]>>;
  describeModule(id: Id, version: Version): Promise<Result<NodeDefinition>>;
  apply(command: EngineCommand, taskId?: Id): Promise<Result<SoundGraph>>;
  render(request: RenderRequest, context?: RenderContext): Promise<Result<RenderResult>>;
  startPreview(request: PreviewRequest, signal?: AbortSignal): Promise<Result<PreviewSession>>;
}

export interface AgentRuntime {
  start(request: AgentRunRequest): Promise<Result<{ taskId: Id }>>;
  cancel(taskId: Id): Promise<Result<void>>;
}

export interface ExecutionEventSource {
  events(taskId: Id, afterSequence: number, signal?: AbortSignal): AsyncIterable<ExecutionEvent>;
}

export interface Runtime {
  readonly mode: "mock" | "real";
  readonly engine: AudioEngine;
  readonly agent: AgentRuntime;
  readonly eventSource: ExecutionEventSource;
}

// M2-R-04c candidate: read-only structure and module behaviour query types.
export type {
  BehaviorEvidence, BehaviorExecutionPath, BehaviorStart, BehaviorStop, ExecutionCapabilities,
  GraphQueryControlLink, GraphQueryControlTargetRoute, GraphQueryLayer, GraphQueryNode, GraphQueryOutputs,
  GraphQueryPublicParameter, GraphQueryPublicParameterTarget, GraphQuerySubgraphRoute, MeasurementScope,
  ModuleBehavior, ModuleBehaviorQuery, RunMode, UnverifiedReason,
} from "./query.ts";
