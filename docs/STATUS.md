# 项目状态

最近更新于 2026-12-03。候选输入校验及无素材子图工程的打开、独立调参、撤销、锁定、导出和重开已复验。试用工程可以导入素材，但保存重开会丢失素材绑定，需优先修复。下一轮修保存保护、准备正式工程格式评审，再做声音变体试用。图、命令和事件公共契约为 0.2.0，插件清单和 Plugin API 为 0.1.0。 [当前任务表](development/tasks/README.md#当前顺序)

| 部分 | 当前状态 | 核验依据 |
| --- | --- | --- |
| 产品与架构 | 使用 ANAE 品牌，优先游戏音效。SoundGraph 升级完成源码审计与草案，待人工评审。当前产品实现仍以现有浏览器工作流为准。 | [PROJECT](PROJECT.md) · [架构审计](development/soundgraph-upgrade.md) |
| 研究与许可 | 已完成 CTAG、InstructFX2FX 文献及许可核查。三种初始化对照已有 9 组真实评分与可试听样本。 | [研究报告](research/technical-feasibility.md) |
| 公共契约 | 0.2.0 图、命令和事件契约已评审并实施。保留 0.1.0 Schema、示例和迁移。SDK 的离线渲染时长恢复为按请求渲染，导出所需的额外长度改由调用方读取 `analyzeExportDuration` 决定。端口类型 `control` 与环路校验沿用现有契约，M2-19 未改动 Schema。 | [公共契约](contracts/README.md) · [ADR 0003](adr/0003-node-locking-and-graph-0.2.0.md) |
| 本地检查 | 315 项 TypeScript 测试（本轮新增候选校验 1 项、试用引擎 3 项）、11 项契约、11 项 CLAP 测试、契约类型检查和编辑器与 CLAP 构建通过。Chrome 实测试用入口打开候选、调音高、撤销／重做、锁定、保存重开和 WAV 对照；坏候选保留当前工程，普通／带素材旧工程导出与基线一致。 | [进度与结果](PROGRESS.md) |
| 声源与共振节点 | 新增可调载波频率、调制比和调制指数的 `anae.fm`，以及可调共振频率、T60 和增益的 `anae.modal-resonator`。FM 深度为零与同频正弦逐字节一致；模态改为能量归一化后，低电平同频样例零触顶，两档短激励保留主峰和尾音。 | [M2-29](development/tasks/m2-29-fm-synth.md) · [M2-30](development/tasks/m2-30-modal-resonator.md) · [M2-30b](development/tasks/m2-30b-modal-resonator-headroom.md) |
| 执行计划与编辑器入口 | Web Audio 新增计划入口，按依赖顺序准备输出信号，旧路径保留；默认编辑器试听、独听、时长和导出使用计划路径，可用 `?render=legacy` 回退。无输出时直接试听／渲染的错误码和消息已与旧路径一致，断开输出仍可编辑。 | [M2-43](development/tasks/m2-43-render-plan-adapter.md) · [M2-44](development/tasks/m2-44-editor-compiled-render-entry.md) · [M2-44b](development/tasks/m2-44b-render-output-diagnostic.md) |
| 默认入口 | ANAE 编辑器是默认开发和构建入口，支持项目编辑、试听监测、WAV／MP3 导出与带素材工程重开。Engine Lab 已删除，引擎回归直接调用公共包，CLAP 使用独立渲染页。 | [README](../README.md) · [CLAP 渲染页](../benchmarks/clap/README.md) |
| 子图、公开参数与运行时 | 零输入能量脉冲子图展开为合法 0.2.0 标识，可经 Mixer 或直连输出；公开参数支持默认值、部分编辑、锁定和撤销。`?trial=subgraph` 已复验无素材工程的播放控制和保存重开。试用工程的素材保存待修；正式格式、默认入口和通用 Runtime 待评审／实现。 | [M2-47](development/tasks/m2-47-editor-subgraph-trial.md) · [M2-47b](development/tasks/m2-47b-trial-save-guard.md) · [M2-27](development/tasks/m2-27-macro-parameters.md) · [SoundGraph 规范草案](contracts/soundgraph.md) |
| 运行模式与导入 | 编辑器可导入 WAV 和 MP3，版本 2 工程可在新会话恢复素材。撤销和重做可恢复素材绑定，受锁定保护的素材保持原样。Agent 模式切换和云端听评待实现。 | [工程素材保存](development/tasks/m2-23-portable-project-assets.md) · [采样编辑历史](development/tasks/m2-22c-sample-binding-history.md) |
| 插件与外部软件 | 已验证可信本地振荡器模块的注册、发现与渲染。WAV 分轨导入和 FL Studio 兼容性待验证。 | [ADR 0002](adr/0002-plugins-domains-and-adapters.md) |
| 开源发布 | 本仓库基线没有跟踪根目录许可证文件。代码和声音资产的开源许可待发布前确认。 | [发布路线](ROADMAP.md#m6--开源发布) |
| GitHub | 审计以功能分支 `feat/m2-editor-checkpoints` 的 `f778259` 为基线。该存档包含 M2-25 和随附的返修记录。 | [存档提交](https://github.com/cks-aoba/AudioForge/commit/f77825920f6f1f5546c84781dbcd7bc15f226722) |

Developer A 先完成 SoundGraph 升级与 Core 稳定性验收，然后进入 ANAE Agent 主开发。Developer B 可提前准备 Mock 和交互原型。 [编号任务索引](development/tasks/README.md)

2026-11-30：用户确认 M2-01 已通过人工验收。M2-02 的接线和直连渲染已实施，浏览器 WAV 对照通过；边界测试和人工听感验收尚未完成，详见 [任务卡](development/tasks/m2-02-graph-wiring.md#2026-11-30--实施与验证记录)。当前目录缺少可用 Git 元数据。

2026-11-30：ANAE 音频编辑器已实现画布接线、改参、试听与 WAV 导出，技术验证结果及待验收事项见 [M2-03 任务卡](development/tasks/m2-03-first-editable-canvas.md#2026-11-30--实施与验证)。


2026-11-30：M2-03b 自由节点画布已通过上述技术验证，等待用户试听和人工验收。详情见 [任务卡](development/tasks/m2-03b-modular-node-editing.md#2026-11-30--实施与验证)。


2026-11-30：M2-03c 的交互已实现，自动检查通过；右键平移及拖动中的滑杆数值尚待浏览器验收，见 [任务卡](development/tasks/m2-03c-canvas-pan-and-live-values.md#2026-11-30--实施与验证记录)。

2026-11-30：Tech Leader 复核 M2-03c 交付：30 项自动测试与编辑器构建全部通过，代码走读确认右键平移与滑杆数值联动符合任务卡，见[复核记录](development/tasks/m2-03c-canvas-pan-and-live-values.md#2026-11-30--tech-leader-复核)。[M2-04 多路渲染与混音](development/tasks/m2-04-multi-voice-mixing.md)任务卡已建立，待 M2-03c 用户验收通过后开工。当前目录仍无可用 Git 元数据；工作区根目录权限已修复一次（为当前用户补上完全控制，备份与恢复命令保存在 `D:\Intern\ANAE\acl-recovery-sonic-kiln-starter`）。

2026-11-30：M2-04 已实现并经用户确认 M2-03c 验收通过后完成技术验证。Core 补上 `node.remove` 级联删除，渲染器支持 Mixer 多路求和与多振荡器调度，编辑器注册 `anae.mixer` 并提供 1–8 路可增减输入和删除按钮。50 项 TypeScript 测试、8 项契约测试和编辑器构建通过；无头 Chrome 导出的混音与断开一路 WAV 峰值分别为 28839 和 16384。听感与右键平移回归待用户浏览器验收。[实施记录](development/tasks/m2-04-multi-voice-mixing.md#2026-11-30--实施与验证记录)

2026-11-30：M2-04b 修复 `node.remove` 会删除锁定层连线的问题。删除前检查全部级联连线，任一端在锁定层就返回 `LOCKED_SCOPE`，图、修订号和最近提交事件保持原值。新增 3 项 Core 测试；53 项 TypeScript 测试、8 项契约测试和编辑器构建通过。编辑器复验两路混音、拆线、删除振荡器和 440 Hz 试听，WAV 峰值仍为 28839 和 16384，等待用户验收。[实施记录](development/tasks/m2-04b-locked-mixer-connections.md#2026-11-30--实施与验证记录)

2026-11-30：M2-05 完成「添加模块」分组和三种基础波形。侧栏按声源、信号处理、路由与混音显示；`anae.triangle`、`anae.square`、`anae.sawtooth` 经 Plugin Registry 注册，SDK 可查询、添加、接线、试听和导出。61 项 TypeScript 测试、8 项契约测试和编辑器构建通过；浏览器验证点击/拖放、独立调频和两路 Mixer 拆线试听。同频 WAV 的三角波三次谐波约 -19.1 dB、方波约 -9.5 dB，锯齿波二次谐波约 -6.0 dB；等待用户验收。[实施记录](development/tasks/m2-05-module-palette-categories.md#2026-11-30--实施与验证记录)

2026-11-30：M2-04c 修复一出多连时重复创建渲染实例的问题。渲染器按节点 ID 缓存编译结果、按 Signal 缓存 AudioNode；Mixer 每个输入保留独立 lane，相同输出接 in1、in2 时仍按两路求和。64 项 TypeScript 测试、8 项契约测试和两套构建通过。浏览器 WAV 的两路峰值为 16384，拆掉一路后为 8192，主频和 24,000 帧一致；直接接两个输入时同样为 16384 对 8192。M2-05 三波形谐波复验一致，等待用户验收。[实施记录](development/tasks/m2-04c-shared-render-node-fan-out.md#2026-11-30--实施与验证记录)

2026-11-30：M2-06 完成无限点阵画布和滚轮缩放。画布拆成视口与世界层，右键无限制平移，滚轮以鼠标位置为锚点在 25%–200% 缩放，画布容器隐藏滚动条。68 项 TypeScript 测试、8 项契约测试和编辑器构建通过。浏览器验证 121% 时锚点偏差 0 px，上下限偏差不超过 1.5 px；平移缩放期间修订号不变，缩放后放置、移动、接线、拆线和重接仍可试听，等待用户验收。[实施记录](development/tasks/m2-06-infinite-dot-canvas.md#2026-11-30--实施与验证记录)

2026-11-30：M2-06b 修复缩小后视口部分空白点阵无法放置节点的问题。点击与拖放改由视口处理，节点卡片、按钮、端口和连线保持原行为。46.65% 缩放下，视口右下空白点阵的点击和拖放各生成一个节点，修订号 0→1→2；节点移出视口后仍可放置，修订号到 7；接线、拆线、重接和试听正常。68 项 TypeScript 测试、8 项契约测试和编辑器构建通过，等待用户验收。[实施记录](development/tasks/m2-06b-place-nodes-across-viewport.md#2026-11-30--实施与验证记录)

2026-11-30：M2-07 完成单节点锁。图、命令和事件升级到 0.2.0，`NodeInstance` 增加 `locked`，新增 `node.lock.set`；Core 在组装时绑定 `allowNodeLock`，编辑器显式开启，普通 SDK 默认关闭。锁定保护参数、包络、删除、连线和输出引用，节点锁与声层锁叠加；0.1.0 图可读迁移，迁移会话保留旧命令兼容。80 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。浏览器锁定、拒绝编辑、解锁、编辑其他节点、移动、拆线、重接和试听均完成，等待用户验收。[实施记录](development/tasks/m2-07-node-locking.md#2026-11-30--实施与验证记录)

2026-11-30：M2-08 完成撤销与重做。编辑器用修改前后的图差分生成逆操作，删除节点时连同关联连线与输出恢复；拖动只记录位置，锁定/解锁不进入历史。Ctrl+Z、Ctrl+Y 和 Ctrl+Shift+Z 可用，输入框焦点保留系统撤销。84 项 TypeScript 测试、10 项契约测试和两套构建通过；浏览器验证连续撤销重做、删除恢复、移动恢复、锁定拒绝和重做清空。[实施记录](development/tasks/m2-08-undo-and-redo.md#2026-11-30--实施与验证记录)

2026-11-30：M2-09 完成导出菜单和 `.soundgraph` 工程文件。封装记录 `fileVersion: 1`、SoundGraph 和独立布局，保留模块版本、参数、连线、输出、锁定状态和位置。打开先校验文件、图和布局，成功后停旧试听并重置历史，失败保留当前工程和历史。88 项 TypeScript 测试、10 项契约测试和两套构建通过；浏览器验证保存、刷新、重开、继续编辑和损坏文件。[实施记录](development/tasks/m2-09-export-menu-and-soundgraph-file.md#2026-11-30--实施与验证记录)

2026-11-30：M2-10 完成 WAV/MP3 音频导出。WAV 提供 44.1/48 kHz、16 位单声道；MP3 固定 `@audio/encode-mp3@2.0.1`（MIT，WASM libmp3lame），提供 128/192 kbps。WAV 和 MP3 共用同一渲染快照。91 项 TypeScript 测试、10 项契约测试和两套构建通过；浏览器分析确认采样率、码率、0.5 秒时长、解码播放和导出期间修订隔离。同一工程完成添加、接线、调参、撤销重做、保存、重开、试听和双格式导出。[实施记录](development/tasks/m2-10-audio-export-quality.md#2026-11-30--实施与验证记录) · [第三方记录](third-party/audio-encode-mp3.md)

2026-11-30：M2-08b 修复缺省 Mixer 参数的撤销。历史差分读取模块定义，缺少 `inputs` 时用默认 2 还原。默认两路工程加到三路后可撤销/重做，显式三路工程缩路时恢复 in3 连线；锁定拒绝后历史和试听仍可用。92 项 TypeScript 测试、10 项契约测试和两套构建通过。[实施记录](development/tasks/m2-08b-undo-default-parameters.md#2026-11-30--实施与验证记录)

2026-11-30：M2-09b 增加工程文件结构校验。缺 layers、集合类型错误、节点参数结构错误都在语义校验前返回具体原因，当前工程、布局和历史保持。合法锁定工程可重开、迁移和试听。93 项 TypeScript 测试、10 项契约测试和两套构建通过。[实施记录](development/tasks/m2-09b-reject-malformed-projects.md#2026-11-30--实施与验证记录)

2026-11-30：M2-32 完成自动/手动导出时长。新增输出路径结束分析：增益包络末值为 0 取结束，串联取最早，Mixer 全有限取最迟，持续分路要求手动输入。自动超界说明原因并禁用导出。100 项 TypeScript 测试、10 项契约测试和两套构建通过；浏览器验证 0.25/0.50/0.40 秒自动值、手动 0.25/1.5 秒 WAV 帧数及 MP3 解码时长。同一自动结束工程完成撤销重做、保存重开和双格式导出。[实施记录](development/tasks/m2-32-audio-export-duration.md#2026-11-30--实施与验证记录)

2026-11-30：M2-32b 修复静音尾部和导出修订同步。包络末尾连续零点取第一个静音点；0.25 秒归零后追加 1.5 秒零点仍为 0.25 秒，中途静音后重新发声取最后一次静音起点。导出窗口监听修订并锁定快照；拆掉输出后按 Ctrl+Z 恢复，窗口立即显示修订 2 的自动 0.25 秒并允许导出。102 项 TypeScript 测试、10 项契约测试和两套构建通过。[实施记录](development/tasks/m2-32b-natural-end-and-export-revision.md#2026-11-30--实施与验证记录)

2026-11-30：M2-11 完成白噪声与粉红噪声。模块按工程种子、节点 ID 和类型生成固定随机序列；同节点分叉共用信号，两个节点独立。重复 WAV 字节一致，换 seed 不同；同节点两路输出为单路 2.000 倍，独立节点相关系数约 -0.03；粉红/白噪声低频高频比 16.02/0.74。102 项 TypeScript 测试、10 项契约测试和两套构建通过。[实施记录](development/tasks/m2-11-noise-sources.md#2026-11-30--实施与验证记录)

2026-11-30：M2-12 完成四种基础滤波。低通/高通使用截止频率和 dB 共振量，带通/陷波使用中心频率和 Q；白噪声经滤波再经 0.4 秒归零增益自动导出。频谱测量确认低通高频、高通低频、带通中频保留、陷波中心减弱；48 kHz 19,200 帧，44.1 kHz 17,640 帧。同一工程完成调参、撤销重做、保存重开和导出。102 项 TypeScript 测试、10 项契约测试和两套构建通过。[实施记录](development/tasks/m2-12-basic-filters.md#2026-11-30--实施与验证记录)

2026-12-01：独立复跑 168 项测试、契约类型检查和两套构建。100/200 ms 有反馈回声、混响长短尾、压缩强弱对照及限幅峰值通过复验。浏览器另外复现零反馈 100 ms 提前约 2.67 ms、静音图误报尾音及动态节点截掉短脉冲。最新整合版本仍在无 Git 元数据的本地工作区。远端 `feat/m2-editor-checkpoints` 经核对仍为 M2-12 的 `a4681eb`。[复验与换机记录](PROGRESS.md#2026-12-01--四种效果集中复验与换机交接)

2026-12-02：独立复跑 223 项测试（213 项 TypeScript、10 项契约）、契约类型检查和两套构建。旧工程不会自动认领新素材，其他门控锁定时可以撤销，版本 2 工程跨会话重开后导出的 WAV 与保存前逐字节相同。显式绑定撤销后仍播出新素材，删除后撤销会恢复节点但丢失素材，已登记 M2-22c。当前整合版未提交或推送，远端功能分支仍为 `a4681eb`。[复验记录](PROGRESS.md#2026-12-02--素材与时间线集中验收)

2026-12-02：M2-22c 实施完成，等待 Tech Leader 集中验收。227 项测试（217 项 TypeScript、10 项契约）、契约类型检查和两套构建通过。绑定纳入编辑历史后，撤销回到未绑定并提示素材缺失，重做恢复；删除、清空、复制粘贴和导入节点的撤销与重做同步恢复绑定；锁定导致的 `LOCKED_SCOPE` 保留原素材和历史。A 立体声 2 声道 19,200 帧与 B 单声道 1 声道 14,400 帧在撤销、重做和保存重开后逐字节一致。工作区仍无 Git 元数据。[实施记录](development/tasks/m2-22c-sample-binding-history.md#2026-12-02--实施与验证记录)
