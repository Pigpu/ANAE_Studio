import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AgentTaskService } from "../../agent-runtime/src/service.ts";
import type { AgentTaskRequest } from "../../agent-runtime/src/service.ts";

/**
 * Minimal HTTP surface for the suggestion-only agent service. It deliberately
 * exposes no graph write route: this stage returns proposals, the editor builds
 * drafts, and applying a draft stays in the editor's own commit path.
 */

export interface ApiServerOptions {
  readonly service: AgentTaskService;
  readonly providerId: string;
  readonly mode: "mock" | "real";
}

const maxBodyBytes = 256 * 1024;

function cors(res: ServerResponse): void {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  cors(res);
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

function parseTaskRequest(value: unknown): AgentTaskRequest | string {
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
  const output = graph.output;
  if (output !== null && (!isRecord(output) || typeof output.nodeId !== "string" || typeof output.portId !== "string")) {
    return "graph.output must be null or an endpoint";
  }
  const endpoint = output as { nodeId: string; portId: string } | null;
  return {
    graphId: value.graphId,
    expectedRevision: value.expectedRevision as number,
    instruction: value.instruction,
    graph: {
      graphId: graph.graphId,
      revision: graph.revision as number,
      nodeCount: graph.nodeCount as number,
      modules: graph.modules as readonly string[],
      output: endpoint === null ? null : { nodeId: endpoint.nodeId, portId: endpoint.portId },
    },
  };
}

export function createApiServer(options: ApiServerOptions): Server {
  const { service } = options;
  return createServer((req, res) => {
    void (async () => {
      if (req.method === "OPTIONS") {
        cors(res);
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      try {
        if (req.method === "GET" && path === "/healthz") {
          json(res, 200, { ok: true, provider: options.providerId, mode: options.mode, stage: "suggestions-only" });
          return;
        }
        if (req.method === "POST" && path === "/agent/tasks") {
          let body: unknown;
          try {
            body = await readJson(req);
          } catch {
            json(res, 400, { error: { code: "INVALID_SCHEMA", message: "Body must be valid JSON under 256 KiB." } });
            return;
          }
          const request = parseTaskRequest(body);
          if (typeof request === "string") {
            json(res, 400, { error: { code: "INVALID_SCHEMA", message: request } });
            return;
          }
          const started = await service.start(request);
          if (!started.ok) {
            json(res, 400, { error: started.error });
            return;
          }
          json(res, 202, { taskId: started.value.taskId });
          return;
        }
        const match = path.match(/^\/agent\/tasks\/([^/]+)(\/events|\/cancel)?$/);
        if (match !== null) {
          const taskId = decodeURIComponent(match[1]!);
          const suffix = match[2] ?? "";
          if (req.method === "GET" && suffix === "") {
            const snapshot = service.snapshot(taskId);
            if (!snapshot.ok) {
              json(res, 404, { error: snapshot.error });
              return;
            }
            json(res, 200, snapshot.value);
            return;
          }
          if (req.method === "GET" && suffix === "/events") {
            const after = Number(url.searchParams.get("after") ?? "0");
            if (!Number.isSafeInteger(after) || after < 0) {
              json(res, 400, { error: { code: "INVALID_SCHEMA", message: "after must be a non-negative integer." } });
              return;
            }
            const snapshot = service.snapshot(taskId);
            if (!snapshot.ok) {
              json(res, 404, { error: snapshot.error });
              return;
            }
            json(res, 200, { taskId, events: snapshot.value.events.filter(event => event.sequence > after) });
            return;
          }
          if (req.method === "POST" && suffix === "/cancel") {
            const cancelled = await service.cancel(taskId);
            if (!cancelled.ok) {
              json(res, 404, { error: cancelled.error });
              return;
            }
            json(res, 200, { taskId, cancelled: true });
            return;
          }
        }
        json(res, 404, { error: { code: "NOT_FOUND", message: `No route for ${req.method ?? "GET"} ${path}.` } });
      } catch (error) {
        json(res, 500, { error: { code: "INTERNAL", message: error instanceof Error ? error.message : "Unexpected error." } });
      }
    })();
  });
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