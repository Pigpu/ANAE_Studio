import {
  AneApiError,
  type AneApiClient,
  type CanvasPoint,
  type EventRecord,
  type GraphOperation,
  type GraphPayload,
  type HealthPayload,
  type ModuleDefinition,
  type NodeInstance,
  type ParameterDefinition,
  type Revision,
  type SoundGraph,
} from "../../../../../packages/anae-api-client/src/index.ts";
import { translate, type Locale, type MessageKey } from "../../i18n/index.ts";
import { createEventSubscriber, type EventSubscriber } from "./eventSubscriber.ts";
import {
  createPreviewController,
  DEFAULT_PREVIEW_VOLUME,
  type PreviewAudioHost,
  type PreviewController,
} from "./previewController.ts";

export const PLAIN_PROJECT_PATH = "plain.soundgraph.json";
export const COMBINED_PROJECT_PATH = "combined.soundgraph.json";

export type AgentVisualPhase = "idle" | "activating" | "working" | "draft-ready" | "cancelled";

/** Layer 1: Authoritative server-owned project state. Never fabricated locally. */
export interface AuthoritativeState {
  readonly health: HealthPayload | null;
  readonly sessionId: string | null;
  readonly revision: Revision | null;
  readonly graph: SoundGraph | null;
  readonly modules: readonly ModuleDefinition[];
  readonly projectPath: string | null;
  readonly diagnosticsCount: number;
}

/** Layer 2: High-frequency local interactive state (does not mutate server graph). */
export interface EphemeralState {
  readonly selectedNodeId: string;
  readonly selectedParameterId: string;
  readonly paramInput: string;
  readonly localPositions: Readonly<Record<string, CanvasPoint>>;
  readonly busy: boolean;
  readonly status: string;
  readonly error: string | null;
  readonly lastWavSha: string;
}

/** Layer 3: Non-blocking visual animation / feedback state. */
export interface AnimationState {
  readonly playing: boolean;
  readonly previewLoading: boolean;
  readonly highlightedNodeIds: readonly string[];
  readonly highlightedEdgeIds: readonly string[];
  readonly agentPhase: AgentVisualPhase;
}

export interface StudioStateSnapshot {
  readonly locale: Locale;
  readonly authoritative: AuthoritativeState;
  readonly ephemeral: EphemeralState;
  readonly animation: AnimationState;
  readonly events: readonly EventRecord[];
  readonly cursor: number;
}

export interface StudioControllerOptions {
  readonly client: AneApiClient;
  readonly audioHost: PreviewAudioHost;
  readonly initialLocale?: Locale;
  readonly sha256Hex?: (blob: Blob) => Promise<string>;
  readonly downloadBlob?: (blob: Blob, filename: string) => void;
}

export interface StudioController {
  snapshot(): StudioStateSnapshot;
  subscribe(listener: (state: StudioStateSnapshot) => void): () => void;
  setLocale(locale: Locale): void;
  setAgentPhase(phase: AgentVisualPhase): void;
  selectNode(nodeId: string): void;
  selectParameter(parameterId: string): void;
  setParamInput(value: string): void;
  bootstrap(): Promise<void>;
  createPlainProject(): Promise<void>;
  openProjectPath(path: string, reopened?: boolean): Promise<void>;
  saveProject(path?: string): Promise<void>;
  reopenProject(): Promise<void>;
  addModule(moduleId: string): Promise<void>;
  applyParameter(): Promise<void>;
  commitNodeParameter(nodeId: string, parameterId: string, value: number): Promise<void>;
  undo(): Promise<void>;
  preview(): Promise<void>;
  stopPreview(): void;
  exportWav(): Promise<void>;
  dispose(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nextNodeId(moduleId: string, current: SoundGraph): string {
  const base =
    moduleId
      .replace(/^anae\./, "")
      .replace(/[^a-z0-9-]+/gi, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "node";
  const existing = new Set(current.nodes.map((node) => node.id));
  let index = 1;
  while (existing.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function renderProfileFor(current: SoundGraph): { durationSeconds: number; channels: number } {
  const stereo = current.nodes.some((node) => node.moduleId === "anae.pan");
  return stereo ? { durationSeconds: 0.5, channels: 2 } : { durationSeconds: 0.25, channels: 1 };
}

function extractDiagnosticsCount(diagnostics: unknown): number {
  if (diagnostics !== null && typeof diagnostics === "object" && "diagnostics" in diagnostics) {
    const list = (diagnostics as { diagnostics?: unknown }).diagnostics;
    return Array.isArray(list) ? list.length : 0;
  }
  return 0;
}

async function defaultSha256Hex(blob: Blob): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createStudioController(options: StudioControllerOptions): StudioController {
  const { client, audioHost } = options;
  const sha256Fn = options.sha256Hex ?? defaultSha256Hex;
  const downloadFn = options.downloadBlob;

  let locale: Locale = options.initialLocale ?? "zh-CN";
  let commandSerial = 0;

  let authoritative: AuthoritativeState = {
    health: null,
    sessionId: null,
    revision: null,
    graph: null,
    modules: [],
    projectPath: null,
    diagnosticsCount: 0,
  };

  let ephemeral: EphemeralState = {
    selectedNodeId: "",
    selectedParameterId: "",
    paramInput: "",
    localPositions: {},
    busy: false,
    status: translate(locale, "status.initializing"),
    error: null,
    lastWavSha: "",
  };

  let animation: AnimationState = {
    playing: false,
    previewLoading: false,
    highlightedNodeIds: [],
    highlightedEdgeIds: [],
    agentPhase: "idle",
  };

  let events: readonly EventRecord[] = [];
  let cursor = 0;
  const listeners = new Set<(state: StudioStateSnapshot) => void>();

  const eventSubscriber: EventSubscriber = createEventSubscriber(client);
  const previewController: PreviewController = createPreviewController(
    client,
    audioHost,
    DEFAULT_PREVIEW_VOLUME,
  );

  function t(key: MessageKey, params?: Readonly<Record<string, string | number>>): string {
    return translate(locale, key, params);
  }

  function currentSnapshot(): StudioStateSnapshot {
    return {
      locale,
      authoritative,
      ephemeral,
      animation,
      events,
      cursor,
    };
  }

  function emit(): void {
    const snap = currentSnapshot();
    for (const listener of listeners) listener(snap);
  }

  eventSubscriber.subscribe((stream) => {
    events = stream.events;
    cursor = stream.cursor;
    if (stream.lastRevision !== null && stream.sessionId === authoritative.sessionId) {
      authoritative = { ...authoritative, revision: stream.lastRevision };
    }
    emit();
  });

  previewController.subscribe((previewState) => {
    animation = {
      ...animation,
      playing: previewState.playing,
      previewLoading: previewState.loading,
    };
    emit();
  });

  function nextCommandId(prefix: string): string {
    commandSerial += 1;
    return `studio-${prefix}-${commandSerial}`;
  }

  function expectedRevisionBody(): { expectedRevision?: number } {
    return authoritative.revision === null ? {} : { expectedRevision: authoritative.revision.graphRevision };
  }

  function moduleDefinitionFor(node: NodeInstance): ModuleDefinition | undefined {
    const key = `${node.moduleId}@${node.moduleVersion}`;
    return (
      authoritative.modules.find((mod) => `${mod.id}@${mod.version}` === key) ??
      authoritative.modules.find((mod) => mod.id === node.moduleId)
    );
  }

  function moduleDefinitionById(moduleId: string): ModuleDefinition | undefined {
    const matches = authoritative.modules.filter((mod) => mod.id === moduleId);
    return matches[matches.length - 1];
  }

  function syncSelectionAndParameter(): void {
    const nodes = authoritative.graph?.nodes ?? [];
    let selectedNodeId = ephemeral.selectedNodeId;
    if (!nodes.some((node) => node.id === selectedNodeId)) {
      selectedNodeId = nodes[0]?.id ?? "";
    }

    const node = nodes.find((item) => item.id === selectedNodeId) ?? null;
    const definition = node === null ? null : (moduleDefinitionFor(node) ?? null);
    const params = definition?.parameters ?? [];

    let selectedParameterId = ephemeral.selectedParameterId;
    if (!params.some((param) => param.id === selectedParameterId)) {
      selectedParameterId = params[0]?.id ?? "";
    }

    const activeParam = params.find((param) => param.id === selectedParameterId) ?? null;
    const paramValue =
      node !== null && activeParam !== null ? (node.parameters[activeParam.id] ?? activeParam.default) : null;

    ephemeral = {
      ...ephemeral,
      selectedNodeId,
      selectedParameterId,
      paramInput: paramValue === null ? "" : String(paramValue),
    };
  }

  function applyGraphPayload(payload: GraphPayload): void {
    authoritative = {
      ...authoritative,
      graph: payload.graph,
      revision: payload.revision,
      modules: payload.modules.length > 0 ? payload.modules : authoritative.modules,
    };
    syncSelectionAndParameter();
    emit();
  }

  function applyCommandResult(result: { revision: Revision; graph: SoundGraph }): void {
    authoritative = {
      ...authoritative,
      graph: result.graph,
      revision: result.revision,
    };
    syncSelectionAndParameter();
    emit();
  }

  function resetSessionState(): void {
    previewController.invalidate();
    eventSubscriber.reset();
    authoritative = {
      ...authoritative,
      sessionId: null,
      revision: null,
      graph: null,
      projectPath: null,
      diagnosticsCount: 0,
    };
    ephemeral = {
      ...ephemeral,
      selectedNodeId: "",
      selectedParameterId: "",
      paramInput: "",
      localPositions: {},
      lastWavSha: "",
    };
    animation = {
      ...animation,
      highlightedNodeIds: [],
      highlightedEdgeIds: [],
    };
    emit();
  }

  async function refreshEvents(): Promise<void> {
    const outcome = await eventSubscriber.pollOnce();
    if (!outcome.stale && outcome.error !== undefined) {
      ephemeral = {
        ...ephemeral,
        error: t("error.eventPollFailed", { message: errorMessage(outcome.error) }),
      };
      emit();
    }
  }

  async function resyncAfterConflict(): Promise<void> {
    const session = authoritative.sessionId;
    if (session === null) return;
    try {
      const payload = await client.graph(session);
      applyGraphPayload(payload);
      await refreshEvents();
      ephemeral = { ...ephemeral, status: t("status.action.resynced") };
    } catch (error) {
      ephemeral = {
        ...ephemeral,
        error: t("error.resyncFailed", { message: errorMessage(error) }),
        status: t("status.action.resyncFailed"),
      };
    }
    emit();
  }

  async function reportError(error: unknown): Promise<void> {
    if (error instanceof AneApiError) {
      if (error.status === 409 || error.code === "REVISION_CONFLICT") {
        ephemeral = {
          ...ephemeral,
          error: t("error.conflictDetail", { message: error.message }),
          status: t("status.action.conflict"),
        };
        emit();
        await resyncAfterConflict();
        return;
      }
      const pathSuffix = error.path === undefined ? "" : ` (${error.path})`;
      ephemeral = {
        ...ephemeral,
        error: `${error.status > 0 ? `${error.status} ` : ""}${error.code}: ${error.message}${pathSuffix}`,
        status: t("status.action.failed"),
      };
    } else {
      ephemeral = {
        ...ephemeral,
        error: errorMessage(error),
        status: t("status.action.failed"),
      };
    }
    emit();
  }

  async function runAction(label: string, action: () => Promise<void>): Promise<void> {
    if (ephemeral.busy) return;
    ephemeral = { ...ephemeral, busy: true, error: null, status: label };
    emit();
    try {
      await action();
    } catch (error) {
      await reportError(error);
    } finally {
      ephemeral = { ...ephemeral, busy: false };
      emit();
    }
  }

  async function closeCurrentSession(): Promise<void> {
    const session = authoritative.sessionId;
    if (session === null) return;
    try {
      await client.close(session);
    } catch {
      // Closed or missing session is safe to ignore before opening a new one.
    }
  }

  function findFreeInput(
    current: SoundGraph,
    kind: "audio" | "control" | "event",
  ): { nodeId: string; portId: string } | undefined {
    for (const node of current.nodes) {
      const definition = moduleDefinitionFor(node);
      if (definition === undefined) continue;
      for (const port of definition.inputs) {
        if (port.kind !== kind) continue;
        const occupied = current.connections.some(
          (connection) => connection.to.nodeId === node.id && connection.to.portId === port.id,
        );
        if (!occupied) return { nodeId: node.id, portId: port.id };
      }
    }
    return undefined;
  }

  function planModuleAdd(
    definition: ModuleDefinition,
    current: SoundGraph,
  ): { nodeId: string; operations: GraphOperation[]; note: string } {
    const nodeId = nextNodeId(definition.id, current);
    const layerId = current.layers[0]?.id;
    const parameters: Record<string, number> = {};
    for (const parameter of definition.parameters) parameters[parameter.id] = parameter.default;
    const node: NodeInstance = {
      id: nodeId,
      moduleId: definition.id,
      moduleVersion: definition.version,
      parameters,
      ...(layerId === undefined ? {} : { layerId }),
    };

    const operations: GraphOperation[] = [{ type: "node.add", node }];
    const audioIn = definition.inputs.find((port) => port.kind === "audio");
    const audioOut = definition.outputs.find((port) => port.kind === "audio");
    const output = current.output;

    if (audioIn !== undefined && output !== null) {
      operations.push({
        type: "connection.add",
        connection: { id: `${output.nodeId}-${nodeId}`, from: output, to: { nodeId, portId: audioIn.id } },
      });
      if (audioOut !== undefined) {
        operations.push({ type: "output.set", output: { nodeId, portId: audioOut.id } });
        return { nodeId, operations, note: t("note.autoConnectOutput", { nodeId: output.nodeId }) };
      }
      return {
        nodeId,
        operations,
        note: t("note.autoConnectInput", { nodeId: output.nodeId, portId: output.portId }),
      };
    }

    if (audioOut !== undefined && output === null) {
      operations.push({ type: "output.set", output: { nodeId, portId: audioOut.id } });
      return { nodeId, operations, note: t("note.autoSetOutput") };
    }

    const controlOut = definition.outputs.find((port) => port.kind === "control");
    const eventOut = definition.outputs.find((port) => port.kind === "event");
    const kind = controlOut !== undefined ? "control" : eventOut !== undefined ? "event" : null;
    if (kind !== null) {
      const sourcePort = kind === "control" ? controlOut : eventOut;
      const target = findFreeInput(current, kind);
      if (sourcePort !== undefined && target !== undefined) {
        operations.push({
          type: "connection.add",
          connection: {
            id: `${nodeId}-to-${target.nodeId}`,
            from: { nodeId, portId: sourcePort.id },
            to: { nodeId: target.nodeId, portId: target.portId },
          },
        });
        return {
          nodeId,
          operations,
          note: t("note.autoConnectTarget", { nodeId: target.nodeId, portId: target.portId }),
        };
      }
    }

    return { nodeId, operations, note: t("note.addedStandalone") };
  }

  async function openPathInternal(path: string, reopened: boolean): Promise<void> {
    previewController.invalidate();
    await closeCurrentSession();
    resetSessionState();

    const opened = await client.openProject(path);
    eventSubscriber.attach(opened.sessionId);
    const diagnosticsCount = extractDiagnosticsCount(opened.diagnostics);
    authoritative = {
      ...authoritative,
      sessionId: opened.sessionId,
      revision: opened.revision,
      projectPath: path,
      diagnosticsCount,
    };

    const payload = await client.graph(opened.sessionId);
    applyGraphPayload(payload);
    await refreshEvents();

    const baseStatus = t(reopened ? "status.action.reopened" : "status.action.opened", {
      path,
      rev: payload.revision.graphRevision,
      nodes: payload.graph.nodes.length,
    });
    const diagSuffix =
      diagnosticsCount > 0 ? t("status.action.diagnosticsSuffix", { count: diagnosticsCount }) : "";
    ephemeral = { ...ephemeral, status: `${baseStatus}${diagSuffix}` };
    emit();
  }

  return {
    snapshot: currentSnapshot,
    subscribe(listener: (state: StudioStateSnapshot) => void): () => void {
      listeners.add(listener);
      listener(currentSnapshot());
      return () => {
        listeners.delete(listener);
      };
    },
    setLocale(nextLocale: Locale): void {
      if (locale === nextLocale) return;
      locale = nextLocale;
      emit();
    },
    setAgentPhase(phase: AgentVisualPhase): void {
      if (animation.agentPhase === phase) return;
      animation = { ...animation, agentPhase: phase };
      emit();
    },
    selectNode(nodeId: string): void {
      if (ephemeral.selectedNodeId === nodeId) return;
      ephemeral = { ...ephemeral, selectedNodeId: nodeId, selectedParameterId: "" };
      syncSelectionAndParameter();
      emit();
    },
    selectParameter(parameterId: string): void {
      ephemeral = { ...ephemeral, selectedParameterId: parameterId };
      syncSelectionAndParameter();
      emit();
    },
    setParamInput(value: string): void {
      ephemeral = { ...ephemeral, paramInput: value };
      emit();
    },
    async bootstrap(): Promise<void> {
      await runAction(t("status.initializing"), async () => {
        const health = await client.health();
        const modules = await client.modules();
        authoritative = {
          ...authoritative,
          health,
          modules,
        };
        ephemeral = {
          ...ephemeral,
          status: t("status.connected", {
            service: health.service,
            native: health.native.loaded ? t("status.nativeLoaded") : t("status.nativeMissing"),
            count: modules.length,
          }),
        };
        emit();
      });
    },
    async createPlainProject(): Promise<void> {
      await runAction(t("status.action.creatingPlain"), async () => {
        previewController.invalidate();
        await closeCurrentSession();
        resetSessionState();

        const created = await client.createProject({ graphId: "migration-plain", seed: 42 });
        eventSubscriber.attach(created.sessionId);
        authoritative = {
          ...authoritative,
          sessionId: created.sessionId,
          revision: created.revision,
          projectPath: null,
        };

        const operations: GraphOperation[] = [
          {
            type: "node.add",
            node: {
              id: "osc",
              moduleId: "anae.sine",
              moduleVersion: "0.1.0",
              layerId: "main",
              parameters: { frequency: 220 },
            },
          },
          {
            type: "node.add",
            node: {
              id: "amp",
              moduleId: "anae.gain",
              moduleVersion: "0.1.0",
              layerId: "main",
              parameters: { gain: 0.2 },
            },
          },
          {
            type: "connection.add",
            connection: {
              id: "osc-amp",
              from: { nodeId: "osc", portId: "audioOut" },
              to: { nodeId: "amp", portId: "audioIn" },
            },
          },
          { type: "output.set", output: { nodeId: "amp", portId: "audioOut" } },
        ];

        const applied = await client.applyCommand(created.sessionId, {
          operations,
          commandId: nextCommandId("new-plain"),
          expectedRevision: created.revision.graphRevision,
        });
        applyCommandResult(applied);
        const payload = await client.graph(created.sessionId);
        applyGraphPayload(payload);
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.createdPlain", { rev: applied.revision.graphRevision }),
        };
        emit();
      });
    },
    async openProjectPath(path: string, reopened = false): Promise<void> {
      await runAction(t("status.action.opening", { path }), () => openPathInternal(path, reopened));
    },
    async saveProject(pathOverride?: string): Promise<void> {
      await runAction(t("status.action.saving"), async () => {
        const session = authoritative.sessionId;
        if (session === null) throw new Error(t("error.noSession"));
        const targetPath = pathOverride ?? authoritative.projectPath ?? PLAIN_PROJECT_PATH;
        const saved = await client.save(session, { path: targetPath });
        authoritative = {
          ...authoritative,
          revision: saved.revision,
          projectPath: targetPath,
        };
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.saved", {
            path: targetPath,
            bytes: saved.bytes,
            sha: saved.sha256.slice(0, 12),
            rev: saved.revision.graphRevision,
          }),
        };
        emit();
      });
    },
    async reopenProject(): Promise<void> {
      await runAction(t("status.action.reopening"), async () => {
        if (authoritative.sessionId === null) throw new Error(t("error.needSaveBeforeReopen"));
        const targetPath = authoritative.projectPath ?? PLAIN_PROJECT_PATH;
        await openPathInternal(targetPath, true);
      });
    },
    async addModule(moduleId: string): Promise<void> {
      await runAction(t("status.action.addingModule", { moduleId }), async () => {
        const session = authoritative.sessionId;
        const current = authoritative.graph;
        if (session === null) throw new Error(t("error.noSession"));
        if (current === null) throw new Error(t("error.noGraph"));
        const definition = moduleDefinitionById(moduleId);
        if (definition === undefined) throw new Error(t("error.moduleMissing", { moduleId }));

        const planned = planModuleAdd(definition, current);
        const applied = await client.applyCommand(session, {
          operations: planned.operations,
          commandId: nextCommandId("node-add"),
          ...expectedRevisionBody(),
        });
        applyCommandResult(applied);
        animation = { ...animation, highlightedNodeIds: [planned.nodeId] };
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.addedModule", {
            nodeId: planned.nodeId,
            note: planned.note,
            rev: applied.revision.graphRevision,
          }),
        };
        emit();
      });
    },
    async applyParameter(): Promise<void> {
      await runAction(t("status.action.applyingParam"), async () => {
        const session = authoritative.sessionId;
        const current = authoritative.graph;
        if (session === null) throw new Error(t("error.noSession"));
        if (current === null) throw new Error(t("error.noGraph"));

        const node = current.nodes.find((item) => item.id === ephemeral.selectedNodeId) ?? null;
        if (node === null) throw new Error(t("error.noSelectedNode"));
        const definition = moduleDefinitionFor(node);
        const parameter: ParameterDefinition | null =
          definition?.parameters.find((item) => item.id === ephemeral.selectedParameterId) ?? null;
        if (parameter === null) throw new Error(t("error.noEditableParam"));

        const value = Number(ephemeral.paramInput);
        if (!Number.isFinite(value)) {
          throw new Error(t("error.paramNotNumber", { paramId: parameter.id }));
        }
        if (value < parameter.minimum || value > parameter.maximum) {
          throw new Error(
            t("error.paramOutOfRange", {
              paramId: parameter.id,
              min: parameter.minimum,
              max: parameter.maximum,
              unit: parameter.unit,
            }),
          );
        }

        const applied = await client.applyCommand(session, {
          operations: [{ type: "parameter.set", nodeId: node.id, parameterId: parameter.id, value }],
          commandId: nextCommandId("parameter-set"),
          ...expectedRevisionBody(),
        });
        applyCommandResult(applied);
        animation = { ...animation, highlightedNodeIds: [node.id] };
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.appliedParam", {
            nodeId: node.id,
            paramId: parameter.id,
            value,
            unit: parameter.unit,
            rev: applied.revision.graphRevision,
          }),
        };
        emit();
      });
    },
    async commitNodeParameter(nodeId: string, parameterId: string, rawValue: number): Promise<void> {
      await runAction(t("status.action.applyingParam"), async () => {
        const session = authoritative.sessionId;
        const current = authoritative.graph;
        if (session === null) throw new Error(t("error.noSession"));
        if (current === null) throw new Error(t("error.noGraph"));

        const node = current.nodes.find((item) => item.id === nodeId) ?? null;
        if (node === null) throw new Error(t("error.noSelectedNode"));
        const definition = moduleDefinitionFor(node);
        const parameter: ParameterDefinition | null =
          definition?.parameters.find((item) => item.id === parameterId) ?? null;
        if (parameter === null) throw new Error(t("error.noEditableParam"));

        if (!Number.isFinite(rawValue)) {
          throw new Error(t("error.paramNotNumber", { paramId: parameter.id }));
        }
        const value = Math.min(parameter.maximum, Math.max(parameter.minimum, rawValue));

        ephemeral = {
          ...ephemeral,
          selectedNodeId: node.id,
          selectedParameterId: parameter.id,
          paramInput: String(value),
        };

        const applied = await client.applyCommand(session, {
          operations: [{ type: "parameter.set", nodeId: node.id, parameterId: parameter.id, value }],
          commandId: nextCommandId("parameter-set"),
          ...expectedRevisionBody(),
        });
        applyCommandResult(applied);
        animation = { ...animation, highlightedNodeIds: [node.id] };
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.appliedParam", {
            nodeId: node.id,
            paramId: parameter.id,
            value,
            unit: parameter.unit,
            rev: applied.revision.graphRevision,
          }),
        };
        emit();
      });
    },
    async undo(): Promise<void> {
      await runAction(t("status.action.undoing"), async () => {
        const session = authoritative.sessionId;
        if (session === null) throw new Error(t("error.noSession"));
        const undone = await client.undo(session);
        applyCommandResult(undone);
        await refreshEvents();
        ephemeral = {
          ...ephemeral,
          status: t("status.action.undone", { rev: undone.revision.graphRevision }),
        };
        emit();
      });
    },
    async preview(): Promise<void> {
      const session = authoritative.sessionId;
      if (session === null) {
        await reportError(new Error(t("error.noSession")));
        return;
      }
      ephemeral = { ...ephemeral, error: null, status: t("status.action.previewing") };
      emit();

      const outcome = await previewController.play(session, { durationSeconds: 0.5 });
      if (outcome.status === "cancelled") return;
      if (outcome.status === "failed") {
        await reportError(outcome.error);
        return;
      }
      if (outcome.status === "playback-blocked") {
        await reportError(new Error(t("error.playbackBlocked", { message: errorMessage(outcome.error) })));
        return;
      }

      ephemeral = {
        ...ephemeral,
        status: t("status.action.previewPlayed", {
          rev: outcome.rendered.revision.graphRevision,
          frames: outcome.rendered.frames,
        }),
      };
      emit();
      await refreshEvents();
    },
    stopPreview(): void {
      previewController.stop();
      ephemeral = { ...ephemeral, status: t("status.action.previewStopped") };
      emit();
    },
    async exportWav(): Promise<void> {
      await runAction(t("status.action.exporting"), async () => {
        const session = authoritative.sessionId;
        const current = authoritative.graph;
        if (session === null) throw new Error(t("error.noSession"));
        if (current === null) throw new Error(t("error.noGraph"));

        const profile = renderProfileFor(current);
        ephemeral = {
          ...ephemeral,
          status: t("status.action.renderingExport", {
            duration: profile.durationSeconds,
            channels: profile.channels,
          }),
        };
        emit();

        const rendered = await client.renderWav(session, {
          durationSeconds: profile.durationSeconds,
          channels: profile.channels,
          sampleRate: 48000,
          blockFrames: 128,
          seed: current.seed,
          ...expectedRevisionBody(),
        });

        let sha256 = rendered.wavSha256;
        try {
          sha256 = await sha256Fn(rendered.wav);
        } catch {
          // Keep server hash when subtle crypto is unavailable.
        }

        const mismatchError =
          sha256 !== rendered.wavSha256
            ? t("error.shaMismatch", { local: sha256, remote: rendered.wavSha256 })
            : null;

        downloadFn?.(rendered.wav, `anae-studio-${rendered.revision.graphRevision}.wav`);
        await refreshEvents();

        ephemeral = {
          ...ephemeral,
          lastWavSha: sha256,
          error: mismatchError,
          status: t("status.action.exported", {
            rev: rendered.revision.graphRevision,
            frames: rendered.frames,
            sha: sha256.slice(0, 12),
          }),
        };
        emit();
      });
    },
    async dispose(): Promise<void> {
      previewController.invalidate();
      eventSubscriber.reset();
      await closeCurrentSession();
    },
  };
}
