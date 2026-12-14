# M3-02 工程创作历史与 SDK 编程

日期：2026-12-14。工作区 `work/anae-integration`，分支 `feat/m3-01-model-provider`，基线
`4b3e4e8` 加 Tech Leader 未提交的前端修复与任务卡。本轮未提交、未推送、未切分支、未合并
main。三步（02a → 02b → 02c）串行自测后统一交付，等待 Tech Leader 独立复验。

## 1. 总体结论

- 02a 契约：草案 v1 + JSON Schema + 25 个正反样例 + 86 项测试通过。
- 02b 持久化：真实 `.anae/history` 存储、session-scoped HTTP、Studio 保存/打开/刷新恢复、
  历史列表、清空确认、另存为独立、损坏容错、隐私字段拒绝；22 项存储/API 集成测试通过。
- 02c SDK 编程：服务端 Skill、真实模块目录、受限图操作、宿主 SDK 校验、隔离草稿、可读
  Python、差异、确认应用、撤销、过期拒绝；15 项单元测试与 5 项浏览器端到端检查通过。
- 浏览器全量回归与最终读数见 §7。

## 2. M3-02a 契约设计与验证

交付：
- [agent-project-history.md](../contracts/agent-project-history.md)（草案 v1：身份、`.anae/`
  布局、格式、生命周期、保存一致性、正反验收矩阵、02b 接口提案）。
- [agent-project-history.v1.schema.json](../contracts/schemas/agent-project-history.v1.schema.json)
  （JSON Schema 2020-12，严格字段与隐私白名单）。
- `tests/agent-history/`：25 个具名样例、契约样例测试 57 项、身份规则 29 项；Windows 上
  一个 POSIX 固定向量用例预期 skip。共 **86 项通过、1 跳过**。

关键决定：
- 历史位于 `<工程目录>/.anae/history/<project-key>/project-history.v1.json`；
  `project-key = ph-` + 规范化绝对路径 SHA-256 前 16 位。同目录多工程不同 key；改名/移动
  视为新工程（宁缺勿错）；另存为显式复制。
- `.soundgraph` 不新增字段，保持独立可用；历史缺失、损坏、绑定不符一律视为“无历史”，
  工程照常打开，不删除文件。
- 不保存 reasoning、API Key、请求头、原始网络日志；仅保存用户可见文本、结构化摘要、
  用量、草稿与检查点引用（v1 检查点为空，留给 M3-11）。
- 任务卡原建议的 `/projects/{sid}/history` 已被 M2.5 撤销历史占用，本轮采用
  `/projects/{sid}/project-history`（02a 契约已记录原因）。

## 3. M3-02b 持久化实现与验证

实现：
- `services/anae-api/anae_agent/history.py`：严格写入 + 容错读取、原子写、路径绑定、
  限额、隐私字段拒绝、清空单工程、另存为复制。
- `app.py`：`GET/PUT/DELETE /api/anae/v1/projects/{sid}/project-history`；工程保存或另存为
  时后端复制历史（失败不回滚工程，结果里返回 `historyCopied`）。
- `conversations.py`：`POST /agent/conversations/import` 恢复历史对话（只做展示，不重跑
  模型）；草稿交换写入 `draft` 摘要。
- 前端：`anae-api-client` 新类型与方法；`useAgentChat` 项目作用域、历史 bundle 构建/保存/
  清空/查看、对话导入；Studio 保存后同步历史、刷新自动重开上次工程并恢复对话；Agent 面板
  增加“历史”列表与清空确认。
- 刷新恢复：保存/打开成功后写入 `anae.lastProjectPath`，页面重载时 bootstrap 优先重新打开
  它；未保存工程不写该键，刷新保持空白。

验证（`tests/project-history`，22 项通过）：
- 双工程同目录隔离；另存为复制后独立清空；移动/复制工程不读旧历史；历史损坏/绑定错配
  不阻塞打开；敏感字段（reasoning）与未知字段被拒绝；写入失败保留旧 bundle；导入对话；
  草稿跨修订拒绝。
- Studio 浏览器：保存后历史文件落在工程旁；刷新自动重开并恢复对话与声音程序。

## 4. M3-02c SDK 编程实现与验证

技术路线（全部真实执行，无硬编码演示结果）：
1. `programming.py` 内置 Skill：只允许 `node.add`、`connection.add`、`parameter.set`、
   `output.set`；单轮 1–128 条；未知操作整批拒绝；不执行模型生成的任何源码。
2. Prompt 来自真实 `session.modules()` 目录（28 个模块的 id/版本/端口/参数范围）与当前
   SoundGraph 精简上下文；一次非流式生成、不自动重试。
3. 宿主用 `sdk.create_session(当前文档)` 建临时会话，`apply_operations` 走 Core 校验；
   失败返回 SDK 诊断，不写原工程。
4. 通过公开 SDK `Project.to_code()` 生成可读 Python；比较基础图与草稿图得到差异。
5. `AgentRightPanel` 新增「对话 / 声音草稿」输入方式；草稿卡展示真实事件（agent.started、
   model.requested、model.completed、draft.created）、操作数、差异、Python 代码，用户确认后
   才 `apply_sound_draft`；应用后画布刷新，可用撤销回退。
6. 脚本工作区通过既有 `ScriptStage` 的 `agentCode/sourceView` 展示草稿代码；草稿绑定
   基础修订，修订不符返回 `REVISION_CONFLICT`，失败/取消/丢弃不改工程。
7. 请求、草稿摘要关联到会话与历史；完整历史版本浏览留给 M3-11。

验证：
- `tests/programming` 15 项：prompt 真实性、JSON 解析/未知操作/预算/空操作、临时会话隔离、
  未知模块/错误端口/越界参数拒绝、差异、代码大小。
- 浏览器 `agent-draft` 5 项：从空工程输入金属碰撞 → 草稿（2 条操作、代码含
  `frequency=3200`、4 个真实步骤）→ 确认应用（画布出现 metal-1、输出指向它）→ 脚本视图
  显示 Python → 保存后 `.anae` 历史含会话与草稿 → 刷新自动重开工程并恢复对话与程序。

## 5. Studio 实际体验与金属碰撞演示

用户流程：新建空白工程 → Agent 面板切到「声音草稿」→ 输入“帮我制作一声清脆的金属碰撞
音效，具有明显的瞬态和逐渐衰减的金属共鸣。”→ 后台一次生成受限操作 → 草稿卡显示摘要、
差异与 Python → 点击「应用到工程」→ 画布出现节点与输出 → 脚本页查看代码 → 保存工程 →
刷新后自动打开并恢复对话与声音程序。

演示用模拟 Provider（可重复自动化，非真实模型）；真实模型未验证（无授权凭据）。

## 6. 公共契约、架构与文件变更

新增：
- `docs/contracts/agent-project-history.md`、`docs/contracts/schemas/agent-project-history.v1.schema.json`
- `docs/contracts/agent-sdk-programming.md`（草稿操作与 HTTP 契约）
- `services/anae-api/anae_agent/history.py`、`programming.py`
- `apps/anae-editor/src/panels/AgentDraftCard.vue`
- `tests/agent-history/`、`tests/project-history/`、`tests/programming/`
- `/projects/{sid}/project-history`、`/agent/conversations/import`、`/projects/{sid}/agent/draft`、
  `/projects/{sid}/agent/drafts/{draftId}/apply|discard`
- 客户端类型与方法（历史、草稿）；`AgentConversationMessage.draft`
修改：`app.py`、`conversations.py`、`service.py`、`routes.py`、`anae-api-client`、
`useAgentChat.ts`、`StudioShell.vue`、`AgentRightPanel.vue`、`projectStore.ts`、`useStudio.ts`、
`CanvasStage.vue`、任务卡/PROGRESS/README、`scripts/browser-verify.mjs`（新 `agent-draft` 场景）。
兼容性：全部为兼容扩展；工程 v4 文件格式不变；既有撤销/修订/锁复用。

## 7. 完整测试结果、证据及未验证项

| 套件 | 结果 |
| --- | --- |
| agent-history（02a） | 86 通过、1 跳过 |
| project-history（02b 存储+HTTP） | 22 通过 |
| programming（02c） | 15 通过 |
| 契约 / Core / SDK / API / 验证 / Provider | 11 + 357 + 161 + 92 + 41 + 76 全通过 |
| Python 合计 | 861 通过 |
| Node（含前端/API/Agent） | 796 通过 |
| `vue-tsc` / 生产构建 | 通过 |
| 浏览器全量（193 项功能） | 180 通过、1 失败、8 人工、4 未自动化 |
| M3-02 agent-draft 场景 | 5/5 功能通过，0 控制台/网络错误 |
| Agent 场景回归 | 25/25 功能通过，0 控制台/网络错误（已修复 new-conversation 时序断言） |
| audio 场景独立复跑 | 3/3 通过（全量中的 `audio.monitor-lr` 为并行播放时序波动） |

全量唯一失败项 `audio.monitor-lr` 是并行播放控件在组合流程中的时序波动；独立
`--scenario audio` 复跑 3/3 通过。`agent.new-conversation` 的断言时序问题已修复，
本轮的 agent 场景 25/25 通过；M3-02 的 `agent-draft` 场景 5/5 通过。

证据：`work/m3-02/logs/`（各套件原始日志）、`work/m3-02/evidence/`（全量、agent、
agent-draft、audio 的 results-ui.json）、`work/m3-02/final2-shots/`（截图）、
`work/m3-02/agent-shots/`（agent 截图）、`work/m3-02/02a/SELF-TEST.md`。

未验证：
- 真实云端/本地模型（无授权凭据，未产生费用）；模拟 Provider 结果不代表真实模型兼容性。
- 只读目录/磁盘满在 Windows ACL 下的真实注入（写入失败用受控 OSError 单测覆盖）。
- 历史版本回滚/检查点、完整多轮局部修改属于 M3-11/M3-05，本轮未实现。

## 8. 已知问题、遗留风险与 M3-03 建议

1. 历史身份绑定绝对路径：工程文件改名/移动后旧历史不跟随（合约规定宁缺勿错）；如产品
   需要，M3-11 可增加显式“重新绑定历史”。
2. 撤销使用 SDK 现有语义（修订单调递增）；界面按工程历史回退，不做快照回滚。
3. 草稿生成是一次非流式调用，思考面板在完成后展示真实步骤，不做 token 级流式草稿事件；
   后续可在 M3-05 扩展 `draft.*` 流式事件。
4. 保存历史失败时工程已保存，Studio 在状态栏提示并保留重试入口（Agent 面板再次保存可重试）。
5. M3-03 建议：在独立低权限进程运行可信解释器，直接复用本轮 `apply_operations` 校验路径；
   模型源码仍禁止执行；把修复循环的诊断接在现有 `draft` 诊断上。

## 9. 第一轮返修（2026-12-14）

Tech Leader 复验不通过，本轮针对已复现问题集中返修，未启动 M3-03。

### 9.1 P0 跨工程历史污染（已修复）

根因：`useAgentChat` 的异步历史/草稿/保存操作只依赖当时的 `scope` 变量，工程切换后
迟到的 `projectHistory` / `importAgentConversation` 仍会写回全局 `conversation` 和
`historyConversations`；切换时也没有清空草稿、运行、错误与保存状态。

修复：
- 新增 `scopeEpoch` 作用域代次；`setProjectScope` 切换时立即 `resetAgentTemporaryState()`，
  覆盖 conversation、historyConversations、runArchive、draftArchive、soundDraft、
  draftEvents、draftError、draftTask、错误/保存/加载标记，并取消旧草稿任务。
- 历史加载、会话导入、草稿生成、应用、丢弃、清空、保存全部在写入前校验
  `epoch + sessionId + path`；保存另有 `historySaveToken`，旧请求不能覆盖新状态。
- 后端同时强制绑定：PUT 拒绝属于其他工程 key 的 bundle；绝对 path 不匹配返回
  `HISTORY_MISMATCH`；历史写入增加 `expectedSavedAt` CAS，旧保存返回 `HISTORY_CONFLICT`；
  历史文件记录工程文件 `fileSha256`，同路径外部替换后视为“无法确认归属”，工程仍可打开。
- 历史 draft 记录补齐 instruction/operations/draftGraphRevision/model/provider/usage/
  latency/status（含 expired），重新打开后 `draftArchive` 由完整记录恢复，再次保存不再只剩
  摘要；保存前草案与真实运行时间不再从聊天文本重建。

验证：`tests/anae-editor/agent-project-scope.test.ts` 5 项（A→B 迟到、A→B→A、重载再保存
完整草稿、统一入口选草稿、project 上下文进入聊天）；`tests/project-history` 新增 CAS/
绑定/完整草稿往返测试。浏览器 `agent-draft` 保存→刷新→再保存后 draft code 保留 1561 字符。

### 9.2 P1 草稿历史往返丢失（已修复）

旧实现 `loadProjectHistory` 清空 `draftArchive` 后只从聊天消息 `draft` 摘要重建，message
摘要没有 code/operations。修复后 history draft 是完整记录，加载时映射回 `AgentSoundDraft`，
保存时以 `draftArchive` 为权威；运行摘要只用 `runArchive`（真实耗时、token、模型），不再
用消息时间伪造。验证见 9.1 的 reload+resave 检查。

### 9.3 P1 金属碰撞验收（已补齐）

演示 Prompt 不硬编码：浏览器模拟 Provider 返回真实模块结构操作，宿主用公开 SDK 校验并
生成草稿；用户确认后应用。完整工程：

- `hit-burst`（anae.noise-burst 12 ms）→ `crack`（bandpass 5.2 kHz）与三只
  `anae.modal-resonator`（900/1420/1900 Hz，decay 0.30/0.42/0.55）→ mixer → gain 0.5 →
  limiter -1 dB → output；共 8 节点、10 连线、19 条操作。
- 真实引擎渲染 1 s / 48 kHz / 单声道：early 100 ms RMS=781，late 100 ms RMS=0，
  peak=3382（未削波），连续两次渲染 WAV 完全一致（SHA `6aec8be03e08…`），重开后再渲染
  SHA 不变。
- 浏览器检查：生成（19 操作、8 个真实事件、可读 Python）→ 应用（画布 8 节点 10 连线）→
  渲染指标 → 拒绝 9000 Hz 并显示节点、值、允许范围 40–2000、建议 → 修正并重新生成成功 →
  脚本视图显示代码 → 保存历史 → 刷新重开恢复会话与工程 → 再次保存完整保留 draft code。
- 另在 API 测试中加入“木头敲击”“水滴”两种非金属需求，均生成合法草稿；取消任务与
  过期草稿/撤销/重复应用路径不修改工程。

### 9.4 统一 Agent 入口（本轮追加）

移除「对话 / 声音草稿」手动切换。新增模型路由：每次发送先由模型（不依赖关键词）选择
`chat` / `project` / `draft`。`chat` 与 `project` 共享同一会话，并把只读工程上下文注入
系统提示；`draft` 启动 SDK 草稿任务。模型路由失败只回退普通聊天，不会偷偷改工程；所有
工程修改仍需宿主校验和用户确认。思考面板展示路由、上下文、模型、校验、构建的真实阶段、
耗时与取消按钮；校验失败显示节点、错误值、允许范围和建议，并提供「修正并重新生成」，
把诊断与上一版操作反馈给模型。

### 9.5 本轮测试与证据

| 套件 | 结果 |
| --- | --- |
| Python 全量（10 组） | 880 运行：878 通过、2 跳过（真实模型凭据缺失、POSIX 固定向量） |
| Node 全量 | 801 通过 |
| `vue-tsc` / 生产构建 / `git diff --check` | 通过 |
| 浏览器 agent-draft | 8/8 功能通过，0 控制台/网络错误 |
| 浏览器 agent | 24/25 功能通过；1 项 `agent.thinking-toggle` 因统一路由的一次 422 未取到新聊天请求（已记录，见风险） |

证据：`work/tl-repair/`（旁路日志、agent4、draft-final、截图）、`work/tl-repair/log-node-final.log`。

### 9.6 未验证与剩余风险

- 真实模型仍未验证；`tests/real-model/test_metal_real_model.py` 在缺少
  `ANAE_REAL_API_KEY/ANAE_REAL_BASE_URL` 时跳过，提供后可直接复用官方 Provider 跑真实
  生成、SDK 校验与渲染。
- 统一路由使一次发送产生“路由 + 回答/草稿”两次模型调用；失败回退仅保证聊天可用，额外
  成本需在真实模型下评估。
- `agent.thinking-toggle` 浏览器检查仍有一次路由 422（24/25）；AJ 侧单测与 API 测试已覆盖
  逐条 thinking，但组合场景未全绿。
- 历史身份绑定工程文件 SHA：外部编辑工程文件后旧历史会被判为无法确认归属（安全优先），
  需产品确认是否提供显式重绑。
- `audio.monitor-lr` 组合流程仍有时序波动，独立 audio 场景通过；本轮未改动音频监测代码。

## 10. AI 输出 Markdown 排版（2026-12-14 追加）

新增零依赖的安全 Markdown 渲染（`apps/anae-editor/src/studio/markdown.ts` +
`panels/MarkdownText.vue`），并接入已完成的助手回复与流式回复：

- 支持加粗、斜体、删除线、行内代码、围栏代码块（带语言标记）、标题、有序/无序列表、
  引用、分隔线、链接与简单表格。
- 安全性：先整体 HTML 转义，仅生成固定白名单标签；原始 HTML 不会执行；链接只允许
  http(s)/mailto，`javascript:` 等保留文字不生成 href。
- 流式友好：未闭合的 `**` 暂时按字面显示，闭合后变为加粗；未闭合代码围栏按代码块显示，
  流式过程中不会闪回原始 Markdown。
- 模型系统提示允许使用 Markdown（加粗、简短列表、行内代码/代码块）。
- 验证：`tests/anae-editor/markdown.test.ts` 7 项通过（含 XSS、链接协议、流式未闭合）；
  浏览器 agent 场景新增 `agent.markdown`，从流式片段中实际渲染出 `<strong>`、`<code>`、
  `<li>`，通过。

## 11. 第二轮返修（2026-12-14）

统一交付报告见 [M3-02 第二轮返修与 M3-03 Script Execution](m3-03-script-execution.md) §2。

- P0 同秒旧历史覆盖：根因是秒级 `savedAt` 当版本；已改为持久化 `revision`/`writeId`，CAS/校验/原子写同一
  临界区，`savedAt` 仅展示且严格递增；旧文件/旧客户端兼容。固定时钟反例、并发、重启、清空后迟到写、
  真实 HTTP 409 与磁盘核对见 `tests/project-history/test_history_versions.py`。
- P1 另存为历史同步：保存响应携带目标历史版本；Studio 先绑定真实路径与目标版本再 CAS 写入完整内存历史
  （含未落盘对话/草稿/运行记录），保存等待历史完成；失败区分两种结果并可合并重试；A 历史不变。
  见 `tests/anae-editor/agent-save-history.test.ts`、真实 HTTP 用例、浏览器 `m3-02.save-as-history-sync`。
- 读数：Python 911 运行（909 通过、2 跳过）；Node 817；agent-draft 浏览器 12/12。未提交、未推送。
