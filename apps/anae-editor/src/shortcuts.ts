export type ShortcutAction = "undo" | "redo" | "copy" | "paste" | "delete";

export interface ShortcutKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface ShortcutContext {
  renameOpen: boolean;
  clearOpen: boolean;
  exportOpen: boolean;
  selectionSize: number;
  hasClipboard: boolean;
}

export function shortcutAction(key: ShortcutKey, context: ShortcutContext): ShortcutAction | null {
  if (context.renameOpen || context.clearOpen) return null;
  const modifier = key.ctrlKey || key.metaKey;
  const name = key.key.toLowerCase();
  if (modifier && name === "z" && !key.shiftKey) return "undo";
  if (modifier && (name === "y" || (name === "z" && key.shiftKey))) return "redo";
  if (context.exportOpen) return null;
  if (modifier && name === "c" && context.selectionSize > 0) return "copy";
  if (modifier && name === "v" && context.hasClipboard) return "paste";
  if (key.key === "Delete" && context.selectionSize > 0) return "delete";
  return null;
}