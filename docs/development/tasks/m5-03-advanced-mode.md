# M5-03 · Advanced 模式与候选对照

- **负责人** A。
- **前置** [M5-02](m5-02-bounded-optimizer.md)、[M4-03](m4-03-draft-and-commit.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 在同一 ANAE 编辑器中切换 Manual、Agent 和 Advanced。Advanced 可比较候选、试听评分最高的版本并决定何时应用。
- **改动范围。** `apps/anae-editor/src/`、`services/api/`、`services/agent-runtime/`、`packages/sdk/` 和对应测试。
- **实现顺序。** 复用 Agent 草稿和自动提交开关。用可辨认的事件显示评分、优化和停止条件，再接手动挑选候选。
- **边界与回归。** 覆盖重复点击、切换模式、取消、评分服务不可用、工程版本冲突。

## 验收

用同一工程比较 Agent 和 Advanced，核对候选、最终修订、回放和导出。关闭自动提交时主动挑一版保存。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
