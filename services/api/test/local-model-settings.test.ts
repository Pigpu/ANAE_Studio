import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  deepseekBaseUrl, deepseekDefaultModel, localAgentPath, localModelSettingsPath, qwenBeijingBaseUrl, qwenDefaultModel,
} from "../../../packages/agent-client/src/local-model-settings.ts";
import { createLocalModelRoutes } from "../src/local-model-settings.ts";

/**
 * M4-20b/M4-20c: two providers, two stored credentials, one thinking preference.
 * The stubs prove the transport; the real DeepSeek call stays pending.
 */

function qwenStream(content: string): Response {
  const fragments = [content.slice(0, 1), content.slice(1)];
  const events = [
    ...fragments.map(part => ({ model: qwenDefaultModel, choices: [{ delta: { content: part } }] })),
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } },
  ];
  const chunks = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(chunks.slice(0, 9)));
      controller.enqueue(encoder.encode(chunks.slice(9)));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

test("local settings verify the key, protect it on disk, restore it and forward Agent requests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "anae-model-settings-"));
  const settingsFile = join(directory, "settings.json");
  const secret = "offline-fixture-only";
  const cipher = "protected-fixture";
  const upstreamRequests: Array<{ url: string; authorization: string | null; body: Record<string, unknown> }> = [];
  const fetchModel: typeof fetch = async (input, init) => {
    const authorization = new Headers(init?.headers).get("authorization");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    upstreamRequests.push({ url: String(input), authorization, body });
    assert.equal(init?.redirect, "error");
    if (authorization !== `Bearer ${secret}`) return new Response("rejected credential", { status: 401 });
    const content = body.max_tokens === 32
      ? "OK"
      : JSON.stringify({ tools: [{ tool: "set-output", output: { nodeId: "osc", portId: "audioOut" } }] });
    assert.equal(body.stream, true);
    assert.deepEqual(body.modalities, ["text"]);
    assert.deepEqual(body.stream_options, { include_usage: true });
    return qwenStream(content);
  };
  const options = {
    settingsFile,
    fetchModel,
    protection: {
      encrypt: async (key: string) => { assert.equal(key, secret); return cipher; },
      decrypt: async (value: string) => { assert.equal(value, cipher); return secret; },
    },
  };
  async function connect(run: (origin: string) => Promise<void>) {
    const routes = await createLocalModelRoutes(options);
    const server = createServer((req, res) => { void routes(req, res, () => { res.writeHead(404).end(); }); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      await run(`http://127.0.0.1:${address.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }
  const update = (origin: string, apiKey: string, requestOrigin = origin) => fetch(origin + localModelSettingsPath, {
    method: "PUT", headers: { "content-type": "application/json", origin: requestOrigin },
    body: JSON.stringify({ apiKey, model: qwenDefaultModel, remember: true }),
  });

  try {
    await connect(async origin => {
      const endpoint = origin + localModelSettingsPath;
      assert.equal((await (await fetch(endpoint)).json()).configured, false);
      const crossOrigin = await update(origin, secret, "https://other.example");
      assert.equal(crossOrigin.status, 403);
      assert.equal(crossOrigin.headers.get("access-control-allow-origin"), null);
      assert.equal(upstreamRequests.length, 0);

      const saved = await update(origin, secret);
      assert.equal(saved.status, 200);
      const safe = await saved.text();
      const parsed = JSON.parse(safe);
      assert.equal(parsed.remembered, true);
      assert.equal(parsed.provider, "qwen");
      assert.equal(parsed.profiles.qwen.configured, true);
      assert.equal(parsed.profiles.deepseek.configured, false);
      assert.equal(safe.includes(secret), false);
      assert.equal(saved.headers.get("cache-control"), "no-store");
      const persisted = await readFile(settingsFile, "utf8");
      assert.equal(persisted.includes(secret), false);
      assert.equal(JSON.parse(persisted).version, 2);
      assert.equal(JSON.parse(persisted).active, "qwen");
      assert.equal(JSON.parse(persisted).profiles.qwen.protectedKey, cipher);
      assert.equal((await update(origin, "bad-offline-credential")).status, 502);
      assert.equal(await readFile(settingsFile, "utf8"), persisted);
    });

    await connect(async origin => {
      const endpoint = origin + localModelSettingsPath;
      assert.equal((await (await fetch(endpoint)).json()).configured, true);
      const start = await fetch(`${origin}${localAgentPath}/agent/tasks`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({
          graphId: "fixture", expectedRevision: 0, instruction: "保留当前输出",
          graph: { graphId: "fixture", revision: 0, nodeCount: 1, modules: ["anae.sine"], output: { nodeId: "osc", portId: "audioOut" } },
        }),
      });
      assert.equal(start.status, 202);
      const { taskId } = await start.json();
      const taskUrl = `${origin}${localAgentPath}/agent/tasks/${taskId}`;
      let snapshot = await (await fetch(taskUrl)).json();
      for (let attempt = 0; snapshot.status === "running" && attempt < 30; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
        snapshot = await (await fetch(taskUrl)).json();
      }
      assert.equal(snapshot.status, "succeeded");
      assert.equal(snapshot.source, "real");
      assert.equal(JSON.stringify(snapshot).includes(secret), false);
      assert.deepEqual(upstreamRequests.at(-1)?.body.modalities, ["text"]);
      assert.equal(upstreamRequests.at(-1)?.url, `${qwenBeijingBaseUrl}/chat/completions`);

      const cleared = await fetch(endpoint, { method: "DELETE", headers: { origin } });
      assert.equal((await cleared.json()).configured, false);
      assert.equal(JSON.parse(await readFile(settingsFile, "utf8")).profiles.qwen.protectedKey, undefined);
      const missing = await fetch(`${origin}${localAgentPath}/agent/tasks`, { method: "POST", headers: { origin } });
      assert.equal(missing.status, 503);
      assert.equal(upstreamRequests.length, 3);
    });
    await connect(async origin => {
      assert.equal((await (await fetch(origin + localModelSettingsPath)).json()).configured, false);
    });
  } finally {
    await rm(settingsFile, { force: true });
    await rmdir(directory);
  }
});

test("a saved Qwen v1 file is read as the Qwen profile and DeepSeek stays separate", async () => {
  const directory = await mkdtemp(join(tmpdir(), "anae-model-settings-v1-"));
  const settingsFile = join(directory, "settings.json");
  const qwenKey = "qwen-fixture-key";
  const deepseekKey = "deepseek-fixture-key";
  const calls: Array<{ url: string; authorization: string | null; body: Record<string, unknown> }> = [];
  await writeFile(settingsFile, JSON.stringify({
    version: 1, baseUrl: qwenBeijingBaseUrl, model: qwenDefaultModel, protectedKey: "v1-cipher",
  }));
  const fetchModel: typeof fetch = async (input, init) => {
    const authorization = new Headers(init?.headers).get("authorization");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url: String(input), authorization, body });
    if (String(input).startsWith(deepseekBaseUrl)) {
      if (authorization !== `Bearer ${deepseekKey}`) return new Response("rejected", { status: 401 });
      assert.notEqual(body.stream, true, "DeepSeek is asked for one JSON body");
      if (body.max_tokens === 32) {
        assert.deepEqual(body.thinking, { type: "disabled" });
        return Response.json({ model: deepseekDefaultModel, choices: [{ message: { content: "OK" } }] });
      }
      const messages = body.messages as { content: string }[];
      if (messages[0]?.content.includes("plan a sound effect")) {
        assert.deepEqual(body.thinking, { type: "enabled" });
        assert.equal(body.reasoning_effort, "low");
        const plan = {
          durationSeconds: 5, summary: "A low motor hum",
          layers: [{ id: "motor", name: "Motor", role: "Hum", motion: "Steady", modules: ["anae.sine"] }],
        };
        return Response.json({
          model: deepseekDefaultModel, choices: [{ message: { content: JSON.stringify(plan), reasoning_content: "Ignored" } }],
        });
      }
      assert.deepEqual(body.thinking, { type: "disabled" });
      return Response.json({
        model: deepseekDefaultModel,
        choices: [{ message: { content: JSON.stringify({ tools: [{ tool: "set-output", output: { nodeId: "osc", portId: "audioOut" } }] }) } }],
        usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
      });
    }
    return qwenStream(JSON.stringify({ tools: [{ tool: "set-output", output: { nodeId: "osc", portId: "audioOut" } }] }));
  };
  const options = {
    settingsFile,
    fetchModel,
    protection: {
      encrypt: async (key: string) => `cipher:${key}`,
      decrypt: async (value: string) => value === "v1-cipher" ? qwenKey : value.replace("cipher:", ""),
    },
  };
  async function connect(run: (origin: string) => Promise<void>) {
    const routes = await createLocalModelRoutes(options);
    const server = createServer((req, res) => { void routes(req, res, () => { res.writeHead(404).end(); }); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      await run(`http://127.0.0.1:${address.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }

  try {
    await connect(async origin => {
      const endpoint = origin + localModelSettingsPath;
      const migrated = await (await fetch(endpoint)).json();
      assert.equal(migrated.provider, "qwen");
      assert.equal(migrated.configured, true);
      assert.equal(migrated.model, qwenDefaultModel);
      assert.equal(migrated.thinking, false);
      assert.equal(migrated.profiles.deepseek.configured, false);

      // Save DeepSeek with its own key and switch the active provider.
      const saved = await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ provider: "deepseek", model: deepseekDefaultModel, apiKey: deepseekKey, remember: true }),
      });
      assert.equal(saved.status, 200);
      const after = await saved.json();
      assert.equal(after.provider, "deepseek");
      assert.equal(after.profiles.qwen.configured, true);
      assert.equal(after.profiles.deepseek.configured, true);
      assert.equal(calls.at(-1)?.url, `${deepseekBaseUrl}/chat/completions`);
      assert.equal(calls.at(-1)?.authorization, `Bearer ${deepseekKey}`);

      const plan = await (await fetch(`${origin}${localAgentPath}/plan`, {
        method: "POST", headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ instruction: "做电机低鸣", graph: { catalog: [] }, thinking: true }),
      })).json();
      assert.equal(plan.ok, true);
      assert.equal(plan.provider, "deepseek");
      assert.equal(plan.mode, "thinking:low");
      assert.equal(plan.plan.layers[0].id, "motor");

      const task = await fetch(`${origin}${localAgentPath}/agent/tasks`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({
          graphId: "fixture", expectedRevision: 0, instruction: "保留当前输出",
          graph: { graphId: "fixture", revision: 0, nodeCount: 1, modules: ["anae.sine"], output: { nodeId: "osc", portId: "audioOut" } },
        }),
      });
      assert.equal(task.status, 202);
      const { taskId } = await task.json();
      let snapshot = await (await fetch(`${origin}${localAgentPath}/agent/tasks/${taskId}`)).json();
      for (let attempt = 0; snapshot.status === "running" && attempt < 30; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
        snapshot = await (await fetch(`${origin}${localAgentPath}/agent/tasks/${taskId}`)).json();
      }
      assert.equal(snapshot.status, "succeeded");
      assert.deepEqual(snapshot.result.usage, { promptTokens: 11, completionTokens: 3, totalTokens: 14 });
      assert.equal(JSON.stringify(snapshot).includes(deepseekKey), false);

      // Switch back to Qwen without a new key: preference-only, no new call.
      const before = calls.length;
      const switched = await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ provider: "qwen" }),
      });
      assert.equal(switched.status, 200);
      assert.equal((await switched.json()).provider, "qwen");
      assert.equal(calls.length, before, "switching does not spend a model call");

      // The thinking flag persists on its own.
      const thinking = await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ thinking: true }),
      });
      assert.equal((await thinking.json()).thinking, true);
      assert.equal(JSON.parse(await readFile(settingsFile, "utf8")).thinking, true);
      assert.equal(JSON.parse(await readFile(settingsFile, "utf8")).profiles.deepseek.protectedKey, `cipher:${deepseekKey}`);
    });
  } finally {
    await rm(settingsFile, { force: true });
    await rmdir(directory);
  }
});
