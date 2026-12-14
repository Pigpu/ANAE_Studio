# M3-01 Model Provider 交付报告

2026-12-13 · Programmer · 分支 `feat/m3-01-model-provider`

**交付状态：M3-01 Programmer 自测完成，等待 Tech Leader 独立验收。**

本轮在现有 ANAE Studio 上接入真实模型：用户沿用原有「模型设置」配置自己的云端或本地
模型，在原有 Agent 聊天框里发消息，看到真实流式回复，原有运行光效随真实事件启动和结束。
模拟聊天、固定计时器与假脚本已从产品路径移除。

## 1. 基线与依赖

- 工作区 `work/anae-integration`，M2.5 最新技术验收提交 `76c33be`，本分支从它创建。
- 创建分支后，工作区出现一笔由项目负责人身份提交的 `d8cbf8a`
  「播放时长与拖动、事件显示清空和主图脚本回写」。本轮改动叠加在它之上，没有回退或覆盖
  那笔提交；它改动的 `TransportStrip.vue`、`MonitorPanel.vue`、`ScriptStage.vue`、
  `EventsPanel.vue`、`TimelinePanel.vue` 等文件本轮未再修改。
- M2.5 尚未合并 `main`（本地 `main` 为 `fb7ece4`），M3-01 因此直接基于验收提交，
  依赖关系：M3-01 → M2.5 技术验收 `76c33be` + `d8cbf8a`。
- 本轮未执行推送、合并主线、版本号变更或分支删除；提交由 Tech Leader 统一处理。

## 2. 已有 Agent 实现审计与复用结论

| 已有实现 | 现状 | 本轮处理 | 依据 |
| --- | --- | --- | --- |
| `services/agent-runtime/src/provider.ts` | 只做非流式 JSON 建议，OpenAI 兼容，超时/错误映射可参考 | 保留为历史原型，不扩展；其协议经验移植到 Python | 不服务当前产品入口，无法承载流式聊天 |
| `services/agent-runtime/src/service.ts` / `scripted.ts` | 任务状态机与脚本化测试替身 | 保留，测试继续跑 | 旧任务事件合同与新 `anae-agent/1` 不同 |
| `services/api/src/local-model-settings.ts` | Vite 开发中间件里的本地模型设置，DPAPI 子进程保护 | 保留为历史；新服务改用 Python DPAPI | 生产构建不经过 Vite，且只有 qwen/deepseek 两套固定配置 |
| `packages/agent-client`、`packages/agent-tools` | 旧客户端与工具建议解析 | 保留，不再接线 | M3-02 会重新定义受限工具 |
| `apps/anae-editor/src/pilot-agent.ts`、`pilot-v4.html` | 本地草稿样例页 | 保留为参考页 | 不是产品入口 |
| `App.vue` + `LocalModelSettings.vue` | 已退役的旧编辑器 | 不修改 | 当前入口是 `StudioShell.vue` |
| `AgentRightPanel.vue`、`AgentProgressCard.vue`、`AgentScreenAura.vue`、CanvasStage Agent 胶囊、`ModelSettingsPanel.vue` | **当前 Studio 的真实界面** | **复用并改造数据来源**，布局、主题、交互不变 | M3-01 的核心要求 |
| `StudioShell.vue` 的 `triggerAgentFxPreview` | 固定 1.2s/2.35s/3.5s/4.6s 计时器、假思考、假脚本生成 | **删除**，改为真实 `POST /agent/conversations/{id}/messages` + SSE | 生产模式禁止模拟成果 |

结论：保留既有 Studio 界面与组件；模型能力集中到当前 Python FastAPI 服务，Provider 作为
独立模块维护。没有第二套密钥服务或第二套 Agent 会话机制。

## 3. Provider 架构与 API

详细合同见 [`agent-model-provider.md`](../contracts/agent-model-provider.md)，架构决定见
[ADR 0011](../adr/0011-agent-model-provider.md)。

```text
Studio (Vue) ── typed client ──> FastAPI /api/anae/v1/agent
                                    ├── SettingsStore (BYOK, DPAPI)
                                    ├── ConversationRuns (runs, events, cancel, stats)
                                    └── Provider adapters
                                         ├── OpenAICompatibleProvider (cloud + local)
                                         └── MockProvider (test mode)
```

- 统一接口：`list_models`、`test_connection`、`get_capabilities`、`generate`、
  `stream`、`cancel`。
- 统一数据对象：`ProviderConfig`、`ModelInfo`、`ModelCapabilities`、`ModelRequest`、
  `ModelResponse`、`ModelStreamEvent`、`ModelUsage`、`ModelError`（实现见
  `services/anae-api/anae_agent/contracts.py`）。
- 请求可表达：model、messages、system、temperature、top_p、max_tokens、stream、工具定义
  （本轮拒绝）、结构化输出（本轮不发送）、requestId、timeoutMs。参数只在调用方显式设置时
  才发送，不向模型硬塞默认参数。
- 业务代码只依赖 `ModelProvider` 接口，HTTP 适配器是唯一接触厂商响应的地方。

## 4. 云端与本地模型支持

| 形态 | 实现 | 密钥 | 地址要求 |
| --- | --- | --- | --- |
| 云端兼容服务 | OpenAI Chat Completions 兼容适配器 | 必需 | https（本机回环可用 http） |
| 本地兼容服务 | 同一适配器，`kind=local` | 可无 | 仅回环/局域网/mDNS |
| Mock | 内置测试适配器 | 无 | 不联网，回复与用量标记为模拟 |

预设：OpenAI、DeepSeek、Qwen/DashScope 兼容模式、OpenRouter、Ollama、LM Studio、
自定义云端、自定义本地、Mock。`verified` 字段在这些第三方服务上保持 `false`，界面显示
“未在本环境用真实密钥验证”，不宣称逐家兼容。Ollama/LM Studio 通过其 OpenAI 兼容接口
接入；本机检测到两者都没有在运行，本轮没有下载任何模型。

## 5. Studio 前端集成

保留原有面板与交互，替换数据来源：

- **模型设置**（右侧「模型设置」标签页）：多套配置的新建、编辑、切换、删除；Provider
  模板；Base URL、模型 ID、API Key、高级参数；获取模型列表；测试连接；当前状态与能力
  标签；密钥脱敏显示。桌面「设置」弹窗不再重复模型配置，改为跳转到该标签页。
- 点击「添加配置」后，新建表单会自动滚入右侧 Dock 的可见区域并聚焦名称输入。早期版本
  把表单插在已保存列表下方，窄 Dock 里看不到，表现为按钮没有反应；2026-12-13 用户反馈
  后修复，并加入浏览器回归检查 `agent.model-settings-add`。
- **聊天**：真实流式文本逐段追加，用户气泡与助手气泡沿用原样式；滚动仅在用户已在底部时
  自动跟随，向上阅读不会被抢回；可停止生成；`＋` 新建对话；新建工程或刷新页面后开始空白对话；
  发送中禁止重复发送。
- **运行光效**：由真实事件驱动。请求开始进入运行态，收到首个片段保持运行，完成回到空闲，
  停止立即退出，失败恢复界面并显示错误；没有固定计时器。连接意外中断会被标为失败，
  不会留下永久光效。
- **脚本/画布**：移除 Agent 假脚本；脚本视图仍展示当前工程生成的真实脚本。聊天运行不改
  工程修订（浏览器测试断言修订与节点数全程不变），普通画布编辑照旧可用。
- **提示词**如实说明当前能力：本轮只能对话，不能修改工程、不能渲染/试听音频、附件只有
  文件名可达。聊天记录与设置不再包含任何模拟“正在修改工程”的说法。
- 中、英、日三语文案与浅色/深色主题同步更新。

## 6. 事件系统

合同见 [`agent-execution-events.md`](../contracts/agent-execution-events.md)。

- 信封：`eventId / runId / conversationId / sequence / timestamp / type / payload`。
- 本轮事件：`agent.started`、`model.requested`、`model.delta`、`model.usage`、
  `model.completed`、`agent.completed`、`agent.cancelled`、`agent.failed`。
- 传输：HTTP SSE，`GET /runs/{runId}/events?after=sequence`；支持断线续读、按序去重、
  丢弃其它 `runId` 的事件。运行终态唯一，终态之后不再追加事件。
- 预留事件（未发射，已冻结语义）：`plan.created`、`node.visited`、`node.created`、
  `node.removed`、`connection.created`、`connection.removed`、`parameter.changed`、
  `subgraph.created`、`subgraph.entered`、`render.started`、`render.completed`、
  `analysis.completed`、`optimization.started`、`candidate.created`。
- 后续可视化约束：动画与执行速度解耦、可合并/跳过、可关闭自动跟随、动画不改变事务
  顺序、最终画布等于权威快照、草稿确认后整体可撤销。

## 7. API Key 安全管理

- 浏览器从不接收明文密钥；状态只返回 `hasApiKey`、`maskedKey`、`keyStorage`。
- Windows 使用 DPAPI 加密保存；其他平台或关闭保护时只保存在内存并明确提示“仅本次会话
  有效”。设置文件为原子写入（临时文件 + 替换，0600），不含明文。
- 旧版原型写在 `localStorage.anae.agentSettings` 里的密钥在首次加载时被整条删除，只保留
  工作模式。
- 修改 Base URL 而未同时提交新密钥时旧密钥会被清除；凭据只发往规范化后的目标地址；
  禁止跟随重定向，避免把密钥转发到其他主机。
- 日志、错误信息、事件与测试报告不含密钥；错误详情会先做脱敏再截断。

## 8. 自动化测试

### 8.1 Provider 自动化测试（P01–P22）

新增 `tests/agent-provider`，共 **76 项**，全部通过。协议测试使用本机真实 HTTP 模拟
服务（标准库 `http.server`），不 Mock Provider 内部方法。

| 编号 | 覆盖内容 | 对应用例 |
| --- | --- | --- |
| P01 | OpenAI-compatible 普通响应 | `test_p01_non_streaming_completion` |
| P02 | 流式响应 | `test_p02_streaming_deltas_and_events` |
| P03 | 多轮消息顺序 | `test_p03_multi_turn_messages_keep_order` |
| P04 | 模型列表（含不支持、鉴权） | `test_p04_model_listing` 等 3 项 |
| P05 | 手动模型 ID | `test_p05_manual_model_id_is_sent_verbatim` |
| P06 | 本地无密钥 | `test_p06_local_provider_without_key` |
| P07 | 密钥脱敏（含 HTTP 层） | `test_p07_status_never_returns_the_key`、`test_p07_settings_are_redacted_over_http` |
| P08 | 配置保存与读取（含 DPAPI、仅会话、坏文件） | `test_p08_settings_save_and_read_back` 等 4 项 |
| P09 | 切换与删除 | `test_p09_switch_and_delete`、`test_p09_activate_and_delete` |
| P10 | 无效 API Key | `test_p10_invalid_api_key_maps_to_api_key_invalid` |
| P11 | 不存在的模型 | `test_p11_missing_model_maps_to_model_not_found` |
| P12 | 连接失败与超时 | `test_p12a_connection_failure`、`test_p12b_connect_timeout` |
| P13 | 限流、5xx、上下文超限 | `test_p13a/b/c` |
| P14 | 流式中断不自动重试 | `test_p14_stream_interruption_is_not_retried` |
| P15 | 用户取消（保留部分文本、幂等、可继续） | `test_p15_cancel_stops_the_run_and_keeps_partial_text` |
| P16 | 重复发送 | `test_p16_duplicate_send_is_rejected_while_generating` |
| P17 | 旧响应不污染新会话 | `test_p17_old_run_cannot_pollute_the_new_conversation` |
| P18 | 不支持的能力 | `test_p18_tools_are_not_claimed` |
| P19 | Usage 统计（真实用量、未知用量、HTTP 统计） | `test_p19a/b`、`test_p19_usage_statistics` |
| P20 | 修改 Endpoint 后凭据保护（含 HTTP 层） | `test_p20_endpoint_change_drops_the_stored_key`、`test_p20_endpoint_change_over_http` |
| P21 | 非法响应格式 | `test_p21a_non_json_body`、`test_p21b_missing_choices` |
| P22 | 未配置模型时行为（不回退 Mock） | `test_p22_unconfigured_service_refuses_to_run` |

另覆盖：URL 规范化与目标范围、重定向拒绝、事件信封/顺序/终态、上下文裁剪、附件仅文件名、
服务端崩溃恢复、连接测试失败是结果而不是 500、Mock 标识与合成用量、保留事件名不误发。

### 8.2 前端/客户端自动化

新增 3 个 Node 测试文件，共 **39 项**，全部通过：

- `tests/anae-editor/agent-chat-model.test.ts`（12 项）：事件归约、重复/乱序/跨运行丢弃、
  取消与失败保留部分文本、终态规则、轮次分组、自动滚动、旧存储迁移、错误码三语齐全；
- `tests/anae-editor/agent-settings-model.test.ts`（9 项）：配置草稿映射、字段校验、地址
  范围、密钥保留规则、显示状态；
- `tests/anae-editor/agent-api-client.test.ts`（11 项）：设置/会话/运行请求、SSE 分帧、
  跨块重组、去重、续读、协议错误、HTTP 错误映射。

### 8.3 浏览器测试

新增 `--scenario agent`，**24 项通过、0 失败、0 控制台错误、0 失败网络请求**（23 项功能
+ 1 项耗时记录）。场景启动本地可控 OpenAI 兼容服务，经真实 Provider 适配器流式返回，
覆盖：

模型设置显示已配置项 → 模板选择器列出全部服务并自动填好 Qwen 北京地址与模型 →
获取模型列表 → 测试连接成功 → 添加配置时表单滚入可见区域 →
深度思考内容单独显示且不混入回答 →
真实流式回复 → 增量增长 →
光效起止 → 多轮上下文进入请求 → 停止生成并保留部分文本 → 运行中重复发送被忽略 →
服务端错误后恢复 → 聊天全程不改工程修订与节点数 → 刷新清空对话 → 新建对话 →
中/英/日三语 → 深/浅主题 → 画布仍可添加模块 → 调用统计（完成/取消/失败/Token）。

全量浏览器回归同一轮执行：**186 项功能检查 173 通过、0 失败、8 项人工、5 项未自动化**，
另 1 项耗时记录；控制台错误与失败网络请求只来自各场景刻意制造的错误路径
（422/409/423/404），没有非预期错误。

### 8.4 原有回归

见 `work/m3-01-model-provider/logs/` 与下方读数。M2.5 基线 1419 项保持通过；本轮新增
测试单独统计（Python 68 + Node 32，共 100 项；浏览器新增 18 功能项）。

| 套件 | 本轮读数 |
| --- | --- |
| 契约 | 11 |
| Python Core | 357 |
| Python SDK | 161 |
| API | 92 |
| 验收工具 | 41 |
| 新增 Provider（Python） | 76 |
| Node（原有 757 + 新增 39） | 796 |
| 合计 | 1534 项通过（原有 1419 + 新增 115） |
| 浏览器全量 | 186 项功能：173 通过、0 失败、8 人工、5 未自动化 |
| 浏览器 Agent 场景 | 23/23 功能通过，控制台与失败网络请求 0 |
| 类型检查 `vue-tsc` | 通过 |
| 生产构建 | 通过 |
| 版本一致性 | 通过 |
| `git diff --check` | 通过 |

## 9. 真实模型验证情况

- 本轮没有可用的真实模型密钥或已授权的本地推理服务；没有下载模型、没有使用用户私有凭据、
  没有产生 API 费用。
- 云端与本地路径用本机可控 HTTP 模拟服务完成全链路验证（真实 HTTP、真实 SSE、真实
  超时/错误/取消），但**不等于真实厂商模型已验证**。
- 本机 11434（Ollama）与 1234（LM Studio）均未在运行，未做真实本地模型联调。
- 待人工验证项：OpenAI/DeepSeek/通义/OpenRouter 至少各一家真实密钥；Ollama 或 LM Studio
  真实本地模型；真实长回复下的取消延迟与 Token 统计。步骤见第 11 节。

## 10. M3-02 / M3-10 / M3-12 前置设计

- [M3-02 SDK Programming 设计准备](m3-02-sdk-programming-preparation.md)：Skill + 动态
  工程上下文 + 工具调用；首位缺口是 `ScriptStage.vue` 与 `/code/apply` 的双向同步。
- [M3-10 Runtime-aware Authoring 接口草案](m3-10-runtime-authoring-draft.md)：公开参数、
  事件、状态、外部参数更新、连续渲染、实例与轨迹；脚步/引擎/天气三场景；本轮不做插件。
- [M3-12 Benchmark 初稿](m3-12-benchmark-draft.md)：六类各四题（含留出题）、A/B/C 三组
  对照、机器检查与盲听维度；阈值与预算待确认。

## 11. 手动配置与体验步骤

1. 启动服务（第 12 节命令），打开 `http://127.0.0.1:25201/`。
2. 右侧 Dock 选「模型设置」→ 选择模板（例如 OpenAI、Ollama 或 Mock）→ 添加配置。
3. 填写 Base URL 与模型 ID；云端服务填写自己的 API Key；点「测试连接」。
4. 保存后该配置自动成为当前模型；Mock 模板用于无密钥体验，界面会标注测试模式。
5. 画布下方输入消息并发送：输入框上方会出现运行光效，右侧逐段显示回复；可点「停止」。
6. `＋` 新建对话；新建工程或刷新后确认首条请求不含上一轮消息。
7. 设置弹窗（顶部菜单）里的「打开模型设置」可直接跳到右侧标签页。

真实模型人工验证（在获得授权后自行执行）：

```powershell
# 1) 启动（见下一节），在界面中配置真实服务与自己的密钥
# 2) 测试连接，发送一条短消息，确认流式显示、用量与耗时
# 3) 发送长回复并点停止，确认立即退出运行态且保留已生成文本
# 4) 本地模型：先自行启动 Ollama/LM Studio，再用 http://127.0.0.1:11434/v1
#    或 http://127.0.0.1:1234/v1 新建 kind=local 配置，模型 ID 按本地实际名称
```

## 12. Tech Leader 独立验收指南

以下命令在 `work/anae-integration` 根目录执行。

```powershell
# 0) 状态：分支与工作树
git status -sb
git branch -vv
git log -3 --oneline

# 1) 类型检查、生产构建、版本一致性
npx vue-tsc --noEmit
npm.cmd run build
.venv/Scripts/python -B scripts/check-version-consistency.py

# 2) 原有 Node 回归（远程/受限环境若无法派生文件，可用节点内置隔离模式）
node --experimental-test-isolation=none --test `
  "tests/engine-lab/*.test.ts" "packages/soundgraph/src/index.test.mts" `
  "packages/anae-core/src/index.test.mts" "tests/anae-editor/*.test.ts" `
  "tests/agent/*.test.ts" "services/agent-runtime/test/*.test.ts" "services/api/test/*.test.ts"

# 3) Python 回归
$env:PYTHONPATH = "packages/anae-core/python"
foreach ($suite in 'contracts','python-core','python-sdk','anae-api','verification','agent-provider') {
  .venv/Scripts/python -B -m unittest discover -s "tests/$suite"
  if ($LASTEXITCODE) { throw $suite }
}

# 4) 启动干净的验收服务（独立会话目录与配置目录）
New-Item -ItemType Directory -Force -Path work/tl-m3-01/sessions, work/tl-m3-01/shots | Out-Null
$env:PYTHONPATH = "packages/anae-core/python"
$env:ANAE_SESSIONS_DIR = (Resolve-Path work/tl-m3-01/sessions).Path
$env:ANAE_AGENT_SETTINGS_FILE = (Join-Path (Resolve-Path work/tl-m3-01).Path "agent-profiles.json")
$env:ANAE_API_UI_DIR = (Resolve-Path apps/anae-editor/dist).Path
.venv/Scripts/python -B -m uvicorn app:create_app --factory --app-dir services/anae-api `
  --host 127.0.0.1 --port 25205 --log-level warning

# 5) 另开一个终端：Agent 场景（真实 HTTP 流式）
node scripts/browser-verify.mjs --base http://127.0.0.1:25205 `
  --out work/tl-m3-01/browser-agent --sessions work/tl-m3-01/sessions `
  --shots work/tl-m3-01/shots --scenario agent --width 1440 --height 900

# 6) 全量浏览器回归（需空会话目录与新 --out）
node scripts/browser-verify.mjs --base http://127.0.0.1:25205 `
  --out work/tl-m3-01/browser-all --sessions work/tl-m3-01/sessions `
  --shots work/tl-m3-01/shots --scenario all --width 1440 --height 900
```

重点核对：

- `tests/agent-provider` 76 项是否全过；P15–P22 是否出现跳过；
- 浏览器 agent 场景的 18 项功能是否全过，控制台与失败网络请求是否为 0；
- 聊天过程中工程修订与节点数是否不变；
- 停止后 1 秒内运行态是否退出，刷新后对话是否清空；
- 工作区是否只有本轮允许的改动，`git diff --check` 是否干净。

## 13. 证据与文件

证据目录 `work/m3-01-model-provider/`（被 Git 忽略）：

- `audit/`：git 状态、分支、改动文件清单、既有实现审计摘要；
- `tests/`：冒烟脚本、一次性复现脚本；
- `logs/`：Python/Node/浏览器/构建/版本检查日志；
- `browser/agent/results-ui.json`：Agent 场景报告（19 项检查）；
- `browser/full/results-ui.json`：全量浏览器回归报告（182 条记录）；
- `screenshots/`：关键截图（模型设置、流式回复、停止、英/日、深色、全量 UI）；
- `reports/`：最终读数汇总。

仓库内新增/修改：

- 后端：`services/anae-api/anae_agent/`、`services/anae-api/app.py`；
- 前端：`apps/anae-editor/src/studio/agent/`（chat-model、useAgentChat、settings-model、
  error-keys）、`panels/{AgentRightPanel,AgentProgressCard,ModelSettingsPanel,StudioModals}.vue`、
  `studio/StudioShell.vue`、三个 i18n 文件；
- 客户端：`packages/anae-api-client/src/index.ts`；
- 测试：`tests/agent-provider/`、`tests/anae-editor/agent-*.test.ts`、
  `tests/anae-editor/studio-p0-store.test.ts`（补齐假客户端接口）、
  `scripts/browser-verify.mjs`（新增 agent 场景）；
- 文档：本报告、[ADR 0011](../adr/0011-agent-model-provider.md)、两份合同、
  三份 M3 前置设计，以及 STATUS / PROGRESS / MODULES / 任务索引同步。

## 14. 已知限制与技术债

1. 对话、运行记录与统计在服务进程内存里，重启即失；页面刷新后不再关联旧会话。
2. 服务单进程单 worker，不支持多用户并发；密钥与统计都按本机单用户设计。
3. 非 Windows 平台没有安全持久化，密钥只能本次会话有效。
4. 不发送 `stream_options.include_usage`；部分服务因此不返回用量，界面显示“未知”。
5. 不发送任何未显式设置的采样参数；模型是否接受仍由服务端决定，拒绝时按错误显示。
6. 附件只传文件名，模型无法读取内容；多模态属于 M4。
7. 不自动重试，流式中断需要用户手动重试。
8. 旧 TypeScript 原型仍保留在仓库与测试里，文档已标注 superseded；删除与迁移留待后续任务。

## 15. 并行工作说明（交付时工作树状态）

开工后、本轮实施期间，同一工作区出现了一笔项目负责人身份的提交 `d8cbf8a`
（播放时长与拖动、事件显示清空、主图脚本回写）以及仍在进行中的播放控件改动：
`TransportStrip.vue`、`MonitorPanel.vue`、`docs/development/studio-controls.md`、
`scripts/verify-studio-controls.mjs` 带未提交修改，时间晚于本轮的 Agent 改动。本轮没有
修改这些文件，浏览器回归在全量运行中按当时的构建执行。Tech Leader 提交前应按文件归属
分别整理这两部分改动；若播放控件仍在变动，请在该工作完成后重跑一次全量浏览器场景。

## 16. 用户反馈补充（2026-12-13 晚）

项目负责人试用后提出三项问题与一条界面要求，均已处理：

1. **配置模板展开是空的。** 原因有两层：模板选择依赖 Liquid Glass 下拉，在窄 Dock 与
   滚动容器里可能被裁剪；Provider 列表请求失败时下拉没有任何选项。现在两处模板选择都
   改成原生下拉框，并在服务端列表未到达时使用内置模板兜底；面板挂载时若列表为空会自动
   重试。模板包含 10 项，Qwen 北京地域单独一项。
2. **对话框支持深度思考。** 适配器现在把 `reasoning_content` / `reasoning` /
   `reasoning_details` 解析到独立通道，事件为 `model.reasoning`，助手消息新增
   `reasoning` 字段。聊天面板用独立可折叠的「深度思考」区域显示，回答正文不受影响；
   保存的对话在刷新后仍保留思考内容。设置里新增「深度思考」开关（默认关闭），按服务
   分别发送 Qwen `enable_thinking`、DeepSeek `thinking`、OpenRouter `reasoning`，
   其他兼容服务不发送该字段。
3. **Qwen 连接方式与获取模型列表。** 新增 `Qwen / Model Studio (Beijing)` 模板，
   Base URL 为 `https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1`，默认模型
   `qwen3.8-omni-flash`。Qwen 模板在模型名含 `omni` 时自动发送 `modalities:["text"]`，
   流式请求发送 `stream_options:{include_usage:true}`，用量统计因此可用。获取模型列表
   改为 `POST /agent/models`，直接使用表单里尚未保存的地址、模型和密钥；不需要先保存。
   表单在 Base URL 下方显示实际请求地址，连接失败时显示脱敏后的 HTTP 诊断，便于发现
   地址少写 `/compatible-mode/v1` 一类问题。
4. **Manual / Agent / Advanced 介绍保持原样。** 三个模式卡片的标题和说明恢复为原有
   文案，没有改动。

本轮补充的验证：Provider 测试 74 项、前端 38 项全部通过；Agent 浏览器场景 21/21 项
功能通过（新增模板选择与深度思考两项）；全量浏览器 184 项功能 171 通过、1 项并行播放
控件的时序失败、8 人工、4 未自动化。Qwen 真实密钥仍需项目负责人用授权环境人工验证：
在模板里填自己的 `DASHSCOPE_API_KEY`，测试连接后发送一条消息，确认流式与用量显示。

## 17. 界面组件与连接问题返修（2026-12-13 晚第二轮）

项目负责人反馈当前界面不像 Liquid Glass、模板菜单为空、测试连接仍报 Method Not Allowed、
配置保存没有反馈。处理如下：

1. **回到 Liquid Glass 组件体系。** Studio 已经以 MIT 许可内置上游
   `bilalgursen/liquid-glass` 的引擎与组件（`apps/anae-editor/vendor-liquid-glass/`，
   保留 LICENSE），并在 `apps/anae-editor/src/fx/glass/` 有 Vue 版本
   `LiquidGlassMenu`、`LiquidGlassTabs`、`LiquidActionButton`、`LiquidGlassSlider`。
   本轮把模型设置里的原生下拉与原生复选框换回玻璃组件：模板选择恢复为
   `LiquidGlassMenu`，深度思考开关与发送键并排使用 `LiquidActionButton`，保存后在上方
   配置列表显示玻璃风格确认条。所有新增控件只通过组件属性与既有主题变量定制，没有改写
   内置组件源码。
2. **深度思考做成开关，放在发送键左边。** 聊天输入胶囊现在依次是输入框、深度思考开关、
   发送。开关使用上游 Liquid Glass `Switch`：组件源码逐字复制到
   `apps/anae-editor/vendor-liquid-glass/controls/`，通过一个小型 React 挂载层接入，
   没有改写引擎或着色器。开关状态随主题变化；开启后该条消息以 `thinking: true` 发给
   后端，覆盖配置里的默认值，不影响下一条消息。
3. **Method Not Allowed 与保存失败。** Base URL 现在会去掉粘贴进来的 `/models` 与
   `/chat/completions` 后缀；连接失败的诊断带上请求方法与路径，例如
   `POST /chat/completions → HTTP 405: Method Not Allowed`，能直接看出是地址还是接口问题。
   获取模型列表失败不再弹错误，只在模型 ID 下提示手动填写。保存成功后会滚动回配置列表
   并显示“配置已保存”，不会再出现“点了没反应”。
4. **Manual / Agent / Advanced 介绍保持原样。** 三个模式卡片文案未改。

本轮补充验证：Provider 76 项、前端 39 项全部通过；Agent 浏览器场景 23/23 项功能通过
（新增玻璃模板菜单、保存确认、发送键旁的深度思考开关三项）；全量浏览器 186 项功能
173 通过、0 失败、8 人工、5 未自动化。Qwen 真实密钥仍需项目负责人用授权环境人工确认；
本机用无效密钥验证到真实端点返回的 401 与可读诊断，未使用私有凭据、未产生费用。

## 18. Liquid Glass Switch 接入（第三轮反馈）

项目负责人指出深度思考应当是开关、放在发送键左边，并使用 Liquid Glass 组件。处理如下：

1. **逐字引入上游 Switch。** 从 `bilalgursen/liquid-glass` 的 MIT 源码复制
   `controls/Switch.tsx`、`controls/shared.ts` 与 `controls/glass/` 下的
   `draw.ts`、`physics.ts`、`refractionMap.ts`、`runtime.ts`、`tokens.ts`、
   `useGlassCanvas.ts` 到 `apps/anae-editor/vendor-liquid-glass/`，保持相对路径与源码
   不变；组件引擎仍用仓库里同源的 `vendor-liquid-glass/engine.ts`。
2. **React 挂载层。** 新增 `vendor-liquid-glass/mount-switch.jsx`（只传 `checked`、
   `onChange`、`label`、`theme`，Switch 的尺寸、颜色、光学参数全部用组件默认值）与
   `apps/anae-editor/src/fx/glass/GlassSwitch.vue`（Vue 生命周期、主题、双向绑定）。
   React 只接管这个开关，编辑器状态仍全部在 Vue。
3. **布局与主题。** 胶囊顺序改为：附件、输入框、深度思考开关、发送。开关使用 `sm`
   尺寸，浅色与深色主题分别通过 `theme` 传入；开关文字随语言切换（中文“深度思考”、
   英文“Deep thinking”、日文“深い思考”）。
4. **样式垫片。** 上游组件用 Tailwind 工具类描述盒模型，Studio 没有引入 Tailwind；
   `GlassSwitch.vue` 内用 `.lg-switch-host` 前缀补了 `inline-flex`、`relative`、
   `absolute`、`shrink-0` 等最小等价样式，只作用于这个开关，不修改组件源码。
5. **验证。** Agent 浏览器场景 23/23 功能通过，开关在浅色与深色下都能点击、
   `aria-checked` 状态正确，开/关分别向 Provider 请求发送
   `enable_thinking: true/false`。全量浏览器 186 项功能 173 通过、0 失败、8 人工、
   5 未自动化（多出的一项未自动化来自组合流程的既有时间线检查，与本轮界面改动无关）。
