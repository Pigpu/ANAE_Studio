# M3-04 · Sound Planning

2026-12-14 · M3-04a 独立复验通过，M3-04 技术验收通过（I-019 至 I-021 已关闭）。基线 ab0d2e0，feat/m3-01-model-provider。依赖 M3-02g 和 M3-03a。连续开发、自测、统一交付。不启动 M3-05。返修从 M3-04a 编号。

## 目标和入口

用户在统一输入框描述声音后，能在思考面板看到经过校验的设计计划，理解各声层的作用、时间变化和动态约束，查看它们如何落实到候选工程，试听后决定是否应用。重开工程能按原运行找回计划。保留普通对话和工程问答，不增加手动模式切换或强制计划确认。

先审计 services/anae-api/app.py 的 _run_draft_pipeline、同步草稿入口、anae_agent/programming.py 的 build_prompt、parse_envelope、模块目录、execution.py、history.py，检查 packages/anae-api-client、apps/anae-editor/src 下 plan-client.ts、panels/AgentAnswer.vue、AgentDraftCard.vue、AgentRightPanel.vue、studio/agent/useAgentChat.ts 和 draft-timeline.ts。旧 TypeScript 原型仅用于兼容旧展示。复用当前 FastAPI、SDK、隔离执行、工程事务和历史。允许修改上述产品模块、必要的 packages/anae-core/python、公共类型、Schema、示例、测试、scripts/browser-verify.mjs 和相关文档。重大架构变更先报告。

## 实施顺序

1. 契约先行。在 docs/contracts 定义版本化 SoundPlan、JSON Schema、正反例及兼容策略。宿主分配计划身份，关联工程、会话、请求、运行或任务、基础修订、草稿和应用结果。区分格式版本与计划修订。保留可见需求、声学目标、时长或持续行为、声层稳定 ID、作用、音色和频谱目标、瞬态、包络、时间关系、候选模块、约束及公开设计依据。只保留相关字段，明确单位、范围和数量上限。计划声层可跨节点或共用总线，不强制一层对应一个工程 layer。
2. 规划。沿用 chat/project/draft 路由，仅创作请求增加规划。使用真实目录、当前工程必要上下文、锁和用户约束。先校验计划，再以已验证计划驱动受限操作生成。优先复用已有模型调用，例如路由可携带候选计划，缺失时才补一次专用规划。独立规划最多新增一次调用，记录路由、规划、生成和修正的实际费用依据及延迟，禁止隐性重试。M3-03 生成与修正仍合计最多两次，自动修正最多一次。计划无效、关键约束冲突或信息不足，给出诊断或澄清请求，不得虚构成功。普通聊天不可因包含 JSON 而产生正式计划。
3. 执行与核对。校验唯一 ID、引用、时间顺序、数值、单位、真实模块版本、参数、端口和约束。沿用四类受限操作与 128 项上限。宿主在候选图上验证声层到操作、节点、连线、参数和输出路径的对应关系。区分已落实、部分支持、仅规划、冲突。计划目标不等于已测声学结果。修正后重新核对，禁止丢失关键约束。失败、过期、切换或取消不得污染工程。保留真实 AppContainer 隔离、宿主复核、草稿试听、确认和一次可撤销应用，禁止执行模型源码。
4. 动态规划。区分一次性音效与持续程序化资产，持续行为单列试听窗口。按需求记录外部控制的类型、范围、默认值、单位、映射、平滑，事件、状态、过渡和随机约束。对照 m3-10-runtime-authoring-draft.md。只在现有能力范围落图，未支持的行为在计划和 UI 明示，不声称静态试听已验证实时控制。
5. Studio。使用现有事件管线，计划通过宿主校验后才发 plan.created，补必要开始、失败、取消及映射事件，明确候选与已提交状态。思考面板按真实进度展示可折叠摘要、时间、声层、动态行为、约束、实现状态及对应节点，保留 Markdown、Liquid Glass、主题、中英日、草稿试听和差异。不重复提示词，不伪造执行动画、分析和评分。
6. 历史。复用工程旁 .anae 历史，按运行保存计划与映射，重开只读回看，不调用模型或重放操作。保留旧格式展示、无计划旧工程、损坏隔离、另存为、清空、冲突、同路径编辑重存和重启恢复。计划不进入 .soundgraph 或默认资产导出。不保存凭据、隐藏推理及原始日志。同步 HTTP、事件、历史契约、类型、Schema、样例、版本说明和必要 ADR。

## 验收与交付

- 金属碰撞跑通计划、草稿、试听、确认、撤销重做、保存重开和再次编辑保存。核对计划 ID、真实映射、图和确定性 WAV。以材质或衰减要求变化作对照。
- 脚步按 Material、Speed、Weight、Step 规划；引擎展示 RPM、Throttle、Load 与怠速到加速各层变化；天气展示风雨渐变与平滑。每类核对计划与候选图，另加非预设需求。禁止生产代码按关键词拼固定方案。
- 覆盖错误模块、重复 ID、孤立声层、无效时间、断开输出、锁冲突、预算耗尽、取消、旧修订、跨工程迟到、历史损坏与导出隐私。验证普通聊天及工程问答不触发构建。模拟 Provider 与真实模型、客观指标与听评分别报告。
- 执行 npm run build、npm test、相关 Python、契约、API、隔离、历史测试和 git diff --check。独立会话、模型设置、执行目录和端口，运行浏览器 agent、agent-draft、规划专项及相关保存恢复回归。保留截图、计划样例、映射、音频证据、实际命令、失败和跳过。未经授权不使用真实凭据。不动 5199，不切分支、不提交推送。
- 更新本卡、索引、STATUS、PROGRESS、MODULES、issue.md 及交付报告。P0/P1 集中解决，普通问题登记后继续。不实施完整多轮局部编辑、分析评价优化、Runtime 插件、Godot 演示、版本回滚或完整画布逐步动画。

## 实施记录（Programmer，2026-12-14）

状态：**交付时自测通过。复验见文末。**基线 `ab0d2e0`，未切分支、未提交、
未推送、未触碰 5199。完整报告见 [m3-04-sound-planning.md](../m3-04-sound-planning.md)。

### 交付物

| 层 | 文件 |
| --- | --- |
| 契约 | `docs/contracts/sound-plan.md`、`docs/contracts/sound-plan.v1.schema.json`（Draft 2020-12，50 `$defs`）、`docs/contracts/examples/sound-plan-{metal,engine}.v1.json` |
| 决策 | `docs/adr/0013-sound-plan-driven-authoring.md` |
| 后端 | `anae_agent/soundplan.py`（校验/投影/映射/能力）、`anae_agent/planning.py`（Skill 与提示词）、`anae_agent/mock_tasks.py`（确定性结构化回答）、`app.py` 的 `_plan_stage` 与 `plan.*` 事件、`anae_agent/programming.py`（`envelope.set`/`timeline.add`、`fill_module_defaults`、diff 增加包络与时间线）、`anae_agent/history.py`（`plans`） |
| 公共类型 | `packages/anae-api-client/src/sound-plan.ts`、`index.ts`（计划查询与事件类型、`ProjectHistoryBundle.plans`） |
| Studio | `panels/AgentSoundPlanCard.vue`、`studio/agent/sound-plan-ui.ts`、`draft-timeline.ts`（`plan`/`mapping` 阶段）、`useAgentChat.ts`（计划状态、历史保存与恢复）、`AgentRightPanel.vue`、`AgentDraftCard.vue`、三语 i18n |
| 测试 | `tests/sound-plan/`（契约、管线、Schema 一致性 89 项）、`tests/anae-editor/sound-plan-*.test.ts`、`tests/fixtures/sound-plan-*.json`、`scripts/browser-verify.mjs`（`--scenario sound-planning` 与确定性任务回答） |

### 关键实现决定

1. **计划在生成之前**：规划与生成是两次真实模型调用，生成提示词携带已校验计划与宿主投影的
   必备操作；`plan.created` 只在宿主校验通过、且尚未开始任何图操作时发出。
2. **计划自带图结构提议**：`layers[].nodes` / `sharedNodes` / `connections` / `output` 让
   「计划是否被执行」可被宿主逐项核实，而不是靠节点 id 前缀猜测。
3. **门禁分档**：一个计划节点都没实现 → 无效批次，进入既有的一次修复预算；只实现一部分 →
   允许构建，由映射与 `plan.partial` 如实标注；门禁只在首次尝试生效，修复轮由映射判定。
4. **能力由宿主写**：新增的 `envelope.set`（参数包络）与 `timeline.add`（定时触发）本来就是
   `anae_core/core.py` 的 `OPERATION_KEYS` 公共操作，只是从未进入 Agent 白名单；外部参数绑定、
   外部事件、状态机在受限操作集内确实不存在，因此标 `unsupported`，不伪造。
5. **缺省参数补齐**：原生引擎要求节点给出模块声明的每个参数，宿主在操作校验前用目录默认值
   补齐并写入 `execution.defaultsApplied`（I-014）。

### 验收对照

| 任务卡要求 | 结果 |
| --- | --- |
| 契约先行（版本化、Schema、正反例、兼容策略） | `sound-plan.md` + Schema + 2 份宿主规范样例 + 6 份反例；Schema 与校验器一致性测试 |
| 规划（路由复用、预算、无隐藏重试、取消） | 规划 ≤1 次，`candidatePlan` 复用为 0 次；`execution.planning/generation/repair` 分别计数；取消不改工程 |
| 执行与核对（六类操作、128 上限、映射状态、修正后复查） | 6 类操作、投影上界 121、`implemented/partial/missing/unsupported`、修复后重新映射 |
| 动态规划（oneshot/procedural 区分、试听窗口、控制量、状态、事件、未支持明示） | `designType` 由需求判断；`previewSeconds` 与持续运行分开；控制量/状态/事件如实标 `unsupported` |
| Studio（真实阶段、可折叠计划、M3-04 计划卡、三语、不伪造） | `plan`/`mapping` 阶段、计划卡、130 个 i18n 键、无伪造进度 |
| 历史（按运行、重开、损坏降级、隐私） | `plans` 加性数组；旧工程无计划正常打开；未知版本只读；不进 `.soundgraph` |
| 核心验收场景 A–H | A/B 由浏览器 `sound-planning` 与 `tests/sound-plan` 覆盖；C/D/E/F 用计划样例与契约测试验证设计与落图边界；G 由「不同请求得到不同结构」的断言覆盖；H 见 `tests/sound-plan/test_sound_contract.py` 与 `test_planning_pipeline.py` 的反例 |

### 未完成与后继

- 真实模型与听评未运行（无授权凭据）：不得据此宣称模型具备自主设计能力。
- 外部参数绑定、外部事件、状态机为 `unsupported`（I-016，留给 M3-10/M6）。
- 计划历史配额（I-017）与计划卡的画布定位（I-018）留给 M3-11。
- 未启动 M3-05。

## M3-04a · 映射与应用复验

沿用本卡范围与测试，基线 3ee46d2。按 issue.md I-019 至 I-021 复现。
核对实际候选模块版本、参数、包络点、连接类型与两端端口、共享输出路径，差异传递到受影响声层、汇总、事件、历史与 UI。修复后重验，不增加预算。补脚步、引擎、天气结构对照。
同步 Schema、类型与样例，实存历史往返校验含旧文件与隐私反例。真实 Studio 核验试听、应用请求、修订递增一次、撤销与重开。交付复现日志和音频指标，不开始 M3-05。

状态：**Programmer 自测通过，Tech Leader 已复验通过。**基线 `3ee46d2`，未切分支、未提交、
未推送，未触碰 5199 与 `work/tl-04/`。完整报告见
[m3-04a-sound-planning-repair.md](../m3-04a-sound-planning-repair.md)。

### 结论

| 问题 | 结论 |
| --- | --- |
| I-019（P1） | 已修复：映射改为逐项核对结构，不认 id；共享路径差异降级依赖层；差异进入同一次修复预算，耗尽后如实 `partial`。 |
| I-020（P2） | 已修复：两份实存历史由 14 条 Schema 错误降到 0；补 `plans`/`fileSha256`/`message.draft`/完整草稿/`graphOperation`，计划正文改为 `$ref` 版本化契约。 |
| I-021 | 判定为自动化缺陷（应用按钮在面板可视区之下并被输入条覆盖；撤销项点击早于玻璃菜单动画结束），已修脚本并加入命中测试；产品代码未因此改动。 |

### 修改

- `anae_agent/soundplan.py`：重写 `map_plan_to_graph`；新增 `mapping_differences`/`mapping_diagnostics`；
  参数与包络容差；`plan_operations(catalog)` 补默认参数；`model.usage` 规范化与 `synthetic`。
- `app.py`：首次尝试的计划一致性门禁；构建后按映射差异使用同一次修复预算并重检；
  `repair.stopReason` 区分 `completed`/`mapping_incomplete`；尝试记录带映射摘要。
- Schema：`sound-plan.v1.schema.json` 增映射新成员与 `model.usage` 兼容分支；
  `schemas/agent-project-history.v1.schema.json` 与真实序列化对齐。
- 类型与 UI：`sound-plan.ts` 同步；计划卡「未实现部分」新增共用输出路径条目（三语）。
- 测试：新增 `tests/sound-plan/test_mapping_verification.py`（26 项）与 `test_history_schema.py`（11 项）；
  `test_planning_pipeline.py` 增 5 项真实 HTTP/隔离构建/原生渲染回归；`scripts/browser-verify.mjs` 增
  `m3-04.apply-undo-redo`、`m3-04.save-reopen-plan`、`m3-04.partial-mapping-shown`。

### 验收读数

Python **1014 运行 / 1013 通过 / 1 跳过**（sound-plan 131、project-history 67、programming 25、
script-execution 19、agent-history 86、agent-provider 76、python-core 357、python-sdk 161、anae-api 92）；
`npm test` 856 通过；`npm run build` 通过；`git diff --check` 干净。
浏览器：`sound-planning` 10/10（1920×1080 与 1600×900 各一次）、`agent-draft` 13/13、`agent` 26/27
（失败项是本轮之前就存在的 `agent.thinking-toggle`，见 I-001，与 Tech Leader 本轮验收日志一致）。

未完成：真实模型与听评（无授权凭据）；动态控制仍 `unsupported`（I-016）；未启动 M3-05。
