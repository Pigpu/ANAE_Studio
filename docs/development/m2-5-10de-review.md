# M2.5-10d / 10e · Tech Leader 复验

2026-12-12，基线 fb7ece4，候选为 fix/m2-5-studio-closeout 的未提交改动。**暂缓合并。** 本轮只验收和记录，未修改实现。

## 已验证

- npm test 731、契约 11、Core 309、SDK 155、API 75，共 1,281 项通过。npm run build、版本检查、git diff --check 通过。使用当前工作树的 Windows DLL 和虚拟环境，未重建原生库或复跑远端 CI。
- 1920×1080 静音 Chrome 全流程记录 139 通过、1 失败、13 未自动化，含计时记录和重复 ID，不能作为独立功能总数。Programmer 的 158 通过来自分场景汇总。独立 connections 在 1366×768 和 1920×1080 各跑三轮，六轮无失败。
- 常规子图布局从内部拖动到保存新版本、重进编辑器、HTTP 重开和 WAV 对照通过。控制连接、单线删除、缩窗取景、拖放和端口命中通过。现场未验证系统文件弹窗和真实声卡。
- 七组 Python、HTTP、页面客户端读取和渲染对照通过。最终验收需补下方证据。

## 返修任务

### M2.5-10f · P1 工程写入与撤销

同意复用 v4 的 definitionLayouts。给 metadata.set 添加可选写入字段属于向后兼容的公共接口扩展，既有文件格式无须升版。Programmer 在提案待审时已经实施，现批准设计方向，以下边界通过后才能接受实现。

1. packages/anae-core/python/anae_core/workspace.py 第 111–114 行的自等检查只排除 NaN。用 tests/python-core/test_core_project_workspace.py 的 DefinitionLayoutTransactionTests.create 创建工作区，将正常写入用例中 osc.x 替换为 float("inf") 或 float("-inf")。两者均返回成功并推进定义修订，随后 project_v4.serialize_v4_project 报 INVALID_SCHEMA。修正为有限数判断，复用既有校验，覆盖 x/y、两种无穷值、NaN、布尔值、混合事务回滚。断言失败时文档、历史和修订不变，原工程仍能保存。同步 Python 与 TypeScript 行为。
2. 子图定义删除后 Ctrl+Z 无法恢复。scripts/browser-verify.mjs 的 subgraph-delete.undo-redo 已执行操作，却把失败归到 NotAutomated。作为已知产品缺陷登记，补齐 Studio 文档撤销与重做，验证与普通图命令交错时顺序正确，布局及素材不丢失。修复前不得标为通过。
3. 修正文档 docs/contracts/anae-http-api.md 的 /undo 和 /save 表格行粘连，保留两个接口的独立说明。

### M2.5-10g · P1 验收脚本与证据

1. wrapSelectionInto 等待定义数大于 0，再取最后一项。第二次封装时该条件一开始就成立。本轮出现内层定义配到外层调用，随后 nested.render-and-reopen 通过。先记录旧定义键集合，再等待同一修订的新定义和精确匹配的调用。复跑 nested 和 all。去重 materials.sample-param，清理旧场景相反的采样参数预期，区分人工项和已知失败。
2. scenarioThreeEntry 使用 window.__migrationClient 直接打开、查询和渲染。verify-three-entry.py 对比 graphRevision，遗漏 definitionRevision。七组各自增加实际 Studio 编辑、保存、下载、重开与独立 SDK 对照，计算下载字节哈希，检查两种修订、素材内容和布局。分开呈现页面客户端与 UI 实操覆盖。
3. M3 准入审计第 8 节编号与正式任务卡冲突。以 01 Model Provider、02 SDK Programming、03 Script Execution、05 Iterative Editing 为准。内部采样槽写入能力单独立项，当前布局提案不覆盖采样槽。核心返修完成前不宣布 M3 正式准入。

## 复跑依据

使用 [10e 报告](m2-5-10e-final-verification.md) 第 13 节命令，分别传入全新的输出目录和独立 API 会话目录。工作树本机证据位于 work/tl-review-10e/，含 browser/results-ui.json、three.log、wire-* 与各套件日志。
