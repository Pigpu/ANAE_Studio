import type { Endpoint, Id, Result, Version } from "../../contracts/src/index.ts";

/**
 * Shared agent tool vocabulary. The backend adapter validates model replies
 * with `parseProposal`; the editor validates the same structure again before
 * building a draft. Tool names are an explicit whitelist: anything else is
 * rejected, so a reply can never reach a default branch that changes the graph.
 */

export type AgentToolCall =
  | {
    readonly tool: "add-node";
    readonly nodeId: Id;
    readonly moduleId: Id;
    readonly moduleVersion: Version;
    readonly layerId?: Id;
    readonly parameters?: Readonly<Record<Id, number>>;
  }
  | { readonly tool: "connect"; readonly connectionId: Id; readonly from: Endpoint; readonly to: Endpoint }
  | { readonly tool: "set-output"; readonly output: Endpoint | null };

export interface AgentProposal {
  readonly tools: readonly AgentToolCall[];
}

export const agentToolNames = ["add-node", "connect", "set-output"] as const;

function failure(code: "INVALID_SCHEMA" | "UNSUPPORTED_CAPABILITY", message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isEndpoint(value: unknown): boolean {
  return isRecord(value) && isNonEmptyString(value.nodeId) && isNonEmptyString(value.portId);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) return key;
  }
  return null;
}

function validateTool(value: unknown, path: string): Result<AgentToolCall> {
  if (!isRecord(value)) return failure("INVALID_SCHEMA", `${path} is not an object`);
  if (typeof value.tool !== "string") return failure("INVALID_SCHEMA", `${path}.tool is missing`);
  switch (value.tool) {
    case "add-node": {
      const extra = onlyKeys(value, ["tool", "nodeId", "moduleId", "moduleVersion", "layerId", "parameters"]);
      if (extra !== null) return failure("INVALID_SCHEMA", `${path}.${extra} is not an add-node field`);
      if (!isNonEmptyString(value.nodeId)) return failure("INVALID_SCHEMA", `${path}.nodeId is missing`);
      if (!isNonEmptyString(value.moduleId)) return failure("INVALID_SCHEMA", `${path}.moduleId is missing`);
      if (!isNonEmptyString(value.moduleVersion)) return failure("INVALID_SCHEMA", `${path}.moduleVersion is missing`);
      if (value.layerId !== undefined && !isNonEmptyString(value.layerId)) return failure("INVALID_SCHEMA", `${path}.layerId is invalid`);
      if (value.parameters !== undefined) {
        if (!isRecord(value.parameters)) return failure("INVALID_SCHEMA", `${path}.parameters is not an object`);
        for (const [key, parameter] of Object.entries(value.parameters)) {
          if (typeof parameter !== "number" || !Number.isFinite(parameter)) {
            return failure("INVALID_SCHEMA", `${path}.parameters.${key} is not a finite number`);
          }
        }
      }
      return {
        ok: true,
        value: {
          tool: "add-node",
          nodeId: value.nodeId,
          moduleId: value.moduleId,
          moduleVersion: value.moduleVersion,
          ...(value.layerId === undefined ? {} : { layerId: value.layerId }),
          ...(value.parameters === undefined ? {} : { parameters: { ...(value.parameters as Record<Id, number>) } }),
        },
      };
    }
    case "connect": {
      const extra = onlyKeys(value, ["tool", "connectionId", "from", "to"]);
      if (extra !== null) return failure("INVALID_SCHEMA", `${path}.${extra} is not a connect field`);
      if (!isNonEmptyString(value.connectionId)) return failure("INVALID_SCHEMA", `${path}.connectionId is missing`);
      if (!isEndpoint(value.from)) return failure("INVALID_SCHEMA", `${path}.from needs nodeId and portId`);
      if (!isEndpoint(value.to)) return failure("INVALID_SCHEMA", `${path}.to needs nodeId and portId`);
      const from = value.from as Record<string, unknown>;
      const to = value.to as Record<string, unknown>;
      return {
        ok: true,
        value: {
          tool: "connect",
          connectionId: value.connectionId,
          from: { nodeId: from.nodeId as string, portId: from.portId as string },
          to: { nodeId: to.nodeId as string, portId: to.portId as string },
        },
      };
    }
    case "set-output": {
      const extra = onlyKeys(value, ["tool", "output"]);
      if (extra !== null) return failure("INVALID_SCHEMA", `${path}.${extra} is not a set-output field`);
      if (value.output !== null && !isEndpoint(value.output)) {
        return failure("INVALID_SCHEMA", `${path}.output needs nodeId and portId`);
      }
      const output = value.output as Record<string, unknown> | null;
      return {
        ok: true,
        value: {
          tool: "set-output",
          output: output === null ? null : { nodeId: output.nodeId as string, portId: output.portId as string },
        },
      };
    }
    default:
      return failure("UNSUPPORTED_CAPABILITY", `${path}.tool ${String(value.tool)} is not an approved tool`);
  }
}

/** Validate a bare tool list, for callers that already unwrapped the envelope. */
export function parseToolCalls(value: unknown): Result<readonly AgentToolCall[]> {
  if (!Array.isArray(value)) return failure("INVALID_SCHEMA", "tools must be an array");
  if (value.length === 0) return failure("INVALID_SCHEMA", "tools is empty");
  const tools: AgentToolCall[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const parsed = validateTool(value[index], `tools[${index}]`);
    if (!parsed.ok) return parsed;
    tools.push(parsed.value);
  }
  return { ok: true, value: tools };
}

/** Validate the proposal envelope a model is expected to return. */
export function parseProposal(value: unknown): Result<AgentProposal> {
  if (!isRecord(value)) return failure("INVALID_SCHEMA", "proposal must be an object with a tools array");
  const extra = onlyKeys(value, ["tools"]);
  if (extra !== null) return failure("INVALID_SCHEMA", `proposal.${extra} is not a proposal field`);
  const tools = parseToolCalls(value.tools);
  if (!tools.ok) return tools;
  return { ok: true, value: { tools: tools.value } };
}