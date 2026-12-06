# M2-R-09a 目录状态与执行路径提案

2026-12-06 · Programmer 提交 Developer A 评审 · [任务卡](../../docs/development/tasks/plan/m2-r-soundgraph.md#首批返修与复验) · [模块矩阵](../../docs/development/module-catalog-matrix.md) · [首批复验](../../docs/development/m2-r-first-batch-review.md)

本文是 M2-R-09a 的候选实现说明和待评审决定：目录如何区分实际执行路径、支持限制和实测范围，以及公共查询返回什么形态。

## 结论

1. 目录保留 `webaudio` 作为**后端家族**身份（注册表、插件清单和记录都按它对齐），另增**执行路径**维度：`legacy`（旧渲染入口，运行时 backend id 为 `webaudio`）和 `plan`（编辑器默认计划适配器，运行时 backend id 为 `webaudio-plan`）。
2. 测量证据归属到实际产生它的路径：M2-R-01 基线与 M2-R-02b 目录运行都走计划适配器，因此记为 `plan`。查询计划路径可用运行时 id `webaudio-plan`，也可用家族 id 加 `conditions.path`。旧路径没有任何模块级测量，返回 `unverified / path-not-covered`，不借用计划路径证据。
3. `limited` 的语义收紧为「有匹配该路径与运行条件的测量，同时声明限制」：查询结果必须带证据 ID、测量范围和限制。没有测量的受限能力保持 `unverified`。gate 是正例（计划路径有 RMS 实测，但事件连线未执行），lowpass 是反例（后端记录有限制声明但无测量）。
4. `listModuleCatalog` 每个条目新增 `executionPaths`（逐路径状态、原因、证据 ID、测量范围、限制），`summary.paths` 按路径分别计数；26 个注册模块的全量对账不变。

## 公共状态语义

| 状态 | 判定 | 附带字段 |
| --- | --- | --- |
| `verified` | 后端家族、执行路径、运行模式、采样率、声道都匹配的测量存在 | `scope`（含 `path`）、`evidenceIds`、`path`、`executionPaths` |
| `limited` | 有上述匹配测量，但后端或该路径声明限制 | `limitations`、`scope`、`evidenceIds`、`path`、`executionPaths` |
| `unverified` / `no-matching-measurement` | 有行为记录，但该家族没有任何测量 | `measuredScopes: []` |
| `unverified` / `scope-not-covered` | 有测量但不覆盖模式／采样率／声道 | `measuredScopes` |
| `unverified` / `path-not-covered` | 家族有测量，但不在所查询路径 | `measuredScopes` 标出已有测量所在路径 |
| `unverified` / `backend-not-listed` | 查询的 id 既不是家族也不是已声明路径 | `behavior` |
| `unknown-module` / `unknown-version` | 注册表无此模块或版本 | `knownVersions` |

新增候选类型（`packages/contracts/src/query.ts`，加性）：

```ts
interface BehaviorExecutionPath {
  id: string;            // "legacy" | "plan"
  familyId: string;      // "webaudio"
  backendId: string;     // 运行时报告的后端 id
  status: "verified" | "limited" | "unverified";
  limitations?: string[];
}
// ModuleBehavior.executionPaths?: BehaviorExecutionPath[]
// MeasurementScope.path?: string; measured evidence.path?: string
// UnverifiedReason 增加 "path-not-covered"
```

`queryModuleBehavior` 的解析顺序：先看 `backendId` 是否等于家族 id，是则按家族查询（可再被 `conditions.path` 收窄）；否则看是否等于某个路径的运行时 id（如 `webaudio-plan`），解析到该路径。两处都不匹配才返回 `backend-not-listed`。

## 证据归属

| 测量来源 | 运行入口 | 归属路径 |
| --- | --- | --- |
| M2-R-01 基线（sine／gain／lfo／gate／mixer／delay） | `createPlanWebAudioRenderer`（`webaudio-plan`） | `plan` |
| M2-R-02b 噪声目录（white-noise／noise-burst） | `engine.openEngine(graph, undefined, "plan")` | `plan` |
| M1-06 计划路径失败对照 | 计划适配器 | 只作为路径能力差异证据，不是模块测量 |
| 旧渲染入口 | `createWebAudioRenderer`（`webaudio`） | 无模块级测量，保持 `unverified` |

测量范围统一为离线、48 kHz、单声道；实时、44.1 kHz、立体声不借用这些证据。gate 的计划路径 `limited` 附带 2 条 RMS 证据 ID 与测量范围。

## 自动对照（`tests/anae-editor/module-catalog.test.ts`）

- 26 个注册模块与目录记录 1:1，逐模块端口／参数／时间引用一致。
- 跨路径正例：`anae.sine` 查 `webaudio-plan` → `verified`，`scope[].path = "plan"`。
- 跨路径反例：`anae.sine` 查 `webaudio` + `path = "legacy"` → `unverified / path-not-covered`。
- 受限正例：`anae.gate` 计划路径 → `limited`，证据 ID、范围、限制齐全。
- 受限反例：`anae.lowpass` 无测量 → `unverified / no-matching-measurement`，不会因为后端记录有限制就变 `limited`。
- 未测条件反例：realtime／44.1 kHz／立体声 → `unverified / scope-not-covered`。
- 目录路径计数：`plan` 7 verified／1 limited／18 unverified；`legacy` 26 全 unverified。
- 目录结果深拷贝冻结；外部消费者通过 `listModules()` + `listModuleCatalog` 得到同一结果。

## M2-R-09b 返修：运行时 ID 与显式路径冲突（2026-12-06）

首批返修复验发现：查询 `backendId: "webaudio-plan"` 同时传 `conditions.path: "legacy"` 时，旧实现让显式路径覆盖运行时 ID，返回 `verified` 并带上计划后端与旧路径证据，两个选择器被混用。

修复规则：

1. 运行时后端 ID 已经隐含执行路径时（例如 `webaudio-plan` → `plan`），显式 `conditions.path` 必须与之一致；不一致返回

   ```json
   {
     "status": "unverified",
     "reason": "path-conflict",
     "diagnostic": "Backend id webaudio-plan selects execution path plan, but path legacy was requested; omit one selector or use the matching path."
   }
   ```

   不返回任何证据 ID 或已验证结论。
2. 家族名加显式路径继续可用：`backendId: "webaudio"` + `conditions.path: "legacy" | "plan"`。
3. 运行时 ID 单独使用继续自动定位路径（`webaudio-plan` → `plan`）。
4. 目录条目新增 `diagnostic` 字段，把冲突诊断透出给调用方；26 个内建注册项的对账和有限证据语义不变。

候选类型变化（加性）：`UnverifiedReason` 增加 `"path-conflict"`；`ModuleBehaviorQuery` 的 `unverified` 变体增加可选 `diagnostic`；`ModuleCatalogEntry` 增加 `diagnostic: string | null`。

自动对照在 [module-catalog.test.ts](../../tests/anae-editor/module-catalog.test.ts)：用同时具有 `plan` 与 `legacy` 测量（legacy 为注入测试数据）的目录，覆盖一致选择、家族加路径、冲突诊断、缺测条件和 26 模块对账；复现脚本 [probe-07b-09b.mjs](../../work/m2-r-07-09/tools/probe-07b-09b.mjs) 的修复后输出固定在 [probe-07b-09b-after.json](../../work/m2-r-07-09/results/probe-07b-09b-after.json)。

## 需要 Developer A 评审的决定

1. **路径身份**：用 `legacy`／`plan` 作为路径 id、`webaudio`／`webaudio-plan` 作为运行时后端 id、`webaudio` 作为家族 id，是否接受；是否需要把路径 id 改成正式后端 id（例如 `webaudio-legacy`）。
2. **证据归属**：M2-R-01／02b 的既有测量归到 `plan` 路径是否认可；旧路径“有执行代码但无测量”保持 `unverified` 是否可接受。
3. **limited 语义**：`limited` 必须附带匹配证据与范围；没有测量的限制声明只作为记录字段、不改变查询状态。是否还有需要单独表达“已实现但未测”的状态。
4. **目录形态**：`executionPaths` / `summary.paths` 的字段命名与粒度；是否要在 M2-R-14 前冻结这些类型。
5. **索引位置**：`builtinModuleBehaviors` 继续留在 `packages/sdk` 还是移到独立目录包；`listModuleCatalog` 的公共位置。
6. **未来扩展**：事件连线（M1-06）、子图调用节点、实时路径、更多后端如何进入同一路径维度，是否需要提前规定路径 id 的命名规则。

## 回退

删除 `executionPaths`、`path` 条件和 `path-not-covered` 后，目录回到“后端家族 + 条件范围”的单层语义，旧调用方（不带 `path`）的行为不变；记录里的测量与限制保留。实现只用加性字段，不改变 SoundGraph 与工程格式。

## 复跑

```text
node --test --test-isolation=none tests/anae-editor/module-catalog.test.ts
node work/m2-r-09/scripts/enumerate-registry.mjs
node work/m2-r-09/scripts/check-measured-cases.mjs
```