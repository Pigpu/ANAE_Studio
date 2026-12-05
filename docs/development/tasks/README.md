# 开发任务与交接

Tech Leader 和 Programmer 共用下面的任务卡。两个对话的职责和开场提示词见[双对话开发流程](../two-chat-workflow.md)。

## 编号与交付

- `M2-31` 这样的编号用于在任务卡、进度和提交记录中定位同一项工作。新增任务按本阶段下一个可用编号登记。每项对应一个可以单独验收的结果，可以跨多个代码包。
- `M1-01b` 表示 `M1-01` 的第一次返修，后续用 `c`、`d`。发现实际问题时新建返修卡，写清复现、修复范围和原验收项的复测结果，单独提交。
- 同一验收目标的重测与失败记录回填原卡。替身通过、真实通过与待评审分别写在该卡的状态中。面向项目负责人按可体验的结果汇报。
- 开工前认领任务卡。卡片记录负责人、允许改动的路径、输入及依赖、交付物、验收办法和状态。交付集中汇报实际测试、接口变动和已知问题，验收后按编号单独提交，例如 `feat(M1-01): render saved graphs to WAV`。状态、测试结果与人工验收分别记录。

本页下方的 M2 明细按编号排列。实际开发顺序见[当前顺序](#当前顺序)和各卡前置条件。例如 M2-31 是整体验收，要等较晚登记的画布操作 M2-33 和实验页退役 M2-34 完成。

## 当前顺序

计划现在真正驱动普通建图，对话有深度思考开关，模型设置接入 DeepSeek；三项已完成自测，等待 Tech Leader 复验。 [本轮记录](../../PROGRESS.md#2026-12-05--计划进建图深度思考与-deepseek-入口)

### 当前验收组

| 阶段 | 任务 | 用户能验证的结果 |
| --- | --- | --- |
| 1 | [M4-08b 建图前拆分声音设计](m4-08b-washer-workbench.md#2026-12-05--建图前的声层计划本轮) | 新增节点前，左下对话已经显示洗衣机的声音分层和周期关系。 |
| 2 | [M4-08c 按声层制作和显示画布草稿](m4-08c-agent-render-feedback.md#2026-12-05--按声层建图与画布进度本轮) | 看着每层实际增加节点、接线、调参，确认后整份草稿只应用一次。 |
| 3 | [M4-08d 渲染检查和陌生机械声验收](m4-08d-mechanical-sound-acceptance.md#2026-12-05--草稿渲染检查与陌生机械声本轮) | 试听完整五秒，查看声层检查结果，复跑一个没有配方的机械声。 |

比较窗问题留在 [M4-04b](m4-04b-agent-draft-render-duration.md)，试听材料使用普通 WAV 和草稿 WAV。固定短声的混响扩展留在 [M4-06d](m4-06d-reverb-level-preservation.md)。包络工具、v4 和图片输入沿用各自评审。Developer B 继续部署试用现有编辑器，记录可复现的问题。

### 编排和模型设置接续

1. [M4-08e 用声层计划驱动普通建图](m4-08e-plan-driven-generation.md#2026-12-05--计划驱动普通建图本轮) · 计划进入建图，按层核对覆盖
2. [M4-20b Studio 对话深度思考开关](m4-20b-studio-thinking-mode.md#2026-12-05--对话深度思考开关本轮) · 只在规划阶段用低档，偏好本机保存
3. [M4-20c DeepSeek API 与本机模型设置](m4-20c-deepseek-provider.md#2026-12-05--deepseek-入口与本机设置本轮) · 两家各存密钥，可切回 Qwen

固定模型先对照提示词和编排，再对照同一 Qwen 的深度思考开关，最后接入 DeepSeek。 [编排与供应商设计](../agent-orchestration-and-providers.md)

已独立复验真实 Qwen 列出计划并驱动打印机建图，以及真实 DeepSeek 的五秒洗衣机普通建图和应用后导出。Qwen 非法建图操作、深度思考下的计划格式、声层之间的共享节奏仍待修。 [最新复验](../../PROGRESS.md#2026-12-05--计划驱动建图与双供应商独立复验)

### 已验证能力

- 真实模型设置、本机恢复和首次请求已实测。 [M4-20](m4-20-provider-settings-persistence.md) · [M4-01](m4-01-agent-service.md)
- 草稿试听、一次应用、一次撤销和实际 WAV 测量已实测。 [M4-03](m4-03-draft-and-commit.md) · [M4-04](m4-04-render-and-dsp.md)
- 旧请求隔离、事件缺口恢复和重复事件计数已复验。B 的接入样例待复验。 [M4-03c](m4-03c-agent-request-isolation.md) · [M4-14b](m4-14b-agent-event-cursor.md) · [M4-14c](m4-14c-event-duplicate-count.md)

[基线审计与验收交接](../agent-real-model-handoff.md)

### Agent 后续验收

Agent 任务统一用 M4 编号。既有 M4-01 至 M4-08 沿用原编号，原 M5-01 至 M5-05 依次并入 M4-09 至 M4-13，任务名称沿用原名。编号用于认领，开工顺序按前置验收安排。

| 阶段 | 任务与顺序 | 通过条件 |
| --- | --- | --- |
| 公共契约与前端协作 | [M4-14](m4-14-agent-sdk-contract.md) 已交付客户端；[M4-14b](m4-14b-agent-event-cursor.md) 已修正连续游标，待 B 复验接入样例。 | 同一客户端可读真实任务和测试样例，任务来源、事件次序和重复事件处理一致。 |
| 自然语言到声音图 | [M4-20 模型服务设置](m4-20-provider-settings-persistence.md) → [M4-01 真实 API 补验](m4-01-agent-service.md) → [M4-15](m4-15-generate-soundgraph.md)。 | 刷新后继续使用原模型配置，真模型能修改当前工程，也能从空画布建立可播放、可编辑的声音程序。 |
| 多轮编辑与恢复 | [M4-06](m4-06-multi-turn-and-locks.md) → [M4-07](m4-07-task-events-and-recovery.md) → [M4-08](m4-08-agent-prototype-acceptance.md)。 | 连续改图保留用户手调和锁定声层。取消、断线与重连后，画布跟工程修订一致。 |
| 音频评价与优化 | [M4-09 至 M4-12](#advanced-与原型交接)涵盖评价、参数搜索、候选和盲听。[M4-05](m4-05-multimodal-audio.md) 为可选听评，[M4-16](m4-16-structure-optimization.md) 补结构优化。 | 从真实音频测量、比较和选择候选。优化在预算内结束，结果可复跑。 |
| 声音程序复用 | [M4-17](m4-17-agent-subgraph-reuse.md) → [M4-18](m4-18-sound-asset-library.md)。 | 在一个工程封装，在另一个工程发现、调参、保存和重开，再次渲染结果可核对。 |
| Studio 交接与发布准备 | [M4-13](m4-13-prototype-handoff.md) 交接可运行原型，B 据此正式接入。完成资产路径和接入核验后做 [M4-19](m4-19-agent-release-readiness.md)。 | 第三方按公开文档运行离线演示，并用自己的后端配置跑通真实案例。 |

### 后续编辑器任务

- [M2-53 自动保存并恢复上次工程](m2-53-last-project-recovery.md) 可用现有 v1／v2 工程验收，刷新和重开同一站点后恢复上次画布。
- [M2-28 声音变体](m2-28-seeded-variants.md) 和采纳保护已通过试用复验。正式接入随工程格式评审推进。
- [M2-31 手动编辑器整体验收](m2-31-manual-prototype-acceptance.md) 从空画布制作、保存重开及旧工程回归已通过技术复验，待听感确认。

## SoundGraph 升级阶段

升级方向已获原则认可，后续阶段按独立任务和验收条件开展。 [ADR 0004 草案](../../adr/0004-soundgraph-ir-and-execution.md)

| 阶段 | 交付 | 开工条件 |
| --- | --- | --- |
| 稳定现有编辑器 | 三项修复和旧工程对照。 | Tech Leader 复验通过。 |
| 兼容读取与校验 | [M2-35](m2-35-legacy-soundgraph-baseline.md) 固定旧版本读取与拒绝规则。必要的格式迁移另行评审。 | Tech Leader 复验通过。 |
| 执行计划与渲染适配 | 默认计划路径、WAV、双路隔离和无输出诊断均已独立复验。 | Tech Leader 复验通过。 |
| 子图、公开参数和独立实例 | v4 隔离试运行、用户子图封装与不同输出身份均已独立复验。 | M2-52 正常画布接线待审批。 |
| SDK 稳定性与手动编辑验收 | M2-31 技术复验通过；真实 SDK 和测试替身流程已复验，夹具可在干净副本复跑。 | M2-51b 待统一验收；Agent 主开发仍需人工确认。 |

完成升级和 M2-31 后进入 ANAE Agent 主开发。Developer B 可基于获批的接口准备 Mock、交互原型和插件示例，正式接入按原型交接验收推进。

## 基础里程碑明细

| 编号 | 负责人 | 依赖 | 交付与验收 | 状态 |
| --- | --- | --- | --- | --- |
| [M0-01 试听](m0-01-preview.md) | A | — | 浏览器点击播放、停止，能听见纯音与扫频，重播释放旧节点。 | 已通过浏览器验证并提交 |
| [M0-02 保存工程修改](m0-02-graph-edits.md) | A | M0-01 | 手动或本地指令改参，经 SDK 校验和提交后可试听新版本。 | 已通过测试并提交 |
| [M1-01 WAV 导出](m1-01-wav-export.md) | A | M0-02 | 从已保存工程下载 WAV，核对时长、频率和峰值。 | 已通过浏览器验证并提交 |
| [M1-02 CLAP 短音评分](m1-02-clap-baseline.md) | A | M1-01 | 用 WAV 和文字算出可复现的相似度矩阵，给出短音排序结论。 | 已通过技术验证并提交 |
| [M1-03 明确激光音参数](m1-03-laser-parameters.md) | A | M1-01 | 用起始频率、结束频率、时长和衰减控制短声，同一配置可重渲染。 | 已通过技术验证并提交 |
| [M1-04 有限预算参数搜索](m1-04-parameter-search.md) | A | M1-02、M1-03 | 固定种子，输出候选与迭代记录，复算最优结果。 | 已通过技术验证并提交 |
| [M1-05 初始化对比与试听包](m1-05-initialization-comparison.md) | A | M1-04 | 对比随机初始化、LLM 初始化及 LLM 加 CLAP，交付 WAV、参数、分数和记录。 | 已通过技术验证并提交，已记录一组人工盲听 |
| [M2-01 注册与发现模块](m2-01-module-discovery.md) | A | 公共契约草案 | 通过 SDK 查询模块，显示已保存的节点和线，并试听注册模块。 | 已通过人工验收 |
| [M2-02 引擎接线与试听](m2-02-graph-wiring.md) | A | M2-01 | 通过 SDK 添加节点、修改连线，验证导出和错误处理。 | 已实现并完成 WAV 对照，人工听感转入原型验收 |
| [M2-03 ANAE 音频编辑器第一版](m2-03-first-editable-canvas.md) | A | M2-02 | 在编辑器里改频率、接入增益、试听并导出。 | 已实现，用户验收发现交互问题 |
| [M2-03b 自由节点画布](m2-03b-modular-node-editing.md) | A | M2-03 | 自由放置和移动节点，拖线、拆线、卡片调参并试听。 | 已实现，用户反馈两处交互问题 |
| [M2-03c 画布平移与滑杆数值联动](m2-03c-canvas-pan-and-live-values.md) | A | M2-03b | 右键拖动画布，调滑杆时数值即时更新。 | 已通过用户验收 |
| [M2-04 多路渲染与混音](m2-04-multi-voice-mixing.md) | A | M2-03c | 两台振荡器经增益接入 Mixer 试听混音，断开一路只剩另一路，并删除未连接节点。 | 混音技术复核通过，删除问题已在 M2-04b 修复 |
| [M2-04b 删除节点时保护锁定连线](m2-04b-locked-mixer-connections.md) | A | M2-04 | 删除跨锁定层连线的节点时拒绝整批提交。 | 技术验收通过，待用户确认 |
| [M2-04c 一出多连共用渲染实例](m2-04c-shared-render-node-fan-out.md) | A | M2-05 验收 | 同一个节点给多条线送信号，接入 Mixer 的两路仍会求和。 | 技术验收通过，待用户确认听感 |
| [M2-05 节点分类与基础振荡器](m2-05-module-palette-categories.md) | A | M2-04b 验收 | 从「声源」添加三角波、方波或锯齿波，接入现有混音路径并试听。 | 技术验收通过，待用户确认听感 |
| [M2-06 无限点阵画布与滚轮缩放](m2-06-infinite-dot-canvas.md) | A | M2-04c 验收 | 画布无滚动条，右键平移、滚轮缩放后可继续放置和接线。 | 技术验收通过，待用户最终验收 |
| [M2-06b 画布空白区域可放置节点](m2-06b-place-nodes-across-viewport.md) | A | M2-06 | 在整个可见点阵范围点击放置或拖入模块。 | 用户验收通过 |
| [M2-07 节点锁定与解锁](m2-07-node-locking.md) | A | M2-06b 验收 | 从节点卡片锁定单个节点，参数和连线得到保护。 | 已实现，待用户验收 |
| [M2-08 撤销与重做](m2-08-undo-and-redo.md) | A | M2-07 验收 | Ctrl+Z 和 Ctrl+Y 撤销或重做画布编辑。 | 常用流程及默认参数返修通过技术验收 |
| [M2-08b 撤销使用默认参数的编辑](m2-08b-undo-default-parameters.md) | A | M2-08 实现 | Mixer 从默认两路增加后可以撤销及重做。 | Tech Leader 技术验收通过 |
| [M2-09 导出菜单与 SoundGraph 工程文件](m2-09-export-menu-and-soundgraph-file.md) | A | M2-08 验收 | 展开选择导出用途，保存并重新打开 `.soundgraph` 工程。 | 正常流程及损坏文件返修通过技术验收 |
| [M2-09b 识别结构损坏的工程文件](m2-09b-reject-malformed-projects.md) | A | M2-09 实现 | 缺字段或结构有误时显示提示，原工程可继续使用。 | Tech Leader 技术验收通过 |
| [M2-10 音频导出格式与音质](m2-10-audio-export-quality.md) | A | M2-09 验收 | 选择 WAV 或 MP3 和质量档位，导出实际采用该设置的文件。 | 格式和音质技术复验通过 |

## 基础节点和工程编辑

本节列出 M2-11 至 M2-34。后续的声音图兼容和执行计划工作见 [SoundGraph 升级任务](#soundgraph-升级任务)。

| 编号 | 负责人 | 前置任务 | 交付与验收 | 状态 |
| --- | --- | --- | --- | --- |
| [M2-11 白噪声与粉红噪声](m2-11-noise-sources.md) | A | M2-10、M2-04c | 添加两种噪声，固定种子可复渲染。 | 技术复验通过，待确认听感 |
| [M2-12 低通、高通、带通与陷波](m2-12-basic-filters.md) | A | M2-11 | 扫动频率，试听四种滤波并核对频段。 | 静态滤波通过技术复验 |
| [M2-12b 滤波参数包络参与渲染](m2-12b-filter-parameter-automation.md) | A | M2-12 静态滤波复验 | 通过 SDK 设置包络，试听和导出的滤波参数按时间变化。 | 技术复验通过，待确认听感 |
| [M2-13 参数均衡](m2-13-parametric-eq.md) | A | M2-12 | 提升或衰减噪声的选定频段。 | 技术复验通过，待确认听感 |
| [M2-14 失真与饱和](m2-14-distortion-and-saturation.md) | A | M2-12 | 调 Drive，试听失真和饱和的音色变化。 | 技术复验通过，待确认听感 |
| [M2-15 延迟](m2-15-delay.md) | A | M2-12 | 比较两档延迟的回声间隔。 | 有反馈与普通导出通过复验 |
| [M2-15b 零反馈回声时刻与静音尾音](m2-15b-delay-timing-and-silent-tails.md) | A | M2-15、M2-16 | 零反馈回声在设定时刻，全程静音仍禁用导出。 | 技术验收通过，待用户试听 |
| [M2-16 混响](m2-16-reverb.md) | A | M2-15 | 给短音加混响，导出并核对尾音。 | 尾音、旁路、重复渲染通过复验 |
| [M2-17 压缩与限幅](m2-17-compressor-and-limiter.md) | A | M2-14 | 处理强弱变化并核对限幅后的导出峰值。 | 压缩强弱与限幅上限通过复验 |
| [M2-17b 压缩与限幅的处理延迟及导出结尾](m2-17b-dynamics-render-end.md) | A | M2-17 | 自动导出保留处理后较晚到达的短脉冲。 | 短音与 M2-17c 返修通过技术复验 |
| [M2-17c 自动导出上限与 SDK 渲染时长](m2-17c-export-duration-contract.md) | A | M2-17b 常用样例复验 | 按实际帧数判断自动导出上限，保留 SDK 请求时长。 | 技术验收通过，待用户确认 |
| [M2-18 参数包络与短音](m2-18-envelope-editing.md) | A | M2-12b、M2-32c | 在卡片上编辑参数曲线，试听短音起伏并核对自动导出时长。 | 两点包络与 M2-18b 返修通过技术复验 |
| [M2-18b 已有包络的归零点编辑](m2-18b-envelope-actual-silence.md) | A | M2-18 两点包络复验 | 旧工程有多个尾部零点时，拖动圆点能改变自动导出时长。 | 技术验收通过，待用户确认 |
| [M2-19 LFO 与控制连线](m2-19-lfo-and-control.md) | A | M2-18 | 用一条控制线让参数周期变化。 | 基本流程和 M2-19b 返修均通过技术复验 |
| [M2-19b LFO 削波与控制输入校验](m2-19b-modulation-level-and-connection.md) | A | M2-19 基本流程复验 | 调制保持在原电平内，提交和打开时拒绝双控制源。 | 技术验收通过，待用户确认 |
| [M2-20 触发、门控与工程时间线](m2-20-triggers-and-timeline.md) | A | M2-18b、M2-19b | 在工程中设置多个触发点并导出核对。 | 基本调度通过，时长和撤销转入 M2-20b |
| [M2-20b 门控导出时长与同刻事件撤销](m2-20b-gate-timing-and-undo.md) | A | M2-20 基本调度复验 | 时长反映实际发声区间，撤销恢复同刻事件原顺序。 | 原用例通过，其他节点锁定时的撤销转入 M2-20c |
| [M2-20c 时间线撤销与其他锁定目标](m2-20c-timeline-undo-locked-target.md) | A | M2-20b | 撤销未锁定目标的编辑时保留其他锁定目标的事件。 | 技术验收通过 |
| [M2-21 单声道、立体声与声像](m2-21-stereo-routing.md) | A | M2-10、M2-12 | 试听左右声像，导出单双声道 WAV。 | WAV 声道通过复验，显示转入 M2-21b |
| [M2-21b 导出面板声道显示](m2-21b-export-channel-display.md) | A | M2-21 WAV 声道复验 | 导出面板正确显示 WAV 和 MP3 的声道。 | 技术验收通过，待用户确认 |
| [M2-22 WAV、MP3 导入与采样播放器](m2-22-sample-player.md) | A | M2-21、M2-16 | 导入真实 WAV 或 MP3，接线试听并导出。 | 同会话导入与导出通过，素材误绑定转入 M2-22b |
| [M2-22b 防止旧工程误绑定新素材](m2-22b-sample-binding-isolation.md) | A | M2-22 | 跨会话旧素材缺失时，新导入素材不会被旧节点误用。 | 旧图隔离通过，素材历史转入 M2-22c |
| [M2-22c 撤销与重做恢复采样素材](m2-22c-sample-binding-history.md) | A | M2-22b、M2-23 | 撤销与重做时，节点和声音素材恢复到同一状态。 | 技术验收通过 |
| [M2-23 工程素材的保存与重开](m2-23-portable-project-assets.md) | A | M2-09、M2-22b | 重新打开带采样素材的工程并继续编辑。 | 跨会话重开与文件保护通过 |
| [M2-24 峰值表、波形与频谱](m2-24-audio-monitoring.md) | A | M2-21、M2-12 | 在试听中检查峰值、波形和频谱。 | 主流程复验通过，初始化清理转入 M2-24b |
| [M2-24b 试听监测初始化失败时释放支路](m2-24b-monitor-setup-cleanup.md) | A | M2-24 | 初始化失败时立即断开分析支路，试听可继续。 | Tech Leader 复验通过 |
| [M2-25 声层分组与单独试听](m2-25-layers-and-solo.md) | A | M2-07、M2-20、M2-21 | 整理、锁定和单独试听声层。 | 界面与 WAV 通过，锁授权和上下文返修已复验 |
| [M2-25b 声层锁授权与批量命令校验](m2-25b-layer-lock-authorization.md) | A | M2-25 | 拒绝未授权解锁和批量绕过，保留编辑器解锁和撤销。 | Tech Leader 复验通过 |
| [M2-25c 独奏试听的音频上下文管理](m2-25c-solo-preview-context-lifecycle.md) | A | M2-25 | 反复独奏复用播放环境，切换工程时释放。 | Tech Leader 复验通过 |
| [M2-26 Mixer 端口发现与提交校验](m2-26-mixer-port-validation.md) | A | M2-04、M2-05 | 校验混音器实际输入端口及与锁定节点连接时的缩路。 | Tech Leader 复验通过 |
| [M2-27 工程宏参数](m2-27-macro-parameters.md) | A | M2-18、M2-25、M2-26、M2-45；试用交付 M2-47 | 一个宏同时改多个参数，重开后仍可用。 | 试用参数独立复验通过，待正式功能与格式评审 |
| [M2-27b 单独改一个公开参数时保留其他数值](m2-27b-macro-partial-update.md) | A | M2-45b | 单项编辑保留其他设置，同时保留锁定保护。 | Tech Leader 复验通过 |
| [M2-28 可复现的声音变体](m2-28-seeded-variants.md) | A | M2-11、M2-23、M2-27 试用、M2-47b | 固定种子可复现一组声音，选一份保存。 | 试用主流程和采纳保护均通过独立复验 |
| [M2-28b 防止重复或过期的变体采纳](m2-28b-variant-adoption-queue.md) | A | M2-28 | 重复采纳只执行一次，旧候选保护。 | 独立复验通过 |
| [M2-29 FM 合成节点](m2-29-fm-synth.md) | A | M2-19、M2-26 | 用 FM 调制改变音色，核对边带。 | Tech Leader 复验通过 |
| [M2-30 模态共振节点](m2-30-modal-resonator.md) | A | M2-20、M2-26 | 用短激励听到可控的金属共振。 | Tech Leader 复验通过 |
| [M2-30b 控制模态共振的输出电平](m2-30b-modal-resonator-headroom.md) | A | M2-30 本地实现 | 修复低电平同频输入仍产生削波的问题。 | Tech Leader 复验通过 |
| [M2-31 手动编辑器整体验收](m2-31-manual-prototype-acceptance.md) | A | M2-13、M2-17、M2-23、M2-24、M2-28b、M2-29、M2-30、M2-33、M2-34 | 从空图做一个多层声音，保存、重开并导出。 | 技术复验通过，待听感确认 |
| [M2-32 自动与手动音频导出时长](m2-32-audio-export-duration.md) | A | M2-10 格式导出复验 | 有限工程自动导出到结束，持续声按用户输入的时长导出。 | 常用流程通过技术复验 |
| [M2-32b 自动时长与当前工程一致](m2-32b-natural-end-and-export-revision.md) | A | M2-32 实现 | 末尾静音不延长文件，导出窗口随工程修订更新。 | 原返修用例通过，新增边界待 M2-32c |
| [M2-32c 切换工程后的导出与全程静音](m2-32c-export-project-switch-and-silence.md) | A | M2-32b 原用例复验 | 切换工程时更新导出窗口，全程静音时提示。 | 通过技术复验，窗口内撤销已复验 |
| [M2-33 节点详情、命名与画布操作](m2-33-canvas-selection-and-editing.md) | A | M2-06b、M2-07、M2-08b | 卡片调参、右键精调与重命名，单选和框选后可复制、批量删除或清空。 | 详情、命名与清空撤销通过复验 |
| [M2-33b 恢复导出窗口内的撤销与重做](m2-33b-export-undo-shortcut.md) | A | M2-33 | 打开导出窗口后可撤销断开输出，自动时长同步恢复。 | 技术复验通过 |
| [M2-33c 固定画布与模块列表滚动](m2-33c-fixed-canvas-and-node-library.md) | A | M2-33 | 模块列表滚到底后仍可拖放到固定的画布。 | 构建版复验通过 |
| [M2-34 退役 Engine Lab](m2-34-retire-engine-lab.md) | A | M2-24 | 删除旧实验页，ANAE 编辑器成为默认入口，测试与 CLAP 可独立运行。 | 默认入口与单独运行通过，并行缓存转入 M2-34b |
| [M2-34b 隔离编辑器与 CLAP 的开发缓存](m2-34b-isolate-vite-dev-cache.md) | A | M2-34 | 两个开发服务并行运行时，编辑器刷新后仍可操作。 | Tech Leader 复验通过 |

## SoundGraph 升级任务

| 编号 | 负责人 | 前置任务 | 交付与验收 | 状态 |
| --- | --- | --- | --- | --- |
| [M2-35 旧版 SoundGraph 兼容性基线](m2-35-legacy-soundgraph-baseline.md) | A | M2-25b、M2-25c、M2-26 | 复验旧工程读写、错误提示和真实 WAV。 | Tech Leader 复验通过 |
| [M2-36 为渲染器生成接线表](m2-36-webaudio-graph-routing.md) | A | M2-35 | 把声音图的节点与连线整理成供渲染器查询的表。 | 随 M2-36b 通过独立复验 |
| [M2-36b 按节点和端口分别索引接线](m2-36b-routing-endpoint-key-collision.md) | A | M2-36、M2-37 本地实现 | 区分不同端点，恢复受影响图的时长分析。 | Tech Leader 复验通过 |
| [M2-37 让试听和导出共用接线表](m2-37-webaudio-routing-integration.md) | A | M2-35、M2-36 自测 | 试听、时长和导出共用接线查询，核对旧工程的 WAV。 | Tech Leader 复验通过 |
| [M2-38 修正图校验对输入端口的判重](m2-38-graph-input-endpoint-validation.md) | A | M2-36b 定向测试 | 合法的不同端点均可连线，实际重复输入仍会被拒绝。 | Tech Leader 复验通过 |
| [M2-39 生成声音图的内部执行计划](m2-39-internal-execution-plan.md) | A | M2-36b、M2-38 自测 | 按依赖顺序生成只读计划，覆盖非法图和旧工程回归。 | Tech Leader 复验通过 |
| [M2-40 补齐执行计划的渲染快照](m2-40-execution-plan-snapshot.md) | A | M2-39 | 计划保存渲染所需的独立图快照。 | Tech Leader 复验通过 |
| [M2-40b 让执行计划的嵌套快照在类型上只读](m2-40b-snapshot-deep-readonly-types.md) | A | M2-40 本地实现 | 类型检查拒绝写入快照内部，保留运行时冻结。 | Tech Leader 复验通过 |
| [M2-41 实测执行计划与现有 Web Audio 路径的输出](m2-41-plan-webaudio-comparison.md) | A | M2-40 | 从计划快照渲染，核对旧路径的 WAV 和后端诊断。 | 音频与诊断专项通过 |
| [M2-42 验证同一计划的两次播放彼此独立](m2-42-plan-render-isolation.md) | A | M2-41 | 停止一路时另一路仍播放，交错离线输出与独立基线相同。 | 运行隔离专项通过 |
| [M2-43 让 Web Audio 读取编译好的执行计划](m2-43-render-plan-adapter.md) | A | M2-40b、M2-30b | 从计划的顺序构建信号，核对旧路径的真实输出和诊断。 | Tech Leader 复验通过 |
| [M2-44 将执行计划接入编辑器的正常试听与导出](m2-44-editor-compiled-render-entry.md) | A | M2-43 | 默认编辑器消费计划，旧工程试听和 WAV 对照通过。 | Tech Leader 复验通过 |
| [M2-44b 保持无输出工程的渲染错误一致](m2-44b-render-output-diagnostic.md) | A | M2-44 本地实现 | 两条路径的请求校验和错误码一致。 | Tech Leader 复验通过 |
| [M2-45 用同一份能量脉冲子图渲染两个调用点](m2-45-source-subgraph-prototype.md) | A | M2-44b 自测 | 子图精确展开，两份实例可在现有渲染器输出。 | Tech Leader 复验通过 |
| [M2-45b 修复子图展开的标识与直接输出](m2-45b-subgraph-ids-and-output.md) | A | M2-45 原型 | 展开生成合法标识，并支持实例直连输出。 | Tech Leader 复验通过 |
| [M2-46 验证子图工程的候选保存格式](m2-46-candidate-project-subgraphs.md) | A | M2-45b、M2-27b | 样例保存重开并保持语义与 WAV，供格式评审。 | 候选通过，坏输入由 M2-46b 补齐 |
| [M2-46b 拒绝损坏的候选工程并补齐可复跑样例](m2-46b-candidate-input-validation.md) | A | M2-46 | 在读取阶段拒绝坏数据，自动测试依赖随仓库提供的夹具。 | Tech Leader 独立复验通过 |
| [M2-47 在试用编辑器打开和试听子图工程](m2-47-editor-subgraph-trial.md) | A | M2-46b | 候选文件打开后保留两个可识别的子图调用，并能播放和导出。 | 试用范围复验通过 |
| [M2-47b 防止试用保存丢失编辑内容](m2-47b-trial-save-guard.md) | A | M2-47 | 阻止有损保存并复验旧工程。 | 独立复验通过 |
| [M2-48 子图正式工程格式与迁移评审](m2-48-editor-project-format-review.md) | A、B | M2-47b | 提交格式契约、兼容矩阵和迁移验证。 | 合法样例复验通过，正式入口由 M2-49 准备 |
| [M2-48b 拒绝有损迁移和损坏字段](m2-48b-formal-migration-validation.md) | A | M2-48 | 提前拒绝旧有损候选，校验名称、绑定与素材结构。 | 原复现通过，子图内采样边界转 M2-49 |
| [M2-49 正式工程试运行](m2-49-formal-project-pilot.md) | A、B | M2-48b | 试验顶层采样和纯 DSP 子图共存，验证各版本工程读写。 | 隔离验证通过 |
| [M2-50 从节点封装和复用子图](m2-50-author-reusable-subgraph.md) | A | M2-45b、M2-27、M2-31 | 在第二份工程复用自己封装的子图并调参。 | 单定义主流程复验通过 |
| [M2-50b 多份自制子图共存](m2-50b-subgraph-export-identity.md) | A | M2-50 | 不同子图可共同导入和保存，坏文件有诊断。 | 原复现通过，输出与条目校验转 M2-50c |
| [M2-50c 子图输出身份和导入校验](m2-50c-subgraph-output-identity.md) | A | M2-50b | 不同输出有不同 ID，文件诊断明确。 | 独立复验通过 |
| [M2-51 Core／SDK 升级交接](m2-51-core-sdk-upgrade-handoff.md) | A、B | M2-31、M2-49、M2-50 | 验收清单、SDK 和测试替身回归、Agent 前置基线。 | SDK 复验通过，样例已由 M2-51b 移植 |
| [M2-51b 可移植 SDK 交接](m2-51b-portable-sdk-handoff.md) | A、B | M2-51、M2-50b | 不依赖历史本地样例即可复跑。 | 独立技术复验通过，待 B 审阅 |
| [M2-52 v4 正式接入](m2-52-formal-project-editor-entry.md) | A、B | M2-49、M2-51b、ADR 0005 | 正常编辑器显式打开与另存，旧工程回归。 | 验收材料与旧工程回归通过，接线待审批 |
| [M2-53 自动保存并恢复上次工程](m2-53-last-project-recovery.md) | A，B 接入 | M2-23、M2-35 | 刷新和重开后恢复声音图、布局和素材。 | 已规划 |

## ANAE Agent 原型

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M4-01 Agent 后端与模型适配](m4-01-agent-service.md) | A | Core 技术稳定性验收、M2-31、M4-01b，主开发由项目负责人确认 | 真实建议、界面来源和单终态独立复验通过，本机日志待 M4-01c。 |
| [M4-01b 取消与提交一致性](m4-01b-agent-commit-boundary.md) | A | M4-01 本地验证 | 取消、超时和真实提交事件已通过独立复验。 |
| [M4-01c 本机真实 Agent 任务日志](m4-01c-local-agent-task-logging.md) | A | M4-01、M4-20 | 本机任务创建、终态和失败码可按任务 ID 排查。 |
| [M4-02 模块发现与受限建图](m4-02-agent-tool-calling.md) | A | M4-01、M2-26 | 真实建议链路已接入正常画布；脚本化来源自测通过，真实来源由 M4-01 验证。 |
| [M4-03 草稿、应用与自动提交](m4-03-draft-and-commit.md) | A | M4-02、M2-08 | 真实草稿的试听、应用一次与一次撤销已独立复验；自动提交待后续。 |
| [M4-03b 草稿过期与在途取消](m4-03b-draft-lifecycle.md) | A | M4-02／03／04 脚本化链路 | 原两处问题独立复验通过，并行请求提示归 M4-03c。 |
| [M4-03c 并行请求状态隔离](m4-03c-agent-request-isolation.md) | A | M4-03b | 已独立复验旧请求的提示与新草稿隔离。 |
| [M4-04 Agent 真实渲染与 DSP 测量](m4-04-render-and-dsp.md) | A | M4-03、M2-24 | 两组真实来源 WAV 已独立复算，峰值和 RMS 减半，应用后同草稿，撤销逐字节恢复。 |
| [M4-05 参考音频与模型听评](m4-05-multimodal-audio.md) | A | M4-04、M2-22 | 用参考音频和生成片段改善下一次编辑。 |
| [M4-06 多轮编辑与锁定保护](m4-06-multi-turn-and-locks.md) | A | M4-04、M2-25、M2-27 | 保留手调和锁定内容，多轮修改工程。可选的模型听评由 M4-05 验收。 |
| [M4-07 真实任务事件、取消和恢复](m4-07-task-events-and-recovery.md) | A | M4-04、M4-06、M4-14 | 真实操作可观察、可取消、可重放。 |
| [M4-08 Agent 原型整体验收](m4-08-agent-prototype-acceptance.md) | A | M4-07、M4-15、M2-31 | 自然语言生成多层声音，可手调、复听和导出。 |
| [M4-08b 建图前拆分声音设计](m4-08b-washer-workbench.md) | A | M4-04b、M4-08、M4-15 | 显示真实模型提出且已校验的声层计划。 |
| [M4-08c 按声层制作和显示画布草稿](m4-08c-agent-render-feedback.md) | A | M4-08b | 把实际草稿操作与声层对应，逐层显示进度。 |
| [M4-08d 渲染检查和陌生机械声验收](m4-08d-mechanical-sound-acceptance.md) | A | M4-08b、M4-08c | 用五秒音频验证计划，再检查局部调参和陌生机械声。 |

## Advanced 与原型交接

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M4-09 CLAP 接入实际音频](m4-09-clap-runtime-scorer.md) | A | M4-08、M1-02 | 核对文字、CLAP 分数与实际音频版本。 |
| [M4-10 有预算的音频参数搜索](m4-10-bounded-optimizer.md) | A | M4-09、M1-04、M2-28 | 限定搜索次数和参数范围，可试听每个候选。 |
| [M4-11 Advanced 模式与候选对照](m4-11-advanced-mode.md) | A | M4-10、M4-03 | 在同一编辑器切换模式、比较并采纳候选。 |
| [M4-12 基准、盲听与效果结论](m4-12-benchmark-and-listening.md) | A | M4-11、M4-16、M1-05 | 用留出样例和盲听比较初始、参数优化和结构优化的真实效果。 |
| [M4-13 整体原型验收与 Studio 交接](m4-13-prototype-handoff.md) | A、B | M2-31、M4-08、M4-12 | 交接可运行基线、公共接口和示例。 |

## Agent SDK、声音程序复用与交付

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M4-14 Agent SDK 与任务事件契约](m4-14-agent-sdk-contract.md) | A，B 评审 | M4-01 本地服务、M4-01b | SDK 本地正常路径独立复验通过，缺口恢复待 M4-14b。 |
| [M4-14b 事件跳号与连续游标](m4-14b-agent-event-cursor.md) | A，B 评审 | M4-14 | 跳号、补齐与空页的连续游标已独立复验。 |
| [M4-14c 同页重复事件计数](m4-14c-event-duplicate-count.md) | A | M4-14b | 同页重复事件只交付一次，计数准确。 |
| [M4-15 从空画布生成声音图](m4-15-generate-soundgraph.md) | A | M4-01 真实连通、M4-04、M4-14b | 一句话生成可试听、手调、保存的声音图。 |
| [M4-16 音频反馈驱动结构优化](m4-16-structure-optimization.md) | A | M4-10、M4-15 | 候选用真实音频比较，结构修改遵守授权和预算。 |
| [M4-17 Agent 子图封装与模块复用](m4-17-agent-subgraph-reuse.md) | A，B 评审 | M4-08、M2-50c；正式入口依赖 M2-52 | 从一个工程封装，在另一个工程发现并调用子图。 |
| [M4-18 声音资产、变体与用户库](m4-18-sound-asset-library.md) | A、B | M4-17、M2-28 | 资产可带依赖导出，在新工程重开并按种子复现。 |
| [M4-19 Agent 发布准备](m4-19-agent-release-readiness.md) | A、B | M4-13、M4-18、M3-05 | 第三方按文档接入，复跑离线演示与授权真实案例。 |
| [M4-20 模型服务设置与密钥恢复](m4-20-provider-settings-persistence.md) | A，B 评审 | M4-01 文本适配、M4-14b | 本机刷新和重启恢复已用替身复验。实际密钥连接由项目负责人在本机发起。 |

## 多模态声音设计

待媒体接口评审和真实文本补验后推进。视频预留输入角色，图片与参考音频通过后再单独验证视频。

| 编号 | 任务 | 通过条件 |
| --- | --- | --- |
| M4-21 | [多模态 Provider 与输入契约试验](m4-21-multimodal-provider-context.md) | 记录 Qwen 支持的组合与工具路径，复验旧文本客户端。 |
| M4-22 | [图片引导生成和局部改图](m4-22-image-to-soundgraph.md) | 图片生成可编辑声音，用一张材质图修改目标处理链。 |
| M4-23 | [参考脚步与四种材质变体](m4-23-material-footstep-variants.md) | 钢板、木板、泥土、碎石候选共享源节奏，可分别试听、调参和导出。 |
| M4-24 | [场景图片引导空间声效](m4-24-visual-space-acoustics.md) | 在固定声源与材质下比较两个空间，以实际 WAV 验证区别。 |

## 正式 Studio 与插件工作台

Developer B 可以在批准的契约上提前准备 Mock、主题、交互原型和插件示例。M4-13 确认交接后接入正式 Studio。M3-06 使用 M6-01 的插件示例验收。

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M3-01 Studio 与 Mock](sk-020-studio-mock.md) | B | Mock 可先用批准的 Runtime 契约，正式接入等 M4-13 | 独立启动，完成一次改参和事件重放。 |
| [M3-02 接入双运行时](sk-030-runtime-integration.md) | A、B | M0-02、M1-01、M3-01 | 同一界面对 Mock 和真实引擎执行相同编辑，真实模式可试听。 |
| [M3-03 正式 Studio 节点画布](m3-03-studio-canvas.md) | B | M3-02、M2-31 | 正式 Studio 自由摆点、连线、锁定并真实试听。 |
| [M3-04 Studio 工程、试听与监测](m3-04-studio-project-workflow.md) | B | M3-03、M2-31 | 重开原型工程，接入撤销、试听、监测和导出。 |
| [M3-05 Studio 的 Agent 画布反馈](m3-05-studio-agent-workflow.md) | B，A 评审 | M3-03、M4-08、M4-11 | 用真实事件展示 Agent 操作、候选和差异。 |
| [M3-06 插件开发与诊断工作台](m3-06-plugin-workbench.md) | B，A 评审 | M3-02、M6-01 | 校验插件清单，调参、试听并显示诊断。 |
| [M3-07 正式 Studio 整体验收](m3-07-studio-acceptance.md) | B、A | M3-04、M3-05 | 在正式 Studio 验收手动、Agent 和 Advanced。 |

## 开源发布与后续适配

M6-08 对应首个开源版本。FL Studio 分轨导入有独立验收。M6-09 和 M6-10 在首版发布后推进。跨平台 Runtime 与 VST3 见[长期产品阶段](../../ROADMAP.md#长期产品阶段)。

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M6-01 官方插件与可运行插件示例](m6-01-official-and-example-plugins.md) | B，A 评审 | M4-13、M3-02 | 同一注册表发现、试听和渲染官方与示例插件。 |
| [M6-02 领域包与授权示例工程](m6-02-domain-packs.md) | B，A 评审 | M4-13、M6-01 | 不同用途各有授权样例、宏和可调配方。 |
| [M6-03 WAV 分轨与参数清单](m6-03-wav-stems.md) | B，A 评审 | M4-13、M2-25 | 导出对齐的分轨、混音和参数清单。 |
| [M6-04 FL Studio 分轨导入验证](m6-04-flstudio-adapter.md) | B，A 评审 | M6-03、M3-04 | 在经过实测的版本导入相同分轨。 |
| [M6-05 插件本地打包、校验与发布流程](m6-05-plugin-packaging.md) | B，A 评审 | M3-06、M6-01 | 打包并在干净环境显式注册一个插件。 |
| [M6-06 公开文档与快速上手](m6-06-public-docs.md) | A、B | M3-07、M6-02、M6-05 | 新用户可照文档建图、试听、导出和注册插件。 |
| [M6-07 持续集成与发布候选回归](m6-07-continuous-integration.md) | A、B | M3-07、M4-12、M6-01 | 干净环境自动回归契约、构建和关键流程。 |
| [M6-08 许可核查与首个开源发布](m6-08-release-review.md) | A、B，用户批准发布 | M6-05、M6-06、M6-07 | 从发布候选安装，核对许可及版本后由用户批准发布。 |
| [M6-09 可编辑的 FL Studio 工程可行性](m6-09-editable-flstudio-feasibility.md) | B，A 评审 | M6-04、M6-08 | 实测模板、Patcher 和可编辑工程能否继续修改。 |
| [M6-10 下一种 DAW 适配验证](m6-10-additional-daw-adapter.md) | B，A 评审 | M6-03、M6-08 | 选定下一种 DAW 后实测分轨和参数映射。 |

## 规划卡与验收

- 开工前核对已验收的前置任务、实际基线和允许改动的路径。规划卡中的接口方案由对应维护者评审确认。公共接口变更一起更新 Schema、类型、示例、测试与文档。破坏性变更按仓库规则双人评审，架构决定记入 ADR。
- M2、M4、M5 的用户功能都在 ANAE 编辑器验收。M3 在正式 Studio 或 Workbench 验收。新增节点统一检查模块可发现、卡片参数带单位和范围、端口可连接、播放与导出走同一渲染逻辑。
- 下列命令可检查现有原型、契约和 ANAE 编辑器。服务、Studio、Workbench 或适配器新增的入口与测试命令在各卡开工时确认，交付时记录实际使用的命令、结果及人工复验方式。

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm run build:editor
npm run build
```

[SK-000](sk-000-architecture.md) 保留为共同契约评审记录。[SK-010](sk-010-core.md) 保留历次 Core、试听与导出的验收细节。A 从[开发路线](../developer-a-roadmap.md)查看顺序，B 在原型验收后从[交接单](../developer-b-handoff.md)接手。
