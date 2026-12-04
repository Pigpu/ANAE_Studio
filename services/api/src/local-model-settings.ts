import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";
import {
  localAgentPath, localModelSettingsPath, qwenBeijingBaseUrl, qwenDefaultModel, type LocalModelSettings,
} from "../../../packages/agent-client/src/local-model-settings.ts";
import { createOpenAiCompatibleProvider, qwenOmniTextRequest, readQwenOmniText } from "../../agent-runtime/src/provider.ts";
import { AgentTaskService } from "../../agent-runtime/src/service.ts";
import { createApiHandler } from "./server.ts";
import { taskTerminalLogLine } from "./task-log.ts";
import type { CredentialProtection } from "./windows-model-credentials.ts";

interface Options {
  readonly settingsFile: string;
  readonly protection?: CredentialProtection;
  readonly fetchModel?: typeof fetch;
  /** Injected in tests; defaults to one JSON line on the dev server console. */
  readonly log?: (line: Record<string, unknown>) => void;
}

interface Profile {
  readonly model: string;
  readonly apiKey: string;
  readonly remembered: boolean;
}

const providerId = "openai-compatible";
const validModel = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(value);
const validKey = (value: unknown): value is string => typeof value === "string" && /^[!-~]{1,1024}$/.test(value);

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function requestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    text += String(chunk);
    if (text.length > 4096) throw new Error("Settings request is too large.");
  }
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid settings.");
  return value as Record<string, unknown>;
}

/** Private single-user routes mounted by the opt-in Studio dev server. */
export async function createLocalModelRoutes(options: Options) {
  const fetchModel = options.fetchModel ?? fetch;
  // Same redacted shape as the standalone real entry: one timestamped JSON line
  // per task event. The sink is injectable so tests can assert the fields.
  const sink = options.log ?? ((line: Record<string, unknown>) => { console.log(JSON.stringify(line)); });
  const log = (line: Record<string, unknown>) => sink({ at: new Date().toISOString(), ...line });
  let profile: Profile = { model: qwenDefaultModel, apiKey: "", remembered: false };
  let loadFailed = false;
  try {
    const saved = JSON.parse(await readFile(options.settingsFile, "utf8")) as {
      version?: unknown; baseUrl?: unknown; model?: unknown; protectedKey?: unknown;
    };
    if (saved.version !== 1 || saved.baseUrl !== qwenBeijingBaseUrl || !validModel(saved.model)
      || (saved.protectedKey !== undefined && typeof saved.protectedKey !== "string")) {
      throw new Error("Unrecognized profile.");
    }
    const apiKey = typeof saved.protectedKey === "string" ? await options.protection?.decrypt(saved.protectedKey) : "";
    if (apiKey !== "" && !validKey(apiKey)) throw new Error("Invalid saved credential.");
    profile = { model: saved.model, apiKey, remembered: apiKey !== "" };
  } catch (error) {
    loadFailed = (error as NodeJS.ErrnoException)?.code !== "ENOENT";
  }

  function status(): LocalModelSettings {
    return {
      provider: providerId, baseUrl: qwenBeijingBaseUrl, model: profile.model,
      configured: profile.apiKey !== "", remembered: profile.remembered,
      canRemember: options.protection !== undefined, loadFailed,
    };
  }

  async function save(next: Profile): Promise<void> {
    const protectedKey = next.remembered ? await options.protection?.encrypt(next.apiKey) : undefined;
    if (next.remembered && !protectedKey) throw new Error("Credential protection is unavailable.");
    const temporary = `${options.settingsFile}.${randomUUID()}.tmp`;
    await mkdir(dirname(options.settingsFile), { recursive: true });
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, baseUrl: qwenBeijingBaseUrl, model: next.model, protectedKey }), {
        flag: "wx", mode: 0o600,
      });
      await rename(temporary, options.settingsFile);
    } finally {
      await rm(temporary, { force: true });
    }
    profile = next;
    loadFailed = false;
  }

  async function testConnection(model: string, apiKey: string): Promise<string | undefined> {
    try {
      const response = await fetchModel(`${qwenBeijingBaseUrl}/chat/completions`, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          model, messages: [{ role: "user", content: "Reply only with OK." }],
          ...qwenOmniTextRequest, max_tokens: 32,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return response.status === 401 || response.status === 403
          ? `北京模型服务拒绝了密钥或调用权限（HTTP ${response.status}）。`
          : `模型服务返回 HTTP ${response.status}。请核对模型名和模型权限。`;
      }
      const reply = await readQwenOmniText(response).catch(() => undefined);
      return reply?.content.trim() ? undefined : "模型服务未返回完整的文本。";
    } catch {
      return "无法连接模型服务，或请求已超时。请检查网络后重试。";
    }
  }

  const service = new AgentTaskService({
    mode: "real",
    timeoutMs: 30000,
    provider: {
      id: providerId,
      complete(input) {
        const { model, apiKey } = profile;
        return createOpenAiCompatibleProvider({
          baseUrl: qwenBeijingBaseUrl, model, apiKey, timeoutMs: 29000, fetchImpl: fetchModel, qwenOmniText: true,
        }).complete(input);
      },
    },
    onTerminal: snapshot => log(taskTerminalLogLine(snapshot)),
  });
  const agent = createApiHandler({ service, providerId, mode: "real", allowCors: false, log });
  let writing = false;

  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const path = req.url?.split("?", 1)[0] ?? "";
    const isSettings = path === localModelSettingsPath;
    const isAgent = path.startsWith(`${localAgentPath}/`);
    if (!isSettings && !isAgent) { next(); return; }

    const authority = `127.0.0.1:${req.socket.localPort}`;
    const origin = `http://${authority}`;
    const originHeader = req.headers.origin;
    if (req.socket.localAddress !== "127.0.0.1" || req.headers.host !== authority
      || (originHeader !== undefined && originHeader !== origin)
      || (req.method !== "GET" && originHeader !== origin)
      || (req.headers["sec-fetch-site"] !== undefined && req.headers["sec-fetch-site"] !== "same-origin"
        && req.headers["sec-fetch-site"] !== "none")) {
      json(res, 403, { message: "此入口只接受同源的本机请求。" });
      return;
    }
    if (isAgent) {
      if (req.method === "POST" && path === `${localAgentPath}/agent/tasks` && !profile.apiKey) {
        json(res, 503, { error: { code: "UNSUPPORTED_CAPABILITY", message: "请先在「模型设置」中配置 API Key。" } });
        return;
      }
      req.url = req.url!.slice(localAgentPath.length);
      agent(req, res);
      return;
    }
    if (req.method === "GET") { json(res, 200, status()); return; }
    if (req.method !== "PUT" && req.method !== "DELETE") { json(res, 405, { message: "不支持此操作。" }); return; }
    if (writing) { json(res, 409, { message: "模型设置正在更新，请稍后重试。" }); return; }
    writing = true;
    try {
      if (req.method === "DELETE") {
        await save({ model: profile.model, apiKey: "", remembered: false });
      } else {
        if (req.headers["content-type"]?.split(";", 1)[0] !== "application/json") {
          json(res, 415, { message: "配置必须使用 JSON 格式。" });
          return;
        }
        const body = await requestBody(req).catch(() => undefined);
        const model = typeof body?.model === "string" ? body.model.trim() : undefined;
        const key = typeof body?.apiKey === "string" ? body.apiKey.trim() || profile.apiKey : undefined;
        if (!validModel(model) || !validKey(key) || typeof body?.remember !== "boolean") {
          json(res, 400, { message: "请填写有效的模型名和 API Key。" });
          return;
        }
        if (body.remember && options.protection === undefined) {
          json(res, 409, { message: "本机无法保护已保存的密钥，请取消勾选「记住密钥」。" });
          return;
        }
        const issue = await testConnection(model, key);
        if (issue !== undefined) { json(res, 502, { message: issue }); return; }
        await save({ model, apiKey: key, remembered: body.remember });
      }
      json(res, 200, status());
    } catch {
      json(res, 500, { message: "本机设置未能写入，请检查系统凭据保护和目录权限。" });
    } finally {
      writing = false;
    }
  };
}
