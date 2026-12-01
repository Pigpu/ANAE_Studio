# M4-04 · Agent 真实渲染与 DSP 测量

- **负责人** A。
- **前置** [M4-03](m4-03-draft-and-commit.md)、[M2-24](m2-24-audio-monitoring.md)。
- **状态** 已规划。

## 执行交接

- **交付。** Agent 可以评价实际由 ANAE 渲染的草稿，界面能播放对应的音频并显示时长、峰值、RMS 等指标。
- **改动范围。** `services/api/`、`services/agent-runtime/`、`services/audio-intelligence/`、`packages/sdk/`、`apps/anae-editor/src/` 和对应测试。
- **实现顺序。** 通过任务 ID、工程修订与音频产物绑定浏览器渲染和后端测量。先用已知信号验证，再接任务进度和试听。
- **边界与回归。** 覆盖过期音频、静音、错误格式、渲染失败、取消和旧会话释放。

## 验收

让 Agent 生成短声，对照已知音量和时长核对测量。改变增益后再渲染，验证指标与实际音频对应。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
