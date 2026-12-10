export type AgentAttachmentKind = "image" | "audio";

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
