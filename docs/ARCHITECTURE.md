# Sonic Kiln 架构

**Sonic Kiln — An Agent-Native Framework for Procedural Audio Synthesis and Sound Design.**

面向程序化音频合成与声音设计的 Agent 原生开源框架。Sonic Kiln 将自然语言转化为可编辑、可复用、可编程的声音工程，服务于影视、电子音乐与合成器音色、产品交互、声音艺术、科研教学以及游戏音效等场景。第一批验证使用少量科幻音效、机械音效、电子音色和交互提示音。[产品范围](PROJECT.md)

## 当前基线

最初的架构基线包含研究文档、公共契约草案和示例。当前本地学习切片已能读取并修改一份声音工程，再交给浏览器播放。完整运行时、Studio 和插件的实现状态见 [STATUS](STATUS.md)。

## 系统边界

采用 Monorepo 和模块化单体。浏览器运行 Studio、Core 和 Web Audio 渲染器。后续需要模型和评价服务时，由单个后端进程托管 API、Agent Runtime 和音频智能模块，三者按公共接口在进程内协作。浏览器与后端之间交换任务、工程补丁和渲染结果；后端通过 SDK 的远程绑定访问工程，获得引用的浏览器渲染音频再进行评价。研发期 CLAP 可以单独用本地命令行验证。 [架构决策](adr/0001-contract-first-modular-monolith.md)

SoundGraph 保存模块实例及版本、端口连接、声层、时序事件、参数包络和种子。模块定义的用途及约束来自注册表。Studio 与 Agent 读写同一工程版本，修改都交给 SDK 和 Core 验证并提交。任何请求失败时，UI 可以显示错误、取回当前快照或重放事件。Agent 工具使用通用模块发现和补丁接口。Core 只理解音频图和工程规则，渲染器、模型、评价器、领域知识和 DAW 都在公共边界处注入。界面布局和面板状态由 Studio 保存为视图状态。

```mermaid
flowchart LR
    Studio --> SDK
    AgentRuntime --> SDK
    SDK --> Core[ANAE Core]
    Core --> Graph[SoundGraph]
    Core --> RendererContract[Renderer contract]
    WebAudio --> RendererContract
    Registry[Plugin registry] --> Core
    PluginSDK --> Registry
    AgentRuntime --> Intelligence[Audio intelligence]
    DomainPack[Domain pack] --> AgentRuntime
    DomainPack --> Studio
    SDK --> Events[Committed events]
    AgentRuntime --> Events
    Events --> Studio
    Adapter[DAW or WAV adapter] --> Artifacts[Public snapshot and rendered artifacts]
    Core --> Artifacts
```

图示包含调用关系和数据流。下面的依赖表用于判断可导入的模块。跨模块使用公开导出和公共 DTO，测试通过公开接口验证产品行为。

## 模块与维护责任

| 计划路径 | 负责人 | 职责与允许依赖 |
| --- | --- | --- |
| `packages/contracts` | A，B 评审 | 中立 TS 类型和接口，JSON Schema 草案存于 `docs/contracts`。独立于业务包。 |
| `packages/soundgraph` | A | 工程序列化、迁移、节点和连接的语义校验。依赖 contracts。 |
| `packages/anae-core` | A | 注册、命令事务、生命周期和调制协调。依赖 contracts、soundgraph，接收注入的 Renderer 和插件注册数据。 |
| `packages/sdk` | A | 人与 Agent 的公共入口。依赖 contracts，通过注入的运行时或后端绑定调用 Core。 |
| `packages/plugin-sdk` | A | 插件清单、注册和后端扩展契约。依赖 contracts，面向插件提供公开入口。 |
| `packages/renderer-webaudio` | A | 将图编译为 Web Audio，管理试听、离线渲染和节点释放。依赖 contracts 与公开的渲染插件入口。 |
| `packages/mock-runtime` | B，A 评审 | 实现同一 Runtime 契约，加载示例和可重放事件。只依赖 contracts、公开 SDK 或共享测试数据。 |
| `apps/studio` | B | 专业音频工作台，包括节点和参数面板、主题与本地化、信号和任务事件可视化。依赖公共 SDK 和 Runtime 契约。 |
| `apps/anae-editor` | A | 手动编辑和 Agent 原型共用的编辑器。通过公共 SDK 读写 SoundGraph，使用 Web Audio 试听和导出。它也是正式 Studio 交接时的操作参考。 |
| `apps/plugin-workbench` | B | 插件开发与诊断界面。依赖公开 SDK、plugin-sdk 和测试用 Runtime。 |
| `services/api` | A | 后端入口、会话和连接浏览器渲染。组合 agent-runtime 和 audio-intelligence 的公开服务，复用线协议 Schema。 |
| `services/agent-runtime` | A | 模型供应商适配、Function Calling、任务状态、审计摘要和事件重放。使用公共 SDK 或传输绑定、领域包数据和评价接口。 |
| `services/audio-intelligence` | A | 可替换的 CLAP、DSP 和其他音频评价器及有限预算搜索。以音频产物和公共配置为输入。 |
| `plugins/official`、`plugins/examples` | B | 通过 plugin-sdk 注册的模块。DSP 的后端实现使用公开渲染扩展点。 |
| `adapters/wav`、`adapters/flstudio` | B | 接收工程公开快照及已渲染产物，负责格式转换和兼容性报告。依赖 contracts 或 SDK。 |
| `presets`、`domain-packs` | B，A 负责边界 | 声音原语、配方、领域术语、Agent Skills、可选评价规则及示例工程。通过公开模块和参数 ID 组装。 |
| `benchmarks`、`tests`、`docs` | 按任务认领 | 研究基线、公共契约测试、试听记录和独立任务文档。 |

目录按当前任务实际需要创建。领域包与插件可以各自演进。插件提供可执行模块或工具能力，Domain Pack 组织特定领域使用这些模块的方法和语义。例如，交互提示包可以提供「确认反馈」配方、评价准则和示例工程。Agent 根据用户选择加载相关知识，Core 的模块、事件、参数和渲染接口保持通用。领域包里的 Agent Skills 是供 Runtime 使用的能力说明，执行权限仍由可信工具和注册表决定。

早期 Engine Lab 验证了改参、试听和导出。M2-34 迁出测试和研究渲染后删除了该页面；引擎测试直接调用公共包，CLAP 实验从 `benchmarks/clap/render.html` 使用同一个渲染器。

## Runtime 替换与事件可视化

应用入口注入 `Runtime`，提供 `AudioEngine`、`AgentRuntime` 和按游标读取的 `ExecutionEventSource`。Mock 和真实实现共享同一类型与行为测试。启动配置选择 Runtime，Studio 业务组件以相同方式读图、改图、订阅事件。Mock 从明确标记的 fixture 重放，评价与音频产物也标明来源。真实任务只发布实际执行事件。

每条任务流统一分配递增序号。Studio 用 `graph.committed` 更新已提交的图，工具事件、渲染进度和决策摘要驱动相应视图。屏幕边缘光环依据任务生命周期变化，自动建点、连线和参数动画依据已提交补丁展示。模型内部思维链不属于协议。遇到重复或缺失序号时，客户端按契约去重、重放或重新读取工程。[契约与替换规则](contracts/README.md)

## 插件和 DAW 适配

首版信任显式注册的本地插件。清单声明 ID 和版本、插件 API 版本、类别、端口及参数、后端以及实时/离线能力。规划类别为 Generator、Effect、Modulator、Analyzer、Recipe 和 Adapter。第一条集成路径用一个官方模块完成发现、注册、改参和真实渲染。其他类别按用例扩展。安装插件与由 Agent 选择已注册模块是不同权限。

FL Studio 适配独立于通用图和音频引擎。先以 WAV 分轨和工程参数导出测试导入，逐项记录 Studio 版本、可映射能力、缺失功能和降级产物。后续再验证模板、Patcher 与 FLP。任何可编辑 FLP 支持声明都以实际导入验收为准。[插件与适配决策](adr/0002-plugins-domains-and-adapters.md)
