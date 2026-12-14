# M3-02g 同路径编辑保存后的创作历史恢复（I-013）交付报告

日期：2026-12-14。工作区 `work/anae-integration`，分支 `feat/m3-01-model-provider`（HEAD `04b95d2`
加未提交工作区）。本轮只处理 I-013；未提交、未推送、未切分支、未占用 5199；M3-03 隔离执行机制
未改动。

## 1. 结论

已有创作历史的工程新增节点并修改输出后，保存到**原路径**可以正常衔接新的工程文件指纹：历史写入
成功、对话与草稿保留，关闭重开后工程图和对话恢复。Tech Leader 反例
（`work/tl-03r/edit-save-review.py`）原样复跑由 `sync false / reopened history mismatch 0` 变为
`sync true after [1] / reopened history ok 1`。外部文件替换仍被隔离，历史并发冲突保护与另存为
独立性保持通过。

## 2. 根因

1. 工程文件是权威来源，正常保存先写工程文件，文件 SHA 随之变化；历史 bundle 的
   `project.fileSha256` 仍绑定保存前的旧 SHA。
2. 保存响应的 `history.state=ok` 来自 `history_metadata()`（只读版本，不校验文件 SHA）；而随后
   的 GET 走 `load_history()` 的 SHA 校验，得到
   `mismatch: the project file changed outside Studio`。两者对同一状态的表述不一致。
3. 前端 `useAgentChat.handleProjectSaved` 在普通保存时用“保存响应版本 vs 重新 GET 的版本”做
   防御性比较；GET mismatch 后版本为 null，于是判定冲突并 `sync=false`。
4. `retryProjectHistory` 同样先 GET，mismatch 导致无法重试；关闭重开后 GET 仍 mismatch，历史
   显示为空。历史文件实际没有被删除或损坏。

## 3. 修复

### 3.1 服务端：可信保存判定与指纹衔接（`anae_agent/history.py`、`app.py`）

- 新增 `history_binding()` / `file_sha256()`：保存前读取历史绑定（key/path/graphId/存储
  `fileSha256`/版本）与保存前工程文件 SHA，不触发全量校验、不把 SHA 变化误报为外部修改。
- `POST /projects/{id}/save` 响应新增加性字段：
  - `history.previousFileShaMatched`：存储 SHA 与保存前 SHA 相同，或两者都属于本 session 的
    打开/保存 SHA 链（会话内连续保存、上次历史写失败后再次保存均正确）；
  - `history.needsRelink`：保存后文件 SHA 与历史存储 SHA 不同，需要下一次历史写入重新绑定；
  - `history.fileSha256`：保存后的工程文件指纹。
  可信保存时**历史版本保持不变**，前端随后的历史写入用同一版本完成内容更新与 SHA 重新绑定，
  CAS 语义不变；若保存后的文件 SHA 恰好等于历史存储 SHA（Studio 保存恢复了同一内容），绑定
  直接恢复有效。
- 外部替换隔离：存储 SHA 与保存前 SHA 不一致且不在可信链时，保存响应
  `history.state=mismatch`、`previousFileShaMatched=false`，session 标记 distrust；后续历史 PUT
  返回 409 `HISTORY_MISMATCH`，直到用户显式清空历史（DELETE 同时清除 distrust）后重新建立。
  未删除 SHA 校验、未绕过版本 CAS、未无条件采纳服务器或客户端版本。
- 保存失败（工程保存失败）不写历史；历史写失败不回滚工程，版本不前进，可重试。

### 3.2 前端：普通保存使用本地基础版本并允许安全重试（`useAgentChat.ts`）

- 普通保存不再把“保存自身造成的 GET mismatch”当作冲突，也不再为写历史去读取服务器最新版本。
  目标版本取自保存响应：与本地加载/上次成功写入的基础版本一致时，用**本地基础版本**写入
  bundle，backend 重新计算新 `fileSha256`；对话、草稿、运行记录与本次新增内容一并保留。
- `previousFileShaMatched=false`（外部替换）时拒绝写入，保留本地内容并显示“无法读取/外部替换”
  冲突卡（Liquid Glass：重试同步 / 另存为新工程）。
- `needsRelink` 的历史写入失败时，重试使用同一本地基础版本再次写入（服务端版本未变，仍由 CAS
  拒绝任何并发修改）；无错误且无待同步内容时重试直接成功，不产生无意义的版本递增。
- 首次保存/另存为仍使用目标工程版本；另存为不改源历史；M3-02f 的追加消息、清空、同 ID 草稿
  冲突保护保持不变。

## 4. 反例前后结果（Tech Leader 脚本原样复跑）

`work/tl-03r/edit-save-review.py`：

| 步骤 | 修复前（`work/tl-03r/edit-save-review.log`） | 修复后（`work/tl-02g/edit-save-review-recheck.log`） |
| --- | --- | --- |
| 保存响应 | `state:'ok'`，无指纹字段 | `state:'ok'`、`previousFileShaMatched:true`、`needsRelink:true` |
| 保存后 GET | `state:'mismatch'` | `state:'mismatch'`（预期，等待写回；前端不再据此判冲突） |
| handleProjectSaved | `sync false after []` | `sync true after [1]` |
| retryProjectHistory | `retry false []` | `retry true [1]` |
| 关闭重开 | `reopened history mismatch 0` | `reopened history ok 1` |

## 5. 测试与证据

| 检查 | 结果 |
| --- | --- |
| `tests/project-history` | **67 通过**（新增同路径编辑保存 6 项、真实 HTTP+TS Client 2 项；含 M3-02f 冲突保护回归） |
| `tests/script-execution` | 19 通过（未改动的隔离/限额/宿主复核/隔离策略） |
| `tests/agent-history` | 86 通过、1 跳过（POSIX 固定向量） |
| `tests/programming` / `agent-provider` / `anae-api` | 25 / 76 / 92 通过 |
| 受影响 Python 合计 | **365 运行、364 通过、1 跳过** |
| Node `npm test` | **825 通过**（`agent-save-history` 13 项，新增 trusted relink、relink 重试、外部替换、连续保存） |
| 浏览器 `--scenario agent-draft` | **13/13 通过**（新增 `m3-02g.edit-save-relink`：编辑节点后保存原路径，历史含对话与 19 操作草稿，重开正常） |
| `vue-tsc` / 生产构建 / `git diff --check` | 通过 |
| 真实模型 / 人工听评 | 未验证（无授权，本轮未扩大范围） |

新增/扩展测试：
- `tests/project-history/test_history_resave_api.py`（6 项）：编辑后同路径保存并重开、连续 3 次
  编辑保存、历史写失败（只读文件）后同版本重试、外部替换+编辑保存被拒并需清空、外部替换后相同
  内容保存恢复绑定、首次保存。
- `tests/project-history/test_history_conflict_api.py`（7 项）：M3-02f 追加/清空冲突，新增真实
  HTTP+TS Client+useAgentChat 的同路径编辑保存与外部替换拒绝。
- `tests/anae-editor/agent-save-history.test.ts`（13 项）：新增 trusted relink、relink 写失败重试、
  外部替换拒绝、连续可信保存链。
- `scripts/browser-verify.mjs` agent-draft 场景新增 `m3-02g.edit-save-relink`。

未重跑：全量浏览器组合、未受影响的大量套件、真实模型（按任务要求）。M3-03 隔离执行代码未修改。

## 6. 公共接口与兼容性

- 历史保存响应新增可选字段 `previousFileShaMatched`、`needsRelink`、`fileSha256`
  （TS 类型 `ProjectSaveHistoryInfo` 同步）；旧客户端忽略新字段仍可工作。
- 历史 PUT 在“外部替换未清空”状态下拒绝为 409 `HISTORY_MISMATCH`（新增的安全状态，属错误码既有
  语义，不新增错误码）；清空历史是显式恢复入口。
- 契约更新：[agent-project-history §6.4](../contracts/agent-project-history.md)（可信保存/指纹
  衔接/外部替换隔离）。工程格式、SoundGraph Schema、HTTP v1、`anae-execution/1`、版本线均不变。

## 7. 剩余风险

- 历史身份仍绑定工程文件 SHA；若工程文件被外部替换且用户编辑后保存，会进入 distrust 状态，
  需要用户显式清空历史后重新建立（这是刻意保守的隔离策略，已在契约中记录）。
- 历史写失败重试依赖服务端进程内 session 的可信 SHA 链；服务重启后若历史仍绑定旧 SHA，会按
  外部改动隔离处理，需要重新保存或清空历史（不自动猜测归属）。
- 真实模型/I-008、人工听评未做；I-001/I-012 等 P2 保持原状。

## 8. 附：本轮改动文件

- 后端：[history.py](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\services\anae-api\anae_agent\history.py)、
  [app.py](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\services\anae-api\app.py)
- 前端：[useAgentChat.ts](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\apps\anae-editor\src\studio\agent\useAgentChat.ts)、
  [index.ts](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\packages\anae-api-client\src\index.ts)
- 测试：[test_history_resave_api.py](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\tests\project-history\test_history_resave_api.py)、
  [test_history_conflict_api.py](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\tests\project-history\test_history_conflict_api.py)、
  [agent-save-history.test.ts](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\tests\anae-editor\agent-save-history.test.ts)、
  [browser-verify.mjs](D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration\scripts\browser-verify.mjs)
- 文档/证据：任务卡、[agent-project-history](../contracts/agent-project-history.md)、STATUS、PROGRESS、
  issue.md、`work/tl-02g/`（服务日志、两轮浏览器结果、TL 反例复跑、测试日志）。
