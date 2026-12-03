# M2-43 · 让 Web Audio 读取编译好的执行计划

- **负责人** Developer A。
- **依赖** M2-40b 已独立复验，M2-30b 自测通过。
- **状态** Tech Leader 独立技术复验通过。 [复验记录](../../PROGRESS.md#2026-12-03--共振电平与执行计划接入独立复验)

## 执行交接

- **目标** 在测试入口启用真正使用依赖顺序的 Web Audio 编译路径。M2-41 已验证同一快照可以交给旧渲染器，本项还要核对渲染器使用计划顺序时的声音和错误行为。
- **范围** SoundGraph 和 Web Audio 包的内部实现及仓库内明确的包入口、`tests/anae-editor/execution-plan-render.test.ts`、`tests/fixtures/plan-render/`、本卡和进度。复用 `buildExecutionPlan`、现有信号构建和 DSP 节点。两个包之间只通过已声明的仓库内部入口及只读数据交接，避免导入对方私有文件。包级新增入口的用途和兼容影响写入卡片。公共 SDK、Renderer 契约、项目 Schema 和编辑器默认入口沿用现状。
- **实现** 使用执行计划中的节点及其依赖顺序，准备输出所需的信号。沿用旧路径的 Mixer 输入顺序、同一声源复用、素材解析、参数缺省、包络、种子和时间线。测试未连到输出的节点不产生新的渲染错误。保留旧入口做对照，计划路径的错误单独返回，避免测试误跑旧入口。
- **验收** 复跑包内执行计划测试、`node --test tests/anae-editor/execution-plan-render.test.ts`、`npm.cmd test`。在真实浏览器对照两条路径的 WAV，至少覆盖种子噪声、共享声源、带素材工程及 FM／修复后的模态节点。核对时长和缺素材、非法输出等错误。已知输入保持逐字节一致，或者提交可复现的差异交 Tech Leader 判断。回退只撤新测试入口与适配器。

## 2026-12-03 · 实施与验证记录

### 包入口与兼容影响

- `packages/soundgraph/src/index.ts` 新增内部入口导出 `buildExecutionPlan` 和 `ExecutionPlan`。这是仓库内的包入口，不进入公共 SDK、Renderer 契约或工程 Schema。
- `packages/renderer-webaudio/src/index.ts` 新增只读计划类型 `ExecutionPlanView`、`PlanRenderRequest`、`PlanPreviewRequest`、`PlanRenderer`，以及 `createPlanWebAudioRenderer`、`createPlanWebAudioPreview`、`analyzePlanDuration`、`analyzePlanExportDuration`。
- 渲染器不导入 SoundGraph 私有文件；计划以只读 `{ order, snapshot }` 结构传入。旧 `createWebAudioRenderer`、`analyzeGraphDuration`、`analyzeExportDuration` 签名和行为保持不变，旧路径继续可对照。
- 执行计划缺输出的错误文本改为旧渲染器同样的 `The graph has no output.`，错误码仍是 `INVALID_GRAPH`；这样两条路径的诊断可以逐字对照。
- 计划路径先按输出反向求所需节点，再按计划的父子顺序逐节点准备信号；每个节点的输入必须已在缓存中，否则返回 `INVALID_GRAPH` 的“plan order prepares … before its input …”，不会递归退回旧路径。未连到输出的节点被跳过，不产生新的渲染错误。

### 自动检查

```powershell
node --test tests/anae-editor/execution-plan-render.test.ts
npm.cmd test
```

- 执行计划测试 10 项通过：新增计划渲染、逆序计划拒绝、未连接节点、计划时长／导出时长与缺素材诊断对照；原有快照隔离和冻结测试继续通过。
- `npm.cmd test` 293 项通过；`vue-tsc --noEmit` 通过。完整构建在整批最后复跑。

### 浏览器 WAV 对照

脚本 [`work/m2-43/compare.mjs`](../../../work/m2-43/compare.mjs) 在默认编辑器页面加载测试入口，用旧渲染器和 `plan.snapshot + order` 各渲染一次。全部六组逐字节相同：

| 样例 | 计划顺序 | 帧数 | 时长 | SHA-256 |
| --- | --- | --- | --- | --- |
| 固定种子白噪声 | noise → amp | 48,000 | 连续 | `4b638e6b…` |
| 共享声源／包络立体声 | osc → left → right → left-pan → right-pan → mix | 48,000 | 连续 | `8edf6503…` |
| 触发门 | osc → gate | 48,000 | 0.7 秒 | `36563e9d…` |
| FM | fm | 48,000 | 连续 | `8cabbe0b…` |
| 修复后的模态 A | noise → amp → modal | 48,000 | 0.92 秒 | `8a7c1557…` |
| 带素材工程（立体声 0.4 秒） | osc → 三个 sample-player | 24,000 | 0.4 秒 | `fd5aa311…` |

- 带素材工程直接读取 `work/m2-24/portable.soundgraph` 的工程图和 WAV 素材，在页面内解码为 `DecodedSample`；两条路径使用同一解析器。
- 计划与旧路径的自然时长、导出时长逐项相等；缺素材两路都返回 `UNSUPPORTED_CAPABILITY / Sample 1 is missing from this session.`；无输出两路都返回 `INVALID_GRAPH / The graph has no output.`。
- WAV 文件在 `work/m2-43/*-legacy.wav` 和 `*-plan.wav`，结果在 [`result.json`](../../../work/m2-43/result.json)。

### 已知问题

- 计划顺序包含所有工程节点，包括未连到输出的节点；编译阶段会跳过它们，但 `order` 本身仍列出。这是 M2-39 的计划格式，本项没有改。
- 计划路径的时长分析会再次构建计划和快照，比旧路径多一次克隆；当前工程规模下开销可接受。
- 本项只提供测试入口和适配器，不改变编辑器默认入口；编辑器接入在 M2-44。
