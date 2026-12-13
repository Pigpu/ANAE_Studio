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

M2-R-08 在候选状态加了三个加性查询面：`createGraphQuery(graph, definitions, { subgraphCatalog? })`（第三参数可选，缺省行为与 M2-R-04c 一致）；`controlSources()/controlTargets()` 的跨子图链路返回真实内部来源与目标参数，并新增可选 `sourceThrough/targetThrough` 路径；`publicParameters()` 返回每个调用实例的公开参数值、可自动化标记和每个目标的有效内部值。公开参数的值映射与宿主自动化映射是 `internal = offset + scale × public`，执行顺序为“定义默认值 → 实例公开值 → 实例自动化 → 外部控制调制 → 重新准备式实时改参”。M2-R-08a 补 `targetRoutes`：外部控制输入扇出的每个内部目标分别返回局部节点、局部端口和该端口实际调制的参数 ID，`targetThrough` 保留为第一个目标的兼容字段。M2-R-09a 给 `GraphQueryConditions` 增加可选 `path`，行为查询与目录按执行路径归属证据，`limited` 必须带证据、测量范围和限制。相关类型在 [query.ts](../../packages/contracts/src/query.ts) 中按候选导出，评审前不改现有字段语义。提案见 控制与公开参数（历史文档，未随当前仓库保留）。

接口实现须用一个不依赖应用私有代码的消费者做完整参考图重建，另测锁、冲突、重放、子图依赖、保存重开和实际 WAV。当前 Renderer 对调度、控制、资源和生命周期的限制须能查询。M3 后续工具承接已经独立验证的能力。 验收卡（历史文档，未随当前仓库保留） · ADR 0007（历史文档，未随当前仓库保留）

子图公共操作覆盖创建与封装、创建和修改端口与映射、公开参数与自动化、定义和实例编辑与复制、版本与依赖、导入与导出、跨节点及子图连线、校验、试听和渲染。查询按公开能力、端口与参数、内部结构、指定控制与依赖、实际展开关系分层，调用方可按需读取。定义与实例各自有明确的修改、影响、版本升级和回退语义。

编辑从现有 Core 事务入口提交，按同一修订和权限同时检查与提交受影响的定义、实例和外部连线。接口测试核对锁、草稿应用、幂等、撤销、非法批次回滚和修订冲突。正式函数、命令、版本和迁移在契约评审定稿。 子图 SDK 任务（历史文档，未随当前仓库保留）

## 第二批候选：事件能力与嵌套展开来源（M1-06／M2-R-12）

- `executionCapabilities()` 增加加性字段 `nodeEvents`：`status: "supported"`（节点事件连线，包含子图边界）、`eventData.status: "unsupported"` 与诊断；时间线 `parameter.set` 仍为 unsupported。
- `packages/soundgraph` 新增候选 API `expandSubgraphsWithSources(graph, catalog, definitions, options)`，返回 `{ graph, sources }`，`sources` 每项为 `{ expandedNodeId, definitionId, definitionVersion, instancePath, localNodeId }`；`expandSubgraphs` 保持返回 `SoundGraph` 不变。该 API 供诊断与查询反查展开来源，M2-R-14 再评估是否进入公共 SDK。
- 扩展选项 `ExpandSubgraphOptions.limits`：`maxDepth`、`maxNodesPerDefinition`、`maxExpandedNodes`，默认值 `8／400／2000`；超限诊断说明限制与依赖链。
- 均为候选，待 Developer A 评审字段命名、错误码与是否进入公共导出。

## 第三批候选：公共子图 SDK 与文档事务（M2-R-14，2026-12-06）

M2-R-14 在 `packages/sdk` 新增加性公共入口，全部经 `packages/*` 公开路径使用，不引用 `apps/*`：

- 作者：`wrapSelection`（图+选区→精确版本定义，并返回普通 `graph.apply` 操作）、`editSubgraphDefinition`、
  `copySubgraphDefinition`、`planDefinitionUpgrade`、`subgraphCallNode`。
- 文档与执行：`SubgraphDocument`（graph + 精确定义目录 + 可选 v4 assets/layout/nodeNames/sampleBindings）、
  `validateSubgraphDocument`、`expandSubgraphDocument`、`prepareSubgraphDocumentExecution`、
  `renderSubgraphDocument`、`startSubgraphDocumentPreview`。
- 事务：`createSubgraphWorkspace` 在 Core 规则之上增加原子文档提交
  `{ editId, expectedGraphRevision, expectedDefinitionRevision, operations[] }`、草稿 `preflight`、一步 `undo`、
  `editId`/commandId 重放，以及定义/素材/metadata 与图命令的整体校验与回滚。
- 版本语义：被实例使用的 `id@version` 只允许 presentation 元数据原地改；结构变更要求新版本并经
  `call.upgrade` 显式提交，升级影响（受影响 call、不可兼容端口/参数）在提交前可查。定义升级不会静默改变已有实例。
- 查询：`createSubgraphQuery` 只读、深冻结，分层返回实例、定义事实、精确依赖边/闭包、展开来源与实例路径、
  公开参数、控制源/目标、展开图与诊断。
- 目录：`listUnifiedModuleCatalog` 在同一入口合并内建、插件清单与子图定义，分 `structure/declared/measured/labels`
  四层；子图条目固定为 `structural`，不借用或伪造实测证据。
- v4：`serializeV4Project`/`parseV4Project` 在 packages 内实现批准 v4 的公共读写（未知字段与旧格式边界给出定位诊断），
  `resolveV4ProjectSamples` 公开 13d 批准的素材解析形态，供外部宿主提供帧数据并注入会话 handle。
- 兼容：既有类型、错误码、工程格式与 `apps/anae-editor` 未改；新增导出全部为候选，待评审后进入公共契约。
  提案、A–L 证据与回归读数见 M2-R-14 提案（历史文档，未随当前仓库保留）。

**M2-R-10 Studio 接线（候选）**：普通画布只经 `apps/anae-editor/src/subgraph-adapter.ts` 使用公共 SDK；封装/导入/v4 读写/内部编辑保存均走该边界。画布内部编辑默认“同 id 新版本 + 显式升级选中实例”，不静默改变已有实例；图与目录撤销在同一历史条目；带定义或素材的工程统一写 v4，v1/v2 旧保存路径保留，v3 打开迁移为内存 v4。

## 第三批返修候选：嵌套版本保护与撤销后请求失效（M2-R-14b，2026-12-06）

- `definition.edit` 的结构性 edits 与 `definition.put` 覆盖同 `id@version` 的结构变更，保护的“使用中”判定从主图直接 call 扩展为**可达闭包**：从主图全部子图 call 节点出发，沿定义内部 `anae.subgraph.*` 调用递归；直接与嵌套调用都返回 `LOCKED_SCOPE`，纯展示元数据仍可原地编辑；失败原子、图/定义/修订不变。
- 显式升级仍由新版本 + `call.upgrade`（父定义需新版本，内部引用指向新子版本）在同一次原子文档编辑完成。
- `undo()` 恢复内容但 graph/definition 修订**单调推进**，不回退；被撤销的 editId 与图 commandId 永久作废，重放返回定位 `INVALID_GRAPH`；撤销前的旧修订请求因修订不匹配返回 `REVISION_CONFLICT`；基于当前修订的新编辑可正常提交。图操作与定义操作共用该撤销/回执规则。以上为候选，待 Developer A 评审修订单调与错误码。

## 第三批返修候选：v4 默认另存与可选布局字段（M2-R-14c／10a，2026-12-06）

- `parseV4Project` 保持归一运行时视图；未迁移定义的原 schemaVersion/形状保存在 in-memory provenance `definitionFormats`（可 JSON 克隆、不写进文件、workspace state/snapshot/undo/readDocument 透传）。默认 `documentToV4Project`/`serializeV4Project` 对未修改定义按原形状写出（0.1.0 顶层 `output`、0.2.0/0.3.0 原样），只有显式 `migrateDocumentDefinitions(document)` 才归一为 0.2.0；显式迁移的触发与 provenance 公共形态待评审。
- v4 顶层新增可选 `definitionLayouts: Record<"id@version", Record<localNodeId,{x,y}>>` 保存子图内部节点布局；reader 严格校验并保留，writer 仅非空时写出；不含字段的文件默认写回不新增；其它未知字段仍拒绝。固定旧读取器接受含该字段文件但自身另存会丢弃该字段（additive“可读不可保留”），当前 SDK/画布完整往返；兼容提案见 `work/batch3-20261206/proposals/m2-r-10a-definition-layouts.md`。
- 文档事务的 `metadata.set` 接受同一个可选的 `definitionLayouts` 字段（M2.5-10d，2026-12-12；Tech Leader 评审通过，见 M2.5-10de 复验）：省略时保持现值；提供时整体替换，并校验键为目录中的 `id@version`、局部节点属于该定义、坐标为有限 `{x,y}`，失败返回 `INVALID_SCHEMA` 且整笔事务不生效；只推进 `definitionRevision`；删除或替换定义时在同一事务内清理失效键。Python 与 TypeScript 两个实现行为一致。提案见 [m2-5-10d-definition-layouts.md](../development/proposals/m2-5-10d-definition-layouts.md)。

## 原子用户操作与历史深度（M2.5-10h，2026-12-13）

Tech Leader 复验发现 Studio 的一个用户操作可能包含两次写入（节点 + 布局），而服务端历史按写入计数，
达到 50 条上限时会截断半个操作组。修复后的语义：

- **一个用户操作 = 一个文档事务**。Studio 把同一操作的图命令与布局/采样绑定等元数据放进同一次
  `commit`（复合事务）；事务内先执行 `graph.apply`，再按最终文档校验 `metadata.set`（布局可以引用
  同一事务新增的节点）。事务失败时文档、修订与历史都不变。
- 因此 **历史深度按事务计数**：一次 Ctrl+Z 对应一次服务端 `undo`，不再由前端连续调用多次；上限
  50 条也按事务截断，丢弃的是完整事务，不会留下半组。
- 每次成功提交（命令、编辑、撤销、重做）的结果携带 `history: {undoDepth, redoDepth}`，客户端镜像
  该值而不是自行推算；打开工程、冲突重同步时用 `history()` 重新读取。
- `commit`/`apply_graph` 增加可选的 `recordHistory`（默认 `true`）。Studio 初始化默认工程时置
  `false`：起始工程是会话基线，不占撤销步。
- `undo()`/`redo()` 增加可选期望修订 `expectedGraphRevision`、`expectedDefinitionRevision`；与当前
  修订不符返回 `REVISION_CONFLICT` 且不移动历史。`anae.Project.undo()/redo()` 自动携带当前修订，
  另一个写入方先提交时旧客户端得到冲突而不是覆盖别人的结果。
- 修订规则不变：每次提交与每次历史移动都让 `graphRevision`/`definitionRevision` 单调增长；被撤销
  的请求 ID 永久作废；新提交清空重做栈；历史仍只存内存、不写入工程文件。

## 初始化基线写入（M2.5-10j-02，2026-12-13）

`apply_graph`/`commit` 的 `recordHistory` 参数（默认 `true`）只允许在会话没有任何历史时传
`false`：这是初始化基线写入，不占撤销步，也不清空重做栈。类型必须是布尔；历史非空时传 `false`
返回 `INVALID_SCHEMA`，路径 `recordHistory`。该规则在 Core、TypeScript Workspace、Python SDK 与
HTTP 入口一致，重放请求、失败事务和无变化写入都遵循同一判定。

## 有界历史：多步撤销与重做（M2.5-10f-02，2026-12-12）

Tech Leader 批准在现有 Workspace 会话内补齐撤销/重做接入，不改变公共工程格式、Schema、错误码或原生执行语义。语义如下：

- 会话持有**一个有序历史**，覆盖图命令与文档事务，每成功提交一次命令或编辑记一步；复合编辑（一次 `commit` 内的 `definition.put` + `metadata.set`）记一步。
- `undo()` 恢复上一步之前的状态并把它放进重做栈；`redo()` 重新应用最近一次撤销的状态。两者都推进 `graphRevision` 与 `definitionRevision` 单调增长，历史移动后的内容是新修订，因此历史移动前写下的请求既不能提交也不能重放。
- 撤销后，被撤销操作涉及的 `editId`/`commandId` 永久作废（重放 `INVALID_GRAPH`），旧修订请求 `REVISION_CONFLICT`；重做不会让这些 ID 复活。任何新的成功命令/编辑清空重做栈。
- 历史深度上限 50 步（整份文档快照，不含音频缓冲）；仅在内存中，不写入工程文件，关闭或重开工程从零开始。`history()` 返回 `{undoDepth, redoDepth}`。
- 空栈时 `undo()`/`redo()` 返回 `NOT_FOUND`；失败事务、只读查询和冲突重试都不改变历史。
- Python `anae.Project.undo()/redo()/history()`、`anae_sdk` 会话与 TypeScript Workspace（`subgraphs-workspace` 的 `undo/redo/history`）行为一致。

## 第三批评审结论

Developer A 已批准第三批有关公共 SDK、版本与撤销、v4 默认另存和内部布局的条款。旧版 Studio 打开原本兼容的工程后再次另存会丢失子图内部布局。以批准记录和 14d、14e 的补充约定为准。 评审记录（历史文档，未随当前仓库保留）

## Python SDK（M2.5-07，Developer A 已评审）

正式 Python 创作入口 `anae_sdk`（实现位于 `packages/anae-core/python/anae_sdk/`）是既有 Python Core 的薄入口，不新增工程规则：`anae_core` 继续负责 SoundGraph 校验、事务、修订、锁、撤销、子图、v4 工程读写、执行准备与 C++ 绑定。

- **返回约定**：操作方法返回 Core `Result` 形状且契约失败不抛异常；查询方法返回可安全修改的独立副本（不是 `Result`）；`event_stream` 返回迭代器；无法表示为契约结果的编程误用（非列表模块目录、重复 `session_id` 等）抛 `TypeError`/`ValueError`。
- **公共错误**：SDK 在公共边界把 Core/Workspace 的可读诊断路径规范为 JSON Pointer（或省略），因此所有失败对象满足 `#/$defs/Error`；错误码仍为既有九个契约码，未新增共享码。
- **工程与修订**：一个 `Sdk` 持有一份模块目录与懒加载原生库，一个 `ProjectSession` 持有唯一工程状态；修订为 `{graphId, graphRevision, definitionRevision}`，其中 `graphRevision` 随 v4 工程持久化，`definitionRevision` 仅会话内有效（重开归 0）。提交/重试/回滚/撤销沿用 Core 的原子事务与命令/编辑 ID 回放规则。
- **执行**：执行准备、离线渲染、预听（返回 WAV 字节，不应用契约 `PreviewRequest.gain`）、导出、分析与执行事件均经既有 `anae-native-plan/1` 与本机原生库；渲染结果同时给出 `revision`（所用快照）与 `revisionAfter`。事件信封是 SDK 本地结构（`sequence/type/revision/payload`，`graph.committed` 内嵌 Core 事件原文），不新增公共 Schema/TypeScript 类型，也不保证持久化。
- **扩展**：`register_modules` 是宿主扩展入口，只影响之后创建的会话；L1 子图定义是数据、L0 原生 DSP 模块需重编引擎。SDK 不移植 TypeScript `PluginManifest/PluginRegistry`。
- 导入与 DLL 装载、可运行示例、验收读数、Developer A 评审与 08 接线说明见 `packages/anae-core/python/anae_sdk/README.md`、`work/m2-5-python-sdk/README.md`、`docs/development/m2-5-07-contract-review.md` 与 `work/m2-5-python-sdk/CARD08_WIRING.md`。共享 Schema、TypeScript 类型、SoundGraph、v4 工程格式、C ABI 与错误码均未改变；FastAPI/Studio 接线归 08。

## Python 脚本门面 `anae`（M2.5-11，候选，待评审）

新增包 `packages/anae-core/python/anae/`（`import anae`）是 `anae_sdk` 之上的 bpy 风格
脚本门面：`Project`、`Graph`、`Node`、`PortRef`、`ParameterProxy`、`Catalog`、`Audio`、
`Analysis`、`EventStream` 与领域异常。它不新增 Core 规则，不修改 SoundGraph/v4 工程
格式、公共 JSON Schema、TypeScript 类型、C ABI、错误码集合或 HTTP 契约；内部继续调用
已评审的 `Sdk`/`ProjectSession`。

- **事务**：`with project.edit() as graph:` 收集 `node.add`/`connection.add`/
  `parameter.set`/`output.set`/`timeline.add`，退出时提交**一个** `graph.apply` 命令，
  成功只推进一个 `graphRevision`；块内异常不提交。`expected_revision` 与
  `command_id` 语义沿用 SDK/HTTP。
- **命名**：短模块名与参数别名由生产 catalog 解析（`noise.white`、
  `filter.lowpass`、`gain`、`lfo`、`cutoff`、`value` 等）；canonical
  `anae.<id>@<version>` 始终可用；未知名称拒绝而不是猜测。
- **执行**：`project.render/preview/export/analyze` 走既有原生计划与 SDK 渲染；
  `Audio` 只持有离线 PCM/WAV，不开音频设备、不应用播放音量。
- **错误**：失败 `Result` 在门面边界转成 `AneError` 子类（保留 `code/message/path/result`）；
  `anae_sdk` 的 `Result` API 完全保留。
- **文件**：`.anae` 本轮等同 v4 `anae-project` JSON 的扩展名，不新增格式/字段。

- **代码视图（M2.5-12）**：`Project.to_code()` / `project.code` / `Project.save_code(path)`
  生成当前图的确定性可读 Python；`anae.from_code(source)` 在受限作者子集内执行并返回新
  `Project`；`anae.validate_code(source)` 只做子集校验。P0 仅支持单图层、无子图定义/嵌入
  素材/包络/锁定的图；不支持时显式抛 `UnsupportedCapability`。该子集校验不是安全沙箱，
  Agent 自动执行需隔离进程与 draft/确认流程（M3）。

- **完整声音设计（M2.5-13）**：`anae` 新增 `Project.subgraph()`（子图定义 builder，
  `input()/output()/expose()` → 真实 `definition.put`，调用节点经普通图命令提交）、
  `node.envelope()`（`envelope.set`）、`Graph.add_layer()`、`Project.add_sample()` +
  `graph.add(..., sample=...)`（`asset.put` + `sampleBindings`，保存重开保留）、
  `Project.set_metadata()`（layout/nodeNames）。代码视图扩展为 definitions/layers/
  envelopes/assets/samples/layout 的完整往返；`save_code` 提取采样、`from_code(base_dir)`
  按相对路径重建。锁定节点/图层、子图内部采样槽（definition 0.3.0）、编辑已存在子图定义
  暂不支持并显式报错。仍不改变既有 Core/HTTP/TS/Schema/C ABI 契约。

评审状态：**候选**。命名、异常层级、`edit()` 事务语义与 `.anae` 扩展名需 Developer A
评审后才能冻结为正式公共承诺；评审前按新增（additive）能力使用，不改变既有 SDK 契约。

