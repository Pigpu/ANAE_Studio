# M2-44b · 保持无输出工程的渲染错误一致

- **负责人** Developer A。
- **依赖** M2-44 的本地实现。
- **状态** Tech Leader 独立技术复验通过。 [复验记录](../../PROGRESS.md#2026-12-03--子图与宏参数独立复验)

## 复现与影响

打开 `output: null` 的工程，分别使用默认计划入口和 `?render=legacy`。工程都能打开编辑，时长分析都返回 `INVALID_GRAPH · The graph has no output.`。但以相同的有效播放参数调用编辑器引擎的试听或离线渲染时，旧路径返回 `UNSUPPORTED_CAPABILITY · A mono or stereo audio output is required.`，计划路径提前返回 `INVALID_GRAPH · The graph has no output.`。旧调用方按错误码处理的行为会改变。浏览器导出面板仍禁用无输出工程。 [本机复现结果](../../../work/tech-leader-m2-44/no-output-diagnostic.ndjson)

## 执行交接

- 修改限于 `apps/anae-editor/src/engine.ts`、`packages/renderer-webaudio/src/` 的请求校验、`tests/anae-editor/engine-render-path.test.ts`、本卡和进度。在真正请求试听／渲染时，复用旧后端的请求校验及错误优先级。时长分析沿用其现有诊断。计划编译失败继续原样返回，保留显式回退入口。
- 测试默认与旧路径的 `startPreview`、`render`、`analyzeDuration`、`analyzeExport`。覆盖缺输出、合法请求和非法时长。实际在编辑器断开输出并确认仍可编辑，重接后试听并导出一份旧工程 WAV，对照原基线。
- 运行 `node --test tests/anae-editor/engine-render-path.test.ts`、`npm.cmd test` 和 `npm.cmd run build`。交付错误码、提示和 WAV 对照。回退只撤本次请求校验差异。

## 2026-12-03 · 实施与验证记录

### 原因与修正

- 计划适配器在构建计划之后才调用渲染器；`buildExecutionPlan` 对 `output: null` 返回 `INVALID_GRAPH · The graph has no output.`，而旧后端先做请求校验，返回 `UNSUPPORTED_CAPABILITY · A mono or stereo audio output is required.`。
- 在 `packages/renderer-webaudio/src/index.ts` 抽出 `requestError`，并导出 `validateRenderRequest` 和 `validatePreviewRequest`。校验顺序与旧后端一致：试听先检查 gain 范围，再检查时长；渲染先检查时长，再检查声道和输出端点。
- `apps/anae-editor/src/engine.ts` 的计划适配器在 `startPreview`／`render` 里先调用这两个校验函数，再构建计划。计划编译错误仍原样返回，不自动回退旧路径。
- `analyzeDuration`／`analyzeExport` 不变：无输出仍返回 `INVALID_GRAPH · The graph has no output.`，与旧时长分析一致。

### 自动检查

```powershell
node --test tests/anae-editor/engine-render-path.test.ts
npm.cmd test
npm.cmd run build
```

- `engine-render-path.test.ts` 6 项通过：默认和旧路径的无输出试听／渲染错误一致、时长分析保持原有错误、非法时长和非法增益错误一致、合法请求仍返回计划编译的缺素材错误。
- 本项阶段 `npm.cmd test` 296 项通过；整批最终复跑 303 项通过，`npm.cmd run build` 通过。
- 本项未改公共 SDK、Renderer 契约或工程格式。

### 浏览器复现

脚本 [`work/m2-44b/diagnostic-check.mjs`](../../../work/m2-44b/diagnostic-check.mjs)。步骤：

1. 默认入口打开 [`no-output.soundgraph`](../../../work/m2-44/no-output.soundgraph)，通过动态导入的编辑器模块直接调用 `engine.startPreview`、`engine.render`、`analyzeDuration`、`analyzeExport`。
2. 用 `?render=legacy` 重复同一组调用，比较错误码和消息。
3. 打开旧单声道工程，在「当前连线」里点击「增益 1 → 输出」拆线；修改增益数值，确认修订号增加；把增益拖回输出，试听、停止并导出 0.5 秒单声道 WAV。

| 调用 | 计划路径 | 旧路径 |
| --- | --- | --- |
| 直接试听（无输出） | `UNSUPPORTED_CAPABILITY · A mono or stereo audio output is required.` | 同左 |
| 直接渲染（无输出） | `UNSUPPORTED_CAPABILITY · A mono or stereo audio output is required.` | 同左 |
| 自然时长（无输出） | `INVALID_GRAPH · The graph has no output.` | 同左 |
| 导出时长（无输出） | `INVALID_GRAPH · The graph has no output.` | 同左 |

- 断开输出后工程仍可编辑，增益修改从修订 1 到修订 2；重接后修订 4，试听进入 `live`，停止回到 `idle`。该次监测读数显示「静音」，但导出文件与 M2-24 `tone-05.wav` 逐字节相同（48 kHz 单声道、12,000 帧）。
- 结果在 [`work/m2-44b/result.json`](../../../work/m2-44b/result.json)。

### 已知问题

- 浏览器验证使用带缓存禁用的本地 Chrome；Vite 对同一 mtime 的模块可能返回旧转换结果，复跑前需要刷新缓存或触碰源文件。这是本地开发工具问题，不是产品行为。
- 断开输出时直接试听／渲染仍由旧校验拒绝；重新接线后才能播放，符合现有编辑器语义。
