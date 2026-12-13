# M2.5-10h 工程历史与分组事务可靠性返修

2026-12-13 · Programmer 自测 · 状态：Programmer 自测通过，等待 Tech Leader 独立复验

本轮依据 [M2.5-10f/10g 独立复验](m2-5-10fg-review.md) 执行，分支
`fix/m2-5-studio-closeout`，基线 `fb7ece4` 加此前未提交改动。改动未提交、未推送。证据在
`work/m2-5-closeout/10h/`。

## 1. 环境

- Windows 11 10.0.22631、Python 3.12.7、Node 24.18.0、Chrome 159.0.8154.58。
- 原生库未改动：`work/m2-5-native-engine/build/anae-native.dll`，sha256 `7e7f90d7…`。
- 服务：`127.0.0.1:25230`（修复前复现）、`25231`（修复后复现与浏览器）、`25240`（完整浏览器回归）。

## 2. 修复前复现

用真实 Studio Controller 连接独立 FastAPI 服务（`work/m2-5-closeout/10h/repro/history-repro.mjs`）。

### 用例 A：25 次复合添加 + 参数修改

| 阶段 | Studio 修订 | 服务端修订 | Studio 历史深度 | 服务端历史深度 |
| --- | --- | --- | ---: | ---: |
| 编辑后 | 27 / 26 | 27 / 26 | 26 | 50（上限） |
| 撤销 25 次后 | 76 / 75 | 76 / 75 | 1 | 1 |
| 再撤销一次 | **76 / 75** | **77 / 76** | 0 | 0 |

第二次撤销的第一个底层请求成功、第二个返回 `NOT_FOUND`；Studio 提示“没有可撤销的操作”，但服务端
已经前进了一个修订，界面与服务端静默分叉。

### 用例 B：26 次复合添加 + 撤销 25 次

服务端历史上限 50 条按写入截断，第一次添加的两条写入被丢弃；前端以为还有 1 组可撤销，实际服务端
已无历史。复现日志：`work/m2-5-closeout/10h/before/repro.log`。

## 3. 根因

1. **计数单位不一致**：一个用户操作（添加节点 + 写入布局）在服务端是两次写入，前端按用户操作分组。
   服务端历史上限按写入截断，可能截断半个操作组。
2. **前端猜测历史**：Studio 用自己的分组栈推算深度，撤销时循环调用多次 `undo`；一旦服务端提前
   耗尽，部分请求成功、部分失败，前端在失败分支直接同步深度，没有采纳已经成功的那一步状态。
3. **复合操作不是原子事务**：节点命令与布局元数据分两次请求，第二次失败会留下半创建状态。
4. **撤销/重做没有修订期望**：旧客户端可以在另一个写入方提交后继续撤销，覆盖别人的结果。
5. **事务校验顺序**：即使把图命令与 `metadata.set` 放进同一个编辑，`metadata.set` 在 pass 1 就按
   *旧图* 校验布局，引用同一事务新增节点的布局会被误判为非法。

## 4. 修复设计

### 4.1 一个用户操作 = 一个原子文档事务

Studio 的所有复合操作改为一次 `commitEdit`：节点/连线等图命令以 `graph.apply` 操作嵌入编辑，
布局、采样绑定、节点名称、定义布局作为同一编辑的 `metadata.set`。覆盖的操作：

| 操作 | 事务内容 |
| --- | --- |
| 添加节点（含落点） | graph.apply(node.add) + metadata.set(layout) |
| 插入子图调用（含落点） | graph.apply(node.add) + metadata.set(layout) |
| 添加采样节点 | graph.apply(node.add) + metadata.set(layout, sampleBindings) |
| 删除节点 | graph.apply(node.remove…) + metadata.set(layout, sampleBindings) |
| 从选中创建子图 | definition.put + graph.apply(替换为调用) + metadata.set(layout, sampleBindings) |
| 保存定义新版本 | definition.put + metadata.set(definitionLayouts) + graph.apply(call.upgrade) |
| 初始化工程 | 一次编辑，`recordHistory: false` |
| 参数、连线、输出、锁定、图层、时间线 | 单条图命令（本来就是一个事务） |

事务失败时图、定义、布局、采样绑定、修订与历史都不变；不再需要“回滚命令”。

### 4.2 历史深度由服务端决定

- 每次成功提交（命令、编辑、撤销、重做）返回 `history: {undoDepth, redoDepth}`，Studio 直接
  镜像，不再自行推算。
- 历史深度 = 事务数，上限 50 条按事务截断，丢弃完整事务。
- 打开工程或冲突重同步时调用 `GET /history` 重新读取。
- Studio 初始化默认工程用 `recordHistory: false`，起始工程不占撤销步，双方深度都为 0。

### 4.3 撤销/重做原子且带修订期望

- 一次 Ctrl+Z 只发一个 `POST /undo`；服务端一次恢复整个事务。不存在“部分撤销”。
- `undo`/`redo` 接受可选的 `expectedGraphRevision`、`expectedDefinitionRevision`；与当前修订不符
  返回 `REVISION_CONFLICT`，历史不动。
- Studio 发送自己已知的修订；Python `anae.Project.undo()/redo()` 自动携带当前修订。
- `NOT_FOUND`（历史已空）或 `REVISION_CONFLICT`（他人已改）时，Studio 执行一次完整重同步：
  图、修订、定义、布局、采样绑定、素材、历史深度、事件，然后提示“没有可撤销的操作”或“工程已被
  其他操作修改，已同步到最新状态”。错误提示与实际结果一致。

### 4.4 事务校验顺序

`anae_core.workspace._stage_edit` 与 TypeScript `stageEdit` 改为：pass 1 只暂存 `metadata.set`，
图命令在 pass 2 执行后，再按**最终文档**运行 `document_metadata_diagnostics`，最后做整文档校验。
这样“新增节点 + 它的布局”可以放在同一事务里，失败时仍然整笔拒绝。

### 4.5 修订与失败语义（保持不变的部分）

`graphRevision`/`definitionRevision` 每次提交与每次历史移动单调增长；被撤销的 `editId`/
`commandId` 永久作废；新提交清空重做栈；历史仅存内存、不写入工程文件；工程格式、SoundGraph
Schema、错误码、原生执行语义均未改变。

## 5. 原子性与并发验证

| 场景 | 结果 |
| --- | --- |
| 复合事务失败（布局引用不存在的节点） | 返回 `INVALID_SCHEMA`，图、修订、历史、节点数都不变 |
| 25/26 次复合添加后撤销 | 每次撤销一个事务，深度逐次减一，双方一致 |
| 历史上限 49/50/51 条 | 深度分别为 49/50/50；撤销 50 次到 0；剩余节点数 = 事务数 − 50，没有半组 |
| 超过两倍上限（100 次） | 深度 50，撤销到 0，剩余 50 个事务的节点 |
| 混合写入数量的事务 | 单命令、双写入、三操作事务各占一步 |
| 撤销到历史边界 / 重做到历史边界 | `NOT_FOUND`，状态不变 |
| 撤销后新编辑 | 重做栈清空，`redo` 不再发请求 |
| 撤销期间另一写入方提交 | 旧修订的 `undo` 返回 `REVISION_CONFLICT`，重同步后深度与服务端一致 |
| 两个客户端操作同一工程 | 第二个客户端提交后，第一个客户端的旧撤销被拒绝；重读修订后可正常撤销 |
| 快速连续撤销/重做 | 每步都生效，无跳步；空历史不发请求 |
| 保存并重新打开 | 新会话历史深度 0，`undo` 返回 `NOT_FOUND` |
| 请求失败（模拟 409） | 图、修订、历史不变，错误如实上报 |

## 6. 修复后复现

同一脚本、同一服务流程，`work/m2-5-closeout/10h/after/repro.log`：

| 用例 | 编辑后深度 | 撤销 25 次后深度 | 再撤销一次 | 双方修订 |
| --- | ---: | ---: | --- | --- |
| A（25 添加 + 参数） | 26 / 26 | 1 / 1 | 0 / 0，双方修订 53/52 一致 | 一致 |
| B（26 添加） | 26 / 26 | 1 / 1 | 0 / 0，双方修订 53/53 一致 | 一致 |

`DIVERGENT false`（两个用例）。界面不再出现“服务端已变、界面未变”的情况。

## 7. 测试

### 7.1 新增测试与覆盖

| 编号 | 测试位置 | 内容 |
| --- | --- | --- |
| H01 | Core `test_h01…`、API `test_h01…`、store 单测 | 25 次复合添加 + 参数修改后连续撤销 |
| H02 | Core、API、store | 26 次复合添加后撤销 25 次 |
| H03–H05 | Core `test_h03_h04_h05…`、API `test_h05…` | 上限前一条、恰好上限、超过上限 |
| H06 | Core `test_h06…` | 两倍上限 |
| H07 | Core `test_h07…` | 不同写入数量的事务各占一步 |
| H08–H09 | Core `test_h08_h09…` | 撤销/重做到边界 |
| H10 | Core、store | 撤销后新编辑清空重做栈 |
| H11 | Core、API、store | 分组事务中途失败 |
| H12 | Core、API | 修订号冲突 |
| H13 | API `test_h13…` | 双客户端交叉编辑 |
| H14 | Core `test_h14…`、store | 快速连续撤销/重做 |
| H15 | Core `test_h15…` | 子图定义与布局联合撤销 |
| H16 | 浏览器 `history-ui.truncation`、API 重同步路径 | 失败/超时后的重新同步（状态以服务端为准） |
| H17 | Core、API、store | 保存并重新打开后的历史语义 |
| H18 | 浏览器完整回归 + 七组三入口 | 连续编辑、撤销、重做后的渲染一致性 |

另：TS SDK 增加“提交结果携带历史深度、`recordHistory: false`、过期修订被拒绝”两项测试；Studio
store 重写 8 项历史测试（假服务端模型：事务原子、历史分组、修订期望、冲突重同步）；浏览器
`history-ui` 增加 `truncation` 检查（25/26 次调色板添加 + 逐次撤销）。

### 7.2 读数

| 套件 | 本轮 | 10g 基线 |
| --- | ---: | ---: |
| Node（Editor） | 742 | 736 |
| Contracts | 11 | 11 |
| Python Core | 345 | 333 |
| Python SDK | 160 | 160 |
| API | 84 | 77 |
| 三入口检查单元测试 | 16 | — |
| 合计 | **1,358** | 1,317 |

新增 41 项（Core +12、API +7、Node +6（2 项 TS SDK 历史契约 + 4 项新增 store 历史测试）、三入口
检查单元测试 +16）。Python SDK 数量不变：本轮只更新了测试里的 monkeypatch 签名以接受新的
`record_history` 关键字，没有删除或跳过测试。

## 8. 兼容性

| 范围 | 影响 |
| --- | --- |
| Python SDK | `apply`/`commit`/`commit_operations` 增加可选 `record_history`；`undo`/`redo` 增加可选期望修订；`Project.undo/redo` 自动带期望。默认行为不变 |
| HTTP API | `/commands`、`/edits` 接受可选 `recordHistory`；响应增加 `history`；`/undo`、`/redo` 接受可选期望修订并返回 `history`。均为向后兼容的附加字段 |
| Studio | 复合操作改为单事务；撤销/重做单请求；深度镜像服务端；失败重同步；菜单与快捷键不变 |
| SoundGraph / 工程 v4 | 未改变 |
| C++ Runtime | 未改变 |

## 9. 遗留风险

1. 浏览器 `history-ui.truncation` 单次约 45 秒，属于关键路径回归，不作为每次提交的快速测试。
2. 历史仍是会话内存状态，关闭或重开工程后从零开始（公开约定）。
3. 复合事务把布局写入并入了图事务，单次编辑的校验工作量略增（测试读数仍在毫秒级）。
4. 请求“超时且结果未知”依赖客户端重试与 `REVISION_CONFLICT` 兜底；本轮没有引入网络故障注入，
   以“服务端拒绝后重同步”路径覆盖（H16）。
