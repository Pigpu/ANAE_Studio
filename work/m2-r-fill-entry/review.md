# M2-R-03 共用补值入口独立验收

2026-12-05 · 功能分支 `agent-real-model-validation` · 复验基线 `1aeb64a`。隔离试作通过，正式接入需处理打开边界及真实编辑历史。

- Node 侧 24 项自检、Chrome 侧已有 6 项对照通过。隔离 Chrome 158.0.8127.108 静音复验，4 份离线 WAV 与交付逐字节相同。漏填版和显式 0.018 秒等价。显式 0.06 秒与上一轮探针相同。4 个试听会话均开始、推进时钟、调用停止并关闭上下文。此处验证会话生命周期及离线波形。 [独立检查](../m2-r-fill-entry-review/independent-check.json) · [实际会话记录](../m2-r-fill-entry-review/results/renders.json)
- 4 例的源图不变，补值快照保留节点锁和层锁。分析、试听和导出共用同一准备函数，各次调用分别生成派生计划。试作自己的历史数组一直为空，现有 Core／编辑器的撤销链留到真正接入测试。 [探针实现](probe/engine.mjs)
- 将锁定漏填项目的输出清空，现有 Core 可以打开同一工程。试作若直接用构建执行计划的入口来打开，会返回 `INVALID_GRAPH`、`The graph has no output.`。保持正常的新建、打开和画布编辑行为，把有效输出的要求留在实际执行与相应分析阶段。 [追加用例](../m2-r-fill-entry-review/independent-check.mjs)
- 仓库 494 项 Node 测试、11 项 Python 契约和契约类型检查均通过。

正式接入建议将补值限制在派生执行快照，普通保存继续写作者图。可携带副本若要写实 0.018，需要明确的用户操作和迁移／修订策略。沿用已登记的精确模块规则，已存在的显式参数、错误输入与其它模块保持现有处理。

复验时可将本目录的 `probe/` 复制到同级 `work/m2-r-fill-entry-review/`，按原说明启动 Vite 和隔离 Chrome，并在复验副本依次运行两个探针。再运行 `node work/m2-r-fill-entry-review/independent-check.mjs`，与原交付 WAV 比较并重现无输出边界。
