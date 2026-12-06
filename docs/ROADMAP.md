# ANAE 开发路线

**当前主线是 M2-R SoundGraph 架构返修。** 首批程序参考图和 v4 普通打开入口已复验。下一步完成多路音频、控制、事件、嵌套和内部采样，交付公共 SDK 及普通画布子图编辑，验收后进入 M3。 [当前状态](STATUS.md) · [本批任务](development/tasks/plan/m2-r-soundgraph.md#本批任务)

## M1 到 M6

| 里程碑 | 制作内容 | 时间与状态 | 验收 |
| --- | --- | --- | --- |
| **M1 · ANAE Core** | 基础声音节点、模块注册、渲染、工程修改与公共 SDK。早期声音原型是验证这些能力的样例。 | 2026-11-29 起开发。现有浏览器引擎和 SDK 已支撑手动编辑与 Agent 草稿。 | 注册一个模块，通过 SDK 接线、改参、试听和导出 WAV。越界参数、非法连线和锁定范围按契约拒绝。 [第一条试听链路](development/tasks/m0-01-preview.md) · [模块发现](development/tasks/m2-01-module-discovery.md) · [公共契约](contracts/README.md) |
| **M2 · SoundGraph IR** | 定义可保存和可执行的声音图，包括版本、节点、端口、时间线、调制和执行计划。验证子图、公开参数与旧工程兼容。 | 2026-11-30 至 12-04 已验证现有编辑与渲染路径。12-06，v4 普通打开、另存和重开通过复验。 | 旧工程仍能重开并渲染；发声子图在独立实例中正常执行。处理型子图和普通画布操作列入 M2-R。 [SoundGraph 规范](contracts/soundgraph.md) · [执行计划](development/tasks/m2-44-editor-compiled-render-entry.md) · [v4 接入](development/tasks/m2-52-formal-project-editor-entry.md) |
| **M2-R · SoundGraph 架构返修** | 补模块行为、时间与控制、结构查询和公共 SDK。子图支持三类信号的多路输入输出、嵌套及内部采样，可在普通画布编辑。 | 2026-12-05 启动，12-06 扩大到通用子图。接口及格式按原流程评审。 | 全量模块发现核查通过。公共重建、WAV 与事件轨迹、普通界面、实例隔离、工程重开和素材迁移通过独立验收。 [本批任务](development/tasks/plan/m2-r-soundgraph.md#本批任务) |
| **M3 · Text Agent** | 先比较返修前后的建图难度，再对照完整结构化声音图生成、批量图操作和交互式工具调用。用结果确定工具层和后续反馈流程。 | 已有真实文本链路。继续暂停案例优化，正式整改依赖 M2-R 独立验收。 | 用多类声音和独立保留组验证实际音频、可编辑性和局部修改。记录成功率、约束达成、Token 和耗时，单列试听结果。 [M3 整改任务](development/tasks/plan/m3-text-agent.md#整改任务) |
| **M4 · Multimodal Agent** | 接入图片、参考音频及组合输入，把媒体分析转成可编辑的声音方案。视频按实际模型能力另验。 | 夹具和离线检查已记录。正式开发在 M3 独立验收后开始，媒体契约另行评审。 | 用授权图片和参考音频各完成一次真实生成或局部修改，交付可重开的工程和 WAV。文本入口继续通过回归。 [M4 编号任务](development/tasks/plan/m4-multimodal-agent.md) |
| **M5 · ANAE Studio、前端页面** | 交付正式工作台和面向用户的页面。包括画布、工程管理、试听、导出、Agent 对话和运行反馈。 | Developer B 从 M5 开始参与 Studio 开发。正式接入使用 M5 确认的交接基线。 | 从正式页面进入 Studio，完成新建、改图、试听、导出和重开，并能看到真实 Agent 的草稿与结果。 [B 交接](development/developer-b-handoff.md) · [正式 Studio 验收](development/tasks/m3-07-studio-acceptance.md) |
| **M6 · 开放生态、ANAE Runtime for Godot/Unity/DAW** | 对外提供运行时、宿主适配、插件接口、示例和文档。游戏端验证 Godot、Unity，专业音频端验证 DAW 路线。 | 已有本地插件验证和契约 CI。外部宿主运行时及首版发布尚未验收，按宿主分开排期。 | 第三方能在干净环境加载授权声音资产、驱动公开参数并正常播放。各宿主独立验收。发布前核对代码及素材许可并由项目负责人批准。 [插件契约](contracts/plugin-sdk.md) · [M6 编号任务](development/tasks/plan/m6-ecosystem-runtime.md) |

## 编号任务

[开发任务总表](development/tasks/README.md) 列出 M1 → M2 → M2-R → M3 → M4 → M5 → M6 的任务、负责人、前置、交付和验收。Programmer 完成 M2-R-07 至 14 和 M1-06 后，Developer A 汇总接口和兼容评审，Tech Leader 执行 M2-R-06。 [验收任务](development/tasks/plan/m2-r-soundgraph.md#m2-r-06-独立验收与-m3-交接)

<a id="m6--开源发布"></a>

## 长期产品阶段

Godot、Unity 和 DAW 按各宿主分别验收。FL Studio 分轨属于交换流程，实时运行时另验加载、出声和公开参数。 [宿主运行时任务](development/tasks/plan/m6-ecosystem-runtime.md)
