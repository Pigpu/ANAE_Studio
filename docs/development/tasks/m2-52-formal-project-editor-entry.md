# M2-52 · 准备正式 v4 工程的显式打开和另存

- **负责人** Developer A，Developer B 审阅 Studio 兼容性。
- **前置** [M2-49](m2-49-formal-project-pilot.md)、[M2-51b](m2-51b-portable-sdk-handoff.md)。正式接入以 [ADR 0005](../../adr/0005-editor-project-subgraphs.md) 获批为准。
- **状态** 当前代码已独立复验 v1/v2 回归、默认画布的 v4 拒绝及 v4 隔离页重开。正式画布接入仍需项目负责人确认格式及 Developer B 审阅。

## 执行交接

- 审批前先准备正常编辑器的验收用例和接入说明，复用现有 `formal-project.ts` 和隔离页。确认 v4 的识别方式、显式另存操作及旧版恢复办法。说明文件格式变化影响 Studio 与第三方读取工具，SoundGraph 0.2.0 和公共 SDK 沿用现状。写出当前可复验和等待审批的项目。
- 项目负责人明确确认 v4 且 Developer B 完成兼容性审阅后，在 `apps/anae-editor/src/` 接入明确的 v4 打开与另存。让一个工程同时保存名称、布局、纯 DSP 子图、公开值、顶层采样字节及绑定。复用已有解码、SDK、执行计划和保存失败保护。旧 v1/v2 默认写入、v3 试用入口和原磁盘文件保留。
- 验收通过正常画布完成 v4 打开、修改、另存和新配置重开。真实 WAV 与隔离页基线对照，验证 v1/v2/v3 旧工程、坏 v4、版本提示、撤销和素材绑定。执行定向测试、全套测试、契约、类型检查和编辑器构建。若审批仍在等待，就交付验收资料并标明接线待审批。回退只移除新入口，原文件可在现有路径重开。

## 2026-12-03 · 验收材料记录

- 新增 [`docs/development/v4-editor-acceptance.md`](../../development/v4-editor-acceptance.md)：识别方式、隔离页复用、14 项验收矩阵、正常画布接入步骤、Studio／第三方影响、当前可复验命令和待确认事项。
- 当前可复验：v4 读取器、坏字段／未知版本、子图内采样拒绝、顶层采样绑定、名称、布局、v1/v2/v3 旧工程、真实隔离页 WAV。
- 当前**未接线**：正常编辑器画布没有 v4 打开和另存按钮；默认保存仍是 v1/v2，v3 仍从试用入口读取。因此“正常画布打开、改参、另存、新配置重开”尚未实际执行，不能标记为通过。
- 隔离页已有等价闭环：v4 打开、改 A、另存、新 Chrome 配置重开，WAV 逐字节一致（96,044 字节、`875de0c8…`）；它是审批前的证据，不代表正常画布已接入。
- 审批状态：ADR 0005 仍为提议，项目负责人未确认版本／字段，Developer B 未完成 Studio 兼容性审阅；接线等待批准。
- 公共 SoundGraph 0.2.0、SDK 和命令未改；回退只撤新入口，原文件可在隔离页重开。

## 2026-12-03 · 待审批下的本地复验记录

审批状态没有变化：ADR 0005 仍是提议，仓库里没有项目负责人确认格式或 Developer B 完成 Studio 兼容性审阅的记录。按任务卡「若审批仍在等待，就交付验收资料并标明接线待审批」，本轮只做不改入口的本地复验，没有在正常画布接线，也没有把该项算作通过。

### 为什么要在这轮复验 v4 读取

M2-50c 把定义结构校验收敛到工程读取器共用的 `parseDefinitionValue`，`formal-project.ts` 经 `parseCandidateProject` 读 v4 时会走同一段代码。v4 隔离页的打开与另存因此需要一次真实回归，不能只看单元测试。

### 复验结果

| 用例 | 结果 | 证据 |
| --- | --- | --- |
| v1 工程默认打开、导出与参考 WAV | 通过 | 7 张卡片、修订 36；48,044 字节、12,000 帧，与 `tests/fixtures/handoff/manual-reference.wav` 逐字节相同 |
| 正常画布打开 v4 | 按预期拒绝 | 提示「无法打开：不支持的工程文件版本：4。」；修订仍为 36、卡片仍为 7 |
| 坏 v4 打开后当前工程保留 | 通过 | 拒绝后再次导出，与拒绝前逐字节相同 |
| v2 带素材工程打开、编辑、保存、重开 | 通过 | 打开修订 4、4 张卡片；把 `osc.frequency` 440→660，修订 5；默认另存仍是 `fileVersion: 2`，3 个素材／3 条绑定；重开后值仍为 660，WAV 往返逐字节相同 |
| v4 隔离页打开与参考 WAV | 通过 | 修订 8，2 个子图调用＋1 个顶层采样；96,044 字节，与 `tests/fixtures/handoff/v4-reference.wav` 逐字节相同 |
| v4 改参、另存、重开 | 通过 | `pulse-a.pitchHz` 550→660，修订 8→9，WAV 随之改变；另存保留 `fileVersion: 4`、1 份定义、6 个名称、7 个布局点、1 个内嵌素材；重开后仍为 660，WAV 与另存前逐字节相同 |
| 页面未处理异常 | 无 | 三个流程都记录 `unhandledrejection`，均为空 |

补充说明：v2 那次改的是 `osc.frequency`，该振荡器不在输出路径上（工程输出接在采样节点），所以 WAV 本来就不该变化；这一步验证的是「旧工程仍可编辑、保存并重开」，声音一致性由 v2 的往返比较单独确认。

### 复跑命令

```powershell
# 服务与浏览器同 M2-50c 的记录（vite 5212、Chrome CDP 9266）
node work/m2-52/run-m2-52.mjs
node --test tests/anae-editor/formal-project.test.ts tests/anae-editor/subgraph-project.test.ts tests/anae-editor/sdk-handoff.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

产物：[结果](../../../work/m2-52/m2-52-result.json) · `work/m2-52/downloads/`（v1／v2／v4 的 WAV、另存的 v4 与 v2 工程、`v4-saved.soundgraph.json`）。

### 仍然等待审批、因此没有做的部分

- 正常画布的「打开 v4」「另存为 v4」入口与接线。
- 正常画布下的 v4 改参、撤销、另存和新 Chrome 配置重开。
- Studio／第三方读取工具对 v4 包装和定义目录的兼容性结论（Developer B 审阅）。
- 默认保存版本是否允许出现 v4 选项，入口如何命名。

这些项在获批后按 [`v4-editor-acceptance.md`](../../development/v4-editor-acceptance.md) 的接入步骤执行；本轮不改动默认保存与试用入口，回退时无需撤销任何入口改动。

## 2026-12-03 · 本轮复核（审批仍未齐）

审批状态没有变化：[ADR 0005](../../adr/0005-editor-project-subgraphs.md) 仍是提议，仓库里没有项目负责人确认格式或 Developer B 完成 Studio 兼容性审阅的记录。按任务卡，正常画布的 v4 打开与另存仍未接线，本项不算通过。

本轮改动了 `apps/anae-editor/src/`（新增 `agent-draft.ts`），没有动 `App.vue` 和 v4 读写模块，但仍按验收材料重跑了一次浏览器回归，确认现状没有漂移：

| 用例 | 结果 | 证据 |
| --- | --- | --- |
| 正常画布打开 v4 | 按预期拒绝，当前工程保留 | 提示「无法打开：不支持的工程文件版本：4。」，修订 36、7 张卡片不变 |
| v1 工程导出 | 通过 | 48,044 字节、12,000 帧，与 `manual-reference.wav` 逐字节相同；拒绝 v4 后再次导出仍相同 |
| v2 带素材工程编辑、另存、重开 | 通过 | 修订 4→5，默认另存仍为 `fileVersion: 2`，3 个素材／3 条绑定，重开后值保留，WAV 往返逐字节相同 |
| v4 隔离页打开、改参、另存、重开 | 通过 | 与 `v4-reference.wav` 逐字节相同；`pulse-a.pitchHz` 550→660 后修订 9，另存保留 4 版包装、1 份定义、6 个名称、7 个布局点、1 个素材；重开后 WAV 逐字节相同 |

复跑：`node work/m2-52/run-m2-52.mjs`（vite 5212、Chrome CDP 9266），结果写入 [work/m2-52/m2-52-result.json](../../../work/m2-52/m2-52-result.json)。接线仍等审批，待办列表同上。
