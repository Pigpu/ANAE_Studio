# M2.5-10f 工程写入、事务可靠性及文档撤销返修

2026-12-13 · Programmer 自测 · 状态：Programmer 自测完成，待 Tech Leader 独立复验

本轮依据 Tech Leader 的 [M2.5-10d/10e 复验](m2-5-10de-review.md) 执行，分支
`fix/m2-5-studio-closeout`，基线 `fb7ece4e675267d07674443fa792a7a6ad1b86b9`。改动全部保留在
当前工作树，未提交、未推送。证据在 `work/m2-5-closeout/10f/`。

## 1. 环境

- Windows 11 10.0.22631、Python 3.12.7、Node 24.18.0、Chrome 159.0.8154.58。
- 原生库沿用 `work/m2-5-native-engine/build/anae-native.dll`，sha256
  `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06`，与本机 `build.json`
  一致。本轮没有重建原生库。
- 服务：`127.0.0.1:25208`（撤销/浏览器）与 `127.0.0.1:25209`（回归），会话目录
  `work/m2-5-closeout/10f/sessions` 与 `work/m2-5-closeout/10g/sessions`。

## 2. 非有限布局坐标缺陷（10f-01）

### 2.1 复现

用 `tests/python-core/test_core_project_workspace.py` 的 `DefinitionLayoutTransactionTests.create()`
建立工作区，把正常写入用例里的 `osc.x` 换成 `float("inf")`、`osc.y` 换成 `float("-inf")`：

| 输入 | 修复前提交 | 修复前保存 |
| --- | --- | --- |
| 有限坐标 | 成功 | 成功 |
| `float("nan")` | 拒绝 | — |
| `True` | 拒绝 | — |
| `float("inf")` | **成功，修订推进** | **失败（`INVALID_SCHEMA`）** |
| `float("-inf")` | **成功，修订推进** | **失败（`INVALID_SCHEMA`）** |

修复前先写了 16 项回归测试，其中 5 项在旧实现上失败（inf、-inf、双无穷、极大整数、混合事务），
证明缺陷稳定可复现。

### 2.2 根因

`packages/anae-core/python/anae_core/workspace.py` 的 `_definition_layouts_problem` 用
`x == x and y == y` 判断坐标：这个写法只排除 NaN，正负无穷都通过。通过之后 stage 写入
`definition_layouts`，事务提交推进 `definitionRevision`，直到 `project_v4.serialize_v4_project`
才用 `Number.isFinite` 等价的 `is_finite_number` 拒绝，此时权威状态已经被污染。

项目里已有统一的有限数判断 `anae_core.errors.is_finite_number`（`Number.isFinite` 的等价实现），
`project_v4`、`subgraph_document`、`validation`、`authoring` 都在用它，只有这一处是手写检查。

### 2.3 修复

- 改用 `is_finite_number(point.get("x"))` 与 `y` 的同一实现，覆盖 NaN、正负无穷、布尔值、
  非数值对象、缺字段。
- 极大整数在 `normalize_numbers`（等价 `JSON.parse` 的 double 读取）阶段变成无穷，同样被拒绝。
- TypeScript 参考实现 `packages/sdk/src/subgraph-workspace.ts` 的 `isFinitePoint` 已经使用
  `Number.isFinite`，无需改动；两边语义一致。
- 同类审计：主画布 `layout`、节点参数、包络、时间线都走 `is_finite_number`；HTTP 入口的 JSON
  解析会接受 `Infinity` 字面量，但提交边界先归一化再校验，实测被拒绝（见 §2.5）。

### 2.4 修复后行为

失败事务返回 `INVALID_SCHEMA`，`path` 指到
`definitionLayouts.<id@version>.<nodeId>`，`graphRevision` 与 `definitionRevision` 都不变，
`read_document()`、`snapshot()` 与事务前完全一致；随后同一工作区的正常提交与
`serialize_v4_project` 都成功。

### 2.5 回归测试

`tests/python-core/test_core_project_workspace.py` 新增
`DefinitionLayoutNumericBoundaryTests`（16 项）：x/y 正负无穷、双无穷、NaN、布尔、None、
字符串、`10**400`、缺坐标、合法负坐标、组内只有最后一个非法、混合事务回滚、撤销历史不被污染、
失败后工程仍可保存、失败后再次正常提交。每项都验证错误码、错误路径、两个修订不变、文档不变。

`tests/anae-api/test_undo_failure.py` 增加 HTTP 层同类检查：`metadata.set` 的 `layout` 写入
`inf`/`-inf`/`NaN` 都返回 `INVALID_SCHEMA`，工程快照不变，随后保存成功。

## 3. 文档撤销与重做（10f-02）

### 3.1 原有实现与问题

修改前 Studio 有两套历史：

- 图命令：store 在客户端保存最多 50 份 `SoundGraph` 快照，撤销时用 `diffGraphOperations`
  生成反向命令再提交；重做同理。
- 文档事务：没有历史。删除子图定义、保存定义新版本、修改采样绑定、节点改名与布局
  （`metadata.set`）都不进入撤销栈，`Ctrl+Z` 对它们无效。

因此用户看到“有时能撤销、有时不能”，删除定义后无法恢复。

### 3.2 方案（已写入契约）

以服务端会话为唯一的历史权威，前端只记录“一个用户操作占几个服务端步骤”：

- **Workspace 历史栈**（Python 与 TypeScript 同步）：每次成功提交图命令或文档事务，把提交前的
  完整状态压入撤销栈，最多 50 步；任何新提交清空重做栈。
- **`undo()`**：弹出最近一个状态并发布，当前状态压入重做栈；内容恢复但 `graphRevision` 与
  `definitionRevision` 都按 `max(当前, 恢复值)+1` 单调推进，历史移动前写下的请求既不能提交
  也不能重放。被撤销操作的 `editId`/`commandId` 永久作废。
- **`redo()`**：镜像撤销，同样推进两个修订，作废状态保持。
- **`history()`**：返回 `{undoDepth, redoDepth}`；空栈时 `undo()`/`redo()` 返回 `NOT_FOUND`。
- **HTTP**：新增 `POST /projects/{sid}/redo` 与 `GET /projects/{sid}/history`；事件新增
  `graph.redone`。
- **Python SDK**：`anae.Project.undo()/redo()/history()` 与 `anae_sdk` 会话同步。
- **TS SDK**：`SubgraphWorkspace` 增加 `redo()`、`history()`，`SubgraphHistoryDepth` 类型。
- **Studio store**：删除客户端图快照栈，改为按“用户操作”分组记录服务端步数；`undo()`/`redo()`
  调用服务端并重新读取同一会话的文档快照（图、定义、布局、元数据、素材、采样绑定），
  一次 `Ctrl+Z` 回退一个用户操作。定义编辑器内的草稿历史保持本地（草稿不是权威状态）。
- **菜单**：新增“编辑 → 撤销/重做”，按历史深度禁用；键盘 Ctrl+Z、Ctrl+Shift+Z 与菜单共用同一
  历史。输入框获得焦点时行为保持原有约定（文本输入框交给浏览器，数字参数框允许画布撤销）。
- **启动工程**：Studio 自动创建的起始工程不入历史，第一次撤销回到起始工程而不是空图。

### 3.3 修订语义

| 场景 | 结果 |
| --- | --- |
| 正常提交 | 两个修订按原规则推进 |
| 撤销 / 重做 | 两个修订都单调增长，不回落 |
| 撤销后重放旧 `commandId`/`editId` | `INVALID_GRAPH` |
| 撤销后带旧修订提交 | `REVISION_CONFLICT` |
| 撤销后正常提交 | 成功，重做栈清空 |
| 失败事务 | 不改变历史、不改变修订 |
| 关闭/重开工程 | 新会话从空历史开始（不持久化历史） |

### 3.4 失败与兼容

- 历史移动本身失败（例如服务端历史被其他调用方耗尽）：store 重新查询 `history` 并提示
  “没有可撤销的操作”，不修改本地图。
- 空历史不调用服务端，菜单保持禁用。
- 工程文件格式、SoundGraph Schema、错误码、原生执行语义都没有改变；`undo()` 的既有行为
  （恢复上一状态、推进修订、作废 ID）保持不变，只是可以连续回退多步并新增重做。
- 回退方式：删除新增的 `redo`/`history` 接口与 store 分组逻辑，恢复客户端图快照栈；Python 与 TS
  各回退一个方法组和工作区历史栈字段。

## 4. 历史一致性验证

| 验证 | 结果 |
| --- | --- |
| Python 工作区：多步回退、重做顺序、新提交清重做、图与文档同一历史、作废 ID、深度查询 | 新增 9 项测试，通过 |
| Python SDK：多步撤销/重做、删除定义后撤销恢复、新编辑清空重做、`graph.undone`/`graph.redone` 事件、会话隔离 | 新增 5 项测试，通过 |
| HTTP：撤销回退多步、重做恢复、`/history` 深度、空栈 404、失败事务不发布事件 | 新增 2 项测试、改写 1 项，通过 |
| TS SDK：文档编辑多步撤销与重做、重做分支清空、深度 | 新增 1 项测试，通过 |
| Studio store：一个“加节点 + 布局元数据”操作为一步、撤销/重做调用次数、新编辑清重做、空历史不调用、切工程重置 | 新增 4 项测试，通过 |
| 浏览器：真实 Ctrl+Z 恢复被删除的子图定义、Ctrl+Shift+Z 再删除 | `subgraph-delete` 5/5 通过 |
| 浏览器：编辑菜单项、禁用状态、菜单撤销/重做、键盘多步、文本输入框保护、空历史提示 | `history-ui` 6/6 通过 |

## 5. 契约与文档（10f-03）

- 修复 `docs/contracts/anae-http-api.md` 中 `/undo` 与 `/save` 两行表格粘连，恢复为两个独立行，
  并补 `/redo`、`/history`。
- 在 HTTP 契约增加“历史语义”段落：一个有序历史、修订单调、请求 ID 作废、新提交清重做、
  空栈 `NOT_FOUND`、会话内内存、不写入工程文件；事件列表补 `graph.redone`。
- 在 `docs/contracts/core-sdk.md` 增加“有界历史：多步撤销与重做”段落（修订、作废、深度上限、
  三端一致）；`definitionLayouts` 条目更新为“Tech Leader 已评审通过”，补有限数值要求与
  失败事务语义。
- 检查本轮修改过的 Markdown：表格行列一致、相对链接可解析、任务编号与任务卡一致、版本号一致、
  没有遗留“待评审”标记（`definitionLayouts` 已有批准记录）。
- 历史报告保留原样，新增本轮记录，不改写既往结论。

## 6. 回归结果

| 套件 | 本轮 | 10e 基线 |
| --- | ---: | ---: |
| Node | 736 | 731 |
| Contracts | 11 | 11 |
| Python Core | 333 | 309 |
| Python SDK | 160 | 155 |
| API | 77 | 75 |
| 合计 | **1,317** | 1,281 |

新增 36 项：Core 24（16 项数值边界 + 8 项历史）、SDK 5、API 2、Node 5（1 项 TS 工作区历史 +
4 项 store 历史）。`npm run build`、版本一致性、wheel 构建与隔离安装通过。没有删除测试、没有
放宽断言。

浏览器：完整 `--scenario all` 在干净服务上 **147 通过、0 失败、0 已知缺陷、4 项未自动化、
8 项人工**（159 条唯一检查，18 个隔离场景）。明细见 [10g 报告](m2-5-10g-final-verification.md)。

## 7. 已知限制

1. 历史只存在内存中，关闭或重开工程后清空；这是公开产品约定，本轮不引入跨会话历史。
2. 历史上限 50 步，超出后丢弃最早一步。
3. 定义编辑器内的草稿有独立的本地历史（最多 40 步），与权威历史分开。
4. 数字参数输入框内 Ctrl+Z 仍执行画布撤销（原有约定），文本输入框内交给浏览器。
5. 历史移动会推进两个修订，因此外部调用方持有的旧修订在撤销后必然冲突，需要重新读取快照。
