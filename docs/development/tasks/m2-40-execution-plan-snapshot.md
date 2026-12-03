# M2-40 · 补齐执行计划的渲染快照

- **负责人** Developer A。
- **依赖** M2-39 技术复验通过。
- **状态** 运行时快照、音频对照和 [M2-40b](m2-40b-snapshot-deep-readonly-types.md) 的嵌套类型均通过 Tech Leader 独立复验。 [复验记录](../../PROGRESS.md#2026-12-03--fm共振与只读类型独立复验)

## 执行交接

- **目标** 从一份已验证的图生成可用于对照渲染的独立快照。计划记录执行顺序，快照保留渲染所需的图数据，例如节点参数、参数曲线、时间线、随机种子、连线、输出及图修订。
- **范围** `packages/soundgraph/src/execution-plan.ts`、`packages/soundgraph/src/index.test.mts`、本卡与进度。复用 `buildExecutionPlan` 及现有验证。优先保存一份独立的只读快照和节点顺序，避免同一参数同时存在多处来源；调整包内测试时保留 M2-39 的验收覆盖。
- **行为** 保留原项目的数组顺序、同刻时间线事件顺序、显式参数和缺省参数的区别、精确模块版本、种子及现有诊断。数组、端点和参数映射在类型和运行时都应只读。修改原图后，先前计划的快照保持独立。保留现有素材引用数据，解码后的素材、注册回调、音频节点和播放状态由宿主持有。
- **验收** 补测试验证 0.1.0 和 0.2.0 图、参数曲线、同刻事件、固定种子、两份计划隔离、缺输出及非法环路。运行 `node --test packages/soundgraph/src/index.test.mts` 和 `npm.cmd test`。回退只撤本项的快照及测试。包入口和生产渲染保持现状。

## 2026-12-03 · 实施与验证记录

### 变更

- `ExecutionPlan` 改为两部分：`order` 是按依赖排序的节点元数据，`snapshot` 是独立的完整 `SoundGraph`。
- 快照包含节点参数、包络、时间线、种子、图修订、连线、输出、层和 Schema 版本；执行顺序只保留节点 ID、模块 ID 和精确版本。
- 使用 `structuredClone` 复制后再递归 `Object.freeze`；参数、包络、时间线、端点和输出在运行时也只读。没有从原图补字段，也没有向原图写回。
- 计划仍只在包内使用，包入口和 Web Audio 生产路径未改。调整 M2-39 的测试字段以匹配 `order`／`snapshot`，原覆盖保留。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts
# 12 tests, pass 12

npm.cmd test
# tests 262, pass 262, fail 0

npm.cmd run build
# 通过
```

新增快照测试覆盖：

- 0.1.0 和 0.2.0 图都保留原版本。
- 节点参数、增益包络、时间线、种子和图修订原样复制。
- 同刻事件保持数组顺序 `event-first`、`event-second`。
- 显式参数与空参数对象保持区别。
- 修改原图参数、包络、时间线和种子后，已生成快照不变；快照和嵌套参数被冻结。
- 缺输出、循环和非法图继续返回原诊断。

### 人工验收

1. 运行包内测试，核对快照字段和冻结行为。
2. 检查 `packages/soundgraph/src/index.ts` 未导出计划类型或入口。
3. 打开编辑器试听和导出，确认仍走原路径。

### 已知问题

- 快照只存图数据，不存解码后的音频、素材注册回调、Web Audio 节点或播放状态。
- 计划不筛除不可达节点，也不执行 DSP。
- 包内计划结构变化不影响公共 `validateSoundGraph`。
