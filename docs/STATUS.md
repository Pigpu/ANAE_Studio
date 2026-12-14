# ANAE Studio 当前状态

2026-12-14 · **M3-04 Sound Planning 已由 Programmer 完成自测，待 Tech Leader 独立验收。**M3-03 技术验收通过；M3-02g（I-013 同路径编辑保存后历史恢复）已通过 Tech Leader 定向复验；M3-02f（I-010）与 M3-03a（I-011）保持通过。

2026-12-14 · [M3-04 交付报告](development/m3-04-sound-planning.md) · [SoundPlan 契约](contracts/sound-plan.md) · [ADR 0013](adr/0013-sound-plan-driven-authoring.md)

2026-12-14 · [本轮证据](PROGRESS.md) · [M3-02g 报告](development/m3-02g-history-save.md) · [定向返修报告](development/m3-02-m3-03-targeted-repair.md) · [M3-03 交付报告](development/m3-03-script-execution.md)

**M2.5 技术验收通过。M3-01 Model Provider 模拟服务技术复验通过，真实云端及本地模型待实测。**
M3-02 两个关键缺陷已按真实 HTTP 反例修复并自测；M3-03 受控脚本执行、有限自动修复、隔离资源限制、
草稿试听与确认应用已实现。真实模型与人工听评未验证。尚未合并主线。

| 范围 | 结论 |
| --- | --- |
| M1、M2、M2-R | 历史验收基线。 |
| M2.5-12a、15a、15b | 技术复验通过。 |
| M2.5-10a 至 10k | 集成复验完成，10j/10k 独立复验通过。 |
| M3-01 | 统一模型 Provider、BYOK、真实流式对话、执行事件与 Studio 集成；模拟服务技术复验通过，真实模型待实测。 |
| M3-02 | 工程创作历史与 SDK 编程；第一轮复验问题已修复。第二轮 P0 同秒旧历史覆盖、P1 另存为历史同步已修复：持久化 `revision`/`writeId` 版本与临界区 CAS、目标版本交接与冲突保护；真实 HTTP、磁盘核对与浏览器链路通过。 |
| I-010 | P0 旧窗口保存覆盖同会话新消息/恢复已清空历史：普通保存改用本地基础版本，服务器版本变化即拒绝并保留本地内容与冲突诊断；重试同样受保护；另存为单独使用目标版本。真实 HTTP+TS Client+useAgentChat 反例前后均通过。 |
| I-013 | M3-02g P1 同路径编辑保存后历史被误判外部修改：服务端保存返回可信指纹衔接信息，前端普通保存用本地基础版本写回并重新绑定新 SHA；外部替换不被采纳且需显式清空；写失败可用同一版本重试。Tech Leader 反例复跑 sync true、重开历史 ok。 |
| I-011 | P1 隔离不可用时默认继续执行：产品入口默认且不可关闭地要求已验证 AppContainer，探测失败/弱模式统一拒绝（同步/异步一致），不自动修复、不生成草稿、不改工程、无残留；`job_limited` 仅测试显式构造且不产出可应用草稿。 |
| M3-03 | Script Execution：AppContainer lowbox + Job Object 独立执行进程（禁网/只读授权/禁子进程/资源与墙钟上限）、宿主二次校验、结构化诊断与默认 1 次有限自动修复、真实事件执行面板、草稿原生引擎试听、确认后一次可撤销事务应用。Programmer 自测：Python 915 运行 913 通过 2 跳过，Node 817，agent-draft 浏览器 12/12，隔离与宿主复核专项 13/13。M3-02f（I-010）和 M3-03a（I-011）复验通过。M3-02g（I-013）复验通过，M3-02 与 M3-03 联合技术验收通过。 |
| M3-04 | Sound Planning：版本化 SoundPlan 契约（`anae-sound-plan/1`，Schema 0.1 之外的独立格式版本 `1.0`）、宿主校验（单位/范围/唯一性/引用/真实模块与参数/端口/锁/预算）、**计划驱动**的受限操作生成、计划↔候选工程映射核对（`implemented/partial/missing/unsupported`）、`plan.*` 加性事件、计划卡 UI、按运行的 `.anae` 历史计划恢复。新增 `envelope.set` 与 `timeline.add` 两类早已存在于 Core 的操作。Programmer 自测：Python 972 运行 971 通过 1 跳过，Node 856 通过，浏览器 sound-planning 8/8、agent-draft 13/13，`npm run build` 通过，`git diff --check` 干净。真实模型与听评未验证。 |

## 本轮能力边界

- 动态声音**设计**可以完整表达（RPM/Throttle/Load、Material/Speed/Weight、WindSpeed/RainIntensity、事件、状态），但外部参数绑定、外部事件与状态机在受限操作集内仍为 `unsupported`，UI 标「待实现」并给原因；真正的运行时控制留给 M3-10 与 M6。
- 计划是设计目标，不是测量结果。真实音频分析与听感评价属 M3-06 / M3-07。
- 真实模型（BYOK 云端 / 第三方本地）未获得授权凭据，本轮未运行；模拟 Provider 只证明流程。

产品及 SDK 0.3.0，SoundGraph 0.2.0，工程 v4，HTTP v1，执行协议 `anae-execution/1`。详见[版本规则](versioning.md)。
