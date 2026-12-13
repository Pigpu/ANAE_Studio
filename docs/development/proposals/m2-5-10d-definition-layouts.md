# 提案 · 通过文档事务写入子图内部布局（M2.5-10d）

2026-12-12 · Programmer · 待 Tech Leader 评审

## 1. 当前问题

用户在 Studio 子图内部编辑器拖动内部节点，保存新版本后布局丢失。Tech Leader 复验记录
`subgraph.inner-layout-persist`：`definitionLayouts[anae.subgraph.subgraph@0.1.1]` 里没有
`sine-1`。

## 2. 数据结构

v4 顶层可选字段，已在 M2-R-14c/10a 批准并冻结：

```json
"definitionLayouts": {
  "anae.subgraph.pulse@0.1.1": { "sine-1": { "x": 293, "y": 218 }, "gain-1": { "x": 420, "y": 90 } }
}
```

键是 `definitionId@version`，值是该版本内部节点 id 到有限 `{x, y}` 的映射。`anae_core` 的
workspace state 已经有 `definition_layouts`，`read_document()`、`snapshot()`、v4 reader/writer 与
`project_v4.serialize_v4_project` 都已支持这个字段。

## 3. 缺少的写入方式

文档事务的 `metadata.set` 操作只处理 `layout`、`nodeNames`、`sampleBindings` 三个字段，读到
`definitionLayouts` 时既不校验也不写入；Python 与 TypeScript 两个实现完全一致，说明是同一处遗漏。
前端因此没有任何合法通道把内部布局交给 Core，旧 Studio 的文件级保存路径（`documentForSave`）才有
这个字段。

## 4. 写入方式

在 `metadata.set` 上增加可选的 `definitionLayouts`：

- 省略该字段时保持现有值不变，与另外三个字段的语义一致；
- 提供该字段时整体替换，并校验：键必须是 `id@version` 且引用目录中的定义；值必须是有限
  `{x, y}`；节点 id 必须属于该定义；
- 校验失败返回 `INVALID_SCHEMA`，`path` 指到 `definitionLayouts.<key>[.<nodeId>]`，整个事务不生效；
- 定义被删除或替换后，同一事务提交前自动清掉失效的键与节点条目，避免保存出孤儿布局。

## 5. 版本关联

布局按 `id@version` 隔离：保存新版本只写新版本的键，旧版本坐标保持不变；移动一个调用实例不会
改动定义内部坐标，反之亦然。

## 6. 修订规则

沿用现有文档事务：`metadata.set` 只推进 `definitionRevision`，`graphRevision` 不变。布局写入与
`definition.put` 放在同一个 `editId` 里，因此定义和它的布局一起提交或一起回滚。

## 7. 撤销与重做

workspace 的 `_previous`/undo 快照已经包含 `definition_layouts`；修复前 `_next_state` 从旧 state
复制该字段，导致写入不生效。现在从 stage 取，撤销会恢复到写入前的布局，修订仍单调推进。

## 8. 保存与加载

保存走服务端序列化：`definition_layouts` 非空时写入 v4 文件。重新打开时 reader 校验并保留，
`snapshot.definitionLayouts` 返回给前端，进入编辑器时按版本读取；不含该字段的旧工程照常打开，
再次保存不会凭空新增空字段。

## 9. 兼容性

- v4 文件格式不变：字段本来就在已批准格式里，只是此前没有写入通道；
- 旧读者读到该字段会忽略（M2-R-14c 已登记“可读不可保留”）；
- 现有 HTTP 路由、错误码、修订语义、C ABI、SoundGraph Schema 均不变；
- 新的操作字段是可选的，旧客户端提交的 `metadata.set` 行为不变。

## 10. 是否需要 Schema 升级

不需要。`docs/contracts/anae-0.2.0.schema.json` 不描述文档事务的操作集合，v4 字段已在批准范围内；
SoundGraph Schema 仍为 `0.2.0`，工程格式仍为 v4。

## 11. 受影响的 API

| 层 | 变化 |
| --- | --- |
| `anae_core.workspace` | `metadata.set` 接受并校验 `definitionLayouts`，发布时使用 stage 值 |
| `packages/sdk`（TS 参考实现） | `SubgraphDocumentOperation.metadata.set` 增加同名字段，行为一致 |
| `packages/anae-api-client` | `DocumentEditOperation.metadata.set` 增加 `definitionLayouts?: DefinitionLayoutMap` |
| HTTP `/projects/{sid}/edits` | 载荷多一个可选字段，路由与响应不变 |
| Studio `projectStore` | 打开定义编辑器时读取，保存时随 `definition.put` 一起提交 |

## 12. 最小测试矩阵

| 用例 | 覆盖 |
| --- | --- |
| 写入后 snapshot/read_document 可见，只推进 definitionRevision | Python + TS 单元测试 |
| 未知定义键、未知局部节点、非有限坐标被拒绝且文档不变 | Python + TS 单元测试 |
| 省略字段保持已有布局 | Python 单元测试 |
| 撤销恢复上一份布局 | Python 单元测试 |
| 删除定义后同一次提交清掉其布局 | Python + TS 单元测试 |
| 保存 v4 再读回布局一致 | Python 单元测试 |
| Studio 拖动 → 保存新版本 → 重新进入 → 保存重开 | 浏览器场景 `definition-layout` |

## 13. 实施状态与回退

本轮已经按上述方式实现（Core、TS SDK、TS client、Studio store），浏览器场景
`definition-layout` 6/6 通过。如果 Tech Leader 认为这属于必须先评审再实施的契约变更，回退范围是
4 个文件加对应测试：`packages/anae-core/python/anae_core/workspace.py`、
`packages/sdk/src/{subgraph-types.ts,subgraph-workspace.ts}`、
`packages/anae-api-client/src/index.ts`、`apps/anae-editor/src/studio/store/projectStore.ts`；
前端会退回“内部布局不持久化”的已知缺陷状态。
