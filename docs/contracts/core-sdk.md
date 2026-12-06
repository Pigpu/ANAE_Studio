# Core SDK Specification

当前公共图与命令版本为 0.2.0。这里记录已运行的 SDK 消费边界和 M2-R 的评审范围。线数据、旧版迁移及通用事件规则见 [公共契约](README.md)。

## 当前入口

| 调用 | 当前行为 |
| --- | --- |
| `listModules`、`describeModule`、`listNodePorts` | 查询精确模块版本及实际节点的端口。 |
| `readGraph`、`apply`、`lastCommit` | 读当前快照、通过 `graph.apply` 原子提交批次及取得提交记录。锁、版本及幂等性由 Core 执行。 |
| `startPreview`、`render` | SDK 核对当前修订，交给 Renderer 渲染或试听。能力缺失时返回诊断。 |

进程内宿主组装 Core、模块目录和 Renderer。子图展开与验证目前有公开函数和隔离编辑器用例。项目创建、文件打开、草稿和撤销由宿主组织，已有实现沿用同一命令规则。 [SDK](../../packages/sdk/src/index.ts) · [Core](../../packages/anae-core/src/index.ts) · [图包公开入口](../../packages/soundgraph/src/index.ts)

## M2-R 待评审范围

为同一能力面补模块行为、图与局部结构查询、控制关系、实际后端能力和验证结果。节点、连线、参数、包络、事件、层、输出和子图操作可通过普通结构化事务提交。共享调制、时间序列、批量改参、公开参数联动和封装应能产生可检查的操作或定义数据。客户端提交前可以预览并读取实际修改目标，提交时以当前图、权限和修订为准。

### 子图控制与公开参数查询（候选，2026-12-06）

M2-R-08 在候选状态加了三个加性查询面：`createGraphQuery(graph, definitions, { subgraphCatalog? })`（第三参数可选，缺省行为与 M2-R-04c 一致）；`controlSources()/controlTargets()` 的跨子图链路返回真实内部来源与目标参数，并新增可选 `sourceThrough/targetThrough` 路径；`publicParameters()` 返回每个调用实例的公开参数值、可自动化标记和每个目标的有效内部值。公开参数的值映射与宿主自动化映射是 `internal = offset + scale × public`，执行顺序为“定义默认值 → 实例公开值 → 实例自动化 → 外部控制调制 → 重新准备式实时改参”。M2-R-08a 补 `targetRoutes`：外部控制输入扇出的每个内部目标分别返回局部节点、局部端口和该端口实际调制的参数 ID，`targetThrough` 保留为第一个目标的兼容字段。M2-R-09a 给 `GraphQueryConditions` 增加可选 `path`，行为查询与目录按执行路径归属证据，`limited` 必须带证据、测量范围和限制。相关类型在 [query.ts](../../packages/contracts/src/query.ts) 中按候选导出，评审前不改现有字段语义。提案见 [控制与公开参数](../../work/m2-r-07-09/proposals/control-and-public-parameters.md)。

接口实现须用一个不依赖应用私有代码的消费者做完整参考图重建，另测锁、冲突、重放、子图依赖、保存重开和实际 WAV。当前 Renderer 对调度、控制、资源和生命周期的限制须能查询。M3 后续工具承接已经独立验证的能力。 [验收卡](../development/tasks/plan/m2-r-soundgraph.md) · [ADR 0007](../adr/0007-soundgraph-authoring-boundary.md)

子图公共操作覆盖创建与封装、创建和修改端口与映射、公开参数与自动化、定义和实例编辑与复制、版本与依赖、导入与导出、跨节点及子图连线、校验、试听和渲染。查询按公开能力、端口与参数、内部结构、指定控制与依赖、实际展开关系分层，调用方可按需读取。定义与实例各自有明确的修改、影响、版本升级和回退语义。

编辑从现有 Core 事务入口提交，按同一修订和权限同时检查与提交受影响的定义、实例和外部连线。接口测试核对锁、草稿应用、幂等、撤销、非法批次回滚和修订冲突。正式函数、命令、版本和迁移在契约评审定稿。 [子图 SDK 任务](../development/tasks/plan/m2-r-soundgraph.md#m2-r-14-公共子图-sdk-与能力目录)

## 第二批候选：事件能力与嵌套展开来源（M1-06／M2-R-12）

- `executionCapabilities()` 增加加性字段 `nodeEvents`：`status: "supported"`（节点事件连线，包含子图边界）、`eventData.status: "unsupported"` 与诊断；时间线 `parameter.set` 仍为 unsupported。
- `packages/soundgraph` 新增候选 API `expandSubgraphsWithSources(graph, catalog, definitions, options)`，返回 `{ graph, sources }`，`sources` 每项为 `{ expandedNodeId, definitionId, definitionVersion, instancePath, localNodeId }`；`expandSubgraphs` 保持返回 `SoundGraph` 不变。该 API 供诊断与查询反查展开来源，M2-R-14 再评估是否进入公共 SDK。
- 扩展选项 `ExpandSubgraphOptions.limits`：`maxDepth`、`maxNodesPerDefinition`、`maxExpandedNodes`，默认值 `8／400／2000`；超限诊断说明限制与依赖链。
- 均为候选，待 Developer A 评审字段命名、错误码与是否进入公共导出。
