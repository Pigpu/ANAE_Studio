# Agent Script Execution 契约（M3-03，草案 v1）

> **状态：M3-03 交付契约（2026-12-14）。** 本文件定义 Agent 声音程序草稿的受控执行：信任边界、
> 隔离等级、`anae-execution/1` 任务协议、资源上限、取消/超时/崩溃语义、公开诊断与有限自动修复、
> 草稿执行记录以及兼容性。架构决定见 [ADR 0012](../adr/0012-agent-script-execution.md)；实现见
> `services/anae-api/anae_agent/sandbox.py`（隔离进程）、`execution_runner.py`（可信子进程解释器）、
> `execution.py`（宿主任务构造与二次校验）。
>
> 关联契约：[agent-execution-events.md](agent-execution-events.md)（草稿任务 SSE 事件，加性章节 §5）、
> [agent-sdk-programming.md](agent-sdk-programming.md)（HTTP 草稿记录、预览与应用）、
> [agent-project-history.md](agent-project-history.md)（历史中的可选执行摘要）、
> [anae-http-api.md](anae-http-api.md)（服务边界与错误映射）、
> [schemas/agent-project-history.v1.schema.json](schemas/agent-project-history.v1.schema.json)。
>
> 任务卡：[M3-03 Script Execution](../development/tasks/m3-03-script-execution.md)。
>
> 本文只描述**当前实现已经具备或 M3-03 必须交付**的行为；`sandbox.py`/`execution_runner.py`/
> `execution.py` 与 ADR 0012 的差异按代码记录，并在 §11 集中列出。模型产生的任何源码（Python/JS/
> Shell）都不执行、不解释、不落盘为可执行入口。

## 0. 术语与不变量

| 术语 | 含义 |
| --- | --- |
| 模型 | 只输出 `{summary, operations[]}` 受限 JSON 的 LLM；输出是不可信数据。 |
| 宿主 | FastAPI 服务进程：解析/校验模型输出、构造任务、启动隔离进程、二次校验结果、维护草稿/事件/历史。 |
| 执行进程（runner） | 仓库内受信任的 `execution_runner.py` + 公开 `anae_sdk`/Core，只在宿主构造的任务上执行白名单操作。 |
| 候选工程 | 执行进程返回的 `graph`/`document`/`revision`/`code`；**不是**权威工程。 |
| 权威工程 | `.soundgraph` 工程文件中的 SoundGraph，仍是声音程序唯一权威来源。 |
| 草稿 | 宿主二次校验通过、展示给用户的候选工程记录；应用与否是普通工程事务。 |
| 任务 | 一次 `anae-execution/1` 请求（`taskId` 唯一）；一次草稿生成可包含 1–2 个任务。 |

不变量（实现与测试必须保持）：

- **I1 不执行模型源码**：模型文本永不进入 `exec`/`eval`/`compile`/`import`；执行进程只解释宿主
  构造的受限操作 JSON。
- **I2 失败不改工程**：取消、超时、崩溃、校验失败、隔离不可用、结果不一致，都不写权威工程，
  不推进 `graphRevision`/`definitionRevision`，不清空撤销栈。
- **I3 子进程输出不可信**：在执行进程结果被宿主用同一公开 SDK 重建并逐字段/哈希比对之前，
  不得展示为草稿，更不得应用。
- **I4 隔离失败即拒绝**：无法建立受验证隔离且部署要求隔离时，拒绝执行并返回明确诊断，
  绝不退化为 API 主进程执行。
- **I5 隐私最小化**：任务、事件、草稿和历史上限内只保存用户可见/结构性信息；不保存隐藏推理、
  API Key、请求头、原始网络日志、未脱敏的宿主路径。
- **I6 一次可撤销事务**：草稿应用在用户确认后通过现有 `graph.apply` 提交一次，撤销一步恢复。

## 1. 信任边界

| 边界 | 信任 | 宿主必须做的事 |
| --- | --- | --- |
| 模型输出 | **不可信数据** | 只接受受限 JSON 信封；未知操作类型整批拒绝；字段/类型/参数范围/端口/层由宿主校验；绝不执行或 `import` 模型文本。 |
| 宿主（FastAPI 进程） | 可信 | 读取权威工程快照与真实模块目录；构造任务；启动/终止隔离进程；二次校验结果；维护修订、草稿、事件和历史。 |
| 任务输入（staging `task.json`） | 宿主构造 | 只写数据、不写源码；UTF-8 JSON；大小上限；执行进程只读。 |
| 执行进程代码（`execution_runner.py`） | 可信宿主代码 | 来自仓库，不来自模型；复制进 staging 只读目录；只用公开 SDK/Core 建图；不联网读凭据。 |
| 执行进程输出（`result.json`、stdout/stderr） | **不可信数据** | 校验 `schema`/`taskId`/`status`；操作白名单重新校验；用宿主 SDK 从同一 `baseDocument` 重建；候选图 canonical JSON 哈希、`graphRevision`、可读 Python 必须与宿主结果一致；不一致即失败。stdout/stderr 只用于崩溃诊断，绝不当作成功证据。 |
| 用户确认 | 必需 | 预览与勾选后才可应用；应用走现有修订/锁/事务，失败/取消/过期不改工程。 |
| 事件与历史 | 展示层 | 只含脱敏事实（阶段、耗时、资源、诊断、哈希）；模型自由文本不得伪装成“执行成功”。 |

补充规则：

- 模型输出中的未知字段可以忽略，但**未知操作类型、超过 128 条操作、空操作**整批拒绝；不得
  “取非法操作的一个子集”冒充成功。
- 宿主预校验（模块/参数/端口/层/结构）先于隔离进程启动；非法批根本不进入执行进程。
- 执行进程只能通过任务 JSON 收到：基础文档快照、受限操作、任务/修订元数据、上限元数据；
  不接收提示词、模型原始文本、API Key、请求头或宿主环境变量。

## 2. 隔离等级与强制策略

执行进程由 `ExecutionSandbox` 启动。能力探测每进程缓存一次；等级、`verified` 和 `warnings`
必须随草稿记录、`execution.*` 事件和（可选）历史公开。

| 等级 `mode` | `verified` | 强制内容 | `warnings` | 行为 |
| --- | --- | --- | --- | --- |
| `appcontainer` | `true`（仅探测通过后） | AppContainer LowBox token（无任何 capability）+ Job Object：默认无网络（含 loopback）；文件读仅 staging/运行时只读授权；写仅 staging `output`/`tmp`；`ActiveProcessLimit=1` 禁止派生进程；环境变量清洗。 | `[]` | 产品首选且可声称“隔离已验证”的唯一模式。 |
| `job_limited` | `false` | 独立子进程 + Job Object 的资源限制（墙钟/CPU/内存/进程数/输出）+ 环境清洗；**无网络与文件读写隔离**。 | `network_not_isolated`、`file_reads_not_isolated`、`file_writes_not_isolated` | **仅测试/内部诊断可构造**：用于证明资源限制与降级诊断；产品入口永远不会以该模式生成可应用草稿（`ExecutionService.run_build` 拒绝，返回 `EXECUTION_ISOLATION_UNVERIFIED`）。 |
| `unavailable` | `false` | 连受限子进程都无法创建（平台/解释器/权限/策略拒绝）。 | 诊断性原因 | 拒绝执行；返回 `EXECUTION_ISOLATION_UNAVAILABLE`；**不**回退到主进程执行。 |

AppContainer 建立路径（实现约束，供审计）：

1. `userenv!CreateAppContainerProfile` 建立容器 profile 并派生容器 SID；以当前进程 token 派生
   LowBox token（`NtCreateLowBoxToken` / `CreateAppContainerToken`）。
2. `CreateProcessAsUserW(CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT,
   PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES)` 启动**基础解释器**（不经 venv shim，避免多出一个
   子进程触发 `ActiveProcessLimit=1`）；无 capability → 默认无网络。
3. 仅对 staging 目录和必要运行时目录临时授予容器 SID ACL：staging `input` 只读、`output`/`tmp`
   写；Python 运行时、`packages/anae-core/python` 与模块目录只读。
4. 结束用 `TerminateJobObject` 回收进程树并删除临时目录；服务关闭时删除容器 profile 并撤销运行时
   ACL。

强制隔离（fail-closed，**默认即产品行为**）：

- 产品入口（FastAPI 的异步草稿任务与同步草稿接口共用 `ExecutionService.run_build`）**必须**拿到
  `appcontainer` + `verified=true` 才允许执行；任何探测失败、未验证或弱模式都判为
  `isolation_unavailable` 并拒绝，绝不静默降级，也绝不退回主进程执行。
- 该策略没有“关闭开关”：普通环境变量/配置不能绕过隔离要求。代码只允许测试显式构造
  `ExecutionSandbox(require_isolation=False)` 探测弱模式；即使这样，`run_build` 也拒绝产生可应用草稿。
- 公开错误码：探测失败为 `ISOLATION_APPCONTAINER_UNAVAILABLE`，弱模式被拒绝为
  `EXECUTION_ISOLATION_UNVERIFIED`；sandbox 内部细分诊断可能是
  `ISOLATION_UNAVAILABLE` / `ISOLATION_LAUNCH_FAILED` / `ISOLATION_TOKEN_UNAVAILABLE` /
  `ISOLATION_GRANT_FAILED`，宿主必须保留原始诊断与恢复建议。
- 只有测试环境可设置 `ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE=1` 让探测**更严格**（强制返回不可用），
  用于 HTTP 拒绝路径回归；它不能把不可用变为可用。
- 隔离失败不是可修复错误：不自动修复、不重复调用模型，不产生草稿；原工程、历史、撤销栈不变，
  不留下执行进程或 staging 临时资源；`execution.started` 不得在没有真正隔离时点亮。
- 非 Windows 平台：没有已验证的 AppContainer，默认直接判为不可用并拒绝执行（见 §11）。

## 3. 任务协议 `anae-execution/1`

传输只走 staging 文件，stdout/stderr 只用于崩溃诊断：

```text
%TEMP%/anae-execution/anae-exec-<random>/
  input/task.json             宿主写入，执行进程只读
  input/execution_runner.py   宿主从仓库复制，执行进程只读
  output/result.json          执行进程有界写入
  tmp/                        TEMP/TMP 指向此处
```

### 3.1 请求

```json
{
  "schema": "anae-execution/1",
  "taskId": "exec-1a2b3c4d5e6f7a8b",
  "mode": "build",
  "baseRevision": {"graphId": "g-metal-001", "graphRevision": 3, "definitionRevision": 2},
  "baseDocument": {"format": "anae-project", "fileVersion": 4, "graph": {"...": "..."}},
  "operations": [
    {"type": "node.add", "node": {"id": "noise-1", "moduleId": "anae.noise-burst",
      "moduleVersion": "0.1.0", "layerId": "main", "parameters": {"frequency": 440}}}
  ],
  "limits": {"maxOperations": 128, "maxResultBytes": 2097152}
}
```

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `schema` | string | 是 | 固定 `"anae-execution/1"`；不符即 `EXECUTION_TASK_INVALID`。 |
| `taskId` | string | 是 | 宿主生成（`exec-` + 16 hex），响应必须原样回显；不匹配视为结果不可信。 |
| `mode` | string | 是 | 当前固定 `"build"`（在只读快照上应用白名单操作生成候选工程）。 |
| `baseRevision` | object | 是 | `{graphId, graphRevision, definitionRevision}`，用于草稿记录与订阅；执行进程不据此写工程。 |
| `baseDocument` | object | 是 | 会话文档只读快照（含 `graph`）；执行进程在其上创建临时 SDK 会话。 |
| `operations` | array | 是 | 1–128 条；仅 `node.add` / `connection.add` / `parameter.set` / `output.set`。 |
| `limits` | object | 是 | `{maxOperations, maxResultBytes}`；仅作协议上限声明，宿主以自身配置为准。 |

约束：

- 任务总大小上限 **4 MiB**（UTF-8 序列化后）。宿主在写盘前检查，超限 → `EXECUTION_TASK_TOO_LARGE`，
  不启动进程。runner 内部另有 8 MiB 容错检查，正常路径永远不会触发。
- 模块目录**不在**任务 JSON 中：runner 通过命令行参数 `--catalog <path>` 读取真实模块目录；
  宿主在启动前已用同一目录完成预校验，随后又在二次校验中以实时目录复核。运行时目录同样通过
  `--core <path>` 传入，不写进任务。
- 沙箱以 `--max-result-bytes <n>` 传入结果上限；runner 只接受这三个协议参数。
- 任务 JSON 不得包含提示词、模型原始输出、密钥、请求头或绝对宿主路径以外的隐藏信息。

### 3.2 响应

成功（runner 写入 `output/result.json`）：

```json
{
  "schema": "anae-execution/1",
  "taskId": "exec-1a2b3c4d5e6f7a8b",
  "status": "ok",
  "revision": {"graphId": "g-metal-001", "graphRevision": 4, "definitionRevision": 2},
  "graph": {"...": "候选图"},
  "document": {"...": "候选会话文档"},
  "code": "project = anae.Project()\n...",
  "diagnostics": [],
  "resources": {"wallMs": 123}
}
```

失败（同一协议，`status: "failed"`）：

```json
{
  "schema": "anae-execution/1",
  "taskId": "exec-1a2b3c4d5e6f7a8b",
  "status": "failed",
  "diagnostics": [{"severity": "error", "code": "OUT_OF_RANGE", "operationIndex": 5,
                   "operationType": "parameter.set", "message": "...", "repairable": true}]
}
```

| 字段 | 类型 | 成功必填 | 规则 |
| --- | --- | --- | --- |
| `schema` | string | 是 | 固定 `"anae-execution/1"`。 |
| `taskId` | string | 是 | 必须等于请求 `taskId`。 |
| `status` | `"ok"\|"failed"` | 是 | `failed` 时不得携带部分 `graph`/`document`。 |
| `revision` | object | 是 | `{graphId, graphRevision, definitionRevision}`；宿主必须与重建结果一致。 |
| `graph` | object | 是 | 候选 SoundGraph；宿主以 canonical JSON 哈希比对后丢弃子进程值，改用宿主重建值。 |
| `document` | object | 是 | 候选会话文档（同快照结构）。 |
| `code` | string | 是 | 可读 Python（≤128 KiB）；**永不执行**，仅用于解释/往返；必须与宿主生成结果完全一致。 |
| `diagnostics` | array | 是 | 失败时为公开诊断数组；成功时为 `[]`。 |
| `resources` | object | 否 | runner 自报 `{wallMs}`，仅供诊断；权威资源数据由沙箱测量（§4、§7）。 |
| `stderr` | string | 否 | 仅 `EXECUTION_INTERNAL` 失败时附最后 4 KiB traceback 片段（脱敏后仅供诊断）。 |

宿主接受规则（`execution.py::_revalidate`）：

1. `schema == "anae-execution/1"` 且 `taskId` 回显一致，否则 `EXECUTION_RESULT_INVALID`。
2. `status == "ok"` 且 `revision`/`graph`/`document` 均为对象，否则失败。
3. 结果大小 ≤ **2 MiB**；JSON 非法 → `EXECUTION_RESULT_INVALID`；文件缺失 → `EXECUTION_RESULT_MISSING`；
   超限 → `EXECUTION_RESULT_TOO_LARGE`。
4. 宿主用同一 `baseDocument` + `operations` 重建；候选图 canonical JSON sha256、`graphRevision`、
   `code` 三者任一不一致 → `EXECUTION_RESULT_MISMATCH`，整次执行失败。
5. 结果只是候选：宿主重建值进入草稿，子进程返回的 `graph`/`document`/`code` 不直接保存或应用。

### 3.3 退出码与协议错误

- runner 对任务级错误仍以退出码 `0` 结束并写 `status: "failed"` 结果，宿主据 `status`/diagnostics
  判定；只有崩溃/被杀才会得到非零退出码。
- 任务缺失或超限 → `EXECUTION_TASK_INVALID`（`repairable: false`）。
- 结果写盘失败或超限时 runner 会用“超大结果”失败信封重写，避免宿主读到半截 JSON。

## 4. 资源上限

默认值（`ExecutionLimits`，每进程启动时从环境变量读取一次；非法值回退默认）：

| 资源 | 默认 | 环境变量 | 下限/说明 |
| --- | --- | --- | --- |
| 墙钟 | 15 s | `ANAE_EXECUTION_WALL_SECONDS` | ≥0.5；到期由宿主 kill 整棵进程树。 |
| CPU | 8 s | `ANAE_EXECUTION_CPU_SECONDS` | ≥1；Job Object 用户时间配额。 |
| Job 内存 | 512 MiB | `ANAE_EXECUTION_JOB_MEMORY_MB` | ≥16 MiB；整棵任务内存。 |
| 进程内存 | 384 MiB | `ANAE_EXECUTION_PROCESS_MEMORY_MB` | ≥16 MiB；单进程。 |
| 活动进程数 | 1 | `ANAE_EXECUTION_ACTIVE_PROCESSES` | ≥1；1 = 禁止派生任何子进程。 |
| stdout+stderr | 256 KiB | `ANAE_EXECUTION_OUTPUT_BYTES` | ≥4096；超限截断并终止。 |
| 操作数 | 128 | —（固定 `MAX_OPERATIONS`） | 与 M3-02 单轮预算一致。 |
| 任务大小 | 4 MiB | —（固定） | 宿主写盘前拒绝。 |
| 结果大小 | 2 MiB | —（固定） | 宿主读取时拒绝。 |
| 自动修复预算 | 1 次额外模型调用 | `ANAE_EXECUTION_REPAIR_BUDGET` | 0–1，硬上限 2 次模型调用总数（见 §6）。 |
| 强制隔离 | 始终开启 | —（无关闭开关） | 只接受已验证 AppContainer；测试可用 `ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE=1` 强制更严格地拒绝。 |

规则：

- 有效上限必须在 `execution.started` 事件的 `limits` 中如实报告（字段名同 `ExecutionLimits.to_dict`：
  `wallSeconds`/`cpuSeconds`/`jobMemoryBytes`/`processMemoryBytes`/`activeProcesses`/
  `maxOutputBytes`/`maxResultBytes`/`maxTaskBytes`）；UI/审计据此显示，不得自行编造。
- Job 限额是配额而非调度器：CPU 配额触发表现为退出码 `0xC0000044`（`STATUS_QUOTA_EXCEEDED`），
  墙钟由宿主看门狗独立保证；两者都命中时以先发生者为准。
- 内存上限触发可能是子进程 `MemoryError`（runner 映射为 `LIMIT_MEMORY_EXCEEDED`）或进程被杀
  （`EXECUTION_CRASHED`），宿主按诊断码/停止原因归类，不得静默当作成功。
- 以上为**单任务**上限；并发草稿任务数不由此表约束，由宿主队列/预算另行控制。

## 5. 取消、超时、崩溃与清理

宿主以约 20 ms 轮询执行进程：

| 触发 | 宿主动作 | 公开结果（草稿任务事件/停止原因） |
| --- | --- | --- |
| 用户取消（`POST .../tasks/{taskId}/cancel`） | 设置取消事件 → `TerminateJobObject` 回收进程树；provider 请求同时取消 | `draft.cancelled`；`stopReason: "cancelled"`；任务内诊断 `CANCELLED`。 |
| 墙钟到期 | `TerminateJobObject` | 诊断 `LIMIT_WALL_CLOCK_EXCEEDED`；`stopReason: "timeout"`。 |
| CPU 配额 | Job 终止进程 | 诊断 `LIMIT_CPU_EXCEEDED`；`stopReason: "limit_exceeded"`。 |
| 内存配额 | 分配失败/进程被杀 | `LIMIT_MEMORY_EXCEEDED` 或 `EXECUTION_CRASHED`；`stopReason: "limit_exceeded"`/`"crash"`。 |
| 输出超限 | 截断并 `TerminateJobObject` | 诊断 `LIMIT_OUTPUT_EXCEEDED`；`stopReason: "limit_exceeded"`。 |
| 进程崩溃 | 读取退出码与有界 stderr | 诊断 `EXECUTION_CRASHED`；`stopReason: "crash"`。 |
| 结果缺失/非法/超限 | 拒绝结果 | `EXECUTION_RESULT_MISSING` / `EXECUTION_RESULT_INVALID` / `EXECUTION_RESULT_TOO_LARGE`；`stopReason: "crash"`/`"result_mismatch"`。 |
| 清理失败 | 记录并继续（Job 关闭兜底） | 诊断 `CLEANUP_LEFTOVERS`（不阻塞用户，不回写工程）。 |

清理保证：

- staging 目录在 `finally` 中删除（重试 3 次后尽力删除；失败只报 `CLEANUP_LEFTOVERS`）。
- AppContainer 模式额外撤销本次 staging ACL；服务关闭时删除容器 profile 并撤销运行时目录授权。
- 任何路径都不读写权威工程文件；子进程环境为显式最小集合，宿主 `ANAE_*`、API Key、token、
  cookie、proxy 等名称被过滤。
- 取消/超时/崩溃后的迟到结果一律丢弃；终态事件之后不得再追加事件。
- 取消是“尽快停止”而非事务点：执行进程被 kill 时不保证已写内容完整；只有宿主二次校验成功的
  候选才能生成草稿，因此不存在“部分应用”。

## 6. 诊断与有限自动修复

### 6.1 公开诊断对象

宿主生成并脱敏（子进程诊断经归一化），单条形状：

```json
{
  "severity": "error",
  "code": "OUT_OF_RANGE",
  "operationIndex": 5,
  "operationType": "parameter.set",
  "nodeId": "modal-resonator-2",
  "moduleId": "anae.modal-resonator",
  "parameterId": "frequency",
  "value": 9000,
  "expectedType": "number",
  "allowedRange": {"minimum": 40, "maximum": 2000},
  "unit": "Hz",
  "message": "frequency=9000 超出允许范围 [40, 2000] Hz。",
  "path": "/operations/5",
  "suggestion": "改为 40–2000 Hz 之间；默认值 440。",
  "repairable": true
}
```

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `severity` | 是 | `error`/`warning`/`info`；草稿失败路径目前只有 `error`。 |
| `code` | 是 | 公开稳定错误码（大写蛇形，见 §6.2）；不得携带原始异常类名。 |
| `message` | 是 | 面向用户的可理解文本；不含密钥、堆栈、完整网络日志。 |
| `operationIndex` | 否 | 1 基操作序号；与 `operations[]` 对应。 |
| `operationType` | 否 | 四类白名单操作之一。 |
| `nodeId` / `moduleId` / `parameterId` | 否 | 定位字段。 |
| `value` / `expectedType` | 否 | 错误值/期望类型（仅标量/短值）。 |
| `allowedRange` | 否 | `{minimum, maximum}` 或 `null`。 |
| `unit` | 否 | 参数单位串。 |
| `path` | 否 | JSON Pointer（SDK 诊断用）。 |
| `suggestion` | 否 | 具体修正建议（如允许范围、可用端口）。 |
| `repairable` | 否 | `true`/`false`；缺省时宿主按 §6.3 的致命码规则判定。 |

### 6.2 诊断码（公开）

| 类别 | 代码 |
| --- | --- |
| 操作/参数校验 | `UNKNOWN_OPERATION`、`INVALID_NODE(_ID)`、`DUPLICATE_NODE_ID`、`UNKNOWN_MODULE`、`UNKNOWN_LAYER`、`UNKNOWN_NODE`、`UNKNOWN_PARAMETER`、`UNKNOWN_PORT`、`INVALID_PARAMETERS`、`INVALID_VALUE`、`INVALID_CONNECTION`、`INVALID_OUTPUT`、`OUT_OF_RANGE`、`DUPLICATE_CONNECTION_ID` |
| 任务协议 | `EXECUTION_TASK_INVALID`、`EXECUTION_TASK_TOO_LARGE`、`EXECUTION_RESULT_MISSING`、`EXECUTION_RESULT_INVALID`、`EXECUTION_RESULT_TOO_LARGE`、`EXECUTION_RESULT_MISMATCH` |
| 宿主重建 | `EXECUTION_SESSION_FAILED`、`EXECUTION_CODE_FAILED`、`EXECUTION_BUILD_FAILED`、`EXECUTION_INTERNAL`、`EXECUTION_CRASHED` |
| 资源限制 | `LIMIT_WALL_CLOCK_EXCEEDED`、`LIMIT_CPU_EXCEEDED`、`LIMIT_MEMORY_EXCEEDED`、`LIMIT_OUTPUT_EXCEEDED`、`LIMIT_PROCESS_COUNT_EXCEEDED` |
| 隔离 | `EXECUTION_ISOLATION_UNAVAILABLE`（公开拒绝码）、`ISOLATION_UNAVAILABLE`、`ISOLATION_APPCONTAINER_UNAVAILABLE`、`ISOLATION_LAUNCH_FAILED`、`ISOLATION_TOKEN_UNAVAILABLE`、`ISOLATION_GRANT_FAILED` |
| 取消/修订/清理 | `CANCELLED`、`REVISION_CONFLICT`、`CLEANUP_LEFTOVERS` |

新增代码必须保持“公开、脱敏、稳定”的语义；不得把 provider 原始错误体或进程命令行放进 `message`。

### 6.3 有限自动修复

修复循环（默认预算 1，硬上限 2 次模型调用）：

```text
attempt 1: 模型生成 → 宿主解析/白名单/参数/端口校验 → 隔离执行 → 宿主二次校验 → 草稿
   └─ 可修复的校验失败：validation.failed → repair.started（脱敏诊断 + 上一版 operations）
attempt 2: 模型修正 → 同上（最多到第 2 次模型调用）
   └─ 成功 → 草稿（repair=true）；仍失败/预算耗尽 → DRAFT_REPAIR_BUDGET_EXHAUSTED → draft.failed
```

- **预算**：`ANAE_EXECUTION_REPAIR_BUDGET`（额外模型调用次数，默认 1，允许 0–1；硬上限 2 次模型调用
  总数）。预算耗尽返回 `DRAFT_REPAIR_BUDGET_EXHAUSTED` + 最近诊断 + “修正并重新生成”入口；不得
  无限重试，也不得静默丢弃诊断。
- **触发条件**：只对**可修复的校验诊断**自动修复（预校验/宿主重建返回的参数越界、类型、未知端口等）。
- **不自动修复**：用户取消；权限/凭据拒绝（`UNAUTHORIZED`/`FORBIDDEN`/`PERMISSION_DENIED`/
  `CREDENTIALS_INVALID`）；工程身份/修订过期（`REVISION_CONFLICT`）；资源超限（`LIMIT_*`）；隔离不可用
  （`ISOLATION_*`/`EXECUTION_ISOLATION_UNAVAILABLE`）；结果不一致（`EXECUTION_RESULT_MISMATCH`）；
  崩溃/协议错误（`EXECUTION_CRASHED` 等）；provider 未配置（`PROVIDER_NOT_CONFIGURED`）。
  这些失败直接 `draft.failed`，由用户手动重试或修正。
- **repairable 判定**：诊断含任一上述致命码，或显式 `repairable: false` → 不可修复；否则可修复。
- **禁止静默截断非法参数冒充修复成功**：不得把越界值 clamp 到范围、删除非法操作或丢弃字段后
  继续；修正必须来自新一轮模型输出并重新走完整校验。
- 每次尝试记录到草稿 `execution.attempts[]`（§7）；`repair` 停止原因只能取
  `completed`/`budget_exhausted`/`not_repairable`/`cancelled`/`limit_exceeded`/
  `isolation_unavailable`/`revision_expired`/`internal_error` 之一。

## 7. 宿主二次校验与草稿执行记录

### 7.1 二次校验清单（生成草稿前）

1. 子进程结果协议：`schema`/`taskId`/`status`/`revision`/`graph`/`document`/`code`（§3.2）。
2. 操作白名单与参数/端口/层/结构：宿主预校验使用实时模块目录；二次校验前再以实时目录复核，
   不得只信任子进程结论。
3. 宿主 SDK 重建：以 `baseDocument` + 同一操作批重建，读取宿主 `graph`/`document`/`revision`/`code`。
4. 一致性：候选图 canonical JSON sha256、`graphRevision`、可读 Python 三者与宿主结果完全一致；
   否则 `EXECUTION_RESULT_MISMATCH`，不生成草稿。
5. 大小：代码 ≤128 KiB（`DRAFT_TOO_LARGE`），结果 ≤2 MiB；超限失败。
6. 任一失败都只产生诊断与 `draft.failed`，不修改工程、不写历史。

### 7.2 草稿记录中的 `execution`（公开、加性字段）

草稿记录在原 M3-02 字段基础上**新增可选** `execution` 对象；旧草稿无此字段仍可应用/丢弃：

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `taskId` | string | 是 | 最后一次执行的 `exec-…` 任务 id。 |
| `mode` | string | 是 | 任务模式，当前固定 `"build"`。 |
| `isolation` | object | 是 | `{mode, verified, warnings[string]}`；`mode ∈ appcontainer/job_limited`，`verified` 为布尔，`warnings` 为公开警告串。**不包含** `detail`（内部路径/容器 SID 等不得公开或持久化）。 |
| `baseGraphRevision` | integer ≥0 | 是 | 生成草稿时的工程 `graphRevision`。 |
| `baseDefinitionRevision` | integer ≥0 | 是 | 生成草稿时的 `definitionRevision`。 |
| `graphId` | string | 是 | 基础图 id。 |
| `attempts` | array | 是 | 每次模型调用的尝试记录，1–2 条（§7.3）。 |
| `repair` | object | 是 | `{budget, used, stopReason}`；`budget` 为额外模型调用预算（0–1），`used` 为已用次数，`stopReason` 见 §6.3（成功时为 `completed`）。 |
| `resources` | object | 是 | `{wallMs, cpuMs, peakMemoryBytes, outputBytes}`，均为非负整数；来自沙箱测量。 |
| `startedAt` | UTC timestamp | 是 | 首次模型请求前。 |
| `finishedAt` | UTC timestamp | 是 | 草稿记录完成时。 |
| `durationMs` | integer ≥0 | 是 | 宿主测得的总耗时。 |
| `stopReason` | string | 是 | 执行停止原因：`completed`/`cancelled`/`timeout`/`crash`/`limit_exceeded`/`isolation_unavailable`/`validation_failed`/`result_mismatch`/`revision_expired`/`internal_error`。 |
| `codeSha256` | string | 是 | 可读 Python 的 sha256（64 位小写 hex）。 |
| `graphSha256` | string | 是 | 候选图 canonical JSON 的 sha256（64 位小写 hex）。 |

约束：

- `execution` 是**执行证据**，不是工程权威、不是撤销栈、不能用于回滚工程。
- `isolation.warnings` 必须如实来自探测结果；`job_limited` 的草稿在 UI/历史中必须显示“非安全隔离”。
- 事件 `execution.*` 的 `isolation`/`limits`/`resources` 与本节同名字段保持一致；时间字段统一
  UTC ISO-8601（`YYYY-MM-DDThh:mm:ss[.fff…]Z`）。
- 历史持久化时使用同一对象但受历史限额约束（attempts ≤2、每条诊断 ≤200、文件 ≤2 MiB），
  见 [agent-project-history.md](agent-project-history.md) §4.6。

### 7.3 `attempts[]` 单条

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `attempt` | integer | 是 | 1 基序号，1–2。 |
| `repair` | boolean | 是 | `true` 表示这是修复尝试（第 2 次模型调用）。 |
| `outcome` | string | 是 | `created`/`validation_failed`/`execution_failed`/`cancelled`/`timeout`/`limit_exceeded`/`isolation_unavailable`/`internal_error`。 |
| `modelLatencyMs` | integer ≥0 \| null | 否 | provider 报告的模型延迟；未报告为 `null`。 |
| `usage` | object \| null | 否 | 模型用量，camelCase 计数（`inputTokens`/`outputTokens`/`totalTokens`/`reasoningTokens`），与历史 §4.7 同形；未报告为 `null`。 |
| `durationMs` | integer ≥0 \| null | 否 | 该尝试从 `model.requested` 到产出/失败的耗时。 |
| `diagnostics` | array | 否 | 该尝试的公开展开诊断，≤200 条（§6.1）。 |

事件 `model.completed.payload.usage` 保持 M3-01 provider 原始计数（snake_case，见
[agent-execution-events.md](agent-execution-events.md)）；`attempts[].usage` 是宿主归一化后的
camelCase 投影，宿主只做字段改名，**不得补造数值**。

### 7.4 事件与 UI 规则

- 草稿任务事件（实际执行阶段）见 [agent-execution-events.md](agent-execution-events.md) §5；本契约
  不重复冻结类型表，只要求：`execution.started` 必须携带真实 `taskId`/`isolation`/`limits`，
  `execution.completed`/`execution.failed` 必须携带真实 `resources`；没有真实执行事件就不得点亮
  “执行”阶段。
- UI 只能用**已到达的真实事件**推进阶段；耗时优先使用服务端 `durationMs`/`elapsedMs`，本地计时器
  只能作为过渡显示。模型文本、`summary` 或推理内容不得被渲染为“执行成功”的证据。
- 终态前 SSE 断流/任务被淘汰/服务重启：客户端按 `STREAM_INTERRUPTED` 处理，不得把无终态的流当作
  成功，也不得据本地的最后阶段伪造完成。

## 8. 隐私与环境

- 执行进程环境：从宿主环境过滤后重建，显式设置 `TEMP`/`TMP`（staging `tmp/`）、`PYTHONIOENCODING=utf-8`、
  `PYTHONDONTWRITEBYTECODE=1`、`PYTHONNOUSERSITE=1`；过滤名称含 api key/token/secret/password/
  credential/auth/cookie/session/proxy/openai/anthropic/azure/aws 等以及全部 `ANAE_*`。
- 任务/结果/事件/历史/草稿中的执行摘要不得包含：提示词、模型原始输出、隐藏推理、API Key、请求头、
  原始网络日志、完整宿主路径、容器 SID、运行时授权清单（`isolation.detail` 仅内部使用）。
- 诊断与稳定错误码可以公开；哈希（`codeSha256`/`graphSha256`）不是密钥，可用于审计与对比。
- 执行沙箱不读取 `.env`、设置文件、凭据或无关工程文件（AppContainer）；`job_limited` 不保证读隔离，
  因此只允许执行宿主构造的结构化任务，且部署方应开启强制隔离。

## 9. 兼容性

- **工程文件格式不变**：`.soundgraph` v4、SoundGraph Schema、`fileVersion: 4`、工程修订/撤销语义
  均不变；执行结果从不直接写入工程。
- **HTTP/TS 契约加性扩展**：草稿记录新增可选 `execution`；新增草稿预览端点；草稿任务事件新增
  加性事件类型（见 [agent-execution-events.md](agent-execution-events.md) §5）。旧客户端忽略未知
  字段/事件类型仍可工作。
- **旧草稿兼容**：M3-02 内存草稿没有 `execution` 字段时仍可应用/丢弃；应用/预览不因字段缺失失败。
  历史 bundle 中无 `execution` 的 draft 仍通过 v1 schema（`version` 仍为 `1`）。
- **协议版本独立**：`anae-execution/1`（任务协议）、`anae-agent/1`（模型调用/运行事件）、历史
  `version: 1`、工程 `fileVersion: 4` 互不替代；不得混用版本号。
- **环境变量**：全部可选项；未设置时使用默认值。非法值回退默认并继续启动（不因配置错误阻塞服务）。
- 新增诊断码/停止原因/事件字段属加性变更；重命名或改变既有语义需按仓库版本规则评审并记录。

## 10. 契约验收（最低证据）

| 层 | 必须验证 |
| --- | --- |
| 单元 | 任务构造字段/大小、协议成功与失败信封、宿主 mismatch 检测、停止原因映射、修复预算（0/1/耗尽）、`execution` 记录字段、历史 schema 新旧兼容。 |
| 隔离 | 真实 Windows 上 `appcontainer` 能力探测；禁网、只读限制、禁止派生进程、无残留进程/staging；默认探测失败拒绝执行；显式构造的 `job_limited` 只用于资源限制诊断且不得产出可应用草稿。 |
| 失败 | 取消、墙钟/CPU/内存/输出超限、崩溃、结果超限/非法/不一致；失败前后工程字节、修订、撤销栈不变。 |
| 集成 | 模型 mock 驱动的“生成 → 诊断 → 修复 → 草稿 → 预览 → 应用/撤销 → 保存重开”全链路；图与 WAV 对比；事件阶段只来自真实事件。 |

真实探测记录与证据见 `work/m3-03-sandbox-probe/report.md`、`work/m3-03-exec-probe/`；复验命令和
当前结果由 M3-03 任务卡与 `work/` 运行记录给出。

## 11. 与 ADR 0012 的偏差记录（以代码为准）

| 项 | ADR 描述 | 当前实现 | 处理 |
| --- | --- | --- | --- |
| 任务请求里的 `catalog` | ADR §5 请求含 `catalog: {path, sha256}` | `execution.py::_task` 不发送 `catalog`；runner 通过 `--catalog <path>` 读取，宿主启动前已用实时目录预校验 | 本契约按代码：模块目录走进程参数，任务 JSON 不携带宿主路径 |
| 任务请求里的 `limits` | ADR §5 含 `maxTaskBytes` | 任务内只声明 `{maxOperations, maxResultBytes}`；任务大小上限由宿主固定 4 MiB 执行 | 本契约按代码记录：4 MiB 为宿主硬限，不随任务下发 |
| 结果资源字段 | ADR §5 示例 `resources: {wallMs, cpuMs, maxRssBytes, resultBytes}` | runner 自报 `{wallMs}`；权威资源由沙箱 `IsolatedRunResult` 提供 `{wallMs, cpuMs, peakMemoryBytes, outputBytes}` | 本契约统一采用沙箱字段；runner 自报值仅诊断 |
| runner 文件名 | ADR §3 写作 `executor_runner.py` | 实际文件为 `execution_runner.py` | 本契约与实现一致；ADR 文件名笔误待勘误 |
| 修复预算上限 | ADR：默认 1 次额外调用、硬上限 2 次模型调用 | 已按契约收敛：`execution.py` 的 `HARD_REPAIR_CAP = 1`，`ANAE_EXECUTION_REPAIR_BUDGET` 允许 0–1；`execution.attempts` 最多 2 条 | 一致；测试断言模型调用数 ≤2 且预算耗尽返回 `DRAFT_REPAIR_BUDGET_EXHAUSTED` |
| 非 Windows 探测 | ADR：平台不支持 → `unavailable` 拒绝 | 未设置强制隔离时探测回报 `job_limited` + `non_windows_host` 警告；设置后回报 `unavailable` | 本契约要求部署方开启强制隔离或仅部署 Windows；实现应把“平台不支持”统一收敛为拒绝 |
