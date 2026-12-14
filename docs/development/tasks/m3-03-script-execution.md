# M3-02e 返修与 M3-03 Script Execution

2026-12-14 · M3-02f（I-010）和 M3-03a（I-011）复验通过。M3-02g（I-013）复验通过，M3-02 与 M3-03 联合技术验收通过。见 [issue.md](../../../issue.md)。

## 此前开发与自测记录

2026-12-14 · 已授权连续开发。基线 feat/m3-01-model-provider 的 5183111 加本交接文档。先修复历史写入并自测，核心路径通过后直接实施 M3-03，统一交付和独立验收。保留 Markdown 与统一输入，不切分支、不提交、不推送，不动 5199。不启动 M3-04。

## 第一步 · 历史可靠性

按 [02 原卡](m3-02-sdk-programming.md) 最新复验记录，仅阻塞以下两项。

1. P0 同秒旧写覆盖。在锁内原子比较并更新每次必变的持久版本，时间只用于展示。兼容旧历史和旧客户端，旧写明确冲突。固定时钟重放 initial → new → stale，验证磁盘保留 new。覆盖并发、重启、清空后迟到写。
2. P1 首存与另存为。StudioShell 等待历史同步，更新真实路径和目标版本，保留未落盘对话。保存 A 后跨秒另存 B，B 包含最新会话与完整草稿，A 不变。模拟写失败后可重试，冲突不盲目覆盖。工程成功、历史失败须明确区分。补真实 HTTP 和 Studio 用例，回归 A→B→A、重开再保存和损坏隔离。

## 第二步 · 受限脚本执行与诊断修复

先审查 services/anae-api/app.py、anae_agent、packages/anae-core/python/anae/editor.py 的 preview、apply_code 以及 SDK 和脚本工作台。写 ADR 说明信任边界、Windows 实现、协议、资源预算和失败策略。

- 保留受限操作和脚本语法。模型只能输出结构化候选。独立低权限进程运行可信解释器和公共 SDK，接收最小工程快照及授权只读素材，返回有界结果、差异和诊断。禁止任意源码执行、网络、启动子进程、读取凭据或写原工程。验证操作系统权限限制，普通子进程或 Python 白名单单独使用不构成隔离。隔离不可用时拒绝执行并明确提示。
- 设置并记录墙钟、CPU、内存、输入输出和进程数上限。取消、超时、崩溃均回收进程树及临时资源。宿主重新校验结果，用户确认后核对身份、修订和锁，以一次可撤销事务应用。复用当前工程、预览、渲染和历史链路。
- Studio 显示真实阶段、耗时、取消、错误位置、节点、值和范围。允许基于脱敏诊断有限自动修复，首版默认至多一次额外模型请求，披露预算；取消、权限拒绝、旧修订、资源超限不自动重试。修正后仍需确认。不得保存密钥、隐藏推理或原始日志。
- 用真实隔离进程验证正常任务、非法操作、越权素材、禁网、超时、内存和输出超限、取消、崩溃、迟到结果。检查失败前后工程不变及无残留。模拟 Provider 验证修复成功和预算耗尽。Studio 从自然语言到草稿、差异、试听、确认、撤销、保存重开，比较图与 WAV，增加非金属用例。

## 范围与交付

允许 apps/anae-editor/src、services/anae-api、packages/anae-core/python、packages/anae-api-client、相关契约类型、Schema、示例、测试、scripts/browser-verify.mjs、必要构建配置和文档。公共变更兼容扩展并同步版本说明。重大架构变更另报。排除任意 Python 执行、第二套引擎、完整声音规划、评价优化与桌面封装。

运行 npm run build、npm test、受影响 Python 套件、独立进程及 HTTP 测试、隔离浏览器专项和全量、git diff --check。区分通过、失败、跳过、人工和真实模型授权情况。回填本卡、STATUS、PROGRESS、任务索引及根目录 issue.md，提供复现步骤、证据、资源限额和遗留风险。仅数据丢失、安全或核心工作流故障阻塞，普通问题登记继续。

## 实施结果（2026-12-14，Programmer 自测）

状态：**已实施，独立复验结论见页首。**

### 1. 实际执行架构

- 新增 ADR [0012-agent-script-execution](../../adr/0012-agent-script-execution.md) 与契约 [agent-script-execution](../../contracts/agent-script-execution.md)。
- 模型只输出受限结构化操作；宿主解析、校验并构造 `anae-execution/1` 任务；独立低权限进程运行仓库内可信 runner（`services/anae-api/anae_agent/execution_runner.py`），通过公开 `anae_sdk`/Core 建图；宿主再用同一 SDK 重建候选工程并逐字段比对（图、修订、可读 Python），结果只作候选草稿；用户确认后才以既有 `graph.apply` 一次可撤销事务写入工程。
- 模块：`anae_agent/sandbox.py`（AppContainer lowbox + Job Object + staging/管道/清理/能力探测）、`anae_agent/execution.py`（宿主编排、二次校验、预算）、`programming.py`（诊断增强 + 自动修复输入）、`app.py`（任务事件/自动修复循环、草稿 `execution` 记录、预览与应用复核）。

### 2. Windows 隔离与资源限制（真实验证）

- AppContainer：`CreateAppContainerProfile`（稳定 profile）+ `NtCreateLowBoxToken` + `CreateProcessAsUserW(SECURITY_CAPABILITIES)`；无 capability → 禁网（含 loopback）；仅 staging 读写目录与 Python 运行时/核心 SDK 只读授权；`ActiveProcessLimit=1` 禁止子进程；Job Object 限制内存/CPU/进程数/墙钟，超限 `TerminateJobObject` 回收进程树；标准输出/错误有界读取；环境变量过滤凭据类键。
- 实测（`tests/script-execution`，13 项全通过：9 项隔离/限额 + 4 项宿主二次校验）：网络连接被拒且宿主监听无连接、staged 读成功、staging 外 secret/真实工程文件读拒绝、staging 外写拒绝、派生进程被拒（WinError 1816）、宿主环境 secret 不泄露、墙钟 1.5 s 超时杀进程、输出 8 KiB 上限且无死锁、内存 64 MiB 配额生效、取消杀进程树并无残留、崩溃诊断与清理、强制降级时明确 `job_limited` 与三条 warning、超大任务在启动前拒绝。
- 默认资源：墙钟 15 s、CPU 8 s、Job 内存 512 MiB、进程内存 384 MiB、活动进程 1、stdout+stderr 256 KiB、任务 4 MiB、结果 2 MiB；环境变量可配置并记录在事件/草稿执行记录中。产品默认且不可关闭地只接受已验证 AppContainer（无降级开关）。

### 3. 诊断与有限自动修复

- 公开诊断对象含 code、操作序号、节点/模块/参数、实际值、期望类型、合法范围、单位、消息、修正建议、是否可修复；覆盖未知模块/参数、越界、类型错误、端口/连线、非法结构、SDK 校验、脚本语法/受限语义。
- 自动修复：默认 1 次额外模型调用（硬上限 2 次模型调用），记录每次尝试、耗时、模型用量与停止原因；取消/权限/身份变化/修订过期/资源超限/凭据错误不自动重试；预算耗尽返回 `DRAFT_REPAIR_BUDGET_EXHAUSTED` + 诊断 + 手动重试入口；禁止静默截断非法参数。

### 4. Studio 与一致性

- 统一 Agent 输入保留；执行面板按真实事件显示 context/model/validation/repair/execution/building 阶段、服务端耗时、隔离模式与是否验证、自动修正次数、资源读数、可展开诊断与停止原因；不再用固定计时/假阶段。
- 草稿卡新增「试听草稿」（原生引擎渲染未应用候选，不改工程）、可读 Python、差异、应用/丢弃；429/409 过期拒绝。
- 应用前复核 sessionId、图/定义修订、锁定、白名单与参数、草稿状态与执行记录；应用后测试断言画布、撤销、保存重开、WAV 一致与历史关联。

### 5. 未完成与风险

- 真实云端/本地模型仍无授权凭据，未验证；模拟 Provider 覆盖确定性工作流。
- 首次在新机器上建立 AppContainer 运行时授权可能耗时（对大型 Python 安装的继承 ACL 传播），服务启动时后台预热；隔离能力不可用时默认直接拒绝执行并给出诊断；`job_limited` 仅测试可显式构造，且不会生成可应用草稿。
- 草稿预览在宿主进程内用原生引擎渲染候选图（不执行模型源码）；预览不进入隔离进程（数据可信、修订隔离）。
- 执行进程与事件仍为进程内存态，服务重启后草稿需重新生成（M3-11 再做完整版本浏览/回滚）。

## M3-03a · I-011（2026-12-14，Tech Leader 复验后）

- 根因：默认配置在 AppContainer 不可用时静默降级 `job_limited` 并继续构建；`run_build` 只在
  `unavailable` 时拒绝，弱模式仍能产出可应用草稿。
- 修复：产品入口默认（不可通过环境变量关闭）要求 `appcontainer` + `verified=true`；探测失败/
  未验证/弱模式统一拒绝，返回明确诊断与恢复建议；同步与异步草稿接口共用同一拒绝路径；隔离
  失败不自动修复、不重复调用模型、不创建草稿、不改工程、不点亮 `execution.started`、无执行
  进程与 staging 残留；`job_limited` 仅测试显式构造（`require_isolation=False`）且 `run_build`
  仍拒绝生成可应用草稿（`EXECUTION_ISOLATION_UNVERIFIED`）。
- 测试：`tests/script-execution/test_isolation_required.py` 6 项、`tests/project-history/test_isolation_refusal_api.py`
  2 项；正常 AppContainer 下浏览器 agent-draft 12/12。
- 未改变：AppContainer profile 复用策略、正常运行时 ACL 管理、宿主侧原生草稿试听。
