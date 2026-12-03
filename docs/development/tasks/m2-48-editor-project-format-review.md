# M2-48 · 评审子图工程正式保存格式和迁移

- **负责人** Developer A，Developer B 审阅 Studio 侧兼容性。
- **依赖** [M2-47b](m2-47b-trial-save-guard.md)。
- **状态** 正常样例的只读迁移与 WAV 对照通过独立复验，[M2-48b](m2-48b-formal-migration-validation.md) 的原复现通过。正式入口及子图内采样限制由 [M2-49](m2-49-formal-project-pilot.md) 补齐后评审。

## 执行交接

- 在现有 SoundGraph 规范和 ADR 中给出正式工程文件提案，补可复跑的只读迁移样例和回归验证。改动限于 `docs/contracts/`、`docs/adr/`、`tests/anae-editor/`、`tests/fixtures/` 及任务记录。优先复用既有候选读写器、旧工程验证器、子图展开和执行计划对照。
- 推荐在工程文件层承载子图。调用图及其精确版本的内嵌定义是编辑数据，展开图由它们生成并交给现有执行计划。若正式格式也记录展开图，规定它是可丢弃缓存以及如何发现不一致。说明节点名称、布局、素材与绑定怎样无损保存，以及当前仍受限制的组合如何诊断。
- 给出 v1/v2、现有 v3 试用候选、未来正式文件各自的读取、保存、另存和旧版拒绝提示。试用升级保留原文件，未知或损坏版本明确拒绝；列出对 Studio、SDK 和第三方工具的影响及恢复方法。
- 用仓库内夹具或测试生成数据。核对旧普通与带素材工程仍可读取，候选迁移后定义、调用 ID、公开参数、布局和 WAV 保持一致，未知版本或缺定义拒绝。运行工程读写定向测试、`npm.cmd test`、Python 契约测试、契约类型检查和 `npm.cmd run build:editor`。记录哪些是可运行的迁移证明，哪些仍待正式实现。
- 决策由项目负责人确认，Developer B 审阅文件层兼容性。若需修改公共 SoundGraph／SDK，附影响清单，按既有公共契约评审流程单独立项。当前交付评审材料和验证，生产写入与默认入口沿用试用基线。

## 2026-12-03 · 评审材料与验证记录

### 提案

- 正式工程建议 `format: "anae-project"`、`fileVersion: 4`，字段为 `graph`（原始调用图和宿主图）、`layout`、`nodeNames`、`sampleBindings`、`assets`、`subgraphDefinitions`。展开图由调用图和内嵌定义生成，不作为作者数据保存。
- 公共 `SoundGraph` 仍为 0.2.0，SDK 入口不变；子图只在工程包装层解释。
- 完整决策、备选方案、字段说明、Studio／第三方工具影响和审批回退见 [ADR 0005](../../adr/0005-editor-project-subgraphs.md)；规范摘要见 [SoundGraph 正式工程格式提案](../../contracts/soundgraph.md#正式工程格式提案待评审)。

### 兼容矩阵

| 来源 | 默认打开 | 保存／另存 | 素材与名称 | 展开图 | 拒绝与恢复 |
| --- | --- | --- | --- | --- | --- |
| v1 普通 | 是 | 现有 v2；可只读迁移到 v4 样例 | v1 无素材；名称按现有读取 | 不需要 | 缺字段按现有错误；失败保留当前工程 |
| v2 普通／带素材 | 是 | 现有 v2；可迁移到 v4 | 完整保留 | 不需要 | 损坏素材现有诊断；不覆盖原文件 |
| v3 试用候选 | 仅 `?trial=subgraph` | 试用 v3；可迁移到 v4 | v3 本身限制素材和名称 | 读取时展开 | 缺定义／版本不匹配拒绝 |
| v4 正式 | 批准后默认入口 | v4 | 完整保留 | 从调用图生成 | 未知版本拒绝，旧客户端提示更新 |
| 未知／损坏 | 否 | 不写 | 不读取 | 不执行 | 保留当前工程和未保存编辑 |

### 可复跑迁移样例

- [`tests/fixtures/plan-render/formal-project.ts`](../../../tests/fixtures/plan-render/formal-project.ts)：v3 → v4、v1／v2 → v4 的只读迁移和读取器。
- [`tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json`](../../../tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json)：仓库内 v3 样例。
- [`tests/anae-editor/formal-project.test.ts`](../../../tests/anae-editor/formal-project.test.ts)：4 项通过，覆盖调用 ID、定义、公开参数、布局、名称、素材、未知版本、缺定义和计划顺序。
- `node --test tests/anae-editor/formal-project.test.ts`、`npm.cmd test`（324 项）、Python 契约（11 项）、契约类型检查和 `npm.cmd run build:editor` 通过。

### WAV 对照

`work/m2-48/migrate-wav.mjs` 从 v3 样例迁移到 v4，两份图各渲染 0.12 秒、48 kHz、立体声：

- 字节均为 23,084，5,760 帧，SHA-256 `865f0e28…`，逐字节相同。
- 调用 ID 仍为 `pulse-a`／`pulse-b`，参数 `660／0.4`、`330／0.6`，定义 `anae.subgraph.energy-pulse@0.1.0`，布局一致。
- 结果：[`work/m2-48/result.json`](../../../work/m2-48/result.json) · [`migrated-project.json`](../../../work/m2-48/migrated-project.json)

### 待决策与影响

- 待项目负责人确认 v4 版本号和字段命名；Developer B 审阅 Studio、Mock、第三方读取工具兼容性。
- 生产写入、默认入口、自动迁移和“另存为 v4”按钮未实现；本轮只有只读迁移证明。
- 若采用 v4，旧 Studio 需拒绝并提示升级；第三方工具若只认识 SoundGraph，需要目录查询或展开导出。
- 若决定改公共 SoundGraph 或 SDK，另立公共契约评审，列出调用方、迁移方法和审批；本轮不改。
- 变体种子和候选轨迹不进入首版 v4；采纳后的公开参数已在调用节点中。若以后保留变体历史，作为可选、无运行语义的编辑器元数据另议。
- 回退只删除 ADR、迁移样例和测试；现有工程、WAV 基线和试用入口不受影响。

### 后续返修

- M2-48b 已拒绝早期有损 v3，并补齐 v4 的名称、布局、绑定、素材编码和引用校验；v2 缺失素材恢复保留。测试从仓库外绝对路径可运行，合法 v3→v4 WAV 仍逐字节一致。见 [M2-48b](m2-48b-formal-migration-validation.md)。
