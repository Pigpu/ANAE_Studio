export type AgentAttachmentKind = "image" | "audio";

export type AgentMode = "manual" | "agent" | "advanced";

export type ModelProviderId = "openai" | "anthropic" | "gemini" | "deepseek" | "ollama" | "custom";

export interface ModelProviderOption {
  readonly id: ModelProviderId;
  readonly label: string;
  readonly defaultModel: string;
  readonly defaultBaseUrl: string;
}

export const MODEL_PROVIDERS: readonly ModelProviderOption[] = [
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4.1", defaultBaseUrl: "https://api.openai.com/v1" },
  { id: "anthropic", label: "Anthropic", defaultModel: "claude-sonnet-4-20250514", defaultBaseUrl: "https://api.anthropic.com" },
  { id: "gemini", label: "Google Gemini", defaultModel: "gemini-2.5-pro", defaultBaseUrl: "" },
  { id: "deepseek", label: "DeepSeek", defaultModel: "deepseek-reasoner", defaultBaseUrl: "https://api.deepseek.com/v1" },
  { id: "ollama", label: "Ollama (Local)", defaultModel: "qwen2.5-coder:14b", defaultBaseUrl: "http://127.0.0.1:11434/v1" },
  { id: "custom", label: "OpenAI Compatible", defaultModel: "", defaultBaseUrl: "" },
];

export interface AgentModelSettings {
  mode: AgentMode;
  provider: ModelProviderId;
  modelName: string;
  apiKey: string;
  baseUrl: string;
}

export function defaultAgentModelSettings(): AgentModelSettings {
  return {
    mode: "agent",
    provider: "openai",
    modelName: "gpt-4.1",
    apiKey: "",
    baseUrl: "",
  };
}

export interface AgentAttachment {
  readonly id: string;
  readonly kind: AgentAttachmentKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewUrl?: string;
}

export interface AgentThoughtItem {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly status: "thinking" | "done";
}

export interface AgentHistoryEntry {
  readonly id: string;
  readonly prompt: string;
  readonly attachments: readonly AgentAttachment[];
  readonly mode: AgentMode;
  readonly statusLabel: string;
  readonly elapsedSeconds: number;
  readonly thoughts: readonly AgentThoughtItem[];
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
