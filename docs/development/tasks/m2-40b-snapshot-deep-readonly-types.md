# M2-40b · 让执行计划的嵌套快照在类型上只读

- **负责人** Developer A。
- **依赖** M2-40 的本地实现。
- **状态** Tech Leader 独立技术复验通过。 [复验记录](../../PROGRESS.md#2026-12-03--fm共振与只读类型独立复验)

## 复现与影响

`ExecutionPlan.snapshot` 当前使用 `Readonly<SoundGraph>`，只约束最外层字段。在一个只导入该内部类型的 TypeScript 文件里，给 `snapshot.connections[0]!.to.portId`、`snapshot.nodes[0]!.parameters` 或 `snapshot.timeline[0]!.timeSeconds` 赋值，严格类型检查仍返回成功。运行时快照已经递归冻结，因此这类代码会编译过去，执行到赋值时可能抛错。现有编辑器试听和导出不会触发该路径。

## 执行交接

- 修改范围为 `packages/soundgraph/src/execution-plan.ts`、相关包内测试和 `tests/fixtures/plan-render/` 中的类型检查、本卡和进度。给执行计划的快照加递归只读类型，保留包内可正常构建和读取的行为，以及现有的运行时冻结。保留公共 SoundGraph、Renderer 和工程格式。
- 添加编译期断言，覆盖端点、参数对象、包络点和时间线字段赋值被拒绝，正常读取仍可用。可用根 TypeScript 配置已纳入的文件和 `@ts-expect-error`。原图修改后计划保持旧值的运行时回归继续通过。
- 运行 `node --test packages/soundgraph/src/index.test.mts tests/anae-editor/execution-plan-render.test.ts`、`npm.cmd test`、`npm.cmd run build`。复跑 M2-41 的一个真实 WAV 样例，核对同一设置下文件一致。若现有调用确实需要公共签名调整，记录影响并交 Tech Leader 评审。

## 2026-12-03 · 实施与验证记录

### 类型改动

- 在 `packages/soundgraph/src/execution-plan.ts` 增加递归映射类型 `DeepReadonly<T>`，把对象每一层属性、数组元素、记录值和元组元素都变成只读；函数类型保持原样。
- `ExecutionPlan.snapshot` 从 `Readonly<SoundGraph>` 改为 `DeepReadonly<SoundGraph>`。`DeepReadonly` 只在包内类型层使用，不新增公共包导出，也不改运行时结构、序列化或 Renderer 签名。
- 现有 `deepFreeze(structuredClone(graph))` 保留，运行时冻结行为不变。`DeepReadonly` 与 `SoundGraph` 的只读集合结构相容，现有 `analyzeGraphDuration`、`renderToBase64`、`planRequest` 等读取路径不需要改签名。
- 新增 [`tests/fixtures/plan-render/deep-readonly-types.ts`](../../../tests/fixtures/plan-render/deep-readonly-types.ts)，由根 TypeScript 配置纳入构建：
  - `readSnapshotFields` 读取节点、参数、端点、包络点、时间线和层字段，必须继续编译。
  - `rejectedSnapshotWrites` 用 12 个 `@ts-expect-error` 覆盖端点端口和端点对象、参数记录和参数值、包络映射、包络点和时间、时间线字段、节点字段、层字段、输出端点、快照节点数组。
- `tests/anae-editor/execution-plan-render.test.ts` 增加运行时冻结回归：检查快照、节点、参数、包络点、连接端点、时间线事件和层都是 `Object.isFrozen`，并用严格模式赋值确认端点、参数、包络值、时间线时间和层名都会抛错。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts tests/anae-editor/execution-plan-render.test.ts
.\node_modules\.bin\vue-tsc.cmd --noEmit
```

- 19 项通过：soundgraph 包测试 12 项（含原计划的顺序、隔离和包络），执行计划渲染测试 7 项（含新增冻结回归）。
- `vue-tsc --noEmit` 通过；编译期文件里的 12 个写操作都被拒绝，正常读取和原有调用没有报错。
- 若把 `ExecutionPlan.snapshot` 退回 `Readonly<SoundGraph>`，这些 `@ts-expect-error` 中针对端点、参数对象、包络点、时间线和层字段的条目会变成未使用，构建会失败；这正是本卡要补的缺口。

### 真实 WAV 对照

使用 Chrome、远程调试端口 9223、脚本 [`work/m2-40b/plan-check.mjs`](../../../work/m2-40b/plan-check.mjs)，从 `fixedSeedNoiseGraph` 生成计划，用 `plan.snapshot` 渲染 1 秒、48 kHz、单声道 WAV：

| 文件 | 字节 | SHA-256 |
| --- | --- | --- |
| `work/m2-40b/fixed-noise-plan.wav` | 96,044 | `4b638e6ba420265cd1e2f191db9c46ad42b3fb7f6422ae7457776de522fe4f5f` |
| `work/m2-41/fixed-noise-plan.wav` | 96,044 | 同上 |
| `work/m2-41/fixed-noise-original.wav` | 96,044 | 同上 |

- 三份文件逐字节相同；M2-41 的截图和真实输出没有因类型改动变化。
- 同一浏览器会话中，计划快照的节点、参数、端点、包络点、时间线事件、层和数组都是冻结的；五类严格模式写入都抛出异常。
- 结果在 [`work/m2-40b/result.json`](../../../work/m2-40b/result.json)。

### 已知问题

- `DeepReadonly` 是类型层约束，不能阻止绕开 TypeScript 的 `as any` 或反射；运行时保护仍靠 `deepFreeze`。
- 递归类型只覆盖本仓库 SoundGraph 的普通对象、数组和元组；如果未来加入 `Map`、`Set`、`Date` 或类实例，需要扩展映射规则。
- 本项没有改公共包入口。三项完成后统一复跑：287 项 TypeScript、10 项契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建全部通过；详见 [PROGRESS](../../PROGRESS.md#2026-12-03--m2-29m2-30m2-40b-统一自测复跑)。
