# SoundGraph 架构审计与升级提案

2026-12-02 · 待人工评审。审计基线为 `feat/m2-editor-checkpoints` 的 `f77825920f6f1f5546c84781dbcd7bc15f226722`。本地发布克隆的 HEAD 和跟踪引用相同，只有未跟踪的 `work/` 验收产物。原项目目录有本地规则和 CLAP 研究改动，审计与文档工作使用发布克隆。

## A. 当前实现

表中「已实现」指仓库里有可用入口。「部分实现」包括能力只在某个宿主可用、只支持部分语义或已知有缺口。「未实现」指当前受版本控制的源码没有相应实现。「未确认」指证据不足以判断某项行为。

| 模块 | 状态与实际职责 | 依据 |
| --- | --- | --- |
| 公共契约 | 已实现 0.1.0 和 0.2.0 的 JSON Schema、TypeScript 类型与样例。运行时调用、事件和 DAW 适配有类型定义，其中多项服务尚未实现。 | [类型](../../packages/contracts/src/index.ts) · [公共契约](../contracts/README.md) |
| SoundGraph 与 ANAE Core | 已实现图语义校验、单图快照、0.1.0 内存迁移、按修订提交原子命令、相同命令重试和最近一条提交事件。节点锁已有宿主授权。声层锁实现仍有授权和批次校验缺口。Core 依赖公共类型与图校验。 | [图校验](../../packages/soundgraph/src/index.ts) · [Core](../../packages/anae-core/src/index.ts) · [声层锁](tasks/m2-25b-layer-lock-authorization.md) |
| SDK 与 Web Audio | SDK 已实现单图读写、模块发现、试听和离线渲染的子集。它用 Core 校验请求的工程修订，并把当前快照交给注入的渲染器。Web Audio 渲染器只依赖公共类型，支持实时试听和离线 PCM16 WAV。其私有编译入口还会校验具体 DSP 能力。 | [SDK](../../packages/sdk/src/index.ts) · [Web Audio](../../packages/renderer-webaudio/src/index.ts) · [WAV](../../packages/renderer-webaudio/src/wav.ts) |
| ANAE 编辑器原型 | 已实现添加节点、连线、调参、时间线、历史、WAV／MP3 导出、监测和便携工程。声层分组、独奏和整体 WAV 已验证，独奏上下文管理待修。应用入口负责注册模块、绑定素材并组装 Core、SDK 和渲染器。 | [编辑器](../../apps/anae-editor/src/App.vue) · [引擎组装](../../apps/anae-editor/src/engine.ts) · [独奏生命周期](tasks/m2-25c-solo-preview-context-lifecycle.md) |
| 插件 | 部分实现。可信本地注册表按模块 ID 和版本查找模块，校验本宿主的后端和实时／离线能力。正弦等内建节点由编辑器提供定义，Web Audio 通过内建分支实现。三种补充波形经本地插件注册，当前渲染扩展在编辑器只跑通振荡器工厂。 | [注册表](../../packages/plugin-sdk/src/index.ts) · [波形插件](../../apps/anae-editor/src/oscillator-plugin.ts) · [发现测试](../../tests/engine-lab/module-discovery.test.ts) |
| 研究与下游 | 独立 CLAP 激光渲染、相似度评分和有限预算搜索已具备可复现入口。编辑器有输出监测。统一的评价服务、Agent、Mock Runtime、正式 Studio、游戏 Runtime、DAW 插件和社区发布设施未实现。跨音频后端的一致性和专业宿主实时表现未确认。 | [CLAP 实验](../../benchmarks/clap/README.md) · [研究记录](../research/technical-feasibility.md) · [项目状态](../STATUS.md) |

编辑器可用的模块共 25 个，模块版本均为 `0.1.0`。包络存在于参数自动化系统，输出卡片对应工程输出端点。

| 用途 | 当前模块 |
| --- | --- |
| 声源与素材 | `anae.sine`、`anae.fm`、`anae.triangle`、`anae.square`、`anae.sawtooth`、`anae.white-noise`、`anae.pink-noise`、`anae.sample-player` |
| 滤波与均衡 | `anae.lowpass`、`anae.highpass`、`anae.bandpass`、`anae.notch`、`anae.parametric-eq` |
| 效果与动态 | `anae.distortion`、`anae.saturation`、`anae.delay`、`anae.reverb`、`anae.modal-resonator`、`anae.compressor`、`anae.limiter` |
| 电平、调制和路由 | `anae.gain`、`anae.lfo`、`anae.gate`、`anae.pan`、`anae.mixer` |

模块定义提供分开的输入和输出列表，以及带单位、上下限、默认值和可自动化标记的数值参数。图实例保存实际参数和可选包络。校验允许省略参数，实际补默认值的行为因节点而异。例如 Mixer 在渲染器里补默认两路，缺少振荡器频率会在渲染时失败。工程时间线中的 `trigger` 已用于 Gate 的开关。同刻事件保持工程顺序。参数包络首点前使用基值，之后按线性曲线调度。LFO 虽使用 Web Audio 音频节点对增益做调制，但合同只把连线声明为 `control`，尚无通用调制速率规则。固定种子噪声与混响的随机序列还使用节点 ID，迁移旧节点时要保留 ID。 [模块定义](../../apps/anae-editor/src/engine.ts) · [编译与调度](../../packages/renderer-webaudio/src/index.ts)

实际渲染路径为 `编辑器 → SDK → 经 Core 校验的快照 → buildExecutionPlan → 只读计划快照 → Web Audio 私有 Signal → 调度节点 → 扬声器或 WAV`。默认编辑器先用计划顺序准备输出所需的信号，并跳过未连到输出的节点；旧路径仍可从输出回溯，供对照和 `?render=legacy` 回退。两条路径共用 `compileNode`、`buildSignal` 和 `scheduleSignal`。私有 Signal 含工厂函数或已解码的样本等后端数据。时长接口独立分析自然结束或持续信号。当前渲染请求接受 0.08–2 秒，离线 WAV 支持 44.1／48 kHz 和单／双声道。界面离线导出时按自己的时长策略生成请求。试听受保护增益限制并须用户点击。浏览器的实际试听采样率来自 `AudioContext`。 [渲染器](../../packages/renderer-webaudio/src/index.ts) · [执行计划](../../packages/soundgraph/src/execution-plan.ts) · [导出入口](../../apps/anae-editor/src/audio-export.ts)

已实现的 SDK 方法为 `readGraph`、`listModules`、`describeModule`、`apply`、`startPreview`、`render`，另提供 `lastCommit`。完整 `AudioEngine.createGraph`、`AgentRuntime`、`ExecutionEventSource` 和 `DawAdapter` 在当前契约中有定义。编辑器创建工程时组装新的 Core 实例，事件流服务和 DAW 适配器待实现。 [公共类型](../../packages/contracts/src/index.ts) · [SDK 实现](../../packages/sdk/src/index.ts)

### 实测基线

| 本轮执行 | 结果 |
| --- | --- |
| `npm.cmd test` | 235 项通过，覆盖图和命令、渲染调度、插件注册、项目读写、编辑历史和界面逻辑等。 |
| `python -m unittest discover -s tests/contracts -p 'test_*.py'` | 10 项通过，覆盖两版 Schema、示例和事件。 |
| `python -m unittest discover -s benchmarks/clap -p 'test_*.py'` | 11 项通过。 |
| `.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json` | 通过。 |
| `npm.cmd run build`、`npm.cmd run build:clap` | 均通过，输出到临时目录。 |

Node 24.18.0，npm 11.16.0，Python 3.12.7。GitHub 工作流当前跑 Schema 示例和契约类型检查。浏览器 WAV、音高、锁与资源生命周期的结论引用该检查点已有独立复验。本轮重跑了表中命令。 [CI 配置](../../.github/workflows/contract-checks.yml) · [检查点复验](../PROGRESS.md#2026-12-02--m2-24bm2-34b-与-m2-25-集中复验)

## B. 差距与影响

| 能力 | 当前能力与缺口 | 升级取舍与影响 |
| --- | --- | --- |
| 基础图与元数据 | ID、模块版本、参数、输出、图修订和种子已存。布局、节点名和素材身份在编辑器封装中。公共图没有通用资源引用、资产元数据或子图依赖。 | 保留现有节点和边。新增资产描述及资源解析由公共边界承接。旧文件读取、资产发布和后端解码各自有验证责任。 |
| 类型化信号 | 三种端口分大类。按方向、同类和单输入来源验证，缺显式声道布局、单位及更新速率。Mixer 的实例端口和整数约束滞后到渲染。 | 先封装现有能力和限制，落实 M2-26。公开新端口描述采用独立版本。旧模块保持原声道和采样行为，后端拒绝超出能力的功能。 |
| Sound Subgraph | 无。声层是组织和锁定边界。独奏在编辑器派生临时图。 | 增加数据式、可发现的模块定义和展开器。维持原子图编辑、版本固定和宿主权限。复杂编辑 UI、深层嵌套及自动发布推迟。 |
| Exposed Parameters | 节点数值参数和包络可用，项目宏 M2-27 未实现。 | 把项目宏和子图公开参数定义在同一机制上。先支持静态线性映射、上限校验及原子设置。非线性、平滑和热更新另验。 |
| 时间、事件与调制 | 线性包络、LFO、Gate、双算子 FM、自然结束分析和固定种子可用。契约中的时间线 `parameter.set` 会被校验器拒绝。没有 ADSR 节点、通用 AM、事件传播、循环和实时长寿命实例。 | 时间线和旧 LFO 路径先保留。执行计划不内置固定时长。完整调制、循环和实时触发在有后端用例时排入后续工作。 |
| SoundAsset 与 SoundInstance | 工程快照、一次试听句柄和离线调用已分开。没有可复用资产标识和通用实例 API。反复独奏会创建多个运行中的 AudioContext。 | 先解决 M2-25c。只读资产和计划可共享。声音实例自行管理参数、种子、调度和 DSP 状态。两实例隔离是升级验收门槛。 |
| 校验、编译与后端 | 公共校验拒绝有环图，后端编译检查实际可执行性。数据式执行计划和 Web Audio 适配已接入编辑器默认路径；跨后端能力协商缺失。 | 继续复用现有 DSP，补充公开反馈边和延迟、初始化语义的评审。 |
| 模块描述、插件及声音库 | 参数可供验证和发现，描述偏数值。暂无丰富语义、版本化子图库、可信第三方安装或发布流程。 | 支持模块注册快照、结构化附加说明和复合模块发现。官方内容逐例验证，原生插件和数据子图分别走已有权限边界。 |
| Agent、Studio 与 Runtime | Agent 和设计工作台的 Runtime 组合契约已定义，真实 Agent 和 Mock 均待实现。浏览器当前承担试听和产物输出。 | 升级与稳定性验收后进入 Agent。B 可在批准的公共契约上并行准备 Mock、主题、交互和插件示例。发布宿主延后验证。 |

兼容性优先保护三类用户数据。已保存工程须维持布局、音色、锁和素材身份。SDK 调用方须能读到已知版本和稳定错误。Developer B 需要一份可离线复跑的交接样例，以及能分别运行的真实与 Mock 接入。 [旧工程格式](soundgraph-file.md) · [交接单](developer-b-handoff.md)

## C. 最小实施设计

架构以 ANAE 的编程模型为准。基础 DSP 提供指令，SoundGraph 提供语言规则，Core 和 Runtime 承接执行。新的子图和声音库内容先作为可验证的程序数据接入。Studio 和 Agent 使用同一套语言与 SDK。

保留现有图事务与 Web Audio DSP。将模块解析、子图展开和可执行性检查放到一个数据式编译步骤，生成只读计划。每次播放或渲染创建独立声音实例。编辑器继续使用 SDK 提交修改，并在应用入口注入 Web Audio 适配器。 [SoundGraph 规范草案](../contracts/soundgraph.md) · [Plugin SDK 规范](../contracts/plugin-sdk.md) · [ADR 0004](../adr/0004-soundgraph-ir-and-execution.md)

第一条用例是由基础节点组成的短促能量脉冲。用正弦和独立的衰减增益完成可渲染图。子图公开 `pitchHz` 和 `intensity`，分别改变振荡器频率和包络前的增益。宿主项目复用该子图，分别实例化 440 Hz 和 660 Hz。在两个实例并存时只改变 A 的初始参数或停止 A，再核对 B 的 WAV。第一版可通过数据样例和 SDK 完成封装。编辑器仍须能打开、试听和导出例子。录制或人工试听声音质量一并登记。

## D. 兼容迁移

1. 将 0.1.0 和 0.2.0 图、封装 1／2、模块版本、种子、单／双声道、时间线、参数曲线和素材锁存成固定回归输入。测试中用受控素材与确定性信号记录 WAV。当前编辑器的合成和导出路径作为对照。
2. 读取旧封装时先按原版本校验，再生成内存中的规范图。保留节点 ID、修订、时间线同刻顺序、参数、布局和名称。旧版素材以 `sampleBindings` 的身份为准，缺失则保留缺失状态。旧版环境生成的 `local-…` 指纹须凭实际原始字节重新校验再转为可移植标识。
3. 保留旧读取和原有写入路径。新文件只有启用旧版无法表示的特性时才写新格式。迁移生成新文件或明确另存，原件保留。旧客户端遇到新版本报告不支持，降级导出只用于能够无损表达的工程。
4. 同一变更提交 Schema、TS 类型、样例、SDK／Mock 契约检查和迁移说明。旧插件 v0.1.0 通过适配器保留其模块版本和 Web Audio 行为。仅在已有消费者实际需要时迁移公开的命令或事件格式。
5. 分阶段保留可运行入口和已复验的 Git 检查点。开发在独立分支或已确认的 worktree 进行。回退从旧入口或旧文件重开，遇到新格式则使用兼容版读取器。不得覆盖其他开发者未提交的文件。

## E. 实施顺序与退出条件

以下范围待评审后分别写入 Programmer 的任务卡。每段独立验证并提交，每次都保持旧编辑器可启动。

| 阶段 | 文件范围与接口影响 | 风险、验收及恢复 |
| --- | --- | --- |
| 1. 固定旧行为和修复关口 | `tests/` 与旧版样例。按 M2-25b、M2-25c 和 M2-26 的单独任务修权限、生命周期与 Mixer 发现。已有 API 改动逐项评审。 | CI 和本地全套回归保留。真实浏览器复验素材重开、两声道、效果尾音及故障清理。非法锁批次拒绝，端口与实际渲染一致。回退到存档分支。 |
| 2. 兼容读取与校验 | `packages/contracts`、`packages/soundgraph`、旧工程读取器及测试。仅新增经过评审的新 Schema／转换器。旧 SDK 入口沿用现状。 | 旧格式 0.1.0／0.2.0 和封装 1／2 覆盖。校验缺依赖、坏素材、未知版本、窄范围参数和回路。迁移前后同浏览器对照 WAV。保持原写入器可用。 |
| 3. 执行计划与后端适配 | `packages/soundgraph` 的编译入口、`packages/renderer-webaudio` 中的适配、`packages/sdk` 组装。候选计划先作为进程内边界。 | 检查旧节点的默认值、声道转换、LFO、包络、共享信号和稳定种子。并排渲染旧路径与适配路径。同一配置下确定性样本字节一致，浏览器差异按记录的容差和人工试听判断。可切回旧适配路径。 |
| 4. 子图、公开参数和资产实例 | 公共契约、注册查询、编译展开、最小 Web Audio 实例、编辑器操作入口及样例。M2-27 共用这套参数定义。 | 运行下一节十项验收。非法映射、实例间状态污染、素材路径别名和递归依赖必须失败。旧工程继续用旧写入器，新工程保留原始文件和迁移输出。 |
| 5. SDK 稳定性与交接 | 公共文档、样例、契约测试、Mock 行为夹具和 CI。接 A／B 模块的真实运行前，过共同接口评审。 | SDK、编辑器和 Mock 使用同一份示例。验收修订冲突、允许修改范围、取消、可恢复事件及实际声音。发现问题回退对应改动，使用已验证的接口版本。 |

每个实施阶段复跑本页的基线命令。阶段 2 追加测试原始版本及迁移后文件。阶段 3 追加真实浏览器前后渲染对照。阶段 4 追加子图、参数映射及实例生命周期测试。阶段 5 追加同一公共 SDK 用例在真实适配器和 Mock 上的行为对照。每轮 Programmer 记录命令和音频，Tech Leader 独立复验，人工确认后再进入下一阶段。

### 十项验收的当前状态

| 项目 | 状态 | 验证 |
| --- | --- | --- |
| 1. 构建有效的基础 DSP 图 | 已验证 | M2-31 两层手动工程、SDK／Core 测试。 |
| 2. 实际渲染 | 已验证 | M2-31 `3f5aa9dd…`、M2-49 48 kHz 双声道 WAV。 |
| 3. 封装复合子图 | 已验证（试用） | M2-50 从选区导出 `anae.subgraph.user-custom@0.1.0`。 |
| 4. 两个公开参数 | 已验证（试用） | M2-50 `frequency`／`ratio`；M2-27 `pitchHz`／`intensity`。 |
| 5. 在另一个图复用 | 已验证（试用） | M2-50 第二工程导入并放两份实例。 |
| 6. 参数真实改变声音 | 已验证 | A 左声道变化、B 右声道逐样本一致；主观听感另验。 |
| 7. 两实例状态隔离 | 已验证 | M2-42 交错／停止一路，M2-46 双实例 WAV。 |
| 8. 保存重开保持语义 | 已验证（隔离 v4／试用） | M2-49 两子图加顶层采样；M2-50 自定义子图重开。 |
| 9. 旧工程可用 | 已验证 | M2-49 v1／v2／v3 重开并对照 WAV；子图内采样已拒绝。 |
| 10. 测试通过 | 已验证 | 326 项 TypeScript、11 项契约、11 项 CLAP、构建；见 [交接](core-sdk-handoff.md)。 |

## F. 文档与评审

README、产品定位、架构图、路线图和状态记录用 ANAE 命名。现有规范仍用于当前版本，SoundGraph 和 Plugin SDK 文档记录现状与提案之间的差异。历史任务与已接受 ADR 保留其时间和范围。 [产品定位](../PROJECT.md) · [路线图](../ROADMAP.md) · [当前状态](../STATUS.md)

根目录 `AGENTS.md` 的本地规则本轮沿用原文件。建议下一次维护时将开头产品名称改为 ANAE，增加「SoundGraph 变更先查 0004 与迁移测试」，并明确 Agent、UI、插件和外部 Runtime 通过公共接口工作。保留 Tech Leader／Programmer 流程和 A／B 界线，局部规则继续适用。

人工评审确认四项决定后，再登记第一张实施卡。确认拟议版本边界、首版子图的深度与端口范围、公开参数映射规则、Web Audio 实例所有权。Developer A 提案，Developer B 评审消费方影响。首轮审计的成功条件是有据可查的差距、迁移路线和可复验关口。
