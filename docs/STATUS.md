# 项目状态

最近更新于 2026-12-04。固定短声的真实混响电平和双层提示音的浏览器流程已独立复验。比较窗会把应用后的手工改参误标为撤销，也会在应用前未使用比较窗时失去导出入口。持续音及晚起音的混响补偿待验。包络工具、真实多模态和 v4 各自等待评审。公共图、命令与事件契约为 0.2.0。 [独立验收](PROGRESS.md#2026-12-04--双层提示音与混响独立验收) · [Developer B 部署交接](development/developer-b-handoff.md#from-main-deploy)

| 部分 | 当前状态 | 核验依据 |
| --- | --- | --- |
| 产品与架构 | 使用 ANAE 品牌，优先游戏音效。SoundGraph 升级完成源码审计与草案，待人工评审。当前产品实现仍以现有浏览器工作流为准。 | [PROJECT](PROJECT.md) · [架构审计](development/soundgraph-upgrade.md) |
| 研究与许可 | 已完成 CTAG、InstructFX2FX 文献及许可核查。三种初始化对照已有 9 组真实评分与可试听样本。 | [研究报告](research/technical-feasibility.md) |
| 公共契约 | 0.2.0 图、命令和事件契约已评审并实施。保留 0.1.0 Schema、示例和迁移。SDK 的离线渲染时长恢复为按请求渲染，导出所需的额外长度改由调用方读取 `analyzeExportDuration` 决定。端口类型 `control` 与环路校验沿用现有契约。子图正式工程包装建议 `fileVersion: 4`，仅是评审提案，未改 SoundGraph／SDK。 | [公共契约](contracts/README.md) · [ADR 0003](adr/0003-node-locking-and-graph-0.2.0.md) · [ADR 0005 提案](adr/0005-editor-project-subgraphs.md) |
| 本地检查 | 417 项全套测试、49 项定向检查、11 项 Python 契约、契约类型检查和生产构建独立通过。 | [独立验收](PROGRESS.md#2026-12-04--双层提示音与混响独立验收) |
| 声源与共振节点 | 新增可调载波频率、调制比和调制指数的 `anae.fm`，以及可调共振频率、T60 和增益的 `anae.modal-resonator`。FM 深度为零与同频正弦逐字节一致；模态改为能量归一化后，低电平同频样例零触顶，两档短激励保留主峰和尾音。 | [M2-29](development/tasks/m2-29-fm-synth.md) · [M2-30](development/tasks/m2-30-modal-resonator.md) · [M2-30b](development/tasks/m2-30b-modal-resonator-headroom.md) |
| 执行计划与编辑器入口 | Web Audio 新增计划入口，按依赖顺序准备输出信号，旧路径保留；默认编辑器试听、独听、时长和导出使用计划路径，可用 `?render=legacy` 回退。无输出时直接试听／渲染的错误码和消息已与旧路径一致，断开输出仍可编辑。 | [M2-43](development/tasks/m2-43-render-plan-adapter.md) · [M2-44](development/tasks/m2-44-editor-compiled-render-entry.md) · [M2-44b](development/tasks/m2-44b-render-output-diagnostic.md) |
| 默认入口 | ANAE 编辑器是默认开发和构建入口，支持项目编辑、试听监测、WAV／MP3 导出与带素材工程重开。v4 只在隔离页 `pilot-v4.html` 验证，正常画布打开／另存尚未接线；验收材料已准备，等待格式批准和 Studio 审阅。 | [README](../README.md) · [v4 验收材料](development/v4-editor-acceptance.md) · [交接夹具](../tests/fixtures/handoff/README.md) |
| 子图、公开参数与运行时 | v4 隔离页核对两子图与顶层采样共存；不同自制子图用内容寻址 ID 在同一工程共存。M2-50c 起编号按实际写出的定义计算，输出端点不同即不同编号，两份可同工程共存；导入的文件与粘贴共用带路径校验。SDK 交接夹具可在无 `work/` 副本复跑。正式 v4 画布接线待审批。 | [M2-50b](development/tasks/m2-50b-subgraph-export-identity.md) · [M2-50c](development/tasks/m2-50c-subgraph-output-identity.md) · [M2-51b](development/tasks/m2-51b-portable-sdk-handoff.md) · [M2-52](development/tasks/m2-52-formal-project-editor-entry.md) |
| 运行模式与导入 | 编辑器可导入 WAV 和 MP3，版本 2 工程可在新会话恢复素材。撤销和重做可恢复素材绑定，受锁定保护的素材保持原样。Agent 最小后端已就绪（Provider 从环境变量配置，测试替身走独立入口）；正常画布可提交任务、按任务显示真实／脚本化／内置模拟来源、取消在途请求（含任务 ID 尚未返回的窗口），过期草稿不能试听、导出或应用；草稿经白名单与基线校验后一次应用、一次撤销恢复原 WAV。客户端已整理为 `packages/agent-client` 供 Studio 复用。真实模型调用待凭据，自动提交与模式切换待主开发。 | [工程素材保存](development/tasks/m2-23-portable-project-assets.md) · [采样编辑历史](development/tasks/m2-22c-sample-binding-history.md) · [M4-01](development/tasks/m4-01-agent-service.md) · [M4-02](development/tasks/m4-02-agent-tool-calling.md) · [M4-03b](development/tasks/m4-03b-draft-lifecycle.md) · [M4-04](development/tasks/m4-04-render-and-dsp.md) · [M4-14](development/tasks/m4-14-agent-sdk-contract.md) |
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

2026-12-04：M4-01、M4-02／M4-03 与 M4-04 完成本轮自测，等待 Tech Leader 在浏览器独立复验。M4-01 的请求补上 SDK 模块目录（含 `anae.gain@0.1.0` 的版本、端口与参数区间），`/healthz`、任务快照与服务日志都标注任务级来源；真实入口在缺凭据时退出码 1，本机无授权配置，真实模型调用尚未发生、真实验收待验。M4-02／M4-03 把同一句指令接入正常画布：脚本化来源生成草稿时正式工程保持修订 0，取消后迟到回复不显示，锁定与手工改参给出明确拒绝，应用一次 0→1，一次撤销 1→2 且 WAV 逐字节恢复；双击只提交一次。M4-04 从四份实际 WAV 测得峰值 1.000000000→0.250000000、RMS 0.699501599→0.174875615，应用后与草稿 SHA-256 相同，撤销后与原文件 SHA-256 相同。全套 390 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-01](development/tasks/m4-01-agent-service.md#2026-12-04--真实文本连通与来源本轮实施记录) · [M4-02](development/tasks/m4-02-agent-tool-calling.md#2026-12-04--真实建议接入正常画布本轮实施记录) · [M4-03](development/tasks/m4-03-draft-and-commit.md#2026-12-04--任务级来源请求基线与草稿导出本轮实施记录) · [M4-04](development/tasks/m4-04-render-and-dsp.md#2026-12-04--四份实际-wav-的测量与恢复本轮实施记录)

2026-12-04：M4-03b、M4-14 与 M4-01 补验完成本轮自测，等待 Tech Leader 复验。M4-03b 修好两处问题：试听、导出、应用统一检查工程 ID、基线修订与草稿代次，异步渲染后再复核一次，过期草稿不再下载或提交；任务 ID 到达前取消会在 ID 返回时立即调用后端取消并显示真实终态。浏览器实测 `task-10`（延迟 ID）与 `task-11`（已知 ID）都变为 `cancelled`，过期草稿的三个入口分别给出「导出／试听／应用已阻止」且没有下载。M4-14 把客户端整理为 `packages/agent-client`，提供启动、查询、按游标读事件、取消与等待终态，样例 `task-14` 读到 1–5 号事件、游标 5、单终态，取消任务终态为 `cancelled`。M4-01 补验时后端凭据仍未配置，真实入口退出码 1，真实模型调用未发生，真实验收待验；无凭据部分用脚本化来源复跑四份 WAV，仍与应用前／撤销后逐字节一致。全套 394 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-03b](development/tasks/m4-03b-draft-lifecycle.md#2026-12-04--修复记录与浏览器复验) · [M4-14](development/tasks/m4-14-agent-sdk-contract.md#2026-12-04--客户端整理与复跑样例) · [M4-01](development/tasks/m4-01-agent-service.md#2026-12-04--真实-api-补验本轮)

2026-12-04：M4-03c、M4-14b 与 M4-01 补验完成本轮自测，等待 Tech Leader 复验。M4-03c 为每次请求分配独立的界面身份：取消 A 后立即生成 B，无论 A 的编号在 B 成稿前（1.2 秒）还是成稿后（5 秒）返回，A 都会尝试取消自己的后端任务，但不再改写 B 的草稿、提示、来源或忙碌状态；编号早于任务结束时 `task-1` 变为 `cancelled`，编号晚于任务结束时读到真实终态 `succeeded` 并丢弃结果。M4-14b 把事件游标改为连续语义：缺号时停在缺口前、后续条目暂存，补齐后按序交付，重复只计数、终态只消费一次；SDK 样例核对缺口、补齐和单终态，`ok:true`、退出码 0。M4-01 补验时后端凭据仍未配置，真实入口退出码 1，真实模型调用未发生；无凭据部分的四份 WAV 回归仍逐字节一致。全套 396 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-03c](development/tasks/m4-03c-agent-request-isolation.md#2026-12-04--修复记录与浏览器复验) · [M4-14b](development/tasks/m4-14b-agent-event-cursor.md#2026-12-04--修复记录与样例复跑) · [M4-01](development/tasks/m4-01-agent-service.md#2026-12-04--补验复查仍阻塞)

2026-12-04：M4-01、M4-03、M4-04 三项用本机已保存的 Qwen 配置完成真实验收。5180 的画布通过同源 `/__anae/local-agent` 发出 `task-1`，来源显示真实模型，模型 `qwen3.8-omni-flash`，服务端 1703 ms，事件 1–5 且只有一个 `agent.succeeded` 终态；建议为 `anae.gain {gain:0.5}` 插在 `osc` 与输出之间。同一草稿试听时修订 0，导出草稿后修订 0，应用 0→1，一次撤销 1→2；四份 WAV 中应用前／撤销后 SHA-256 均为 `411aa5bd…`，草稿／应用后均为 `177f11e8…`，峰值 1.000000000→0.500000000、RMS 0.699501599→0.349750762，比值 0.5 与草稿实际增益一致。可控替身覆盖锁定、过期、取消、丢弃、切换与双击。全套 397 项、契约 11 项、契约类型检查和编辑器构建通过；密钥未读取、未打印，产物无密钥样式字符串。[M4-01](development/tasks/m4-01-agent-service.md#2026-12-04--真实-qwen-连通m4-20-本机设置) · [M4-03](development/tasks/m4-03-draft-and-commit.md#2026-12-04--真实草稿的应用与撤销本轮) · [M4-04](development/tasks/m4-04-render-and-dsp.md#2026-12-04--真实建议的四份-wav-测量本轮)

2026-12-04：M4-01c、M4-15、M4-21 完成本轮自测。M4-01c 让本机入口复用共享的脱敏终态日志：替身覆盖成功、失败、取消，每次任务恰好一条创建、一条终态；5181 的真实请求 `task-1`（2623 ms）与 `task-2`（4131 ms）都按任务 ID 输出来源、Provider、状态、耗时、模型与空错误码。M4-15 从空画布真实生成：`task-2` 给出 `anae.sine`（440 Hz）→ `anae.gain {gain:0.5}` → 输出，试听与导出期间画布保持空，应用 1→2，一次撤销回到空画布（修订 3、节点 0），保存后重开修订 2 并可手调；实际 WAV 0.5 秒、峰值 0.5，但首末段约 430→440 Hz、尾段／中段 RMS 约 0.97，未达到下扫与淡出。原因是工具只有静态参数，已写出自动化字段的兼容影响与提案，待评审后再改公共类型。M4-21 因规格仍是评审草稿，只交付自制夹具、6 项离线契约测试与兼容性说明，未发真实多模态请求。全套 401 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-01c](development/tasks/m4-01c-local-agent-task-logging.md#2026-12-04--本机入口复用任务日志本轮) · [M4-15](development/tasks/m4-15-generate-soundgraph.md#2026-12-04--空画布生成与激光声自测本轮) · [M4-21](development/tasks/m4-21-multimodal-provider-context.md#2026-12-04--评审前夹具与离线契约本轮)

2026-12-04：M4-15b、M4-15c、M4-06 完成本轮自测。M4-15b 把 Agent 入口移到画布左下角：对话只有用户指令与已校验草稿差异摘要，画布用虚线节点/连线叠加草稿并标记改参；真实空画布生成 2 个草稿节点、2 条连线，正式图保持修订 1，试听与导出不变，应用后修订 2，一次撤销回空画布（修订 3、节点 0）。M4-15c 用现有 SDK 的 `envelope.set` 做了离线对照（2000→1200→300 Hz、增益 0.6→0.5→0，一次提交，修订只加一；乱序、越界、不可自动化与锁定均被拒绝），并写出 `set-envelope` 提案与对 Studio、旧客户端、旧工程和事件的影响；评审未完成，公共工具与真实包络请求未实施。M4-06 在锁定起音、手调增益后连续追问两轮：「尾巴短一点」新增 `gain-final` 并通过应用/撤销/重做，锁定与手调保持；「再加一点空间感」因模型复用已有节点 ID 被 `INVALID_GRAPH` 拒绝。多轮机制通过，模型语义编辑质量不足，尾音控制待包络工具评审。全套 401 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-15b](development/tasks/m4-15b-agent-conversation-preview.md#2026-12-04--左下角对话与画布草稿本轮) · [M4-15c](development/tasks/m4-15c-agent-automation.md#2026-12-04--离线包络对照与工具影响本轮) · [M4-06](development/tasks/m4-06-multi-turn-and-locks.md#2026-12-04--多轮编辑锁定与手调本轮)

2026-12-04：M4-15c、M4-06b、M4-07 完成本轮自测。M4-15c 的 Agent 自动化工具仍未评审，维持 3 项离线包络对照与影响说明，未改公共工具、未发真实包络请求。M4-06b 把 Provider 跟进示例的 `mix` 改为注册表字段 `wet`，新增离线测试（`wet` 通过、`mix` 被拒），并核对请求摘要缺少节点 ID/参数/连线/锁定，扩展方案已交评审；真机在锁定起音、手调增益 0.45 后连续追问，两轮都通过校验并可应用/撤销，但模型只叠加静态增益、没有选择混响，真实尾音与空间感待验。M4-07 新增共享进度归约与左下图进度列表：5 步、计划与草稿回放、取消收尾、离线 1.3 秒后重连仍 5 步无重复、旧任务事件不串入新任务；真实 Qwen 任务同样显示 5 步且无残留 running。全套 407 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-15c](development/tasks/m4-15c-agent-automation.md#2026-12-04--复评等待与离线补测本轮) · [M4-06b](development/tasks/m4-06b-follow-up-edit-context.md#2026-12-04--混响参数修正摘要核对与真实复验本轮) · [M4-07](development/tasks/m4-07-task-events-and-recovery.md#2026-12-04--任务事件进度与重连本轮)

2026-12-04：M4-06c、M4-07b、M4-15c 完成本轮自测。M4-06c 修复 `createTask` 固定常量问题，CDP 抓包确认「把音量调低」与「再加一点空间感，保留现在的音量」原样进入请求；真机空间感请求新增 `anae.reverb`，锁定起音与手调增益 0.45 保留，WAV 0.5 秒且加混响前后中段 RMS 0.2116→0.1077、尾段 0.0687→0.0347。M4-07b 在每次异步返回后复核请求代次、任务 ID、工程会话与游标；延迟 A 的事件页 3 秒后，B 的 5 步进度、来源与终态不变；回放按已校验操作逐条高亮节点、连线与改参。M4-15c 的自动化工具仍未评审，维持 3 项离线包络对照，真实包络激光待验。全套 408 项、契约 11 项、契约类型检查和编辑器构建通过。[M4-06c](development/tasks/m4-06c-send-entered-instruction.md#2026-12-04--实际输入修正与真实验复本轮) · [M4-07b](development/tasks/m4-07b-progress-isolation-canvas-replay.md#2026-12-04--进度隔离与逐条高亮本轮) · [M4-15c](development/tasks/m4-15c-agent-automation.md#2026-12-04--等待评审的兼容补测本轮)

2026-12-04：M4-06d、M4-07c、M4-15c 完成本轮自测。M4-06d 用固定短声夹具验证“混响＋参数均衡补偿”路径：原稿、草稿、应用后三份 1.5 秒 WAV 的有声窗口 RMS 差 0.008 dB，尾段约 −39 dB 可测，峰值 0.52 无削波，应用一次、撤销回两节点且锁定保持；真实 Qwen 的电平保持仍待验。M4-07c 修正回放计数 0 的首节点高亮与输出线高亮，浏览器核对准备／添加节点／连接／输出四态；`mergeEvents` 修正同页重复计数（`[1,2,2]` 交付 1、2，重复数 1）。M4-15c 工具仍未评审，维持离线对照与待验状态。本机无 `git` 可执行文件，无法按 `af81298` 基线提交与推送。[M4-06d](development/tasks/m4-06d-reverb-level-preservation.md#2026-12-04--固定短声与电平保持本轮) · [M4-07c](development/tasks/m4-07c-replay-output-and-duplicate-events.md#2026-12-04--四个回放状态与重复计数本轮) · [M4-15c](development/tasks/m4-15c-agent-automation.md#2026-12-04--仍未评审本轮)

2026-12-04：M4-04b、M4-06d、M4-08 完成本轮自测，按用户指定顺序先修时长再验电平，最后整理整体流程。M4-04b 修好参数均衡器被当成持续声源的误判，草稿试听与草稿 WAV 改用导出面板的采样率与声道，新增原稿／草稿／应用后／撤销后的同一比较窗；五组浏览器场景依次为 0.5 秒短声 24,000 帧、1.16 秒混响加均衡 55,680 帧、1.76 秒长尾 84,480 帧、持续音手动 1.5 秒 72,000 帧、44.1 kHz 单声道 51,156 帧，草稿与应用后、应用后与正式导出都逐字节相同。M4-06d 把补偿改为并联干路：干声按 `wet` 与混响输出在混音器相加，原增益与起音锁定不动，补偿量先取解析值再按实际渲染校正；脚本化替身 −0.23 dB，真实 Qwen 的 330 Hz 与 880 Hz 分别为 −0.23、+0.24 dB，尾窗 0.0053–0.0088 可测，峰值 0.476–0.489，应用一次、撤销一次并逐字节恢复原 WAV。M4-08 从空画布复跑真实流程，`task-23` 生成锯齿波、LFO、低通与增益，`task-24` 追加混响与补偿，摘要、草稿节点与连线、7 步回放、试听、应用、手调、锁定、撤销、导出、保存重开与继续编辑全部通过；离线替身 34 项覆盖取消与过期草稿。已知限制：持续音的湿声与干声反相时干路补不回来，M4-08 激光声三轮回跑为 −1.09、−1.52、−1.57 dB。全套 417 项、契约 11 项、契约类型检查、编辑器与整套构建通过；本机无 `git`，未提交、未推送。[M4-04b](development/tasks/m4-04b-agent-draft-render-duration.md#2026-12-04--滤波器尾部导出设置与比较窗programmer-自测) · [M4-06d](development/tasks/m4-06d-reverb-level-preservation.md#2026-12-04--并联干路补偿与三组自测programmer-本轮) · [M4-08](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--从空工程复跑的浏览器流程programmer-准备)
