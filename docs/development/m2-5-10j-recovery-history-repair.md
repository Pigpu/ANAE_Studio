# M2.5-10j 工程异常恢复与历史分支一致性

2026-12-13 · Programmer 自测 · 状态：Programmer 自测通过，等待 Tech Leader 独立复验

本轮依据 [M2.5-10h/10i 独立复验](m2-5-10hi-review.md)。分支
`fix/m2-5-studio-closeout`，基线 `dadf661` 加本轮工作树。改动未提交、未推送。
证据在 `work/m2-5-closeout/10j/`。

## 1. 缺陷与复现

### 10j-01 提交成功但响应丢失导致状态分叉

用 Tech Leader 的故障注入方法（`work/m2-5-closeout/10j/repro/fault-before.mjs`）在
`127.0.0.1:25260` 的独立服务上复现，日志 `10j/before/fault.log`：

| 操作 | Studio 图/定义修订 | 服务端图/定义修订 | Studio 撤销/重做 | 服务端撤销/重做 |
| --- | --- | --- | --- | --- |
| 撤销 | 2/2 | 3/3 | 1/0 | 0/1 |
| 重做 | 3/3 | 4/4 | 0/1 | 1/0 |
| 新增节点 | 2/2 | 3/3 | 1/0 | 2/0 |

三个场景都表现为“服务端已提交、Studio 报操作失败、保留旧快照、历史深度不一致”。

### 10j-02 recordHistory 初始化例外破坏重做分支

`work/m2-5-closeout/10j/repro/redo-branch.py`，日志 `10j/before/redo-branch.log`：

| 步骤 | 历史深度 | 修订 | Gain |
| --- | --- | --- | --- |
| 基准写入 0.5 | 2/0 | 2/0 | 0.5 |
| 改成 0.7 | 3/0 | 3/0 | 0.7 |
| 撤销 | 2/1 | 4/1 | 0.5 |
| `recordHistory:false` 写 0.3 | 2/1（重做深度仍为 1） | 5/1 | 0.3 |
| 重做 | 3/0 | 6/2 | **0.7** |

旧的重做分支把 0.3 覆盖回 0.7，且服务端接受了一次“不记历史”的普通写入。

## 2. 根因

10j-01 有四个叠加原因：

1. `projectStore` 只对 `AneApiError` 的 409/`REVISION_CONFLICT` 做恢复；超时、连接中断、
   响应正文读取失败、响应解析失败都落到 `reportError`，被当作普通失败，没有重新读取权威状态。
2. 现有 `resyncAuthoritative` 先应用 graph 再读文档，文档读取失败被吞掉，可能把不同修订的
   graph 与 definitions/layout 拼成一个本地快照。
3. 写操作没有“提交结果未知”的分类，也没有“同步未完成时禁止继续写”的门禁。
4. 旧响应、旧 Session 的响应没有统一丢弃，恢复过程可能覆盖用户已经打开的新工程。

10j-02 的根因是 `recordHistory` 只是一个透传布尔：Core/SDK/HTTP 都允许它在任意时刻使用，
非历史写入不进入 undo 栈，也不清空 redo 栈，于是重做分支仍然指向旧编辑。

## 3. 设计选择

### 3.1 写入结果三分类

| 类别 | 判定 | 处理 |
| --- | --- | --- |
| 明确未提交 | 4xx 拒绝（除 408/429），含 409 修订冲突 | 如实报错；409 先重同步再提示 |
| 明确提交成功 | 收到合法提交回执 | 采用回执，正常前进 |
| 提交结果未知 | 超时、连接中断、正文读取/解析失败、5xx、408/429、请求已发出但无法确认 | 进入 `recovering`，重读权威状态；**不重发原写入** |

未知结果不是“没改”。恢复完成后提示“操作结果未能确认，已同步到服务端最新状态”，不宣称原操作
成功或失败。

### 3.2 一致性快照

恢复读取顺序：`graph A` → `project` → `graph B` → `history` → `graph C` → `events`。只有四个
graph 修订完全一致、且文档内 `graph.revision` 与之一致时才采纳；任一读取失败或修订变化就重试
（最多 3 次，退避 150/300 ms）。采纳时一次性写入 graph、修订、definitions、definitionLayouts、
metadata、assets、samples、历史深度与事件游标，并合并本地画布位置（仍存在的节点保留用户拖动，
标记 `layoutDirty`）。定义编辑器在恢复时关闭，未保存草稿不会与恢复后的定义混用。

### 3.3 同步状态与门禁

`EphemeralState.syncState` 三态：

- `synced`：可以写。
- `recovering`：正在确认，禁止新写入。
- `outOfSync`：确认失败。保留本地工程数据，禁止写入（只读操作、打开其他工程、查看错误不受限），
  状态栏出现“重新同步”按钮，点击后重新执行一致性快照。

恢复请求自身失败（文档读取失败、History 读取失败、Session 不存在、服务端重启）不会用空工程覆盖
已有工程，也不会用旧深度继续撤销/重做。

### 3.4 防重复执行与并发

- 未知结果的写入只做读取确认，不重发；单元测试与真实故障注入都断言提交调用次数为 1。
- 旧 Session 的响应在 `mutation()` 包装层检查 `authoritative.sessionId`，不一致就抛
  `StaleSessionResponseError` 并丢弃。
- `busy` 改为计数（`busyDepth`），打开/新建/重开工程可以 `force` 越过正在进行的恢复，并通过
  `recoveryToken` 使旧恢复失效。
- 恢复期间另一客户端提交会让修订变化，恢复自动重试并采纳双方结果。

### 3.5 recordHistory 语义（方案 A）

`recordHistory:false` 只允许用于**空历史**的初始化基线写入：

- 类型必须是布尔；否则 `INVALID_SCHEMA`，路径 `recordHistory`。
- `undoDepth == 0 && redoDepth == 0` 时才允许 `false`；否则 `INVALID_SCHEMA` 并说明只能用于初始化。
- 初始化写入不进入 undo 栈，也不改变 redo 栈；新工程与刚重新打开的工程都可以作为基线。
- 失败的事务、重放的请求、无实际变化的写入都遵循同一规则，不会清空或改写有效历史。
- 选择方案 A 的原因：方案 B 需要定义“非历史写入是否清空重做分支、是否进入撤销栈”等一整套新语义，
  会改变现有公开历史行为；方案 A 与 Studio 实际用途（起始工程）一致，规则可用一句可验证条件表达，
  Core、SDK、HTTP 三处解释一致。

## 4. 实际修改

| 文件 | 修改 |
| --- | --- |
| `packages/anae-core/python/anae_core/workspace.py` | `_record_history_problem`；`apply_graph`/`commit` 校验 `record_history` 类型与空历史条件 |
| `packages/sdk/src/subgraph-workspace.ts` | 同一规则的 TypeScript 实现 |
| `services/anae-api/app.py` | `/commands`、`/edits` 校验 `recordHistory` 必须是布尔 |
| `apps/anae-editor/src/studio/store/projectStore.ts` | 写入分类、`mutation` 包装、一致性快照、`recoverUnknownWrite`、`resyncConfirmed`、`resyncProject`、`syncState`、`busyDepth`、`force` 工程切换、旧响应丢弃、`reportError` 与 `runAction` 重写 |
| `apps/anae-editor/src/studio/store/useStudio.ts` | harness 暴露 `syncState` |
| `apps/anae-editor/src/studio/StudioShell.vue` | 状态栏“重新同步”按钮 |
| `apps/anae-editor/src/i18n/{zh-CN,en-US,ja-JP}.ts` | 恢复/未同步/重新同步文案 |
| `scripts/browser-verify.mjs` | `recovery-ui` 场景（fetch 层丢响应、读失败、重新同步按钮） |
| `tests/anae-editor/studio-recovery.test.ts` | J01–J16 假传输测试 |
| `tests/fault-injection/` | 真实服务故障注入脚本与说明 |
| `tests/{python-core,anae-api,python-sdk,anae-editor}` | 10j-02 边界测试与既有测试适配 |

## 5. 修复前后对照

### Tech Leader 三个故障注入场景

`10j/after/fault.log`（同一脚本、同一服务流程）：

| 操作 | Studio 图/定义修订 | 服务端图/定义修订 | Studio 撤销/重做 | 服务端撤销/重做 | 分叉 |
| --- | --- | --- | --- | --- | --- |
| 撤销 | 3/3 | 3/3 | 0/1 | 0/1 | 否 |
| 重做 | 4/4 | 4/4 | 1/0 | 1/0 | 否 |
| 新增节点 | 3/3 | 3/3 | 2/0 | 2/0 | 否 |

三个场景的 Studio 状态、修订和历史深度都与独立 HTTP 读取一致，提示为“操作结果未能确认，已同步到
服务端最新状态”。

### Gain 0.5 → 0.7 → 撤销 → 0.3 → 重做

`10j/after/redo-branch.log`：

| 步骤 | 结果 |
| --- | --- |
| 初始化 0.5（`recordHistory:false`） | 接受，深度 0/0 |
| 改成 0.7 | 深度 1/0 |
| 撤销 | 深度 0/1，Gain 0.5 |
| `recordHistory:false` 写 0.3 | **拒绝**：422 `INVALID_SCHEMA`，路径 `/recordHistory`，深度仍 0/1，Gain 仍 0.5 |
| 重做 | 深度 1/0，Gain 0.7（旧分支没有被覆盖） |
| 非法类型 `"false"` | 422 `INVALID_SCHEMA` |

## 6. 测试

| 编号 | 位置 | 结果 |
| --- | --- | --- |
| J01–J16 | `tests/anae-editor/studio-recovery.test.ts`（14 项） | 通过 |
| J01–J03、J06、J07、J15 | `tests/fault-injection/fault-injection.mjs`（真实服务，8 场景） | 8/8 通过 |
| J01–J03、J10、J14 | 浏览器 `recovery-ui` 场景（4 项，真实 UI 与 fetch 丢响应） | 4/4 通过 |
| J17–J24 | Core `RecordHistorySemanticsTests`（12 项） | 通过 |
| J17–J24（HTTP） | API `RecordHistorySemanticsOverHttpTests`（8 项，commands + edits） | 通过 |
| J17–J23（SDK） | Python SDK 1 项、TypeScript SDK 2 项 | 通过 |
| J24 | 历史上限 50 与基线写入组合（Core、API） | 通过 |

既有测试适配：`studio-history.test.ts` 的假外部提交补上 graph.revision；`studio-p0-store.test.ts`
的 409 恢复改为断言一致性窗口读取 4 次；SDK 的 monkeypatch 接受 `record_history` 关键字。

## 7. 兼容性

- Python SDK：`record_history` 默认 `True`；只有显式 `false` 且历史非空时新增 `INVALID_SCHEMA`，
  属于收紧非法用法。
- HTTP API：`recordHistory` 类型校验新增 422；`recordHistory:false` 的合法用法（初始化）不变。
- Studio：正常写入路径、原子操作、50 组上限、普通撤销/重做、复合编辑、子图编辑、保存/重开不变。
- 工程文件格式、SoundGraph、原生运行时未改。

## 8. 未验证事项

- 真实网络超时（而非 fetch 层抛错）没有单独注入；用“连接中断、正文读取失败、解析失败、5xx”的
  等价路径覆盖。
- 恢复期间的键盘输入、拖拽等本地交互没有自动化；浏览器场景覆盖了状态与按钮。
- 远程 CI 未执行。

## 9. 证据

| 路径 | 内容 |
| --- | --- |
| `work/m2-5-closeout/10j/before/` | 修复前故障注入与重做分支复现 |
| `work/m2-5-closeout/10j/after/` | 修复后同一脚本结果 |
| `work/m2-5-closeout/10j/fault/` | 真实服务故障注入结果与 service.log |
| `work/m2-5-closeout/10j/browser/` | 浏览器恢复场景结果与截图 |
| `work/m2-5-closeout/10j/logs/` | 各套件日志 |
