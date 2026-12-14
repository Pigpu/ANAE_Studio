# M3-02 第二轮返修与 M3-03 Script Execution 交付报告

日期：2026-12-14。工作区 `work/anae-integration`，分支 `feat/m3-01-model-provider`，基线 `04b95d2`
（含 Tech Leader 联合任务卡）。本轮未提交、未推送、未切换分支、未占用 5199 服务。所有测试使用独立
端口（5298）、独立会话目录、独立模型设置与独立浏览器配置。

> 后续 Tech Leader 联合复验发现 I-010/I-011 两个阻塞问题；定向修复与反例前后结果见
> [M3-02 / M3-03 联合定向返修报告](m3-02-m3-03-targeted-repair.md)。

## 1. 结论

- **M3-02 P0（同秒旧历史覆盖新历史）已修复**：持久化 `revision`/`writeId` 版本，CAS 与写入在同一临界区；
  固定时钟 initial→new→stale 反例最终磁盘为 new；覆盖并发、重启、清空后迟到写。真实 HTTP 409 + 磁盘核对。
- **M3-02 P1（另存为后历史同步失败）已修复**：保存响应携带目标历史版本；Studio 先绑定新路径/目标版本再
  CAS 写入完整内存历史；失败区分“工程已保存/历史待同步”并可合并重试；A 历史不变。真实 HTTP 与浏览器覆盖。
- **M3-03 Script Execution 已实现并自测通过**：模型只产出受限操作；宿主编排 `anae-execution/1` 任务；
  Windows AppContainer lowbox + Job Object 独立进程运行可信 runner；宿主二次校验；结构化诊断与默认 1 次
  有限自动修复；真实事件驱动执行可视化；草稿原生引擎试听（不改工程）；用户确认后以既有事务应用。
- 真实云端/本地模型仍未授权，未验证；模拟 Provider 仅用于确定性工作流。

## 2. M3-02 两个关键缺陷的根因与修复证据

### 2.1 P0 同一秒旧历史覆盖新历史

- **根因**：历史 CAS 用秒级 `savedAt` 作唯一版本。同一秒内 `initial → new → stale` 的 `savedAt` 完全相同，
  三次写都通过比较，最后落盘 stale。
- **修复**（`services/anae-api/anae_agent/history.py`）：
  - 持久化写入版本 `revision`（每次成功 +1）与 `writeId`（`hw-` 前缀、每次必变的 CAS 令牌），随 JSON 落盘，
    服务重启后仍有效；
  - `savedAt` 仅作可读时间，严格递增（同秒 +1 ms），不再裁决新旧；
  - 读取当前版本 → 比较 `expectedVersionId`/旧 `expectedSavedAt` → 生成新版本 → 校验 → 原子写，全部在
    进程内 `RLock` + 跨进程 advisory 文件锁内完成；
  - `clear_history` 返回 `clearedVersionId/clearedRevision`；清空后旧版本迟到写 409 且不复活；
  - 旧历史文件（无新字段）可读（`revision=0`、`writeId=null`），下次写入自动升级；`version` 仍为 1。
- **HTTP/客户端**：`PUT /project-history` 支持 `expectedVersionId`（`null`=预期无历史），保留旧 `expectedSavedAt`；
  `GET/PUT/DELETE` 返回版本；`POST /save` 返回目标工程 `history`；历史错误保留 409/413/503 自身状态。
- **证据**：
  - `tests/project-history/test_history_versions.py` 16 项：固定时钟反例（含旧字段反例）、同秒严格递增、
    8 线程并发单赢家、子进程模拟重启后旧版本写、清空后迟到写、清空重建、另存为复制、旧文件升级、
    真实 HTTP 409 与磁盘内容、执行记录往返/拒绝敏感字段。
  - 浏览器在保存/重开/再保存链路继续通过（见 §7）。

### 2.2 P1 另存为后历史同步失败

- **根因**：保存响应只给 `historyCopied`，前端仍用 A 的 `savedAt` 写 B；后端复制已推进 B 的版本，首次 422；
  前端把版本清空后重试仍 422；首存后 `agent.project.path` 仍为 null，重试入口不可用。
- **修复**：
  - `POST /save` 返回目标工程历史 `history:{state,copied,savedAt,versionId,revision,projectKey}`；
  - `StudioShell.onProjectSaved` 返回 Promise，保存动作等待历史同步完成后才结束；
  - `useAgentChat.handleProjectSaved` 先绑定真实 `project.path`/修订，再用目标版本 CAS 写入当前内存 bundle
    （含尚未落盘的对话、草稿、运行记录），不因保存而清空临时状态；
  - `retryProjectHistory` 先 GET 最新版本，按 id 合并其他窗口的对话/运行/草稿，再 CAS 写入，禁止清空版本盲目覆盖；
  - UI 明确区分“工程已保存 / 历史待同步”，Agent 面板保留可用的重试入口；A 历史保持不变。
- **证据**：`tests/anae-editor/agent-save-history.test.ts` 5 项、`tests/project-history/test_history_versions.py`
  另存为真实 HTTP 用例、浏览器 `m3-02.save-as-history-sync`（B 含最新会话与 19 操作草稿且带 `execution`，A 仍可读）。

## 3. M3-03 实际执行架构

- ADR：[0012-agent-script-execution](../adr/0012-agent-script-execution.md)；契约：
  [agent-script-execution](../contracts/agent-script-execution.md)、
  [执行事件](../contracts/agent-execution-events.md) §5、[SDK 编程](../contracts/agent-sdk-programming.md) §M3-03。
- 数据流：统一 Agent 输入 → 模型路由（既有）→ 受限操作 `{summary, operations}` → 宿主解析/白名单/参数/端口校验
  → `anae-execution/1` 任务（只含数据，不含模型源码）→ 隔离子进程（可信 `execution_runner.py` + 公开 SDK/Core）
  → 宿主重新校验（操作、真实目录、图、修订、可读 Python 与子进程结果逐字段比对）→ 草稿 `execution` 记录 + 真实事件
  → 用户试听/确认 → 既有 `graph.apply` 一次可撤销事务。
- 模块：
  - `services/anae-api/anae_agent/sandbox.py`：AppContainer lowbox 令牌、Job Object 限制、staging/ACL、管道有界读取、
    超时/取消/崩溃回收、能力探测与诚实降级标注；
  - `services/anae-api/anae_agent/execution_runner.py`：子进程内可信 runner，只读任务、公开 SDK 建图、有界结果；
  - `services/anae-api/anae_agent/execution.py`：宿主任务构造、隔离调用、二次校验、诊断可修复性、修复预算；
  - `services/anae-api/app.py`：任务事件（含真实阶段与耗时）、自动修复循环、草稿执行记录、预览接口、应用复核；
  - `programming.py`：诊断扩展（moduleId/expectedType/repairable）+ SDK 错误结构化映射；
  - Studio：`draft-timeline.ts`、`AgentDraftCard.vue`、`AgentRightPanel.vue`、`useAgentChat.ts`、客户端类型与
    `previewSoundDraft`。

## 4. Windows 隔离与资源限制的真实验证

隔离等级：`appcontainer`（已验证）/`job_limited`（仅资源限制，诚实标注，不作为安全边界）/`unavailable`（拒绝执行）。

`tests/script-execution/test_sandbox_isolation.py`（9 项全通过，AppContainer 实测；另有
`test_host_revalidation.py` 4 项宿主二次校验，共 13/13）：

| 属性 | 结果 | 证据 |
| --- | --- | --- |
| 网络（loopback TCP） | 阻断 | 子进程连接 127.0.0.1 监听失败，宿主未收到连接 |
| 读取 staged 授权素材 | 允许 | 读到授权内容 |
| 读取 staging 外 secret | 拒绝 | PermissionError |
| 读取真实工程文件 | 拒绝 | PermissionError |
| 写入 staged 输出 | 允许 | 写入成功 |
| 写入 staging 外 | 拒绝 | PermissionError |
| 直接写权威工程目录 | 拒绝 | PermissionError |
| 派生任意子进程 | 拒绝 | Job `ActiveProcessLimit=1`，WinError 1816 |
| 环境凭据隔离 | 通过 | 宿主设置的 secret 变量不出现在子进程环境 |
| 正常隔离构建 | 通过 | 图/修订/可读 Python 返回，越界参数得到结构化 `INVALID_GRAPH` 诊断 |
| 墙钟超时 | 通过 | 1.5 s 限额，timedOut、进程被杀、无残留 |
| 输出洪泛 | 通过 | 8 KiB 上限，快速终止且无死锁 |
| 内存配额 | 通过 | 64 MiB Job 配额下 200 MiB 分配失败/被限制 |
| 取消 | 通过 | 取消事件 → 进程树回收，PID 不再存活 |
| 崩溃 | 通过 | 非零退出码、stderr 保留、无 staging 残留 |
| 降级诚实性 | 通过 | 强制降级返回 `job_limited` + 三条 warning，不冒充隔离 |

资源默认（可配置，记录在事件与草稿执行记录）：墙钟 15 s、CPU 8 s、Job 内存 512 MiB、进程内存 384 MiB、
活动进程 1、stdout+stderr 256 KiB、任务 4 MiB、结果 2 MiB、操作 128、自动修复 1 次额外模型调用（硬上限 2 次模型调用）。
产品默认且不可通过普通配置关闭地只接受已验证 AppContainer；探测失败/未验证/弱模式一律拒绝执行，
返回 `ISOLATION_APPCONTAINER_UNAVAILABLE`（探测失败）或 `EXECUTION_ISOLATION_UNVERIFIED`（弱模式被拒绝）。
`job_limited` 仅测试可显式构造，且不会生成可应用草稿。见定向返修报告。

## 5. SDK 构建、诊断与自动修复

- 执行进程只运行仓库内 runner：`sdk.create_session(baseDocument)` → `apply_operations`（Core 校验）→
  `read_graph/read_document/revision` → 公开门面 `to_code()`；结果 JSON 有界。
- 宿主二次校验：白名单/预算 → `validate_operations`（真实 28 个模块版本目录、参数类型/单位/范围、端口、层）→
  宿主 SDK 重建候选（图、文档、修订、可读 Python）→ 与子进程结果逐字段比对；不一致返回
  `EXECUTION_RESULT_MISMATCH` 且不产生草稿。
- 诊断对象含 code、操作序号、节点/模块/参数、实际值、期望类型、合法范围、单位、消息、建议、`repairable`；
  SDK/Core 错误有结构化映射（含锁定/修订不可自动修复）。
- 自动修复：默认预算 1（额外一次模型调用，硬上限 2 次模型调用）；事件记录 `validation.failed → repair.started →
  model.requested(attempt 2) → execution.completed`，草稿 `execution.attempts/repair` 记录每次尝试、耗时、模型用量与
  停止原因；取消/权限/身份变化/修订过期/资源超限/凭据错误不自动重试；预算耗尽返回
  `DRAFT_REPAIR_BUDGET_EXHAUSTED` + 诊断 + 手动重试入口；不静默截断非法参数。

## 6. Studio 实际体验步骤（用户可复现）

1. 启动隔离服务（独立端口 5298，见 §9 命令），打开 `http://127.0.0.1:5298/`；在模型设置中配置本地 OpenAI 兼容
   或模拟服务（模拟服务仅用于自动化验证）。
2. 新建工程，在统一 Agent 输入框输入「帮我制作一声清脆的金属碰撞音效，具有明显的瞬态和逐渐衰减的金属共鸣。」
3. 观察真实执行阶段：读取模块与工程 → 模型生成 → 校验 → 隔离执行与宿主复核 → 生成差异/可读 Python；每步显示
   服务端耗时；隔离徽章显示 `appcontainer · verified` 与“宿主已复核”。
4. 点击「试听草稿」：服务端用原生引擎渲染候选图，浏览器播放 WAV；工程修订不变。
5. 点击「应用到工程」：画布出现节点/连线，可用撤销回退；保存后 `.anae` 历史记录对话与草稿（含执行记录）。
6. 输入非法需求（如把共鸣频率设到 9000 Hz）时，面板显示节点、参数、实际值、合法范围与建议；若模型第二次修正成功，
   自动修复记录显示 `自动修正 1/1`；预算耗尽时显示明确错误与手动重试入口，工程不变。
7. 取消、切换工程、修改工程后再应用过期草稿均不改变工程，并给出明确 409/取消状态。

## 7. 工程、音频及历史一致性证据

- 应用前：草稿仅在内存 + 宿主临时会话，真实 HTTP/浏览器断言原工程图与修订不变；预览前后修订与节点数不变。
- 应用后：画布节点/连线、可读 Python、撤销、保存重开、WAV SHA 一致；历史中的草稿记录保留 operations/code/
  execution/hostVerified；保存-重开-再保存草稿代码 1561 字符不丢失。
- 金属碰撞示例：8 节点、10 连线、19 操作；1 s/48 kHz/单声道渲染 early RMS 781、late RMS 0、peak 3382、
  两次渲染 SHA 一致（`6aec8be03e08…`），重开后 WAV SHA 不变。
- 历史写盘核验：固定时钟反例最终磁盘为 new（读实际 JSON 内容）；另存为后 B 含最新会话与草稿、A 仍可读。

## 8. 测试命令与结果

```powershell
cd D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration
$env:PYTHONPATH = ".migration-local/python;packages/anae-core/python;services/anae-api"
$env:ANAE_NATIVE_LIBRARY = (Resolve-Path work/m2-5-native-engine/build/anae-native.dll).Path
# 独立测试服务（不占用用户 5199）：独立端口/会话/模型设置/执行工作目录
$env:ANAE_SESSIONS_DIR = "work/m3-03-final/sessions"
$env:ANAE_API_UI_DIR = "apps/anae-editor/dist"
$env:ANAE_AGENT_SETTINGS_FILE = "work/m3-03-final/agent-settings.json"
$env:ANAE_EXECUTION_WORK_ROOT = "work/m3-03-final/exec"
.venv/Scripts/python.exe -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 5298

# 另一个终端：测试与浏览器回归（--sessions 必须与 ANAE_SESSIONS_DIR 一致）
foreach ($suite in "script-execution","agent-history","project-history","programming","agent-provider","contracts","python-core","python-sdk","anae-api","verification","real-model") {
  .venv/Scripts/python.exe -B -m unittest discover -s "tests/$suite"
}
npm.cmd test
npm.cmd run build
node scripts/browser-verify.mjs --base http://127.0.0.1:5298 --out work/m3-03-final/browser-agent-draft3 --sessions work/m3-03-final/sessions --shots work/m3-03-final/shots-agent3 --width 1920 --height 1080 --scenario agent-draft
git diff --check
```

| 范围 | 结果 |
| --- | --- |
| Python（11 组） | 915 运行、913 通过、2 跳过（POSIX 固定向量、真实模型无凭据） |
| Node（`npm test`） | 817 通过、0 失败、0 跳过 |
| `vue-tsc` / 生产构建 | 通过 |
| 浏览器 agent-draft（M3-02 返修 + M3-03） | 12/12 通过（11 功能 + 1 环境；0 失败、0 人工、0 未自动化） |
| 浏览器 agent / 全量组合 | 见 §8.1 |
| 隔离安全/限额/宿主复核专项 | 13/13 通过（真实 AppContainer + Job Object + 篡改结果拒绝） |
| 真实模型 | 跳过（无授权凭据，未读取用户密钥） |
| 人工听评 | 未进行（无物理声卡/听评条件），仅记录 PCM 指标 |

### 8.1 浏览器回归

| 场景 | 结果 |
| --- | --- |
| `agent-draft`（M3-02 返修 + M3-03 执行/试听/自动修复/另存为历史） | **12/12 通过**（11 功能 + 1 环境；0 失败） |
| `agent`（M3-01 回归） | 26/27：仅 I-001 `agent.thinking-toggle` 失败（已知 P2 测试读到上一条请求）；`agent.stream-reply` 一次时序失败、单独复跑通过 |
| `all`（全量组合） | 201 项：185 通过、4 失败、8 人工、4 未自动化。4 项失败中 3 项为浏览器脚本 `--sessions` 与实际 `ANAE_SESSIONS_DIR` 不一致导致的磁盘路径检查失败（文件实际已写入 `work/m3-03-final/sessions`；用匹配目录单独复跑 basic 见下），1 项为 I-001 |
| `basic`（用匹配 sessions 目录单独复跑） | **4/4 通过**（3 功能 + 1 环境；0 失败、0 控制台/网络错误），证明全量中的 3 项磁盘检查失败只是脚本 `--sessions` 参数与 `ANAE_SESSIONS_DIR` 不一致，不是保存缺陷 |

## 9. 公共接口变化与兼容性

- 历史：`PUT /projects/{sid}/project-history` 新增可选 `expectedVersionId`；响应新增 `versionId/revision`；
  `DELETE` 新增清空版本信息；`POST /save` 新增 `history`。旧请求/旧历史/旧客户端保持可用；工程文件、SoundGraph
  Schema、v4 工程格式不变。
- 草稿：新增可选 `execution` 字段（加性）；新增
  `POST /projects/{sid}/agent/drafts/{draftId}/preview`（WAV，带 `X-ANAE-Wav-Sha256`/`X-ANAE-Frames`/
  `X-ANAE-Graph-Revision`/`X-ANAE-Draft-Id`）；apply 响应新增 `receipt/history/appliedAt` 与失败 `diagnostics`；
  任务事件新增 `repair.*` 与 `execution.*`（加性）。
- TS 客户端：新增 `AgentDraftExecution` 等类型、`previewSoundDraft`；历史类型新增 `versionId/revision/
  expectedVersionId`。四类文档（历史/事件/SDK 编程/新执行契约）与 Schema 同步更新。
- 版本线：产品 0.3.0、SoundGraph 0.2.0、工程 v4、HTTP v1 均不变；执行协议使用自有代际字符串
  `anae-execution/1`。

## 10. 尚未解决的问题（issue.md）

- I-001：`agent.thinking-toggle` 浏览器组合场景历史波动（本轮 agent 场景复跑见 §8.1）。
- I-002 / I-008：真实云端/本地模型的创作与 Script Execution 回归未做（无授权凭据）。
- I-005：自动修复的额外模型调用成本/限流未在真实模型下评估。
- I-006：AppContainer profile 与运行时 ACL 默认跨重启保留（秒级重启/避免 ACL 抖动），异常终止后不自动清理；
  `ANAE_EXECUTION_CLEANUP_PROFILE=1` 可强制清理。
- I-007：草稿预览在宿主进程内用原生引擎渲染候选图（不执行模型源码），未放入隔离进程。
- I-009：任务事件尚未并入统一 run/usage 统计与完整版本浏览（M3-11）。
- 隔离首次启用对大型 Python 安装的继承 ACL 传播可能耗时，已改为服务启动后台预热；Windows 之外的平台返回
  `job_limited` 或不可用并按策略拒绝。

## 11. 后续阶段建议

- M3-04 Sound Planning 复用人机确认/隔离执行链路，不新建第二套会话或引擎。
- M3-05 局部多轮修改复用 `validate_operations` + 草稿执行记录；M3-11 把任务事件并入统一事件/历史版本浏览与回滚。
- 有授权模型后执行 I-002/I-008：记录首次成功率、修复率、token 成本、时延与人工听评。

## 12. 附：本轮主要文件

新增：`services/anae-api/anae_agent/{sandbox,execution,execution_runner}.py`、
`apps/anae-editor/src/studio/agent/draft-timeline.ts`、`docs/adr/0012-agent-script-execution.md`、
`docs/contracts/agent-script-execution.md`、`tests/script-execution/`、`tests/project-history/test_script_execution_api.py`、
`tests/project-history/test_history_versions.py`、`tests/anae-editor/{draft-timeline,agent-save-history}.test.ts`、
`work/m3-03-final/` 证据。
修改：`app.py`、`programming.py`、`history.py`、客户端类型/方法、Studio Agent 面板与卡片、i18n、
`scripts/browser-verify.mjs`、历史/事件/编程契约与 Schema、任务卡、STATUS/PROGRESS/issue。
