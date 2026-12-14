# 0012 · Agent Script Execution（M3-03 受控脚本执行）

2026-12-14 · 状态：已实施（第二轮返修 + M3-03 连续交付） · 范围：`services/anae-api`、Studio Agent 面板、公共 HTTP/TS 契约

## 1. 背景与目标

M3-02 的 Agent 只能把模型返回的结构化操作在 **API 主进程内** 用 SDK 组装成草稿；没有独立执行环境、没有资源上限、没有真实诊断驱动的有限自动修复，也无法在不改动工程的前提下渲染试听草稿。M3-03 要交付：

- Agent 能自主构建声音程序、发现可修复错误并有限修正，生成可试听、可确认应用的工程草稿；
- 模型永远不能执行任意源码（Python/JS/Shell），只能产生受限结构化操作；
- 真正的受控执行进程：默认禁网、不可读凭据与无关文件、不可直接写权威工程、不可任意创建子进程、有墙钟/CPU/内存/输入输出上限；
- 宿主二次校验、用户确认后以一次可撤销事务应用；
- 隔离能力无法验证时**拒绝执行并给出明确诊断**，不静默退化。

## 2. 执行架构

```text
Studio (Vue)
  └─ POST /projects/{sid}/agent/draft/tasks           宿主：模型路由 → 生成受限操作
        │
        ├─ Host (FastAPI, 单进程)
        │    ├─ 读取真实模块目录 / 精简工程上下文 / 基础修订
        │    ├─ 模型（现有 Provider）：只输出 {summary, operations[]}
        │    ├─ 宿主解析 + 白名单/参数/端口/结构校验 + 结构化诊断
        │    ├─ 构造 ExecutionTask（受限、版本化 JSON）──「只传数据，不传源码」
        │    ├─ run_isolated(trusted runner)  ← 独立低权限进程 + Job Object (+AppContainer)
        │    ├─ 读取有界结果 → 宿主 SDK 重新构建并逐字段比对 → 差异/可读 Python
        │    └─ 保存 draft 记录（内存 + 历史摘要）→ SSE 事件
        └─ 用户确认 → POST .../drafts/{id}/apply → 现有工程事务（一次撤销）
              预览 → POST .../drafts/{id}/preview → 原生引擎渲染候选图，不落盘原工程
```

三层职责：

1. **模型**：只产出受限结构化操作（白名单 `node.add` / `connection.add` / `parameter.set` / `output.set`）。
2. **宿主（可信）**：解析、校验、构造任务、启动执行进程、二次校验结果、生成可读 Python、维护草稿/修订/历史。
3. **执行进程（可信解释器 + 公开 SDK）**：只接收宿主构造的任务，在只读快照上执行白名单操作；不接收、不解释模型源码。执行结果只作为**候选工程**，不是权威工程。

## 3. 信任边界

| 边界 | 信任 | 说明 |
| --- | --- | --- |
| 模型输出 | **不可信数据** | 只接受受限 JSON 操作；未知操作/字段整批拒绝；绝不 `exec`/`eval`/`import` 模型文本 |
| 执行进程任务输入 | 宿主构造 | 任务 JSON 由宿主校验后写入 staging；执行进程只读 |
| 执行进程输出 | **不可信数据** | 宿主重新校验：操作白名单、参数与端口、图结构，并用宿主 SDK 重建候选图，逐字段比较 |
| 执行进程本身 | 可信代码 | 仓库内的 `executor_runner.py`，不来源于模型；公开 SDK/Core 仍是唯一建图入口 |
| 用户确认 | 必需 | 应用走现有 `apply_operations` + 修订/锁/撤销；失败/取消/过期不改工程 |

## 4. Windows 隔离方式

执行进程由 `anae_agent/sandbox.py` 启动，按能力探测结果选择等级：

1. **AppContainer（强隔离，默认要求）**
   - `userenv!CreateAppContainerProfile` 建立每服务唯一的容器 profile，派生容器 SID；
   - 以当前进程 token 派生 LowBox token（`CreateAppContainerToken` / `TokenAppContainerSid`）；
   - `CreateProcessAsUserW(CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES)` 启动**基础解释器**（不用 venv shim），无任何 capability → 默认无网络（含 loopback）；
   - 仅对 staging 目录（读/写分开）与必要运行时目录临时授予容器 SID ACL；其他用户文件、API Key、无关工程不可读；
   - 执行进程创建子进程由 Job Object `ActiveProcessLimit=1` 拒绝；
   - 结束时 `TerminateJobObject` + 删除 profile 与 staging。
2. **Job Object 受限模式（资源隔离，非安全隔离）**
   - 若 AppContainer 无法建立：仍以独立子进程 + Job Object 限制墙钟/CPU/内存/进程数/输出并回收进程树；
   - 该模式**不提供**网络与文件读隔离，因此只在“执行的是宿主构造的结构化任务、模型源码从不执行”的前提下允许，并在 API/UI/历史中**显式标注** `isolation=job_limited`，绝不声称安全隔离；
   - 产品默认（且不可关闭）只接受已验证 AppContainer；弱模式仅测试可显式构造，且 `run_build`
     拒绝用弱模式生成可应用草稿。测试可用 `ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE=1` 强制验证拒绝路径。
3. **不可用**：连受限子进程都无法创建（缺少 Python/权限/平台）→ 拒绝执行，返回 `EXECUTION_ISOLATION_UNAVAILABLE`，不退回主进程执行。

> 探测记录与实测结论见 `docs/development/m3-03-script-execution.md` 与 `work/m3-03-sandbox-probe/report.md`。

## 5. 宿主与执行进程通信协议

版本化 JSON：`anae-execution/1`。

请求（staging `/input/task.json`）：
```json
{
  "schema": "anae-execution/1",
  "taskId": "exec-...",
  "mode": "build",
  "baseRevision": {"graphId": "...", "graphRevision": 3, "definitionRevision": 2},
  "baseDocument": { "...": "会话文档（只读快照）" },
  "operations": [ {"type": "node.add", "...": "..."} ],
  "limits": {"maxOperations": 128, "maxTaskBytes": 4194304},
  "catalog": {"path": "<只读模块目录>", "sha256": "..."}
}
```

响应（staging `/output/result.json`，有界写入）：
```json
{
  "schema": "anae-execution/1",
  "taskId": "exec-...",
  "status": "ok",
  "revision": {"graphId": "...", "graphRevision": 4, "definitionRevision": 2},
  "graph": { "...": "候选图" },
  "document": { "...": "候选会话文档" },
  "code": "project = anae.Project()\n...",
  "diagnostics": [],
  "resources": {"wallMs": 123, "cpuMs": 90, "maxRssBytes": 52428800, "resultBytes": 12345}
}
```
失败时 `status: "failed"` + `diagnostics`（结构化，见 §8），不会产生部分写入。stdout/stderr 只用于崩溃诊断，有硬上限；协议数据只走文件。

## 6. 输入输出契约与权限

- 执行进程只读：staging `/input/**`、Python 运行时、`packages/anae-core/python`、模块目录；只写 staging `/output/**`。
- 不继承宿主环境变量：显式最小 env（`PATH`、`SYSTEMROOT`、`WINDIR`、`TEMP`、`TMP`、`PYTHONIOENCODING`、`PYTHONDONTWRITEBYTECODE`）。
- 不读 `.env`/设置文件/凭据；任务 JSON 中不含 API Key、请求头、隐藏推理。
- 权威工程文件不在可写/可读授权范围内（AppContainer 模式）；Job 模式不保证读受限，因此该模式不执行任何非宿主构造输入。
- 任务与结果大小：任务 ≤ 4 MiB，结果 ≤ 2 MiB，stdout+stderr ≤ 256 KiB。
- 禁止网络：AppContainer 无 capability；Job 模式不提供网络隔离（显式标注）。
- 禁止任意子进程：`ActiveProcessLimit=1`（AppContainer 与 Job 模式都开启）。
- 可用资源预算（默认值，均由环境变量可配置并记录在响应中）：

| 资源 | 默认 | 依据 |
| --- | --- | --- |
| 墙钟 | 15 s | 结构化建图 + 代码生成为毫秒级；15 s 覆盖慢盘与 GC，超时即杀进程树 |
| CPU | 8 s | 约为墙钟一半，防死循环；Job Object 按 CPU 时间配额执行 |
| Job 内存 | 512 MiB | 128 操作 + 图文档序列化的安全上限；≥ 实测峰值 8× |
| 进程内存 | 384 MiB | 单进程上限，防止把整机内存打满 |
| 活动进程数 | 1 | 禁止执行进程派生任何子进程 |
| stdout+stderr | 256 KiB | 崩溃诊断足够，超出即截断并终止 |
| 操作数 | 128 | 沿用 M3-02 单轮预算 |
| 自动修复 | 1 次额外模型调用（硬上限 2 次模型调用） | 覆盖“参数越界/类型错误”类可修复错误；预算可配置 0–2 |

## 7. 超时与取消

- 宿主每 20 ms 轮询：取消事件 → `TerminateJobObject`（含子进程树）；墙钟到期 → 同上；输出超限 → 同上。
- 结果：`draft.cancelled` / `DRAFT_TIMEOUT` / `EXECUTION_CRASHED` / `LIMIT_*`；任何情况下不写原工程。
- 取消后执行进程被回收，staging 临时目录删除；残留进程检查失败时返回 `CLEANUP_LEFTOVERS` 诊断并记录，不阻塞用户体验（进程树由 Job 关闭兜底）。
- 草稿携带 `baseGraphRevision` + `baseDefinitionRevision`；应用/预览前重新校验，过期返回 `REVISION_CONFLICT` 并标记草稿 `expired`。

## 8. 诊断与自动修复

单条诊断（宿主生成，公开、脱敏）：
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
  "message": "...",
  "suggestion": "把 frequency 调整到 40–2000 Hz（当前 9000 Hz）",
  "repairable": true
}
```
覆盖：未知模块、未知参数、参数越界、参数类型错误、不存在的端口、不兼容连线、非法结构、SDK 校验失败、脚本语法/受限语义错误。

修复循环（默认预算 1）：
`模型生成 → 宿主校验（失败）→ 脱敏诊断 → 模型修正 → 重新校验 → 隔离构建 → 返回可确认草稿`。每次尝试记录耗时、模型调用数、Token 用量与停止原因；预算耗尽返回 `DRAFT_REPAIR_BUDGET_EXHAUSTED` + 诊断 + 手动修正/重新生成入口。以下情况不自动修复：用户取消、权限拒绝、工程身份变化、修订过期、资源超限、凭据错误。禁止静默截断非法参数冒充修复成功。

## 9. 失败恢复与兼容性

- 工程文件格式、SoundGraph Schema、既有 HTTP/TS 契约均不变；新增字段为兼容扩展。
- 旧草稿记录（M3-02 内存草稿）无 `execution` 字段时仍可应用/丢弃；读取历史时容错。
- 执行失败/取消/超时/崩溃/过期草稿不改变工程、修订、撤销栈；应用为一次 `graph.apply` 事务。
- 若隔离能力探测失败：默认直接拒绝执行并返回明确诊断（无静默降级；同步/异步草稿接口一致），不创建草稿、不改工程、不留子进程/临时资源。
- 诊断/事件/历史只保存用户可见信息，不保存推理、密钥、请求头、原始日志。

## 10. 决策记录

- **不新造引擎/会话体系**：执行进程通过公开 `anae_sdk`/Core 建图，宿主再次用同一 SDK 校验，保持三入口一致。
- **不在执行进程渲染音频**：草稿试听由宿主用现有原生引擎从候选图渲染（数据可信、修订隔离），避免把大二进制跨进程传输。
- **事件驱动 UI**：执行阶段、耗时、修复次数、资源使用全部来自真实事件；模型文本不能伪装成执行成功。
- **自动修复预算默认 1**：覆盖常见参数/类型错误，同时限制成本与循环；可配置、可观察、有硬上限。
