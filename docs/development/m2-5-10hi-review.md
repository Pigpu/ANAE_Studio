# 2026-12-13 · M2.5-10h / 10i 独立复验

部分通过。先修复失败恢复、历史分支和验收误判，暂缓合并与 M3 开工。基线为 fix/m2-5-studio-closeout 上 fb7ece4 加本轮工作树。下列证据相对 work/tl-1213-10hi。两项返修均由 Programmer 负责。

## M2.5-10j · P1 · 响应丢失和重做分支

原历史截断用例 A、B 均通过。最后一次撤销后两端图/定义修订分别为 53/52、53/53，撤销深度均为 0，重做均为 26。见 repro.log。

**H16 未通过。** 在 25250 端口启动独立 API，运行 node work/tl-1213-10hi/fault.mjs。真实 Controller 发起请求，fetch 收到 200 后读取并丢弃响应，向客户端抛出 TimeoutError。500 ms 后另读服务端，界面仍报操作失败。见 fault.log。

| 操作 | Studio 图/定义修订 | 服务端图/定义修订 | Studio 撤销/重做 | 服务端撤销/重做 |
| --- | --- | --- | --- | --- |
| 撤销 | 2/2 | 3/3 | 1/0 | 0/1 |
| 重做 | 3/3 | 4/4 | 0/1 | 1/0 |
| 新增节点 | 2/2 | 3/3 | 1/0 | 2/0 |

检查 projectStore.ts 的 reportError、resyncAuthoritative、undo 和 redo。当前冲突恢复未覆盖提交结果未知，文档读取失败也可能被忽略。补充提交前失败、已提交丢响应、重同步再次失败及并发写入测试。结果未知时禁止基于旧快照继续写，不盲目重试。恢复时核对同一修订的图、定义、布局和历史，保留其他客户端修改，准确提示结果。

**H10 初始化例外。** API 测试使用 support.ApiTestCase.build_plain_project，增益从 0.5 改到 0.7，撤销回 0.5。向 commands 发送预期修订 4、recordHistory=false 的 0.3 写入，成功后 redoDepth 仍为 1。再重做，增益变回 0.7。见 redo2.log。普通默认写入不涉及这一例外。核对 workspace.py 的 apply_graph、commit 及 API 入口。限制初始化标记使用范围，或明确不记历史写入的分支失效规则。覆盖 commands 与 edits，确保旧重做不会覆盖新编辑。

## M2.5-10k · P2 · 验收误判和音频统计

**I01、I03、I12 仍有漏检。** 真实 G 记录的 Studio 图修订为 9，定义修订为 0。对独立副本分别删除 Studio 定义修订、把它改成图修订 9、删除 SDK assets、删除 HTTP revision、删除 SDK graph。五次 evaluate_project 均返回 ok=True。见 compare.py、compare.log。固定夹具中删 SDK definitions 或 metadata 也通过，见 negative.log。

scripts/three_entry_checks.py 的 add_comparison 过滤缺失项，资产和修订循环跳过缺失入口，definitionRevisionSession 只记录数值。现有 I01 修改的是重开后的 HTTP 字段。按入口校验必需字段和类型，区分空集合与缺失。使用独立的编辑前后会话证据校验定义变化，允许合法重置和数值偶合。以上反例须使汇总失败和 CLI 非零退出。增加真实定义变更用例。

**音频统计窗口不同。** scripts/analyze-render-quality.py 将高层 duration 传给底层 session.render，实际 WAV 为 48000 帧。按 durationSeconds 重算后 A–F 为 12000 帧，G 为 24000 帧，七个 SHA-256 均与 Studio 下载相同。按原脚本绝对值至少 32767 的口径，C、D、E 分别为 4326、27、1285 个采样点，原脚本报 17982、27、5342。C/E 浮点峰值约 2.17/1.19，有削波风险。D 仅凭整数边界不能判定削波。请直接分析同一份导出音频，断言帧数、通道及哈希。见 audio/quality.json 和 compare.log。

## 回归范围

- 前端 742、契约 11、Core 345、SDK 160、API 84、验证工具 16，共 1358 项通过。类型检查、生产构建、版本检查和 git diff --check 通过。项目虚拟环境缺 setuptools，按交付指南使用系统 Python 构建 SDK 0.3.0 wheel 成功。
- browser/all.json 共 160 项，功能 147 通过、0 失败，环境 1、未自动化 4、人工 8。另记 8 条 HTTP 错误和 8 条控制台记录，不能当作零错误运行。截图沿用脚本默认共享目录 work/m2-5-integration-repair/screenshots，后续请显式指定 --shots。
- three-entry/results.json 七组通过，独立渲染哈希另行核对。未验证真实声卡听感、系统文件对话框或远程 CI。
