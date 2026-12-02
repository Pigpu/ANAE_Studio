# M2-19 · LFO 与控制连线

- **负责人** A。
- **前置** [M2-18](m2-18-envelope-editing.md)。
- **状态** 基本调制流程通过 Tech Leader 复验，削波和双控制源转入 [M2-19b](m2-19b-modulation-level-and-connection.md)。

## 执行交接

- **交付。** 新增低频振荡器（LFO），可从控制端口连到支持调制的参数。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 评审控制端口映射、单位和参数叠加方式。用 LFO 调增益或滤波器做贯通，通用规则覆盖后续控制节点。
- **边界与回归。** 校验端口类型、循环、越界、锁定和断线恢复。确认包络与调制同时存在时的声音规则。

## 验收

把 LFO 连到支持的参数，听到周期变化。拆线后回到基准值。同一图导出时保持对应周期。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-01 · 实施与验证记录

### 公共契约

本轮没有改动公共 Schema。`PortDefinition.kind` 早已包含 `"control"`，SoundGraph 校验已经要求连线两端端口类型相同，并拒绝含控制边的环路。因此 LFO 和调制输入只用现有契约就能表达，无需把方案交回 Tech Leader 扩大范围。

### 改动

- `apps/anae-editor/src/engine.ts`：注册 `anae.lfo@0.1.0`，一个 `controlOut` 控制输出，参数为速率 0.1–20 Hz（默认 4）和深度 0–1（默认 0.5）。`anae.gain` 增加 `modulationIn` 控制输入。
- `apps/anae-editor/src/module-palette.ts`：新增「调制」分组，LFO 归入其中，名称「LFO 低频振荡器」。
- `packages/renderer-webaudio/src/index.ts`：新增 `lfo` 信号；增益节点读取 `modulationIn` 上的控制连线，串入一个调制增益，其增益值的本征值为 1，LFO 经过深度增益接到这个参数。参数值因此是 1 + 深度 × 正弦，调制是乘性的。含包络时两级相乘，包络已经为 0 的声音保持静音。
- `apps/anae-editor/src/App.vue`：非混音节点的控制输入单独占一行，位于音频端口下方，紫色圆点。`style.css` 增加对应样式。
- `tests/anae-editor/lfo.test.ts`：9 项测试，覆盖发现、调制链路、无连线时的原样、静音与结束时刻、持续图、误接与越界、环路、锁定、拆线恢复。

### 映射规则

| 项目 | 规则 |
| --- | --- |
| 源端口 | `anae.lfo.controlOut`，类型 `control` |
| 目标端口 | `anae.gain.modulationIn`，类型 `control` |
| 取值 | 速率 0.1–20 Hz，深度 0–1 |
| 叠加 | 调制增益 = 1 + 深度 × sin(2π × 速率 × t)，与包络相乘 |
| 深度 0 | 调制增益恒为 1，等同未接线 |
| 多个控制源 | 只接受一条，多于一条时渲染器返回 `UNSUPPORTED_CAPABILITY` |
| 非 LFO 源 | 渲染器返回 `UNSUPPORTED_CAPABILITY` |

### 浏览器验证

浏览器为 Chrome for Testing 131.0.6778.85（无头）。样例在 `work/m2-19/samples/`，编辑器导出的 WAV 在 `work/m2-19/browser/`。[步骤记录](../../../work/m2-19/browser.json) · [周期测量](../../../work/m2-19/period-measurements.json) · [拆线记录](../../../work/m2-19/unpatch.json)

模块列表出现「调制」分组，组内为「LFO 低频振荡器」。把 LFO 的 `controlOut` 拖到增益的「调制」端口后连线列表多出「LFO 低频振荡器 1 → 增益 1」，修订号加一。

导出的 WAV 用 5 ms 滑动均方根包络测定周期：

| 工程 | 设定 | 文件 | 包络过零点间隔 | 中位周期 |
| --- | --- | --- | --- | --- |
| lfo-4hz | 4 Hz | 1.2 秒，57,600 帧 | 245、250、250、250 ms | 250 ms |
| lfo-2hz | 2 Hz | 1.2 秒，57,600 帧 | 495、500 ms | 500 ms |

首个间隔偏短 5 ms，来自文件开头 8 ms 的淡入。其余间隔与设定周期一致。同一工程直接渲染 1 秒的峰值为 0.99982（0.00 dBFS），未接线的同一工程为 0.5（−6.02 dBFS），说明调制在波峰把电平放大一倍，拆线后回到基准值。

### 边界与回归

| 场景 | 结果 |
| --- | --- |
| 控制输出接到音频输入 | 拒绝，`INVALID_GRAPH · Invalid connection`，修订号不变 |
| 音频输出接到调制输入 | 同上 |
| 控制输出设为图输出 | 拒绝（图输出必须是音频端口） |
| 两个控制源接同一调制输入 | 渲染器返回 `UNSUPPORTED_CAPABILITY` |
| 环路 | SoundGraph 校验拒绝含环路的图 |
| 越界参数 | Core 拒绝速率 0.01 和深度 1.5，图不变 |
| 锁定 LFO 后改速率 | `LOCKED_SCOPE`，读数保持 4 |
| 拆线 | 连线由 3 条减为 2 条，自动时长仍为 0.600 秒（包络决定），导出 28,800 帧 |
| 撤销拆线 | 连线恢复为 3 条，LFO 连线回来 |
| 试听 | 显示「正在试听当前工程。」，停止后显示「试听已停止。」 |
| 保存重开 | 控制连线保留，重新打开后连线列表仍为三条 |
| 包络与 LFO 同时存在 | 自动时长等于包络归零时刻，LFO 不延长结束时间 |
| 持续图加 LFO | 仍需手动填写时长 |

### 检查命令与结果

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
```

185 项 TypeScript 测试通过，其中 9 项为本轮新增。共用测试、契约测试、契约类型检查和两套构建在本批三项完成后统一复跑。

### 样例

- `work/m2-19/samples/lfo-4hz.soundgraph`：4 Hz、深度 1，稳态正弦。导出后每 250 ms 起伏一次。
- `work/m2-19/samples/lfo-2hz.soundgraph`：2 Hz，每 500 ms 起伏一次。
- `work/m2-19/samples/lfo-envelope.soundgraph`：LFO 加 0.6 秒归零的增益包络，自动导出 0.600 秒。
- `work/m2-19/samples/lfo-unpatched.soundgraph`：LFO 已在图里但没有连线，用于观察拆线前后的差别。

### 人工验收步骤

1. 运行 `npm run dev:editor`，打开终端提示的地址。左侧模块列表应出现「调制」分组和「LFO 低频振荡器」。
2. 打开 `work/m2-19/samples/lfo-4hz.soundgraph`。画布上有振荡器、增益和 LFO 三张卡，增益卡片左侧「调制」端口上接着一条来自 LFO 的线。
3. 点「试听」，应听到稳定的音量起伏，每秒四次。
4. 从「导出」菜单选「导出音频文件」，时长填 1.2 秒，采样率 48 kHz，导出后播放，起伏应为每秒四次。
5. 打开 `lfo-2hz.soundgraph` 试听，起伏变为每秒两次。
6. 打开 `lfo-envelope.soundgraph`，导出对话框应显示自动 0.600 秒；导出的短音带起伏并在 0.6 秒处收尾。
7. 在连线列表点「LFO 低频振荡器 1 → 增益 1 ×」拆线，再试听，音量起伏应消失并回到原来的大小。按 Ctrl+Z 可以恢复。
8. 试着把 LFO 的输出拖到增益的「输入」端口，状态栏应提示无法保存，修订号不变。
9. 点 LFO 卡片的「锁定」，再改速率数值，读数应保持原值并提示已锁定。
10. 保存工程并刷新页面重新打开，LFO 到增益的控制连线应仍在。

### 遗留

- 只有增益提供调制输入。滤波频率、振荡器频率等参数的调制留给后续任务。
- 调制是固定的乘性正弦，没有波形选择和相位偏移。
- **深度行为已在 [M2-19b](m2-19b-modulation-level-and-connection.md#2026-12-01--实施与验证记录) 改为只衰减。** 本卡的倍率 `1 + 深度 × 正弦` 在深度 1 时把峰值放大一倍，导致基础增益 0.75 的样例出现满刻度样本。返修后倍率为 `1 - 深度 × (1 - 正弦) / 2`：深度 0 仍恒为 1，深度 1 在 0 到 1 之间变化，周期与包络归零语义不变。
- 工作区仍无 Git 元数据，本轮改动未提交。

## 2026-12-01 · Tech Leader 复验

- 在 Chrome for Testing 131 中用编辑器重新导出 WAV，4 Hz 和 2 Hz 的音量起伏周期分别为 250 ms 和 500 ms。带包络样例自动导出 0.600 秒、28,800 帧。拆线、撤销和保存重开通过。
- 把 4 Hz 样例的基础增益从 0.5 改为 0.75，深度保持 1。在 48 kHz、1.2 秒 WAV 的 57,600 个样本中，有 10,130 个达到整数满刻度。拆线对照的峰值为 24,576 个 PCM 量化单位，低于满刻度。当前乘数最高为 2，所以原本留有余量的声音接线后发生削波。
- 在同一张图中经公共 SDK 同批新增第二个 LFO 及其到 `amp.modulationIn` 的连线，提交成功并产生修订 1。开始渲染才返回 `UNSUPPORTED_CAPABILITY`。编辑器也能打开这张图，却在导出时提示同一输入只允许一个控制源。
