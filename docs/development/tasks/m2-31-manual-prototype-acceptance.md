# M2-31 · 手动编辑器整体验收

- **负责人** A。
- **前置** [M2-13](m2-13-parametric-eq.md)、[M2-17](m2-17-compressor-and-limiter.md)、[M2-23](m2-23-portable-project-assets.md)、[M2-24](m2-24-audio-monitoring.md)、[M2-28](m2-28-seeded-variants.md)、[M2-29](m2-29-fm-synth.md)、[M2-30](m2-30-modal-resonator.md)、[M2-33](m2-33-canvas-selection-and-editing.md)、[M2-34](m2-34-retire-engine-lab.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 在同一编辑器里完成可重开的多层音效工程，形成进入 Agent 开发的手动基线。
- **改动范围。** `docs/development/tasks/`、回归用例、`tests/anae-editor/` 和用于验收的授权样例目录。
- **实现顺序。** 用前序节点组装至少一个多层短声，复核 SDK 模块发现、有效端口、参数单位和从画布到导出链路。验收发现的问题登记在对应返修卡。
- **边界与回归。** 覆盖历史、锁定、工程打开失败、素材重开、固定种子和声层独奏。

## 验收

用清空画布从头制作「振荡器与噪声 → 包络和滤波 → 混音 → 效果 → 输出」。框选并复制一段节点组，复验批量删除和撤销，然后对照试听并导出。再打开带素材、声像、调制及变体的用例。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
