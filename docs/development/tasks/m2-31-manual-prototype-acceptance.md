# M2-31 · 手动编辑器整体验收

- **负责人** A。
- **前置** [M2-13](m2-13-parametric-eq.md)、[M2-17](m2-17-compressor-and-limiter.md)、[M2-23](m2-23-portable-project-assets.md)、[M2-24](m2-24-audio-monitoring.md)、[M2-28](m2-28-seeded-variants.md)、[M2-29](m2-29-fm-synth.md)、[M2-30](m2-30-modal-resonator.md)、[M2-33](m2-33-canvas-selection-and-editing.md)、[M2-34](m2-34-retire-engine-lab.md)。
- **状态** Tech Leader 技术复验通过。两层工程在新浏览器配置重开后 WAV 一致，项目负责人听感待确认。正式保存格式单独评审。 [复验记录](../../PROGRESS.md#2026-12-03--迁移返修变体队列和手动编辑器独立验收)

## 执行交接

- **交付。** 在同一编辑器里完成可重开的多层音效工程，形成进入 Agent 开发的手动基线。
- **改动范围。** `docs/development/tasks/`、回归用例、`tests/anae-editor/` 和用于验收的授权样例目录。
- **实现顺序。** 用前序节点组装至少一个多层短声，复核 SDK 模块发现、有效端口、参数单位和从画布到导出链路。验收发现的问题登记在对应返修卡。
- **边界与回归。** 覆盖历史、锁定、工程打开失败、素材重开、固定种子和声层独奏。

## 验收

用清空画布从头制作「振荡器与噪声 → 包络和滤波 → 混音 → 效果 → 输出」。框选并复制一段节点组，复验批量删除和撤销，然后对照试听并导出。再打开带素材、声像、调制及变体的用例。

### 本轮执行交接

- 用默认编辑器从空画布做一个两层以上的短音效。实际摆点、连线、调参、锁定、独奏、撤销和重做。全程使用当前可用的工程入口，保存并在新浏览器配置重开。同采样率和声道导出的 WAV 应一致。保留自制、可再分发的工程样例。
- 用独立工程补验带素材 v2 的重开及 WAV、子图试用的变体采纳和重开、坏工程打开失败保留画布。FM 和模态共振带入可复跑试听样例，记录测量，听感由项目负责人确认。v4 状态单独记录为待评审。
- 运行 `npm.cmd test`、Python 契约检查、契约类型检查和 `npm.cmd run build:editor`。写清操作步骤、WAV 参数与对照、已发现的问题。交付 Tech Leader 独立复验，产品问题转入返修卡。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-03 · 手动整体验收记录

### 验收工程

- [`work/m2-31/manual-project.soundgraph`](../../../work/m2-31/manual-project.soundgraph)：从空画布手动制作，`fileVersion: 1`、修订 36、两个声层、7 个节点、6 条节点连线加输出。
- 结构：`FM 合成器 → 增益（包络） → 混音器 1`；`白噪声 → 低通滤波 → 增益（包络） → 混音器 2`；`混音器 → 声像 → 输出`。
- 实际在画布完成：清空画布、添加 `Noise` 声层、放置 7 个节点、拖 7 条线、改 FM／低通／两个增益／声像参数、加两个增益包络、锁定再解锁主增益、Noise 独奏并试听、框选 FM／主增益后复制粘贴（7→9 节点）、批量删除（9→7）、撤销删除（7→9）、撤销粘贴（9→7），以及 FM 参数撤销／重做。
- 试听监测进入 `live`；保存为当前 v1 无素材工程，未使用 v4 提案格式。

### WAV 对照

- 保存前导出 [`manual-before.record.wav`](../../../work/m2-31/downloads/manual-before.record.wav)：48 kHz、双声道、12,000 帧、48,044 字节、SHA-256 `3f5aa9dd…`，峰值 `0.1950／0.2684`，主频约 221 Hz。
- 新 Chrome 配置（9224，独立 user-data-dir）重开后导出 [`manual-after-fresh.wav`](../../../work/m2-31/fresh-downloads/manual-after-fresh.wav)，与保存前逐字节相同。
- 新配置下检查到 2 个声层、7 个节点、7 条连线（含输出），自动时长 0.25 秒。

### 兼容与失败保护

- 带素材 v2 `portable.soundgraph` 重开导出：48 kHz／双声道／19,200 帧，与 M2-35 基线逐字节相同。
- 子图试用样例 `m2-28b-adopted.soundgraph.json` 重开导出：48 kHz／双声道／5,760 帧，与 M2-28b 采纳后 WAV 逐字节相同。
- 打开缺 revision 的坏候选：提示 `INVALID_SCHEMA`；当前修订 8、A `1602／0.21`、B `173／0.52` 和画布节点保持不变。
- 结果见 [`compat-result.json`](../../../work/m2-31/compat-result.json)。

### FM 与模态共振试听用例

- `fm-audition.wav`：FM 440 Hz／ratio 2／depth 2，后接 0.4 增益；48 kHz 单声道 0.5 秒，峰值 0.4，基频约 442 Hz，边带含 1320／2200 Hz。
- `modal-audition.wav`：20 ms 噪声包络激励模态共振；48 kHz 单声道 1 秒，峰值 0.047，0.5 秒后尾部 RMS 约 0.0002。
- 生成脚本和测量见 [`work/m2-31/README.md`](../../../work/m2-31/README.md)。

### 自动检查

```powershell
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

- TypeScript 326 项、Python 契约 11 项、契约类型检查和编辑器构建（46 modules）通过。
- 详细复跑步骤和样例清单：[`work/m2-31/README.md`](../../../work/m2-31/README.md)。

### 未验证与移交

- 主观听感未由项目负责人确认；已提供 WAV、峰值、主频、边带和时长测量。
- v4 正式工程格式仍待评审，本工程使用现有 v1 无素材格式。
- 自动导出为 0.25 秒；未手工改时长。
- 未发现需要新开返修卡的产品问题；若 Tech Leader 复验发现，按对应任务编号登记。
