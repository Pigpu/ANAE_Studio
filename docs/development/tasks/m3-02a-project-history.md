# M3-02a · 工程创作历史契约

本卡是 [M3-02 联合任务](m3-02-sdk-programming.md)的第一步，路径限制仅适用于 02a。依赖 M3-01 会话与执行事件。当前工作区基线为 feat/m3-01-model-provider 的 4b3e4e8 加本地面板和会话隔离改动。以实际工作区为准，记录开工时的 HEAD、分支及未提交文件，保留已有改动。

## 执行交接

用户应能在将来打开工程时找回创作过程，单独交付声音资产时保留隐私。本次交付可验证的契约草案，界面、声音和现有读写行为均保持原样。02b 才接入生产读写。

先读 [M3 操作表](plan/m3.md)、[SDK 准备](../m3-02-sdk-programming-preparation.md)、[模型接口](../../contracts/agent-model-provider.md)、[执行事件](../../contracts/agent-execution-events.md)、[工程 HTTP 契约](../../contracts/anae-http-api.md)。沿 StudioShell.vue、useAgentChat.ts、projectStore.ts、services/anae-api 的实际代码追踪打开、刷新、保存和另存为，核对 .soundgraph 与旧 .soundgraph.json。区分当前能力与拟议字段。

1. 给出工程文件、工程身份、编辑会话、对话、运行、修订与历史版本的对应关系。解释同名、同目录、相对路径、移动、复制、外部修改及另存为。禁止仅靠全局最后一次对话、文件名或临时 sessionId 恢复。无法确认归属时保持隔离。
2. 明确工程旁 .anae/ 的组织、索引、格式版本、引用完整性和迁移策略。给出最小会话与运行摘要，预留计划、评价和检查点引用。历史可缺失，原工程独立可用。区分回看记录与模型上下文。排除密钥、隐藏推理、私密请求头和原始日志。
3. 按操作表写状态转换和读写顺序。说明双文件部分失败、旧修订、并发写、取消后迟到事件、损坏或未知版本、只读目录、越界引用如何处理和提示用户。明确工程保存成功但历史失败时的恢复与重试，禁止静默覆盖或整目录删除。
4. 提交 02b 实施所需的最小接口提案、兼容性影响、可复现的正反样例与验收矩阵。说明如何让刷新识别已保存工程，并保留未保存工程刷新清空的测试。

## 允许路径与复验

新增 docs/contracts/agent-project-history.md（标明草案）、tests/agent-history/ 下的合成样例和标准库测试。更新本卡、任务索引及 docs/PROGRESS.md。需要设计新数据格式可在测试目录提供候选 Schema。保持生产代码、当前公共契约和工程格式不变。沿用当前基线，不提交、不推送、不切分支。

从工作区根目录运行 `.venv/Scripts/python.exe -B -m unittest discover -s tests/agent-history -p "test_*.py" -v` 和 `git diff --check`。测试应实际解析或验证样例，至少覆盖双工程隔离、另存为独立、无历史旧工程、损坏或错配、敏感字段及越界路径。区分样例验证和未来端到端测试。报告文件、方案取舍、命令与结果、未决风险及 02b 建议。自测通过后直接执行 02b。


## 执行结果（2026-12-14）

已完成：契约草案 v1、JSON Schema、25 个正反样例与 86 项测试（1 个 POSIX 固定向量在
Windows 预期跳过）；`git diff --check` 通过。契约推荐用新增路由
`/projects/{sid}/project-history`，避免与既有撤销历史 `/history` 冲突；02b 已按此实施。
