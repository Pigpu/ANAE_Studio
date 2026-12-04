import assert from 'node:assert/strict';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import {
  createOpenAiCompatibleProvider, createProviderFromEnv, type ProviderInput,
} from '../src/provider.ts';

function reply(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(text);
}

function completion(content: string, model = 'test-model'): unknown {
  return { model, choices: [{ message: { role: 'assistant', content } }] };
}

async function canned(handler: (body: unknown, res: ServerResponse) => void): Promise<{ url: string; server: Server; requests: unknown[] }> {
  const requests: unknown[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk as Buffer));
    req.on('end', () => {
      const body = chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      handler(body, res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { url: `http://127.0.0.1:${port}`, server, requests };
}

function input(overrides: Partial<ProviderInput> = {}): ProviderInput {
  return {
    instruction: '在输出前加一个增益，把音量调低',
    graph: {
      graphId: 'agent-draft', revision: 0, nodeCount: 1, modules: ['anae.sine@0.1.0'],
      catalog: [{
        id: 'anae.gain', version: '0.1.0',
        inputs: [{ id: 'audioIn', kind: 'audio' }],
        outputs: [{ id: 'audioOut', kind: 'audio' }],
        parameters: [{ id: 'gain', minimum: 0, maximum: 1, default: 0.5, unit: 'linear' }],
      }],
      output: { nodeId: 'osc', portId: 'audioOut' },
    },
    signal: new AbortController().signal,
    ...overrides,
  };
}

const TOOLS = {
  tools: [
    { tool: 'add-node', nodeId: 'agent-gain', moduleId: 'anae.gain', moduleVersion: '0.1.0', parameters: { gain: 0.25 } },
    { tool: 'connect', connectionId: 'osc-agent-gain', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'agent-gain', portId: 'audioIn' } },
    { tool: 'set-output', output: { nodeId: 'agent-gain', portId: 'audioOut' } },
  ],
};

test('a configured provider returns the parsed tool proposal and model metadata', async () => {
  const server = await canned((_body, res) => reply(res, 200, completion(JSON.stringify(TOOLS))));
  try {
    const provider = createOpenAiCompatibleProvider({ baseUrl: server.url, model: 'test-model', apiKey: 'secret-key', timeoutMs: 2000 });
    const result = await provider.complete(input());
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.tools.length, 3);
    assert.equal(result.value.model, 'test-model');
    assert.ok(result.value.latencyMs >= 0);
    const body = server.requests[0] as { model?: string; messages?: { content?: string }[] };
    assert.equal(body.model, 'test-model');
    assert.match(body.messages?.[0]?.content ?? '', /graph\.catalog/, 'the prompt tells the model to use the catalog');
    assert.match(body.messages?.[1]?.content ?? '', /在输出前加一个增益/);
    assert.match(body.messages?.[1]?.content ?? '', /"catalog":\[\{"id":"anae\.gain"/, 'the SDK catalog is sent to the model');
    assert.equal(JSON.stringify(result.value).includes('secret-key'), false, 'the API key must not appear in the result');
  } finally {
    server.server.close();
  }
});

test('a model reply missing a module version uses the unique catalog version before tool validation', async () => {
  const [node, ...operations] = TOOLS.tools;
  const suggestion = { tools: [{ ...node, moduleVersion: undefined }, ...operations] };
  const request = input();
  const gain = { ...request.graph.catalog![0]!, version: '0.3.2' };
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'http://127.0.0.1', model: 'test-model', apiKey: 'fixture', timeoutMs: 2000,
    fetchImpl: async () => Response.json(completion(JSON.stringify(suggestion))),
  });
  const result = await provider.complete({ ...request, graph: { ...request.graph, catalog: [gain] } });
  assert.ok(result.ok);
  assert.deepEqual(result.value.tools, [{ ...node, moduleVersion: '0.3.2' }, ...operations]);
});

test('a bare model tool array gets the same validation as a tool envelope', async () => {
  for (const tools of [TOOLS.tools, [{ tool: 'delete-graph' }]]) {
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'http://127.0.0.1', model: 'test-model', apiKey: 'fixture', timeoutMs: 2000,
      fetchImpl: async () => Response.json(completion(JSON.stringify(tools))),
    });
    const result = await provider.complete(input());
    if (tools === TOOLS.tools) {
      assert.ok(result.ok);
      assert.deepEqual(result.value.tools, TOOLS.tools);
    } else {
      assert.ok(!result.ok);
      assert.equal(result.error.code, 'UNSUPPORTED_CAPABILITY');
    }
  }
});

test('only a client that advertises a recipe can receive that recipe', async () => {
  const tool = { tool: 'add-node', nodeId: 'recipe', moduleId: 'anae.recipe.forge', moduleVersion: '0.1.0', parameters: { ringSeconds: 0.7 } };
  const request = input({ instruction: '做一个打铁音效' });
  const recipe = { id: tool.moduleId, version: tool.moduleVersion, inputs: [], outputs: [], parameters: [] };
  const prompts: string[] = [];
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'http://127.0.0.1', model: 'test-model', apiKey: 'fixture', timeoutMs: 2000,
    fetchImpl: async (_url, init) => {
      prompts.push(JSON.parse(String(init?.body)).messages[0].content);
      return Response.json(completion(JSON.stringify({ tools: [tool] })));
    },
  });
  const legacy = await provider.complete(request);
  assert.ok(!legacy.ok);
  assert.equal(legacy.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.doesNotMatch(prompts[0]!, /anae\.recipe\./);
  const current = await provider.complete({ ...request, graph: { ...request.graph, catalog: [recipe] } });
  assert.ok(current.ok);
  assert.deepEqual(current.value.tools, [tool]);
  assert.match(prompts[1]!, /anae\.recipe\.forge/);
});

test('a model reply with a missing or invalid version stays rejected when the catalog cannot safely fill it', async () => {
  const request = input();
  const gain = request.graph.catalog![0]!;
  const missing = { tool: 'add-node', nodeId: 'new', moduleId: gain.id };
  const cases = [
    { tool: missing, catalog: [] },
    { tool: { ...missing, moduleId: 'unknown-module' }, catalog: [gain] },
    { tool: missing, catalog: [gain, { ...gain, version: '0.2.0' }] },
    { tool: { ...missing, moduleVersion: null }, catalog: [gain] },
    { tool: { ...missing, invented: true }, catalog: [gain] },
  ];
  for (const { tool, catalog } of cases) {
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'http://127.0.0.1', model: 'test-model', apiKey: 'fixture', timeoutMs: 2000,
      fetchImpl: async () => Response.json(completion(JSON.stringify({ tools: [tool] }))),
    });
    const result = await provider.complete({ ...request, graph: { ...request.graph, catalog } });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_SCHEMA');
  }
});

test('missing configuration is reported by name and never fabricates a provider', () => {
  const empty = createProviderFromEnv({});
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error.message, /ANAE_AGENT_PROVIDER/);

  const partial = createProviderFromEnv({ ANAE_AGENT_PROVIDER: 'openai-compatible', ANAE_AGENT_BASE_URL: 'http://127.0.0.1:1' });
  assert.equal(partial.ok, false);
  if (!partial.ok) {
    assert.match(partial.error.message, /ANAE_AGENT_MODEL/);
    assert.match(partial.error.message, /ANAE_AGENT_API_KEY/);
  }

  const wrong = createProviderFromEnv({ ANAE_AGENT_PROVIDER: 'mock' });
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error.message, /not supported|test entry/i);
});

test('an authentication failure is reported without echoing the key', async () => {
  const server = await canned((_body, res) => reply(res, 401, { error: 'invalid api key' }));
  try {
    const provider = createOpenAiCompatibleProvider({ baseUrl: server.url, model: 'm', apiKey: 'secret-key', timeoutMs: 2000 });
    const result = await provider.complete(input());
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'INTERNAL');
      assert.match(result.error.message, /authentication failed \(401\)/);
      assert.equal(result.error.message.includes('secret-key'), false);
    }
  } finally {
    server.server.close();
  }
});

test('a slow provider times out and an aborted request reports cancellation', async () => {
  const server = await canned((_body, res) => {
    setTimeout(() => reply(res, 200, completion(JSON.stringify(TOOLS))), 500);
  });
  try {
    const slow = createOpenAiCompatibleProvider({ baseUrl: server.url, model: 'm', apiKey: 'k', timeoutMs: 100 });
    const timedOut = await slow.complete(input());
    assert.equal(timedOut.ok, false);
    if (!timedOut.ok) assert.match(timedOut.error.message, /timeout/);

    const controller = new AbortController();
    const quick = createOpenAiCompatibleProvider({ baseUrl: server.url, model: 'm', apiKey: 'k', timeoutMs: 2000 });
    const pending = quick.complete(input({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 30);
    const cancelled = await pending;
    assert.equal(cancelled.ok, false);
    if (!cancelled.ok) assert.equal(cancelled.error.code, 'CANCELLED');
  } finally {
    server.server.close();
  }
});

test('a malformed or unsupported reply is rejected before it can become a graph edit', async () => {
  const cases: Array<[string, number, unknown, string]> = [
    ['not-json', 200, completion('I would add a gain.'), 'INVALID_SCHEMA'],
    ['unknown-tool', 200, completion(JSON.stringify({ tools: [{ tool: 'delete-graph' }] })), 'UNSUPPORTED_CAPABILITY'],
    ['missing-endpoint', 200, completion(JSON.stringify({ tools: [{ tool: 'connect', connectionId: 'c', from: { nodeId: 'osc' }, to: { nodeId: 'x', portId: 'in' } }] })), 'INVALID_SCHEMA'],
    ['no-content', 200, { choices: [] }, 'INVALID_SCHEMA'],
    ['empty-tools', 200, completion(JSON.stringify({ tools: [] })), 'INVALID_SCHEMA'],
  ];
  for (const [name, status, body, code] of cases) {
    const server = await canned((_body, res) => reply(res, status, body));
    try {
      const provider = createOpenAiCompatibleProvider({ baseUrl: server.url, model: 'm', apiKey: 'k', timeoutMs: 2000 });
      const result = await provider.complete(input());
      assert.equal(result.ok, false, `${name} should fail`);
      if (!result.ok) assert.equal(result.error.code, code, `${name}: ${result.error.message}`);
    } finally {
      server.server.close();
    }
  }
});
