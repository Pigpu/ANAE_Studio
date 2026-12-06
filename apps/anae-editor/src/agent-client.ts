/**
 * Editor entry for the shared Agent task client. Studio and the editor use the
 * same package (`packages/agent-client`); this file only re-exports it so the
 * editor's imports stay stable.
 */
export * from "../../../packages/agent-client/src/index.ts";
export * from "../../../packages/agent-client/src/progress.ts";