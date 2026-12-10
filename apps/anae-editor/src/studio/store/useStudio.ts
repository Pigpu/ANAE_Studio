import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import {
  createAneApiClient,
  type AneApiClient,
  type ModuleDefinition,
  type NodeInstance,
  type ParameterDefinition,
} from "../../../../../packages/anae-api-client/src/index.ts";
import { formatModuleDisplayName, translate, type Locale, type MessageKey } from "../../i18n/index.ts";
import { createBrowserAudioHost } from "./previewController.ts";
import {
  COMBINED_PROJECT_PATH,
  createStudioController,
  PLAIN_PROJECT_PATH,
  type StudioController,
  type StudioStateSnapshot,
} from "./projectStore.ts";

export type StudioTheme = "dark" | "light";

interface HarnessState {
  revision: number | null;
  cursor: number;
  sessionId: string | null;
  nodeCount: number;
  lastWavSha: string | null;
  playing: boolean;
  error: string | null;
}

type HarnessWindow = Window & {
  __migrationState?: HarnessState;
  __migrationClient?: AneApiClient;
  __migrationApiBase?: string;
};

function resolveApiBase(): string {
  const params = new URLSearchParams(window.location.search);
  const override = params.get("api");
  return override === null ? "" : override.trim();
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useStudio(previewAudioRef: Ref<HTMLAudioElement | null>) {
  const apiBase = resolveApiBase();
  const client: AneApiClient = apiBase === "" ? createAneApiClient() : createAneApiClient({ baseUrl: apiBase });
  const audioHost = createBrowserAudioHost(() => previewAudioRef.value);

  const initialLocale: Locale = (() => {
    try {
      const saved = window.localStorage.getItem("anae.locale");
      return saved === "en-US" ? "en-US" : "zh-CN";
    } catch {
      return "zh-CN";
    }
  })();

  const theme = ref<StudioTheme>(
    (() => {
      try {
        const saved = window.localStorage.getItem("anae.theme");
        return saved === "light" ? "light" : "dark";
      } catch {
        return "dark";
      }
    })(),
  );

  const controller: StudioController = createStudioController({
    client,
    audioHost,
    initialLocale,
    downloadBlob: triggerBrowserDownload,
  });

  const snapshot = ref<StudioStateSnapshot>(controller.snapshot());
  const harnessWindow = window as HarnessWindow;

  function publishHarnessState(current: StudioStateSnapshot): void {
    harnessWindow.__migrationState = {
      revision: current.authoritative.revision?.graphRevision ?? null,
      cursor: current.cursor,
      sessionId: current.authoritative.sessionId,
      nodeCount: current.authoritative.graph?.nodes.length ?? 0,
      lastWavSha: current.ephemeral.lastWavSha === "" ? null : current.ephemeral.lastWavSha,
      playing: current.animation.playing,
      error: current.ephemeral.error,
    };
  }

  const unsubscribe = controller.subscribe((next) => {
    snapshot.value = next;
    publishHarnessState(next);
  });

  watch(
    theme,
    (nextTheme) => {
      document.documentElement.setAttribute("data-theme", nextTheme);
      try {
        window.localStorage.setItem("anae.theme", nextTheme);
      } catch {
        // Ignore storage errors in restricted environments.
      }
    },
    { immediate: true },
  );

  function t(key: MessageKey, params?: Readonly<Record<string, string | number>>): string {
    return translate(snapshot.value.locale, key, params);
  }

  function moduleLabel(moduleId: string): string {
    return formatModuleDisplayName(snapshot.value.locale, moduleId);
  }

  function toggleLocale(): void {
    const next: Locale = snapshot.value.locale === "zh-CN" ? "en-US" : "zh-CN";
    controller.setLocale(next);
    try {
      window.localStorage.setItem("anae.locale", next);
    } catch {
      // Ignore storage errors.
    }
  }

  function toggleTheme(): void {
    theme.value = theme.value === "dark" ? "light" : "dark";
  }

  function moduleDefinitionFor(node: NodeInstance): ModuleDefinition | undefined {
    const modules = snapshot.value.authoritative.modules;
    const key = `${node.moduleId}@${node.moduleVersion}`;
    return (
      modules.find((mod) => `${mod.id}@${mod.version}` === key) ??
      modules.find((mod) => mod.id === node.moduleId)
    );
  }

  const nodes = computed(() => snapshot.value.authoritative.graph?.nodes ?? []);
  const connections = computed(() => snapshot.value.authoritative.graph?.connections ?? []);
  const selectedNode = computed<NodeInstance | null>(
    () => nodes.value.find((item) => item.id === snapshot.value.ephemeral.selectedNodeId) ?? null,
  );
  const selectedDefinition = computed<ModuleDefinition | null>(() =>
    selectedNode.value === null ? null : (moduleDefinitionFor(selectedNode.value) ?? null),
  );
  const selectedParameters = computed<readonly ParameterDefinition[]>(
    () => selectedDefinition.value?.parameters ?? [],
  );
  const selectedParameter = computed<ParameterDefinition | null>(
    () =>
      selectedParameters.value.find((item) => item.id === snapshot.value.ephemeral.selectedParameterId) ?? null,
  );

  onMounted(() => {
    harnessWindow.__migrationClient = client;
    harnessWindow.__migrationApiBase = client.baseUrl;
    publishHarnessState(snapshot.value);
    void controller.bootstrap();
  });

  onBeforeUnmount(() => {
    unsubscribe();
    void controller.dispose();
  });

  return {
    apiBaseLabel: client.baseUrl,
    snapshot,
    theme,
    nodes,
    connections,
    selectedNode,
    selectedDefinition,
    selectedParameters,
    selectedParameter,
    t,
    moduleLabel,
    moduleDefinitionFor,
    toggleLocale,
    toggleTheme,
    selectNode: (nodeId: string) => controller.selectNode(nodeId),
    selectParameter: (paramId: string) => controller.selectParameter(paramId),
    setParamInput: (value: string) => controller.setParamInput(value),
    setAgentPhase: (phase: StudioStateSnapshot["animation"]["agentPhase"]) => controller.setAgentPhase(phase),
    createPlainProject: () => void controller.createPlainProject(),
    openPlainProject: () => void controller.openProjectPath(PLAIN_PROJECT_PATH),
    openCombinedProject: () => void controller.openProjectPath(COMBINED_PROJECT_PATH),
    saveProject: () => void controller.saveProject(),
    reopenProject: () => void controller.reopenProject(),
    addModule: (moduleId: string) => void controller.addModule(moduleId),
    applyParameter: () => void controller.applyParameter(),
    commitNodeParameter: (nodeId: string, parameterId: string, value: number) =>
      void controller.commitNodeParameter(nodeId, parameterId, value),
    undoLastCommand: () => void controller.undo(),
    previewProject: () => void controller.preview(),
    stopPreview: () => controller.stopPreview(),
    exportProject: () => void controller.exportWav(),
  };
}
