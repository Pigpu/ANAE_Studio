# Agent 后端（M4-01 起）

本目录是最小 Agent 后端：`agent-runtime/` 放 Provider 适配与任务服务，`api/` 放 HTTP 入口。

## 组成

| 路径 | 职责 |
| --- | --- |
| `agent-runtime/src/provider.ts` | OpenAI 兼容的文本 Provider。端点、模型、密钥来自环境变量；密钥只出现在请求头，不进错误与日志。 |
| `agent-runtime/src/service.ts` | 任务服务：任务 ID、事件流、超时、取消、单终态。只回传建议，不写工程。 |
| `agent-runtime/src/scripted.ts` | 显式测试替身 Provider，只由 `mock-entry.ts` 构造。 |
| `api/src/server.ts` | `POST /agent/tasks`、`GET /agent/tasks/:id`、`GET /agent/tasks/:id/events`、`POST /agent/tasks/:id/cancel`、`GET /healthz`。没有写图路由。 |
| `api/src/index.ts` | 真实入口，缺少配置时以非零码退出并说明缺哪一项。 |
| `api/src/mock-entry.ts` | 测试入口，固定使用脚本化 Provider，事件与 `/healthz` 都标为 `mock`。 |

## 配置（真实入口）

```powershell
$env:ANAE_AGENT_PROVIDER = "openai-compatible"
$env:ANAE_AGENT_BASE_URL = "https://<endpoint>/v1"
$env:ANAE_AGENT_MODEL = "<model>"
$env:ANAE_AGENT_API_KEY = "<secret>"
$env:ANAE_AGENT_TIMEOUT_MS = "8000"   # 可选
$env:ANAE_API_PORT = "8787"            # 可选
npm.cmd run dev:agent-api
```

测试入口：

```powershell
$env:ANAE_API_PORT = "8788"
npm.cmd run dev:agent-api:mock
```

## 本地检查

```powershell
node --test services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
$base = "http://127.0.0.1:8788"                       # 测试服务；有真实配置时改为 8787
Invoke-RestMethod "$base/healthz"
$body = @{
  schemaVersion = "0.2.0"
  graphId = "handoff-tone"
  expectedRevision = 0
  instruction = "在输出前加一个增益，把音量调低"
  graph = @{
    graphId = "handoff-tone"
    revision = 0
    nodeCount = 1
    modules = @("anae.sine")
    output = @{ nodeId = "osc"; portId = "audioOut" }
  }
} | ConvertTo-Json -Depth 6
$task = Invoke-RestMethod "$base/agent/tasks" -Method Post -ContentType "application/json" -Body $body
Invoke-RestMethod "$base/agent/tasks/$($task.taskId)/events?after=0"
```

真实调用需要项目负责人授权的凭据；没有配置时入口直接失败，不会静默回退到测试替身。
