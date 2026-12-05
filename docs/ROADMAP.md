# ANAE 开发路线

**当前主线是 M3 Text Agent。** 浏览器已经能把文字指令变成可编辑的草稿。当前验收目标是一份能听出持续翻滚的五秒洗衣机声。 [当前状态](STATUS.md) · [当前任务](development/tasks/README.md#当前验收组)

## M1 到 M6

| 里程碑 | 制作内容 | 时间与状态 | 验收 |
| --- | --- | --- | --- |
| **M1 · ANAE Core** | 基础声音节点、模块注册、渲染、工程修改与公共 SDK。早期声音原型是验证这些能力的样例。 | 2026-11-29 起开发。现有浏览器引擎和 SDK 已支撑手动编辑与 Agent 草稿。 | 注册一个模块，通过 SDK 接线、改参、试听和导出 WAV。越界参数、非法连线和锁定范围按契约拒绝。 [第一条试听链路](development/tasks/m0-01-preview.md) · [模块发现](development/tasks/m2-01-module-discovery.md) · [公共契约](contracts/README.md) |
| **M2 · SoundGraph IR** | 定义可保存和可执行的声音图，包括版本、节点、端口、时间线、调制和执行计划。验证子图、公开参数与旧工程兼容。 | 2026-11-30 至 12-04 已验证现有编辑与渲染路径，子图和兼容性有独立验证。正式 v4 工程接线待审批。 | 旧工程仍能重开并渲染；可复用子图在独立实例中正常执行。进入正式保存格式后，再验另存、重开与 WAV 对照。 [SoundGraph 规范](contracts/soundgraph.md) · [执行计划](development/tasks/m2-44-editor-compiled-render-entry.md) · [v4 接入](development/tasks/m2-52-formal-project-editor-entry.md) |
| **M3 · Text Agent** | 文字转声音计划，生成受限建图操作，经 SDK 校验并渲染草稿。支持确认应用、局部修改和撤销。文本生成的音频检查、评价和有限次修正属于这一阶段。 | 2026-12-04 起已通过真实文本链路，正在验收生成音质。当前工作单估计 1–3 个工作日，人工试听另约。 | 关掉专用配方，一句话生成可重开的五秒洗衣机声。人工能听出中段和尾段的滚筒翻动，再验证陌生声音和局部编辑。 [M3-04 工作单](development/tasks/plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声) · [实际结构](development/agent-current-flow.md) |
| **M4 · Multimodal Agent** | 接入图片、参考音频及组合输入，把媒体分析转成可编辑的声音方案。视频按实际模型能力另验。 | 评审前夹具和离线检查已有记录。真实多模态调用和正式接线待评审，首轮排期待定。 | 用授权图片和参考音频各完成一次真实生成或局部修改，交付可重开的工程和 WAV。文本入口继续通过回归。 [M4 编号任务](development/tasks/plan/m4-multimodal-agent.md) |
| **M5 · ANAE Studio、前端页面** | 交付正式工作台和面向用户的页面。包括画布、工程管理、试听、导出、Agent 对话和运行反馈。 | Developer B 可并行试用现有浏览器编辑器、准备模拟工作台。正式接入等共同确认的交接基线。 | 从正式页面进入 Studio，完成新建、改图、试听、导出和重开，并能看到真实 Agent 的草稿与结果。 [B 交接](development/developer-b-handoff.md) · [正式 Studio 验收](development/tasks/m3-07-studio-acceptance.md) |
| **M6 · 开放生态、ANAE Runtime for Godot/Unity/DAW** | 对外提供运行时、宿主适配、插件接口、示例和文档。游戏端验证 Godot、Unity，专业音频端验证 DAW 路线。 | 已有本地插件验证和契约 CI。外部宿主运行时及首版发布尚未验收，按宿主分开排期。 | 第三方能在干净环境加载授权声音资产、驱动公开参数并正常播放。各宿主独立验收。发布前核对代码及素材许可并由项目负责人批准。 [插件契约](contracts/plugin-sdk.md) · [M6 编号任务](development/tasks/plan/m6-ecosystem-runtime.md) |

## 编号任务

[开发任务总表](development/tasks/README.md) 逐行列出 M1 至 M6 的编号、负责人、前置、交付和验收。每项原任务的证据可以从同一行打开。当前只领 [M3-04 · 五秒洗衣机声](development/tasks/plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声)。M5 的页面和 Mock 可以并行准备。

<a id="m6--开源发布"></a>

## 长期产品阶段

Godot、Unity 和 DAW 按各宿主分别验收。FL Studio 分轨属于交换流程，实时运行时另验加载、出声和公开参数。 [宿主运行时任务](development/tasks/plan/m6-ecosystem-runtime.md)
