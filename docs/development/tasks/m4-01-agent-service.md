# M4-01 · Agent 后端与模型适配

- **负责人** A。
- **前置** [SoundGraph 升级和 Core 稳定性验收](../soundgraph-upgrade.md) 与 [M2-31](m2-31-manual-prototype-acceptance.md)。
- **状态** 从本机 Studio 发出的真实 Qwen 建议、界面来源、五条连续事件和单一成功终态已独立复验。本机服务日志缺任务创建和终态，转 [M4-01c](m4-01c-local-agent-task-logging.md)。v4 评审独立推进。

## 2026-12-04 · Tech Leader 真实请求复验

在隔离 Chrome 会话从默认画布发出一次真实请求。`task-2` 由 `qwen3.8-omni-flash` 返回三个合法的工具建议，增益为 0.5，服务端耗时 1713 ms。任务来源为 `real`，事件序号 1–5，终态只有 `agent.succeeded`。

本机 HTTP 入口未接日志回调，实际 Studio 日志也缺两类任务日志。真实建议与界面来源通过，日志按 [M4-01c](m4-01c-local-agent-task-logging.md) 补验。 [浏览器记录](../../../work/tech-leader-m4-real/real-flow-result.json)

## 2026-12-04 · Tech Leader 独立复验

构建版 Chrome 发起任务，健康检查、任务快照、服务日志和界面都标为脚本化 HTTP 来源。同一任务返回三个工具建议、一个成功终态，建议服务未产生工程提交事件。真实入口在当前环境以退出码 1 报缺少配置，未发出上游请求。由获授权的后端环境完成一次真实调用后，才能验收真实来源和实际回复。 [浏览器及事件](../../../work/tech-leader-agent-review/recheck/review.json)

## Tech Leader 真实入口复查

当前后端环境仍缺授权配置，独立启动真实入口得到退出码 1，未发出上游请求。脚本化 HTTP 任务和独立导出的四份 WAV 已另行复验。 [复验与任务顺序](../../PROGRESS.md#2026-12-04--agent-取消隔离与事件游标复验)

## 本轮任务 1 · 真实文本连通与来源

### 本机模型设置就绪后的验收入口

- 现用 [M4-20](m4-20-provider-settings-persistence.md) 的同源本机入口。只读核对设置显示已配置，直接从正常画布发起一次真实任务。用默认单正弦夹具和「在输出前加一个增益，把音量调低」，保留浏览器会话、原工程和生成的草稿供 M4-03、M4-04 使用。环境变量示例适用于独立后端。
- 核对界面、任务快照、事件和服务端脱敏记录中的任务来源、任务 ID、模型、耗时、单一终态及合法工具摘要。若本机入口缺服务端任务记录，复用现有日志机制补齐。失败保留实际阶段及错误类别，测试替身用于鉴权失败、超时与坏回复等回归。单次真实调用失败后，先定位再按授权复验。
- 本轮允许修改本机模式的 Provider、任务日志、定向测试、复跑脚本与文档。密钥继续由已配置的后端管理。需要改变公共契约时，先写影响并提交评审。

- **负责人和范围** Programmer A 实施，Tech Leader 独立复验。范围为 `services/agent-runtime/`、`services/api/`、`services/README.md`、编辑器隔离验证页 `pilot-agent.html` 与 `src/pilot-agent.ts`、相关测试及本卡和进度。
- 用后端已有的 `openai-compatible` 入口。只有获授权的进程环境能提供 `ANAE_AGENT_PROVIDER`、`ANAE_AGENT_BASE_URL`、`ANAE_AGENT_MODEL` 和 `ANAE_AGENT_API_KEY`。先查 `/healthz` 再向 `POST /agent/tasks` 提交一次固定指令。用自制单正弦工程，发送工程 ID、修订、模块和端点。用 SDK 查得的增益模块 ID、精确版本、参数和端口约束补足请求上下文。测试成功需要确实收到该 Provider 的结构化工具建议。
- 用 `GET /agent/tasks/:id` 与 `GET /agent/tasks/:id/events?after=0` 记录任务 ID、来源、模型、耗时、终态、建议数量和脱敏摘要。隔离验证页与记录都按对应任务的 `agent.started.payload.mode` 区分真实 Provider 和脚本化 HTTP，并单列浏览器内置模拟。请求在建立任务前就失败时，记录尝试的入口和失败阶段。真实服务失败后界面保留错误，模拟由显式选择触发。
- 用本地桩覆盖 401、超时、坏 JSON／未知工具和取消后迟到回复。复核错误、记录和浏览器请求里没有密钥或上游原始响应。用 `node --test services/agent-runtime/test/*.test.ts services/api/test/*.test.ts`、全套测试、契约和构建复跑。真实调用若失败，保留实际原因，单次预算用尽时按授权补验。缺配置也记录阻塞，离线通过时连通依旧待验。
- 通过条件为一个获授权的真实任务返回合法建议，界面与记录正确显示来源，离线失败用例各有真实测试结果。整个建议任务不写图。完整复验和公共接口审批规则见[本轮交接](../agent-real-model-handoff.md)。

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

## 2026-12-04 · 真实文本连通与来源（本轮实施记录）

### 改了什么

- **SDK 模块上下文。** 新增 `apps/anae-editor/src/agent-client.ts` 的 `buildGraphSummary`：先用 `listModules` 取模块表，再把「图上已用模块」和「本次允许新增的候选模块」一起写成 `graph.catalog`，每条带精确 `id`／`version`、输入输出端口和参数的 `minimum`／`maximum`／`default`／`unit`。默认正弦工程因此会把 `anae.gain@0.1.0` 作为候选送到模型，而不是只送图上已有的 `anae.sine`。Provider 系统提示同步要求只用 `graph.catalog` 中的模块与取值。
- **任务级来源。** `services/agent-runtime/src/service.ts` 新增 `AgentSource`（`real`／`scripted`／`mock`）与 `sourceOf(mode, providerId)`。`/healthz`、每个任务快照都带 `source`、`provider`、`mode`；服务日志用一行 JSON 记录 `task.created`、`task.terminal`（任务 ID、来源、Provider、状态、耗时、模型、错误码），不记录请求体、提示或密钥。编辑器面板和隔离页都用 `sourceLabel` 显示中文来源。
- **共用客户端。** 编辑器与隔离页改为共用 `agent-client.ts`：先查 `/healthz` 确定来源，再 `POST /agent/tasks`、按任务 ID 轮询、失败带后端错误码，成功前再走一次 `parseToolCalls` 白名单校验；`cancelTask` 负责取消。
- **草稿写入改走 SDK。** `agent-draft.ts` 的草稿写入从直接调用 Core 改为 `createPreviewEngine(...).apply`，正式图仍只读；这条与 M4-02 共用。

### 实际结果

| 用例 | 结果 | 证据 |
| --- | --- | --- |
| 真实入口、无凭据 | 阻塞（符合预期） | `node services/api/src/index.ts` 退出码 1，`Agent provider is not configured: set ANAE_AGENT_PROVIDER=openai-compatible.`；环境里 5 个 `ANAE_AGENT_*` 键全部未设置 |
| 脚本化服务来源 | 通过 | `/healthz` 返回 `{"provider":"scripted","mode":"mock","source":"scripted"}`；`server.ready` 日志同源标注 |
| 请求带 SDK 模块目录 | 通过（离线） | Provider 测试断言请求体含 `"catalog":[{"id":"anae.gain"…` 且系统提示含 `graph.catalog` |
| 认证失败／超时／坏回复／取消 | 通过（离线） | Provider 与任务服务测试：401 不回显密钥、超时 `INTERNAL`、坏 `tools` 被白名单拒绝、abort 返回 `CANCELLED`、迟到回复不再产生事件 |
| 客户端来源与过期判定 | 通过（离线） | 8 项 `agent-client` 测试：catalog 内容、来源映射、`canAcceptReply` 四类失配、任务级来源、失败带来源、取消、坏建议、后端不可达 |

指令固定为「在输出前加一个增益，把音量调低」，用自制单正弦工程（`agent-draft`，修订 0，一个 `anae.sine@0.1.0` 节点，输出 `osc.audioOut`）。

### 真实连通状态：待验

本机没有获授权的 Provider 配置（`ANAE_AGENT_PROVIDER`／`ANAE_AGENT_BASE_URL`／`ANAE_AGENT_MODEL`／`ANAE_AGENT_API_KEY` 均未设置），因此**没有发起真实模型请求**，真实验收保持待验。阻塞记录见 [work/m4-01/real-attempt.json](../../../work/m4-01/real-attempt.json)。

拿到授权环境后按下面步骤补一次真实记录：

```powershell
$env:ANAE_AGENT_PROVIDER = "openai-compatible"
$env:ANAE_AGENT_BASE_URL = "https://<endpoint>/v1"
$env:ANAE_AGENT_MODEL = "<model>"
$env:ANAE_AGENT_API_KEY = "<secret>"
$env:ANAE_API_PORT = "8787"
npm.cmd run dev:agent-api
# 另开终端，先看来源，再跑固定指令
Invoke-RestMethod http://127.0.0.1:8787/healthz
node work/m4-01/record-real-task.mjs      # 记录任务 ID、模型、耗时、终态与脱敏结果
```

`record-real-task.mjs` 与本卡的表格使用同一请求体（含 `catalog`），记录里只保留模型名、耗时、事件序列、工具数量与结构，不保存密钥和原始音频。

### 复跑命令

```powershell
node --test tests/agent/agent-client.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts   # 22 项
npm.cmd test                                                                                                   # 全套
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json                                          # 通过
npm.cmd run build:editor                                                                                       # 通过
```

### 接口影响

- 请求体新增可选 `graph.catalog`。这是服务端 HTTP 接口的增量字段，不属于公共 SoundGraph／命令／事件 0.2.0 契约；没有 `catalog` 的旧请求仍然接受。
- 任务快照新增 `mode`／`provider`／`source` 三个只读字段，客户端可忽略；`/healthz` 新增 `source`。
- 公共契约未变，Studio 与第三方读取工具不受影响；真实 Provider 无法连通时不静默回退到测试替身。

回退：移除 `agent-client.ts` 的 catalog 与来源逻辑、服务端三处字段与日志即可，Provider 与任务服务主体不变。

## 2026-12-04 · 真实 API 补验（本轮）

### 阻塞

补验开始时重新检查后端环境：`ANAE_AGENT_PROVIDER`、`ANAE_AGENT_BASE_URL`、`ANAE_AGENT_MODEL`、`ANAE_AGENT_API_KEY`、`ANAE_AGENT_TIMEOUT_MS` 全部未设置。真实入口按预期失败：

```powershell
node services/api/src/index.ts
# [anae-agent-api] INTERNAL: Agent provider is not configured: set ANAE_AGENT_PROVIDER=openai-compatible.
# 退出码 1
```

因此本轮**没有发生真实模型调用**。阻塞记录已更新：[work/m4-01/real-attempt.json](../../../work/m4-01/real-attempt.json)。`record-real-task.mjs` 会拒绝在非 `real` 来源上记录，避免把测试替身写成真实证据。

### 无凭据时已复验的部分（正常画布，脚本化来源）

- 同一句「在输出前加一个增益，把音量调低」在默认画布生成草稿，来源行显示「脚本化 HTTP 测试服务」、任务 ID 和模型，正式工程修订保持 0。
- 应用一次修订 0→1，一次撤销 1→2；四份 WAV 与应用前／撤销后逐字节相同，峰值 1.000000000→0.250000000，RMS 0.699501599→0.174875615。
- 取消、锁定、手工改参与切换工程的行为见 M4-03b／M4-02 本轮记录。

这些证据只证明链路和来源标注正确，**不能算真实模型验收**。

### 拿到凭据后的补验步骤

```powershell
$env:ANAE_AGENT_PROVIDER = "openai-compatible"
$env:ANAE_AGENT_BASE_URL = "https://<endpoint>/v1"
$env:ANAE_AGENT_MODEL = "<model>"
$env:ANAE_AGENT_API_KEY = "<secret>"
$env:ANAE_API_PORT = "8787"
npm.cmd run dev:agent-api

# 另开终端：编辑器 5212、Chrome CDP 9266
Invoke-RestMethod http://127.0.0.1:8787/healthz          # 期望 source=real
$env:ANAE_API = "http://127.0.0.1:8787"; node work/m4-01/record-real-task.mjs   # 记录真实任务（模型、耗时、事件、脱敏工具）
# 正常画布完整链路与四份 WAV（期望来源为真实模型）
$env:ANAE_EDITOR_URL = "http://127.0.0.1:5212/?agentApi=http://127.0.0.1:8787"
$env:ANAE_EXPECT_SOURCE = "real"
node work/m4-04/run-m4-04.mjs
```

`work/m4-04/run-m4-04.mjs` 会断言来源行与 `ANAE_EXPECT_SOURCE` 一致，因此真实运行时不会把脚本化结果误记为真实模型。真实记录应包含：任务 ID、模型名、耗时、事件序列、终态、工具建议数量与结构；密钥和原始音频不入记录。

## 2026-12-04 · 补验复查（仍阻塞）

再次检查后端环境：`ANAE_AGENT_PROVIDER`、`ANAE_AGENT_BASE_URL`、`ANAE_AGENT_MODEL`、`ANAE_AGENT_API_KEY`、`ANAE_AGENT_TIMEOUT_MS` 仍全部未设置。真实入口退出码 1，提示 `Agent provider is not configured`，**本轮仍未发生真实模型调用**，真实验收保持待验。阻塞记录已刷新：[work/m4-01/real-attempt.json](../../../work/m4-01/real-attempt.json)。

无凭据部分在本轮复跑了正常画布的四份 WAV（脚本化来源，`ANAE_EXPECT_SOURCE=scripted`）：应用前／撤销后 SHA-256 `411aa5bd…`，草稿／应用后 `83607a9e…`，峰值与 RMS 比值 0.25／0.2500003，一次撤销逐字节恢复。这条链路用的就是真实运行时同一段代码，只差 `/healthz` 返回 `source=real`。

拿到凭据后按本卡上一节的命令执行；`work/m4-04/run-m4-04.mjs` 在 `ANAE_EXPECT_SOURCE=real` 下会核对来源行，来源不是真实模型就直接失败，避免误记。

## 2026-12-04 · 真实 Qwen 连通（M4-20 本机设置）

### 环境与密钥边界

- 使用的页面：`http://127.0.0.1:5180/`（`npm run dev:studio`，`--mode local-agent`）。设置服务与 Agent 路由挂在同一个 Vite 进程里，画布通过同源 `/__anae/local-agent` 访问。
- 只读状态接口返回：`provider=openai-compatible`、`baseUrl=...compatible-mode/v1`、`model=qwen3.8-omni-flash`、`configured=true`、`remembered=true`、`loadFailed=false`，**不含密钥字段**。设置文件未读取，密钥未打印、未复制、未写入任何产物。
- 产物扫描 `work/m4-real/*.json` 与脚本，未发现 `sk-…`、`Bearer …` 形式的字符串。

### 一次真实请求

默认单正弦工程（`osc` 440 Hz），指令「在输出前加一个增益，把音量调低」。

| 项目 | 实际值 |
| --- | --- |
| 来源（界面） | `来源：真实模型 · openai-compatible · task-1 · qwen3.8-omni-flash` |
| 任务 ID | `task-1` |
| 模型 | `qwen3.8-omni-flash` |
| 服务端耗时 | 1703 ms |
| 事件 | `1:agent.started`、`2:agent.plan`、`3:agent.tool.started`、`4:agent.tool.finished`、`5:agent.succeeded` |
| 终态 | `succeeded`，唯一终态 |
| 建议 | `add-node gain_1 anae.gain@0.1.0 {gain:0.5}` → `connect osc.audioOut → gain_1.audioIn` → `set-output gain_1.audioOut` |
| 草稿摘要 | 「在 osc 前加入增益 gain_1；连线 conn_osc_gain；输出改为 gain_1.audioOut（基线修订 0）」 |
| 正式工程 | 生成期间保持修订 0 |

任务快照与事件全文见 [real-flow-result.json](../../../work/m4-real/real-flow-result.json) 的 `tasks.m401`。

### 失败路径（测试替身）

鉴权失败、超时、坏回复仍由替身覆盖：`node --test services/agent-runtime/test/*.test.ts services/api/test/*.test.ts`（401、超时、JSON 不合法、工具不合法）；M4-20 的设置测试覆盖连接失败保留旧配置与密钥脱敏。本轮未用真实服务制造这些失败。

### 复跑

```powershell
# 5180 已在运行；如需重启：npm.cmd run dev:studio -- --port 5180 --strictPort
node work/m4-real/run-real-flow.mjs        # 打开画布、发一次真实请求、导出四份 WAV
```

`run-real-flow.mjs` 在真实模型失败时会写出 `real-flow-result.json` 并以退出码 2 停止，不会继续用假数据补位。
