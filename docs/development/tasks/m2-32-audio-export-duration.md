# M2-32 · 自动与手动音频导出时长

- **负责人** A。
- **依赖** [M2-10 音频导出格式与音质](m2-10-audio-export-quality.md) 的格式导出已通过技术复验。
- **状态** 常用自动与手动导出通过技术复验。[M2-32b](m2-32b-natural-end-and-export-revision.md) 的原用例已通过，跨工程切换与全程静音待 [M2-32c](m2-32c-export-project-switch-and-silence.md) 返修。

## 执行交接

导出对话框目前只有格式和音质，WAV 和 MP3 都使用写死的 0.5 秒。按 GameSynth 的交互，能自行结束的工程显示计算出的时长，并渲染到结束。持续发声的工程显示可编辑的「时长（秒）」。[当前导出调用](../../../apps/anae-editor/src/App.vue#L325) · [GameSynth 导出规则](https://tsugi-studio.com/web/gamesynth/api/en/commands.html#render_patch-path-bits-channels-duration)

### 实现范围

- **改动范围。** `apps/anae-editor/src/`、`packages/renderer-webaudio/`、相应的 `tests/anae-editor/`、用于验收的最小示例和任务文档。图、命令和 SDK 公共契约保持 0.2.0。沿用 `RenderRequest.durationSeconds` 及 `.soundgraph` 文件格式。
- **复用输出路径。** 从当前已提交工程的输出出发，复用 Web Audio 编译过的信号及其校验判定时长。直接接输出的振荡器持续发声。现有增益包络在末点后保持末值，最后一次降到零后持续静音时，可用该时间作为这一路的结束。串联增益也可能更早截住一路信号。Mixer 的多条有效路径都有限时取最迟结束，一路仍持续发声时要求输入时长。未接到输出的节点不参与判定。无有效输出、编译失败和全程静音分别给出可理解的反馈，不能依靠扫描 PCM 振幅猜结束点。
- **接入编辑器。** 有限工程显示「自动」和时长，只在持续工程提供可编辑秒数。锁定导出时使用的图修订、时长、格式与音质选项，再沿用 SDK 渲染及 WAV/MP3 编码路径。导出时长只用于这次导出，试听保留当前流程。
- **渲染边界。** 第一轮使用现有 Web Audio 的 0.08 至 2 秒范围。手动值无效、越界或自动算出的时间超出范围时，界面说明原因。超出范围的自动时长不能被悄悄截短。持续声可以用 0.5 秒作为初始建议值，提交时用实际显示的输入值。
- **节点后续。** 本轮用已有 SoundGraph 增益包络与可重开的短音示例证明自动导出确实工作。画布内编辑包络由 [M2-18](m2-18-envelope-editing.md) 完成。延迟、混响和触发各自在对应任务补上结束时间与尾音的验收，并沿用这套判定入口。[M2-15 延迟](m2-15-delay.md) · [M2-16 混响](m2-16-reverb.md) · [M2-20 触发](m2-20-triggers-and-timeline.md)

## 验收

1. 在编辑器打开增益包络在 0.25 秒归零的有限示例。对话框显示自动时长 0.25 秒，WAV 和 MP3 都按该时长生成。用不同终点的示例重验，确认自动值随图变化。
2. 用无音量包络的振荡器直连输出，分别手动导出 0.25 秒和 1.5 秒的 WAV 和 MP3。加一条持续分路到有限 Mixer 工程，确认界面要求时长。另复验全有限分路取最迟结束、增益包络末值非零和无关分路。
3. 以 `round(采样率 × 秒数)` 核对 WAV 帧数。MP3 解码后核对时长，记录编码延迟或填充造成的差异。覆盖两个边界、空值、越界值、自动超界和导出中切换工程的修订隔离。按[共用验收规则](README.md#规划卡与验收)跑回归。

## 2026-11-30 · 实施与验证记录

- **[renderer-webaudio](../../../packages/renderer-webaudio/src/index.ts)**：新增 `analyzeGraphDuration`。从输出节点编译信号，直接振荡器视为持续；增益包络末值为 0 时取该时间，串联增益取最早结束；Mixer 全部有限时取最迟结束，任一路持续则要求手动时长；零增益视为 0 秒静音。
- **[engine.ts](../../../apps/anae-editor/src/engine.ts)**：用注册的振荡器解析器暴露 `analyzeDuration`。
- **[App.vue](../../../apps/anae-editor/src/App.vue)**：音频对话框按分析结果显示「自动 · 秒数」或可编辑「时长（秒）」；自动值低于 0.08 或高于 2 秒时显示原因并禁用导出。导出使用当前图快照和固定时长，沿用 WAV/MP3 编码。
- **[duration.test.ts](../../../tests/anae-editor/duration.test.ts)**：覆盖直接振荡器、0.25/0.5 包络、末值非零、串联最早结束、零增益、Mixer 最迟结束/持续分支和缺少输出。
- 样例：[short-0.25.soundgraph](../../../work/m2-32/short-0.25.soundgraph) · [short-0.5.soundgraph](../../../work/m2-32/short-0.5.soundgraph) · [mixer-finite.soundgraph](../../../work/m2-32/mixer-finite.soundgraph) · [mixer-continuous.soundgraph](../../../work/m2-32/mixer-continuous.soundgraph) · [direct.soundgraph](../../../work/m2-32/direct.soundgraph) · [auto-too-long.soundgraph](../../../work/m2-32/auto-too-long.soundgraph)

### 浏览器结果

- 打开 0.25 秒归零工程，对话框显示「自动 · 0.25 秒」。WAV 48 kHz 为 12,000 帧；MP3 128 kbps 解码为 0.25 秒。
- 打开 0.5 秒工程显示「自动 · 0.50 秒」；有限 Mixer 工程（0.25/0.4 两路）显示「自动 · 0.40 秒」。自动值随图变化。
- Mixer 接入持续分路后显示手动「时长（秒）」输入，初值 0.5。
- 3 秒包络工程显示 `自动时长 3.000 秒，超出 0.08–2 秒的导出范围。`，导出按钮禁用。
- 振荡器直连输出，手动 0.25 秒 WAV 为 12,000 帧、MP3 解码 0.25 秒；1.5 秒 WAV 为 72,000 帧，1.5 秒 MP3 128 kbps 解码时长约 1.5 秒。
- 同一自动结束工程最终流程：打开 0.25 秒包络工程，增益 0.6→0.3 修订 1，撤销到 2、重做到 3；保存后刷新重开修订 3、试听正常；对话框显示自动 0.25 秒，WAV 48 kHz 为 12,000 帧，MP3 解码 0.25 秒。样例在 [final-downloads](../../../work/m2-32/final-downloads/)。
- 全量 TypeScript 100 项、契约 10 项、契约类型检查和两套构建通过。

### 已知问题

- 自然结束目前只识别增益包络、串联增益和 Mixer；延迟、混响和触发尾音留给对应任务。
- 自动时长超出范围时只提示，不截短，也不自动收紧到 2 秒。
- 手动时长提交时仍限制在 0.08–2 秒；空值、NaN 和越界值提示错误。
- 试听仍使用原有 0.5 秒路径，导出时长只作用于本次导出。

## 2026-11-30 · Tech Leader 集中验收

浏览器复验 0.25 秒短音自动显示 0.25 秒、两路有限 Mixer 显示 0.40 秒、包含持续分路的 Mixer 提供手动输入。自动短音的 WAV 与手动 1.5 秒的 WAV、MP3 导出均返回成功。独立核对交付的 48 kHz WAV 帧数，以及 MP3 的帧数、编码延迟和填充。确认对应 0.25 秒与 1.5 秒。100 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查和两套构建均通过。

在 0.25 秒结束的包络后追加 1.5 秒的静音点，自动时长显示为 1.50 秒。另复验在导出窗口内用 Ctrl+Z 恢复输出，修订已更新，窗口仍显示没有输出。两项进入 [M2-32b](m2-32b-natural-end-and-export-revision.md)。本次以共享工作区和分轮交付记录为基线。
