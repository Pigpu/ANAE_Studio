# M3-02 · 工程创作历史与 SDK 编程

2026-12-14 · M3-02f（I-010）和 M3-03a（I-011）复验通过。M3-02g（I-013）复验通过，M3-02 与 M3-03 联合技术验收通过。见 [issue.md](../../../issue.md)。

当前任务见 [M3-02g](m3-02g-history-save.md)。

## 此前开发与自测记录

2026-12-14 · M3-02 第一轮复验未通过。已授权[第二轮返修后连续实施 M3-03](m3-03-script-execution.md)，统一交付。

1. P0 真实 HTTP 反例。以同一个初始 savedAt 在同一秒按 initial、new、stale 顺序写入，三次 200，磁盘最终为 stale。采用每次写入必变的版本标识，在同一临界区比较并更新，覆盖同秒并发、清空后迟到写和重启。
2. P1 保存 A 的历史，跨秒另存为 B，historyCopied=true。用前端保留的 A 时间提交最新历史，再用失败后置空的版本重试，均为 422 HISTORY_CONFLICT。B 只剩旧副本。首次保存后组合函数 path 仍为空，面板重试依赖该路径。修复保存后身份、目标版本交接、失败重试及等待历史写完，补 Studio 端到端测试，确保未保存的新对话复制到 B，A 不变。
3. P2 agent.thinking-toggle 读取到上轮“深度思考测试”。等待本轮输入匹配的流式请求并验证开关两态。access.log 第 1738 行路由 422 在两次取消后，随后 messages 200，符合错误注入顺序，不能归为开关失败原因。保留异常覆盖，按原卡统一回归。

## 首轮返修要求（历史记录）

1. P0 修复工程切换后历史串写。用可延迟的 client 测试 useAgentChat，A 的 projectHistory 挂起，新建 B 后返回 A，再保存 B。复验时 B 请求含 A 会话。切换即清空旧状态，异步读取、导入、草稿、清空和保存均校验归属，补迟到与乱序测试。
2. P1 修复历史往返丢失。加载浏览器产出的历史，再保存同工程，原 388 字符草稿代码从请求消失。保留草稿、操作及真实运行元数据，验证重启、再次保存、另存为和失败重试。
3. P1 补金属碰撞完整验收。模拟服务仅用于测试，增加真实连线、瞬态与衰减，检查同一工程的试听、渲染、撤销、过期拒绝、重开图与音频一致性及非预设输入。分别记录自动指标、听评和真实模型覆盖。按原范围统一回归交付。

项目负责人已授权 Programmer 在同一轮内按 02a → 02b → 02c 顺序执行。三步属于一次交付。每步先自测，失败在当前步修复，通过后记录结果并直接继续，不等逐步确认。全部完成后由 Tech Leader 独立复验，项目负责人最终验收。后续授权以本卡顶部联合任务为准。

## 工作范围

依赖 M3-01 当前工作区。先记录分支、HEAD、未提交文件，保留已有工作。沿用当前工作区，不切分支、不提交、不推送。以[操作表](plan/m3.md)、[02a 细则](m3-02a-project-history.md)和[SDK 准备稿](../m3-02-sdk-programming-preparation.md)为依据。准备稿中的缺口先按现状核实。02a 的只写文档与样例限制仅适用于第一步。

02b、02c 可改 apps/anae-editor/src、services/anae-api、packages/anae-api-client、packages/anae-core/python、相关公共类型与 Schema、测试、scripts/browser-verify.mjs 和文档。仅做兼容扩展，同步类型、契约、示例和测试。工程仍是权威来源，历史独立存放，复用现有保存、修订、锁和撤销机制。遇到必须破坏公共兼容性、改变工程权威来源或可能丢失用户数据的问题，先保留现场并报告。常规实现选择自行解决。

## 顺序与完成条件

### 02a 工程创作历史契约

按细则完成归属、目录、版本、保存失败、迁移和上下文隔离设计。用合成样例验证正反例，记录兼容性检查和测试结果。确认已有工程可单独打开后直接实施 02b。

### 02b 工程历史保存与恢复

接入真实 API 和 Studio，实现操作表全部行为。新建工程、刷新未保存工程保持空白。保存后重开、强刷及重启服务后重新打开，恢复该工程已保存的对话和运行摘要。新对话保留历史，首条请求不带旧上下文。另存为独立，清空需确认。历史异常不阻塞工程打开，保存失败可诊断，不静默丢失。

用临时目录和模拟 Provider 跑服务集成及浏览器测试。覆盖同目录双工程、另存为、旧工程、损坏、并发或迟到事件、清空、导出隐私，并核对实际模型请求。保留未保存工程的刷新回归。通过后直接实施 02c。

### 02c SDK Programming

提供服务端 Skill、真实模块目录及精简工程上下文。模型产生受限结构化操作，宿主通过公开 Python SDK 构造可读脚本与隔离草稿。首批限定 node.add、connection.add、parameter.set、output.set 及现有公共契约明确支持的子图操作，逐项列出允许项。单轮最多 128 项操作、一次模型生成，不自动重试，宿主已有更严格上限时从严。未知操作整批拒绝。禁止执行任意模型源码。检查现有脚本应用、未应用修改保护、错误定位和子图采样槽能力，复用已实现功能。

用 Studio 从空工程生成金属碰撞，展示可读代码、草稿和差异，关联请求、运行与基础修订。用户确认才应用，验证画布与代码往返、实际渲染、撤销、保存重开。错误端口、未知模块、参数越界、超限、取消和过期草稿均不得写原工程。完整多轮局部修改留给 05，完整历史版本浏览与回滚留给 11。

## 统一交付

运行 02a 指定命令、受影响的 Python API/SDK/Provider 测试、npm run build、npm test、浏览器 Agent 与工程读写回归、git diff --check。记录复现步骤、真实命令、通过数、失败、跳过与证据。模拟服务和真实模型分列，不使用私有凭据。更新本卡、任务索引、PROGRESS 和实际实现状态。只交一份报告，按 a、b、c 分段列出结果。

| 步骤 | 状态 | 证据 |
| --- | --- | --- |
| 02a | 完成（86 通过、1 跳过） | `docs/contracts/agent-project-history.md`、`docs/contracts/schemas/agent-project-history.v1.schema.json`、`tests/agent-history/`、`work/m3-02/02a/SELF-TEST.md` |
| 02b | 完成（22 项存储/HTTP 测试） | `anae_agent/history.py`、`/projects/{sid}/project-history`、`tests/project-history/`、浏览器 agent-draft 保存/重开检查 |
| 02c | 完成（15 单元 + 5 浏览器） | `anae_agent/programming.py`、`docs/contracts/agent-sdk-programming.md`、`tests/programming/`、浏览器金属碰撞演示 |

Programmer 自测记录（2026-12-14）：三步串行完成，报告见
[m3-02-sdk-programming.md](../m3-02-sdk-programming.md)。Python 861、Node 796 全通过；
`vue-tsc`、生产构建、`git diff --check` 通过；浏览器全量 193 项功能 180 通过、1 失败（`audio.monitor-lr` 组合流程时序波动，独立 audio 复跑 3/3 通过）、8 人工、4 未自动化；agent 场景 25/25、agent-draft 5/5。未提交、未推送、等待 Tech Leader 独立复验。
真实验证缺口：真实模型未授权，演示使用模拟 Provider。


## 第一轮返修结果（2026-12-14）

P0 跨工程污染、P1 草稿往返丢失、P1 金属碰撞证据已修复/补齐；统一 Agent 入口（模型路由
chat/project/draft）与真实阶段/耗时/取消/修正再生成已实现。Python 880 运行（878 通过、
2 跳过），Node 801 通过，agent-draft 8/8；agent 场景 24/25（thinking-toggle 一次路由 422
待复跑）。真实模型未验证（无授权凭据，跳过测试入口已提供）。详见
[报告 9 节](../m3-02-sdk-programming.md)。未提交、未推送，等待 Tech Leader 复验。

## 第二轮返修结果（2026-12-14）

Tech Leader 复验复现的两个缺陷已修复，均为真实 HTTP 复现用例。

### P0 同一秒内旧历史覆盖新历史（已修复）

- 根因：历史 CAS 用秒级 `savedAt` 作唯一版本；同一秒内 initial → new → stale 三次写入版本相同，全部通过并最终落盘 stale。
- 修复：`anae_agent/history.py` 引入持久化写入版本 `revision`（每次 +1）与 `writeId`（每次必变的 CAS 令牌），`savedAt` 只作可读时间并保证严格递增（同秒 +1 ms）。版本比较、生成、校验与原子写在同一临界区完成（进程内 RLock + 跨进程 advisory 文件锁）。
- HTTP：`PUT /project-history` 新增 `expectedVersionId`（`null` 表示预期无历史）；旧客户端仍可用 `expectedSavedAt`；`GET`/`PUT`/`DELETE` 返回 `versionId`/`revision`；`POST /save` 返回目标工程 `history` 版本。
- 兼容：`version` 仍为 1，新字段可选；旧历史文件可读并在下一次写入升级；旧客户端陈旧写被明确 409 `HISTORY_CONFLICT` 拒绝。
- 覆盖测试（`tests/project-history/test_history_versions.py`，14 项 + 2 项执行记录）：固定时钟 initial→new→stale、旧 `expectedSavedAt` 同秒反例、并发 8 线程单赢家、跨进程重启后旧版本写、清空后迟到写、清空重建、另存为复制、旧文件升级、真实 HTTP 409 与磁盘内容核对。

### P1 另存为后历史同步失败（已修复）

- 根因：保存响应只给 `historyCopied`，前端仍用 A 的 `savedAt` 写 B；后端复制已把 B 的 `savedAt`/版本推进，前端首次 422 后把版本清空重试，第二次仍 422；首存后 `agent.project.path` 仍为 null，重试入口不可用。
- 修复：保存响应返回目标工程 `history.versionId/revision`；前端 `handleProjectSaved` 先绑定真实 `project.path`、再用**目标版本** CAS 写入内存 bundle（保留未落盘对话/草稿/运行记录）；保存流程 `await` 历史同步后才结束；失败时 UI 区分“工程已保存 / 历史待同步”并提供重试；重试先 GET 最新版本、按 id 合并其他窗口记录后 CAS 写入，不清空版本盲目覆盖；A 的历史保持不变。
- 覆盖测试：`tests/anae-editor/agent-save-history.test.ts` 5 项（首存绑定、另存为用 B 版本、失败后合并不覆盖、无路径重试报错、迟到作用域拒绝）；`tests/project-history/test_history_versions.py` 另存为真实 HTTP 用例（B 收到最新会话与 19 操作草稿、A 不变）；浏览器 `m3-02.save-as-history-sync`。

### 自测读数（2026-12-14）

Python 915 运行、913 通过、2 跳过（POSIX 固定向量、真实模型无凭据）；Node 817 通过；`vue-tsc`、生产构建、`git diff --check` 通过；浏览器 agent-draft 场景见统一交付报告。未提交、未推送，等待 Tech Leader 复验。

## M3-02f · I-010（2026-12-14，Tech Leader 复验后）

- 根因：前端检测到服务器版本变化后重新读取最新版本并作为 CAS 令牌，再用过时本地内容整包覆盖；
  同一会话 ID 只按 ID 去重；清空历史后 `null` 版本被当作首次写入，复活已删除内容。
- 修复：普通保存只使用本地加载/上次成功写入的基础版本；目标版本不一致（服务器已修改/清空/
  同 ID 内容变化/读取不一致）即拒绝写入，保留本地内容与明确冲突诊断；重试读取当前版本，仍不
  一致继续拒绝，只有服务器回到基础版本（如临时写错误）才写入；首次保存与另存为使用目标工程
  版本；冲突提供“重试同步 / 另存为新工程（保留本地内容）”恢复入口（Liquid Glass 组件）；历史
  失败不影响工程、修订与撤销。
- 测试：前端 `agent-save-history.test.ts` 9 项；真实 HTTP + TS Client + useAgentChat
  `tests/project-history/test_history_conflict_api.py` 5 项（追加消息、清空、普通保存、另存为、
  磁盘最终内容）；`work/tl-03/history-review.py` 前后结果见交付报告。
