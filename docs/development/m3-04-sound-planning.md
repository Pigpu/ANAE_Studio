# M3-04 · Sound Planning 交付报告

2026-12-14 · Programmer 自测通过，待 Tech Leader 独立验收

基线 `ab0d2e0`（分支 `feat/m3-01-model-provider`）。未切换分支、未提交、未推送、未合并
main，未触碰 5199 服务。返修编号从 M3-04a 起。

## 1. 一句话结论

Agent 现在会先形成一份**经宿主校验的声音设计计划**（声学目标、逻辑声层、时间行为、动态
控制与候选节点），再依据这份计划生成受限 SDK 操作、隔离构建候选工程，并由宿主逐层核对计划
与真实图结构的对应关系；计划与映射按运行存入既有 `.anae` 创作历史，Studio 思考面板可展开
回看并如实标注未实现部分。

## 2. 本轮实际完成的用户功能

- 在统一输入框里描述声音后，右侧思考面板出现 **「制定声音设计计划 → 校验声音设计计划 →
  构建 SoundGraph → 核对计划与候选工程」** 的真实阶段，只有真正发生过的阶段才点亮。
- 计划卡可展开/折叠，展示设计摘要、设计目标（带单位）、声层结构与每层职责/候选节点/映射
  结果、时间变化、动态参数与事件（未支持的标「待实现」并给原因）、硬约束与软目标、模型假设、
  未实现部分。展开不改变滚动位置，长计划在面板内滚动。
- 计划卡位于草稿卡之前，草稿卡保留 Python、工程差异、试听、应用、丢弃。
- 换一种材质（金属 → 木头）会得到**不同的模块、参数与图结构**，不是同一套结构换文案。
- 应用后计划标记为 `applied` 并记录真实工程修订；撤销仍然一步恢复。
- 重开工程可从历史恢复计划与映射，回看不调用模型、不重放操作、不改工程。

## 3. SoundPlan 契约与架构

- 契约：[docs/contracts/sound-plan.md](../contracts/sound-plan.md)，格式版本
  `schemaVersion: "1.0"`，代号 `anae-sound-plan/1`。
- Schema：[docs/contracts/sound-plan.v1.schema.json](../contracts/sound-plan.v1.schema.json)
  （Draft 2020-12，50 个 `$defs`，29 个顶层必填键）。
- 样例：[metal](../contracts/examples/sound-plan-metal.v1.json)、
  [engine](../contracts/examples/sound-plan-engine.v1.json)。两者都是宿主规范形态，由真实的
  `validate_plan → bind_host_identity → capability_support → apply_support_to_layers →
  map_plan_to_graph` 生成，测试断言「文件 == 重新计算的结果」。
- 架构决定：[ADR 0013](../adr/0013-sound-plan-driven-authoring.md)。
- 职责边界：
  - **工程文档**仍是工程内容唯一权威；**SoundGraph** 仍是可执行声音程序表示；
  - **SoundPlan** 只是绑定某个基础修订的一次提议，不参与渲染、不写入 `.soundgraph`；
  - 身份、时间、修订、运行与状态由宿主写（模型输出这些字段一律丢弃），
    格式版本 `schemaVersion` 与计划修订 `planRevision` 分开。
- 唯一 ID 与引用完整性、单位与范围、真实模块/版本/端口/参数、可自动化参数、锁、预算都在
  宿主侧校验后才允许进入构建；非法计划不会进入工程写入阶段。

## 4. 规划与 SDK 编程之间的真实数据流

```text
用户需求
 → 意图路由（既有，≤1 次模型调用，不新增字段依赖）
 → 规划：planning.build_plan_prompt（真实目录 + 紧凑工程视图 + 宿主能力声明）
 → planning.parse_plan_reply → soundplan.validate_plan（宿主）
 → soundplan.bind_host_identity + apply_support_to_layers（宿主写身份与能力）
 → plan.validated / plan.created（只有校验通过才发）
 → 生成：planning.build_generation_prompt（输入是**已校验计划** + 宿主投影的必备操作）
 → programming.validate_operations + soundplan.check_operation_conformance（宿主）
 → 隔离执行（AppContainer + Job Object，M3-03 路径不变）→ 宿主复核
 → soundplan.map_plan_to_graph（宿主按真实候选图核对）
 → plan.mapping / plan.partial → 草稿（试听/差异/应用）
```

关键点是**顺序**：规划调用与生成调用是两次真实请求，生成提示词里带的是已经通过校验的计划
与宿主投影出的必备操作清单。计划不是在同一段文本里先写后用的「说明」，也不是构建完成后补
写的解释。

计划到操作的投影 `soundplan.plan_operations(plan, catalog)` 同时承担预算证明：声层 8、
节点 40、连线 56、包络 24、包络点 32，投影后最多 121 条操作 < 128 条单批上限。

## 5. 模型调用次数、上下文与修复预算

| 阶段 | 上限 | 实际记录位置 |
| --- | --- | --- |
| 意图路由 | 1（既有） | 路由响应 `usage`/`latencyMs` |
| 规划 | **1（本轮唯一新增）** | `execution.planning.{calls,latencyMs,validationMs,usage,budget}` |
| 生成 | 1 | `execution.generation.calls` |
| 自动修复 | ≤1（生成与修复合计 ≤2） | `execution.repair.{budget,used,stopReason}` |

- 每次创建的模型调用合计 ≤ 4（路由 + 规划 + 生成 + 修复），`execution.modelCalls`
  是规划与生成的真实总数（不含路由）。
- 无隐藏重试：`planning_calls` 只在真正发起专用规划调用时自增；`candidatePlan` 复用路径
  校验通过时规划调用为 0，脚本化测试 `test_candidate_plan_from_the_caller_is_reused_without_a_model_call`
  与浏览器 `m3-04.one-planning-call-per-creation`（HTTP 侧 `test_one_planning_call_per_creation`）
  都断言了真实请求条数。
- 上下文：规划提示词只带紧凑工程视图（层、节点数、已有节点 id/模块、输出）与真实模块目录；
  不发送整份工程文档、不做重复文档注入、不引入 RAG。
- 预算耗尽、计划无效、能力不支持都不伪造成功；修复用完直接失败并保留诊断。

## 6. 声层 ↔ 节点 / 连线 / 参数映射方式

计划里每个逻辑声层声明 `nodes[]`（稳定 `nodeId` + 真实 `moduleId@version` + 参数 + 包络），
非专属的混音/总线/后处理放在 `sharedNodes[]` 并由声层 `sharedNodeIds` 引用。宿主据此：

1. `check_operation_conformance`：模型的操作批次是否真的建立了这些节点（id/模块/版本/参数
   值/包络）、这些连线（id 与两端节点/端口）、这个输出端点。
2. `map_plan_to_graph`：在**构建后的候选图**上核对——节点存在、模块版本一致、声明的参数与
   包络已落实、所有节点都在通往输出的音频路径上；逐层给出
   `implemented | partial | missing | unsupported` 与原因、`missingNodeIds`、
   `parameterTargets`（计划值 vs 实际值）、`outputPath`，并列出计划未声明的多余节点
   （`unmappedNodeIds`）。
3. 门禁分档：一个计划节点都没实现 → 视为无效批次，进入既有的一次修复预算；只实现一部分 →
   允许构建，由 `plan.mapping` + `plan.partial` 如实标注缺口；全部实现 → `implemented`。
   门禁只在**首次尝试**生效，修复轮由映射判定，避免「要求改 id 的修复」被自己的门禁卡死。

多个逻辑声层可以共享同一总线/后处理节点（`sharedNodes`），不强制一层对应一个工程 `layer`。

## 7. 实际支持与尚未支持的动态行为

宿主把能力写进计划的 `support` 块，模型不能抬高（`apply_support_to_layers`）：

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 节点与连线图 | wired | `node.add` / `connection.add`，Core 校验后落图 |
| 静态参数 | wired | `parameter.set`，目录范围内有限数值 |
| 参数包络（时间行为） | wired | **本轮新增** `envelope.set`，Core 早就支持，只是从未进白名单 |
| 定时触发事件 | wired | **本轮新增** `timeline.add`（`event-source` / gate 触发） |
| 工程内调制 | partial | `anae.lfo` → `gain.modulationIn`，速率与深度是静态参数 |
| 外部连续参数（RPM/Throttle/Speed/Weight…） | **unsupported** | 受限操作集没有公开参数绑定 |
| 外部事件（Step/碰撞） | **unsupported** | 只能使用工程内定时触发 |
| 状态与状态转换 | **unsupported** | SoundGraph 没有状态机，只存在于计划描述 |
| 确定性种子 | partial | 噪声种子由工程决定，计划只能描述期望的随机幅度 |

因此脚步（Material/Speed/Weight/Step）、引擎（RPM/Throttle/Load/怠速→加速）、天气
（WindSpeed/RainIntensity/状态）在本轮是**完整的设计表达能力 + 部分落图能力**：计划能写全，
UI 明确显示哪部分待实现，不声称已实现实时控制。真正的外部控制留给 M3-10 与 M6。

## 8. Studio UI 与交互变化

- 思考面板阶段：`context → plan → model → validation → repair → execution → mapping →
  building`；`model` 事件按 `payload.phase` 归到「计划」或「生成」，不重复卡片。
- 新增 `AgentSoundPlanCard.vue`：折叠行显示设计类型、摘要、声层数、时长或「持续运行」、逐层
  状态点；展开后按「设计摘要 → 设计目标 → 声层结构 → 时间变化 → 动态参数与事件 → 约束 →
  未实现部分」组织，声层可逐层展开，`max-height: min(52vh, 460px)` 内部滚动。
- 中英日三语 130 个 `agent.plan.*` 键；沿用 Liquid Glass 与既有主题 token，未硬编码颜色。
- 不重复显示提示词、不新增手动模式切换、未应用草稿的节点只作为文本显示（不伪装成画布内容）。
- 计划卡在草稿卡之前；`draft.created` 携带的 `plan`/`mapping` 优先于事件流里的副本。

## 9. 工程历史持久化与兼容性

- 计划写进既有 `.anae/history/<project-key>/project-history.v1.json` 的 **`plans` 加性数组**
  （格式 v1 不变），每条含 `plan`、`mapping`、`draftId`、`status`、`appliedRevision`、
  `createdAt`/`updatedAt`、`conversationId`。不新建全局历史系统。
- 每工程最多 24 条计划、单条 ≤ 64 KiB；整包仍受 2 MiB 上限保护，超限返回 413 并保留旧历史。
- 旧工程没有 `plans` 时正常打开、无计划卡；未知 `schemaVersion` 的计划降级为只读
  `unsupported-version`，不阻断工程、不允许应用。
- 回看不调用模型、不重放历史操作、不改工程；草稿记录只保留 `planId` 关联，避免同一份计划
  在文件里出现两次。
- 保留 M3-02f / M3-02g 已验收机制：同路径保存的可信 SHA 衔接、CAS 版本保护、旧窗口冲突拒绝、
  清空后迟到请求保护、首次保存与另存为、外部替换隔离、写入失败重试。`tests/project-history`
  67 项与浏览器 `m3-02.history-save` / `m3-02g.edit-save-relink` / `m3-02.save-as-history-sync`
  / `m3-02.reload-restore` 全部通过。
- `.soundgraph` 与默认资产导出不包含计划、对话、提示词或凭据。

## 10. 至少三份完整 SoundPlan 示例

1. **清脆金属碰撞**（oneshot，3 层）：
   [sound-plan-metal.v1.json](../contracts/examples/sound-plan-metal.v1.json) —
   `impact-transient`（`anae.noise-burst`）→ `metal-resonance`（两枚 `anae.modal-resonator`，
   315/787 Hz）→ `high-detail`（`anae.bandpass`，`frequency` 包络），共享 `anae.mixer` 总线与
   `anae.gain` 输出级；映射 3/3 implemented。
2. **随 RPM 变化的引擎**（procedural，3 层）：
   [sound-plan-engine.v1.json](../contracts/examples/sound-plan-engine.v1.json) —
   `power-base` / `mechanical` / `exhaust`，3 个控制量（rpm/throttle/load，含单位、范围、默认值、
   平滑、映射说明）全部 `support: "unsupported"`，`procedural` 给出 `continuous: true`、
   `previewSeconds: 5`、状态/转换/事件与确定性种子；映射 3/3 implemented，控制项如实标待实现。
3. **运行期真实计划**（本轮浏览器与 HTTP 套件产出的实际文档）：
   `work/m3-04/evidence/plan-metal-render.json`（`plan-053c42d265704f8c`，2 层，`status:
   applied`，`mapping.summary.implemented = 2/2`，`appliedRevision = 2`）。

另有两份在 `tests/fixtures/sound-plan-valid-{metal,engine}.json`（TypeScript 契约测试与 Schema
测试共用同一份文档）。

## 11. 对应工程与实际渲染结果

- 应用后的工程 = 计划声层对应的真实节点与连线（浏览器专项断言计划节点逐个出现在 Python 与
  工程差异里，且全部 `outputPath: true`）。
- 渲染：`work/m3-04/evidence/applied-project.wav`（48 kHz / mono / 1.2 s，
  数据 115200 字节）。峰值 3490（−19.45 dBFS）、整体 RMS 566.9、起始 50 ms RMS 829.7、
  末尾 50 ms RMS 24.8 → 有真实瞬态并衰减、未削波。
- 确定性：同一工程连续两次 `POST /render` 产出的 WAV SHA-256 完全一致
  （`8118b0e3af1fc3c0b73193582f09dda78a65a058a1b1b3756f2cbde3ebe2792a`）。
- 未应用草稿试听：`POST .../agent/drafts/{id}/preview` 返回 96 044 字节 WAV（浏览器专项断言
  RIFF 头与帧数），且不改变工程修订。
- 撤销/重做：应用后 `POST /undo` 修订继续前进且草稿节点从图中消失（`test_apply_writes_once_and_marks_the_plan_applied`）。

## 12. 用户可复现体验步骤

1. `npm run build`（Studio 构建产物）。
2. 启动独立服务（**不要用 5199**）：

   ```powershell
   $env:ANAE_NATIVE_LIBRARY = (Resolve-Path 'work\m2-5-native-engine\build\anae-native.dll').Path
   $env:ANAE_SESSIONS_DIR = (Resolve-Path 'work\m3-04\browser\sessions').Path
   $env:ANAE_AGENT_SETTINGS_FILE = (Join-Path (Resolve-Path 'work\m3-04\browser').Path 'agent-profiles.json')
   $env:ANAE_API_UI_DIR = (Resolve-Path 'apps\anae-editor\dist').Path
   .\.venv\Scripts\python.exe -B -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 25315
   ```

   浏览器打开 `http://127.0.0.1:25315/`。
3. 设置 → 添加模型配置：本地 OpenAI 兼容，地址填 `mock` 模式不可用时的任意真实端点；离线复现
   请改用 `node scripts/browser-verify.mjs --scenario sound-planning`（脚本自带确定性 Provider）。
4. 在输入框输入「帮我制作一声清脆的金属碰撞音效，具有明显的瞬态和逐渐衰减的金属共鸣。」回车。
5. 观察思考面板：制定计划 → 校验 → 生成 → 隔离执行 → 核对计划与候选工程 → 草稿。
6. 点开计划卡：设计摘要、声层（已实现徽标）、时间变化、约束；逐层展开看候选节点。
7. 试听草稿（不改变工程）→ 应用到工程 → 观察修订增加、计划状态变为已应用。
8. 再输入「制作一声低沉、短促的木头敲击声，衰减要快，不要金属的余振。」，对比两份计划的模块
   与结构确实不同。
9. 保存工程 → 关闭重开 → 计划与映射随历史恢复（只读回看，不重新调用模型）。

## 13. 实际测试命令、通过数、失败数与跳过数

| 命令 | 结果 |
| --- | --- |
| `npm run build`（`vue-tsc --noEmit && vite build`） | 通过，`✓ built in 426ms` |
| `npm test` | **856 通过 / 0 失败 / 0 跳过** |
| `python -B -m unittest discover -s tests/sound-plan` | **89 通过 / 0 失败** |
| …`tests/project-history` | **67 通过 / 0 失败** |
| …`tests/programming` | **25 通过 / 0 失败** |
| …`tests/script-execution` | **19 通过 / 0 失败** |
| …`tests/agent-provider` | **76 通过 / 0 失败** |
| …`tests/agent-history` | **86 运行 / 85 通过 / 1 跳过**（历史既有跳过项，非本轮） |
| …`tests/python-core` | **357 通过 / 0 失败** |
| …`tests/python-sdk` | **161 通过 / 0 失败** |
| …`tests/anae-api` | **92 通过 / 0 失败** |
| Python 合计 | **972 运行，971 通过，1 跳过** |
| `node scripts/browser-verify.mjs --scenario sound-planning` | **8/8 通过** |
| `node scripts/browser-verify.mjs --scenario agent-draft` | **13/13 通过**（M3-02/M3-03 回归） |
| `git diff --check` | 干净 |

浏览器环境：独立 `--sessions work/m3-04/browser/sessions`（与服务的 `ANAE_SESSIONS_DIR` 一致）、
独立 `ANAE_AGENT_SETTINGS_FILE`、独立端口 25315、独立 Chrome 实例、构建产物 `apps/anae-editor/dist`。
`agent-draft` 场景记录了 1 条 console 404 / 1 条 network 404：取消一个已经结束的草稿任务返回
404（既有行为，I-012 已登记），不影响该场景 13 项结论。

## 14. 真实模型与模拟模型验证情况

- **模拟 / 确定性 Provider**：本轮全部通过。它从提示词里的真实模块目录推导计划（模块选择取
  请求文本的哈希），再从已校验计划推导图操作，因此能证明：契约合法、计划真的驱动构建、映射
  与真实图一致、不同请求得到不同结构、预算按真实请求条数计数、失败路径不改工程。
- **真实模型**：**未运行**。本轮没有获得授权凭据，也没有使用任何用户私人 API Key。因此以下
  问题在本轮**没有答案**，不得用模拟结果替代：自然语言理解、声学规划合理性、声层设计质量、
  金属/木头等材质差异的听感区分、真实自主生成成功率、真实 token 成本与时延。
- 六层区分（沿用任务要求）：
  1. 计划数据是否合法 → 已证（89 项 Python 契约 + Schema 一致性 + 浏览器真实运行）。
  2. 计划是否符合用户需求 → **未证**（需真实模型 + 人评）。
  3. 工程是否真实落实计划 → 已证（宿主映射 + 浏览器断言 + 可复现 WAV）。
  4. 声音是否正常渲染 → 已证（真实 WAV、确定性 SHA、无削波、尾部衰减）。
  5. 声音是否符合听感目标 → **未证**（无监听环境与人评）。
  6. 模型是否具备自主设计能力 → **未证**。

## 15. 已知问题与 issue 编号

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| I-014 | P2 | Agent 节点缺省参数曾生成「能构建不能渲染」的草稿；已由宿主补齐默认值并如实上报 `defaultsApplied`。 |
| I-015 | P2 | 模拟 Provider 的结构化回答只证明流程，不证明模型设计能力（验收口径已写明）。 |
| I-016 | P3 | 外部连续参数、外部事件、状态机仍 `unsupported`，留给 M3-10 / M6。 |
| I-017 | P3 | 计划历史的配额与体积上限（24 条 / 64 KiB / 2 MiB）留给 M3-11 评估。 |
| I-018 | P3 | 计划卡不做画布定位，留给 M3-11。 |
| I-012 | P2 | 既有：取消已结束的草稿任务返回 404，浏览器场景记录 1 次。 |

本轮未发现 P0/P1 级缺陷遗留。已知取舍：修复轮不做计划一致性门禁，由映射判定（ADR 0013 §3）。

## 16. 后续阶段依赖

- **M3-05 多轮局部修改**：可在本轮的 `planRevision` 与映射结构上做「只改某层」的差量，需要
  给计划加 `parentPlanId` 与层级的修订语义。
- **M3-06 音频分析**：本轮的 `targets` 是设计目标，M3-06 才能把测量值与目标对照；那时可把
  「计划 vs 实测」写进 `mapping` 的兄弟字段。
- **M3-07 / M3-08 / M3-09**：依赖 06 的测量与 04 的结构化层，才能做语义评价与参数优化。
- **M3-10 Runtime Authoring**：需要把 `controls`/`events`/`states` 从 `unsupported` 变成真实
  绑定；届时 `support.features` 与 `capability_support` 是唯一要改的能力表。
- **M3-11 协同与版本**：计划历史已在 `.anae` 内按运行保存，可直接用于版本浏览；画布逐节点
  动画与计划卡定位留在这里。
- **M3-12 基准**：本轮的模型调用计数、`usage`、`latencyMs` 与失败原因已经按任务记录，可直接
  作为成本与成功率统计口径。
