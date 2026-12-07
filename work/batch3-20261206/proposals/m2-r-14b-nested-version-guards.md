# M2-R-14b 提案：嵌套版本保护与撤销后的请求失效

2026-12-06 · Programmer · 候选，待 Developer A 评审 · 复验记录 [m2-r-third-batch-review](../../../docs/development/m2-r-third-batch-review.md)

## 1. 问题

1. **嵌套绕过版本保护**：主图通过 `Outer@0.1.0` 调用 `Inner@0.1.0` 时，只改 Inner 同版输出（`definition.edit` 或 `definition.put`）会成功，展开输出从 220 Hz 变为 440 Hz；直接由主图调用 Inner 时两入口都会拒绝。原因是保护只看主图直接 call 节点，没有沿定义内部引用递归。
2. **撤销后旧请求重新生效**：撤销把定义修订恢复为旧值并清空回执，旧 editId 请求得到 `replayed:false` 后再次写入；撤销前已冲突的旧修订请求在修订回退后也能写入。图命令存在同类风险。

## 2. 语义（候选）

- **精确版本保护**覆盖直接与嵌套依赖：定义版本只要可从主图 call 节点到达（直接调用，或沿定义内部 `anae.subgraph.*` 调用递归），结构性修改就必须新建版本；纯展示元数据（`description`、端口 `displayName`/`description`）允许原地改。
- 两个入口一致：`definition.edit` 的结构性 edits 与 `definition.put` 覆盖同 id@version 的结构变更都按同一闭包判断；失败原子、状态不变。
- **显式升级**：`definition.put` 新版本（父定义也需新版本，内部调用指向新子版本）与 `call.upgrade` 可在同一次原子文档编辑中完成；不自动静默升级。
- **撤销后请求失效**：
  - 撤销恢复内容，但 graph/definition 修订单调推进，不回退到旧值；
  - 被撤销的 editId 与图 commandId 永久作废，任何重放/复用返回定位错误，不再写入；
  - 撤销前已存在但未提交的旧修订请求因修订不再匹配而 `REVISION_CONFLICT`；
  - 基于撤销后当前修订的新 editId/commandId 正常提交；图操作与定义操作共用该规则。
- 错误码候选：撤销后重放已作废 id → `INVALID_GRAPH`（带 `editId`/commandId 定位）；旧修订 → `REVISION_CONFLICT`；结构保护 → `LOCKED_SCOPE`。是否新增独立 `UNDONE_REPLAY` 码留 A 评审。

## 3. 兼容与回退

- 加性行为变更（候选，未发布）：没有撤销时，现有提交/重放/修订语义不变；`undo()` 的返回修订号将大于之前的旧修订（单调），依赖“撤销后修订回退”的调用方会看到修订冲突，这是本次修复目的。
- 不改变 v4 文件字段、定义 schema、Core 图命令格式；回退方式是恢复 workspace 的旧 undo/usage 判断，旧缺陷随之回归。

## 4. Developer A 评审问题

1. 嵌套引用保护是否按“可达闭包”作为正式语义；父定义只是被其它未使用定义引用时是否保护（当前从主图可达才保护）。
2. 撤销后修订单调推进是否作为契约；是否需要同时提供显式 redo 或历史栈。
3. 已撤销 id 永久作废是否接受；是否新增独立错误码。
4. `definition.put` 覆盖同版但内容完全相同（no-op）是否应允许/幂等；当前按结构变更保护处理，内容相同也不视为重放。
5. 定义删除与嵌套引用的原子事务范围是否本阶段补齐。