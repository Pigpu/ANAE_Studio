# 项目状态

最近更新于 2026-12-04。模块列表独立滚动且画布固定，构建版拖放和点击放置通过。最小 Agent 后端的本地 HTTP 流程、工具校验和默认画布模拟草稿已独立验收。真实调用尚缺后端凭据，v4 正常画布仍待评审。公共图、命令与事件契约为 0.2.0。 [Developer B 部署交接](development/developer-b-handoff.md#from-main-deploy)

| 部分 | 当前状态 | 核验依据 |
| --- | --- | --- |
| 产品与架构 | 使用 ANAE 品牌，优先游戏音效。SoundGraph 升级完成源码审计与草案，待人工评审。当前产品实现仍以现有浏览器工作流为准。 | [PROJECT](PROJECT.md) · [架构审计](development/soundgraph-upgrade.md) |
| 研究与许可 | 已完成 CTAG、InstructFX2FX 文献及许可核查。三种初始化对照已有 9 组真实评分与可试听样本。 | [研究报告](research/technical-feasibility.md) |
| 公共契约 | 0.2.0 图、命令和事件契约已评审并实施。保留 0.1.0 Schema、示例和迁移。SDK 的离线渲染时长恢复为按请求渲染，导出所需的额外长度改由调用方读取 `analyzeExportDuration` 决定。端口类型 `control` 与环路校验沿用现有契约。子图正式工程包装建议 `fileVersion: 4`，仅是评审提案，未改 SoundGraph／SDK。 | [公共契约](contracts/README.md) · [ADR 0003](adr/0003-node-locking-and-graph-0.2.0.md) · [ADR 0005 提案](adr/0005-editor-project-subgraphs.md) |
| 本地检查 | 377 项 TypeScript 测试（本轮新增后端 13 项、草稿 2 项）、11 项契约、契约类型检查和编辑器构建通过。Chrome 实测模拟回复与本地 HTTP 服务的草稿 WAV 对照，以及编辑器内生成、试听、应用和一次撤销恢复原 WAV。 | [进度与结果](PROGRESS.md#2026-12-04--真实-provider-接入外部回复校验与编辑器应用草稿) |
| 声源与共振节点 | 新增可调载波频率、调制比和调制指数的 `anae.fm`，以及可调共振频率、T60 和增益的 `anae.modal-resonator`。FM 深度为零与同频正弦逐字节一致；模态改为能量归一化后，低电平同频样例零触顶，两档短激励保留主峰和尾音。 | [M2-29](development/tasks/m2-29-fm-synth.md) · [M2-30](development/tasks/m2-30-modal-resonator.md) · [M2-30b](development/tasks/m2-30b-modal-resonator-headroom.md) |
| 执行计划与编辑器入口 | Web Audio 新增计划入口，按依赖顺序准备输出信号，旧路径保留；默认编辑器试听、独听、时长和导出使用计划路径，可用 `?render=legacy` 回退。无输出时直接试听／渲染的错误码和消息已与旧路径一致，断开输出仍可编辑。 | [M2-43](development/tasks/m2-43-render-plan-adapter.md) · [M2-44](development/tasks/m2-44-editor-compiled-render-entry.md) · [M2-44b](development/tasks/m2-44b-render-output-diagnostic.md) |
| 默认入口 | ANAE 编辑器是默认开发和构建入口，支持项目编辑、试听监测、WAV／MP3 导出与带素材工程重开。v4 只在隔离页 `pilot-v4.html` 验证，正常画布打开／另存尚未接线；验收材料已准备，等待格式批准和 Studio 审阅。 | [README](../README.md) · [v4 验收材料](development/v4-editor-acceptance.md) · [交接夹具](../tests/fixtures/handoff/README.md) |
| 子图、公开参数与运行时 | v4 隔离页核对两子图与顶层采样共存；不同自制子图用内容寻址 ID 在同一工程共存。M2-50c 起编号按实际写出的定义计算，输出端点不同即不同编号，两份可同工程共存；导入的文件与粘贴共用带路径校验。SDK 交接夹具可在无 `work/` 副本复跑。正式 v4 画布接线待审批。 | [M2-50b](development/tasks/m2-50b-subgraph-export-identity.md) · [M2-50c](development/tasks/m2-50c-subgraph-output-identity.md) · [M2-51b](development/tasks/m2-51b-portable-sdk-handoff.md) · [M2-52](development/tasks/m2-52-formal-project-editor-entry.md) |
| 运行模式与导入 | 编辑器可导入 WAV 和 MP3，版本 2 工程可在新会话恢复素材。撤销和重做可恢复素材绑定，受锁定保护的素材保持原样。Agent 最小后端已就绪（Provider 从环境变量配置，测试替身走独立入口），外部回复经工具白名单校验后在工程副本上生成草稿；正常编辑器可试听、应用或丢弃，应用一次并进入撤销栈。真实模型调用待凭据，自动提交与模式切换待主开发。 | [工程素材保存](development/tasks/m2-23-portable-project-assets.md) · [采样编辑历史](development/tasks/m2-22c-sample-binding-history.md) · [M4-01](development/tasks/m4-01-agent-service.md) · [M4-02](development/tasks/m4-02-agent-tool-calling.md) · [M4-03](development/tasks/m4-03-draft-and-commit.md) |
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

2026-12-03：M2-50c、M2-52 与 M4-01 完成本轮自测，等待 Tech Leader 统一复验。M2-50c 用实际写出的定义算编号并纳入输出端点，同一选区不同输出得到 `…2cd00fd6e9904801` 和 `…dc2e24579cd1ea96`，两份可同工程共存；导入的文件和粘贴共用带路径校验，`nodes:[null]`、坏端点、坏参数映射和坏连线都给出具体路径并保留画布与历史。已有四实例工程导出与参考 WAV 逐字节相同；新的四声部工程另存重开最大差 1 LSB，同修订连续导出也有 1 LSB 抖动，测量口径待确认。M2-52 审批状态未变，正常画布 v4 打开仍提示不支持，v1／v2／v4 旧工程回归通过。[M2-50c](development/tasks/m2-50c-subgraph-output-identity.md#2026-12-03--实施与验证记录) · [M2-52](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--待审批下的本地复验记录) · [M4-01](development/tasks/m4-01-agent-service.md#2026-12-03--本地验证记录)

2026-12-03：M2-52 复核、M4-01b 与 M4-02 完成本轮自测，等待 Tech Leader 统一复验。M2-52 审批仍未齐，正常画布没有接线；旧工程与 v4 隔离路径按验收材料重跑，结果与上一轮一致。M4-01b 修掉「已结束但工程仍改变」：提交前取消或超时不再调用引擎，提交中取消或超时记为 deferred，终态按真实结果产生且成功必带 `graph.committed`；缺 `node` 的 `node.add` 在改图前被拒绝。M4-02 用模拟模型把一句指令变成增益、连线和输出修改，在工程副本上生成草稿；浏览器实测原图峰值 32768、草稿 8192，同为 24,000 帧，源工程修订与节点不变。全套 362 项、契约 11 项、契约类型检查和编辑器构建通过。[M2-52](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--本轮复核审批仍未齐) · [M4-01b](development/tasks/m4-01b-agent-commit-boundary.md#2026-12-03--返修与验证记录) · [M4-02](development/tasks/m4-02-agent-tool-calling.md#2026-12-03--本地草稿验证记录)

2026-12-04：M4-01、M4-02 与 M4-03 完成 Programmer 自测，独立复验见本页顶部及进度日志。M4-01 新增最小 Agent 后端与一家 OpenAI 兼容 Provider：端点、模型和密钥只从后端环境变量读取，缺配置时进程以退出码 1 停止；测试替身走独立入口，环境变量选不到。离线覆盖缺配置、401、超时、取消、迟到回复与坏返回，本地脚本化服务跑通一次成功往返（121 ms、3 个工具建议）和一次取消。真实模型调用未进行，凭据待授权。M4-02 修复未知工具被当成改输出、缺端点连线抛异常两处问题，工具白名单与字段校验收敛到共享模块；浏览器分别用模拟回复和本地 HTTP 服务生成同一草稿，原图峰值 32768、草稿 8192、均为 24,000 帧，原工程未变。M4-03 在正常编辑器加入 Agent 草稿入口，应用一次修订 0→1，一次撤销后 WAV 与撤销前逐字节相同；手工改参、切换工程、连续点击和锁定都给出明确结果。全套 377 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-01](development/tasks/m4-01-agent-service.md#2026-12-04--真实文本-api-接入凭据未配置) · [M4-02](development/tasks/m4-02-agent-tool-calling.md#2026-12-04--外部回复转草稿修复两项验收问题) · [M4-03](development/tasks/m4-03-draft-and-commit.md#2026-12-04--手动应用草稿本地验证)
