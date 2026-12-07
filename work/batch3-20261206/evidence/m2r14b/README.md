# M2-R-14b 证据：嵌套版本保护与撤销后的重放

2026-12-06 · Programmer 候选修复证据 · 工作副本 `work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b`，未提交未推送）

复验记录：[m2-r-third-batch-review](../../../docs/development/m2-r-third-batch-review.md) 的 M2-R-14b。

## 0. 复现与复跑

```powershell
cd work/anae-batch3-20261206

# Tech Leader 原始复现（修复前读数：kind=before）
node work/batch3-20261206/tools/tl-third-batch-contract-probes.mjs
# 修复前：外层调用 Inner@0.1.0 时 definition.edit/put 均成功，展开输出 220→440；
#         撤销后旧 editId 再次写入、旧冲突请求也成功。

# 本卡修复后的验收探针（覆盖原探针的所有正反例，并更正“撤销后二次撤销”的旧假设）
node work/batch3-20261206/tools/probe-m2r14b.mjs

# Node 回归
node --test --test-isolation=none tests/anae-editor/subgraph-version-guards.test.ts
```

原始 TL 探针在修复前会暴露缺陷；修复后其“撤销后再次提交旧请求/二次撤销”的步骤不再符合新语义，因此验收改用 `probe-m2r14b.mjs`（同一 fixtures/入口，覆盖同样范围并写明新断言）。修复前读数保留在 `work/batch3-20261206/evidence/tl/tl-contract-probes-before.json`。

## 1. 根因与修复

- 根因：`definition.edit` / `definition.put` 的“已使用定义不可原地改结构”保护只看**主图直接 call 节点**。主图只调用 `Outer@0.1.0`、由 Outer 内部调用 `Inner@0.1.0` 时，Inner 不在主图节点里，保护被绕过，展开声源在同版内从 220 Hz 变成 440 Hz。
- 修复：
  1. 逐精确实例版本计算**可达使用闭包**：从主图全部子图 call 节点出发，沿定义内部 `anae.subgraph.*` 调用递归收集直接/嵌套使用版本；`definition.edit` 与 `definition.put` 的结构性变更都按该闭包拒绝，诊断说明直接 call 与嵌套父定义。纯展示元数据（description/端口显示文本）仍可原地编辑。
  2. 失败先 staging 后校验，拒绝时图、定义、修订、历史均不变。
  3. 显式升级可用：`definition.put` 新版本（含父定义新版本）与 `call.upgrade` 同一次原子编辑可完成，实例版本显式更新。
  4. 撤销语义：撤销恢复内容的同时将 graph/definition 修订**单调推进**，并作废本次 commit 的 editId 与图命令 id：旧 editId replay、旧修订请求、旧图命令都不能重新写入；使用新修订的新编辑仍可提交。图命令与定义操作共用该撤销/回执规则。
- 契约影响（候选）：`SubgraphWorkspace.undo()` 后修订号不回退；被撤销的 editId/commandId 永久失效；`replayed:false` 只用于从未撤销的重复请求。其余错误码沿用 `LOCKED_SCOPE`/`INVALID_GRAPH`/`REVISION_CONFLICT`。详见 [提案](../../proposals/m2-r-14b-nested-version-guards.md)。

## 2. 实际读数（`result.json`）

| 检查 | 读数 |
| --- | --- |
| 直接/嵌套 × edit/put 四个结构修改 | 全部 `LOCKED_SCOPE`；前后展开输出均 220 Hz；修订不变 |
| 展示元数据编辑（嵌套使用中的 Inner） | 成功，description 更新，结构/声音不变 |
| 显式升级（Inner@0.2.0 + Outer@0.2.0 + call.upgrade） | 成功；主图实例 `outer@0.2.0`；展开输出 440 Hz |
| 提交→立即重放 | 第一次 ok/replayed:false；第二次 ok/replayed:true |
| 旧修订请求 | `REVISION_CONFLICT` |
| 撤销 | 成功；修订推进（graph 0→1，definition 1→2），内容恢复 |
| 撤销后旧 editId / 旧修订请求 | `INVALID_GRAPH`（editId 已撤销）/ `REVISION_CONFLICT`；均不写入 |
| 撤销后新修订编辑 | 成功（graph 1 / definition 3） |
| 图命令提交→重放→撤销→旧命令重放 | 首次 ok、重放 ok 且状态不变、撤销 ok、旧命令 `INVALID_GRAPH` 拒绝；新修订新命令成功 |
| 原子失败 | definition.put 与非法 graph.apply 同批失败后，图/定义/修订与之前完全一致 |

## 3. Node 回归

`tests/anae-editor/subgraph-version-guards.test.ts` 4 项通过：直接/嵌套结构保护原子性、元数据可编辑与显式升级、撤销后旧定义/图请求失效、同批失败回滚。全量 Node 回归见统一交付包。

## 4. 未覆盖

- 多步撤销/重做：公共 workspace 仍是单步撤销；本轮只定义“撤销后旧请求失效”，不做历史栈扩展。
- 定义删除与嵌套引用的组合（本轮新增了嵌套引用保护，但没有把“同批删除父/子定义”做成完整事务用例）。
- 实时试听与 UI 点击路径：14b 是 SDK/事务层修复，普通画布接线在 M2-R-10a 与既有 82 项点击检查中回归。