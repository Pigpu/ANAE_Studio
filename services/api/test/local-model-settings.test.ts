import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  localAgentPath, localModelSettingsPath, qwenBeijingBaseUrl, qwenDefaultModel,
} from "../../../packages/agent-client/src/local-model-settings.ts";
import { createLocalModelRoutes } from "../src/local-model-settings.ts";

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
    const fragments = [content.slice(0, 1), content.slice(1)];
    const events = [
      ...fragments.map(part => ({ model: qwenDefaultModel, choices: [{ delta: { content: part } }] })),
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { completion_tokens: 2 } },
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
      assert.equal(JSON.parse(safe).remembered, true);
      assert.equal(safe.includes(secret), false);
      assert.equal(saved.headers.get("cache-control"), "no-store");
      const persisted = await readFile(settingsFile, "utf8");
      assert.equal(persisted.includes(secret), false);
      assert.equal(JSON.parse(persisted).protectedKey, cipher);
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
      assert.equal(JSON.parse(await readFile(settingsFile, "utf8")).protectedKey, undefined);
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
