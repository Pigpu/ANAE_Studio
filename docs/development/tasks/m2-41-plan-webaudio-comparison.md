# M2-41 · 实测执行计划与现有 Web Audio 路径的输出

- **负责人** Developer A。
- **依赖** M2-40 自测通过。
- **状态** 真实 WAV、诊断对照和 M2-40b 返修均通过 Tech Leader 独立复验。 [复验记录](../../PROGRESS.md#2026-12-03--fm共振与只读类型独立复验)

## 执行交接

- **目标** 用两路实际渲染证明计划快照包含现有后端要用的数据。一路从原图渲染，另一路只从计划快照取得图数据，再由现有 Web Audio 渲染器编译和输出。
- **范围** `tests/anae-editor/execution-plan-render.test.ts`、`tests/fixtures/plan-render/`、本卡和进度。复用 `buildExecutionPlan` 和 `createWebAudioRenderer`，用测试入口组装两者。两个生产包的入口与依赖保持现状。对照工具不得从原图补回计划快照缺失的字段。
- **验收** 使用一份共享声源或包络、带固定种子的噪声，以及包含可解码素材或时间线触发的样例。固定浏览器、采样率、声道、时长和模块／素材解析配置，实际导出对照 WAV，核对采样率、帧数、声道和样本字节。对可确定的样例，逐字节应相同。另覆盖至少一项典型后端拒绝场景，例如未绑定素材，确认和旧路径给出同样诊断。
- **测试与回退** 运行 `node --test tests/anae-editor/execution-plan-render.test.ts` 和 `npm.cmd test`。在卡片写下可重跑的真实浏览器步骤和证据路径，生成的 WAV 留在本地。若必需字段缺失、输出有差异或要改接口，记录原因并停在本项。回退只撤本项的对照工具和测试。

## 2026-12-03 · 实施与验证记录

### 变更与测试入口

- 新增 [harness.ts](../../../tests/fixtures/plan-render/harness.ts)：用 `buildExecutionPlan` 生成计划，用 `createWebAudioRenderer` 从原图或 `plan.snapshot` 发起渲染。计划路径的请求只传 `plan.snapshot`，不读取原图字段。
- 新增 [execution-plan-render.test.ts](../../../tests/anae-editor/execution-plan-render.test.ts)：覆盖原图与计划快照、固定种子、包络、时间线顺序、素材缺失诊断、两份计划隔离，以及测试入口到现有 `Renderer` 接口的请求对象。
- 测试样例在 `tests/fixtures/plan-render/`：共享声源加增益包络的立体声图、固定种子白噪声、触发门时间线、未绑定素材图。

### 自动检查

```powershell
node --test tests/anae-editor/execution-plan-render.test.ts
# 6 tests, pass 6

npm.cmd test
# tests 268, pass 268, fail 0
```

### 浏览器 WAV 对照

在 `http://127.0.0.1:5173/` 的 Chrome 页面动态加载测试入口，使用同一 48 kHz 采样率、1 秒时长和固定模块解析配置，分别从原图和计划快照渲染。结果在 [result.json](../../../work/m2-41/result.json) 和 [measurements.json](../../../work/m2-41/measurements.json)。

| 样例 | 采样率 | 声道 | 帧数 | 计划路径 SHA-256 | 对照 |
| --- | --- | --- | --- | --- | --- |
| 共享声源／增益包络 | 48 kHz | 2 | 48,000 | `8edf6503…` | 与原图逐字节一致 |
| 固定种子白噪声 | 48 kHz | 1 | 48,000 | `4b638e6b…` | 与原图逐字节一致 |
| 触发门时间线 | 48 kHz | 1 | 48,000 | `36563e9d…` | 与原图逐字节一致 |
| 未绑定素材 | — | — | — | — | 两路都报 `UNSUPPORTED_CAPABILITY · Sample 1 is missing from this session.` |

计划顺序分别为 `osc,left,right,left-pan,right-pan,mix`、`noise,amp`、`osc,gate`。WAV 在 `work/m2-41/`：`shared-envelope-original.wav`／`shared-envelope-plan.wav`、`fixed-noise-original.wav`／`fixed-noise-plan.wav`、`trigger-original.wav`／`trigger-plan.wav`。

### 人工复现

1. 启动编辑器 `npm.cmd run dev:editor`，打开页面。
2. 在页面执行 `work/m2-41/plan-render.mjs` 的同一入口，或通过浏览器控制台动态导入 harness。
3. 分别调用 `renderToBase64(graph, request)` 与 `renderToBase64(plan.snapshot, request)`。
4. 保存解码后的 WAV，比较哈希；同时调用 `missingSampleGraph()` 检查两路错误文字。

### 已知问题

- 测试入口使用固定的最小模块定义，不复用编辑器的全部模块清单；生产默认入口没有接入计划。
- 素材成功渲染没有纳入本项，使用时间线触发和未绑定素材错误覆盖；素材解码仍由宿主持有。
- 计划快照是图数据，不包含解码后的 AudioBuffer 或播放状态。
