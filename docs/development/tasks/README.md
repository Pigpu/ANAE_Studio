# ANAE 开发任务

## 当前验收组

**M3 前先验收通用子图。** 先做多路音频与控制，再补事件、嵌套和内部采样。模块目录、公共 SDK、普通画布及工程兼容一起纳入 M2-R-06。 [本批任务](plan/m2-r-soundgraph.md#本批任务)

M2-R 第二批已通过独立复验和 Developer A 契约评审。后续在 `soundgraph` 开发，从 M2-R-14 开始。 [复验记录](../m2-r-second-batch-closeout-review.md) · [GitHub 分支](../github-branches.md)

Developer B 从 M5 参与开发，负责 [M5-02 Studio 模拟工作台](plan/m5-studio.md#m5-02--独立工作台与-mock)。

## M1 至 M6 任务表

A 负责引擎和 Agent，Tech Leader 独立验收，B 从 M5 负责正式前端与试用。M2-R 新返修沿用主任务号，第一次加 a，之后按 b、c 递增。已有编号从当前字母继续。点击任务名看执行卡，点击「明细」看原任务和验收记录。

| 任务 | 交付与验收 | 前置 | 分工 | 状态 |
| --- | --- | --- | --- | --- |
| **M1 · ANAE Core** |  |  |  |  |
| [M1-01 声音播放与停止](plan/m1-core.md#m1-01--播放和停止一个声音) · [明细](task-details.md#m1-01) | 能播放纯音和扫频，停播或重播时旧声音退出。 | — | A | 已复验 |
| [M1-02 音频节点注册](plan/m1-core.md#m1-02--注册和发现音频节点) · [明细](task-details.md#m1-02) | 能查到节点版本、端口和参数，并接线发声。 | M1-01 | A | 已复验 |
| [M1-03 工程修改与锁定](plan/m1-core.md#m1-03--编辑事务修订与锁定) · [明细](task-details.md#m1-03) | 合法修改只提交一次，锁定、越界或过期的修改被拒绝。 | M1-02 | A | 已复验 |
| [M1-04 合成、处理与混音](plan/m1-core.md#m1-04--基础合成处理与混音) · [明细](task-details.md#m1-04) | 两路声音可混音，关闭一路后输出正确，固定种子的噪声可复跑。 | M1-02、M1-03 | A | 已复验 |
| [M1-05 试听与 WAV 导出](plan/m1-core.md#m1-05--实时试听与离线-wav) · [明细](task-details.md#m1-05) | 同一工程可试听和导出，核对 WAV 时长、声道和峰值。 | M1-03、M1-04 | A | 已复验 |
| [M1-06 执行通用事件连线](plan/m1-core.md#m1-06-执行通用事件连线) | 普通节点间可生产、转发和消费触发，Gate 输出验证真实调度。 | M1-05，事件契约评审 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| **M2 · SoundGraph IR** |  |  |  |  |
| [M2-01 图版本与兼容读取](plan/m2-soundgraph-ir.md#m2-01--固定图的版本与兼容读取) · [明细](task-details.md#m2-01) | 旧图能打开并渲染，未知版本和损坏文件有明确提示。 | M1-03 | A，Tech Leader 复验 | 0.2.0 已实施 |
| [M2-02 时间线与参数调制](plan/m2-soundgraph-ir.md#m2-02--表达时间线调制与公开参数) · [明细](task-details.md#m2-02) | 事件、包络与公开参数按预期改变实际 WAV。 | M2-01 | A，Tech Leader 复验 | 技术基线已验 |
| [M2-03 声音图编译](plan/m2-soundgraph-ir.md#m2-03--编译声音图并接入默认渲染) · [明细](task-details.md#m2-03) | 默认渲染按执行计划发声，旧工程的 WAV 可对照。 | M1-05、M2-01 | A | 已复验 |
| [M2-04 子图与独立实例](plan/m2-soundgraph-ir.md#m2-04--复用子图与独立实例) · [明细](task-details.md#m2-04) | 同一子图可放两个实例，改一个参数不会串到另一个实例。 | M2-02、M2-03 | A，Tech Leader 复验 | 隔离试用通过 |
| [M2-05 v4 保存与迁移](plan/m2-soundgraph-ir.md#m2-05--正式工程格式与迁移) · [明细](task-details.md#m2-05) | 保留试用与迁移证据，正式接入纳入 M2-R-05。 | M2-04、格式审批 | A，Tech Leader 复验 | 并入 M2-R-05 |
| **M2-R · SoundGraph 架构返修** |  |  |  |  |
| [M2-R-01 固定可复验基线](plan/m2-r-soundgraph.md#m2-r-01-固定可复验基线) | 保留确定性 DSP 图、SDK 重建及 WAV，复现接口缺口。 | M1/M2 基线 | A，Tech Leader 复验 | 首批 7 组通过 |
| [M2-R-02 模块行为目录](plan/m2-r-soundgraph.md#m2-r-02-模块行为目录) | 模块可查持续、瞬态、触发、调制等，声明经实际渲染验证。 | M2-R-01、契约评审 | A，Tech Leader 复验 | 隔离切片通过，接入待评审 |
| [M2-R-02b 验证范围与行为记录返修](plan/m2-r-soundgraph.md#m2-r-02b-验证范围与行为记录返修) | 让目录只使用与查询范围匹配的实测证据。 | M2-R-02 首轮 | Programmer，Tech Leader 验收 | 隔离复验通过 |
| [M2-R-03 时间与控制](plan/m2-r-soundgraph.md#m2-r-03-时间与控制) | 事件、包络、共享控制和时间行为以实际 WAV 复验。 | M2-R-01、02 | A，Tech Leader 复验 | 短脉冲有候选，遗留缺口见 M2-R-03b |
| [M2-R-03b 补丁可应用与规则边界](plan/m2-r-soundgraph.md#m2-r-03b-补丁可应用与规则边界) | 修复失败请求读到上一工程的补值记录，复验候选补丁。 | M2-R-03 补值候选 | Programmer，Tech Leader 验收 | 候选复验通过，接入待评审 |
| [M2-R-03c 补值接入与定时改参语义](plan/m2-r-soundgraph.md#m2-r-03c-补值接入与定时改参语义) | 补值走批准的执行入口，定时改参有一致的诊断和行为。 | M2-R-03b、相关接口批准 | Programmer，Tech Leader 验收 | 候选复验通过 |
| [M2-R-04 结构查询与编程 SDK](plan/m2-r-soundgraph.md#m2-r-04-结构查询与编程-sdk) | 按 ID 和拓扑定位结构，组合展开为可编辑图操作。 | M2-R-02、03 的证据，正式接口批准 | A，Tech Leader 复验 | 查询候选通过，公共接入待评审 |
| [M2-R-04b 查询结果只读](plan/m2-r-soundgraph.md#m2-r-04b-查询结果只读) | 修改查询结果时，作者图和模块目录保持完整。 | M2-R-04 候选 | Programmer，Tech Leader 验收 | 候选复验通过 |
| [M2-R-04c 公共模块目录与结构查询接入](plan/m2-r-soundgraph.md#m2-r-04c-公共模块目录与结构查询接入) | 从公共 SDK 查模块、控制关系，并用公开操作复建参考图。 | M2-R-02b、M2-R-04b、公共接口批准 | Programmer，Tech Leader 验收 | 结构及 WAV 通过，行为目录转 04d |
| [M2-R-04d 行为查询只读与目录接入](plan/m2-r-soundgraph.md#m2-r-04d-行为查询只读与目录接入) | 行为查询保护原目录，内建证据通过正常入口可查。 | M2-R-04c、公共接口评审 | Programmer，Tech Leader 验收 | 候选复验通过，接口待评审 |
| [M2-R-05 子图与工程重开](plan/m2-r-soundgraph.md#m2-r-05-子图与工程重开) | 子图可复用、公开参数可调，两实例和旧工程重开通过。 | M2-R-04 的查询与事务，正式格式审批 | A，Tech Leader 复验 | v3／v4 隔离闭环通过，正式格式待评审 |
| [M2-R-05b v4 交付与迁移回归](plan/m2-r-soundgraph.md#m2-r-05b-v4-交付与迁移回归) | 交付 v4 双实例工程、迁移脚本、重开 WAV 和有损拒绝样例。 | M2-R-05 试用 | Programmer，Tech Leader 复验 | 隔离复验通过 |
| [M2-R-05c v4 正式工程入口](plan/m2-r-soundgraph.md#m2-r-05c-v4-正式工程入口) | 正常编辑器打开、另存和重开 v4，旧工程继续可用。 | M2-R-05b、ADR 0005 普通入口确认 | Programmer，Tech Leader 验收 | 普通入口验收通过 |
| [M2-R-05d v4 素材与绑定往返](plan/m2-r-soundgraph.md#m2-r-05d-v4-素材与绑定往返) | 含素材工程打开能渲染，另存重开保留绑定和声音。 | M2-R-05c、ADR 0005 格式评审 | Programmer，Tech Leader 验收 | 干净会话通过，同一会话转 05e |
| [M2-R-05e v4 素材身份与缓存复用](plan/m2-r-soundgraph.md#m2-r-05e-v4-素材身份与缓存复用) | 连续打开多个工程时，播放和另存使用当前文件的素材。 | M2-R-05d、素材身份评审 | Programmer，Tech Leader 验收 | 串音修复通过，同内容多标识转 05f |
| [M2-R-05f v4 同内容多标识绑定](plan/m2-r-soundgraph.md#m2-r-05f-v4-同内容多标识绑定) | 同一素材的多个声明标识都能解析，冷、热会话一致。 | M2-R-05e、素材身份评审 | Programmer，Tech Leader 验收 | 候选复验通过 |
| [M2-R-07 子图音频输入输出](plan/m2-r-soundgraph.md#m2-r-07-子图音频输入输出) | 统一端口与映射，多路音频可进出子图。 | M2-R-05f、端口设计 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-08 子图外部共享控制](plan/m2-r-soundgraph.md#m2-r-08-子图外部共享控制) | 双向控制、跨实例共享和公开参数联动。 | M2-R-07、03／04 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-09 DSP 模块发现核查](plan/m2-r-soundgraph.md#m2-r-09-dsp-模块发现核查) | 核对所有注册模块、行为证据和缺项，公共查询与清单一致。 | M2-R-02b、04d | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-07a 端口声明与实际执行一致](plan/m2-r-soundgraph.md#m2-r-07a-端口声明与实际执行一致) | 拒绝冲突映射，可选输入空接的实际行为与声明一致。 | M2-R-07 候选 | Programmer，A 评审，Tech Leader 复验 | 已复验，组合用例转 07b |
| [M2-R-08a 公共查询列全控制目标](plan/m2-r-soundgraph.md#m2-r-08a-公共查询列全控制目标) | 从公共查询能找到共享控制所驱动的每个内部目标。 | M2-R-08 候选 | Programmer，A 评审，Tech Leader 复验 | 技术复验与契约评审通过 |
| [M2-R-09a 目录证据区分执行路径](plan/m2-r-soundgraph.md#m2-r-09a-目录证据区分执行路径) | 区分执行路径、能力限制和实测范围，修复交付说明。 | M2-R-09 候选 | Programmer，A 评审，Tech Leader 复验 | 已复验，冲突查询转 09b |
| [M2-R-07b 混音器全部可选输入为空](plan/m2-r-soundgraph.md#m2-r-07b-混音器全部可选输入为空) | 在执行前定位无来源的子图输入，保留单路空槽及内部固定来源。 | M2-R-07a | Programmer，A 评审，Tech Leader 复验 | 技术复验与契约评审通过 |
| [M2-R-09b 渲染器与路径查询冲突](plan/m2-r-soundgraph.md#m2-r-09b-渲染器与路径查询冲突) | 执行路径选择一致才可给出该路径的证据。 | M2-R-09a | Programmer，A 评审，Tech Leader 复验 | 技术复验与契约评审通过 |
| [M2-R-11 子图事件输入输出](plan/m2-r-soundgraph.md#m2-r-11-子图事件输入输出) | 双向事件跨子图连接并驱动真实音频行为。 | M1-06、M2-R-07 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-12 嵌套子图与依赖](plan/m2-r-soundgraph.md#m2-r-12-嵌套子图与依赖) | 多层参数、控制和事件可执行，展开可追溯，循环被拒绝。 | M2-R-07、08、11 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-13 子图内部采样与迁移](plan/m2-r-soundgraph.md#m2-r-13-子图内部采样与迁移) | 素材随依赖跨工程，实例独立播放，迁移可复验。 | M2-R-05f、12，格式评审 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-12a 嵌套深度与目录顺序无关](plan/m2-r-soundgraph.md#m2-r-12a-嵌套深度与目录顺序无关) | 同一超深链不随目录顺序/缓存复用改变结果。 | M2-R-12 | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-13b 采样独立起停与循环](plan/m2-r-soundgraph.md#m2-r-13b-采样独立起停与循环) | 同一 PCM 两实例独立开始/停止/循环/复播。 | M2-R-13a | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-13c 采样依赖与会话一致性](plan/m2-r-soundgraph.md#m2-r-13c-采样依赖与会话一致性) | 缺素材冷/热会话一致，多层素材随工程转移。 | M2-R-13a | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-13d 内嵌素材旧标识重映射](plan/m2-r-soundgraph.md#m2-r-13d-内嵌素材旧标识重映射) | 旧声明标识经文件素材归一后仍可解析与发声。 | M2-R-13c | Programmer，A 评审，Tech Leader 验收 | 技术复验与契约评审通过 |
| [M2-R-13e 文件内别名与内容标识重叠](plan/m2-r-soundgraph.md#m2-r-13e-文件内别名与内容标识重叠) | 两份素材的别名与内容标识重叠时仍可正确发声。 | M2-R-13d | Programmer，Tech Leader 复验 | 技术复验与契约评审通过 |
| [M2-R-14 公共子图 SDK 与能力目录](plan/m2-r-soundgraph.md#m2-r-14-公共子图-sdk-与能力目录) | 公开调用方能发现、创建、修改和重建子图。 | M2-R-07 至 09、11 至 13 | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-14a v4 旧定义形状兼容](plan/m2-r-soundgraph.md#m2-r-14a-v4-旧定义形状兼容) | 公共 v4 读取/写出兼容已批准的 0.1.0–0.3.0 定义。 | M2-R-14 | Programmer，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-14b 嵌套版本保护与撤销后的重放](plan/m2-r-soundgraph.md#m2-r-14b-嵌套版本保护与撤销后的重放) | 精确版本保护覆盖嵌套引用；撤销后的旧请求无法重新写入。 | M2-R-14 | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-14c v4 普通另存保留旧定义格式](plan/m2-r-soundgraph.md#m2-r-14c-v4-普通另存保留旧定义格式) | 默认另存后已发布读者还能重新打开原本支持的工程。 | M2-R-14a | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-10 Studio 普通画布使用子图](plan/m2-r-soundgraph.md#m2-r-10-studio-普通画布使用子图) | 普通画布可编辑内部结构、端口、嵌套和素材，并能试听和重开。 | M2-R-14，素材回归可先做 | Programmer，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-10a 子图内部布局的 v4 往返](plan/m2-r-soundgraph.md#m2-r-10a-子图内部布局的-v4-往返) | 普通画布另存重开后保留内部节点坐标。 | M2-R-10 | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-14d 跨入口的图命令作废](plan/m2-r-soundgraph.md#m2-r-14d-跨入口的图命令作废) | 两个入口撤销后均拒绝旧命令 ID | M2-R-14b | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-14e Studio 普通另存保留未迁移定义格式](plan/m2-r-soundgraph.md#m2-r-14e-studio-普通另存保留未迁移定义格式) | 固定旧读者仍能打开普通另存后的旧工程 | M2-R-14c | Programmer，A 评审，Tech Leader 验收 | 技术复验与第三批契约评审通过 |
| [M2-R-06 独立验收与 M3 交接](plan/m2-r-soundgraph.md#m2-r-06-独立验收与-m3-交接) | 独立复验音频、事件、SDK、普通界面、工程格式和迁移。 | M1-06、M2-R-01 至 05、07 至 14、评审 | Programmer 交付，Tech Leader 验收 | 工程验收通过，待确认交接 |
| **M3 · Text Agent** |  |  |  |  |
| [M3-01 真实文本接口](plan/m3-text-agent.md#m3-01--真实文本接口与模型设置) · [明细](task-details.md#m3-01) | Qwen 和 DeepSeek 可接收文本并生成结果，面板显示来源和用量。 | M1-03、M2-01 | A | 真实请求已验 |
| [M3-02 计划与受限建图](plan/m3-text-agent.md#m3-02--设计计划进入受限建图) · [明细](task-details.md#m3-02) | 先显示计划，再搭可编辑的图。非法参数或接线会被拒绝。 | M3-01 | A | 正常流程已验 |
| [M3-03 草稿试听与应用](plan/m3-text-agent.md#m3-03--草稿渲染和确认应用) · [明细](task-details.md#m3-03) | 草稿可试听和导出，确认后提交一次，撤销可恢复原图。 | M1-05、M3-02 | A | 主流程已验 |
| [M3-04 五秒洗衣机声](plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声) · [明细](task-details.md#m3-04) | 保留原始工程及声音证据，作为通用时间和共享控制的回归。 | 原 M3-02、M3-03 | A，项目负责人听评 | 案例优化暂停 |
| [M3-05 陌生声音复验](plan/m3-text-agent.md#m3-05--验证质量能推广到陌生声音) · [明细](task-details.md#m3-05) | 保留普通入口的打印机与其他机械声结果。 | 新测试见 M3-12 | A | 历史试验 |
| [M3-06 局部修改与保护](plan/m3-text-agent.md#m3-06--多轮局部修改与保护) · [明细](task-details.md#m3-06) | 保留单个案例的差异、时长和撤销证据。 | 新实现见 M3-11 | A | 单个案例已验 |
| [M3-07 声音评价与优化](plan/m3-text-agent.md#m3-07--实际音频评价与有限优化) · [明细](task-details.md#m3-07) | 保存离线评价、候选、搜索和盲听基线。 | 新实现见 M3-10 | A | 已有离线实验 |
| [M3-08 公共工具接入与默认路径](plan/m3-text-agent.md#m3-08-公共工具接入与默认路径) | 基础编程与组合工具可复建完整图，普通入口不依赖案例配方。 | M2-R-06 | A，Tech Leader 复验 | 冻结至 M2-R 验收 |
| [M3-09 交互方式和设计规格](plan/m3-text-agent.md#m3-09-交互方式和设计规格) | 先比较 M2-R 前后建图难度，再对照完整结构化图、批量操作与交互工具。 | M3-08 | A | 待前置 |
| [M3-10 音频验证与有限修正](plan/m3-text-agent.md#m3-10-音频验证与有限修正) | 图、声学、语义分别评价，支持有限结构修正和数值搜索。 | M3-09 | A，Tech Leader 复验 | 待前置 |
| [M3-11 多轮编辑与保留约束](plan/m3-text-agent.md#m3-11-多轮编辑与保留约束) | 稳定 ID 定位修改，保护锁、版本与用户保留的内容。 | M3-09 | A，Tech Leader 试用 | 待前置 |
| [M3-12 通用声音性能基线](plan/m3-text-agent.md#m3-12-通用声音性能基线) | 多类任务及独立保留组，按相同预算和环境比较模型。 | M3-09 至 11 | A，Tech Leader 复验 | 待前置 |
| [M3-13 独立验收与 M4 交接](plan/m3-text-agent.md#m3-13-独立验收与-m4-交接) | 实际音频、局部修改、泛化、听评与事件稳定性通过。 | M3-08 至 12 | Tech Leader、项目负责人 | 待前置 |
| **M4 · Multimodal Agent** |  |  |  |  |
| [M4-01 媒体接口试验](plan/m4-multimodal-agent.md#m4-01--核对媒体契约和供应商能力) · [明细](task-details.md#m4-01) | 实测图片、音频和组合输入，验证超限、取消及文本回归。 | M3-13、接口评审、真实 API 授权 | A，Tech Leader 复核 | 已有离线试验 |
| [M4-02 图像引导建图](plan/m4-multimodal-agent.md#m4-02--图片引导生成和局部改图) · [明细](task-details.md#m4-02) | 用物体图做声音、用材质图改一层，工程均可试听和重开。 | M4-01、M3-13 | A，Tech Leader 复验 | 待开工 |
| [M4-03 参考音频引导](plan/m4-multimodal-agent.md#m4-03--参考音频引导声音设计) · [明细](task-details.md#m4-03) | 从参考音频提取节奏或动态，生成可编辑的图，与原音对照。 | M4-01、M3-13 | A | 待开工 |
| [M4-04 组合输入与材质变体](plan/m4-multimodal-agent.md#m4-04--组合输入与材质变体) · [明细](task-details.md#m4-04) | 用同一段脚步配不同地面图，听得出材质变化并保留原节奏。 | M4-02、M4-03 | A，Tech Leader 复验 | 待开工 |
| [M4-05 视频验证](plan/m4-multimodal-agent.md#m4-05--视频输入可行性) | 用短片核对关键动作与发声时刻，记录支持的输入与限制。 | M4-04 | A | 待验证 |
| **M5 · Studio 与前端** |  |  |  |  |
| [M5-01 用户入口与上手页](plan/m5-studio.md#m5-01--用户入口和快速上手页面) · [明细](task-details.md#m5-01) | 第一次打开的人能找到样例、播放声音并进入编辑。 | 可并行 | B | 正式页面待做 |
| [M5-02 Studio 模拟工作台](plan/m5-studio.md#m5-02--独立工作台与-mock) · [明细](task-details.md#m5-02) | 无模型密钥也能改参并重放成功、冲突和取消的事件。 | 已批准的运行时契约 | B | **可并行** |
| [M5-03 真实引擎与画布](plan/m5-studio.md#m5-03--接入真实引擎与节点画布) · [明细](task-details.md#m5-03) | 在正式 Studio 搭两层声音，调参、锁定并实际试听。 | M5-02、M2-R-06 | B，A 接入 | 待接入 |
| [M5-04 工程保存与导出](plan/m5-studio.md#m5-04--工程保存重开和导出) · [明细](task-details.md#m5-04) | 带素材工程在另一个浏览器配置中重开，能核对声音并导出。 | M5-03，v4 等 M2-R-05 | B，A 复核 | 原型已验 |
| [M5-05 Agent 对话与草稿](plan/m5-studio.md#m5-05--agent-对话草稿与反馈) · [明细](task-details.md#m5-05) | 从正式对话查看计划和草稿，可以试听、应用和处理失败。 | M5-03、M3-13 | B，A 接入 | 待交接 |
| [M5-06 正式工作台验收](plan/m5-studio.md#m5-06--正式工作台验收) · [明细](task-details.md#m5-06) | 从入口跑通手动与已接入的 Agent 功能，交付可部署构建。 | M5-01、M5-04、M5-05 | A、B | 待验收 |
| **M6 · 开放生态与 Runtime** |  |  |  |  |
| [M6-01 资产与宿主运行时](plan/m6-ecosystem-runtime.md#m6-01--定义可携带资产和宿主运行时) · [明细](task-details.md#m6-01) | 测试宿主能加载声音资产，播放两个实例并独立调参。 | M2-R-06、M5 基线 | A，B 评审 | 待评审 |
| [M6-02 Godot 运行时](plan/m6-ecosystem-runtime.md#m6-02--godot-运行时样例) | 示例项目能从脚本加载、调参、播放和停播，切场景会释放资源。 | M6-01 | A、B | 待排期 |
| [M6-03 Unity 运行时](plan/m6-ecosystem-runtime.md#m6-03--unity-运行时样例) | 示例场景可在干净环境复跑，多个实例互不影响。 | M6-01 | A、B | 待排期 |
| [M6-04 DAW 交换与运行](plan/m6-ecosystem-runtime.md#m6-04--daw-运行与交换样例) · [明细](task-details.md#m6-04) | 分轨导入后对齐，指定宿主中的实时插件可加载、调参和出声。 | M6-01 | A、B | 待宿主验证 |
| [M6-05 开放插件与示例](plan/m6-ecosystem-runtime.md#m6-05--开放插件和声音资产示例) · [明细](task-details.md#m6-05) | 干净副本可注册插件并重开示例，版本和许可可追溯。 | M6-01 | B，A 评审 | 本地注册已验 |
| [M6-06 发行候选与文档](plan/m6-ecosystem-runtime.md#m6-06--开放发行候选与文档) · [明细](task-details.md#m6-06) | 新用户能从干净环境安装候选并复跑公开示例。 | M5-06、M6-05、目标宿主已验 | A、B | 待发候选 |
| [M6-07 首个公开版本](plan/m6-ecosystem-runtime.md#m6-07--批准首个公开版本) · [明细](task-details.md#m6-07) | 复跑最终候选，用验收和许可记录批准发布。 | M6-06 | A、B | 待批准 |

[路线图](../../ROADMAP.md) · [当前状态](../../STATUS.md) · [全部原任务明细](task-details.md)

## 规划卡与验收

开工前核对编号、基线、负责人、依赖和允许改动的路径。每项在对应阶段页有独立任务节。新一轮交接使用这里的编号和链接。碰到旧提交里的同号任务，按原路径到历史索引查证。 [双对话流程](../two-chat-workflow.md)

交付时记实际命令、结果和未过关项。替身测试、真实 API 和人工试听分别记。改公共接口按原流程审批。 [公共契约](../../contracts/README.md)

```powershell
npm test
python -m unittest discover -s tests/contracts -p 'test_*.py'
node node_modules/typescript/bin/tsc --project packages/contracts/tsconfig.json
npm run build:editor
```
