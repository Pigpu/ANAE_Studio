# M2-R-08 双向控制与公开参数提案

2026-12-06 · Programmer 提交 Developer A 评审 · [任务卡](../../../docs/development/tasks/plan/m2-r-soundgraph.md#m2-r-08-子图外部共享控制) · [M2-R-07 端口模型](port-model-and-migration.md) · [ADR 0007](../../../docs/adr/0007-soundgraph-authoring-boundary.md)

本文是 M2-R-08 的候选实现说明和待评审决定。控制端口沿用 M2-R-07 的统一端口模型；底层 `SoundGraph` 仍为 0.2.0，新增的公开查询字段是加性的候选类型。

## 结论

1. 控制输入与输出现已能穿过子图边界执行：外部控制源驱动内部 `modulationIn`，内部控制源（LFO）驱动外部普通节点或另一个子图。
2. 一个外部控制输入可以按定义中的显式映射扇出到多个内部目标；同一个控制源可以驱动两个子图实例。两只同速但独立的控制器保持各自的节点身份。
3. 公开参数支持直接映射与线性映射（`internal = offset + scale × public`），支持一个参数映射多个目标；宿主写在调用节点上的包络会按同一线性关系映射到内部目标。
4. 执行顺序固定为：定义默认值 → 实例公开值（基础值）→ 实例自动化（映射后的包络）→ 外部控制调制 → 实时改参在**下一次执行准备**生效。没有运行中热改接口，本批不假装有。
5. 公共查询新增 `publicParameters()`，`controlSources()`／`controlTargets()` 在跨子图关系上返回真实内部来源、内部目标参数和定义/局部节点路径；结果只读冻结。

## 控制能力与边界

| 能力 | 实现 | 边界与证据 |
| --- | --- | --- |
| 控制输入进子图 | 外部连接 `host → call.<controlIn>` 在展开时重写到内部目标端点（可多个） | 目标必须是同种类内部控制输入端口；多个目标时派生稳定 `sgi-` 连接 ID。测试 + WAV 对照逐字节一致。 |
| 控制输出出子图 | `call.<controlOut>` 的唯一内部来源（如 LFO `controlOut`）在展开后直接连外部目标 | 外部消费者仍按现有后端规则：目标 `gain.modulationIn` 只接受 LFO 控制源。 |
| 共享控制源 | 一个宿主控制源可同时连多个调用实例/多个目标；同一实例内输入扇出 | 同源身份贯穿展开：查询返回同一 `source.nodeId` 和各自内部目标。 |
| 两只同速独立控制器 | 两个 LFO 节点同速率、不同深度；节点 ID 和查询来源保持独立 | 实测每路与平铺参考逐字节一致；A 路幅度调制比 0.803（深度 0.2 → 预期 0.80），B 路 0.108（深度 0.9 → 预期 0.10），两路不同即证明独立。 |
| 必选/可选控制输入 | 默认 control 输入可选；显式 `required: true` 时执行准备拒绝未接 | 可选未接：不建立内部连线，渲染与“无调制”平铺图逐字节一致。必选未接：`INVALID_GRAPH: Subgraph call call input port mod (control) is required but has no source.` |
| 非法控制目标 | 控制端口映射到音频端口、控制输出来源是音频端口等 | 定义校验在展开前拒绝并给端口位置；详见失败样例。 |

当前后端仍只有一种调制执行方式：LFO 到增益 `modulationIn` 的乘性衰减（调制因子 `1 − depth × (1 − sine) / 2`，只衰减不放大）。本批不新增调制方式；新目标类型、加性调制、多控制源合并一律报告 `UNSUPPORTED_CAPABILITY` 或留待后续评审，不静默解释。

## 公开参数与执行顺序

定义中的公开参数描述为 `{ id, unit, minimum, maximum, default, automatable, targets[] }`，每个目标为 `{ nodeId, parameterId, kind: "parameter" | "envelope-start", scale, offset }`。首版不支持曲线映射、单位换算以外的非线性、运行时平滑。

执行顺序（一次执行准备内，从低到高）：

1. **定义默认值**：公开参数未提供时用 `default`；内部目标未被任何公开参数覆盖时保留定义内节点的作者值。
2. **实例公开值（基础值）**：调用节点的 `parameters[publicId]` 按目标线性映射写入内部节点参数，`envelope-start` 目标同时改写内部包络首点。多个公开参数映射同一内部目标（同 kind）在定义校验阶段拒绝，避免“谁后写谁赢”。
3. **实例自动化**：调用节点上的包络 `envelopes[publicId]` 按同一 `offset + scale × value` 映射到内部目标；`kind: "parameter"` 用映射后的整条包络覆盖该内部参数的包络（实例自动化优先于定义内设计包络），`kind: "envelope-start"` 只改首点、保留设计衰减。宿主包络本身要满足公开参数范围和 Core 的自动化校验。
4. **外部控制调制**：控制连接在渲染编译时叠加在包络之后（当前唯一实现是增益的串联调制增益），只做衰减；控制源必须是 LFO，单输入至多一个来源。
5. **实时改参**：通过 Core 事务修改调用节点公开值/包络，生成新修订；下一次试听或渲染准备按上述顺序重新映射。当前没有运行中直接改参数并立即影响正在播放的图元的公共接口，因此“实时”指交互式重新准备，不是音频线程热改。

自动化与默认值的关系用测试钉住：某公开参数有实例包络时，其内部目标的定义包络被替换；没有实例包络时保留定义包络（`subgraph-control.test.ts` 的 “instance automation replaces a designed envelope target…”，以及 WAV 对照 `public-params-flat/wrapped` 逐字节一致）。

## 公共查询（候选，加性）

- `createGraphQuery(graph, definitions, { subgraphCatalog? })`：新增第三个可选参数。没有目录时行为与 M2-R-04c 一致；提供目录后可以解析调用节点端口与内部映射。
- `controlSources()/controlTargets()`：跨子图的链路额外返回
  - `target.parameterIds`：实际被调制的内部参数 ID（经内部模块的控制目标表推导）；
  - `sourceThrough`／`targetThrough`：`{ callNodeId, definitionId, definitionVersion, localNodeId, localPortId }`，给出真实内部节点与端口。
- `publicParameters(): GraphQueryPublicParameter[]`：每个调用实例的公开参数值、是否可自动化，以及每个目标的有效内部值。返回值深拷贝后冻结，调用方改动不会影响图或目录。
- 类型位于 `packages/contracts/src/query.ts`（`GraphQueryPublicParameter`、`GraphQueryPublicParameterTarget`、`GraphQuerySubgraphRoute`，以及 `GraphQueryControlLink` 的两个可选字段）。这是加性候选，未改现有字段语义。

## 失败样例

| 场景 | 实际诊断（节选） | 证据 |
| --- | --- | --- |
| 必选控制输入未接 | `Subgraph call call input port mod (control) is required but has no source.` | 测试 + `results/m2r08-build.json`，渲染入口同样拒绝 |
| 控制端口映射到音频端口 | `Subgraph … input mod is control but target amp.audioIn is audio.` | `subgraph-control.test.ts` |
| 控制输出来源是音频端口 | `Subgraph … output modOut is control but source amp.audioOut is audio.` | `subgraph-control.test.ts` |
| 非自动化参数写了包络 | Host 校验 `Envelope call.level is not supported…`；展开 `Subgraph parameter level … is not automatable.` | `subgraph-control.test.ts` |
| 线性映射越界 | `Mapped envelope value for trim.gain is outside its range.`（值映射同规则） | `subgraph-control.test.ts` |
| 未知公开参数/包络 | `Unknown subgraph parameter envelope unknown on call.` | `subgraph-control.test.ts` |
| 同一内部目标被两个公开参数映射 | `Subgraph target amp.gain is mapped by more than one public parameter.` | 定义校验（新增） |

## 验收证据

自动测试：`tests/anae-editor/subgraph-control.test.ts` 15 项；覆盖控制进出、扇出、共享源、两实例、同速独立控制器、可选/必选、非法目标、公开参数直接/线性多目标、自动化映射与覆盖、v4 保存重开、撤销、实时改参重映射。全量回归读数在交付包里统一登记。

Chrome 158.0.8127.108 离线 WAV（20 个渲染，`results/m2r08-render/results.json`，分析 `results/m2r08-analysis.json`，`allPassed: true`）：

| 用例 | 结果 |
| --- | --- |
| 内部控制源驱动外部普通节点和另一个子图 vs 平铺 | 逐字节一致（0 差异） |
| 一个外部控制输入扇出同一实例两个内部目标 vs 平铺 | 逐字节一致 |
| 一个共享控制器驱动两个实例 vs 平铺 | 逐字节一致 |
| 两个独立控制器驱动两个实例（同速不同深度） vs 平铺 | 各自逐字节一致；两路幅度比 0.803 / 0.108 |
| 公开值 + 宿主自动化 + 外部调制 vs 平铺 | 逐字节一致 |
| 公开参数默认值路径 vs 平铺 | 逐字节一致 |
| 可选控制输入未接 vs 无调制平铺 | 逐字节一致 |
| v4 工程保存→重开→再渲染 | 与内存版逐字节一致；定义、公开参数、包络、控制连线逐字段保留 |
| 必选控制未接 | 渲染入口 `INVALID_GRAPH`，消息带调用与端口 |

撤销：`diffGraphs` 生成的 redo/undo 批次经公共 Core 提交，参数、包络和控制连线全部恢复（测试 15 中的 undo 用例）。

## 需要 Developer A 评审的决定

1. **控制组合规则**：首版“单输入单来源、LFO 专用、乘性衰减”是否接受；加性/替换/多来源合并与平滑留到哪一阶段，是否需要现在固定诊断文案与能力查询字段。
2. **自动化覆盖策略**：实例自动化替换定义内包络、`envelope-start` 只改首点；是否需要“叠加”或“拒绝冲突”的显式模式。
3. **执行顺序固定**：默认值 → 公开值 → 实例自动化 → 控制调制 → 重新准备式实时改参，是否作为公共语义写入契约。
4. **查询字段**：`publicParameters()` 与 `sourceThrough/targetThrough` 的命名、作用域和返回粒度；是否需要在 M2-R-14 前先冻结类型。
5. **实时改参边界**：当前没有播放中热改接口，只用新执行准备生效；是否要求在 M2-R-14 补运行实例级参数写入。
6. **线性映射之外的能力**：曲线、平滑、单位换算、运行时更新明确标为未支持；审核是否有必须提前支持的用例。

## M2-R-08a 返修（2026-12-06）

首批复验发现：外部控制经 `call.mod` 扇出到 `gainA` 和 `gainB` 时，展开图有两个目标，但查询的 `targetThrough` 只返回第一个，且两个目标都叫 `gain`，聚合去重后无法看出第二个目标。查询已改为逐目标完整返回：

- `GraphQueryControlLink.targetRoutes?: GraphQueryControlTargetRoute[]`：每个内部目标一项，包含
  `{ callNodeId, definitionId, definitionVersion, localNodeId, localPortId, parameterIds }`；
- `targetThrough` 保留为第一个目标的兼容字段（既有调用方不受影响）；
- `target.parameterIds` 仍是聚合去重后的参数名列表；
- 所有字段与既有查询一样深拷贝后冻结，调用方改动不会影响图或目录。

以现有参考图（一个 LFO 连 `call.mod`，定义内两个目标 `gainA.modulationIn` 和 `gainB.modulationIn`）验证：展开图有两条到 `modulationIn` 的连接；查询 `targetRoutes` 返回 `gainA` 与 `gainB` 两项、各自 `parameterIds: ["gain"]`，`callNodeId`/`definitionId` 相同；`controlTargets('call')` 返回同一条链路；修改返回数组抛 `TypeError`。复跑同一 LFO 扇出、跨实例、同速独立控制器和只读查询测试，以及 08 的 10 组 WAV 对照，全部通过。新增字段待 Developer A 评审，评审前保持加性候选状态。

## 回退

- 移除控制端口的执行映射与公开参数自动化映射后，07 的多路音频、旧定义和平铺路径不受影响；公共查询新增字段是可选参数与加性类型，回退时删除即可，旧调用方保持原行为。
- 自动化映射是展开期数据变换，不改变工程格式；回退后旧工程照常读取。

## 复跑

在工作区根目录运行：

```text
node work/m2-r-07-09/tools/build-08-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r08-render.json
node work/m2-r-07-09/tools/analyze-08.mts
node --test --test-isolation=none tests/anae-editor/subgraph-control.test.ts
node --test --test-isolation=none tests/anae-editor/public-sdk-query.test.ts
```