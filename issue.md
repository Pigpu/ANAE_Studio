# ANAE Studio 待处理问题

2026-12-14 · 基线 5183111（第二轮返修与 M3-03 交付基于 04b95d2 工作区）· 以下条目尚未发布到 GitHub Issues，可按编号独立认领。认领时补负责人，关闭时附提交和复验结果。若影响工程安全或主流程，升级到当前任务卡。

## I-001 · P2 · 深度思考开关测试读到上一轮请求

状态：待认领。2026-12-14 复跑仍可见：agent 场景 26/27，`agent.thinking-toggle` 读到上一条消息的请求（`enable_thinking:false`、`lastInput:null`），单独复跑时 `agent.stream-reply` 曾时序失败一次、复跑通过。运行 scripts/browser-verify.mjs 的 agent 场景，发送第二条消息时已有聊天气泡，按总数至少一条等待会提前结束。按本轮文本和流式请求匹配，分别验证开启和关闭。错误注入阶段的 422 单独核对。若真实开关失效，按用户影响升级。

## I-002 · P2 · 真实模型创作回归

状态：待授权测试条件。使用 tests/real-model 和 Studio，分别验证云端与本地模型的金属、木头、水滴需求，记录首次成功率、路由耗时、修正成本、实际听评。只提交脱敏结果。模拟草稿通过不能证明真实模型效果。

## I-003 · P3 · 工程移动后的历史重绑

状态：待产品评估。移动文件或外部修改后，当前采用隔离策略。若增加手动重绑，须显示来源与目标、明确确认，验证错误匹配不覆盖历史。

## I-004 · P3 · 左右声道监测组合回归观察

状态：观察。上一轮曾波动，最近一次全量 audio.monitor-lr 通过。若再次复现，记录媒体时钟和通道读数，核实播放准备与断言时机。

## I-005 · P2 · 自动修复的额外模型调用成本与限流

状态：待真实模型评估。M3-03 默认允许一次额外模型调用（硬上限两次模型调用），用于参数越界/类型错误等可修复
错误。每次尝试的耗时、模型用量与停止原因已记录在草稿 `execution.attempts/repair`，但真实模型的 token 成本、
限流、超时与费用尚未实测；模拟 Provider 只验证了流程。验收条件：有授权模型下记录首次成功率、修复率、
每任务 token 与耗时，并确认预算耗尽时不再发起请求。

## I-006 · P3 · AppContainer profile 与运行时 ACL 的重启保留策略

状态：已实施（安全影响低），待产品确认。为避免对大型 Python 安装重复继承 ACL 传播（单次可达数十秒）并保证
秒级重启，服务默认跨重启保留稳定命名的 AppContainer profile 与 Python 运行时只读 ACL；staging 目录仍逐次
回收。异常终止后不会自动清理，可用 `ANAE_EXECUTION_CLEANUP_PROFILE=1` 强制清理。验收条件：确认保留范围仅
限只读运行时、不含用户工程/凭据；如需卸载清理，提供显式清理入口。

## I-007 · P3 · 草稿试听在宿主进程内渲染

状态：已实施（有明确信任边界）。草稿试听由宿主用原生引擎从“当前文档 + 已校验操作”重建候选图后渲染，不执行
模型源码、不写工程；未放入隔离进程。若未来草稿包含宿主不可安全渲染的能力或需要跨进程二进制传输，再迁移到
隔离渲染。验收条件：确认预览不改变修订/历史、失败不影响工程。

## I-008 · P2 · 真实模型 Script Execution 回归

状态：待授权测试条件。使用 `tests/real-model` 与 Studio，分别用云端与本地模型验证金属、木头、水滴、电子
提示音的首次成功率、自动修复率、诊断准确性、耗时与听评。只提交脱敏结果。模拟 Provider 通过不代表真实模型
创作质量。

## I-009 · P3 · 任务事件并入统一运行/用量统计

状态：待 M3-11。M3-03 的草稿任务事件仍为任务级事件流（含真实阶段、耗时、模型用量），未注册为统一 `Run`
对象，因此不进入 `/agent/stats` 的运行/用量统计，也尚未提供完整历史版本浏览与回滚。验收条件：M3-11 统一
事件与统计后，任务事件带 runId 并可在历史中回看版本。

## I-010 · M3-02f · P0 · 旧窗口保存会覆盖同一对话的新消息或恢复已清空历史

状态：**2026-12-14 已修复，Tech Leader 独立复验通过。**

根因：`mergeServerHistory` 只按会话 ID 去重；`handleProjectSaved` 在检测到服务器版本变化后，
重新读取服务器最新版本并作为 CAS 令牌，再用过时本地内容整包覆盖；历史清空时版本为 `null`，
也被当作“首次写入”放行，从而复活已删除内容。

修复：普通保存只使用本地加载/上次成功写入的基础版本；目标版本与本地基础版本不一致（服务器
已修改/清空/同 ID 内容变化/读取不一致）时拒绝写入并保留本地内容与明确冲突诊断；重试读取当前
版本，仍不一致则继续拒绝，只有服务器回到本地基础版本（如临时写错误）才写入；首次保存与另存为
使用目标工程版本，另存为不改源历史；历史失败不影响工程、修订与撤销。

反例前后：
- 追加消息：修复前 `sync true, server 2→1`；修复后 `sync false, server 2→2`，磁盘最终 2 条。
- 清空历史：修复前 `sync true, server 0→1`；修复后 `sync false, server 0→0`。
- 同 ID 草稿状态变化、冲突后重试、临时失败重试、普通保存、另存为均有自动化覆盖。

证据：`tests/anae-editor/agent-save-history.test.ts` 9 项、`tests/project-history/test_history_conflict_api.py`
5 项（真实 HTTP + TS Client + useAgentChat + 磁盘内容）；`work/tl-03/history-review.log` 复跑结果。

## I-011 · M3-03a · P1 · 默认配置在 AppContainer 不可用时继续构建

状态：**2026-12-14 已修复，Tech Leader 独立复验通过。**

根因：`ExecutionSandbox` 默认从环境变量读取“是否强制隔离”，未设置时 AppContainer 探测失败会
静默降级为 `job_limited` 并继续执行；`ExecutionService.run_build` 只在 `mode=unavailable` 时
拒绝，`job_limited` 仍能返回成功并生成可应用草稿。

修复：产品入口默认且不可关闭地要求已验证 AppContainer；探测失败/未验证/弱模式一律拒绝执行，
返回明确诊断与恢复建议；同步草稿接口与异步草稿任务共用同一 `run_build` 拒绝路径；隔离失败
不自动修复、不重复调用模型、不产生草稿、不改工程、不启动执行进程（`execution.started` 不会
在没有隔离时点亮）且无 staging 残留；`job_limited` 只能由测试显式构造，且 `run_build` 也拒绝
用它生成可应用草稿（`EXECUTION_ISOLATION_UNVERIFIED`）。

反例前后（`work/tl-03/isolation-review.log`）：
- 修复前默认：`ok job_limited False completed`；修复后：`failed unavailable False isolation_unavailable`。
- 修复前强制标记：`failed unavailable ...`；修复后保持拒绝。
- AppContainer 正常时仍生成、试听、修正并应用声音程序（浏览器 agent-draft 12/12）。

证据：`tests/script-execution/test_isolation_required.py` 6 项、`tests/project-history/test_isolation_refusal_api.py`
2 项（真实 HTTP 异步/同步接口、单次模型调用、无草稿、无工程修改、无 staging 残留）、
`tests/script-execution` 其余隔离/限额/宿主复核 13 项回归通过。

## I-012 · P2 · 组合场景的 Agent 状态等待与取消响应

agent.stream-reply 等待光效失败，后续增量回复和光效生命周期通过。检查 I-001 与下一用例间的状态隔离，另核对草稿任务取消 404 是否来自已结束任务。保留失败证据，不阻塞主线。

## I-013 · M3-02g · P1 · 修改声音工程后保存原文件，历史被误判为外部修改

状态：**2026-12-14 已通过 Tech Leader 定向复验。**2026-12-14，基线 04b95d2 加本轮工作区。真实 HTTP + TypeScript Client + useAgentChat 组合测试，脚本和日志见 work/tl-03r/edit-save-review.py 和同名 .log。运行时 PYTHONPATH 包含 .migration-local/python、packages/anae-core/python、services/anae-api、tests/project-history。

工程已保存且含一条对话，追加 anae.sine 并切换输出，保存原路径。保存响应 history.state=ok，随后 GET 为 mismatch。handleProjectSaved 和 retryProjectHistory 均返回 false，关闭重开 HTTP 200，历史 mismatch 且对话为 0。未证明历史文件物理删除。

工程写入后文件 SHA 变化，历史仍绑定原 SHA，useAgentChat.ts 在 PUT 前重新 GET，history.py 将其视作外部替换。请在可信保存流程内校验旧绑定和本地基础版本，安全衔接新文件指纹及历史版本。防止并发覆盖和已清空历史恢复，不得移除指纹校验。补同路径实际编辑、重试、重开、外部替换、冲突及另存为测试。


修复：服务端保存响应新增可信判定与指纹衔接字段（`previousFileShaMatched`/`needsRelink`/
`fileSha256`），可信保存时历史版本保持不变、由前端用本地基础版本写回并重新绑定新 SHA；外部替换
不被采纳并在显式清空前拒绝历史写入；前端普通保存不再把自身保存造成的 GET mismatch 当冲突，
写失败可用同一版本重试。证据：`tests/project-history/test_history_resave_api.py`（6 项）、
`tests/project-history/test_history_conflict_api.py`（+2 项）、
`tests/anae-editor/agent-save-history.test.ts`（13 项）、浏览器 `m3-02g.edit-save-relink`
（agent-draft 13/13）、`work/tl-02g/edit-save-review-recheck.log`。

## I-014 · M3-04 · P2 · Agent 节点缺省参数会生成“能构建但不能渲染”的草稿

状态：**2026-12-14 已修复（M3-04 自查）。**

现象：浏览器专项里 `preview` 返回 422 `INVALID_GRAPH: node mock-body is missing parameter 'gain'`，
但同一草稿的隔离构建与宿主复核却通过。根因：原生引擎（`packages/native-engine/src/engine.cpp`）
要求节点显式给出模块声明的每一个参数，而 Core 的 `validate_node` 只校验**已给出**的参数，所以
缺参节点能通过 `graph.apply`、能落盘、能通过宿主操作校验，却在渲染时才失败。
受影响的只是「草稿看着成功、试听却失败」这条路径，工程权威数据没有损坏。

修复：宿主在操作校验前用真实目录为每个 `node.add` 补齐模块声明的缺省参数
（`programming.fill_module_defaults`），把补齐内容写进 `execution.defaultsApplied` 如实上报，
不静默改值；`soundplan.plan_operations(plan, catalog)` 做同样补齐，使「计划推导出的必备操作」
与最终渲染一致。证据：`tests/sound-plan` 89 项、浏览器 `m3-04.preview-apply`（WAV 96044 字节，
修订 1→2）。后续若希望改为严格拒绝而不是补默认值，需要同时修改 `validate_node` 与计划校验。

## I-015 · P2 · 模拟 Provider 的结构化回答只证明流程，不证明模型设计能力

状态：已知限制，写入验收口径。`services/anae-api/anae_agent/mock_tasks.py` 与
`scripts/browser-verify.mjs` 里的确定性回答从**提示词里的真实模块目录**推导计划（模块选择取请求
文本的哈希），再从**已校验计划**推导图操作。它让浏览器与 HTTP 套件能跑完整条链路，也顺带证明
「不同请求得到不同结构」，但它不是模型设计质量的证据。样例只能是 `Support: unsupported` 规划
能力的反例；真实模型评测仍按 I-002 的授权条件执行。

## I-016 · P3 · 动态控制能力仍为 unsupported（留给 M3-10 / M6）

状态：按设计保留，UI 已如实显示「待实现」。SoundPlan 可以表达 RPM / Throttle / Load /
Material / Speed / Weight / WindSpeed / RainIntensity 等外部控制量、事件和状态转换，但受限操作集
没有公开参数绑定或外部事件入口，宿主因此把它们标成 `support: "unsupported"` 并在计划与计划卡里
写明原因。当前能真落图的是：静态参数、参数包络（`envelope.set`）、工程内 LFO 调制、工程内定时
触发（`event-source` + `timeline.add`）。M3-10 的 Runtime Authoring 与 M6 的运行时接入才提供
真正的外部控制。

## I-017 · P3 · 计划历史的配额与体积上限

状态：待 M3-11 评估。历史 `plans` 每工程最多 24 条、单条记录 ≤ 64 KiB，整包仍受
`MAX_FILE_BYTES` 2 MiB 限制。连续创作次数多、计划较大的工程可能先撞上整体上限（保存返回
413 并保留旧历史，不破坏工程）。可选做法：把 `plans` 拆到独立文件、压缩历史、或按运行只保留
最近 N 条并保留引用。

## I-018 · P3 · 计划卡不做画布定位

状态：按设计推迟到 M3-11。计划卡只以文本显示候选节点 id 与映射结果，不提供「在画布中定位」，
因为未应用的候选节点不属于当前权威工程；逐个节点画布动画与版本比较属 M3-11。

## I-019 · P1 · SoundPlan 错报
保留 ID，将 metal-out 增益和包络归零或交换混音端口，均误报 3/3 实现。PCM16 峰值对照 6025，归零后 0。

## I-020 · P2 · Schema 偏差
实存历史 plans、fileSha256、message.draft 和计划 model.usage 校验失败。

## I-021 · 待定 · 试听后应用超时
两次 m3-04.preview-apply 预览 200 未见应用请求，区分产品与自动化问题。
