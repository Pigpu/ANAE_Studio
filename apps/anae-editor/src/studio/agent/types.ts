/**
 * Shared presentation types for the Studio agent chat.
 *
 * Provider/model settings are owned by the backend now (M3-01): the browser
 * holds no API key and no provider list of its own. What remains here are the
 * attachment and thought-stream shapes the existing panels already render.
 */

export type AgentAttachmentKind = "image" | "audio";

/** Work modes shown in the settings panel. Only `manual` disables the chat. */
export type AgentMode = "manual" | "agent" | "advanced";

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

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
