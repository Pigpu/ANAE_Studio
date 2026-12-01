# M2-21 · 单声道、立体声与声像

- **负责人** A。
- **前置** [M2-10](m2-10-audio-export-quality.md)、[M2-12](m2-12-basic-filters.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 节点可调整左右声像，输出可选单声道或立体声。WAV 保留实际声道布局。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 先评审端口的声道规则、混音与缩混，再打通声像节点、试听和音频导出。MP3 质量选项依据已验证编码能力展示。
- **边界与回归。** 覆盖单、双声道混接，同一节点分路、静音声道和 WAV 声道顺序。

## 验收

用耳机试听左右声像变化。导出单声道和立体声 WAV，检查文件头和两轨实际样本。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
