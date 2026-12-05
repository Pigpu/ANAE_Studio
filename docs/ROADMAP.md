# 开发路线（按验收推进，不按日期承诺）

ANAE 从游戏音效和程序化游戏音频起步。开发从基础 DSP 和 SoundGraph 语言规则开始，再以复合模块和声音资产充实可复用的社区库。 [架构指导思想](ARCHITECTURE.md#架构指导思想)

## 当前开发顺序

ANAE 音频编辑器已能自由摆放节点、接线、调参并试听。当前实际进度以 [STATUS](STATUS.md) 为准。每一步的负责人与前置验收见[编号任务索引](development/tasks/README.md)。

项目负责人可先读[升级说明](development/soundgraph-upgrade-overview.md)，了解这次升级会带来的操作变化、实施顺序和旧工程的验收办法。

普通编辑器的真实文本 Agent 已跑通草稿、试听、应用、撤销和导出。打铁和护盾的配方选择与局部追问已复验。下一轮先显示建图前的声音设计计划，再逐层制作并显示画布草稿，最后用实际音频验收洗衣机和没有现成配方的机械声。材质图引导编辑按媒体评审结果接续。 [当前任务表](development/tasks/README.md#当前顺序)

声音变体试用和手动编辑器技术验收通过。正式工程格式、听感和 Agent 主开发的放行留在各自的评审点。 [后续编辑器任务](development/tasks/README.md#后续编辑器任务)

1. 审计现有 Core 和 Web Audio。评审 SoundGraph 兼容升级，保留可运行的编辑器和旧工程。 [审计与升级提案](development/soundgraph-upgrade.md)
2. 按评审结果补齐兼容读取、编译、子图与公开参数。在现有渲染后端验收两个运行实例及旧工程兼容。
3. 稳定 Core 和公共 SDK。在 [M2-31](development/tasks/m2-31-manual-prototype-acceptance.md) 验收手动制作、试听、导出和重开。共同契约支持可独立复跑的 Mock 示例。
4. M4 在同一编辑器交付 Agent 的真实改图、任务 SDK、多轮编辑、音频评价、优化与声音程序复用。先验证真实文本服务、正常画布草稿和实际 WAV。各项开工顺序见 [Agent 任务索引](development/tasks/README.md#agent-后续验收)。
5. Developer A 交付通过复验的 Core、Agent、示例与公共接口。M4-13 后 Developer B 接入正式 ANAE Studio。B 可提前基于已评审的契约准备 Mock UI、主题、交互原型及插件示例。
6. 完成游戏音效案例、可复用声音程序库、开源发布与插件接口验证。跨平台 Runtime 和专业宿主按后续产品阶段推进。

## 原型与前端交接

A 在 ANAE 编辑器中复验三条路径。用户可以手动编辑、试听和导出，可以让 Agent 改图并试听结果，也可以在 Advanced 模式下对真实音频评分和搜索参数。手动编辑和 Agent 共用 SoundGraph 与公共 SDK，所以草稿、参数和连线能在同一张画布上检查。

在 [M4-13](development/tasks/m4-13-prototype-handoff.md) 中，A 和 B 确认用于交接的提交、公共契约和示例工程。B 从该基线认领 M3-01，随后两人接入真实运行时。 [公共契约](contracts/README.md) · [Developer A 路线](development/developer-a-roadmap.md) · [Developer B 交接单](development/developer-b-handoff.md)

## 长期产品阶段

| 阶段 | 交付重点 |
| --- | --- |
| 1. 声音设计 | ANAE Core、ANAE Agent 和 ANAE Studio。实际渲染、评价与人工试听通过后，发布高质量游戏音效案例与开放声音程序库。 |
| 2. 游戏运行时 | ANAE Runtime SDK、ANAE for Godot、ANAE for Unity。宿主可加载参数化 SoundAsset，经公开参数驱动多实例程序化音频。 |
| 3. 专业音频 | 优先验证 ANAE VST3 Plugin 作为运行时。验证宿主自动化、采样率与缓冲区、MIDI、复音和音色设计。FL Studio 等 DAW 保留 WAV 分轨和独立 FLP 适配探索。 |
| 4. 生态 | 扩展插件生态、社区声音程序库、领域包、更多后端和专业应用。 |

## 大型工作台前的技术验证

按小阶段验收 CLAP 相似度、可调激光合成、有限预算搜索，以及随机初始化、LLM 初始化、LLM 初始化后优化三组结果。导出 WAV、参数、指标和搜索记录并完成人工试听。这些验证为整体原型的评价链路提供输入。验证细节见[技术可行性报告](research/technical-feasibility.md)。

## M0 — 第一个真实声音
M0-01 在 Vue 3 + Vite + TypeScript 实验页用原生 Web Audio 播放和停止声音。M0-02 让用户通过 SDK 保存一次合法的 SoundGraph 修改，再听到新版本。离线导出和模型评分在 M1 验证。

## M1 — 声音设计原型
M1-01 导出真实 WAV。M1-02 衡量 CLAP 对短扫频是否有可复现的评分信号。M1-03 完成参数化激光声，M1-04 验证搜索，M1-05 对比三种初始化方案并交付试听材料。后续用少量机械音、电子音色和交互提示验证原语。明确合成和授权素材的使用，人工试听确认原型可继续优化。

## M2 — 核心 SDK
设计有版本的 SoundGraph JSON、模块描述与注册表、端口连接、DAG 拓扑排序、共享编译器、宏参数和带种子的变体。提供人和 Agent 共用的图编辑操作及校验。验收时注册一个金属共振模块，通过通用查询读到描述和参数范围，将它接入工程并在浏览器中渲染。检查无效连接、越界参数、锁定范围、峰值、时长和固定种子重渲染。

## M3 — Studio 工作台
专业音频工作台提供可视化节点编辑、参数面板、波形/频谱、试听、撤销/重做、JSON/WAV 导出和变体生成。验收时纯手工完成并保存一个声音工程，再重新打开检查连线、参数和试听结果。

## M4 — Agent 模式
SoundGraph 升级和 Core 稳定性验收后，先通过 FastAPI、Pydantic 和受限工具调用验证生成和增量编辑。Qwen Omni 是默认候选模型。Provider 抽象用于接入 DeepSeek 和其他模型，各自声明可接受的输入。API 密钥由后端管理。Agent 通过 `list_modules`、`describe_module` 发现原生模块和子图，用通用操作修改 SoundGraph。验证一句话生成可试听工程、局部锁定、后续编辑、修订差异、取消与超时。用实际音频、DSP 测量和可选 CLAP 评价候选，用 Optimizer 完成受限的参数搜索。

验收时对同一条指令切换「自动提交」。开启时，Agent 完成试听和修订后提交工程新版本。关闭时，画布上仍有实际草稿与可播放结果，用户点击「应用」后才生成新版本。测试取消、校验失败以及提交时工程版本已改变的情况。

### Advanced 模式与音频评价
在 Agent 模式上，将前置验证过的 CLAP 和 Optimizer 接入共享浏览器渲染流程，评测计算支持可选 GPU 加速。通过任务 ID 回传试听音频，在允许的参数范围内进行受限次数的反馈修改，保留候选与版本。用 DSP 指标和人工听评检验改动。验收时检查锁定声层的工程差异和独立渲染，再用未参与调参的音效提示、客观指标和随机顺序盲听比较模板、Agent 和 Advanced。没有证明反馈有益时如实记录。

### 多模态输入与声音变体

1. 以已验证的真实文本流程为基线。评审媒体与工具接口后，用 Qwen Omni 实测文字、图片、参考音频的组合输入及工具调用。复用现有模型和 DSP。
2. 在文本生成具备可用基线后接入图片生成及单一材质的局部修改。再用同一段脚步和四种地面图生成可编辑变体，每个候选都能试听、调参和导出。
3. 在同一声源和材质上比较两种空间图片引导的混响、早期反射和滤波，保留实际 WAV 与设计来源。视频输入在图片和音频链路通过后，另验关键帧、动作时序及处理预算。

[Agent Specification](contracts/agent-specification.md) · [Agent SDK Specification](contracts/agent-sdk-specification.md) · [实施顺序](development/tasks/README.md#多模态声音设计)

### 声音程序复用与 Agent 发布准备

让 Agent 从已试听的工程封装子图，再在新工程发现和调用它。用户库保存可独立重开的声音资产和有种子的变体。第三方用公开 SDK 和示例跑通离线演示与真实任务后，Agent 交付材料进入项目发布评审。 [任务与验收](development/tasks/README.md#agent-sdk声音程序复用与交付)

## M6 — 开源发布
发布范围包括英文 README、Quickstart、示例工程、SDK 文档、插件教程、CI、开源许可和素材来源。用实际游戏声音验证 Domain Pack 和可复用子图库。正式发布前确认代码及资产许可。WAV 分轨和 FL Studio 探索按自身验收推进。
