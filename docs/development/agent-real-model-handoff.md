# Agent 真实建议验收交接

## 基线

2026-12-04 用 `git ls-remote https://github.com/cks-aoba/ANAE_Studio.git refs/heads/main` 核对远端。远端与本地起点均为 `13c0d32ed2a4c68353d3ad2499775a65410c5678`。本轮使用独立分支 `codex/agent-real-model-validation`，Developer B 从已确认的 main 部署和试用浏览器编辑器。 [GitHub 基线](https://github.com/cks-aoba/ANAE_Studio/commit/13c0d32ed2a4c68353d3ad2499775a65410c5678) · [部署步骤](developer-b-handoff.md#from-main-deploy)

本次重跑了 `npm.cmd test`（377 项）、`python -B -m unittest discover -s tests/contracts -p 'test_*.py'`（11 项）、`.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json` 和 `npm.cmd run build:editor`，全部通过。真实入口在缺配置时退出，退出码为 1。本轮环境中缺少获授权的 Provider 配置，真实调用待验。 [后端配置与 API](../../services/README.md)

### 默认画布独立复验

本轮用构建版 Chrome 重跑内置模拟建议。生成和试听时正式工程保持修订 0，应用后到修订 1，一次撤销后到修订 2。还检查了手工改参、切换工程、双击、锁定和丢弃。本机复跑记录和下载文件在 `work/baseline-browser-final/`。

| Chrome 实际导出 | 时长 | 峰值（归一化） | RMS（归一化） |
| --- | --- | --- | --- |
| 应用前 | 0.5 秒 | 1.000000000 | 0.699501599 |
| 应用后 | 0.5 秒 | 0.250000000 | 0.174875615 |
| 一次撤销后 | 0.5 秒 | 1.000000000 | 0.699501599 |

Python 独立读取三个 PCM16 文件。均为 48 kHz 双声道、24,000 帧。应用前与撤销后逐字节相同，SHA-256 均为 `411aa5bd28e69c1227b203dcff668d4aa01ac728fbf834495dd44daa08af0fb2`。该表记录的是已应用的模拟建议，未应用的真实草稿 WAV 留在任务 3 验收。

## 架构完成度

基础 DSP 节点是指令集，SoundGraph 描述声音程序，验证器和编译器把它转成执行计划。ANAE Core 管理图与命令，浏览器渲染器执行声音。Studio 是编辑环境，Agent 提出程序修改。两者共用工程命令。社区声音库是标准库的长期交付目标。

| 部分 | 当前交付 | 距离完整架构的缺口 |
| --- | --- | --- |
| ANAE Core / Runtime | 浏览器原型的图快照、模块发现、修订、锁和原子批量编辑已实现。Web Audio 实时试听与离线渲染已验证，支持合成、处理、控制、时间线触发和音频缓冲。 [Core](../../packages/anae-core/src/index.ts) · [渲染后端](../../packages/renderer-webaudio/src/index.ts) · [验收](core-sdk-handoff.md) | 独立的跨宿主 Runtime 和长期实时实例接口待实现或验证。Unity、Godot、VST3 和通用插件执行环境暂无交付；当前 DSP 与缓冲执行落在 Web Audio。 |
| SoundGraph 与验证／编译 | 公共图 0.2.0 已实现。支持节点、端口、连线、声层、种子、包络、时间线触发和输出。图校验和内部执行计划已接默认 Web Audio 路径。子图展开、公开数值参数、定义复用和 v4 封装已在隔离路径验证。 [规范](../contracts/soundgraph.md) · [校验](../../packages/soundgraph/src/index.ts) · [执行计划](../../packages/soundgraph/src/execution-plan.ts) | 默认画布继续读写既有工程格式，v4 正常入口待 ADR 0005 审批。通用的资源绑定、发布型 SoundAsset、嵌套子图、通用节点事件传播和跨后端执行属于后续工作。 [v4 验收矩阵](v4-editor-acceptance.md) · [ADR 0005](../adr/0005-editor-project-subgraphs.md) |
| SDK / Commands | 当前浏览器工程可通过 SDK 读图、查询模块与有效端口、提交 `graph.apply` 批次、试听和渲染。正常画布的提交队列和历史支持一次应用、一次撤销。 [SDK](../../packages/sdk/src/index.ts) · [命令类型](../../packages/contracts/src/index.ts) · [默认画布](../../apps/anae-editor/src/App.vue) | 完整的子图创作、资产发布及跨宿主 SDK 待交付。编辑器历史是宿主逻辑，不能按公共 SDK 的通用撤销能力验收。 |
| Events 与 Agent SDK | 0.2.0 定义公共事件；Core 实现图提交记录，编辑器读取 `lastCommit`。Agent 后端提供任务查询、按序号取事件和取消；离线替身验证单终态。 [事件契约](../contracts/README.md) · [任务服务](../../services/agent-runtime/src/service.ts) · [HTTP](../../services/api/src/server.ts) | 已有 HTTP 任务轮询和测试替身。正式 Studio 的 Agent SDK 客户端、持久化回放、重连恢复、完整的真实改图及音频产物事件待交付。建议任务成功只表示建议已生成，工程提交发生在用户应用时。 |
| Plugin API | 0.1.0 清单、可信宿主注册、版本化模块发现和三种 Web Audio 波形插件已验证。 [Plugin SDK](../contracts/plugin-sdk.md) · [注册表](../../packages/plugin-sdk/src/index.ts) · [波形插件](../../apps/anae-editor/src/oscillator-plugin.ts) | 真实插件执行入口只接到振荡器工厂。通用效果工厂、依赖安装、插件工作台、其他后端及社区分发待做。 |

当前默认入口是 `apps/anae-editor`。`apps/studio` 中只有协作说明。CLAP 已有评分、对照实验和浏览器渲染夹具，正式 Agent 的测量验收先用真实 WAV 的本地 DSP 指标。 [编辑器入口](../../vite.anae-editor.config.ts) · [CLAP 实验](../../benchmarks/clap/README.md)

## 本轮源码核对

- 真实入口和脚本化替身有各自的启动命令。后端提供 `/healthz`、任务快照和事件，来源可从健康响应以及同一任务的 `agent.started.payload.mode` 判定。隔离页目前把任意 HTTP 响应归作 `api`，因此连到脚本化端口也会显示成 API 来源。接线时要把真实和模拟标到任务级，包括失败。 [真实入口](../../services/api/src/index.ts) · [隔离页](../../apps/anae-editor/src/pilot-agent.ts)
- 模型提示要求使用摘要中列出的模块。隔离页的 `graph.modules` 只列已放在图上的模块，默认正弦工程缺少要新增的增益。第一次真实测试前，先用现有请求体和 SDK 查询结果提供允许新增的 `anae.gain` 版本、端口、参数及合法衰减值。现有 `modules` 字符串列表可明确列出已有模块与本次允许候选，无须扩展图 Schema。 [Provider](../../services/agent-runtime/src/provider.ts) · [隔离页摘要](../../apps/anae-editor/src/pilot-agent.ts)
- `buildDraftFromProposal` 已接入白名单校验和隔离图构建。默认画布直接调用 `mockToolCallsFor`。真实任务接入后，从发请求起就要保存会话身份和基线修订。现有草稿构建会在调用时重新读图，迟到回复若使用新的图快照会绕过原请求的过期判断。换工程时，即便图 ID 与修订相同，也应丢弃旧会话的结果。 [草稿构建](../../apps/anae-editor/src/agent-draft.ts) · [编辑器应用](../../apps/anae-editor/src/App.vue)
- 隔离页已能导出原始与草稿 WAV，并测时长和峰值。默认画布已有隔离试听，用它的草稿快照走同一离线渲染路径即可测 RMS。最终验收须另导出应用前、草稿、应用后、撤销后四份文件，避免把应用后文件当成草稿文件。 [试听和导出样例](../../apps/anae-editor/src/pilot-agent.ts) · [编辑器引擎](../../apps/anae-editor/src/engine.ts)

## 评审和交付

依次交付真实文本接通、正常画布手动应用和 WAV 测量。每项由 Programmer 实施和自测，Tech Leader 独立复验并回填任务卡与进度。项目负责人确认后再开始下一项。提交和推送分别按当轮授权执行。Developer B 的已发布静态编辑器继续在独立副本试用，真实服务留在 A 的验收环境。

预期使用 0.2.0 图、命令和事件、现有 HTTP 任务接口及 v1／v2 工程读写。若必须改公开接口，先在相关卡提交提案，写明 Studio 的调用、事件消费和来源显示怎样迁移，旧工程怎样读取、保存和复验 WAV，Developer B 与第三方调用方如何并行和回退。提案附版本、兼容样例与测试，批准后才改类型、Schema、示例、契约测试和文档。现有请求摘要、建议结果事件和 `TIMEOUT` 提案留在评审队列。 [双对话流程](two-chat-workflow.md) · [公共契约](../contracts/README.md)
