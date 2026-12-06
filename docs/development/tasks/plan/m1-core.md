# M1 · ANAE Core

M1 交付能稳定发声、能改参数的引擎。运行在浏览器的早期作品用来验证引擎。Developer A 负责 Core、SDK 和渲染。已有的技术结果作为后续任务基线。

## M1-01 · 播放和停止一个声音

已核验技术基线。首条路径于 2026-11-29 实测。

- 交付 Web Audio 播放入口。用户点击试听后能听到纯音和扫频，停止或重播时释放上一段声音。
- 验收点击播放、停止、再播放，并观察是否有旧声音叠加。 [证据](../m0-01-preview.md)

## M1-02 · 注册和发现音频节点

已核验技术基线。依赖 M1-01。

- 交付模块注册与公共查询。调用方能取得模块版本、端口、参数单位、默认值和范围。
- 验收注册一个振荡器并查询描述，接到输出发声。重复注册或传入非法定义会被拒绝。 [证据](../m2-01-module-discovery.md)

## M1-03 · 编辑事务、修订与锁定

现行契约和技术回归已有记录。依赖 M1-02。

- 交付人和 Agent 共用的 SDK 工程命令。多步修改经过整批校验，再生成新的工程修订。
- 验收合法的建点和接线一次生效。越界参数、错误端口、过期修订和锁定范围被拒绝后，原工程保持原值。 [Core 编辑](../m0-02-graph-edits.md) · [节点锁](../m2-07-node-locking.md) · [声层锁](../m2-25b-layer-lock-authorization.md)

## M1-04 · 基础合成、处理与混音

已验证基础节点。依赖 M1-02 与 M1-03。

- 交付振荡器、噪声、滤波、发音包络、调制和混音。参数可通过 SDK 查询和修改。
- 验收用一个声源分两路、再把噪声并入混音。关闭任一路后核对输出，固定种子的噪声可在同一环境复跑。 [基础噪声](../m2-11-noise-sources.md) · [滤波](../m2-12-basic-filters.md) · [混音](../m2-04-multi-voice-mixing.md) · [控制连线](../m2-19-lfo-and-control.md)

## M1-05 · 实时试听与离线 WAV

已核验技术基线。依赖 M1-03 与 M1-04。

- 交付从同一工程走实时试听和离线导出的入口。导出明确使用指定时长、采样率和声道数。
- 验收一份音调工程和一份混音工程。核对频率、帧数、声道和峰值。取消试听后能重新播放，常规导出不会留下旧音源。 [WAV 实验](../m1-01-wav-export.md) · [导出时长契约](../m2-17c-export-duration-contract.md)

## M1-06 执行通用事件连线

M2-R 前置返修，待实施，估计 2–4 个工程日。Programmer 实施，Developer A 评审事件契约，Tech Leader 独立复跑。当前 `anae.gate` 只消费目标指向自身的时间线触发，Renderer 里没有查到可通过事件连线输出并传递触发的执行路径。开工先固定最小平铺参考和失败样例。

2026-12-06，Tech Leader 独立复跑最小失败图的 13 项断言。节点事件连线进入执行计划后，旧渲染路径未触发 Gate，计划渲染报无可用渲染器。时间线触发基线可执行。最小复现已完成，实际事件生产与消费仍待实现。 [首批复验](../../m2-r-first-batch-review.md#m2-r-首批独立复验) · [失败图与读数](../../../../work/m1-06-repro/result.json)

- 在 `packages/anae-core/`、`packages/contracts/`、`packages/soundgraph/`、`packages/renderer-webaudio/` 和必要的模块注册入口补通用确定性事件链。实现至少一个可注册的定时触发生产者和现有 Gate 消费者可执行连线，统一离线与实时调度。具体模块和持久化字段先用失败样例判断。
- 记录支持的事件类别、时间戳、同刻顺序、重复触发、事件数据、未连接、停播和重播。保留现有时间线触发语义以及 0.2.0 的兼容读取。越界时间、错误事件类型和未支持的行为要有诊断。
- 用实际事件轨迹和 Gate 输出 WAV 核对触发时刻、顺序、重复、分发、停止与复播。旧时间线回归继续通过。交付后由 [M2-R-11](m2-r-soundgraph.md#m2-r-11-子图事件输入输出) 接通子图边界。

- **目录证据订正，2026-12-06** 复验指出枚举脚本硬编码旧分组（23 内建/3 插件）并把 `anae.event-source` 误列为插件。现从实际注册来源生成分组：插件组来自 `waveformPlugin.manifest.modules`，其余归 `baseDefinitions`；当前 **24 个内建模块 ID + 3 个随附插件 = 27 个模块 ID（28 个注册定义，sample-player 有 0.1.0/0.2.0 两版）**。枚举输出新增 `groups`/`reconciliation` 与失败退出码，目录测试新增来源对账断言；原始数据与检查见 `work/m2-r-09/registry-enumeration.json`、`work/batch2-20261206/evidence/m1-06/catalog-reconciliation.json`。
- **实现结果，2026-12-06** 新增内建 `anae.event-source@0.1.0`（`atSeconds`／`intervalSeconds`／`count`，确定性无载荷 trigger），Gate 同时消费时间线 trigger 与事件连线；离线渲染、试听、时长分析共用同一事件列表，同刻顺序为时间线先/连线后（后者生效）。事件轨迹：`work/batch2-20261206/evidence/m1-06/event-evidence.json`（12 项检查全过）；Chrome WAV：`wav-analysis.json`（event-driven 与 timeline-baseline、重复 3 次、扇出两 Gate 全部 byte-identical；重复渲染 sha 相同；PCM 窗口 0.1–0.7 s、重复窗口 0.1–0.2/0.3–0.4/0.5–0.6 s；未连接静音）。覆盖越界时间、错误来源类型、未连接、事件 payload 拒绝。`tests/anae-editor/event-connections.test.ts` 12 项通过；模块目录 26→27，plan 路径 9 verified／0 limited／18 unverified。提案见 [M1-06 事件连线](../../../../work/batch2-20261206/proposals/m1-06-event-connections.md)。

- **第二批验收，2026-12-06** M1-06 的普通事件和模块目录独立复验通过。Developer A 批准第二批公共契约。 [复验与批准](../../m2-r-second-batch-closeout-review.md)
