# M2-12 · 低通、高通、带通与陷波

- **负责人** A。
- **前置** [M2-11](m2-11-noise-sources.md)。
- **状态** 静态滤波通过 Tech Leader 技术复验。SDK 参数包络的渲染待 [M2-12b](m2-12b-filter-parameter-automation.md) 返修。

## 执行交接

- **交付。** 提供四个基础滤波节点。卡片上可调截止或中心频率，以及适用的 Q 值。
- **改动范围。** `apps/anae-editor/src/`、滤波模块实现、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 沿用内建节点注册和 SDK 发现，每种滤波用独立且稳定的模块 ID。四种节点共用 Web Audio 的 `BiquadFilterNode` 接入和图编译。参数单位、范围和默认值来自模块定义，中文标签由编辑器提供。低通和高通的频率标为「截止频率」，带通和陷波标为「中心频率」。按 Web Audio 定义区分低通、高通的共振量（dB）和带通、陷波的 Q（线性值）。[Web Audio 规范](https://www.w3.org/TR/webaudio/#BiquadFilterNode)
- **边界与回归。** Core 按节点声明的范围校验参数，渲染时按实际采样率检查频率边界。测试 44.1 和 48 kHz，防止静默夹紧或单位混淆。若滤波后的增益包络给出明确结束点，沿用 M2-32b 的自动时长。滤波器位于有限信号之后时，滤波尾音尚无可确定的结束时间就提示填写导出时长。旧工程与现有节点继续按原规则处理。

## 验收

把同一份白噪声分别接过四种滤波器，调频率并试听，从实际导出音频核对该衰减的频段确实变弱。复验重复添加同类滤波器后能独立调参、撤销重做、保存重开，以及无效连线、越界参数和结束包络下的导出。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-11-30 · 实施与验证记录

- **[engine.ts](../../../apps/anae-editor/src/engine.ts)**：内建注册 `anae.lowpass`、`anae.highpass`、`anae.bandpass`、`anae.notch`。低通/高通参数为 `frequency`（Hz）与 `resonance`（dB，-40–40）；带通/陷波为 `frequency` 与 `q`（0.1–20）。
- **[renderer-webaudio](../../../packages/renderer-webaudio/src/index.ts)**：图编译复用单个音频输入，按模块映射到 `BiquadFilterNode` 的 lowpass/highpass/bandpass/notch；频率和 Q 在实际采样率上交给 Web Audio。滤波器之后的结束时间未知，分析器要求手动时长；滤波后再接归零增益时，由增益包络给出有限结束时间。
- **[module-palette.ts](../../../apps/anae-editor/src/module-palette.ts)** 与 **[App.vue](../../../apps/anae-editor/src/App.vue)**：四种滤波器加入「信号处理」；卡片标签按类型显示截止频率/中心频率、共振量/Q。
- 测试：[duration.test.ts](../../../tests/anae-editor/duration.test.ts) 覆盖噪声经滤波器为持续、滤波后接归零增益为有限。
- 样例：[lowpass](../../../work/m2-12/lowpass.soundgraph) · [highpass](../../../work/m2-12/highpass.soundgraph) · [bandpass](../../../work/m2-12/bandpass.soundgraph) · [notch](../../../work/m2-12/notch.soundgraph)

### 浏览器与音频结果

- 四种滤波器均从「信号处理」添加，白噪声 → 滤波器 → 0.4 秒归零增益 → 输出，自动时长 0.40 秒，WAV 48 kHz 19,200 帧。低通在 44.1 kHz 导出为 17,640 帧，采样率与帧数一致。
- 频段能量（100–500 / 800–1200 / 2000–8000 Hz）：
  - 低通：低频 5.77，高频 0.050；高频明显减弱。
  - 高通：低频 0.097，高频 7.47；低频明显减弱。
  - 带通：中频 9.06，低频 0.62，高频 0.46；中频保留。
  - 陷波：中频 0.52，低频 4.63，高频 6.61；中心频段减弱。
- 白噪声/粉红噪声对比见 [M2-11](m2-11-noise-sources.md#2026-11-30--实施与验证记录)；完整频段数据在 [spectrum.json](../../../work/m2-12/spectrum.json)。
- 同一「白噪声 → 低通 → 增益 → 输出」工程：截止频率 1000→2000 修订 1，撤销到 2、重做到 3；试听正常。保存后刷新重开修订 3、截止频率 2000；自动时长 0.40 秒，WAV 48 kHz 19,200 帧。样例在 [final-downloads](../../../work/m2-12/final-downloads/)。
- 全量 TypeScript 102 项、契约 10 项和两套构建通过。

### 已知问题

- 滤波器尾音无法从图结构确定结束时间，单独滤波后导出要求手动时长。
- 频率/Q 的自动化包络尚未接入卡片编辑，沿用静态参数。

## 2026-11-30 · Tech Leader 复验

- 编辑器打开四个样例均可启动试听。低通修改截止频率后可撤销、重做。四种滤波均有实际 44.1/48 kHz WAV，0.4 秒分别为 17,640/19,200 帧。独立检查 48 kHz 样本，四种滤波的目标频段均产生预期衰减。
- 通过 SDK 对四种节点提交 20,001 Hz，Core 均以 `INVALID_GRAPH` 拒绝，修订和参数保持原值。
- SDK 接受并存储滤波频率包络，但导出时仍使用静态频率。模块声明的能力与实际声音不一致，复现和返修见 [M2-12b](m2-12b-filter-parameter-automation.md)。
