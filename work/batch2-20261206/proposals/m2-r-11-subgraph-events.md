# M2-R-11 子图事件输入输出提案（候选）

2026-12-06 · Programmer 提交 Developer A 评审 · 基线 2a0de26

## 结论

复用 M1-06 的事件执行和 07 的端口映射，事件可以跨子图边界：

1. **外部事件 → 子图内部**：宿主节点的事件输出连接到 `call.<eventIn>` 后，展开为到内部事件输入的连接；一个事件输入端口映射多个内部事件输入时，宿主连接按端口 targets 顺序展开成多条内部连接。
2. **子图内部 → 外部节点**：定义内的事件输出（如 `anae.event-source.eventOut`）作为子图事件输出 `call.<eventOut>` 的 source；宿主到该输出的连接展开为从内部事件源出发的连接。子图再连下一个子图的事件输入同样成立。
3. **timeline 指向子图事件输入**：宿主 timeline trigger 指向 `call.<eventIn>` 时，展开为指向内部 event input 的普通 timeline trigger；端口扇出到多个内部目标时按 targets 顺序生成多个事件，id 用稳定函数 `subgraphTimelineEventId(callId, eventId, index)`。时间、宿主项目顺序保持；同刻语义延续 M1-06（timeline 先于连线，后者生效）。指向 audio/control 输入的 timeline 事件仍拒绝；`parameter.set` 跨边界留到 M2-R-12/自动化范围（当前诊断点名 M2-R-12）。
4. SoundGraph、RenderRequest、工程 v4 与端口格式不变；展开后的图是普通节点+普通连线+普通 timeline，因此渲染器无需子图专用分支。
5. 能力声明：`ExecutionCapabilities.nodeEvents` 的说明改为“事件可跨子图边界”，仍声明 payload 不支持；gate 与 event-source 的行为记录写明子图边界已有实测证据（plan 路径）。

## 事件轨迹/WAV 证据（Chrome 158，48 kHz 单声道，plan 适配器）

| 对照 | 结果 |
| --- | --- |
| 外部事件源 → call 内部 Gate vs 平铺事件驱动 | WAV byte-identical，Gate 轨迹一致（0.1 open / 0.7 close） |
| call 内部事件源 → 外部 Gate vs 平铺 | byte-identical，轨迹一致 |
| 子图事件输出 → 第二个子图事件输入 → 内部 Gate vs 平铺 | byte-identical |
| timeline 指向 call 事件输入 vs timeline 直接指向 Gate | byte-identical；展开后 timeline 目标全部是 `sg-` 内部节点 |
| 同刻 timeline open + 连线 close | 稳定顺序：timeline 先、连线后，最终关闭 |
| 事件输出扇出多个外部目标 | 两个 Gate 同刻执行 |
| 未连接事件输入 | 保持静音，可执行 |
| v4 保存重开（定义+事件连接） | 图与展开结果逐字段一致，轨迹一致 |
| 预览复播 | 同一图快照两次试听轨迹一致，stop 释放 |

证据：`work/batch2-20261206/evidence/m2r11/analysis.json`（4 组 WAV 全部 byte-identical、轨迹一致、展开稳定、时间线重写指向内部）；自动测试 `tests/anae-editor/subgraph-events.test.ts`（10 项）；回归 `tests/anae-editor/subgraph-ports.test.ts` 的 07 事件边界用例已改为成功断言。

## 需要评审的决定

1. 事件端口在定义中的 requiredness（当前控制/事件默认可选，事件未连接静默）；是否需要“事件输入必接”的模块级声明。
2. timeline 指向子图事件输入时的事件 id 生成规则（`sge-` 前缀）是否可接受为公共语义；跨层事件顺序与去重规则。
3. 同一事件输出扇出到多个子图/目标是否全部允许（当前允许，按宿主连线项目顺序执行）。
4. 事件跨子图时是否需要携带来源实例信息给后端/监控（当前只保留展开节点 id 与定义来源，M2-R-12 的 origin 反查可覆盖）。
5. 能力查询是否新增 `subgraphEvents` 细分字段，还是继续复用 `nodeEvents.status` 声明。

## 回退

撤销子图展开中的事件连线放行、timeline 重写与 `subgraphTimelineEventId` 后，事件边界回到“显式不支持”；事件定义仍可读取保存，M1-06 普通事件与既有 27 组（含 21 组首批）WAV 不变。