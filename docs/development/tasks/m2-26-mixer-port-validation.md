# M2-26 · Mixer 端口发现与提交校验

- **负责人** A。
- **前置** [M2-04](m2-04-multi-voice-mixing.md)、[M2-05](m2-05-module-palette-categories.md)。
- **状态** 已规划。

## 执行交接

- **交付。** SDK 能用实例设置报告当前可连的 Mixer 输入。非法输入数量或端口连线在提交时被拒绝。
- **改动范围。** `packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`apps/anae-editor/src/` 和对应测试。
- **实现顺序。** 复用模块描述、实例参数、图验证与 Mixer 缩路交互。评审通用的按实例发现端口规则，再接 Core 和 UI。
- **边界与回归。** 拒绝 2.5 路、越界计数、未启用端口。覆盖缩路时端点受锁保护、整批回退与旧工程诊断。

## 验收

给 Mixer 设置两路，核对 SDK 和画布都只有两路可连，从 SDK 提交连第三路时工程保持原样。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
