# M2-44 · 将执行计划接入编辑器的正常试听与导出

- **负责人** Developer A。
- **依赖** M2-43 自测和真实音频对照通过。
- **状态** 默认计划路径、试听、WAV 和 [M2-44b](m2-44b-render-output-diagnostic.md) 的错误兼容均通过 Tech Leader 独立复验。

## 执行交接

- **目标** 让默认编辑器的普通试听、声层独听、时长分析和 WAV 导出使用同一条计划编译路径，同时保留可回退的旧路径。
- **范围** 编辑器引擎组装 `apps/anae-editor/src/engine.ts`、M2-43 的 SoundGraph／Web Audio 入口、相关测试、本卡和进度。复用 SDK 当前修订检查、编辑器素材解析器和 Web Audio 播放资源管理。保持其他应用既有渲染入口和 `http://127.0.0.1:5173/`。
- **实现** 在组装层显式选择路径。确认正常入口确实调用计划编译。初始草稿或断开输出时仍能编辑，只有请求渲染才给出原有错误。若新路径失败，保留可重现的诊断和回退能力，不能把失败悄悄变成旧入口成功。需要变更公共 SDK 或保存格式时另行评审。
- **验收** 在默认编辑器打开旧单声道、立体声、带素材工程和两种新节点，实际试听、停止、独听、重开及导出 WAV。记录旧／新路径音频、预期时长和素材诊断，复跑双路隔离。执行 [M2-37](m2-37-webaudio-routing-integration.md) 的全套测试、契约检查和两套构建。只有通过对照才启用编辑器默认路径。若对照未过，保留旧入口和复现记录交 Tech Leader。

## 2026-12-03 · 实施与验证记录

### 接入方式

- `apps/anae-editor/src/engine.ts` 在组装层显式选择路径，默认 `plan`。计划路径把当前图快照交给 `buildExecutionPlan`，再调用 M2-43 的 `createPlanWebAudioRenderer`；普通试听、声层独听创建的临时引擎、`analyzeDuration` 和 `analyzeExport` 都走同一计划入口。
- 旧渲染器保留。`openEngine(graph, bindings, "legacy")` 可显式回退；浏览器还可用 `?render=legacy` 复现旧路径。计划路径失败时直接返回计划错误，不自动回退成旧路径成功。
- 编辑器持有的图是 Vue 代理，计划构建前用 JSON 克隆得到普通快照，避免 `structuredClone` 对代理抛 `DataCloneError`。
- 新增 `currentEditorRenderPath()` 和 `currentPlanTrace()`，记录最近一次计划用途（`preview`／`render`／`duration`／`export-duration`）和计划顺序。测试和浏览器用它确认操作确实消费了计划。
- 没改公共 SDK、Renderer 契约、工程格式或 `http://127.0.0.1:5173/`。

### 自动检查

```powershell
node --test tests/anae-editor/engine-render-path.test.ts
node --test tests/anae-editor/execution-plan-render.test.ts
npm.cmd test
```

- `engine-render-path.test.ts` 3 项通过：默认 plan 路径记录 preview/render/duration 计划、legacy 路径可用且不记录计划、无输出计划错误不被旧路径掩盖。
- 执行计划测试 10 项通过；`npm.cmd test` 293 项通过；`vue-tsc --noEmit` 通过。完整构建在整批最后复跑。

### 默认编辑器实测

脚本 [`work/m2-44/editor-check.mjs`](../../../work/m2-44/editor-check.mjs)，使用默认编辑器、Chrome 158、端口 9223。逐项结果：

| 工程 | 操作 | 计划痕迹 | 导出 WAV 对照 |
| --- | --- | --- | --- |
| 旧单声道 `tone-gain-05` | 试听、停止、导出 0.5 秒 | preview/render `osc → amp` | 与 M2-24 `tone-05.wav` 逐字节相同 |
| 旧立体声 `layers-saved` | 试听、停止、独奏第二声层、取消独奏、导出 0.5 秒立体声 | preview/render 六个节点 | 与 M2-35 `no-asset.wav` 逐字节相同 |
| 带素材 `portable` | 试听、停止、自动 0.4 秒立体声导出、重开再导出 | preview/render 含三个 sample-player | 两次都与 M2-35 `asset.wav` 逐字节相同 |
| FM `m2-29-fm` | 试听、停止、导出 1 秒 | preview/render `osc → fm-…` | 与 M2-29 `fm-depth2-48k.wav` 逐字节相同 |
| 模态 `modal-b` | 试听、停止、自动 0.37 秒导出 | preview/render `noise → amp → modal` | 与 M2-30b `modal-b-48k.wav` 逐字节相同 |
| 无输出工程 | 打开导出窗口 | 计划错误 | `The graph has no output.`，导出禁用 |

- 普通试听都进入 `live`，停止后回到 `idle`；独奏第二声层时监测为 `live`，主频 445 Hz，右声道静音，取消后恢复整体。
- 素材工程自动时长 0.4 秒（19,200 帧），模态自动时长 0.37 秒（17,760 帧），FM 导出 1 秒（48,000 帧）。
- 结果在 [`result.json`](../../../work/m2-44/result.json)。

### 回退路径

脚本 [`legacy-check.mjs`](../../../work/m2-44/legacy-check.mjs) 以 `?render=legacy` 打开编辑器，确认 `currentEditorRenderPath()` 为 `legacy`；旧单声道工程试听、停止和 0.5 秒导出仍与 M2-24 基线逐字节相同。回退路径没有计划痕迹，符合预期。

### 已知问题

- 模态节点的预览电平很低（约 −58.7 dBFS 监测读数），导出 WAV 仍为 −20.1 dBFS；这是 M2-30b 能量归一化和固定 0.08 保护增益共同作用的结果，听感应由人工判断。
- `currentPlanTrace().order` 记录完整计划顺序，包含未连到输出的节点；实际编译会跳过它们。
- 浏览器验证通过动态读取 Vite 为 `engine.ts` 生成的带时间戳 URL 访问同一模块实例；这是本地测试手段，不是产品接口。
- 计划路径每次试听／导出／时长分析都会重建一次计划和快照；当前规模可接受，后续可在 Core 修订层缓存。
