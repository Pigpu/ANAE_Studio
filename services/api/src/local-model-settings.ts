import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";
import {
  deepseekBaseUrl, deepseekDefaultModel, localAgentPath, localModelSettingsPath, qwenBeijingBaseUrl, qwenDefaultModel,
  type LocalModelSettings, type ModelProviderKey,
} from "../../../packages/agent-client/src/local-model-settings.ts";
import { createOpenAiCompatibleProvider, qwenOmniTextRequest, readQwenOmniText } from "../../agent-runtime/src/provider.ts";
import { requestSoundPlan } from "../../agent-runtime/src/plan.ts";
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

interface Store {
  readonly active: ModelProviderKey;
  readonly thinking: boolean;
  readonly profiles: Record<ModelProviderKey, Profile>;
}

const endpoints: Record<ModelProviderKey, string> = { qwen: qwenBeijingBaseUrl, deepseek: deepseekBaseUrl };
const defaultModels: Record<ModelProviderKey, string> = { qwen: qwenDefaultModel, deepseek: deepseekDefaultModel };
const validModel = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(value);
const validKey = (value: unknown): value is string => typeof value === "string" && /^[!-~]{1,1024}$/.test(value);
const isProvider = (value: unknown): value is ModelProviderKey => value === "qwen" || value === "deepseek";

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function requestBody(req: IncomingMessage, limit = 4096): Promise<Record<string, unknown>> {
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    text += String(chunk);
    if (text.length > limit) throw new Error("Request is too large.");
  }
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid settings.");
  return value as Record<string, unknown>;
}

function emptyProfile(key: ModelProviderKey): Profile {
  return { model: defaultModels[key], apiKey: "", remembered: false };
}

/** Private single-user routes mounted by the opt-in Studio dev server. */
export async function createLocalModelRoutes(options: Options) {
  const fetchModel = options.fetchModel ?? fetch;
  // Same redacted shape as the standalone real entry: one timestamped JSON line
  // per task event. The sink is injectable so tests can assert the fields.
  const sink = options.log ?? ((line: Record<string, unknown>) => { console.log(JSON.stringify(line)); });
  const log = (line: Record<string, unknown>) => sink({ at: new Date().toISOString(), ...line });
  let store: Store = { active: "qwen", thinking: false, profiles: { qwen: emptyProfile("qwen"), deepseek: emptyProfile("deepseek") } };
  let loadFailed = false;

  function applySaved(value: Record<string, unknown>): Store {
    if (value.version === 1) {
      // The old Qwen-only file keeps working; it becomes the Qwen profile.
      if (value.baseUrl !== qwenBeijingBaseUrl || !validModel(value.model)
        || (value.protectedKey !== undefined && typeof value.protectedKey !== "string")) {
        throw new Error("Unrecognized profile.");
      }
      return {
        active: "qwen",
        thinking: false,
        profiles: {
          qwen: { model: value.model, apiKey: typeof value.protectedKey === "string" ? value.protectedKey : "", remembered: false },
          deepseek: emptyProfile("deepseek"),
        },
      };
    }
    if (value.version !== 2 || typeof value.active !== "string" || !isProvider(value.active)
      || typeof value.thinking !== "boolean" || typeof value.profiles !== "object" || value.profiles === null) {
      throw new Error("Unrecognized profile.");
    }
    const profiles = value.profiles as Record<string, unknown>;
    const read = (key: ModelProviderKey): { model: string; protectedKey?: string } => {
      const profile = profiles[key];
      if (profile === undefined) return { model: defaultModels[key] };
      if (profile === null || typeof profile !== "object") throw new Error("Unrecognized profile.");
      const record = profile as Record<string, unknown>;
      if (!validModel(record.model)) throw new Error("Unrecognized profile.");
      if (record.protectedKey !== undefined && typeof record.protectedKey !== "string") throw new Error("Unrecognized profile.");
      return { model: record.model, ...(typeof record.protectedKey === "string" ? { protectedKey: record.protectedKey } : {}) };
    };
    const qwen = read("qwen");
    const deepseek = read("deepseek");
    return {
      active: value.active,
      thinking: value.thinking,
      profiles: {
        qwen: { model: qwen.model, apiKey: qwen.protectedKey ?? "", remembered: false },
        deepseek: { model: deepseek.model, apiKey: deepseek.protectedKey ?? "", remembered: false },
      },
    };
  }

  try {
    const saved = JSON.parse(await readFile(options.settingsFile, "utf8")) as Record<string, unknown>;
    // v1 kept one encrypted blob; v2 keeps one per provider. Both are unwrapped
    // through the same Windows DPAPI protection before they reach memory.
    const migrated = applySaved(saved);
    const qwenKey = await decryptKey(saved, migrated.profiles.qwen.apiKey);
    const deepseekKey = saved.version === 2 ? await decryptKey(saved, migrated.profiles.deepseek.apiKey) : "";
    store = {
      active: migrated.active,
      thinking: migrated.thinking,
      profiles: {
        qwen: { model: migrated.profiles.qwen.model, apiKey: qwenKey, remembered: qwenKey !== "" },
        deepseek: { model: migrated.profiles.deepseek.model, apiKey: deepseekKey, remembered: deepseekKey !== "" },
      },
    };
  } catch (error) {
    loadFailed = (error as NodeJS.ErrnoException)?.code !== "ENOENT";
  }

  async function decryptKey(saved: Record<string, unknown>, encrypted: string): Promise<string> {
    if (encrypted === "") return "";
    const apiKey = await options.protection?.decrypt(encrypted);
    if (apiKey === undefined) {
      if (options.protection === undefined) throw new Error("Credential protection is unavailable.");
      throw new Error("Saved credential cannot be opened.");
    }
    if (!validKey(apiKey)) throw new Error("Invalid saved credential.");
    return apiKey;
  }

  function status(): LocalModelSettings {
    const active = store.profiles[store.active];
    return {
      provider: store.active,
      baseUrl: endpoints[store.active],
      model: active.model,
      configured: active.apiKey !== "",
      remembered: active.remembered,
      canRemember: options.protection !== undefined,
      loadFailed,
      thinking: store.thinking,
      profiles: {
        qwen: { configured: store.profiles.qwen.apiKey !== "", model: store.profiles.qwen.model },
        deepseek: { configured: store.profiles.deepseek.apiKey !== "", model: store.profiles.deepseek.model },
      },
    };
  }

  async function save(next: Store): Promise<void> {
    const encrypt = async (profile: Profile): Promise<string | undefined> => {
      if (!profile.remembered) return undefined;
      const protectedKey = await options.protection?.encrypt(profile.apiKey);
      if (protectedKey === undefined) throw new Error("Credential protection is unavailable.");
      return protectedKey;
    };
    const qwenKey = await encrypt(next.profiles.qwen);
    const deepseekKey = await encrypt(next.profiles.deepseek);
    const temporary = `${options.settingsFile}.${randomUUID()}.tmp`;
    await mkdir(dirname(options.settingsFile), { recursive: true });
    try {
      await writeFile(temporary, JSON.stringify({
        version: 2,
        active: next.active,
        thinking: next.thinking,
        profiles: {
          qwen: { baseUrl: qwenBeijingBaseUrl, model: next.profiles.qwen.model, ...(qwenKey === undefined ? {} : { protectedKey: qwenKey }) },
          deepseek: { baseUrl: deepseekBaseUrl, model: next.profiles.deepseek.model, ...(deepseekKey === undefined ? {} : { protectedKey: deepseekKey }) },
        },
      }), { flag: "wx", mode: 0o600 });
      await rename(temporary, options.settingsFile);
    } finally {
      await rm(temporary, { force: true });
    }
    store = next;
    loadFailed = false;
  }

  /** One chat round-trip against the chosen provider's official endpoint. */
  async function testConnection(provider: ModelProviderKey, model: string, apiKey: string): Promise<string | undefined> {
    const baseUrl = endpoints[provider];
    try {
      const response = await fetchModel(`${baseUrl}/chat/completions`, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          model, messages: [{ role: "user", content: "Reply only with OK." }],
          ...(provider === "qwen" ? qwenOmniTextRequest : { stream: false, thinking: { type: "disabled" } }),
          max_tokens: 32,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const label = provider === "qwen" ? "北京模型服务" : "DeepSeek";
        return response.status === 401 || response.status === 403
          ? `${label}拒绝了密钥或调用权限（HTTP ${response.status}）。`
          : `${label}返回 HTTP ${response.status}。请核对模型名和模型权限。`;
      }
      if (provider === "qwen") {
        const reply = await readQwenOmniText(response).catch(() => undefined);
        return reply?.content.trim() ? undefined : "模型服务未返回完整的文本。";
      }
      const body = await response.json().catch(() => undefined) as { choices?: { message?: { content?: unknown } }[] } | undefined;
      const content = body?.choices?.[0]?.message?.content;
      return typeof content === "string" && content.trim().length > 0 ? undefined : "DeepSeek 未返回完整的文本。";
    } catch {
      return "无法连接模型服务，或请求已超时。请检查网络后重试。";
    }
  }

  /** The provider for the active profile; read on every call so a switch is new-task only. */
  /**
   * The build call keeps the provider's normal shape; the plan call asks for a
   * JSON object body so a low-effort thinking run cannot answer in prose.
   */
  function providerFor(kind: "build" | "plan" = "build") {
    const active = store.active;
    const { model, apiKey } = store.profiles[active];
    const plan = kind === "plan";
    return createOpenAiCompatibleProvider({
      baseUrl: endpoints[active], model, apiKey, timeoutMs: 29000, fetchImpl: fetchModel,
      ...(active === "qwen"
        ? { qwenOmniText: true, ...(plan ? { jsonMode: true } : {}) }
        : { jsonMode: true, thinkingParam: true }),
    });
  }

  const service = new AgentTaskService({
    mode: "real",
    timeoutMs: 30000,
    provider: {
      id: "openai-compatible",
      complete(input) {
        return providerFor().complete(input);
      },
      completeText(input, systemPrompt) {
        return providerFor().completeText!(input, systemPrompt);
      },
    },
    onTerminal: snapshot => log(taskTerminalLogLine(snapshot)),
  });
  const agent = createApiHandler({ service, providerId: store.active, mode: "real", allowCors: false, log, acceptPlan: true });
  let writing = false;

  /** M4-08b isolated entry: plan before build, no public contract involved. */
  async function planResponse(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST") { json(res, 405, { ok: false, error: { code: "INVALID_SCHEMA", message: "只接受 POST。" } }); return; }
    if (store.profiles[store.active].apiKey === "") {
      json(res, 503, { ok: false, error: { code: "UNSUPPORTED_CAPABILITY", message: "请先在「模型设置」中配置 API Key。" } });
      return;
    }
    const body = await requestBody(req, 64 * 1024).catch(() => undefined);
    const instruction = typeof body?.instruction === "string" ? body.instruction.trim() : "";
    const graph = body?.graph;
    // M4-20b: thinking only raises the plan step; the build stays on the normal
    // effort. The flag is per request so a settings change never lands mid-task.
    const thinking = body?.thinking === true;
    if (instruction.length === 0 || instruction.length > 2000 || typeof graph !== "object" || graph === null) {
      json(res, 400, { ok: false, error: { code: "INVALID_SCHEMA", message: "请提供 instruction 和 graph 摘要。" } });
      return;
    }
    const controller = new AbortController();
    const selectedProvider = store.active;
    // M4-20b: the plan call asks for a JSON object body, so a low-effort
    // thinking run cannot answer in prose.
    const provider = providerFor("plan");
    const cancel = () => controller.abort();
    res.once("close", cancel);
    const reply = await requestSoundPlan(provider, {
      instruction, graph: graph as never, signal: controller.signal,
      reasoningEffort: thinking ? "low" : "none",
    }).finally(() => res.off("close", cancel));
    if (res.destroyed) return;
    if (!reply.ok) {
      json(res, 200, { ok: false, error: reply.error });
      return;
    }
    json(res, 200, {
      ok: true, plan: reply.value.plan, model: reply.value.model, latencyMs: reply.value.latencyMs,
      provider: selectedProvider,
      mode: thinking ? "thinking:low" : "thinking:off",
      ...(reply.value.usage === undefined ? {} : { usage: reply.value.usage }),
    });
  }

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
    if (path === `${localAgentPath}/plan`) {
      await planResponse(req, res);
      return;
    }
    if (isAgent) {
      if (req.method === "POST" && path === `${localAgentPath}/agent/tasks` && store.profiles[store.active].apiKey === "") {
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
        const active = store.profiles[store.active];
        await save({
          ...store,
          profiles: { ...store.profiles, [store.active]: { ...active, apiKey: "", remembered: false } },
        });
      } else {
        if (req.headers["content-type"]?.split(";", 1)[0] !== "application/json") {
          json(res, 415, { message: "配置必须使用 JSON 格式。" });
          return;
        }
        const body = await requestBody(req).catch(() => undefined);
        if (body === undefined) { json(res, 400, { message: "请填写有效的模型名和 API Key。" }); return; }
        const provider = body.provider === undefined ? store.active : body.provider;
        if (!isProvider(provider)) { json(res, 400, { message: "未知的模型服务。" }); return; }
        const current = store.profiles[provider];
        const model = typeof body.model === "string" ? body.model.trim() : undefined;
        const key = typeof body.apiKey === "string" ? body.apiKey.trim() : undefined;
        const remembering = typeof body.remember === "boolean" ? body.remember : current.remembered;
        const thinking = typeof body.thinking === "boolean" ? body.thinking : store.thinking;
        const credentialsChanged = model !== undefined || (key !== undefined && key !== "");
        if (credentialsChanged) {
          const nextModel = model ?? current.model;
          const nextKey = key !== undefined && key !== "" ? key : current.apiKey;
          if (!validModel(nextModel) || !validKey(nextKey)) {
            json(res, 400, { message: "请填写有效的模型名和 API Key。" });
            return;
          }
          if (remembering && options.protection === undefined) {
            json(res, 409, { message: "本机无法保护已保存的密钥，请取消勾选「记住密钥」。" });
            return;
          }
          const issue = await testConnection(provider, nextModel, nextKey);
          if (issue !== undefined) { json(res, 502, { message: issue }); return; }
          await save({
            active: provider,
            thinking,
            profiles: {
              ...store.profiles,
              [provider]: { model: nextModel, apiKey: nextKey, remembered: remembering },
            },
          });
        } else {
          // Preference-only update: provider switch or the thinking flag.
          await save({ active: provider, thinking, profiles: store.profiles });
        }
      }
      json(res, 200, status());
    } catch {
      json(res, 500, { message: "本机设置未能写入，请检查系统凭据保护和目录权限。" });
    } finally {
      writing = false;
    }
  };
}
