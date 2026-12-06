# M1-06 普通节点事件执行提案（候选）

2026-12-06 · Programmer 提交 Developer A 评审 · 基线 2a0de26 · 复现起点 [work/m1-06-repro](../../m1-06-repro/README.md)

## 结论

1. 新增可注册的内建模块 **`anae.event-source@0.1.0`**：确定性的定时事件生产者，输出 `eventOut: event`，参数 `atSeconds`（0–30 s，默认 0.1）、`intervalSeconds`（0–10 s，默认 0）、`count`（1–16，默认 1）。事件时间 = `atSeconds + index × intervalSeconds`；`count > 1` 时要求 `intervalSeconds > 0`。无随机源，同一图快照在时长分析、试听和离线渲染得到同一事件列表。
2. Renderer 的 Gate 现在同时消费**时间线 trigger** 和**事件连线**：事件输出经普通 Event 连接驱动 `anae.gate.open/close`。离线渲染、试听和时长分析共用同一编译器与同一事件列表；实时试听仅把同一 signal 调度到 `AudioContext`。
3. 事件语义按以下规则固定，作为评审基线：
   - 事件类别：目前只有无载荷的 `trigger`；一个事件输出可扇出到多个事件输入。
   - 时间戳：相对实例/渲染起点，单位秒；Gate 在 `timeSeconds` 时刻设置 0/1。
   - 同刻顺序：按时间升序；同一时刻先时间线事件（项目顺序）再连线事件（连线项目顺序，再到同一来源的 sequence）；后者生效。Gate 初态为 0。
   - 重复触发：事件源用 `intervalSeconds × count`；同一时刻的重复事件按上述顺序执行。
   - 停播/复播：一次渲染或一次试听会话从同一图快照重新编译，事件列表相同；停止释放节点，复播不继承上次状态。
   - 未连接：事件输入未连接保持静默；事件输出未连接不影响执行；非事件来源连接到事件输入在编译期给出定位诊断。
   - 事件数据：本切片不支持载荷。时间线事件上出现 `payload`/`data` 字段被校验拒绝（`UNSUPPORTED_CAPABILITY`）；事件连线只传时间与序号。
4. 能力查询加**加性**字段 `ExecutionCapabilities.nodeEvents`：`status: "supported"`，`eventData.status: "unsupported"` 与诊断；时间线 `parameter.set` 仍为 unsupported。
5. SoundGraph 0.2.0、工程 v4 和既有时间线触发语义不变；新模块只是注册项，没有新增持久化字段。模块目录从 26 个增为 27 个（plan 路径 9 verified／0 limited／18 unverified，legacy 27 unverified），gate 从 limited 改为 verified。

## 失败样例与诊断

| 场景 | 结果 |
| --- | --- |
| 两个事件源同刻开/关 | Gate 事件按时间线先、连线后的稳定顺序；后者生效（测试固定 trace） |
| 重复事件源 | 3 次 open（0.1/0.3/0.5）与 3 次 close（0.2/0.4/0.6）与六条 timeline trigger 的 WAV 逐字节一致 |
| 一个来源扇出两个 Gate | 两个 Gate 的同刻事件都执行，WAV 与平铺时间线一致 |
| 事件输入未连接 | Gate 保持关闭，时长 0 s；图可执行 |
| 事件源 `atSeconds` 越界/非有限 | `INVALID_GRAPH`，定位到节点与参数 |
| 音频输出接到事件输入 | 校验拒绝；绕过校验时编译期 `UNSUPPORTED_CAPABILITY: ... is not an event producer` |
| 事件载荷 | `UNSUPPORTED_CAPABILITY`，说明本切片不支持 event payload |

## 证据

- 事件轨迹与共享编译：`work/batch2-20261206/evidence/m1-06/event-evidence.json`（12 项检查全过：timeline/legacy/plan 轨迹一致、重复/扇出/未连接/时长/导出/试听/复播）。
- Chrome WAV：`work/batch2-20261206/evidence/m1-06/wav-analysis.json`（3 组对照 byte-identical、重复渲染 sha 相同、PCM 窗口 0.1–0.7 s、重复窗口 0.1–0.2/0.3–0.4/0.5–0.6 s、未连接静音）。
- 自动测试：`tests/anae-editor/event-connections.test.ts`（12 项）。

## 需要 Developer A 评审的决定

1. `anae.event-source` 的模块名、参数集合与范围；是否允许 `count>1 && interval=0`（当前拒绝）。
2. 同刻优先级「时间线先于连线」是否正确；是否需要显式事件优先级字段。
3. 事件载荷、事件类型扩展（如 note/parameter change）应如何进入公共契约；当前只承诺无载荷 trigger。
4. `ExecutionCapabilities.nodeEvents` 形态与后续子图事件边界、M2-R-14 能力目录的关系。
5. Gate 事件输入的 requiredness（当前可选）；未连接是否允许正式发布，还是仅画布草稿允许。
6. 实时试听的验证边界：目前用共享编译 + 假上下文验证调度一致，未做可听监听的客观指标。

## 回退

删除 `anae.event-source` 注册与 renderer 的 event-source 分支、Gate 的连线事件合并、`nodeEvents` 能力字段后，事件连线回到“校验可过、执行不支持”，旧时间线触发与 26 模块目录完全不变。

## M1-06 收尾补充：目录证据订正

复验指出枚举脚本硬编码旧分组阈值（23 内建/3 插件）并把内建 `anae.event-source` 列入插件来源。现从实际注册入口生成分组：插件组来自 `waveformPlugin.manifest.modules`，其余默认归 `baseDefinitions`；当前 24 个内建模块 ID + 3 个随附插件 = 27 个模块 ID（28 个注册定义，sample-player 0.1.0/0.2.0）。枚举输出 `groups` 与 `reconciliation`（计数相加、清单一致、每定义恰好一个来源、event-source 内建、分组覆盖定义），任一布尔失败退出码 1；目录测试新增同一来源对账断言，矩阵同步订正。
