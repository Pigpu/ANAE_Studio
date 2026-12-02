# M3-07 · 正式 Studio 整体验收

- **负责人** B、A。
- **前置** [M3-04](m3-04-studio-project-workflow.md)、[M3-05](m3-05-studio-agent-workflow.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 确认正式 Studio 能完成原型验收过的手动、Agent 和 Advanced 工作流。
- **改动范围。** `apps/studio/` 的验收用例、`tests/` 下的 Studio 回归、`docs/development/`。
- **实现顺序。** 用同一工程对照原型和 Studio，复核真实、Mock 和缺少模型配置时的入口。覆盖主题、本地化和键盘操作基线。
- **边界与回归。** 检查节点和布局重开、修订无损、共享 SDK 行为一致、真实与演示来源准确。

## 验收

从正式 Studio 打开并编辑多层工程，通过 Agent 修改它、试听一个 Advanced 候选，再保存与导出。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
