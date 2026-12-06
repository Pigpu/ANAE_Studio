# ANAE 架构

ANAE 是面向可编辑、可复用声音程序的开源音频引擎。游戏音效和程序化游戏音频是第一批使用场景。Core 的图与执行契约也服务于其他声音领域。 [产品范围](PROJECT.md)

## 架构指导思想

**基础 DSP 是指令集，SoundGraph 是编程语言，ANAE Core 是执行环境，Studio 是 IDE，Agent 是程序设计者，社区声音库是标准库。**

基础节点有固定的端口、参数和语义。SoundGraph 的类型规则与版本固定这些节点如何组合，序列化图就是声音程序的公共表示。Core 负责编辑事务及执行入口的语义约束。Compiler 生成计划，Runtime 和后端管理运行实例。Studio 与 Agent 共用 SDK，社区模块按版本注册。每个新功能都要说明它扩展哪一层，并用该层的公共接口验证。

## 当前基线

当前浏览器编辑器通过 SDK 改图并使用 Web Audio 试听、监测和导出。SoundGraph 和 Core 负责数据与事务校验。SDK 校验当前修订，将快照交给渲染器。Web Audio 渲染器把快照编译成自己的内部信号描述。可发现子图、统一公开参数和通用运行实例是待评审的升级目标。 [STATUS](STATUS.md) · [架构审计](development/soundgraph-upgrade.md)

当前文本 Agent 由浏览器编辑器编排。模型返回计划和受限的建图建议，浏览器使用 SDK 建草稿并通过 Web Audio 发声。 [当前 Agent 流程图](development/agent-current-flow.md)

## M2-R 公共声音编程层

M2-R 已获批从方案 A 实施，先在现有执行图上验证公共编程层。下图记录这一阶段的职责。M2-R 后期准备更高级的编写示例，M3 初期用受控模型实验比较不同表达的成本和成功率。 [ADR 0007](adr/0007-soundgraph-authoring-boundary.md) · [M2-R](development/tasks/plan/m2-r-soundgraph.md)

M2-R 的子图定义保存内部图、音频与控制及事件端口、公开参数映射、版本和依赖。模块目录用同一入口查找子图、DSP 节点和插件。Core 验证变更，编译器按精确版本解析嵌套和素材并保留展开来源，后端按实例创建运行状态。Studio 普通画布通过公共 SDK 编辑这套结构，M3 使用同一套接口。 [子图契约与验收提案](development/m2-r-subgraph-implementation.md)

```mermaid
flowchart TD
    U["人工编辑器、脚本、插件消费者与未来 Agent"] --> SDK["公共 SDK · 查询、组合、基础操作"]
    CATALOG["模块目录 · 端口、参数、时间和调制能力"] --> SDK
    SDK --> CORE["Core · 修订、锁和原子提交"]
    CORE --> IR["SoundGraph · 实际节点、连线和时间事件"]
    DEFS["子图定义 · 端口、参数、版本及依赖"] --> CATALOG
    DEFS --> PLAN
    IR --> PLAN["Validator 与 Execution Plan · 校验、展开、排序"]
    CATALOG --> PLAN
    PLAN --> RENDER["Renderer · 实例、调度和音频"]
    RENDER --> AUDIO["WAV、试听与声学分析"]
```

| 边界 | 职责 |
| --- | --- |
| 模块和插件目录 | 描述精确版本、输入输出、时序、控制与后端能力。可执行声明由实际注册及渲染用例复验。 |
| 公共声音编写层 | 通过图、修订与拓扑查询结构。产生可查看、可编辑的操作。共享给人、脚本、插件与 Agent。 |
| SoundGraph 和编译 | 平台无关的执行结构，校验模块、端口、事件、资源依赖及子图，生成只读计划。 |
| 工程封装及运行实例 | 封装持有布局、名称和资源，实例持有时钟、参数、随机状态及后端资源。两者的版本和生命周期分别维护。 |
| Agent 与评价 | Agent 持有意图、规划与任务预算，分析器消费实际音频。M3 在 M2-R 验收后试验通用调用，M4 复用该能力。 |

M5 以真实提交、产物和 Agent 事件驱动界面。M6 使用平台无关模块、作为可保存声音程序的资产、实例及公开参数。事件动画、模型名称和 Web Audio 实例对象由相应宿主持有。 [Core SDK](contracts/core-sdk.md) · [SoundGraph](contracts/soundgraph.md) · [Agent 事件](contracts/agent-sdk-specification.md)

## 系统边界

沿用 Monorepo 和模块化单体。浏览器现有入口组装 Core、SDK 和 Web Audio 渲染器。Agent 与评价服务以后可以部署在同一后端，通过公开接口交换任务、工程补丁和音频产物。研发期 CLAP 已有独立浏览器入口和本地命令。 [架构决策](adr/0001-contract-first-modular-monolith.md)

SoundGraph 保存模块实例及版本、端口连接、声层、时序事件、参数包络和种子。升级提议把 SoundGraph 定为共同的声音程序表示。编辑器封装持有布局，编译器生成只读的执行计划，ANAE Runtime 的实例持有运行状态。以下是目标调用关系。 [SoundGraph 规范](contracts/soundgraph.md) · [ADR 0004 草案](adr/0004-soundgraph-ir-and-execution.md)

```mermaid
flowchart LR
    Studio[ANAE Studio] --> SDK
    Agent[ANAE Agent] --> SDK
    Agent --> Intelligence[音频评价与参数优化]
    SDK --> Core[ANAE Core]
    Core --> Graph[SoundGraph 快照]
    Graph --> Compiler[验证与编译]
    Registry[模块和子图定义] --> Compiler
    Registry --> SDK
    Compiler --> Plan[只读执行计划]
    Plan --> Runtime[ANAE Runtime 实例]
    Runtime --> Backend[Web Audio 等后端]
    Backend --> Output[试听和音频产物]
    Output --> Intelligence
```

图示包含调用关系和数据流。下面的依赖表用于判断可导入的模块。跨模块使用公开导出和公共 DTO，测试通过公开接口验证产品行为。

## 模块与维护责任

| 计划路径 | 负责人 | 职责与允许依赖 |
| --- | --- | --- |
| `packages/contracts` | A，B 评审 | 中立 TS 类型和接口，JSON Schema 草案存于 `docs/contracts`。独立于业务包。 |
| `packages/soundgraph` | A | 当前负责节点和连接的语义校验，依赖 contracts。拟在此加入与宿主无关的迁移与执行计划。 |
| `packages/anae-core` | A | 持有工程快照、校验和提交命令。依赖 contracts 与 soundgraph，接收模块定义。 |
| `packages/sdk` | A | 编辑器与未来 Agent 共用的入口。当前接受 Core 和 Renderer，在匹配修订后分发渲染请求。 |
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

早期 Engine Lab 已退役。引擎测试直接调用公共包，CLAP 实验从 `benchmarks/clap/index.html` 使用同一个渲染器。

## Runtime 替换与事件可视化

Agent 的长期任务编排、框架依赖和复评条件见 [ADR 0006 提案](adr/0006-agent-task-orchestration.md)。

当前工作台的规划与建图请求、声层如何落实、深度思考和供应商的接入顺序见 [Agent 编排、深度思考与模型供应商](development/agent-orchestration-and-providers.md)。

### 多模态声音设计

Agent SDK 提交文本和带角色的媒体引用。后端在任务上下文中验证资源、授权和所选 Provider 的输入能力。视觉和参考音频分析产出声源、接触材质和空间传播的设计依据。编排器将计划转成受限 SDK 工具建议，Studio 在基线工程副本中试听与渲染。用户确认后才写入正式工程。图片或视频的分析结果随任务与候选流转。确认用于播放的参考音频由编辑器按工程素材保存。 [Agent Specification](contracts/agent-specification.md) · [Agent SDK Specification](contracts/agent-sdk-specification.md)

多条件变体可共享声源、时间轴和锁定声层，每个候选将变化限定到相关材质或空间处理链。先用已经注册的 DSP 交付可编辑图。可复用子图和外部 Runtime 按各自的格式及能力验收。空间建议标为视觉推断，DSP 指标以实际音频为依据。

现有公共契约中的 `Runtime` 是设计工作台的组装接口，提供 `AudioEngine`、`AgentRuntime` 和按游标读取的 `ExecutionEventSource`。未来 ANAE Runtime 是声音程序执行系统，两者的接口在评审时分别命名。Studio 可在应用入口注入 Mock 或真实实现，并以同一方式读图、改图、订阅事件。Mock 从明确标记的示例重放，真实任务只发布实际执行事件。

每条任务流统一分配递增序号。Studio 用 `graph.committed` 更新已提交的图，工具事件、渲染进度和决策摘要驱动相应视图。屏幕边缘光环依据任务生命周期变化，自动建点、连线和参数动画依据已提交补丁展示。模型内部思维链不属于协议。遇到重复或缺失序号时，客户端按契约去重、重放或重新读取工程。[契约与替换规则](contracts/README.md)

## 插件和 DAW 适配

首版信任显式注册的本地插件。清单声明 ID 和版本、插件 API 版本、类别、端口及参数、后端以及实时/离线能力。规划类别为 Generator、Effect、Modulator、Analyzer、Recipe 和 Adapter。第一条集成路径用一个官方模块完成发现、注册、改参和真实渲染。其他类别按用例扩展。安装插件与由 Agent 选择已注册模块是不同权限。

专业音频软件的长期候选是加载 ANAE SoundAsset 的 VST3 Runtime Plugin，另保留 WAV 分轨和参数导出方向。FLP 是独立适配实验。游戏宿主也按 SoundAsset 与执行边界集成，游戏运行期间由确定性 DSP 发声。后续每个宿主分别验证音频线程、缓冲区、采样率、参数平滑和多实例隔离。 [Plugin SDK 规范](contracts/plugin-sdk.md) · [历史插件与适配决策](adr/0002-plugins-domains-and-adapters.md)
