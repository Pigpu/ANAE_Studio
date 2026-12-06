import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from "node:http";
import type { AgentTaskService } from "../../agent-runtime/src/service.ts";
import type { AgentTaskRequest } from "../../agent-runtime/src/service.ts";
import { sourceOf } from "../../agent-runtime/src/service.ts";
import type { ModuleCatalogEntry } from "../../agent-runtime/src/provider.ts";
import { parseSoundPlan } from "../../agent-runtime/src/plan.ts";

/**
 * Minimal HTTP surface for the suggestion-only agent service. It deliberately
 * exposes no graph write route: this stage returns proposals, the editor builds
 * drafts, and applying a draft stays in the editor's own commit path.
 */

export interface ApiServerOptions {
  readonly service: AgentTaskService;
  readonly providerId: string;
  readonly mode: "mock" | "real";
  readonly allowCors?: boolean;
  /**
   * M4-08e: the local Studio entry accepts the validated plan and the prompt
   * variant. The standalone endpoints keep their old body shape and drop them.
   */
  readonly acceptPlan?: boolean;
  /** One-line structured logs; no request bodies, prompts or secrets. */
  readonly log?: (line: Record<string, unknown>) => void;
}

const maxBodyBytes = 256 * 1024;

function cors(res: ServerResponse): void {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
}

function json(res: ServerResponse, status: number, body: unknown, allowCors: boolean): void {
  if (allowCors) cors(res);
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > maxBodyBytes) throw new Error("request body is too large");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseCatalog(value: unknown): ModuleCatalogEntry[] | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return "graph.catalog must be an array";
  const entries: ModuleCatalogEntry[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    const path = `graph.catalog[${index}]`;
    if (!isRecord(entry)) return `${path} must be an object`;
    if (typeof entry.id !== "string" || entry.id.length === 0) return `${path}.id is required`;
    if (typeof entry.version !== "string" || entry.version.length === 0) return `${path}.version is required`;
    if (!Array.isArray(entry.inputs) || !Array.isArray(entry.outputs) || !Array.isArray(entry.parameters)) {
      return `${path} needs inputs, outputs and parameters arrays`;
    }
    const ports = (list: unknown[], prefix: string): Array<{ id: string; kind: string }> | string => {
      const parsed: Array<{ id: string; kind: string }> = [];
      for (let portIndex = 0; portIndex < list.length; portIndex += 1) {
        const port = list[portIndex];
        if (!isRecord(port) || typeof port.id !== "string" || typeof port.kind !== "string") {
          return `${prefix}[${portIndex}] needs id and kind`;
        }
        parsed.push({ id: port.id, kind: port.kind });
      }
      return parsed;
    };
    const inputs = ports(entry.inputs, `${path}.inputs`);
    if (typeof inputs === "string") return inputs;
    const outputs = ports(entry.outputs, `${path}.outputs`);
    if (typeof outputs === "string") return outputs;
    const parameters: ModuleCatalogEntry["parameters"][number][] = [];
    for (let parameterIndex = 0; parameterIndex < entry.parameters.length; parameterIndex += 1) {
      const parameter = entry.parameters[parameterIndex];
      const parameterPath = `${path}.parameters[${parameterIndex}]`;
      if (!isRecord(parameter) || typeof parameter.id !== "string"
        || typeof parameter.minimum !== "number" || typeof parameter.maximum !== "number"
        || typeof parameter.default !== "number" || typeof parameter.unit !== "string") {
        return `${parameterPath} needs id, minimum, maximum, default and unit`;
      }
      parameters.push({
        id: parameter.id, minimum: parameter.minimum, maximum: parameter.maximum,
        default: parameter.default, unit: parameter.unit,
      });
    }
    entries.push({ id: entry.id, version: entry.version, inputs, outputs, parameters });
  }
  return entries;
}

function parseTaskRequest(value: unknown, acceptPlan = false): AgentTaskRequest | string {
  if (!isRecord(value)) return "body must be a JSON object";
  if (typeof value.graphId !== "string" || value.graphId.length === 0) return "graphId is required";
  if (!Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0) return "expectedRevision must be a non-negative integer";
  if (typeof value.instruction !== "string" || value.instruction.trim().length === 0) return "instruction is required";
  const graph = value.graph;
  if (!isRecord(graph)) return "graph summary is required";
  if (typeof graph.graphId !== "string" || !Number.isSafeInteger(graph.revision) || !Number.isSafeInteger(graph.nodeCount)) {
    return "graph summary needs graphId, revision and nodeCount";
  }
  if (!Array.isArray(graph.modules) || graph.modules.some(module => typeof module !== "string")) {
    return "graph.modules must be a string array";
  }
  const catalog = parseCatalog(graph.catalog);
  if (typeof catalog === "string") return catalog;
  const output = graph.output;
  if (output !== null && (!isRecord(output) || typeof output.nodeId !== "string" || typeof output.portId !== "string")) {
    return "graph.output must be null or an endpoint";
  }
  const endpoint = output as { nodeId: string; portId: string } | null;
  const summary = {
    graphId: graph.graphId,
    revision: graph.revision as number,
    nodeCount: graph.nodeCount as number,
    modules: graph.modules as readonly string[],
    ...(catalog.length === 0 ? {} : { catalog }),
    output: endpoint === null ? null : { nodeId: endpoint.nodeId, portId: endpoint.portId },
  };
  let plan: AgentTaskRequest["plan"];
  if (acceptPlan && value.plan !== undefined) {
    const parsed = parseSoundPlan(value.plan, catalog);
    if (!parsed.ok) return `plan is invalid: ${parsed.error.message}`;
    plan = parsed.value;
  }
  let promptVersion: AgentTaskRequest["promptVersion"];
  if (acceptPlan && value.promptVersion !== undefined) {
    if (value.promptVersion !== "legacy" && value.promptVersion !== "features") return "promptVersion must be legacy or features";
    promptVersion = value.promptVersion;
  }
  return {
    graphId: value.graphId,
    expectedRevision: value.expectedRevision as number,
    instruction: value.instruction,
    graph: summary,
    ...(plan === undefined ? {} : { plan }),
    ...(promptVersion === undefined ? {} : { promptVersion }),
  };
}

export function createApiHandler(options: ApiServerOptions): RequestListener {
  const { service } = options;
  const allowCors = options.allowCors !== false;
  return (req, res) => {
    const send = (status: number, body: unknown) => json(res, status, body, allowCors);
    void (async () => {
      if (req.method === "OPTIONS") {
        if (allowCors) cors(res);
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      try {
        if (req.method === "GET" && path === "/healthz") {
          send(200, {
            ok: true,
            provider: options.providerId,
            mode: options.mode,
            source: sourceOf(options.mode, options.providerId),
            stage: "suggestions-only",
          });
          return;
        }
        if (req.method === "POST" && path === "/agent/tasks") {
          let body: unknown;
          try {
            body = await readJson(req);
          } catch {
            send(400, { error: { code: "INVALID_SCHEMA", message: "Body must be valid JSON under 256 KiB." } });
            return;
          }
          const request = parseTaskRequest(body, options.acceptPlan === true);
          if (typeof request === "string") {
            send(400, { error: { code: "INVALID_SCHEMA", message: request } });
            return;
          }
          const started = await service.start(request);
          if (!started.ok) {
            send(400, { error: started.error });
            return;
          }
          options.log?.({
            event: "task.created",
            taskId: started.value.taskId,
            source: sourceOf(options.mode, options.providerId),
            provider: options.providerId,
            mode: options.mode,
            graphId: request.graphId,
            revision: request.expectedRevision,
          });
          send(202, { taskId: started.value.taskId });
          return;
        }
        const match = path.match(/^\/agent\/tasks\/([^/]+)(\/events|\/cancel)?$/);
        if (match !== null) {
          const taskId = decodeURIComponent(match[1]!);
          const suffix = match[2] ?? "";
          if (req.method === "GET" && suffix === "") {
            const snapshot = service.snapshot(taskId);
            if (!snapshot.ok) {
              send(404, { error: snapshot.error });
              return;
            }
            const value = snapshot.value;
            if (options.acceptPlan === true || value.result?.usage === undefined) {
              send(200, value);
            } else {
              const { usage: _localUsage, ...result } = value.result;
              send(200, { ...value, result });
            }
            return;
          }
          if (req.method === "GET" && suffix === "/events") {
            const after = Number(url.searchParams.get("after") ?? "0");
            if (!Number.isSafeInteger(after) || after < 0) {
              send(400, { error: { code: "INVALID_SCHEMA", message: "after must be a non-negative integer." } });
              return;
            }
            const snapshot = service.snapshot(taskId);
            if (!snapshot.ok) {
              send(404, { error: snapshot.error });
              return;
            }
            send(200, { taskId, events: snapshot.value.events.filter(event => event.sequence > after) });
            return;
          }
          if (req.method === "POST" && suffix === "/cancel") {
            const cancelled = await service.cancel(taskId);
            if (!cancelled.ok) {
              send(404, { error: cancelled.error });
              return;
            }
            send(200, { taskId, cancelled: true });
            return;
          }
        }
        send(404, { error: { code: "NOT_FOUND", message: `No route for ${req.method ?? "GET"} ${path}.` } });
      } catch (error) {
        send(500, { error: { code: "INTERNAL", message: error instanceof Error ? error.message : "Unexpected error." } });
      }
    })();
  };
}

export function createApiServer(options: ApiServerOptions): Server {
  return createServer(createApiHandler(options));
}

export interface StartedApi {
  readonly server: Server;
  readonly port: number;
}

export async function startApiServer(options: ApiServerOptions & { readonly port: number; readonly host?: string }): Promise<StartedApi> {
  const server = createApiServer(options);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host ?? "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port;
  return { server, port };
}
