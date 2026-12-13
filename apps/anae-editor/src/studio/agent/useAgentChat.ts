/**
 * The single state owner for the Studio agent chat (M3-01).
 *
 * It talks to the real backend only: provider presets and settings, one
 * conversation, one streaming run at a time, cancellation and usage. It never
 * simulates a model, never stores a key and never lets an older run write into a
 * newer conversation (each send/cancel bumps a generation token and the SSE
 * reducer rejects foreign `runId`s).
 */

import { computed, onBeforeUnmount, ref } from "vue";
import {
  AneApiError,
  createAneApiClient,
  type AneApiClient,
  type AgentCapabilities,
  type AgentConnectionTestInput,
  type AgentConnectionTestResult,
  type AgentConversation,
  type AgentMessageError,
  type AgentModelInfo,
  type AgentProfile,
  type AgentProfileInput,
  type AgentProviderPreset,
  type AgentSettingsStatus,
} from "../../../../../packages/anae-api-client/src/index.ts";
import type { AgentVisualPhase } from "../store/projectStore.ts";
import {
  createAgentRunView,
  elapsedSeconds,
  groupTurns,
  isTerminal,
  isWorking,
  legacyModeFromSettings,
  parseWorkMode,
  reduceAgentEvent,
  type AgentPhase,
  type AgentRunView,
  type AgentTurn,
  type AgentWorkMode,
} from "./chat-model.ts";
import type { AgentAttachment } from "./types.ts";

const CONVERSATION_KEY = "anae.agentConversationId";
const MODE_KEY = "anae.agentMode";
const LEGACY_SETTINGS_KEY = "anae.agentSettings";

export interface AgentChatOptions {
  readonly client?: AneApiClient;
  readonly onPhase?: (phase: AgentVisualPhase) => void;
}

export interface AgentSendInput {
  readonly text: string;
  readonly attachments?: readonly AgentAttachment[];
  /** Per-message deep-thinking override (undefined = use the profile setting). */
  readonly thinking?: boolean;
}

function resolveApiBase(): string {
  if (typeof window === "undefined") return "";
  const override = new URLSearchParams(window.location.search).get("api");
  return override === null ? "" : override.trim();
}

function readStorage(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (typeof window === "undefined") return;
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable (private mode); the chat still works in memory.
  }
}

function errorFrom(error: unknown): AgentMessageError {
  if (error instanceof AneApiError) {
    return {
      code: error.failure.code,
      message: error.failure.message,
    };
  }
  if (error instanceof Error) {
    return { code: "INTERNAL", message: error.message };
  }
  return { code: "INTERNAL", message: String(error) };
}

export function useAgentChat(options: AgentChatOptions = {}) {
  const client = options.client ?? createAneApiClient(
    resolveApiBase() === "" ? {} : { baseUrl: resolveApiBase() },
  );

  const providers = ref<readonly AgentProviderPreset[]>([]);
  const providersError = ref(false);
  const capabilityNote = ref("");
  const settings = ref<AgentSettingsStatus | null>(null);
  const conversation = ref<AgentConversation | null>(null);
  const run = ref<AgentRunView>(createAgentRunView());
  const capabilities = ref<AgentCapabilities | null>(null);
  const agentError = ref<AgentMessageError | null>(null);
  const loading = ref(false);
  const busy = ref(false);
  const testing = ref(false);
  const testResult = ref<AgentConnectionTestResult | null>(null);
  const models = ref<readonly AgentModelInfo[]>([]);
  const modelsSupported = ref<boolean | null>(null);
  const modelsMessage = ref("");
  const modelsLoading = ref(false);
  const elapsed = ref(0);
  const initialized = ref(false);
  const mode = ref<AgentWorkMode>(loadWorkMode());
  const lastSend = ref<AgentSendInput | null>(null);

  const turns = computed<readonly AgentTurn[]>(() =>
    conversation.value === null ? [] : groupTurns(conversation.value.messages));
  const working = computed(() => isWorking(run.value.phase));
  const phase = computed<AgentPhase>(() => run.value.phase);
  const configured = computed(() => settings.value?.configured === true);
  const activeProfile = computed<AgentProfile | null>(() => {
    const value = settings.value;
    if (value === null || value.activeProfileId === null) return null;
    return value.profiles.find((profile) => profile.id === value.activeProfileId) ?? null;
  });

  let streamController: AbortController | null = null;
  let generation = 0;
  let clock: ReturnType<typeof setInterval> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  function emitPhase(next: AgentVisualPhase): void {
    options.onPhase?.(next);
  }

  function stopClock(): void {
    if (clock !== null) {
      clearInterval(clock);
      clock = null;
    }
  }

  function startClock(): void {
    stopClock();
    elapsed.value = 0;
    clock = setInterval(() => {
      elapsed.value = elapsedSeconds(run.value);
    }, 200);
  }

  function cancelIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function abortStream(): void {
    if (streamController !== null) {
      streamController.abort();
      streamController = null;
    }
  }

  function loadWorkMode(): AgentWorkMode {
    const stored = parseWorkMode(readStorage(MODE_KEY));
    if (stored !== null) return stored;
    // One-time migration of the retired prototype storage: keep only the mode
    // and delete the record, which may hold a plaintext API key from before M3.
    const legacy = legacyModeFromSettings(readStorage(LEGACY_SETTINGS_KEY));
    if (readStorage(LEGACY_SETTINGS_KEY) !== null) {
      writeStorage(LEGACY_SETTINGS_KEY, null);
    }
    return legacy ?? "agent";
  }

  function setMode(next: AgentWorkMode): void {
    mode.value = next;
    writeStorage(MODE_KEY, next);
  }

  async function refreshSettings(): Promise<void> {
    settings.value = await client.agentSettings();
  }

  async function refreshProviders(): Promise<void> {
    try {
      const catalog = await client.agentProviders();
      providers.value = catalog.providers;
      capabilityNote.value = catalog.capabilityNote;
      providersError.value = false;
    } catch {
      providersError.value = true;
    }
  }

  async function refreshCapabilities(): Promise<void> {
    // Without a configured profile the backend answers 422; asking anyway would
    // put a red network entry in the console for a normal first-run state.
    if (settings.value?.configured !== true) {
      capabilities.value = null;
      return;
    }
    try {
      capabilities.value = await client.agentCapabilities();
    } catch {
      capabilities.value = null;
    }
  }

  async function refreshConversation(): Promise<void> {
    const current = conversation.value;
    if (current === null) return;
    const fetched = await client.getAgentConversation(current.id);
    // A slow refresh for an old conversation must not overwrite a newer one
    // started while the request was in flight.
    if (conversation.value?.id === current.id) {
      conversation.value = fetched;
    }
  }

  async function refreshConversationQuietly(): Promise<void> {
    try {
      await refreshConversation();
    } catch {
      // The run state already tells the user what happened.
    }
  }

  async function createConversation(): Promise<void> {
    const created = await client.createAgentConversation();
    conversation.value = created;
    writeStorage(CONVERSATION_KEY, created.id);
  }

  async function restoreConversation(): Promise<void> {
    const stored = readStorage(CONVERSATION_KEY);
    if (stored === null) {
      await createConversation();
      return;
    }
    try {
      conversation.value = await client.getAgentConversation(stored);
    } catch (error) {
      if (error instanceof AneApiError && error.status === 404) {
        // The service restarted: the old in-memory conversation is gone. Start
        // a new one instead of pretending the history still exists.
        await createConversation();
        return;
      }
      throw error;
    }
  }

  async function initialize(): Promise<void> {
    if (initialized.value) return;
    loading.value = true;
    try {
      const [catalog, status] = await Promise.all([
        client.agentProviders(),
        client.agentSettings(),
      ]);
      providers.value = catalog.providers;
      providersError.value = false;
      capabilityNote.value = catalog.capabilityNote;
      settings.value = status;
      await refreshCapabilities();
      await restoreConversation();
      agentError.value = null;
    } catch (error) {
      agentError.value = errorFrom(error);
      providersError.value = providers.value.length === 0;
    } finally {
      loading.value = false;
      initialized.value = true;
    }
  }

  async function newConversation(): Promise<void> {
    generation += 1;
    abortStream();
    stopClock();
    cancelIdleTimer();
    run.value = createAgentRunView();
    emitPhase("idle");
    agentError.value = null;
    lastSend.value = null;
    try {
      await createConversation();
    } catch (error) {
      agentError.value = errorFrom(error);
    }
  }

  async function send(input: AgentSendInput): Promise<boolean> {
    const text = input.text.trim();
    if (text === "" || working.value) return false;
    if (!configured.value) {
      agentError.value = {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "尚未配置模型。请在「模型设置」中新建配置并测试连接。",
      };
      return false;
    }
    generation += 1;
    const myGeneration = generation;
    abortStream();
    cancelIdleTimer();
    agentError.value = null;
    testResult.value = null;
    lastSend.value = { text, attachments: [...(input.attachments ?? [])] };
    run.value = {
      ...createAgentRunView(),
      phase: "starting",
      startedAt: Date.now(),
    };
    startClock();
    emitPhase("activating");
    try {
      if (conversation.value === null) await createConversation();
      const current = conversation.value;
      if (current === null) throw new Error("conversation unavailable");
      const started = await client.sendAgentMessage(current.id, {
        text,
        attachments: (input.attachments ?? []).map((item) => ({ kind: item.kind, name: item.name })),
        ...(input.thinking === undefined ? {} : { thinking: input.thinking }),
      });
      if (myGeneration !== generation) {
        // A stop or a newer send won the race; cancel the run we just created so
        // it cannot keep spending tokens in the background.
        void client.cancelAgentRun(started.runId).catch(() => undefined);
        return false;
      }
      run.value = {
        ...run.value,
        runId: started.runId,
        model: started.model,
        provider: started.providerId,
      };
      await refreshConversationQuietly();
      if (myGeneration !== generation) {
        void client.cancelAgentRun(started.runId).catch(() => undefined);
        return false;
      }
      streamController = new AbortController();
      const controller = streamController;
      await client.streamAgentRun(started.runId, {
        signal: controller.signal,
        onEvent: (event) => {
          if (myGeneration !== generation) return;
          const before = run.value;
          const next = reduceAgentEvent(before, event);
          if (next === before) return;
          run.value = next;
          if (next.phase === "requesting" || next.phase === "streaming") emitPhase("working");
        },
      });
      if (myGeneration !== generation) return false;
      streamController = null;
      if (!isTerminal(run.value.phase)) {
        // The SSE connection ended without a terminal event (network drop,
        // proxy timeout). Never leave the running aura stuck: report failure.
        const failure: AgentMessageError = {
          code: "STREAM_INTERRUPTED",
          message: "流式响应在完成前中断。",
        };
        run.value = { ...run.value, phase: "failed", error: failure, finishedAt: Date.now() };
        agentError.value = failure;
      }
      await finalizeRun(myGeneration);
      return true;
    } catch (error) {
      if (myGeneration !== generation) return false;
      if (error instanceof DOMException && error.name === "AbortError") return false;
      const failure = errorFrom(error);
      run.value = { ...run.value, phase: "failed", error: failure, finishedAt: Date.now() };
      agentError.value = failure;
      stopClock();
      emitPhase("idle");
      await refreshConversationQuietly();
      return false;
    }
  }

  async function finalizeRun(myGeneration: number): Promise<void> {
    const current = run.value;
    stopClock();
    if (myGeneration !== generation) return;
    if (current.phase === "failed") {
      agentError.value = current.error;
      emitPhase("idle");
    } else if (current.phase === "cancelled") {
      emitPhase("cancelled");
      idleTimer = setTimeout(() => {
        if (myGeneration === generation) emitPhase("idle");
      }, 260);
    } else {
      emitPhase("idle");
    }
    await refreshConversationQuietly();
    if (myGeneration !== generation) return;
    // The visible run is done; keep the final view for the usage chip but mark
    // it so components stop showing the progress card.
    run.value = {
      ...run.value,
      phase: current.phase === "completed" ? "completed" : current.phase,
    };
  }

  async function cancel(): Promise<void> {
    if (!working.value) return;
    const current = run.value;
    try {
      if (current.runId !== null) await client.cancelAgentRun(current.runId);
    } catch {
      // The SSE stream still ends with agent.cancelled; ignore the HTTP result.
    }
    generation += 1;
    abortStream();
    stopClock();
    run.value = { ...current, phase: "cancelled", finishedAt: Date.now() };
    emitPhase("cancelled");
    idleTimer = setTimeout(() => emitPhase("idle"), 260);
    await refreshConversationQuietly();
  }

  async function retry(): Promise<boolean> {
    const previous = lastSend.value;
    if (previous === null) return false;
    return send(previous);
  }

  async function saveProfile(input: AgentProfileInput, profileId?: string): Promise<boolean> {
    busy.value = true;
    try {
      settings.value = await client.saveAgentProfile(input, profileId);
      agentError.value = null;
      await refreshCapabilities();
      return true;
    } catch (error) {
      agentError.value = errorFrom(error);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function deleteProfile(profileId: string): Promise<boolean> {
    busy.value = true;
    try {
      settings.value = await client.deleteAgentProfile(profileId);
      await refreshCapabilities();
      return true;
    } catch (error) {
      agentError.value = errorFrom(error);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function activateProfile(profileId: string): Promise<boolean> {
    busy.value = true;
    try {
      settings.value = await client.activateAgentProfile(profileId);
      await refreshCapabilities();
      return true;
    } catch (error) {
      agentError.value = errorFrom(error);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function testConnection(input: AgentConnectionTestInput): Promise<AgentConnectionTestResult | null> {
    testing.value = true;
    testResult.value = null;
    try {
      testResult.value = await client.testAgentConnection(input);
      return testResult.value;
    } catch (error) {
      const failure = errorFrom(error);
      agentError.value = failure;
      testResult.value = {
        ok: false,
        message: failure.message,
        model: null,
        latencyMs: null,
        detail: failure.detail ?? null,
        profileId: input.profileId ?? null,
        capabilities: {
          streaming: false, tools: false, json_mode: false, usage_reporting: false,
          model_listing: false, max_context_tokens: null, supported_parameters: [],
        },
      };
      return testResult.value;
    } finally {
      testing.value = false;
    }
  }

  async function loadModels(profileId?: string): Promise<void> {
    modelsLoading.value = true;
    try {
      const result = await client.agentModels(profileId);
      models.value = result.models;
      modelsSupported.value = result.supported;
      modelsMessage.value = result.message;
    } catch (error) {
      models.value = [];
      modelsSupported.value = false;
      modelsMessage.value = "";
      agentError.value = errorFrom(error);
    } finally {
      modelsLoading.value = false;
    }
  }

  async function loadModelsForDraft(input: AgentConnectionTestInput): Promise<void> {
    modelsLoading.value = true;
    try {
      const result = await client.listAgentModelsForDraft(input);
      models.value = result.models;
      modelsSupported.value = result.supported;
      modelsMessage.value = result.message;
      // Not an error: compatible services often have no GET /models. The panel
      // shows the hint and the user types the model id manually.
      if (!result.supported) agentError.value = null;
    } catch (error) {
      models.value = [];
      modelsSupported.value = false;
      modelsMessage.value = "";
      agentError.value = errorFrom(error);
    } finally {
      modelsLoading.value = false;
    }
  }

  function clearError(): void {
    agentError.value = null;
  }

  function clearTestResult(): void {
    testResult.value = null;
  }

  onBeforeUnmount(() => {
    generation += 1;
    abortStream();
    stopClock();
    cancelIdleTimer();
  });

  return {
    // state
    providers,
    providersError,
    capabilityNote,
    settings,
    conversation,
    turns,
    run,
    phase,
    working,
    configured,
    activeProfile,
    capabilities,
    agentError,
    loading,
    busy,
    testing,
    testResult,
    models,
    modelsSupported,
    modelsMessage,
    modelsLoading,
    elapsed,
    mode,
    // actions
    initialize,
    refreshSettings,
    refreshProviders,
    refreshCapabilities,
    newConversation,
    send,
    cancel,
    retry,
    saveProfile,
    deleteProfile,
    activateProfile,
    testConnection,
    loadModels,
    loadModelsForDraft,
    setMode,
    clearError,
    clearTestResult,
    lastSend,
  };
}

export type AgentChat = ReturnType<typeof useAgentChat>;
