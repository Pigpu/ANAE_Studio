/**
 * Localised user-facing text for every public agent error code.
 *
 * The backend message is a fallback for codes this build does not know (for
 * example a newer service); the code is what the UI must translate, because the
 * same failure can arrive in three languages.
 */

import type { MessageKey } from "../../i18n/index.ts";

export const AGENT_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  INVALID_REQUEST: "agent.error.INVALID_REQUEST",
  URL_NOT_ALLOWED: "agent.error.URL_NOT_ALLOWED",
  PROVIDER_NOT_CONFIGURED: "agent.error.PROVIDER_NOT_CONFIGURED",
  API_KEY_MISSING: "agent.error.API_KEY_MISSING",
  API_KEY_INVALID: "agent.error.API_KEY_INVALID",
  MODEL_NOT_FOUND: "agent.error.MODEL_NOT_FOUND",
  PROFILE_NOT_FOUND: "agent.error.PROFILE_NOT_FOUND",
  CONVERSATION_NOT_FOUND: "agent.error.CONVERSATION_NOT_FOUND",
  RUN_NOT_FOUND: "agent.error.RUN_NOT_FOUND",
  RUN_ACTIVE: "agent.error.RUN_ACTIVE",
  CREDENTIAL_STORAGE_UNAVAILABLE: "agent.error.CREDENTIAL_STORAGE_UNAVAILABLE",
  PROVIDER_UNREACHABLE: "agent.error.PROVIDER_UNREACHABLE",
  CONNECT_TIMEOUT: "agent.error.CONNECT_TIMEOUT",
  READ_TIMEOUT: "agent.error.READ_TIMEOUT",
  RATE_LIMITED: "agent.error.RATE_LIMITED",
  PROVIDER_ERROR: "agent.error.PROVIDER_ERROR",
  CONTEXT_LENGTH_EXCEEDED: "agent.error.CONTEXT_LENGTH_EXCEEDED",
  UNSUPPORTED_CAPABILITY: "agent.error.UNSUPPORTED_CAPABILITY",
  INVALID_RESPONSE: "agent.error.INVALID_RESPONSE",
  STREAM_INTERRUPTED: "agent.error.STREAM_INTERRUPTED",
  CANCELLED: "agent.error.CANCELLED",
  INTERNAL: "agent.error.INTERNAL",
};

export function agentErrorKey(code: string | undefined | null): MessageKey | null {
  if (code === undefined || code === null || code === "") return null;
  return AGENT_ERROR_KEYS[code] ?? null;
}
