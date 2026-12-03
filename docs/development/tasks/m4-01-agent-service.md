# M4-01 · Agent 后端与模型适配

- **负责人** A。
- **前置** [SoundGraph 升级和 Core 稳定性验收](../soundgraph-upgrade.md) 与 [M2-31](m2-31-manual-prototype-acceptance.md)。
- **状态** 本地 HTTP 服务和 [M4-01b](m4-01b-agent-commit-boundary.md) 已通过独立复验。真实文本适配已实现，实际连通待后端凭据。项目负责人已确认进入 Agent 主开发，v4 评审独立推进。

## 执行交接

- **交付。** 在独立后端开启一项可取消的 Agent 任务。先用文本指令验证真实模型适配器和可替换的本地测试替身。
- **改动范围。** `services/api/`、`services/agent-runtime/`、契约示例和后端测试。
- **实现顺序。** 按路线图评审 FastAPI、Pydantic 与 Qwen Omni 的接入方式。实现会话、任务 ID、超时和后端环境变量配置。
- **边界与回归。** 覆盖无凭据、超时、响应格式错误和取消。公开日志只保留可展示摘要。

### 本轮本地验证

- 用仓库当前任务请求和事件契约，验证一条文本任务能通过本地替身经历创建、运行、完成。使用可注入时钟或可控的异步测试，覆盖超时、取消（包括响应晚到）和结构化输出校验失败，检查终态只产生一次，事件序列递增且来源可区分。用 SDK 夹具验证原工程修订和节点保持原样。
- 本轮范围为测试、仓库内示例和交接说明。真实模型、网络凭据、正式后端和 UI 接入在 SoundGraph/Core 技术收口、项目负责人确认后执行。发现契约缺口先提交影响说明，现有公开版本继续可用。若 v4 审批仍在等待，此本地验证可以独立跑。
- 运行定向测试、全套测试、Python 契约、契约类型检查。写出离线复跑命令与实际事件记录，不把本地测试回应标成真实模型输出。

## 验收

用一个短指令启动任务，通过任务 ID 读到结果。用测试替身复验超时和取消。

### 下一轮执行交接 · 真实文本 API

- 项目负责人确认启动 Agent 主开发后，在 `services/api/`、`services/agent-runtime/` 和对应测试加入最小后端与一家的真实文本 Provider。先按仓库约定和已有授权配置选接入对象。服务端读取端点、模型和密钥环境变量；没有真实配置时返回明确错误，测试替身由独立测试入口显式启用。
- 发送固定音频编辑指令及最小图摘要，获取结构化工具建议，沿用任务 ID、取消、超时和单终态语义。当前验收只回传建议，写图和试听交后续任务。补 HTTP 错误、认证失败、无配置、超时、取消／迟到响应、异常返回的离线测试。公共契约 0.2.0 沿用现状，变更单列影响和评审。
- 有已授权的后端凭据时，用自制样例发起一次真实请求，记录实际服务端响应来源、模型、耗时、事件和脱敏输出。无凭据时保留活测状态为待验证，把连通命令写清。密钥、原音频及非必要工程数据不出现在调用记录、夹具或浏览器。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-03 · 本地验证记录

### 范围说明

当前基线没有 `services/` 目录，真实模型和后端也还没有评审结论。按本卡「本轮范围为测试、仓库内示例和交接说明」，本轮把可替换的本地替身放在 `tests/agent/`，不动 `services/`、公共契约和界面。

### 交付物

- `tests/agent/mock-runtime.ts`：实现公共 `AgentRuntime` 与 `ExecutionEventSource`。可注入时钟；模型适配器是可替换函数；结构化返回先经 `parseAgentOutput` 校验再交给 `graph.apply`；终态只写一次，终态之后的事件被丢弃并计数。
- `tests/agent/mock-runtime.test.ts`：7 项测试，覆盖完成、超时、取消后迟到响应、坏结构、引擎拒绝、游标复读与顺序稳定。
- `tests/agent/record-events.ts`：离线录制脚本，把实际事件流写到 `work/m4-01/events.json`。
- `tests/agent/README.md`：复跑说明。
- `package.json` 的 `test` 脚本加入 `tests/agent/*.test.ts`，全套测试现在包含这 7 项。

### 实测结果

| 场景 | 事件序列（序号 1 起） | 终态次数 | 图与修订 |
| --- | --- | --- | --- |
| 文本任务完成 | `agent.started` → `agent.plan` → `graph.committed` → `agent.succeeded` | 1 | 修订 0→1，`osc.frequency` 440→550 |
| 超时 | `agent.started` → `agent.plan` → `agent.failed` | 1 | 不变 |
| 取消后迟到响应 | `agent.started` → `agent.plan` → `agent.cancelled` | 1 | 不变 |
| 返回结构不合法 | `agent.started` → `agent.plan` → `agent.failed`（`INVALID_SCHEMA`） | 1 | 不变 |
| 引擎拒绝未知节点 | `agent.started` → `agent.plan` → `agent.failed`（`NOT_FOUND`） | 1 | 不变 |

- 超时用可注入时钟推进 1.5 秒（上限 1 秒），不等待真实时间；失败事件 `code` 为 `INTERNAL`，消息以 `timeout:` 开头。
- 取消与超时之后模型再返回补丁，事件流不再增长，`lateEventCount` 为 0；重复取消返回 `ok`，未知任务返回 `NOT_FOUND`。
- 游标复读：`events(taskId, 2)` 只返回序号 3、4，与从 0 读到的后半段一致；同一场景跑两遍，事件类型序列相同。
- 未处理异常与网络请求均为 0；全程使用真实 Core 与公共 SDK，渲染器是测试替身，`Runtime.mode` 与 `agent.started.payload.mode` 标为 `mock`。

### 复跑命令与产物

```powershell
node --test tests/agent/mock-runtime.test.ts     # 7 项通过
node tests/agent/record-events.ts                # 写出 work/m4-01/events.json
npm.cmd test                                     # 346 项通过（含上面 7 项）
python -m unittest discover -s tests/contracts -p 'test_*.py'          # 11 项通过
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json # 通过
```

实际事件记录：[work/m4-01/events.json](../../../work/m4-01/events.json)。文件里每个场景都带任务 ID、事件序号／类型／载荷，以及运行前后的图与修订。

### 发现的契约缺口

1. **没有超时专用的终态语义。** `ContractError["code"]` 没有 `TIMEOUT`，事件联合类型也没有 `agent.timed-out`。影响：超时只能报 `agent.failed` + `INTERNAL`，客户端只能靠消息文本区分，和普通内部错误混在一起。最小调整：在 `packages/contracts/src/index.ts` 的 `code` 联合里增加 `"TIMEOUT"`（新增枚举值，现有取值不变），并约定超时使用 `agent.failed` + `code: "TIMEOUT"`，不新增事件类型，终态规则保持一条。
2. **没有声明 Agent 的结构化返回。** `AgentRunRequest` 只有 `instruction`，契约没说模型回复必须是图补丁，也没给形状。影响：每个适配器各自发明信封，「返回结构不合法」只能靠本地代码判断。最小调整：在契约里增加 `AgentProposal { operations: EngineCommand["operations"] }`，并补一句「回复必须先校验再走 `graph.apply`，信封不合法返回 `INVALID_SCHEMA`」；本轮本地实现使用的正是这个形状。
3. **取消的边界没有定义。** `AgentRuntime.cancel(taskId)` 没有说明未知任务和已结束任务分别返回什么。影响：调用方无法区分「任务已经结束」和「任务 ID 不存在」，幂等性只能靠猜。最小调整：在契约文档中写明未知任务返回 `NOT_FOUND`、已结束任务返回 `ok: true`（本轮替身即按此实现）。
4. **历史缺口没有显式信号。** `events(taskId, afterSequence)` 只返回异步迭代器。`docs/contracts/README.md` 要求客户端遇到跳号时重读图，但流里没有缺口标记。影响：客户端只能通过「首个序号大于 `afterSequence + 1`」自行判断。最小调整：在契约文档补一句该判断规则即可，暂不新增事件。

前三条需要契约负责人评审；第四条只需补文档。现有公共版本（0.2.0）继续可用，本轮没有修改契约。

### 没有做的部分

- 真实模型适配、网络凭据、FastAPI／Pydantic 后端、任务持久化和界面接入。
- 真实任务事件、真实渲染器与评价器（本轮 `artifact.kind` 为 `fixture`，评价未涉及）。
- 主观听感与真实音频产物。

这些项等 SoundGraph/Core 收口和项目负责人确认后，按本卡「执行交接」推进。

## 2026-12-04 · 真实文本 API 接入（凭据未配置）

### 范围与交付物

- 新增 `services/agent-runtime/src/provider.ts`：OpenAI 兼容的文本 Provider。端点、模型、密钥来自后端环境变量；密钥只放在请求头，任何错误消息都不回显密钥。
- 新增 `services/agent-runtime/src/service.ts`：任务服务。沿用 0.2.0 的任务与事件语义（任务 ID、序号递增、超时、取消、单终态），本阶段只回传建议，没有任何写图路径。
- 新增 `services/agent-runtime/src/scripted.ts` 与 `services/api/src/mock-entry.ts`：测试替身由独立入口显式启动，环境变量不能选到它。
- 新增 `services/api/src/server.ts`：`POST /agent/tasks`、`GET /agent/tasks/:id`、`GET /agent/tasks/:id/events?after=`、`POST /agent/tasks/:id/cancel`、`GET /healthz`。没有 apply／write 路由。
- 新增 `packages/agent-tools/src/index.ts`：工具白名单与 `parseProposal`／`parseToolCalls`，后端与编辑器共用。
- `services/README.md` 记录配置、入口和复跑命令。

指令用「在输出前加一个增益，把音量调低」，随请求发送最小工程摘要：`graphId`、`revision`、`nodeCount`、用到的模块、输出端点。回复必须是 `{"tools":[...]}`，否则按坏返回处理。

### 实测结果

| 用例 | 结果 | 证据 |
| --- | --- | --- |
| 缺配置（真实入口） | 通过 | `node services/api/src/index.ts` 退出码 1，提示 `Agent provider is not configured: set ANAE_AGENT_PROVIDER=openai-compatible.` |
| 认证失败 | 通过（离线） | 本地 HTTP 桩返回 401 → `INTERNAL · provider authentication failed (401)`，消息里没有密钥 |
| 超时 | 通过（离线） | 桩延迟 500 ms、Provider 上限 100 ms → `timeout`；任务层超时另有用例，终态一次、迟到回复被丢弃 |
| 取消 | 通过（离线与真实 HTTP） | Provider 收到 abort → `CANCELLED`；服务层取消 → `agent.tool.finished`（失败）→ `agent.cancelled`，迟到回复不再产生事件 |
| 坏返回 | 通过（离线） | 非 JSON、无 assistant 内容、空 `tools`、未知工具、缺端点的 `connect`、多余字段都在进入建图前被拒 |
| HTTP 服务往返 | 通过（脚本化 Provider） | `task-1` 成功：5 条事件、3 个工具建议、模型 `scripted-test-double`、耗时 121 ms；`task-2` 取消：`… → agent.cancelled` |

实际记录：[work/m4-01/offline-service-events.json](../../../work/m4-01/offline-service-events.json)。记录里明确标注这是脚本化测试服务，不是真实模型输出。

### 真实 API 连通状态：待验证

当前环境没有任何 `ANAE_AGENT_*` 变量，也没有已授权凭据，因此**没有发起真实模型调用**。拿到凭据后按下面步骤补一次真实记录：

```powershell
$env:ANAE_AGENT_PROVIDER = "openai-compatible"
$env:ANAE_AGENT_BASE_URL = "https://<endpoint>/v1"
$env:ANAE_AGENT_MODEL = "<model>"
$env:ANAE_AGENT_API_KEY = "<secret>"
$env:ANAE_API_PORT = "8787"
npm.cmd run dev:agent-api
# 另开终端
$env:ANAE_API = "http://127.0.0.1:8787"
node work/m4-01/record-service.mjs     # 记录模型、耗时、任务事件与脱敏响应
```

真实记录应包含：模型名、耗时、事件序列、`tools` 数量与结构；响应文本只保留可公开摘要，密钥与原音频不进入记录。

### 复跑命令

```powershell
node --test services/agent-runtime/test/provider.test.ts services/agent-runtime/test/service.test.ts services/api/test/server.test.ts   # 13 项
npm.cmd test                                    # 377 项
python -m unittest discover -s tests/contracts -p 'test_*.py'          # 11 项
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json # 通过
npm.cmd run build:editor                                               # 通过
```

### 契约备注

现有 0.2.0 契约未改。接真实 Provider 暴露了三处需要评审的地方：

1. `AgentRunRequest` 只有 `instruction`，没有工程摘要字段。当前由 HTTP 请求体单独携带 `graph`，服务层用自己的 `AgentTaskRequest` 扩展。建议下一版把摘要加入请求类型，或明确“摘要由宿主附加在请求上下文”。
2. 事件里没有“建议内容”字段。当前用 `agent.tool.started/finished` 的摘要表示模型调用，结构化建议通过 `GET /agent/tasks/:id` 返回。若要让订阅者直接拿到建议，需要新增事件类型或载荷字段，属于破坏性变更，需评审。
3. 超时仍报 `agent.failed` + `INTERNAL`（与 M4-01b 的建议一致：新增 `TIMEOUT` 错误码即可，不必加事件）。

回退：删除 `services/`、`packages/agent-tools/` 和本轮测试即可；它们不参与编辑器默认构建。
