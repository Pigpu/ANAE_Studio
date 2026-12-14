# M3-02f / M3-03a 联合定向返修交付报告（I-010 / I-011）

日期：2026-12-14。工作区 `work/anae-integration`，分支 `feat/m3-01-model-provider`（HEAD `04b95d2`
加未提交工作区）。本轮严格限定 Tech Leader 复验确认的两个阻塞问题，未扩大到其他 P2/P3，未启动
M3-04；未提交、未推送、未切分支、未停止 5199 服务。

## 1. 结论

| 问题 | 状态 | 证据 |
| --- | --- | --- |
| I-010（P0）旧窗口保存覆盖同会话新消息 / 恢复已清空历史 | **已修复**：反例由 `sync true` 改为 `sync false`，服务器内容保持；本地内容保留并给出冲突诊断 | `work/tl-03/history-review.log` 复跑 → `work/tl-fix/history-review-recheck.log`；`test_history_conflict_api.py` 5 项；`agent-save-history.test.ts` 9 项 |
| I-011（P1）AppContainer 不可用时默认继续构建 | **已修复**：默认与强制两种配置都返回 `failed / unavailable / isolation_unavailable`；正常 AppContainer 路径不受影响 | `work/tl-03/isolation-review.log` 复跑 → `work/tl-fix/isolation-review-recheck.log`；`test_isolation_required.py` 6 项；`test_isolation_refusal_api.py` 2 项；浏览器 agent-draft 12/12 |

## 2. I-010：历史并发冲突造成数据丢失

### 2.1 根因

上一轮只修了“后端同一秒版本相同”的 CAS 问题。本轮暴露的是**前端绕过 CAS**：

1. `handleProjectSaved` 发现保存响应中的服务器历史版本与本地已加载版本不同，就调用
   `readServerHistoryVersion` 读取**服务器最新版本**，把它当作下一次 PUT 的
   `expectedVersionId`；
2. `mergeServerHistory` 只按 `conversationId` 去重，服务器在**同一会话内追加的消息**不会被合并；
3. 随后 `saveProjectHistory` 用“服务器最新版本 + 过时本地 bundle”写入，CAS 通过，服务器内容被
   旧窗口覆盖；
4. 历史被清空时服务器版本为 `null`，保存响应 `state: "missing"`，前端把 `null` 当作“首次写入”
   的合法令牌，直接写入本地旧 bundle，已清空的历史被复活；
5. 同一 `conversationId` 不代表内部消息/草稿/运行内容相同，仅按 ID 合并既漏数据又掩盖冲突。

### 2.2 修复（`useAgentChat.ts` 为核心，StudioShell/UI 配套）

1. **普通保存只用本地基础版本**：`historyStatus.versionId`（加载历史或上次成功写入时保存）是
   唯一允许的 CAS 令牌；绝不因为服务器变化就改用最新版本。
2. **版本变化即拒绝**：保存响应的目标版本与本地基础版本不一致（服务器修改、清空、重建、同 ID
   消息/草稿/运行变化、保存响应与读取结果不一致）时，不发历史写入请求；返回 `sync=false`。
3. **保留本地内容与明确诊断**：不修改本地 conversation / draftArchive / runArchive；新增
   `historyConflict`（`changed` / `cleared` / `unreadable`，含本地/服务器版本、服务器会话与草稿数、
   可读消息），`historyError` 同步；`historySync` 区分“工程已保存 / 历史未同步”。
4. **重试同样受保护**：`retryProjectHistory` 先读取服务器当前版本；仍与本地基础版本不一致则
   继续拒绝并保留诊断；只有服务器回到本地基础版本（例如首次失败是 `HISTORY_WRITE_FAILED` 这类
   临时错误）才用该版本重写。禁止“读最新版本 → 覆盖”。
5. **首次保存/另存为**：新身份使用服务端返回的目标历史版本写入；另存为保留未落盘的本地对话/
   草稿/运行记录，源工程历史不变；另存为覆盖一个与本工程无关的已有历史时也转冲突拒绝。
6. **恢复入口使用项目 Liquid Glass 组件**：`AgentRightPanel` 新增冲突卡（`LiquidActionButton`
   的「重试同步」与「另存为新工程」），由 `StudioShell` 提供 save-as 回调；本地内容通过另存为
   安全保留。中/英/日三语文案同步。
7. **清空后同窗口状态**：`clearProjectHistory` 清空 `runArchive` 等内存记录，避免同窗口后续保存
   复活已清空的运行摘要。
8. **失败不影响工程**：历史冲突只影响历史同步状态；工程文件、修订、撤销栈、音频播放和
   `.soundgraph` 独立可用性不变。

### 2.3 反例前后（真实 HTTP + TS Client + useAgentChat，最终读取磁盘）

| 反例 | 修复前 | 修复后 |
| --- | --- | --- |
| 另一写入方给同一 `conversationId` 追加消息，旧窗口普通保存 | `before [2]` → `sync true` → `after [1]` | `before [2]` → `sync false` → `after [2]`；磁盘最终 2 条 |
| 另一写入方清空工程历史，旧窗口普通保存 | `before []` → `sync true` → `after [1]` | `before []` → `sync false` → `after []`；历史保持 missing |

复跑记录：`work/tl-fix/history-review-recheck.log`（`work/tl-03/history-review.py` 原样执行）。

### 2.4 测试

- `tests/anae-editor/agent-save-history.test.ts`（9 项）：首次保存绑定目标版本、另存为使用 B 的
  版本且包含未落盘对话、同一会话追加后旧窗口保存被拒、清空后拒绝复活、同 ID 草稿状态变化冲突、
  冲突后重试继续拒绝、临时写失败重试成功、普通保存成功、A→B 迟到作用域拒绝。
- `tests/project-history/test_history_conflict_api.py`（5 项，真实服务 + 真实 Node TS Client +
  `useAgentChat`）：追加反例、清空反例、普通保存成功、另存为保留本地未落盘会话、拒绝后磁盘
  `writeId/revision` 与消息内容一致性。
- 原有 `agent-project-scope.test.ts`（A→B→A、迟到响应、草稿往返）与 `test_history_versions.py`
  （固定时钟、并发、重启、清空后迟到写）保持通过。

## 3. I-011：隔离不可用时默认继续执行

### 3.1 根因

1. `ExecutionSandbox` 默认从 `ANAE_EXECUTION_REQUIRE_ISOLATION` 读取“是否强制隔离”，未设置时
   AppContainer 探测失败会**静默降级**为 `job_limited`；
2. `ExecutionService.run_build` 只在 `mode == unavailable` 时拒绝，`job_limited` 仍会启动执行并
   返回 `ok/completed`，随后生成**可应用草稿**；
3. 这与契约“无隔离不得执行、不得静默降级”相反，且普通配置可通过环境变量关闭强制。

### 3.2 修复

1. **默认强制**：`ExecutionSandbox`/`ExecutionService` 默认 `require_isolation=True`，产品不再
   读取任何“放宽”环境变量；`ANAE_EXECUTION_REQUIRE_ISOLATION` 已从产品路径移除（普通配置不能绕过）。
2. **弱模式不得产出草稿**：`run_build` 要求 `mode == appcontainer && verified`；探测失败返回
   `ISOLATION_APPCONTAINER_UNAVAILABLE`，显式构造的 `job_limited` 返回
   `EXECUTION_ISOLATION_UNVERIFIED`，两者均 `stop_reason=isolation_unavailable`，不产生草稿。
3. **同步/异步一致**：异步草稿任务与同步 `/agent/draft` 共用 `run_build`；同步接口错误码改为
   真实隔离诊断码而不是笼统的 `DRAFT_VALIDATION_FAILED`。
4. **不自动修复**：隔离/权限失败加入不可修复诊断集合，不触发额外模型调用，不重复生成。
5. **事件真实**：没有已验证隔离时不发 `execution.started`（只发带 `started:false` 的
   `execution.failed` 与诊断），不展示未发生的执行阶段。
6. **无副作用**：不创建草稿、不改工程/修订/撤销，不启动执行进程，不残留 staging/进程；
   原工程与历史保持一致。
7. **错误信息与恢复建议**：诊断包含用户可读消息与“确认 Windows AppContainer 可建立并验证隔离后
   重试”的建议；UI 沿用草稿错误卡展示。
8. **保留正常能力**：AppContainer 可用时路径不变（profile 复用、权限与资源限制、宿主复核、自动
   修复、试听/应用）；未修改 profile 生命周期与运行时 ACL 管理，也未迁移宿主侧预览。
9. **测试钩子仅可收紧**：`ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE=1` 只让探测强制返回不可用，
   用于 HTTP 拒绝回归，不能把不可用变为可用；`job_limited` 只能由测试显式构造。

### 3.3 反例前后（Tech Leader 脚本原样执行）

| 配置 | 修复前 | 修复后 |
| --- | --- | --- |
| 默认（AppContainer 被模拟不可用） | `ok job_limited False completed` | `failed unavailable False isolation_unavailable`，诊断 `ISOLATION_APPCONTAINER_UNAVAILABLE`，`repairable=false` |
| `ANAE_EXECUTION_REQUIRE_ISOLATION=1` | `failed unavailable False isolation_unavailable` | 保持 `failed unavailable ...`（该变量不再需要） |

复跑记录：`work/tl-fix/isolation-review-recheck.log`。

### 3.4 测试

- `tests/script-execution/test_isolation_required.py`（6 项）：默认拒绝、环境变量不能放宽、
  强制不可用钩子、显式 `job_limited` 仍拒绝产出草稿（`EXECUTION_ISOLATION_UNVERIFIED`）、
  `job_limited` 下仍可运行可信探测（资源限制诊断用途）、真实 AppContainer 仍为已验证模式。
- `tests/project-history/test_isolation_refusal_api.py`（2 项，真实 HTTP）：异步任务
  `draft.failed`（无 `draft.created`/`execution.started`、仅 1 次模型调用、诊断不可修复、工程
  不变、无 staging）；同步 `/agent/draft` 返回同一隔离诊断；两者均无可应用草稿。
- `tests/script-execution` 其余 13 项（真实 AppContainer 安全矩阵、限额、取消、崩溃、宿主复核）
  保持通过；`tests/project-history/test_script_execution_api.py` 6 项正常创作/自动修复/试听/
  应用回归保持通过。

## 4. 本轮验证范围与结果

按任务要求只跑受影响专项，不强制重跑完整浏览器组合：

| 检查 | 结果 |
| --- | --- |
| `tests/script-execution` | **19 通过**（隔离/限额 9 + 宿主复核 4 + 隔离策略 6） |
| `tests/project-history` | **59 通过**（含历史冲突真实 HTTP 5、隔离拒绝 HTTP 2） |
| `tests/agent-history` | 86 通过、1 跳过（POSIX 固定向量） |
| `tests/programming` | 25 通过 |
| `tests/agent-provider` | 76 通过 |
| `tests/anae-api` | 92 通过 |
| 受影响 Python 合计 | **357 运行、356 通过、1 跳过** |
| Node `npm test` | **821 通过**（新增 4 项冲突回归） |
| 浏览器 `--scenario agent-draft` | **12/12 通过**（正常 AppContainer 下生成、试听、应用、自动修复、另存为历史） |
| `vue-tsc` / 生产构建 | 通过 |
| `git diff --check` | 通过 |
| Tech Leader 反例 | 两份脚本原样复跑，结果符合修复目标 |
| 真实模型 / 人工听评 | 未验证（无授权；本轮未扩大范围） |

未重跑：完整 `--scenario all`、未受影响的大量套件（契约/Core/SDK/verification 等）、真实模型。
按任务要求，这些此前已通过且本轮未触及。

## 5. 公共接口与契约变化

- 历史：新增前端冲突状态/诊断与恢复入口；HTTP 历史接口字段不变；保存失败语义保持“工程已保存、
  历史未同步”。契约新增 [agent-project-history §6.3](../contracts/agent-project-history.md)
  （普通保存使用本地基础版本、版本变化拒绝、重试保护、另存为目标版本）。
- 执行：默认隔离策略改为强制且不可关闭；删除 `ANAE_EXECUTION_REQUIRE_ISOLATION` 产品开关；
  新增测试钩子 `ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE`（只能收紧）；新增公开诊断码
  `EXECUTION_ISOLATION_UNVERIFIED`；同步接口隔离错误码与异步一致。契约
  [agent-script-execution §2](../contracts/agent-script-execution.md)、
  [agent-sdk-programming](../contracts/agent-sdk-programming.md)、[ADR 0012](../adr/0012-agent-script-execution.md)
  已同步；工程文件、SoundGraph Schema、HTTP v1、执行协议 `anae-execution/1` 不变。
- UI：Agent 面板新增 Liquid Glass 历史冲突卡（重试同步 / 另存为新工程），三语支持；执行面板在
  隔离不可用时不点亮“隔离执行”阶段。

## 6. 剩余风险

- 真实云端/本地模型仍未授权验证（I-002/I-008）；模拟 Provider 只证明流程。
- 冲突策略是“拒绝 + 另存为恢复”，不提供复杂三方合并/多人协同；这是本轮约定范围。
- 历史冲突恢复需要用户显式选择“另存为新工程”；若用户忽略冲突，本地未同步内容只保留在当前
  页面内存中（刷新前需另存）。
- AppContainer profile/运行时 ACL 的跨重启保留策略未变（I-006）。
- 其他已知 P2/P3（I-001、I-012、Markdown 样式等）按任务要求保持原状。
