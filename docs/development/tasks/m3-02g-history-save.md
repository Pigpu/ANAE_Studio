# M3-02g · 同路径编辑保存后恢复创作历史

2026-12-14 · 已通过 · [I-013](../../../issue.md)。M3-02f、M3-03a 已通过。只处理这一条。

复现脚本 work/tl-03r/edit-save-review.py。已有对话的工程新增节点并修改输出，保存原文件，重试、关闭重开。修复前工程打开成功，历史误报外部修改，返回空对话。

沿用 [M3-02](m3-02-sdk-programming.md) 允许范围，重点核对 services/anae-api/app.py、anae_agent/history.py、Studio 保存逻辑和 TS Client。可信保存前核验旧文件归属与本地基础版本，保存后安全更新指纹，保留失败重试和旧版本保护。禁止删除 SHA 校验、跳过冲突或无条件采纳服务器版本。公共接口若变更，同步契约、Schema、类型、示例和测试。

真实 HTTP 及 Studio 均验证修改节点后保存原路径、重开恢复图和对话、历史写入失败后重试、外部替换仍隔离。回归 M3-02f 的追加、清空冲突与另存为独立性。运行相关历史、前端及浏览器专项，回填证据。不重开 M3-03，不动 5199，不自行提交推送。

## 实施结果（2026-12-14，Programmer 自测）

状态：**已通过 Tech Leader 定向复验。**

### 根因

正常保存先写工程文件，文件 SHA 随之改变；历史绑定中的 `project.fileSha256` 仍是旧值。保存响应
`history.state=ok` 来自不校验 SHA 的 `history_metadata`，而随后的 GET 走 `load_history` 的 SHA
校验，返回 mismatch。`useAgentChat.handleProjectSaved` 在普通保存时还会用“保存响应版本 vs 重新
GET 的版本”做防御性比较，mismatch 导致 `sync=false`；重试同样从 GET mismatch 出发，无法写回。
历史文件本身没有损坏或物理删除。

### 修复

- 服务端 `POST /save`：保存前记录历史绑定与保存前文件 SHA；保存后返回加性字段
  `history.previousFileShaMatched`、`history.needsRelink`、`history.fileSha256`。可信判据为
  “存储 SHA == 保存前 SHA”，或两者都属于本 session 的打开/保存 SHA 链；保存后文件 SHA 与存储
  SHA 相同则绑定直接恢复有效。可信保存时历史版本保持不变，由随后的历史写入重新绑定 SHA。
- 外部替换：存储 SHA 与保存前 SHA 不一致且不在可信链时，保存响应 `state=mismatch` 并标记
  session distrust；后续历史 PUT 返回 409 `HISTORY_MISMATCH`，直到用户显式清空历史后重新建立，
  防止把旧历史套到外部文件上，也防止删除 SHA 校验。
- 前端 `handleProjectSaved`：普通保存不再依赖 GET（保存后的 mismatch 是本次保存自身的 SHA 变化），
  只用保存响应中的目标版本与本地基础版本比较；两者一致时用**本地基础版本**写入 bundle
  （backend 重新计算新 `fileSha256`），从而保留已有对话/草稿/运行记录与新增内容；`needsRelink`
  写失败时 `retryProjectHistory` 用同一版本重试（服务端版本未变，CAS 仍然保护并发冲突）。
- 保留 M3-02f 的追加/清空/同 ID 冲突保护、另存为独立性和“冲突拒绝 + 另存为恢复”UI。
- 首次保存、另存为、外部替换、连续保存路径均有自动化用例。

### 验证

- `tests/project-history/test_history_resave_api.py` 6 项：同路径编辑保存并重开、连续 3 次编辑
  保存、历史写失败（只读文件）后同版本重试、外部替换编辑保存被拒并需清空、外部替换后相同内容
  保存恢复绑定、首次保存。
- `tests/project-history/test_history_conflict_api.py` +2 项：真实 HTTP + TS Client + useAgentChat
  的同路径编辑保存（sync true，重开图与对话保留）、外部替换后编辑保存被拒（sync false，
  `conflict=unreadable`，历史文件未改写）。
- `tests/anae-editor/agent-save-history.test.ts` 13 项：新增 trusted relink、relink 失败重试、
  外部替换拒绝、连续可信保存链。
- 浏览器 `agent-draft` 新增 `m3-02g.edit-save-relink`：应用草稿后编辑节点并保存原路径，历史
  仍可读、19 操作草稿仍在、重开正常；场景 **13/13 通过**。
- Tech Leader 反例 `work/tl-03r/edit-save-review.py` 原样复跑：`sync true after [1]`、`reopened
  history ok 1`，日志见 `work/tl-02g/edit-save-review-recheck.log`。
- 受影响 Python 365 运行、364 通过、1 跳过（POSIX 固定向量）；Node 825 通过；`vue-tsc`、生产
  构建、`git diff --check` 通过。未重跑全量浏览器组合；M3-03 隔离机制未改动。
