# M2-R-11／12／13 设计简报（第二批次：事件、嵌套、子图内采样）

- 文档性质：只读分析 + 设计简报，**不改产品代码、测试、契约或其它 work 目录**。
- 工作副本：`D:\Intern\ANAE\sonic-kiln-starter\work\anae-batch2-20261206`（分支 `agent-real-model-validation`，HEAD `2a0de26`，基线快照 `work/batch2-20261206/baseline.json`；本机无 git 可执行文件）。
- 分析快照：2026-12-06 16:14:48 +08:00，补记 16:18:51（见 §0.1）。**注意**：本会话进行期间另一个并行任务（task-7，M1-06 普通节点事件执行；任务板上 task-8 M2-R-11 也已有候选实现与证据）仍在改 `packages/renderer-webaudio/src/index.ts`、`packages/soundgraph/{src/validation.ts,src/subgraph.ts}`、`apps/anae-editor/src/engine.ts`、`packages/contracts/src/query.ts`、`packages/sdk/src/{query,module-behaviors}.ts`、`tests/anae-editor/{event-connections,module-catalog,subgraph-ports}.test.ts`。本简报以下内容基于该快照；**行号会漂移，定位时优先用「函数名／测试名 + 行号」，并以附录 A 的指纹与 §0.1 的换算表核对**。
- 引用的任务卡与格式：
  - `docs/development/tasks/plan/m2-r-soundgraph.md:26-31`（本批任务表）、`:35-46`（本批任务与顺序）、`:302-315`（M2-R-11／12／13 原文）、`:262-300`（首批返修与复验）；
  - `docs/development/tasks/plan/m1-core.md:40-48`（M1-06）；
  - `docs/development/m2-r-subgraph-implementation.md:5-33`（现状差距、契约提案）、`:39-52`（A–L 验收矩阵）；
  - `docs/contracts/soundgraph.md`、`docs/contracts/core-sdk.md`、`docs/contracts/plugin-sdk.md`；`docs/adr/0004`、`0005`、`0007`；`docs/development/soundgraph-file.md`；
  - 首批证据：`docs/development/m2-r-first-batch-review.md`、`work/m1-06-repro/`、`work/m2-r-07-09/`、`work/m2-r-09/`、`work/m2-r-v4-default/`、`work/m2-r-05-subgraph/`。
- 依赖关系（任务卡原文）：M1-06 → M2-R-11 → M2-R-12 → M2-R-13（`m2-r-soundgraph.md:42`）。**本简报把 M1-06 交付的事件执行语义当作冻结输入**；若 M1-06 最终语义与 §1.1 不同，M2-R-11 的验收必须按冻结版重跑（见 §2.8）。

### 0.1 补记（16:18 快照）：M2-R-11 候选实现已并发落地

分析期间（16:15–16:17）另一并行任务已把 **M2-R-11 的展开层**落进工作树（未提交；任务板上 task-8 仍为 pending/blocked_by task-7）：

- `packages/soundgraph/src/subgraph.ts`（现 1102 行，sha256 前 16：`95f1eb114091103b`）：
  - 删除事件输入连线拒绝（原 `:857-859`），宿主连线重写循环现同时处理 audio/control/event（`:1000-1025`）；
  - timeline 指向 call 的重写：`:951-989`；新增 `subgraphTimelineEventId`（`:169-171`）：单目标保留原事件 id，多目标 `sge-…`；指向非 event 输入 → `UNSUPPORTED_CAPABILITY`；`parameter.set` 消息写 “until M2-R-12”；
  - `subgraphTimelineEventId` **未列入** `packages/soundgraph/src/index.ts` 的公开导出（`:4-16` 仍无它）——M2-R-11 若要被 SDK/第三方复用需评审是否导出，否则按内部辅助函数处理。
- `tests/anae-editor/subgraph-ports.test.ts`（`38998` 字节／sha256 前 16：`f3aa0c51b36fc1e3`）的 control 用例已改为断言 timeline 跨边界重写（`:662-669`）；尚未新增独立的 `subgraph-events.test.ts`。
- 目录侧同步：`module-catalog.test.ts` 已改为 27 模块、`module-behaviors.ts` 已加 `anae.event-source` 记录（`:807-829`）；但 `docs/development/module-catalog-matrix.md:35,116,507` 与 `work/m2-r-09/registry-enumeration.json` 仍写 26，属 task-7 收尾项。
- 候选证据：`work/batch2-20261206/evidence/m2r11/`（`render-input.json`、`analysis.json`、`render/results.json`、`cases/*.json`），工具 `work/batch2-20261206/tools/{fixtures-m2r11,build-m2r11-cases,analyze-m2r11}.mts`。已有 4 组平铺/封装 WAV：`external-to-internal`、`internal-to-external`、`subgraph-to-subgraph`、`timeline-across-boundary`，**全部 `byteIdentical: true`、`tracesMatch: true`、`allPassed: true`**（Chrome 158 离线 48 kHz 单声道，`renderPath: plan`）。
- 因此本简报 §2 的设计**大部分已实现**：§2.2 改为「已实现／剩余」对照，§2.6、§2.7 作为收尾验收清单。**§1.2–§1.4、§2、§3 中沿用 16:14 快照的 `subgraph.ts` 行号与现文件不一致**，按下面换算表使用（其余文件行号未变，以附录 A 指纹为准）：

| 16:14 旧行号 | 16:18 现行号 | 位置 |
| --- | --- | --- |
| `:195-231` | `:211-236` | `subgraphCallDefinition` |
| `:304-523` | `:313-531` | `validateSubgraphDefinition`/`checkDefinition` |
| `:339-341` | `:347-350` | 嵌套拒绝 |
| `:353-421` / `:409-419` | `:362-430` / `:418-428` | 07a 单源占用 / 可选音频检查 |
| `:475-491` | `:475-491` | 定义内连线校验 |
| `:531-638` / `:640-748` | `:545-638` / `:664-748` | 公开参数 / 自动化映射 |
| `:766-1062` | `:775-1102` | `expandSubgraphs` |
| `:773-818` | `:782-827` | 定义目录 / 未知调用 |
| `:797-803` | `:806-813` | 定义内采样拒绝 |
| `:857-859` | 已删除（改用 `:1000-1025` 重写） | 事件输入拒绝（M2-R-11 已做） |
| `:862-873` | `:868-879` | 必选输入检查 |
| `:875-882` | 已替换（`:951-989`） | timeline 拒绝（M2-R-11 已做） |
| `:893-894` / `:910` | `:891` / `:907` | `expandedOrigins` |
| `:961-986` | `:1000-1025` | 宿主连线重写 |
| `:988-996` | `:993-1001` | `mappedOutput` |
| `:998-1051` | `:1037-1090` | 07b mixer 检查 |
| `:124-162` | `:124-171` | 稳定 ID（新增 timeline 事件 id 辅助） |
| `:142-162` | `:151-171` | `subgraphConnectionId`/`subgraphInputConnectionId` |

---

## 1. 现状、可复用基线与差距

### 1.1 第二批前置：M1-06 会话内已落地的执行基座（开工前必须冻结）

截至本快照，M1-06 已在工作树实现（task-7 仍在收尾，未提交）。M2-R-11 的可执行前提是下面这张表；这不是新设计，而是**必须连同 M1-06 一起复验的输入**。

| 语义项 | 会话内实现（文件:行） | 证据 | 对 M2-R-11 的意义 |
| --- | --- | --- | --- |
| 可注册的确定性事件生产者 | `anae.event-source@0.1.0` 已进产品注册表：参数 `atSeconds`(0–30, 默认 0.1)、`intervalSeconds`(0–10, 默认 0)、`count`(1–16, 默认 1)，输出 `eventOut: event`（`apps/anae-editor/src/engine.ts:90-94`） | `tests/anae-editor/event-connections.test.ts`（12 项，见下） | 子图定义内部可以用它做「内部事件生产者」；跨边界后事件源仍是普通模块节点，不需要子图专用生产端口 |
| 事件信号编译 | `EventSignal { kind:"event"; events:{timeSeconds, sequence}[] }`（`packages/renderer-webaudio/src/index.ts:59-67`），`compileNode` 分支 `:355-380`；事件信号不得接音频输出（`:1321-1324`） | 同上 | 展开后的内部生产者仍是普通节点，`buildExecutionPlan`/plan 顺序自动覆盖（`neededNodeIds` 沿全部连线回溯 `index.ts:709-719` 会包含事件生产者，`compileOutputInOrder:727-752` 会按计划顺序编译它） |
| Gate 合并调度 | Gate 同时消费 **timeline trigger** 与 **事件连线**；排序键 `(timeSeconds, rank, order)`：timeline `rank=0, order=timeline 内序号`；连线事件 `rank=1, order=connectionIndex*1_000_000+sequence`，后者决定状态（`index.ts:600-655`，注释 `:607-611`） | `event-connections.test.ts` 的 “same-instant ordering is deterministic: timeline first, then connection order” | **平铺与子图事件轨迹必须逐项相同**，比较的正是这个 `GateSignal.events` 编译结果 |
| 时长与结束 | `signalEndInfo` 事件分支取最后一个事件时间（`index.ts:848-850`）；Gate 结束分析在 `:897-920` | “duration analysis uses the same event semantics for timeline and connections” | 事件跨子图后时长分析不应新增分支 |
| 校验 | 事件连线合法（同类端口 + 单来源，`packages/soundgraph/src/validation.ts:105-150`）；timeline `trigger` 必须指向 event 输入（`:158-190`）；**事件负载**（`payload`/`data` 字段）被 `UNSUPPORTED_CAPABILITY` 拒绝（`:178-184`） | `event-connections.test.ts` “event connections validate, and unsupported payloads are located” | 子图事件端口无需新增校验收紧；负载仍不做 |
| 能力查询 | `ExecutionCapabilities.nodeEvents = { status:"supported", diagnostic, eventData:{status:"unsupported"} }`（`packages/contracts/src/query.ts:243-262`；`packages/sdk/src/query.ts:484-501`） | `event-connections.test.ts` “the capability query documents node events and unsupported payload data” | M2-R-11 需在此基础上补「子图边界」状态（§5 C-2），这是契约变更 |
| 产品注册表模块数 | `baseDefinitions` 24 项 + 3 个随附波形插件 = **27**（`engine.ts:21-95`，事件源在 `:90`）；目录/行为记录/对账测试已随 M1-06 改为 27（`module-catalog.test.ts:49,55,85-89,117,513`；`module-behaviors.ts:807-829`） | `tests/anae-editor/module-catalog.test.ts` 27 项断言 | 目录对账 26→27 已基本同步；`docs/development/module-catalog-matrix.md:35,116,507` 仍写 26，需 task-7 收尾更新（§6 R6） |
| 平铺参考与 WAV | 平铺事件图、时间线基线、事件轨迹与真实 WAV：`work/batch2-20261206/evidence/m1-06/`（`event-evidence.json`、`render-input.json`、`wav-analysis.json`、`render/*.wav`），工具 `work/batch2-20261206/tools/{build-m1-06-cases,fixtures-m1-06,probe-m1-06-events,analyze-m1-06}.mts` | 同上 | **M2-R-11 直接复用这套平铺参考与 WAV 分析装置**，只需补子图封装版本 |

`event-connections.test.ts` 现有 12 项用例（快照 16:10，行号会变，以用例名为准）：产品注册表暴露事件源与 gate 事件端口；事件连线校验与负载诊断；执行计划保留事件节点且按依赖排序；事件驱动 gate 与时间线基线轨迹相同（两条渲染路径）；同刻顺序 deterministic；重复事件源重复触发；一个源扇出多个 gate；未接事件输入保持关门且可执行；错误事件源/越界时间诊断；preview 与离线编译同一轨迹且重播确定；时长分析同一语义；能力查询文档化。**M1-06 冻结时应把该文件的 12 项全部标为回归基线**。

### 1.2 首批 07／08／09 可直接复用的能力（不要重写）

| 能力 | 实现与用例 | 11／12／13 复用方式 |
| --- | --- | --- |
| 统一端口模型（Audio/Control/Event，0..n 输入输出，稳定 ID、显式 targets/source、required/optional、channel policy） | `packages/soundgraph/src/subgraph.ts:35-92`（类型）、`:313-531`（定义校验，含 07a 单源占用 `:362-430`、可选音频输入能力检查 `:418-428`） | 11 只处理 event 端口；12 把同一模型逐层套用；13 的采样槽可以理解为「定义内部资源端口」，但不进端口模型 |
| 调用节点合成模块描述（外部端口 + 公开参数） | `subgraph.ts:211-236`（`subgraphCallDefinition(s)`） | 宿主图校验已把 call 当普通模块；12 用它给嵌套 call 做内部校验 |
| 展开（外部连线 → 内部端点；call 输出 → 内部 source；输入扇出） | `subgraph.ts:775-1102`；节点/连线稳定 ID `:124-171`；宿主连线重写 `:1000-1025`；输出重映射 `:993-1001` | **11 的事件输入/事件输出重写就是复用 `:1000-1025` 的同一循环**（它已按 `definition.inputs[].targets` / `outputs[].source` 工作，与 kind 无关）；12 变成多趟/递归 |
| 展开的严格/宽松模式 | `ExpandSubgraphOptions.requireInputsConnected`（`subgraph.ts:102-111`、`:868-879`、`:1037-1090`）；读取路径宽松（`apps/anae-editor/src/subgraph-project.ts:696-708`），渲染/试听/时长严格（`apps/anae-editor/src/engine.ts:146-148`、`:176-184`） | 13 的「素材未绑定」诊断应挂在同一严格展开入口（新增 option，见 §4.4） |
| 公开参数映射（直接/线性，实例值 + 宿主自动化） | `subgraph.ts:545-638`（`mapSubgraphParameters`/`applyMappings`）、`:664-748`（`mapSubgraphPublicEnvelopes`/`applyPublicEnvelopes`）；查询 `packages/sdk/src/query.ts:220-247` | 12 跨层时沿同一函数逐层调用；顺序仍是「定义默认值 → 实例公开值 → 实例自动化 → 控制调制」 |
| 控制输入/输出跨边界 | 展开后即普通 control 连线（`subgraph-ports.test.ts` 的 control 用例 `:602-647`）；查询 `sdk/src/query.ts:127-218`（`targetRoutes`、`sourceThrough`） | 12 的 control 只需递归展开，不需要新语义；来源反查从 `GraphQuerySubgraphRoute` 升级为带 `instancePath` |
| 07b 可达 mixer 来源检查 | `subgraph.ts:1037-1090` | 12 保持：错误消息里的 `origin.call.node.id` 需扩展到完整实例路径 |
| 保存格式 v4 + 定义目录 | `apps/anae-editor/src/formal-project.ts:8-183`；`App.vue` 的 v4 打开/另存（`:2266-2298`、`:2706-2796`）；试候选 v3（`subgraph-project.ts:11-33`、`:613-718`） | 12 只需保证定义闭包写全；13 决定内容放定义还是工程（§4.2） |
| 素材内容身份与绑定（05f） | `apps/anae-editor/src/samples.ts:8-60`（`SampleAsset`/`SampleBinding`、`assetId`=SHA-256、`findSample`/`findSampleByAssetId`/`resolveSample`）、`:200-274`（`loadProjectAssets` 按内容去重、同内容多声明 ID 全部解析并 `remapped`）、`:140-166`（导入即去重） | 13 原样复用；**不要**另做一套素材表 |
| v4 素材往返 | `App.vue:2706-2796`（打开时解码、把 `sampleId` 换成会话 handle、`openTrialEngine(..., bindings)`）、`:2266-2298`（保存按绑定收集 assets） | 13 把同一逻辑推广到定义内部采样；同时修 §6 R9 的漏传绑定缺陷 |
| 每个运行独立重建状态 | `renderer-webaudio/src/index.ts:1336-1361`（`scheduleSignal` 每次新建节点/buffer source）、`:1363-1445`（preview 会话与 generation 保护）、`:1447-1494`（render） | 13 的「两实例独立播放/停止/复播」由渲染每次重建保证；需要新增样本 transport 语义（§4.5） |
| 查询/目录/证据装置 | `sdk/src/query.ts`（结构与控制/公开参数查询）、`module-catalog.ts`、`sdk/src/module-behaviors.ts`；`work/m2-r-09/scripts/{enumerate-registry,check-measured-cases}.mjs`；`work/m2-r-07-09/tools/{browser,harness,render,wav,validate}.mjs` | 12 的来源反查挂在 query 上；13 的素材/迁移证据复用 render/wav 装置并扩展（§8） |

### 1.3 逐卡差距（以本快照代码为准）

**M2-R-11（事件跨子图边界）**

> 截稿前并行任务已落下候选实现（§0.1）：下表左列标「候选」的项已在工作树中可运行，右列是 **task-8 收尾仍缺** 的项。

| 已具备（候选实现或 M1-06 基座） | 收尾仍缺（证据：文件:行） |
| --- | --- |
| 事件连线图校验通过、执行计划保留；平铺事件生产者→Gate 可执行（M1-06，§1.1） | 独立的事件边界测试文件（目前只有 `subgraph-ports.test.ts:662-669` 一个 timeline 跨边界断言）：缺同刻/重复/停播重播/未接/required/错类型的专门用例 |
| 候选：事件输入连线已可展开（原 `subgraph.ts:857-859` 拒绝已删，宿主连线重写 `:1000-1025` 同时处理 audio/control/event） | `required: true` 的事件输入来源判定（D11-3）未实现：严格展开仍只看连线来源（`subgraph.ts:868-879`），timeline-only 的必选事件输入会被误拒 |
| 候选：timeline 指向 call 的 event 输入已重写（`subgraph.ts:951-989`；`subgraphTimelineEventId` `:169-171`；单目标保留原 id） | 事件边界能力声明缺失：`executionCapabilities()` 只有 `timelineEvents`、`nodeEvents`，没有子图边界项（`sdk/src/query.ts:484-501`、`contracts/src/query.ts:243-262`） |
| 候选：4 组平铺/封装 WAV 与轨迹（`evidence/m2r11/analysis.json`，全部 byte-identical、tracesMatch） | 事件来源/轨迹的公共查询（查询层无 event route；`GraphQuery` 只有 control 路由 `contracts/src/query.ts:187-235`） |
| v4 原样保存调用图与定义、timeline 随 graph 保存（`formal-project.ts:112-183`） | v4 保存重开的 M2-R-11 用例（候选 4 组是内存图渲染，未见“另存 v4→新读取器展开→WAV 一致”的证据）；`subgraphTimelineEventId` 未公开导出（`soundgraph/src/index.ts:4-16`） |

**M2-R-12（嵌套子图与版本依赖）**

| 已实现 | 缺失 |
| --- | --- |
| 精确 `id@version` 定义键、目录内重复定义拒绝、未知调用/版本诊断（`subgraph.ts:173-175`、`:782-827`；`subgraph-project.ts:640-654` 定义重复拒绝） | 定义内部出现子图调用直接拒绝：`subgraph.ts:347-350`（`Nested subgraphs are outside this prototype.`）——展开只做一层；`subgraph-project.ts:534-564` 的模块校验只查基础定义，嵌套调用无法解析 |
| 单层展开 ID/连接 ID 稳定可复现（`subgraph.ts:151-171`） | 没有实例路径（目前只有宿主 call id）；展开来源表只在函数内部：`expandedOrigins`（`subgraph.ts:891`、`:907`），未导出、不能反查；诊断只在 07b mixer 用到它 |
| 宿主连线/时间线/公开参数/控制/事件跨一层边界 | 跨多层合成无实现；嵌套时 `checkDefinition` 的模块目录不包含子图调用定义，公开参数不能指向嵌套 call 的公开参数 |
| 保存时只写「直接用到」的定义（`subgraph-project.ts:620-629`；`App.vue:2282-2291` 传 `trialDefinitions`） | 保存不计算传递闭包：嵌套定义会漏写，重开 `UNKNOWN_MODULE`；导入定义时也不收集闭包（`App.vue:2420-2480`） |
| —— | 没有深度/实例数/节点数限制，没有递归/循环诊断（依赖图循环在单层下不会被发现）；没有端口升级兼容检查函数 |

**M2-R-13（子图内部采样与迁移）**

| 已实现 | 缺失 |
| --- | --- |
| 顶层采样完整闭环：内容身份、v4 assets/sampleBindings、05f 同内容多 ID、冷/热会话（`samples.ts`；`App.vue:2706-2796`；`formal-project.ts:153-166`） | 定义内 `anae.sample-player` 被展开、v3 迁移、v4 读取三处拒绝：`subgraph.ts:806-813`、`formal-project.ts:43-54`、`subgraph-project.ts:288-296`（author 导入限制在 `subgraph-author.ts:186,288-290`） |
| 渲染器按 node id 解析样本：`resolveSample(handle, nodeId)`（`renderer-webaudio/src/index.ts:194`），`compileNode` sample 分支 `:571-583`；时长 `:896`；`buildSignal` sample 分支 `:1248-1264` | 定义不能持久化资源绑定；展开时没有把 `assetId` 映射到会话 handle 的入口；`sampleId` 是会话句柄（不可持久化） |
| engine 的 `sampleResolver` 只按**顶层**节点 id 命中绑定（`engine.ts:257-264`），展开后节点 id 不在 map 内 | 展开节点（`sg-…`）没有素材绑定，渲染必报 `Sample N is missing from this session` |
| 两实例运行状态天然隔离（每次渲染/试听重建节点，§1.2 最后一行） | `anae.sample-player@0.1.0` 只有 `sampleId` 参数（`engine.ts:82`），无 loop/start/stop；`SampleSignal` 只有 `handle/sample`（`renderer:76-80`），`buildSignal` 不调度 loop 与停止；“两个实例独立触发、播放、循环、停止及复播”（任务卡 `m2-r-soundgraph.md:315` / 矩阵 H、I）无法验收 |
| v4/v1/v2/v3 迁移基线完整（`formal-project.test.ts` 7 项；ADR 0005） | 含内部采样的工程格式（保留 v4 还是升 v5）没有实测对照；旧读取器对新定义/新字段的行为未记录到 M2-R-13 的判据里 |

### 1.4 关键代码接缝速查（本快照）

| 位置 | 作用 | 11/12/13 |
| --- | --- | --- |
| `packages/soundgraph/src/subgraph.ts:775-1102` `expandSubgraphs` | 唯一展开入口 | 11/12/13 主战场 |
| `subgraph.ts:951-989` timeline 重写 + `:1000-1025` 宿主连线重写（含 event） | M2-R-11 候选实现（原 `:857-859`、`:875-882` 两处拒绝已删） | 11 收尾（D11-3、能力声明、证据）；12 递归化 |
| `subgraph.ts:1037-1090` 可达 mixer 检查 | 严格模式执行准备诊断 | 12 错误需带实例路径；13 严格模式需并查素材绑定 |
| `subgraph.ts:320-531` `checkDefinition` | 定义结构与端口校验 | 12 递归化；13 加 samples 校验 |
| `subgraph.ts:347-350` | 嵌套拒绝 | 12 移除（0.2.0+ 定义） |
| `subgraph.ts:806-813` | 定义内采样拒绝 | 13 改为「按绑定解析或定位诊断」 |
| `packages/soundgraph/src/index.ts:4-16` | 公开导出面 | 12 新增带来源的展开 API；13 新增资源解析 option 类型 |
| `packages/renderer-webaudio/src/index.ts:344-707` `compileNode` | 节点编译；事件分支 `:355-380`、sample 分支 `:571-583`、gate 分支 `:600-655` | 11 零改动（复用 M1-06）；13b 改 sample 分支 |
| `renderer:709-762` `neededNodeIds`/`compileOutputInOrder`/`compileOutput` | 计划顺序准备节点 | 11/12 无需改；12 需注意展开后的 plan 顺序正确（validation 拓扑含事件边） |
| `renderer:938-1001` 时长分析 | 事件/采样/loop 结束时点 | 13b loop 的 `continuous` 语义 |
| `renderer:1248-1335` `buildSignal` | 音频图构建 | 13b 样本 start/stop/loop |
| `packages/contracts/src/index.ts:79-91` | `TimelineEvent`、`SoundGraph` | 11 不改格式；12/13 不改 SoundGraph |
| `contracts/src/query.ts:243-262` | `ExecutionCapabilities.nodeEvents`（M1-06 候选） | 11 加子图边界项 |
| `packages/sdk/src/query.ts:84-322` `createGraphQuery` | 结构/控制/公开参数查询 | 12 加来源反查（候选加性字段） |
| `packages/anae-core/src/index.ts:9-17,129-139,246-256` | timeline 事件事务（增删、节点删除级联） | 11/12 均不新增操作；timeline 重写只发生在展开派生图 |
| `apps/anae-editor/src/engine.ts:146-148,176-184,186-250` | 展开 → 计划 → 渲染器（preview/render/duration 共用） | 11 验证入口；13 素材解析插在这里 |
| `apps/anae-editor/src/samples.ts:200-274` `loadProjectAssets` | 素材解码/内容校验/多 ID | 13 复用 |
| `apps/anae-editor/src/App.vue:2438,2464` | 导入子图后重建引擎**未传当前采样绑定**（M2-R-10 已复现缺陷） | 13 必须顺带修（§6 R9） |
| `apps/anae-editor/src/formal-project.ts:112-183`、`subgraph-project.ts:673-718` | v4/v3 读取器（读入即展开） | 12 闭包校验；13 版本判据 |
| `apps/anae-editor/src/App.vue:2266-2298` | v4 另存（只收集顶层绑定） | 13 内部素材保存入口 |

---

## 2. M2-R-11 设计：子图事件输入输出

### 2.1 冻结语义（与 M1-06 一致，不在子图层另立一套）

| 项 | 规则 |
| --- | --- |
| 事件类别 | 首个切片只有离散 trigger；动作由**目标事件端口**决定（`gate.open`/`gate.close`）；事件不携带动作与负载 |
| 时间戳 | 相对实例/渲染起点（t=0）的秒数，有限且 ≥0；生产者的 `atSeconds` 范围由模块定义约束（0–30，`engine.ts:91`） |
| 同刻顺序 | 全局合并键 `(timeSeconds, rank, order)`：timeline 事件 `rank=0`（数组顺序）；连线事件 `rank=1`（来源连接项目顺序，再按源内 sequence）；后者生效（M1-06 已实现，`renderer:607-650`） |
| 事件 id | 作者图 timeline 的 `id` 在展开后尽量保留；一次展开产生多个内部事件时用确定性派生 id（§2.2） |
| 重复触发 | 每个事件实例都生效；同状态重复 open/close 幂等（`setValueAtTime` 覆盖） |
| 未连接 | 事件输入未连接 = 不动作、不报错（默认 optional）；事件输出未连接 = 生产者无副作用 |
| 停播/重播 | 每次渲染/试听从 t=0 重建事件数组与节点；stop 释放节点，重播不残留（`renderer:1336-1445` 已保证，验收时补事件图用例） |
| 兼容 | 只有 timeline 的旧图行为不变；同一 gate 同时有 timeline 与事件连线时按上表合并 |

**待评审的补充语义（D11-3）**：若定义把某个**事件输入**声明 `required: true`，执行准备要求它「恰有一个事件连线来源，或至少一条指向它的 timeline trigger」，二选一即可；否则 `INVALID_GRAPH` 点名调用、端口与实例路径。默认（不写 `required`）保持 optional，与 07 的默认规则一致（`subgraph.ts:119-122`）。这一条不实现的话，`required` 对事件端口含义不明确。

### 2.2 最小改动面（按文件）

| 文件/函数 | 状态／改动 | 是否必须 |
| --- | --- | --- |
| `packages/soundgraph/src/subgraph.ts` `expandSubgraphs` | **候选已实现**：事件输入拒绝删除、宿主连线重写（`:1000-1025`）、timeline 重写（`:951-989`）。**剩余**：① 严格模式 required 事件输入来源判定（D11-3，现仅查连线 `:868-879`）；② 指向 call 非 event 端口的 timeline 已报 `UNSUPPORTED_CAPABILITY`（`:975-980`），契约需确认错误码；③ `parameter.set` 指向 call 的消息写 “until M2-R-12”（`:965-969`），与任务卡 M2-R-11 范围不一致，评审时统一；④ 若要把派生事件 id 暴露给查询/第三方，需把 `subgraphTimelineEventId` 加入 `soundgraph/src/index.ts` 导出（候选：不导出，按内部细节）。 | 是（收尾） |
| `packages/soundgraph/src/subgraph.ts` 时间线重写 | **候选已实现**：`subgraphTimelineEventId`（`:169-171`）＝`sge-<call>-<event>-<hash>`；1 目标保留原 id、N 目标逐 target 派生；按原数组顺序 push（`:957-989`）。本设计的伪代码与候选一致，保留为维护说明。 | 是（已做） |
| `packages/soundgraph/src/validation.ts` | **无需改**：同类端口、单来源、timeline 指向 event 端口、负载拒绝均已覆盖（`:105-150`、`:158-190`）。作者图校验之所以能看到 call 的 event 端口，是因为 engine 把 `subgraphCallDefinitions` 并入 Core 定义（`engine.ts:142-148`、`:269-276` 区域）。 | 否 |
| `packages/renderer-webaudio/src/index.ts` | **不需要新增分支**：重写后的 timeline 事件 target 是内部 gate 的 node id，Gate 编译 `:613-622` 直接命中；内部生产者 → 外部 gate 的连线在展开后是普通事件连线，M1-06 的 `:623-643` 已处理。M2-R-11 只需补测试证明「展开后与平铺的 GateSignal.events 完全相同」。 | 否（依赖 M1-06 已落地） |
| `packages/contracts/src/query.ts` + `packages/sdk/src/query.ts` | 在 M1-06 的 `nodeEvents` 旁补子图边界能力（候选加性字段，§5 C-2）：如 `subgraphEventBoundary: { status: "supported"; timelineToCallInput: "supported"; eventToCallInput: "supported"; callOutputToExternal: "supported"; hostExternalInjection: "unsupported"; diagnostic }`。 | 是（验收要求“后端只能声明真正执行并验证的事件行为”） |
| `docs/contracts/soundgraph.md` | 更新 `:58` 的“节点间事件传播留到后续”一段，写清事件边界、同刻顺序、未连接、负载不支持；`docs/contracts/plugin-sdk.md:27` 的 gate `limited（事件连线未执行）` 状态需要随 M1-06/11 更新。 | 是（M1-06 与 11 共同交付） |
| `apps/anae-editor/src/engine.ts` / `App.vue` | 无代码改动（trial 入口的展开/渲染路径已存在，`engine.ts:146-148`、`:186-250`）。事件工程可通过 trial 入口打开与渲染；timeline 编辑 UI 对 call 事件端口的支持归 M2-R-10。 | 否 |
| 保存/读取 | 无格式变更：timeline 仍保存在作者图（`graph.timeline`），v4 原样保存（`formal-project.ts:112-183` 克隆 graph）；展开只在执行准备/读取派生图时发生。 | 否 |

> **不做**：`RenderRequest` 增加宿主事件输入（真正实时外部事件注入）。本卡“外部事件”采用 **作者图 timeline trigger 指向 call 的事件输入**（离线/试听都确定、可保存、无需契约扩张）。宿主级实时注入需要新的契约与 ADR，列入 §5 的“明确不做/仅能力声明 unsupported”，避免本卡范围失控。

### 2.3 事件数据流

```text
(A) 外部事件 → 子图内部 Gate
作者图:  timeline: trigger{ id:"open", t:0.1, target:{nodeId:"call", portId:"open"} }
定义:    gate.open ← 外部输入 open.targets
展开:    timeline: trigger{ id:"open", t:0.1, target:{nodeId:"sg-call-gate-<hash>", portId:"open"} }
编译:    gate 分支 filter timeline(target.nodeId === expandedGate)  → events [{0.1, open:true}]
构建:    gate.gain.setValueAtTime(0@0) + setValueAtTime(1@0.1) + … → WAV

(B) 子图内部事件生产者 → 外部消费者
定义:    producer(sg-…).eventOut → gate(内部).open ；gate.audioOut → 定义输出 audioOut
         producer.eventOut → 定义输出 eventOutOpen
宿主:    call.audioOut → hostGate.audioIn ；call.eventOutOpen → hostGate.open
展开:    producer(sg-call-p-…).eventOut → sg-call-gate-….open（定义内连接，:927-937）
         producer(sg-call-p-…).eventOut → hostGate.open（宿主连线重写 :1000-1008，mappedOutput 来自 outputs 映射 :940-948）
编译:    既是普通事件连线，M1-06 gate 合并逻辑直接工作
对照:    与“同一 producer/gate 平铺图”的 GateSignal.events 逐项相同（含同刻顺序）
```

### 2.4 平铺 vs 子图对照图构造（E1–E11；候选夹具已落在 `tools/fixtures-m2r11.mts`）

- **候选实现位置**：`work/batch2-20261206/tools/fixtures-m2r11.mts`（`gateSubgraph`/`emitterSubgraph`/…，与 `tools/build-m2r11-cases.mts`、`analyze-m2r11.mts` 共用），不是 `tests/fixtures/plan-render/harness.ts`；建议收尾时把「平铺/封装成对构造 + 轨迹断言」下沉到 `tests/` 内，`tools/` 只做证据生成。
- 已覆盖的成对渲染：`external-to-internal`（E1）、`internal-to-external`（E2）、`subgraph-to-subgraph`（跨子图）、`timeline-across-boundary`（E1 的 timeline 变体）；证据 `evidence/m2r11/analysis.json`，全部 byte-identical、tracesMatch（§0.1）。
- **仍缺**：E3（同刻合并）、E4（输入扇出）、E5（重复/停播重播）、E6（未接/可选）、E7（required 事件输入，依赖 D11-3）、E9（timeline 指向 call 音频输入的错误码需与候选 `:975-980` 对齐）、E10（v4 保存重开）、E11（两实例隔离）。这些是 task-8 的收尾测试清单。

| 编号 | 场景 | 平铺参考 | 封装图 | 断言 |
| --- | --- | --- | --- | --- |
| E1 ✅ | 外部事件开内部 gate（单目标） | `osc→gate`，timeline open@0.1/close@0.7 指向 gate | 定义 `gateSub`（输入 audioIn→gate.audioIn、open→gate.open、close→gate.close；输出 audioOut←gate.audioOut）；宿主 osc→call.audioIn、call.audioOut→output，timeline 指向 call.open/close | 展开后 `GateSignal.events` 完全相等；WAV 逐字节一致（Chrome）；时长 0.7 |
| E2 ✅ | 内部生产者 → 外部消费者 | producer1@0.1→gate.open、producer2@0.7→gate.close、osc→gate | 定义 `emitSub`：内部 producer1/2 + gate + 输出 eventOutOpen/eventOutClose/audioOut；宿主 call.audioOut→hostGate.audioIn、call.eventOutOpen→hostGate.open、call.eventOutClose→hostGate.close | 两个 gate 各自的 events 相等；WAV 一致 |
| E3 | 双向同时（外部开内部 + 内部驱动外部） + 同刻 | 平铺图同时含 timeline 与连线事件 | 两个子图实例：实例 A 接收 timeline；实例 B 输出事件驱动外部 gate；同刻 t=0.2 各一条 open/close | 合并键顺序逐项相同；后到者生效 |
| E4 | 扇出 | 一个事件源 → 两个 gate.open | 定义输入 open.targets 指向内部两个 gate.open；宿主一条 timeline 事件 → call.open | 展开产生 2 条内部 timeline（首个保留原 id；确定顺序 = targets 数组顺序）；派生 id 走 `subgraphTimelineEventId`；两个 gate 轨迹与平铺扇出相同 |
| E5 | 重复/停播重播 | producer count=3 interval=0.1 | 同左（定义内部） | 渲染两次 WAV 一致；preview start→stop→start 的轨迹与离线一致（M1-06 用例模式 `event-connections.test.ts` “preview and offline… replay is deterministic”） |
| E6 | 未连接 / 可选 | timeline 指向可选事件输入但无来源 | call 的 event 输入留空 | 展开成功、执行成功、不动作；`requireInputsConnected:false` 打开也成功 |
| E7 | required 事件输入 | —— | 定义 `required:true` 的事件输入无来源 | 执行准备 `INVALID_GRAPH` 点名 call/端口/实例路径；有 timeline 或连线来源则通过（D11-3） |
| E8 | 错类型/重复来源 | event→audio、audio→event、两源接同一 event 输入 | 同左在宿主/定义两侧 | 作者图校验定位；定义校验定位（`subgraph.ts:475-491`） |
| E9 | timeline 指向 call 的音频输出 | —— | timeline target= call.audioOut | 展开 `UNSUPPORTED_CAPABILITY` 定位事件 id 与端口（候选 `:975-980`；错误码评审后可改 `INVALID_GRAPH`，需同步失败样例） |
| E10 | v4 保存重开 | —— | E1/E2 工程另存 v4 后重开 | 重开后展开图/轨迹与保存前相同，WAV 逐字节一致；原文件哈希不变 |
| E11 | 两实例隔离 | 同一定义两个 call，一个接 timeline 一个不接 | 两个 call | 只有接线的实例动作；未操作实例的轨迹为空（对应矩阵 I） |

### 2.5 事件轨迹与 WAV 证据做法

1. **Node 级编译轨迹（快、可进 CI）**：复用 `work/m1-06-repro/probe.mjs` 的假 `OfflineAudioContext` 捕获法（捕获 `createGain().gain.setValueAtTime` 参数），或复用 `work/batch2-20261206/tools/probe-m1-06-events.mts` 的结构；对 E1–E11 调 `expandSubgraphs` → `buildExecutionPlan` → `createPlanWebAudioRenderer(...).render`，断言 gate gain 调度数组与平铺完全相等，并断言 `analyzePlanDuration` 与 `analyzePlanExportDuration` 与平铺一致。**候选已产出**：`work/batch2-20261206/evidence/m2r11/analysis.json`（`traces[]` 含 `flatTrace/wrappedTrace/tracesMatch/expansionStable`，4 组 tracesMatch=true、expansionDeterministic=true）。收尾需补 E3–E11 的用例与 `expandedEventIds`（派生 id）断言。
2. **真实 Chrome WAV（交付证据）**：复用 `work/m2-r-07-09/tools/render.mjs`（trial 模式：页面内 `openTrialEngine(graph, catalog)`，`engine.render` 取 WAV；输入 JSON 的 `mode:"trial"` 已支持，见 `work/m2-r-07-09/tools/README.md:63-71`）。**候选已有** `work/batch2-20261206/evidence/m2r11/render-input.json` + `render/results.json`：4 对 flat/wrapped 全部成功且 `sha256` 相同（`1de6e464…`，96044 字节/48000 帧）；用 `work/m2-r-07-09/tools/wav.mjs`（容差口径：优先逐字节；否则差异样本 ≤0.01% 且最大差 ≤1 LSB，`README.md:124-130`）比较。**注意**：渲染批次含预期拒绝样本时退出码 1，判定以 `results/*/results.json` 的 `renders[].ok` 与分析脚本 `allPassed` 为准（`work/m2-r-07-09/README.md:106`）；预期拒绝用例（E6/E7/E9）需单独批次或在分析脚本里按理由过滤。
3. **失败样例**：全部写进 `results.json` + 分析脚本，不单靠日志；错误码/消息文本按 §2.6 固定，避免下一步变成不可断言。

### 2.6 失败样例矩阵（M2-R-11）

| 场景 | 构造 | 期望 |
| --- | --- | --- |
| 缺线（必选事件输入） | 定义声明 `required:true` 的 event 输入，宿主无连线且无 timeline | 执行准备 `INVALID_GRAPH`，消息含调用 id/端口/实例路径 |
| 缺线（可选） | 默认 optional 的事件输入留空 | 展开/执行成功，gate 不动作 |
| 错类型 | `event→call.audioIn`、`audio→call.open` | 校验 `INVALID_GRAPH`（`validation.ts:105-150`） |
| 同刻 | t=0.2 两条 timeline（open 后 close）+ 一条连线事件 @0.2 | 合并键顺序：timeline（数组序）在前、连线在后；后到者生效；与平铺一致 |
| 重复 | `count=3, intervalSeconds=0.1` 的内部生产者 | 3 次触发，轨迹与平铺相同 |
| 停播重播 | 同一 engine 渲染两次；preview start→stop→start | 轨迹与 WAV 确定；无旧节点残留（`renderer:1336-1361`） |
| 保存重开 | v4 另存后新会话打开 | 展开图/轨迹一致，WAV 一致，原文件哈希不变 |
| timeline 指向非事件端口 | 指向 call.audioOut | `INVALID_GRAPH`，定位事件 id |
| 嵌套子图的事件 | 定义里再放一个 call（12 前） | 仍按 12 前规则拒绝（`subgraph.ts:347-350`），不得静默半展开 |
| 事件负载 | timeline 事件带 `payload` | `UNSUPPORTED_CAPABILITY`（`validation.ts:178-184`），子图层不得放宽 |

### 2.7 M2-R-11 最小验收（命令级；✅＝候选已可跑，⬜＝收尾待补）

```text
# 1) 单元/集成
node --test --test-isolation=none tests/anae-editor/event-connections.test.ts tests/anae-editor/subgraph-ports.test.ts tests/anae-editor/subgraph-control.test.ts tests/anae-editor/timeline.test.ts tests/anae-editor/execution-plan-render.test.ts
# ⬜ 收尾新增 tests/anae-editor/subgraph-events.test.ts（E3–E11 + D11-3），并保留 subgraph-ports.test.ts:662-669 的回归

# 2) Node 事件轨迹对照（候选已有 4 组；E3–E11 待补）
node work/batch2-20261206/tools/build-m2r11-cases.mts        # ✅ 生成 flat/wrapped 夹具与 render-input.json
node work/batch2-20261206/tools/analyze-m2r11.mts            # ✅ 轨迹对照 → evidence/m2r11/analysis.json（allPassed 需为 true）

# 3) Chrome 真实 WAV（需完全访问 shell；端口 5193/9356）
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r11/render-input.json
# ✅ 4 对 flat/wrapped 全部 renders[].ok 且 sha256 相同；⬜ 补 E10 前的 v4 工程渲染与 E6/E7/E9 预期拒绝批次

# 4) v4 保存重开
node --test --test-isolation=none tests/anae-editor/formal-project.test.ts tests/anae-editor/subgraph-project.test.ts
# ⬜ 新增 roundtrip：E1/E2 工程另存 v4 → 新读取器展开（`subgraphTimelineEventId` 派生 id 应稳定）→ WAV 一致、原文件哈希不变

# 5) 整批回归
node work/m1-06-repro/probe.mjs                               # 平铺基线 13 断言仍通过（注意其 result.json 指纹早于 M1-06，见 §8）
node work/m2-r-07-09/tools/build-07-cases.mts && node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json && node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-09/scripts/enumerate-registry.mjs
```

### 2.8 与 M1-06 的接口假设（若变更必须同步）

1. `anae.event-source@0.1.0` 的模块 id/版本/参数名与范围（`engine.ts:90-94`）；
2. `EventSignal` 只带 `timeSeconds/sequence`，不带负载（`renderer:59-67`）；
3. Gate 合并键与顺序规则（`renderer:607-650`），包括 timeline 在前、连线按连接项目顺序；
4. 事件信号不能接音频输出（`renderer:1321-1324`），事件输入由非事件生产者驱动时报 `UNSUPPORTED_CAPABILITY`（`renderer:626-632`）；
5. 能力查询字段名（`contracts/query.ts:243-262`）与诊断文本一致；
6. 产品模块数 27 及目录/行为记录同步（§6 R6）。
若 M1-06 在冻结时改了其中任何一项，M2-R-11 的 E1–E11 与文档要在同一提交里按新规则重跑，**不允许子图层自行解释事件语义**。

---

## 3. M2-R-12 设计：嵌套子图与版本依赖

### 3.1 目标与边界

- 目标：多层子图可执行；音频/控制/事件/公开参数/自动化跨层；展开来源（定义版本、实例路径、局部 ID）可反查；拒绝递归与循环；限制深度/规模且可测；保存重开后一致；定义升级先查端口兼容。
- **不做**：定义编辑事务与升级 UI（M2-R-14/10）；运行中热替换定义；跨工程注册表解析（v4 只认内嵌定义，沿用 `formal-project.ts:112-183` 与 `ADR 0005`）。
- 格式决定：**嵌套本身不需要新的定义字段**——定义内部本来就可以有任意 `nodes`，嵌套调用只是 `moduleId` 为子图 id 的节点；依赖闭包从 `nodes` 推导。因此 12 不动定义/工程格式；13 因为要表达「定义内素材绑定」才升定义版本（§4.2）。这是本简报的保守选择：能不加字段就不加字段，减少旧读取器与评审面。

### 3.2 数据模型

```ts
// 实例路径：作者图中的调用链（root→leaf），用作者 call id / 定义内部 call id 表示
type InstancePath = readonly Id[];          // 例: ["call-a", "inner-call"]

interface InstanceNode {
  readonly instancePath: InstancePath;      // 唯一实例身份
  readonly expandedCallId?: Id;             // 本层调用节点在展开图中的 id（根层 = 宿主 call id）
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly depth: number;                   // 根调用 = 1
}

interface SubgraphNodeOrigin {
  readonly expandedNodeId: Id;
  readonly instancePath: InstancePath;      // 所在实例
  readonly callNodeId: Id;                  // 该实例的调用节点（展开图 id）
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly localNodeId: Id;
}

interface SubgraphConnectionOrigin {
  readonly expandedConnectionId: Id;
  readonly instancePath: InstancePath;
  readonly callNodeId: Id;
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly localConnectionId: Id | null;    // null = 宿主连线重写而来
  readonly hostConnectionId?: Id;           // 宿主连线 id（重写时保留/派生前）
}

interface SubgraphTimelineOrigin {
  readonly expandedTimelineEventId: Id;
  readonly hostTimelineEventId: Id;         // 作者图事件 id
  readonly instancePath: InstancePath;
  readonly definitionId: Id;
  readonly definitionVersion: Version;
  readonly localTargetNodeId: Id;
  readonly derivedIndex: number;            // 一个宿主事件扇出成多条时
}
```

- `subgraphNodeId` 现有格式必须保留：`sg-<call>-<local>-<hash>`（`subgraph.ts:147-149`）。递归的每一层都**调用同一个函数**：`id = subgraphNodeId(parentExpandedCallId, localNodeId)`。这样单层展开的节点 id 与 07/08 证据完全一致（噪声/混响种子依赖节点 id，见 §6 R2），多层只是把「上一层展开出的 call 节点 id」当新的 `instanceId`。
- 实例路径用于诊断与反查；**不允许**把路径拼成字符串再解析（id 可含任意字符，拼接会冲突）。诊断显示统一用 `path=[a,b]` 或 `a/b`（展示层函数负责转义）。

### 3.3 精确版本解析与依赖闭包

1. 输入：作者图 `graph`、定义目录 `catalog: SubgraphDefinition[]`（v4 内嵌定义全部；允许包含未使用定义）、基础模块 `definitions`。
2. 建 `Map<"id@version", SubgraphDefinition>`：重复键 → `INVALID_GRAPH`（沿用 `subgraph.ts:782-787` 的消息风格，补上出现位置）。
3. 依赖边：对每个定义，收集 `nodes` 中 `isSubgraphModuleId(moduleId)` 的 `(moduleId, moduleVersion)`；形成 `definition → definition` 有向图。
4. 校验（在展开前一次性做完，报告所有问题或第一个可定位问题）：
   - 被引用但目录缺失：`UNKNOWN_MODULE`，消息含父定义 `id@version`、局部节点 id，以及目录中同名不同版本的列表（若有）；
   - 定义图成环/自引用：`INVALID_GRAPH`，消息含完整环路径 `A@1 → B@1 → A@1`；
   - 深度：从根调用向上的最长链 > `limits.maxDepth` → `UNSUPPORTED_CAPABILITY`，含路径与实测深度；
   - 规模：定义数/实例数/展开节点/展开连线超限 → `UNSUPPORTED_CAPABILITY`，含实测值与上限。
5. 建议上限（导出常量，可测、可评审后调整；**不要**散落魔法数）：

```ts
export const subgraphExpansionLimits = Object.freeze({
  maxDepth: 8,              // 根调用=1；第 9 层拒绝
  maxDefinitions: 256,      // 目录中参与闭包的定义数
  maxInstances: 1024,       // 展开出的调用实例总数
  maxExpandedNodes: 8192,
  maxExpandedConnections: 16384,
});
```

  诊断文本模板（固定下来供断言）：
  `Subgraph expansion depth 9 exceeds the limit 8 at call path [call-a, inner, deeper].`
  `Subgraph dependency cycle: anae.subgraph.a@0.1.0 -> anae.subgraph.b@0.1.0 -> anae.subgraph.a@0.1.0.`
  `Subgraph definition anae.subgraph.x@0.2.0 required at call path [call-a, inner] is not embedded; embedded versions: 0.1.0.`

### 3.4 递归展开算法（迭代、保持单层 ID 兼容）

推荐**迭代多趟**而不是一次性递归：每趟只展开「当前图中的直接 call 节点」，记录 origin；下一趟处理上一趟克隆进图的嵌套 call 节点。好处：单层路径与现有代码完全同构（直接复用 `expandSubgraphs` 的内部循环），已有 07/08 测试与 WAV 不必改；坏处：需要维护 origin 表与实例路径。

```text
expandSubgraphsWithOrigins(graph, catalog, definitions, options):
  limits = options.limits ?? subgraphExpansionLimits
  byKey = indexCatalog(catalog)              # 重复键 → INVALID_GRAPH
  deps = dependencyGraph(byKey)              # nodes 中的子图 moduleId@version
  checkMissingVersions(graph, byKey)         # 根调用 + 定义内引用，UNKNOWN_MODULE
  checkCycles(deps)                          # INVALID_GRAPH，含环路径
  checkDepthFromRoots(graph, deps, limits)   # UNSUPPORTED_CAPABILITY

  working = { graph: clone(graph), origins: empty, instancePathByCallId: {root calls: [callId]} }
  for depth in 1..limits.maxDepth:
    calls = working.graph.nodes.filter(isSubgraphCall).filter(not yet expanded)
    if calls.length == 0: break
    for call in calls:
      definition = byKey[call.moduleId@call.moduleVersion]   # 必存在
      instancePath = working.instancePathByCallId[call.id] ?? [call.id]
      checkDefinition(definition, definitions + subgraphCallDefinitions(catalog))  # 支持嵌套 call 的端口/参数
      # 1) 应用公开参数（实例值 + 宿主自动化）到本地节点
      # 2) 克隆本地节点：id = subgraphNodeId(call.id, localNodeId)
      #    记录 origin{expandedNodeId, instancePath, callNodeId:call.id, definition, localNodeId}
      #    若 localNode 仍是子图调用：instancePathByCallId[expandedId] = [...instancePath, localNodeId]
      # 3) 克隆定义内连接：id = subgraphConnectionId(call.id, localConnectionId)
      # 4) 宿主连线重写：进入 call 的连线 → 每个 internal target（含 event 扇出）
      #                  离开 call 的连线 → 定义输出 source（含 event 输出）
      # 5) timeline 重写：指向 call 的 event 输入 → internal targets（§2.2 规则；支持多层逐趟）
      # 6) 严格模式检查：required inputs、mixer 来源、事件 required（D11-3）
      # 7) 从 working.graph 移除 call，加入克隆节点/连线
    # 本趟结束后，本趟产生的嵌套 call 节点成为下一趟输入
  if still has subgraph call: return depth error
  validateGraphWithOrder(expanded, baseDefinitions)     # 展开图只含基础模块
  return { graph, origins, instances, limits }
```

关键点：
- `checkDefinition` 需要看到「目录内所有调用的合成模块定义」：`definitionsForInternalCheck = [...definitions, ...subgraphCallDefinitions(catalog)]`。否则嵌套 call 的端口/参数无法校验，公开参数也不能指向嵌套 call 的公开参数。展开图最终校验只用 `definitions`（基础模块）。
- 顺序敏感性：必须**先应用父层公开参数再克隆**，这样嵌套 call 节点携带的 `parameters` 是父层公开值的映射结果，下一趟展开时作为其「实例公开值」。这与 08 的执行顺序（默认值→实例公开值→实例自动化→外部调制）一致。
- timeline 跨层：第 1 趟把指向根 call 的 timeline 事件重写到第 1 层内部端点；若端点是第 1 层内部 call 的事件输入，第 2 趟继续重写。origin 记录每层派生的 `hostTimelineEventId` 链，保证反查能找到最外层作者事件。
- 事件/控制/音频在多层是同一套重写循环（连线按 kind 校验，`subgraph.ts:475-491`；端口映射按 `targets/source`），不需要三套代码。
- **兼容性硬约束**：第 1 趟展开的节点 id、连接 id、timeline 派生 id 规则必须与当前单层实现逐字节一致（否则 07/08 的 21 组 WAV 对照与混响/噪声确定性会漂移）。实现方式即「保留现有函数与循环，仅在循环外多包一层」。

### 3.5 来源反查 API 形态（候选，加性）

`packages/soundgraph/src/index.ts` 导出新函数与类型；旧 `expandSubgraphs` 保留为包装（返回 `graph`），所有现有调用方零改动：

```ts
export interface SubgraphExpansionView {
  readonly graph: SoundGraph;
  readonly instances: readonly InstanceNode[];
  readonly nodeOrigins: ReadonlyMap<Id, SubgraphNodeOrigin>;
  readonly connectionOrigins: ReadonlyMap<Id, SubgraphConnectionOrigin>;
  readonly timelineOrigins: ReadonlyMap<Id, SubgraphTimelineOrigin>;
}
export function expandSubgraphsWithOrigins(
  graph: SoundGraph, catalog: readonly SubgraphDefinition[], definitions: readonly NodeDefinition[],
  options?: ExpandSubgraphOptions,
): Result<SubgraphExpansionView>;
export function expandSubgraphs(/* 现有签名不变 */): Result<SoundGraph>;   // = withOrigins(...).map(v => v.graph)
```

查询层（候选，M2-R-14 可再收口）：
- `createGraphQuery(graph, definitions, { subgraphCatalog, expansion? })` 增加 `expansionOrigin(nodeId: Id): SubgraphNodeOrigin | null` 与 `subgraphInstances(): readonly InstanceNode[]`（深拷贝+冻结，沿用 `sdk/src/query.ts:37-46` 的只读约定）；
- 或更小的形态：`sdk` 新增独立纯函数 `subgraphRoutes(expansion): readonly ...`，不改 `GraphQuery` 接口。**建议先做独立函数**，M2-R-14 评审时再决定是否合并进 `GraphQuery`，降低本卡契约面积。
- 逐项反查要求（验收）：展开节点 → 定义版本 + 实例路径 + 局部节点；展开连线 → 定义内局部连线或宿主连线；展开 timeline 事件 → 作者事件 + 实例路径；一个展开 id 只能有一个 origin；扇出产生的多个展开 id 共享同一宿主事件但 `derivedIndex` 不同。

### 3.6 端口升级兼容检查

定义「被实例引用」时的升级（父定义把某个嵌套 call 从 `X@1` 改到 `X@2`，或独立升级入口）：

```ts
export interface SubgraphCompatibilityIssue {
  readonly code: "PORT_MISSING" | "PORT_KIND_CHANGED" | "CHANNEL_INCOMPATIBLE" | "INPUT_NEWLY_REQUIRED"
    | "PARAMETER_MISSING" | "PARAMETER_RANGE_CHANGED" | "EVENT_KIND_CHANGED" | "TIMELINE_TARGET_MISSING";
  readonly instancePath: readonly Id[];
  readonly portId?: Id;
  readonly parameterId?: Id;
  readonly message: string;
}
export function checkSubgraphCallCompatibility(
  call: NodeInstance,                 // 宿主/父定义中的调用节点（含当前连线与 timeline 的使用情况由调用方传入）
  from: SubgraphDefinitionV2, to: SubgraphDefinitionV2,
): Result<readonly SubgraphCompatibilityIssue[]>;
```

检查项：端口删除/改名（id 是身份，displayName 可改）、kind 变化、channels 收窄、新增必选输入、公开参数删除/范围收窄（用实例当前值与自动化点检查）、事件端口变化、祖先 timeline 指向的端口消失。M2-R-12 只要求「函数 + 测试 + 读取时诊断」；真正执行升级动作归 M2-R-14/10。若工程内嵌定义版本与调用版本不匹配（v4 本应精确匹配），读取阶段拒绝并点名调用路径与可用版本。

### 3.7 保存重开

- `serializeCandidateProject`（`subgraph-project.ts:613-638`）与 `App.vue` 的 v4 保存（`:2282-2291`）必须写**传递闭包**：从作者图所有子图调用出发，沿定义内调用递归收集，按 `id@version` 去重；未被任何路径引用的定义不写（保持 07 规定）。
- `parseCandidateProject`/`parseFormalProject` 读入后仍「读时展开」（`subgraph-project.ts:696-708`）；新增：展开失败直接拒绝打开并保留当前工程（现有行为已如此，补嵌套消息）。
- 定义导入（`App.vue:2420-2480`）：导入一个含嵌套调用的定义时，必须同时要求其依赖已在目录中，否则给出可定位诊断（缺 `X@V`）；不得导入后等到渲染才失败。
- **同时修 M2-R-10 已复现缺陷**：`:2438` 与 `:2464` 两次 `openTrialEngine(plain, nextCatalog)` 没有传 `bindings`，导入子图会丢掉已有采样绑定（证据 `work/tech-leader-subgraph-ui/result.json`）。12/13 的导入路径必须传 `currentSampleBindings()`（或统一走一个 `rebuildEngineWithCurrentState()`），否则 13 的内部采样在导入后必然失声。
- v4 无需升版：嵌套只是定义内部节点，读取器展开生成；旧读取器对含 0.2.0+ 定义的工程仍然明确拒绝（§4.6 证据）。

### 3.8 测试矩阵（M2-R-12）

| 编号 | 用例 | 断言 |
| --- | --- | --- |
| N1 | 两层嵌套音频（A→B） | 展开图节点数/连线正确；`checkDefinition` 通过；`validateGraphWithOrder` 通过；plan 顺序包含全部节点 |
| N2 | 三层嵌套 + 公开参数 | 最内层参数 = 外层公开值按逐层映射；`mapSubgraphParameters` 顺序正确；查询 `publicParameters` 只列宿主可见的 call，来源反查能到最内层 |
| N3 | 跨层控制 | 宿主 LFO → A 控制输入 → B 内部 gain；展开后 source/target 正确；WAV 与平铺一致 |
| N4 | 跨层事件 | §2 的 E1/E2 在两层下重跑；同刻顺序不因层数变化 |
| N5 | 兄弟实例隔离 | 同一定义两个根实例，参数/状态不同；反查 `instancePath` 不同；WAV 分路一致 |
| N6 | 相同局部 ID | A 与 B 定义内都有 `gain`/`out`；展开 id 不冲突；`instancePath` 区分 |
| N7 | 版本缺失 | 引用 `X@0.2.0` 但目录只有 `0.1.0` |
| N8 | 直接递归（A 内调用 A） | `INVALID_GRAPH` 含环路径 |
| N9 | 间接循环（A→B→A） | 同上 |
| N10 | 深度超限 | 9 层拒绝，消息含路径/实测深度；8 层通过 |
| N11 | 规模超限 | 实例数/节点数超限拒绝，消息含实测值 |
| N12 | 重复定义 | 同 `id@version` 两条目录项拒绝 |
| N13 | 反查 | 展开节点/连线/timeline 反查定义版本、实例路径、局部 ID；扇出多 origin 正确 |
| N14 | 端口升级 | 删除/改 kind/收窄 range/新增必选 → 对应 issue；兼容升级 → 无 issue |
| N15 | 保存重开 | 三层工程 v4 另存 → 闭包完整；新会话打开展开一致；WAV 一致；原文件哈希不变 |
| N16 | 单层回归 | 现有 `subgraph-ports.test.ts`（18 项）、`subgraph-control.test.ts`（16 项）不改断言全绿；07/08 WAV 对照差异 0 |
| N17 | 事件/控制/公开参数同时跨层 | 一张图同时含三者，执行轨迹/WAV 与平铺分解一致（矩阵 G） |
| N18 | 导入缺依赖 | 导入定义缺闭包成员 → 打开前定位诊断，当前工程保留 |

### 3.9 M2-R-12 最小验收（命令级）

```text
node --test --test-isolation=none tests/anae-editor/subgraph-nesting.test.ts tests/anae-editor/subgraph-ports.test.ts tests/anae-editor/subgraph-control.test.ts tests/anae-editor/subgraph-events.test.ts
node work/batch2-20261206/tools/build-m2r12-cases.mts
node work/batch2-20261206/tools/probe-m2r12.mts      # N1–N14/N17/N18 展开+查询断言 → evidence/m2r12/trace-evidence.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json
node work/batch2-20261206/tools/analyze-m2r12.mts    # 嵌套 vs 平铺差异样本 0
node work/batch2-20261206/tools/roundtrip-m2r12.mts  # v4 三层闭包往返与原文件哈希
node work/m2-r-07-09/tools/analyze-07.mts && node work/m2-r-07-09/tools/analyze-08.mts   # 首批 WAV 对照不得漂移
```

---

## 4. M2-R-13 设计：子图内部采样与迁移

### 4.1 目标与验收解读

- 定义内部可出现 `anae.sample-player`；素材字节与定义依赖随工程传递；同一不可变 PCM 的两个实例独立触发、播放、循环、停止、复播，参数/状态不串；干净会话重开；缺素材/错误标识有定位诊断；v1/v2 可读、合法 v3 可迁移、有损 v3 明确拒绝、旧 v4 音频保留；`原文件哈希不变`（任务卡 `m2-r-soundgraph.md:315`、矩阵 H/I/J）。
- “迁移”重点：**先比较“保留 v4 封装、只升子图定义版本”与“升级工程封装到 v5”在旧读取器/上一批读取器上的表现**，由评审决定（`m2-r-soundgraph.md:314`、`ADR 0005` 2026-12-06 补充决定）。

### 4.2 数据表示：定义 0.3.0 增加 `samples[]`（推荐），工程留 v4

三个候选：

| 方案 | 形状 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| A 定义内绑定 | 定义新增 `samples: [{ nodeId, assetId? }]` | 定义自带资源依赖，可查询/可导入；工程 v4 结构不变；旧读取器对 0.2.0+ 定义已明确拒绝 | 需要定义版本升级；实例级覆盖要另加字段 | **推荐（MVP）** |
| B 工程包装绑定 | 顶层新增 `subgraphSampleBindings`，key = 实例路径+局部节点 | 定义保持纯结构；天然支持按实例绑定 | 定义单独导出无法表达素材；需改工程封装/读取器；旧读取器可能静默忽略新顶层字段（有丢数据风险） | 不单独用；作为将来的实例覆盖扩展 |
| C 只靠展开后节点 id | 顶层 `sampleBindings` 用展开节点 id | 不改定义 | 绑定耦合展开算法；v4 读取器现有“绑定键必须是作者节点”规则会拒绝；旧工具可能误读 | 不推荐 |

推荐形状（定义 `schemaVersion: "0.3.0"`，加性；0.1.0/0.2.0 只读适配，保存不自动改写版本，沿用 07 的规则）：

```jsonc
{
  "schemaVersion": "0.3.0",
  "id": "anae.subgraph.impact",
  "version": "0.3.0",
  "inputs": [...], "outputs": [...], "parameters": [...],
  "nodes": [
    { "id": "hit", "moduleId": "anae.sample-player", "moduleVersion": "0.1.0", "parameters": {} },
    { "id": "gate", "moduleId": "anae.gate", "moduleVersion": "0.1.0", "parameters": {} }
  ],
  "connections": [...],
  "samples": [
    { "nodeId": "hit", "assetId": "9d8b5de4…" }   // assetId 必须等于素材内容的 SHA-256；缺省 assetId = 未绑定槽
  ]
}
```

校验规则（`checkDefinition` 扩展）：
- `samples` 可缺省（兼容 0.2.0 定义）；出现时每条必须有 `nodeId`，且该局部节点必须是 `anae.sample-player@0.1.0`；同一 `nodeId` 不得重复；
- **定义内每个 sample-player 节点都必须有 `samples` 条目**，否则 `INVALID_GRAPH`（避免“有节点却没人绑定”的静默沉默）；
- `assetId` 若给出，必须是 64 位小写十六进制（与 `samples.ts:62-78` 的内容标识格式一致）；不给出表示未绑定，执行准备拒绝、打开编辑允许；
- 0.1.0/0.2.0 定义若含 sample-player 节点：读取/展开给出**可迁移诊断**（“该定义版本不支持内部素材；请升级到 0.3.0”），保持现有拒绝语义，不静默执行。

为什么这样能“保留 v4”：旧读取器（published `d5ee641`，parser sha `50cc31d7cb0ef9a72e78fdeb8cf910d6838d74570df48eb9abd02b9c35ed53e9`）在解析定义时先检查 `schemaVersion`，遇到 0.2.0 就报 `subgraphDefinitions[0].schemaVersion must be 0.1.0` 并拒绝整份文件（证据 `work/m2-r-07-09/legacy-reader/old-reader-result.json`）；0.3.0 在同一处更早被拒，不会进入字段解析，因此**不会误读/丢字段**。上一批读取器（当前 HEAD `2a0de26`，`subgraph-project.ts` 的 `parseDefinitionValue` 要求 0.1.0/0.2.0）对 0.3.0 同样会明确拒绝（`INVALID_SCHEMA`），需要实测留证（§4.6）。

### 4.3 素材身份与绑定复用（05f）

- 定义 `samples[].assetId` 使用内容 SHA-256（`samples.ts:62-78`）；工程 `assets` 仍按 `assetId` 去重携带字节（`project-file.ts:111-131`、`App.vue:2274-2281`）。
- 打开 v4：沿用 `loadProjectAssets(embedded, { verifyAssetId:false })` 的正式工程策略（`App.vue:2717-2729`）：声明 ID 可能与内容 ID 不同，按内容登记并 `remapped`；打开流程把定义 `samples[].assetId` 解析到 `resolved` 内容 ID（内存中改，原文件不动），并提示重映射（与 05f 的 `resolved/remapped` 语义一致）。
- 多个定义/实例引用同一内容：`loadProjectAssets` 只解码一次（`samples.ts:205-273`），运行时共享同一 `DecodedSample`，但每个展开实例各自创建 `AudioBufferSourceNode`（`renderer:1248-1264`）——**共享不可变 PCM、实例独立播放**正是任务要求。
- 保存：从定义 `samples` 收集 `assetId` 到工程 `assets`（去重、16 MB 上限，`project-file.ts:8,222-223`）；若内容 ID 在打开时被 remap，另存写解析后的内容 ID（与 05f 一致），源文件不覆盖、失败保留当前工程。
- 缺素材/错标识：
  - 打开时：`assets` 缺该 `assetId` → **拒绝打开并保留当前工程**（与 v4 顶层采样一致，`App.vue:2750-2753` 的模式），还是允许打开但执行拒绝？本设计选**允许打开、执行拒绝**以支持“先打开再绑素材”的编辑流程；但若绑定了 `assetId` 却缺字节，读取器给出诊断并**不覆盖原文件**（细节在评审时定，见 §5 C-7；两种都需失败样例）。
  - 执行准备：未绑定槽或解析不到 handle → `INVALID_GRAPH`，消息含实例路径、定义版本、局部节点、assetId（不暴露展开 id）。

### 4.4 展开后的 `sampleId`/handle 与 sampleResolver 映射

原则：**定义与工程文件永不持久化会话 handle**；handle 只在执行准备的展开阶段注入。

1. `ExpandSubgraphOptions` 增加（候选）：
   ```ts
   readonly requireResourcesBound?: boolean;                  // 执行准备 true；读取/编辑 false
   readonly resolveSample?: (assetId: Id) => number | undefined;   // 宿主把内容 ID 解析成当前会话 handle
   ```
   展开克隆局部 sample-player 节点时：`binding = definition.samples.find(nodeId)`；若 `resolveSample(assetId)` 返回 handle → 克隆节点 `parameters.sampleId = handle`；否则保持无 `sampleId`（或原值），严格模式报定位错误，宽松模式保留“未绑定”。
2. **engine 侧**：`planForExecution`（`engine.ts:176-184`）调用 `prepareExecutionPlan`（`execution-prepare.ts:104-115`）时，把「展开 → 资源注入」串在 `prepare` 回调里（`buildEngine` 传入的 `graph => expandTrialGraph(...)` 扩展为 `graph => expandTrialGraphWithResources(graph, catalog, bindings)`）；`sampleResolver`（`engine.ts:257-264`）要能命中展开节点：由于展开 id 确定，应用可以在打开工程时做一次宽松展开，用 origin 表（12 交付）把每个展开 sample 节点映射到 `SampleAsset`，写进 `bindings` map；`sampleResolver` 按 `nodeId` 命中，语义不变。
3. `renderer` 的 `compileNode` 已有 `resolveSample?.(handle, id)` 与缺失诊断（`:571-583`），`buildSignal` 已有解码数据复制（`:1248-1264`）——**无需改**（13b 的 transport 语义除外，§4.5）。
4. 时序：所有入口（render / preview / duration / export-duration）都走 `engine.ts` 的同一个 `planForExecution`，因此素材解析只发生一次且四入口一致；这是 §6 R5 的核心缓解。

### 4.5 两实例隔离与 `anae.sample-player@0.2.0`（13b，必需）

现状 `sample-player@0.1.0` 只有 `sampleId`，从渲染起点播放到渲染结束（`renderer:1248-1264`），不能循环/停止；仅靠 Gate 只能做“音频静音”，不是真正的停止/复播。任务验收要求“独立触发、播放、循环、停止及复播”，因此需要模块语义扩展：

- 新增 `anae.sample-player@0.2.0`（保留 0.1.0 注册以兼容旧工程；旧节点 `moduleVersion` 仍指向 0.1.0）：
  - inputs：`audioOut`；`start: event`、`stop: event`（均 optional）；
  - parameters：`sampleId`（同 0.1.0，由展开注入）、`loop`（unitless 0/1，默认 0）、`gain`（linear 0–1，默认 1，可选）；
  - 语义：无 start 事件连线/无 start 触发 → 渲染起点开始（与 0.1.0 兼容）；start 事件在 t 时刻启动（每次 start 新建一个 BufferSource，可多次）；stop 事件停止当前所有活动源；`loop=1` 时循环到 stop 或渲染结束；同刻顺序沿用 M1-06 合并键（timeline 在前、连线在后）。
- Renderer：`SampleSignal` 扩展 `{ loop, startEvents, stopEvents }`；`compileNode` 的 sample 分支读取 `routing.incoming(id, "start"/"stop")`（事件生产者，复用 M1-06 的 EventSignal 校验/合并工具，建议抽出 gate 里的合并函数 `mergeEventSchedule(...)` 供 sample/gate 共用，避免两套同刻顺序）→ `buildSignal` 为每个 start 建源并 `source.start(start+time)`、`source.stop(...)`，`loop` 设 `source.loop`；`signalEndInfo`：loop 且无 stop → 最后一个渲染窗口内连续（与 oscillator 一致报 `continuous`，由导出对话框要求显式时长）；有 stop → 最后一个 stop；`stop` 早于最后一个 start 时只停活动源。
- 时长/导出：loop 无 stop 时 `analyzeExportDuration` 返回 `continuous`（现有契约，`renderer:972-1001`）；loop 有 stop 或非 loop 时按现有规则。导出对话框/请求时长仍由调用方决定（`renderDurationMinimum/Maximum:13-14`）。
- 隔离与复播测试：同一定义两个 call 实例，A `loop=1` + stop@0.3，B 非 loop；分别单独渲染与合并渲染，断言合并 WAV = 两路之和（或与平铺两 sample 节点一致），A 的 stop 不影响 B；preview start→stop→start 与离线一致；重复渲染 WAV 逐字节一致。
- **目录/目录对账影响**：新增模块版本会把注册表条目从 27 变 28（若同时保留 0.1.0 与 0.2.0）；`module-catalog.test.ts:85/87/117/508` 与 `work/m2-r-09/registry-enumeration.json`、`docs/development/module-catalog-matrix.md`、`packages/sdk/src/module-behaviors.ts` 需同步；`anae.sample-player@0.2.0` 的 `start/stop` 事件能力必须有证据，否则目录只能标 `limited`/`unverified`（按 09 的规则）。
- 如果评审认为 0.2.0 模块改动超范围，可把循环/停止验收拆成 13b 单独提交；但**不能**用 Gate 静音冒充停止/复播，否则矩阵 H/I 不成立。

### 4.6 v4 保留 vs v5 升级：判据与实测方案

判据（决策规则，先写死再实测）：
- **保留 v4**：如果 (a) 旧读取器对含 0.3.0 定义/内部采样绑定的新工程**明确拒绝**（`INVALID_SCHEMA`，不生成工程值、不覆盖源文件），且 (b) 上一批读取器（`2a0de26`）同样明确拒绝，且 (c) 新读取器读 0.1.0/0.2.0/0.3.0 与旧 v4（无内部采样）全部正常 → 保留 v4，只升定义版本。
- **升级 v5**：如果存在任一“静默接受后丢字段/丢绑定”（例如旧/上一批读取器忽略未知顶层字段、另存时把定义内绑定或 assets 丢掉），或需要改 `graph`/顶层的既有语义 → 升 `fileVersion: 5`，实现只读迁移、另存、保留原件，旧读取器必须提示“需要更新”，失败不覆盖源文件（沿用 ADR 0005 的迁移规则 `:49-55`）。
- **回退**：若 0.3.0 定义导致任何旧工程回归，可撤回定义版本识别（旧 v4 工程不含 0.3.0 定义，不受影响），保留原文件。

实测协议（证据放 `work/batch2-20261206/evidence/m2r13/legacy-reader/`）：

| 编号 | 读取器 | 输入 | 期望/记录 |
| --- | --- | --- | --- |
| M1 | published 旧读取器（pinned `50cc31d7…`，需从已推送提交 `d5ee641` 取回 `apps/anae-editor/src/subgraph-project.ts`/`formal-project.ts`，记录 sha256） | 含 0.3.0 定义 + 内部采样 + assets 的 v4 | 期望 `INVALID_SCHEMA`（消息 `subgraphDefinitions[0].schemaVersion must be 0.1.0`），源文件字节不变 |
| M2 | 同上 | 旧 v4（0.1.0/0.2.0 定义、顶层采样） | 期望与首批记录一致（接受或既有行为），确认没有回归 |
| M3 | 上一批读取器（当前 HEAD 快照副本，固定 sha256） | 含 0.3.0 定义的 v4 | 期望 `INVALID_SCHEMA`（`must be 0.1.0 or 0.2.0`），不得“接受后静默丢 samples” |
| M4 | 新读取器 | v1/v2/v3 合法/有损 v3/v4 旧/新 | v1/v2 可读；合法 v3→v4 迁移；有损 v3 拒绝并带节点路径；v4 旧 WAV 不变；新 v4 打开→另存→新会话重开 WAV 一致，原文件哈希不变 |
| M5 | 新读取器 | 缺素材/错 `assetId`/坏字节 | 定位诊断（实例路径 + 局部节点 + assetId），不覆盖文件；有损 v3 仍拒绝 |
- 若本地取不回 pinned 旧读取器（本机无 git），M1 可先用**继承证据**（`old-reader-result.json` 已证明旧读取器在 schemaVersion 处拒绝）+ M3 实测；但 13 交付必须注明“M1 待补跑”，不能把继承证据写成新实测（沿用首批“证据范围要诚实”的规则）。
- 迁移矩阵建议直接扩 `tests/anae-editor/formal-project.test.ts`（现有 7 项：v3 迁移、有损 v3、v1/v2、定义含采样拒绝、深度损坏、未知版本/缺定义、图版本）为 13 的版本矩阵，并新增 v4+0.3.0 的读取/另存/重开用例。

### 4.7 WAV 证据与干净会话复开

1. 顶层回归：旧 v4 含素材工程（`work/tech-leader-m2r-d/asset-collision/a.soundgraph`、`work/tech-leader-m2r-e/asset-aliases/two-aliases.soundgraph` 可作为兼容素材；顶层 05d/05f 工程按需重建）重开 WAV 不变。
2. 内部采样工程：定义 `impact@0.3.0` 含 `hit(sample-player)→gate`，两个 call 实例（独立 stop/loop），工程内嵌 1 份 assets；浏览器探针复用 `work/m2-r-v4-default/probe/assets.mjs` 的干净会话模式（两个新 Chrome profile，`ANAE_EDITOR`/`ANAE_CHROME` 环境变量，读 `results-*/ui.json`），新增 `work/batch2-20261206/tools/probe-m2r13-ui.mjs`：冷会话打开→渲染→另存→另一干净会话重开→WAV 逐字节一致→原文件 SHA-256 不变→两实例分路/合并 WAV 与平铺对照。
3. Node 级证据：展开后 sample 节点 `parameters.sampleId` 被注入为该会话 handle、`bindings` 命中、缺失槽诊断文本；两实例 `EventSignal`/`SampleSignal` 独立；loop/stop 调度数组与预期相同（与 13b 一起）。
4. WAV 分析：复用 `work/m2-r-07-09/tools/wav.mjs` 与 M1-06 的 `analyze-m1-06.mts` 结构（时间窗 RMS/峰值、差异样本数），证据 JSON 建议 `evidence/m2r13/wav-analysis.json`。

### 4.8 失败样例（M2-R-13）

| 场景 | 期望 |
| --- | --- |
| 定义内 sample 节点无 `samples` 条目 | 定义校验 `INVALID_GRAPH` 点名 nodeId |
| `samples[].nodeId` 不是 sample-player | 定义校验 `INVALID_GRAPH` |
| 未绑定槽（无 assetId） | 打开/编辑允许；执行准备 `INVALID_GRAPH` 含实例路径/定义/局部节点 |
| 绑定 assetId 不在 assets | 打开诊断（策略见 §4.3，需评审定“拒绝打开 vs 允许打开+执行拒绝”，两种都要样例） |
| 素材字节被篡改/哈希不符 | 拒绝并点名素材；当前工程与绑定不变 |
| 同内容多声明 ID（05f 回归） | 两个槽解析到同一内容，另存只有 1 份 assets |
| 0.1.0/0.2.0 定义含 sample | 明确拒绝 + 迁移提示（不静默） |
| 有损 v3（采样节点无绑定） | 拒绝并带节点路径（现有 `formal-project.ts:43-54`） |
| 混新旧定义 | 0.2.0 无采样定义 + 0.3.0 含采样定义共存，打开/另存/重开正常 |
| 两实例不同 stop/loop | 分路 WAV 独立；合并 = 平铺 |
| 停播后复播 | preview stop→start 与离线一致；无旧源残留 |
| 旧读取器/上一批读取器 | 按 §4.6 M1/M3 明确拒绝，源文件不变 |

### 4.9 M2-R-13 最小验收（命令级）

```text
node --test --test-isolation=none tests/anae-editor/subgraph-samples.test.ts tests/anae-editor/sample.test.ts tests/anae-editor/sample-binding.test.ts tests/anae-editor/formal-project.test.ts tests/anae-editor/subgraph-nesting.test.ts
node work/batch2-20261206/tools/build-m2r13-cases.mts       # 生成含内部采样的 v4/旧格式/有损 v3 夹具与 render-input.json
node work/batch2-20261206/tools/probe-m2r13.mts             # 展开注入/绑定/未绑定诊断/两实例独立调度
node work/batch2-20261206/tools/migrate-m2r13.mts           # M1–M5 读取器矩阵；旧读取器 sha256 记录
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input.json
node work/batch2-20261206/tools/analyze-m2r13.mts           # 冷热会话/两实例/平铺对照差异 0
node work/batch2-20261206/tools/probe-m2r13-ui.mjs          # 干净会话浏览器：打开→渲染→另存→重开；原文件哈希不变
node work/m2-r-v4-default/probe/assets.mjs                  # 顶层素材回归（如果使用同一 Studio）
node work/m2-r-09/scripts/enumerate-registry.mjs            # 27/28 模块对账
```

---

## 5. 需要 Developer A 评审的公共契约/格式变化清单

| ID | 变更 | 位置/类型 | 加性? | 兼容证据要求 | 回退 |
| --- | --- | --- | --- | --- | --- |
| C-1 | 事件跨子图边界语义写进公共契约：timeline 指向 call 事件输入会被展开重写；事件输入/输出可跨边界；同刻顺序、未连接、负载不支持；`required` 事件输入语义（D11-3）；派生事件 id 规则（`sge-…`，`subgraphTimelineEventId` 目前未公开导出） | `docs/contracts/soundgraph.md:58` 及事件章节；`docs/contracts/core-sdk.md` | 文档+语义（SoundGraph 类型无变更） | 平铺 vs 子图 `GateSignal.events` 逐项相同（候选 4 组 + E3–E11）；同刻/重复/复播/保存重开 | 文档与展开重写一起回退；旧图不含 call 事件，行为不变 |
| C-2 | `ExecutionCapabilities` 增加子图事件边界能力：`subgraphEventBoundary`（timelineToCallInput / eventToCallInput / callOutputToExternal / hostExternalInjection） | `packages/contracts/src/query.ts:243-262`（M1-06 已加 `nodeEvents` 的同一处）；`packages/sdk/src/query.ts:484-501` | 加性字段 | 查询文本与校验/编译诊断一致（M1-06 用例 `event-connections.test.ts` 的 capability 用例模式） | 删字段不影响旧消费者 |
| C-3 | 带来源的展开 API：`expandSubgraphsWithOrigins` + `InstanceNode`/`SubgraphNodeOrigin`/`SubgraphConnectionOrigin`/`SubgraphTimelineOrigin`；`expandSubgraphs` 保持原签名 | `packages/soundgraph/src/index.ts:4-16`；`subgraph.ts` 新类型 | 加性函数/类型 | 反查测试 N13/N14；只读深冻结；现有 `expandSubgraphs` 调用方零改动（grep 全仓） | 删除新导出即可，旧函数不动 |
| C-4 | 查询层来源反查：独立 `subgraphRoutes(expansion)`（推荐）或 `GraphQuery.expansionOrigin()/subgraphInstances()` | `packages/sdk/src/query.ts`、`packages/contracts/src/query.ts` | 加性 | 反查结果只读、深拷贝；与展开表逐项一致；N13 | 不导出即回退 |
| C-5 | 展开限制常量与诊断文本：`subgraphExpansionLimits`（depth/definitions/instances/nodes/connections） | `packages/soundgraph/src/subgraph.ts` 导出 | 加性 | 边界用例 N7–N12 的精确消息；超限可定位 | 常量收紧/放宽不破坏数据 |
| C-6 | 端口升级兼容检查：`checkSubgraphCallCompatibility` + `SubgraphCompatibilityIssue` | `packages/soundgraph/src/subgraph.ts`/index | 加性 | N14 的 8 类 issue；不兼容时拒绝且不修改定义 | 不调用即回退 |
| C-7 | 子图定义 `schemaVersion: "0.3.0"`：可选 `samples: [{ nodeId, assetId? }]` | `packages/soundgraph/src/subgraph.ts` 类型；`apps/anae-editor/src/subgraph-project.ts` 解析；`docs/contracts/soundgraph.md` | 加性字段（版本升级） | 0.1.0/0.2.0 定义只读适配不变；保存不自动改写版本；旧读取器与上一批读取器明确拒绝（§4.6 M1/M3）；有损 v3 仍拒绝 | 保留 v4；撤回 0.3.0 识别即回到 07 状态 |
| C-8 | 子图内部素材的工程读写规则：打开/另存/缺素材/内容重映射/16 MB 上限/原文件不覆盖 | `docs/contracts/soundgraph.md`（v4 章节）、`ADR 0005` 补充、`samples.ts`/`formal-project.ts` 行为说明 | 语义（v4 结构不变） | 干净会话 WAV、另存重开、原文件哈希、缺素材诊断；05f 同内容多 ID 回归 | 保留 v4 顶层采样行为；内部采样可回退为拒绝 |
| C-9 | `anae.sample-player@0.2.0`（`loop` 0/1、`start`/`stop` 事件输入、时长语义）与 0.1.0 兼容 | `apps/anae-editor/src/engine.ts:82` 注册表；`renderer` sample 分支/时长；`module-behaviors.ts`；矩阵 `module-catalog-matrix.md` | 新模块版本（需评审） | 0.1.0 旧工程 WAV 不变；loop/stop/复播/两实例独立；目录状态按证据给 verified/limited，未测不得 verified | 移除 0.2.0 注册与 UI，旧工程仍用 0.1.0 |
| C-10 | 事件生产者模块 `anae.event-source@0.1.0` 的公共目录/行为记录（M1-06 产物） | `engine.ts:90-94`、`module-behaviors.ts`、`sdk/src/module-catalog.ts`、`docs/development/module-catalog-matrix.md` | 加性（由 M1-06 评审） | 目录 27 项对账；事件能力必须有测量或如实 `limited`/`unverified` | 由 M1-06 回退 |

明确**不做**、但需要评审知晓的项：`RenderRequest`/`PreviewRequest` 增加宿主事件输入（实时外部事件注入）；事件负载（力度/类别/数据）；`parameter.set` 的跨子图自动化；实例级素材覆盖字段（定义内 `samples` 之外）；定义独立文件（`.subgraph.json`）携带素材字节的 bundle。这些都在 §6 或 §4 中列为后续卡/非目标。

---

## 6. 风险与坑（按严重度排序）

| # | 严重度 | 风险 | 依据/现象 | 缓解与验收 |
| --- | --- | --- | --- | --- |
| R1 | 高 | **旧/上一批读取器静默丢字段，导致 v4/v5 判据错误或数据丢失** | v4 读取器 `formal-project.ts:112-183` 只逐字段解析；`subgraph-project.ts:193-199` 只认 0.1.0/0.2.0。若新内容放进已接受的定义版本（0.2.0）或新顶层字段，旧读取器可能“接受后另存丢失” | 按 §4.6 的 M1–M5 实测矩阵先写死判据；定义升 0.3.0 使旧/上一批读取器在 schemaVersion 处明确拒绝；原文件只读、失败不覆盖；保留 v4 回退 |
| R2 | 高 | **展开 ID 稳定性影响确定性音频**：噪声/混响种子由 `graph.seed:node.id` 派生 | `renderer:381-394`（noise `noiseSeed(\`${graph.seed}:${node.id}:${color}\`)`）、`:399-…`/`:475`（reverb `noiseSeed(\`${graph.seed}:${id}:reverb\`)`）；首批复验已注明混响对照需固定展开节点 ID（`m2-r-first-batch-review.md:16`） | 12 的每一层都用现有 `subgraphNodeId`（`subgraph.ts:147-149`），第 1 层展开与现在逐字节相同；新增「展开 id 冻结」测试（对固定图断言 id 数组）；07/08 的 21 组 WAV 对照与噪声/混响图必须差异 0；id 长度/截断/碰撞测试（长 id、特殊字符、同名局部 id） |
| R3 | 高 | **timeline 重写后事件 id/顺序漂移**：同刻顺序、重复触发、事件轨迹对照全看这里 | 合并键 `(time, rank, order)`（`renderer:607-650`）；派生事件若换 id/换插入位置，轨迹与证据文本都会变 | 单目标保留原 id；多目标确定性派生 id；按原数组顺序插入；E3/E4 断言展开后 `timeline` 顺序与 `GateSignal.events` 和预期完全一致；保存重开后再比对 |
| R4 | 高 | **递归展开时公开参数/控制/事件同时跨层**：映射顺序错误或二次应用 | 08 的顺序“默认值→实例公开值→实例自动化→外部调制”（`docs/contracts/core-sdk.md:21`）；12 若先克隆后映射或反过来，会让嵌套 call 的实例值丢失/重复 | 迭代展开按「先映射父层公开参数→再克隆→再下一趟」；N2/N3/N17 跨层组合用例；反查 origin 辅助定位；与平铺分解图对照 |
| R5 | 高 | **采样绑定在渲染准备阶段解析**：handle 注入时点、四入口一致、跨会话陈旧 handle | `engine.ts:176-184` 每次请求重新展开；`sampleResolver` 只按顶层节点 id（`:257-264`）；定义若保存会话 handle 会跨会话串素材（类似 05e 串音） | 定义/工程不落 handle；展开时通过 `resolveSample(assetId)` 注入；打开时用 origin 表建立展开节点→asset 绑定；render/preview/duration/export-duration 共用 `planForExecution`；冷/热会话与 05e/05f 回归 |
| R6 | 中高 | **加模块对 26/27/28 目录对账的冲击** | 现注册表 27（`engine.ts:21-95`）；`module-catalog.test.ts` 与 `module-behaviors.ts` 已同步 27（截稿时）；但 `docs/development/module-catalog-matrix.md:35,116,507` 仍写 26，`work/m2-r-09/registry-enumeration.json` 仍是 26 | task-7 收尾时同步矩阵文档与枚举证据；把「模块数」从硬编码常量改为“与注册表长度一致 + 一份显式清单”的单一来源；新增模块/版本必须带证据状态（`unverified` 也要如实）；13b 若加 sample-player 0.2.0 要再对账一次（27→28） |
| R7 | 中高 | **保存的定义闭包不完整**：嵌套定义漏写，重开失败 | `subgraph-project.ts:620-629` 只写直接 used 定义；`App.vue:2282-2291` 直接传 `trialDefinitions` | 保存时计算传递闭包并去重；N15 三层往返；读入时缺依赖定位诊断；导入定义时预检闭包 |
| R8 | 中 | **render 与 preview 语义一致性**：事件时刻依赖 start/duration，loop/stop 在实时与离线表现不同 | preview 用 `audio.currentTime+fade`（`renderer:1363-1445`），render 从 0（`:1447-1494`），但共用 `scheduleSignal`/`settings`；13b loop 会让“结束时点”语义分叉 | 事件/样本调度只在 `compileNode`/`signalEndInfo` 一套实现；测试“preview 与离线编译同一轨迹”（M1-06 已有模式）；loop 的 continuous/stop 语义写进契约并有测试 |
| R9 | 中 | **导入/重建引擎丢采样绑定**（M2-R-10 已复现） | `App.vue:2438`、`:2464` 的 `openTrialEngine(plain, nextCatalog)` 未传 bindings；证据 `work/tech-leader-subgraph-ui/result.json` | 统一 `rebuildEngineWithCurrentState()`（带 `currentSampleBindings()` 与定义目录），导入失败回滚同路径；13 的干净会话用例覆盖“先导入含采样工程，再导入子图” |
| R10 | 中 | **事件/控制的 required 语义变化导致旧工程打不开** | 默认 optional 已由 `subgraphInputIsRequired` 固定（`subgraph.ts:119-122`）；若 11 收紧 required 判定，会在严格展开时拒绝旧工程 | D11-3 只在 `required:true` 时生效；默认不变；回归所有旧 v4 打开用例；诊断只在执行准备出现，读取保持宽松 |
| R11 | 中 | **事件/样本跨层后诊断暴露展开 id，不可维护** | 07b 已把 mixer 诊断升级为「实例+外部输入」（`subgraph.ts:1037-1090`）；12 的错误若仍打印 `sg-…` 会退化 | 所有执行准备错误通过 origin 表回译 `instancePath + definition@version + localId`；N12/N13 断言消息形态 |
| R12 | 中 | **实例路径/ID 的字符串编码冲突与长度限制** | `sanitizeIdPart` 截断 + `stableHash` 防碰撞（`subgraph.ts:124-140`）；Schema 0.2.0 id 有 128 字符上限（注释 `:142-146`） | 路径用 tuple 不用拼接；生成 id 走统一函数并做「碰撞检测」；对抗性 id（长、分隔符、非 ASCII）单测；超长时可见失败而非静默 |
| R13 | 中低 | **证据装置缺口**：`render.mjs` 的 trial 模式不支持素材绑定（`README.md:63-71` 无 bindings/assets 字段）；Chrome 需要完全访问 shell（`work/m2-r-07-09/tools/README.md:27-28`）；pinned 旧读取器不在仓库 | 13 的素材 WAV 与 M1 旧读取器实测都会卡 | 13 前扩展装置：新增输入 `mode:"formal"`（页面内 import `/src/formal-project.ts`+`/src/samples.ts`，或导出一个 App 共用的 `openFormalIntoEngine()` 纯函数供工具复用，避免复制 App 逻辑）；旧读取器文件固定存 `evidence/m2r13/legacy-reader/` 并记录 sha256；证据注明“非完全访问 shell 不可跑” |
| R14 | 中低 | **loop 的时长语义影响导出/时长 UI** | `GraphDuration` 有 `continuous`（`renderer:824-826`）；looped sample 无 stop 时导出需显式时长，用户可能困惑 | 在能力查询/文档写清；导出对话框给默认窗口；测试 continuous 与非 loop 的边界；13b 单独评审 |
| R15 | 低 | **事务/锁/修订**：定义编辑影响实例（升级检查）尚未接 UI | M2-R-12 只做检查函数；M2-R-14/10 才做升级动作 | 把检查函数与诊断先落地，UI 动作留后续；测试只验证“不兼容时拒绝、工程不变” |
| R16 | 低 | **素材上限/去重**：定义内采样 + 多实例会放大 assets 体积 | `project-file.ts:8` 16 MB；assets 按 assetId 去重 | 保存前统计、失败保留工程；同内容多 ID 只写 1 份；13 证据里记录 assets 数量与字节数 |

---

## 7. 实施顺序与每卡最小验收

### 7.1 顺序

1. **冻结 M1-06**：task-7 完成、12 项 `event-connections.test.ts` + 平铺证据 + 能力查询字段定稿；M2-R-11 不早于该冻结。
2. **M2-R-11**（2–3 天）：候选实现已存在（§0.1）；收尾 = D11-3 required 语义 + `ExecutionCapabilities` 子图边界项 + E3–E11 测试 + v4 往返 + 文档，和 M1-06 证据同批复验。动作清单：`tests/anae-editor/subgraph-events.test.ts`（新增）、`evidence/m2r11/` 扩样例、`docs/contracts/{soundgraph,core-sdk,plugin-sdk}.md` 更新。
3. **M2-R-12**（3–5 天）：带来源展开 API → 递归/闭包/限制/诊断 → 跨层合成（N1–N14）→ 保存闭包 + 升级检查（N15/N14 的兼容部分）→ 真实 WAV 与首批回归。
4. **M2-R-13**（3–5 天，13b 可并行评审）：定义 0.3.0 + 展开资源注入 + 打开/保存路径（13a）→ sample-player 0.2 loop/start/stop（13b）→ 旧读取器矩阵与迁移（13c）→ 干净会话 WAV/失败样例（13d）。
5. 每卡独立留证到 `work/batch2-20261206/evidence/m2r11|m2r12|m2r13/`，README 写复跑命令、预期拒绝、读数；本批汇总由 task-11 做。

### 7.2 每卡最小验收（通过条件）

- **M2-R-11**：§2.7 命令全绿；E1–E11 中所有正例 WAV 差异样本 0，所有反例返回 §2.6 指定错误码/文本；`event-connections.test.ts` 12 项仍绿；v4 重开 WAV 一致；能力查询文本与诊断一致。
- **M2-R-12**：§3.9 命令全绿；N1–N18 的断言全部通过；`subgraph-ports.test.ts`（18）、`subgraph-control.test.ts`（16）断言不改仍绿；07/08 的 21 组 WAV 对照差异 0（`analyze-07/08.mts` `allPassed:true`）；三层 v4 往返、原文件哈希不变；深度/循环/规模诊断可复现。
- **M2-R-13**：§4.9 命令全绿；M1–M5 矩阵有实际读数（或明确标记“继承证据+待补跑”）；内部采样工程冷/热会话 WAV 一致、两实例分路独立、loop/stop/复播符合 §4.5；缺素材/错标识/有损 v3 定位诊断；原文件哈希不变；模块目录（27/28）对账通过。
- 全批：`node --test` 全量、Python 契约、`vue-tsc --noEmit`、`npm run build:editor` 通过；构建只有既有包体积提示（沿用首批读数口径 `docs/development/m2-r-first-batch-review.md:89-95`）。

---

## 8. 可复用的既有 work 证据与脚本

| 路径 | 用途 | 当前可用性/注意 |
| --- | --- | --- |
| `work/m1-06-repro/{README.md,probe.mjs,flat-event-gate.soundgraph,result.json}` | 平铺事件最小基线：13 断言、期望轨迹、时间线基线 | `result.json` 记录的指纹（validation 9004 / renderer 65321 / engine 22727 / subgraph 49244）与当前快照不同（当前 9336 / 68896 / 23379 / **51143**），**M1-06/11 落地后应重跑 probe 并更新证据**，不要直接引用旧指纹 |
| `work/batch2-20261206/evidence/m1-06/` + `work/batch2-20261206/tools/{build-m1-06-cases,fixtures-m1-06,probe-m1-06-events,analyze-m1-06}.mts` | M1-06 的事件轨迹/渲染输入/WAV 分析；M2-R-11 的平铺参照与装置模板 | 会话内新产出（task-7），M2-R-11 直接扩成 flat/wrapped 成对输入 |
| `work/batch2-20261206/evidence/m2r11/` + `work/batch2-20261206/tools/{fixtures-m2r11,build-m2r11-cases,analyze-m2r11}.mts` | M2-R-11 候选证据：4 组 flat/wrapped（`analysis.json` 全部 byte-identical/tracesMatch，`render/results.json` 8 次渲染全部 ok、`sha256` 成对相同） | 截稿时候选（未提交）；收尾时补 E3–E11 与预期拒绝对照，并按 §0.1 行号映射维护夹具 |
| `work/m2-r-07-09/tools/{browser,harness,render,wav,validate}.mjs` | Chrome 离线 WAV 装置：trial 模式渲染、WAV 逐样本/逐字节比较、装置自验 | 13 需扩 `mode:"formal"`（带素材绑定）；端口 5193/9356；需完全访问 shell；含预期拒绝样本时整批退出码 1（`README.md:106`） |
| `work/m2-r-07-09/tools/{build-07-cases,build-08-cases,analyze-07,analyze-08,check-duration,tl-execution-and-canvas,probe-07b-09b}.mts/mjs` | 07/08 对照图构造、分析、时长/执行准备探针 | 12 的回归必须重跑 `analyze-07/08`，核对 21 组 WAV 差异 0 |
| `work/m2-r-07-09/cases/`、`inputs/` | 06/07/08 参考工程与渲染输入 | 12 可复用 `chain-project.json`、`shared-control-v2.json` 等做嵌套改造底图 |
| `work/m2-r-07-09/legacy-reader/{probe.mjs,old-reader-result.json,v2-definition.json}` | 旧读取器对 0.2.0 定义的拒绝证据（pinned sha `50cc31d7…`）；probe 现在只检查当前读取器，`--record` 才覆盖 | 13 按 §4.6 需要 pinned 旧读取器副本；不要用当前 parser 冒充旧读取器 |
| `work/m2-r-09/{scripts/enumerate-registry.mjs,scripts/check-measured-cases.mjs,registry-enumeration.json,proposal-catalog-status.md}` | 模块注册表枚举与目录证据对账 | 模块数从 26→27（→28）后必须重跑并更新 |
| `work/m2-r-v4-default/probe/{subgraphs,assets,compatibility}.mjs` + `results-*/ui.json` | v4 普通入口的干净会话浏览器证据（32 项） | 13 的干净会话探针照此结构写（新 Chrome profile、ANAE_CHROME/ANAE_EDITOR） |
| `work/m2-r-05-subgraph/fixtures/{legacy-v1,legacy-v2}.soundgraph`、`results/{project-b-v3,project-b-v4}.soundgraph` | v1/v2/v3/v4 迁移夹具 | 13 迁移矩阵的输入 |
| `work/tech-leader-m2r-d/asset-collision/a.soundgraph`、`work/tech-leader-m2r-e/asset-aliases/two-aliases.soundgraph` | 素材同 ID 不同内容 / 同内容多 ID 的兼容夹具 | 13 的素材身份回归素材 |
| `work/tech-leader-subgraph-ui/result.json` | 普通画布导入子图后素材失声缺陷证据 | 13 修 R9 的复现输入 |
| `tests/fixtures/plan-render/harness.ts` | 平面 fixture 与 plan/render 工具函数（`energyPulse*`、`missingSampleGraph`、`planFor`、WAV 统计类型） | 11/12/13 的新夹具按同一风格加在这里 |
| `work/batch2-20261206/baseline.json` | 基线分支/HEAD/远程/克隆来源 | 证据头信息引用 |

---

## 附录 A · 快照指纹（2026-12-06T16:18:51+08:00；SHA-256 前 16 位）

> 行号漂移时先用函数名/测试名定位，再用本表核对文件是否同一版本。`size` 单位字节。带 ★ 的文件在 16:14→16:18 之间被并行任务改过（M2-R-11 候选），其行号以本文 §0.1 换算表与当前文件为准。

| 文件 | size | sha256_16 |
| --- | --- | --- |
| `packages/soundgraph/src/subgraph.ts` ★ | 51143 | `95f1eb114091103b` |
| `packages/soundgraph/src/validation.ts` | 9336 | `bbe449049597842d` |
| `packages/soundgraph/src/execution-plan.ts` | 2361 | `b8a98e5f7d4963ec` |
| `packages/soundgraph/src/input-capabilities.ts` | 2286 | `cbd4944a09f45748` |
| `packages/renderer-webaudio/src/index.ts` | 68896 | `19af624f1fc5deae` |
| `packages/renderer-webaudio/src/graph-routing.ts` | 2777 | `46c1c589ab3a312e` |
| `packages/contracts/src/index.ts` | 8841 | `1323437952bb4f74` |
| `packages/contracts/src/query.ts` | 9061 | `4d82b51e77686fca` |
| `packages/sdk/src/query.ts` | 22017 | `990335bf7b2f1cb3` |
| `packages/sdk/src/module-catalog.ts` | 10867 | `c5ff629cebc216ce` |
| `packages/sdk/src/module-behaviors.ts` | 51123 | `16f3ff0bf4d1c1a5` |
| `packages/anae-core/src/index.ts` | 18854 | `0d5562585c91a1e8` |
| `apps/anae-editor/src/engine.ts` | 23379 | `034641d643991730` |
| `apps/anae-editor/src/formal-project.ts` | 6986 | `78ffbca722b71b8e` |
| `apps/anae-editor/src/subgraph-project.ts` | 33991 | `e0ea0394bc6cf4a9` |
| `apps/anae-editor/src/samples.ts` | 11057 | `f6f58d76b58d8274` |
| `apps/anae-editor/src/execution-prepare.ts` | 4824 | `5d4d3e822396074b` |
| `apps/anae-editor/src/subgraph-author.ts` | 14066 | `9f02c505f3da4b0b` |
| `apps/anae-editor/src/project-file.ts` | 12894 | `f4189ecc7236c224` |
| `apps/anae-editor/src/App.vue` | 174492 | `a47bc9f81c565fa9` |
| `tests/anae-editor/subgraph-ports.test.ts` ★ | 38998 | `f3aa0c51b36fc1e3` |
| `tests/anae-editor/subgraph-control.test.ts` | 35001 | `2bc48f27393adfb8` |
| `tests/anae-editor/timeline.test.ts` | 23442 | `525cf23cdb460251` |
| `tests/anae-editor/sample.test.ts` | 10525 | `96c46f1bcffb0bec` |
| `tests/anae-editor/sample-binding.test.ts` | 2443 | `1b28b37dffc43644` |
| `tests/anae-editor/formal-project.test.ts` | 12150 | `513f372283842a03` |
| `tests/anae-editor/execution-plan-render.test.ts` | 10615 | `b5f4c61aec65922c` |
| `tests/anae-editor/module-catalog.test.ts` | 30316 | `ac76f2e91ea47187` |
| `tests/anae-editor/event-connections.test.ts` | 19969 | `028a42d91549522a` |
| `tests/fixtures/plan-render/harness.ts` | 20873 | `254532849097b7bb` |

已知与旧证据的差异：`work/m1-06-repro/result.json` 记录的是更早的工作区（`validation.ts` 9004 / `renderer` 65321 / `engine` 22727 / `subgraph.ts` 49244 = `94f22436…`），本快照已因 M1-06/07b 与 M2-R-11 候选改动变化（`subgraph.ts` 现 51143 = `95f1eb11…`）。因此 m1-06 probe 的 `sourceFingerprints` 与本文 §1–§3 的旧行号只能作历史参照；引用前先按 §0.1 换算并重跑 probe。`validation.ts`、`renderer`、`engine` 的其余行号断言以本表为准。

## 附录 B · 术语

- **平铺图（flat）**：把子图定义内节点直接铺在宿主图中的等价图；本简报所有“一致”都以平铺图为参照。
- **封装图（wrapped）**：宿主图保留子图调用节点 + 定义目录，执行前展开。
- **实例路径（instancePath）**：作者图中从根调用到某层调用的 id 序列（tuple），用于唯一标识嵌套实例与反查来源。
- **展开 ID**：展开派生图中节点/连线/事件 id（`sg-`/`sgc-`/`sgi-`/`sge-` 前缀，`subgraph.ts:124-171`），不是作者数据。
- **定义版本**：`id@version` 精确引用；与 SoundGraph 0.2.0、工程 `fileVersion:4` 相互独立。
- **内容标识（assetId）**：素材原始字节的 SHA-256（`samples.ts:62-78`），v4 `assets`/`sampleBindings` 的身份。
- **13a／13b**：本简报建议把「定义内采样接入与迁移」与「sample-player 0.2 的 trigger/loop/stop」拆成两个可独立评审/提交的子阶段（同一张卡内）。
