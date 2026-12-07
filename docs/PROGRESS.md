## 2026-12-07 · M2-R-06 正式工程验收

- 第三批已获 Developer A 批准。Tech Leader 从已推送提交 26e61be 的干净副本验收，A–L 全部通过。696 项 Node、11 项 Python 契约、7 组 DSP 参考、首批 21 组等价 WAV、SDK 180 项、画布 82 项和实时试听 6 项通过。待项目负责人确认 M3 交接。 [正式验收](development/m2-r-06-final-acceptance.md)

## M2-R 第三批公共契约批准

- Developer A 批准公共 SDK、嵌套版本和撤销语义、默认保留 v4 旧定义格式，以及可选的子图内部布局字段。接受旧版 Studio 另存会丢失内部布局的兼容边界。 [评审记录](development/m2-r-third-batch-closeout-review.md)

## 2026-12-07 · M2-R 第三批收尾独立复验

- 独立复验四种跨入口撤销重投组合，旧命令均拒绝，声源保持 220 Hz。普通 Studio 直接另存和移动节点后另存均保留 0.1.0 定义，固定旧读者与当前 Studio 重开成功，WAV 一致。M2-R-14d、14e 技术复验通过。
- Node 696/696、Python 契约 11/11、类型检查、构建、SDK、画布和前两批回归通过。第三批公共契约评审待确认。本批未提交、未推送，正式 M2-R-06 待前置。 [收尾独立复验](development/m2-r-third-batch-closeout-review.md)

## 2026-12-07 · M2-R-14d／14e 进行中

- 14d：文档入口登记图命令并在预检和提交时拒绝撤销过的 ID。`node --test --test-isolation=none tests/anae-editor/subgraph-version-guards.test.ts` 5/5，含四种入口组合、重放、状态不变和新 ID；多步撤销与 redo 未扩展。独立复验及契约评审待完成。
- 14e：Studio 打开、会话和另存传递原始定义格式信息。真实浏览器无编辑另存后 0.1.0、素材数 1，固定发布读者和 Studio 重开成功，原文件哈希未变；原始与另存 WAV SHA-256 均为 `8c7c4dc9b740975fe93780053b09edca515a294854d007aa341358e3dd4cacb6`。证据 `work/batch3-20261206/evidence/tl-studio-legacy-save/`。无关编辑另存、0.2/0.3、13e 和前两批完整回归尚未复跑，不能视为交付完成。
- 全量 Node 696/696、Python 契约 11/11、两项类型检查及编辑器构建通过。未提交、未推送。

## 2026-12-06 · M2-R 第三批复验返修 M2-R-14b／14c／10a

- 读取 GitHub `soundgraph` 与本地基线（均为 `faf624b`），保留工作副本既有未提交改动，复制 TL 第三批独立复验记录与两个探针到工作区。返修顺序按 14b → 14c → 10a；未提交未推送。
- M2-R-14b：复现 Outer@0.1.0→Inner@0.1.0 时 `definition.edit`/`definition.put` 同版改输出成功（220→440 Hz）；改为按主图可达定义闭包保护（直接 + 嵌套递归），两入口均 `LOCKED_SCOPE`、失败状态不变，展示元数据可原地改，显式新版本 + `call.upgrade` 可用。撤销改为恢复内容但 graph/definition 修订单调推进，并作废被撤销 editId/commandId：旧 editId、旧修订请求、旧图命令均拒绝重新写入，新修订新编辑可提交；覆盖图/定义操作、重放、冲突、原子回滚。TL 原探针适配后 11/11 通过，专项 4 项。
- M2-R-14c：默认 v4 另存保留未迁移定义原 schemaVersion/形状；解析仍返回归一视图，原始形状存 in-memory `definitionFormats`（不落盘、workspace 透传），显式 `migrateDocumentDefinitions()` 才归一。固定旧读者 12/12 矩阵：0.1.0 原文与另存均被 published `50cc31d7`/previous `2a0de26` 接受；0.2/0.3/13e/13c/13d 展开图、素材、采样槽、handle、源文件 sha 保持；Chrome formal 8/8 对 WAV 字节相同；14a 证据按保留规则重生成。
- M2-R-10a：SDK 新增可选 `definitionLayouts` v4 字段（严格校验、仅非空写出、旧文件不新增、未知字段仍拒）；画布新增 `definition-layouts.ts`，按定义版本保存/恢复内部节点布局，退出保存写新版本 key、旧版本不变、主图 layout 不变；v4 打开恢复。TL 布局探针修复后 82/82，当前版本 0.1.3 重开 (341,147)、旧版本 0.1.0 (220,60)，补充探针 12/12；旧读者接受含字段文件但自身另存丢弃，已写兼容提案。
- 回归：Node 695/695、Python 11/11、契约 TS/`vue-tsc`/`build:editor` 0；M2-R-14 消费者 21 WAV/180 检查、14a 8/8、14c 12/12 与 8/8 WAV、14b 11/11；M2-R-10 原 82/82 + 10a TL 82/82 + 补充 12/12；首批 21 组 allPassed、差异 0；第二批全部回归 allPassed。任务卡/索引/STATUS/PROGRESS/交付包已回填，待 Tech Leader 复验与 Developer A 评审后统一提交。


## 2026-12-06 · M2-R 第三批 M2-R-14／14a／M2-R-10 候选交付

- 从 GitHub `soundgraph` 分支最新引用建立独立副本 `work/anae-batch3-20261206`：基线 `faf624b9d0ac444f3c67ce5439b4658a795643cd`（包含第二批验收与 13e），工作树干净，origin 指向 `cks-aoba/ANAE_Studio`；本机无 git 可执行文件，未提交未推送。开始前复跑基线 Node 622/622、Python 11/11、vue-tsc 0。
- M2-R-14：`packages/sdk` 加性新增子图创作（`wrapSelection`/定义编辑/复制/版本升级）、`SubgraphWorkspace` 文档事务（图+定义原子提交、修订冲突、幂等、草稿预检、一步撤销）、公共 v4 读写与素材解析、统一目录 `listUnifiedModuleCatalog`、分层查询 `createSubgraphQuery`、公共 plan 渲染/试听注入与 PCM16 WAV 解码；独立消费者 `examples/subgraph-sdk/` 只 import `packages/*` 重建 A–I 代表图。Chrome 158 离线 48 kHz：21/21 WAV、180/180 检查通过（B/D/E/F/G 封装与平铺 sha 相同；H 两实例峰值比 2.000；I 分路相加最大 1 LSB；combined 覆盖音频/控制/事件/嵌套/内部采样）。事件轨迹记录两条 gate 打开均调度在 0.05 s；事务测试覆盖升级不静默改旧实例、`REVISION_CONFLICT`、重放、撤销、锁、原子回滚、草稿预检。专项 30/30；全量 Node 678/678、Python 11/11、类型/构建 0。
- M2-R-14a：集成复验发现公共 `parseV4Project` 拒绝已批准的旧定义 v4（0.1.0 顶层 `output`、端点 `targets`）。修复为按 soundgraph 归一语义接受 0.1.0/0.2.0/0.3.0 已批准形状、未知字段仍拒绝；写出以归一形状为规范（0.1.0 定义语义等价升级 0.2.0，0.3.0 保留 samples）。8 个真实夹具公共读/读→写→读全等/现有 app reader 接受/展开图逐字段相同全部通过；Chrome formal 原文与往返 WAV sha 相同（`62377316…`、`1f30d35d…`）；21 份 M2-R-14 WAV 重跑后 sha 与修复前一致。
- M2-R-10：`subgraph-adapter.ts` 作为唯一公共 SDK 接线点，新增 `SubgraphPanel.vue` 与内部编辑状态机；普通画布常显封装/导入/子图面板，支持 0.2.0/0.3.0 封装、导入校验、定义与实例查看、进入/退出内部编辑（新版本+显式升级实例）、端口与内部映射、公开参数、嵌套与递归拒绝、内部采样绑定、三类信号接线、试听、v4 统一另存、v3 迁移与有损拒绝、图+目录撤销、失败保留。历史「导入子图后宿主采样失声」：导入前后/撤销后 WAV 逐字节一致 `8c7c4dc9…4cacb6`，绑定与定义素材表不变，Node 负例证明两参重建会失声；采样播放器 0.1.0/0.2.0 可区分并按版本放置。真实点击探针 `probe-m2r10-canvas.mjs` 82/82 通过（P0–P13），21 份页面 WAV；离线 formal 渲染与页面渲染逐字节一致；全量 Node 676→最终 678/678、vue-tsc 0、build 0。
- 整批回归：首批 21 组 WAV 对照 allPassed、差异样本 0（48 请求/45 WAV、3 个预期拒绝）；第二批 M1-06、M2-R-11、12a、13a、13b、13c、13d、13e 与固定旧读取器矩阵全部 allPassed（13a/13b 输入 WAV 用既有确定性 builder 重建后复跑）。
- 交付：`work/batch3-20261206/{README.md,proposals,evidence/m2r14,evidence/m2r10,brief,tools,git-state}`；任务卡、任务索引、STATUS/PROGRESS、契约候选章节已回填；未提交未推送。待 Tech Leader 独立复验与 Developer A 契约评审后由 Tech Leader 提交，随后做 M2-R-06 干净副本正式验收。


# 进度

## 2026-12-06 · M2-R 第二批验收与 SoundGraph 分线

- Developer A 批准第二批公共契约，13e 及第二批独立复验通过。622 项 Node、11 项 Python 契约、类型检查、构建和首批 21 组 WAV 对照通过。
- 建立 `soundgraph` 功能分支，继承首批提交并同步 `main` 的 README 和标志。第二批统一交付到该分支。从 M2-R-14 继续，原真实模型分支保留历史。 [独立复验](development/m2-r-second-batch-closeout-review.md#2026-12-06--13e-独立复验与第二批批准) · [分支对照](development/github-branches.md)

## 2026-12-06 · M2-R-13e 素材标识解析

- 原始声明解析一次后保留该素材，归一后的子图槽和运行时表都使用它的内容标识。只使用当前 v4 文件已经核对的素材。
- 回归测试原先失败，修复后通过。真实 Chrome 验证两份素材同时播放、交换声明顺序、普通打开、离线渲染、另存和干净页面重开。源工程哈希一致。
- 621 项旧测试和 1 项新增回归通过，11 项 Python 契约、类型检查和构建通过。提交给 Tech Leader 独立复验，公共契约待 Developer A。 [13e 交付证据](../work/batch2-20261206/evidence/m2r13e/README.md)

## 2026-12-06 · M2-R-13d 内嵌素材旧标识重映射

- 工作副本 `work/anae-batch2-20261206`，基线 `2a0de26`（本机无 git；未提交未推送）。按 Tech Leader 第二批收尾独立复验处理 13d。
- 复现 TL 探针：嵌入素材与子图采样槽同时改为旧声明标识后，普通打开误报定义内部素材缺失，冷/热渲染均 INVALID_GRAPH（`a / hit`），内容标识对照正常。
- 根因：`loadProjectAssets` 的 resolved 映射以声明 ID 为键，槽 remap 成内容 ID 后查同一映射会漏。修复 `resolveFormalProjectSampleUsage`：用本文件 resolved 值建内容 ID 索引，查找顺序“本文件声明 ID → 本文件内容 ID”，不读会话缓存（13c 规则保持）。
- 验证：旧标识工程普通打开、formal 渲染、另存 v4、干净页面重开 WAV 与内容标识对照逐字节一致（`32af584f…`）；同内容多标识只登记一个内容 ID；嵌套采样槽与旧 v4 宿主绑定归一；真正缺素材冷/热诊断逐字段一致；原文件 sha256 不变。证据 `evidence/m2r13d/`（formal 5/5、UI 13/13、TL 探针修复后同 sha、缺素材冷/热 13c 规则重跑）。
- 回归：Node 621/621、Python 契约 11/11、vue-tsc 0、build 0；四卡证据重跑全部 allPassed；首批 21 组 WAV 对照 allPassed、差异样本 0（48 请求/45 WAV、3 个预期拒绝）。任务卡/索引/契约候选/STATUS/PROGRESS/交付包已回填；待 Tech Leader 复验与 Developer A 评审后统一提交，再进入 M2-R-14。


## 2026-12-06 · M2-R 第二批收尾四卡（M1-06 订正／12a／13b／13c）

- 工作副本 `work/anae-batch2-20261206`，基线 `2a0de26`（本机无 git，dulwich 读取；未提交未推送）。按 Tech Leader 第二批独立复验记录处理四张收尾卡。
- M1-06 目录订正：枚举脚本从实际注册来源生成分组，修正 23/3 硬编码与 event-source 误归类；当前 24 个内建模块 ID + 3 个随附插件 = 27 个模块 ID（28 个注册定义），`groups`/`reconciliation` 与目录测试来源对账通过。
- M2-R-12a：复现 10 层链随目录顺序变结果的缺陷；展平定义记录子树高度，缓存/兄弟复用时按当前实例深度重新核对；9 层边界两种顺序允许、10/12 层一致拒绝，自定义 maxDepth 与兄弟共用依赖覆盖；原 5 组 WAV 对照保持。
- M2-R-13b：提案后实现 `anae.sample-player@0.2.0`（start/stop event、loop 0/1）；普通图与 0.3.0 子图内两实例独立开始/停止/循环/复播，一个停止另一继续；两次冷会话各 10/10 WAV、跨会话 sha 全同；旧 0.1.0 工程 hash 不变；事件轨迹 27/27、WAV 分析 19/19、专项测试 13 项；模块目录 28 定义/27 ID，0.2.0 登记 limited。
- M2-R-13c：复现普通界面冷/热缺素材不一致；新增纯函数 `resolveFormalProjectSampleUsage`，v4 打开与 formal 渲染只从本文件素材解析；冷/热 status 与 render 逐字段相同（UI 探针 9/9），保存重开同 sha、原文件不变；多层定义+素材转移/重开 WAV 与平铺 byte-identical（15/15），多素材/立体声（2 声道 L/R 独立）、16 MB 边界（恰好接受/超限拒绝）覆盖。
- 回归：Node 616/616、Python 契约 11/11、vue-tsc 0、build 0、枚举/对账脚本 0；首批 21 组 WAV 对照 allPassed、差异样本 0（48 请求/45 WAV、3 个预期拒绝）。任务卡、索引、矩阵、契约候选章节、STATUS/PROGRESS 已回填；四卡证据与提案在 `work/batch2-20261206/{evidence,proposals}`。待 Tech Leader 复验与 Developer A 契约评审后统一提交，再进入 M2-R-14。


## 2026-12-06 · M2-R 第二批 M1-06／11／12／13 候选实现与交付

- 独立工作副本 `work/anae-batch2-20261206`：从最新远端提交 `2a0de26`（cks-aoba/ANAE_Studio origin）克隆，工作树干净，基线记录 `work/batch2-20261206/baseline.json`；旧工作区与并行改动保留。本机无 git 可执行文件（dulwich 读取 refs/status），未提交未推送。
- M1-06：新增内建 `anae.event-source@0.1.0`（确定性定时触发，无载荷）；Gate 同时消费时间线 trigger 与事件连线；离线渲染、试听、时长分析共用同一事件列表；同刻顺序（时间线先、连线后）、重复、扇出一源多目标、停播/复播；越界时间/错误来源/未连接/事件 payload 定位诊断。事件轨迹 12 项检查、Chrome 3 组 WAV byte-identical；模块目录 26→27（plan 9 verified／0 limited／18 unverified），gate limited→verified。
- M2-R-11：事件跨子图边界（外部→内部、内部→外部、子图→子图）；timeline 指向 call 事件输入重写为内部事件（稳定 `sge-` id、顺序保持）；4 组 WAV byte-identical、轨迹一致、v4 保存重开与试听复播通过。
- M2-R-12：精确 `id@version` 解析 + 自底向上展平多层子图；`subgraphNodeId` 单层公式不变；公开参数 scale/offset 与 envelope 逐层复合，控制/事件跨层解析；新增 `expandSubgraphsWithSources`／`SubgraphNodeSource` 反查；默认限制 maxDepth 8／每定义 400 节点／总 2000，递归/循环/版本缺失/超限定位诊断；5 组 WAV byte-identical，参数/包络/兄弟隔离断言与失败样例符合预期。
- M2-R-13（13a）：子图定义升 0.3.0 并携带 `samples[]`（assetId 内容身份），工程保留 v4；展开注入会话 handle，引擎四入口支持 `sampleAssets`；v4 读取/另存/重开与素材依赖闭包接通。旧读取器实跑矩阵：published 50cc31d7 与基线 e0ea0394 对 0.3.0 明确 `INVALID_SCHEMA`、旧 v4 均接受；0.2.0+samples 会被上一批读取器静默丢字段（关键反例）。真实 Chrome 两次独立冷会话各 8/8 渲染：wrapped=flat、另存重开、跨冷会话 sha256 全同；两实例合并与单独相加最大 1 LSB。**13b `anae.sample-player@0.2.0` start/stop/loop 未实现**，没有播停/循环/复播 WAV 证据，如实标注。
- 回归：Node 595/595、Python 契约 11/11、`vue-tsc` exit 0、`npm run build:editor` exit 0、目录枚举/实测对账脚本 exit 0；首批 21 组 WAV 对照（07 批 11 + 08 批 10）全部 allPassed、差异样本 0。
- 交付与待评审：`work/batch2-20261206/README.md` 汇总四卡复跑命令、正反例、实际读数、证据与未覆盖项；四份提案分别交 Developer A 评审（事件语义、子图事件边界、嵌套与版本、内部采样与迁移）。待 Tech Leader 独立复验后统一提交并推送，再进入 M2-R-14。


## 2026-12-06 · M2-R 首批公共契约批准

- Developer A 批准空接混音器的执行规则、声道声明验证范围、共享控制目标兼容和目录路径冲突规则。技术复验已通过，首批由 Tech Leader 在功能分支提交。第二批从 M1-06 开始。 [批准记录](development/m2-r-first-batch-review.md#developer-a-公共契约批准)

## 2026-12-06 · M2-R 07b／09b 第二轮独立复验

- 音频执行通过。普通画布打开空接混音器，试听、渲染和时长分析返回同一条定位诊断。只接一路、固定内部来源可发声，悬空混音器未影响正常声路。
- 工程兼容通过。新读取器可读并重开新旧定义的 v4，已推送的旧读取器会明确拒绝新版定义。
- 公共查询通过。08a 的双目标、兼容与只读结果通过。09b 的冲突诊断、匹配证据边界和 26 模块对账通过。本次复验结束时，公共契约评审留待 Developer A。
- 交付快照通过 566 项 Node。以 `d5ee641` 为底的功能分支副本通过 552 项，排除了 14 项并行 Agent 测试。两份均通过 11 项 Python 契约、类型检查和编辑器构建，各生成 45 份 WAV，3 个预期拒绝，21 组对照差异样本为 0。
- 复验结束时首批等待契约评审。第二批顺序为 M1-06 → M2-R-11 → M2-R-12 → M2-R-13。 [独立复验](development/m2-r-first-batch-review.md#2026-12-06-第二轮独立复验)

## 2026-12-06 · M2-R 07b／09b 返修与交付

- 分支 `agent-real-model-validation`，规划基线 `57f0dac`。本机无 git 可执行文件：本地 HEAD 与跟踪引用 `origin/agent-real-model-validation` 均为 `57f0dac`（复验文档提到的已推送快照 `d5ee641` 未在本地 refs 中）；未提交未推送。工作区保留并行未提交改动。
- M2-R-07b：严格展开（渲染、试听、时长分析共用）新增可达 mixer 来源检查，活动输入槽没有真实来源时返回定位到子图实例、内部 mixer 与相关外部输入口的 `INVALID_GRAPH`；画布/v4 打开继续允许暂时未接线，悬空且不可达的 mixer 不影响执行准备。复现探针修复前在时长分析返回渲染器内部 ID，修复后返回 `Subgraph call call internal mixer mix has no connected audio source; input port(s) audioIn, extraIn are unconnected…`。只接一路、固定内部来源两组 WAV 与平铺逐字节一致；全部空接在渲染批次按预期拒绝，v4 工程仍可打开。
- M2-R-09b：运行时后端 ID 已隐含执行路径时，显式 `conditions.path` 必须一致；冲突返回 `unverified / path-conflict` 和可定位 `diagnostic`，不返回证据或验证结论。家族加路径、运行时 ID 自动定位、未测条件 `scope-not-covered` 与 26 模块对账保持；`UnverifiedReason` 增加 `path-conflict`，查询与目录条目增加 `diagnostic`（加性候选）。用同时具备 plan/legacy 测量（legacy 为注入测试数据）的目录覆盖一致选择、家族加路径、冲突与缺测条件。
- 复跑读数：Node 566/566、Python 契约 11/11、`vue-tsc --noEmit` 退出 0、`npm run build:editor` 退出 0；Chrome 158 离线 WAV 45 份（07 批 28 请求/26 WAV、08 批 20 请求/19 WAV），3 个预期拒绝（全部空接混音器、必选音频缺线、必选控制缺线），21 组对照（原有 19 组 + 新增 2 组混音器正例）差异样本均为 0；`enumerate-registry.mjs` 与 `check-measured-cases.mjs` 退出 0。
- 待复验与评审：Tech Leader 复验 07b/09b 与本批回归；Developer A 评审执行准备诊断、路径冲突状态与既有候选字段。通过后统一提交并推送，再启动 M1-06 普通节点事件执行。

## 2026-12-06 · M2-R 首批返修独立复验

- 独立复跑 564 项 Node、11 项契约、编辑器类型检查及构建。43 个实际渲染请求产生 41 份 WAV，2 个必选端口缺线按预期被拒绝，19 组对照差异样本为 0。
- 08a 查询技术复验通过。07a 的混音器所有可选输入都为空时，执行准备才失败，转 07b。09a 的后端 ID 与执行路径明确冲突时可以返回另一条路径的证据，转 09b。首批候选未提交，Developer A 评审保持待办。 [验收与复现](development/m2-r-first-batch-review.md#07a08a09a-独立复验)

## 2026-12-06 · M2-R 首批 07a／08a／09a 返修与交付

- 分支 `agent-real-model-validation`，基线 `57f0dac`，HEAD 未变；本机无 git 命令，未提交未推送。工作区保留并行未提交改动，本批文件级范围与证据见 `work/m2-r-07-09/README.md` 和 `work/m2-r-07-09/git-state/batch-changes.json`。
- M2-R-07a：定义校验新增内部输入占用表，两个外部输入绑定同一单源目标时拒绝并点名两个端口与目标；一个输入映射多个不同目标保留。新增经验证的未连接输入能力表（mixer 空槽 = 静音，至少一路保持连接），可选音频输入指向 filter／gain 等需信号端口时拒绝并点名外部端口；必选未接回归保留。Chrome WAV 可选输入空槽正例与平铺逐字节一致，v4 保存重开展开一致；失败样例 `shared-internal-target`、`optional-input-requires-source`。
- M2-R-08a：公共查询 `GraphQueryControlLink` 新增 `targetRoutes`，逐目标返回局部节点、端口与参数，`targetThrough` 兼容保留；共享控制一 LFO 驱动 gainA／gainB 的查询返回两个目标、共享来源身份，只读冻结；一对一、跨实例、同速独立控制器与 10 组 WAV 对照复跑通过。
- M2-R-09a：目录区分后端家族 `webaudio` 与执行路径 `legacy`／`plan`，测量证据按实际路径归属（M2-R-01／02b 归计划路径），跨路径返回 `path-not-covered` 不借用；`limited` 必须有匹配测量并附证据 ID、测量范围与限制，gate 为受限且已测正例、lowpass 为反例；26 模块对账保留，`plan` 7 verified／1 limited／18 unverified、`legacy` 26 unverified。首批交付包 README 重建为 UTF-8，并注明含预期拒绝样本的渲染批次返回退出码 1。
- 复跑读数：Node 564/564、Python 契约 11/11、`vue-tsc --noEmit` 退出 0、`npm run build:editor` 退出 0；Chrome 158 离线 WAV 共 43 个渲染请求（07 批 23、08 批 20），按预期各拒绝 1 个必选端口缺线样本，其余 41 份 WAV 全部产生；07 的 9 组、08 的 10 组对照（含原有 18 组）差异样本均为 0；渲染装置容差自验通过。
- 待复验与评审：Tech Leader 独立复验本批与 19 组 WAV 对照；Developer A 评审子图定义单源占用与可选输入规则、声道声明范围、`targetRoutes`、执行路径与目录状态形态。通过后统一提交并启动 M1-06。

## 2026-12-06 · M2-R 首批独立复验

- 独立副本复跑 18 组 WAV 配对、26 模块目录对账、M1-06 复现的 13 项断言，以及 559 项 Node、11 项契约和编辑器构建。
- 新负例确认重复映射的输入及缺信号的可选端口在定义校验阶段未被挡住，共享控制的公共查询遗漏内部目标，模块目录证据没有保留实际执行路径。新增 07a、08a、09a。修复两张任务计划的编码，评审与独立复验结束后再提交首批候选。 [验收记录](development/m2-r-first-batch-review.md)

## 2026-12-06 · M2-R 首批 07/08/09 候选交付与 M1-06 最小复现

- 分支 `agent-real-model-validation`，基线 `57f0dac`；本机无 git 命令，未提交未推送。工作区保留上一批并行改动，本批文件级改动范围与证据单独列在交付包。
- M2-R-07：子图定义单独升 0.2.0（多路 Audio／Control／Event 端口、稳定 ID、显式内部映射、必选／可选、声道声明）；SoundGraph 保持 0.2.0，0.1.0 定义只读适配，v4 封装保留（旧读取器实测明确拒绝新定义、不丢数据）。Chrome 158 离线 WAV：零输入声源、滤波→失真→延迟链与尾音、混响链、多输入多输出、改显示名、v4 保存重开、旧定义均与平铺参考逐字节一致；新增 15 项测试。提案 `work/m2-r-07-09/proposals/port-model-and-migration.md`。
- M2-R-08：控制输入进子图、内部 LFO 驱动外部节点／另一子图、一个输入扇出多个内部目标、共享控制驱动两实例、两只同速独立控制器；公开参数直接与线性多目标映射，宿主自动化按同一线性关系映射，执行顺序固定为「默认值 → 公开值 → 实例自动化 → 控制调制 → 重新准备式实时改参」。WAV 对照全部逐字节一致，两路控制器幅度调制比 0.803／0.108；新增 15 项测试。提案 `work/m2-r-07-09/proposals/control-and-public-parameters.md`。
- M2-R-09：从真实注册入口枚举 26 个模块（23 内建 + 3 个随附波形插件），矩阵与公共行为记录补齐；8 个有数值证据返回 `verified`，18 个如实返回 `unverified / no-matching-measurement`；新增公共 `listModuleCatalog` 与自动比对测试。矩阵 `docs/development/module-catalog-matrix.md`，原始枚举 `work/m2-r-09/`。
- M1-06 最小复现：本地事件生产者定义可写、可过图校验、可进执行计划，但 Web Audio 编译链没有节点级事件通路；Gate 只调度指向自身的时间线 trigger，plan 路径把事件生产者当音频依赖报无 renderer。平铺探针 13 项断言通过，期望轨迹与失败图见 `work/m1-06-repro/`。
- 本批复跑读数：Node 559/559、Python 契约 11/11、`vue-tsc --noEmit` 退出 0、编辑器构建通过；Chrome WAV 装置按 0.01% 样本／1 LSB 容差自验通过，trial 展开三条逐字节一致。全套命令与文件清单见 `work/m2-r-07-09/README.md`。
- 待 Developer A 评审：子图定义 0.2.0 字段与迁移、`PortDefinition.channels` 加性字段、控制组合规则与执行顺序、查询新增字段、模块目录状态含义。评审通过且 Tech Leader 复验后统一提交并启动第二批（M1-06 → M2-R-11 → M2-R-12 → M2-R-13）。

## 2026-12-06 · 扩大 M2-R 子图验收范围

- 项目负责人把多路音频、双向控制与事件、嵌套和内部采样纳入 M2-R。保留全量 DSP 核查，公共 SDK 与普通画布按完整子图能力验收。任务扩为 07–14，新增 M1-06 修复普通节点间的事件执行，06 统一验收。
- 已核对当前子图和 Web Audio 源码，写入缺失能力、兼容提案和 A–L 验收矩阵。首批 07、08、09 待开工，本轮只更新范围和文档。 [实施与验收](development/m2-r-subgraph-implementation.md)

## 2026-12-06 · 确认 M2-R 剩余范围

- 已新增四张开发卡。M2-R-07 补子图音频输入输出，08 补外部共享控制，09 核查全部 DSP 模块的发现与行为说明，10 补普通画布操作并修复导入子图后原素材丢失。当前 Studio 注册 26 个模块，候选行为目录只有白噪声与短噪声两条，完整核查仍待做。 [本批任务](development/tasks/plan/m2-r-soundgraph.md#本批任务)
- 四张卡完成后，06 统一验收公共 SDK、格式与素材兼容、普通界面和确定性 WAV。M2-R 尚未完成验收。M3 在交接后先做返修前后的建图难度与三种建图方式对照。 [M3 任务](development/tasks/plan/m3-text-agent.md)

## 2026-12-06 · v4 工程接入普通「打开」

- 项目负责人确认普通入口。Studio 5173 的 32 项浏览器检查通过，覆盖 v4 双实例与素材工程的打开、另存、重开和旧格式分流。519 项 Node、11 项 Python、类型检查及编辑器构建通过。M2-R 正式验收等待 Developer A 的公共 SDK 与素材身份评审记录。 [普通入口验收](../work/m2-r-v4-default/README.md)

## 2026-12-06 · M2-R-05f 独立验收

- 冷、热和另存重开的素材绑定及实际 WAV 核对通过，05f／05d／05e 分别通过 15／13／12 项界面检查，9 份 WAV 与交付逐字节一致。519 项 Node、11 项契约、类型检查及构建通过。默认入口仍提示走试用入口，M2-R 正式验收等待评审与正常入口复跑，未提交或推送。 [独立验收](../work/tech-leader-m2r-f/review.md)

## 2026-12-06 · M2-R-05f v4 同内容多标识绑定

- `loadProjectAssets` 按内容标识去重解码与登记，再为每个声明 ID 写入解析结果；同一文件内两个占位标识指向同一段 WAV 时，两个采样节点都绑定到同一内容素材。校验顺序仍是先核对内容再复用缓存。
- 原失败文件在冷、热会话都能打开、渲染与另存：素材数 1、另存 1 份素材、两个绑定都指向内容标识，重开 WAV 与冷会话逐字节相同，原文件哈希不变；15 项自动检查通过。05d 原驱动的两条断言改为核对素材字节与内容标识，直接运行退出 0；05e 串音、错误标识拒绝与 05b 的 v1／v2、有损 v3 复跑通过。 [修复与读数](../work/m2-r-05f/README.md)

## 2026-12-06 · M2-R-05e 独立验收

- 519 项 Node、11 项契约、类型检查和编辑器构建通过。原 A→B 串音复验及 12 项界面回归通过。原 05d 脚本的占位 ID 断言失败，独立副本按候选内容标识规则复跑 13 项通过。追加的同内容多标识文件在干净会话打不开，有缓存才可渲染，转 05f。M2-R 未完成，未提交或推送。 [独立验收及复现](../work/tech-leader-m2r-e/review.md)

## 2026-12-06 · M2-R-05e v4 素材身份与缓存复用

- 素材缓存改为按实际字节复用：v1／v2 要求声明 ID 与内容一致且缓存字节相同才复用，否则拒绝并指出素材名；试用 v4 的占位 ID 按内容标识登记，打开流程在内存中把绑定改到内容标识并提示，原文件不变。
- 原复现脚本由退出 1 变为退出 0：A→B 同标签页时 B 播放并另存自己的 880 Hz 素材，WAV 与干净会话逐字节相同。12 项自动回归覆盖同 ID 同内容复用、预热缓存的错误标识拒绝、拒绝后工程与未保存改动保留；05d 干净会话往返与 05b 的 v1／v2、有损 v3 复跑通过。 [修复与读数](../work/m2-r-05e/README.md)

## 2026-12-06 · M2-R-04d、05d 独立验收

- 04d 的只读查询、内建目录和 LFO 对照通过。05d 的干净会话往返通过。追加用例发现，同一标签页打开素材标识相同的两个工程时，第二个工程播放并另存了第一个工程的素材，转 05e。519 项 Node、11 项契约、类型检查及编辑器构建通过，7 份回归 WAV 与交付逐字节一致。M2-R 未完成，功能分支未提交或推送。 [独立验收及复现](../work/tech-leader-m2r-d/review.md)

## 2026-12-05 · M2-R-05d v4 素材与绑定往返

- 隔离 v4 入口复用编辑器的素材解码与绑定逻辑：打开时加载内嵌素材、替换采样句柄并用带绑定的试用引擎打开；另存时按绑定收集素材重新编码，`assets`、`sampleBindings`、`nodeNames`、`layout`、`subgraphDefinitions` 一并写回。13 项界面检查通过：新会话打开即可渲染，干净会话重开后 WAV 与首次打开逐字节相同，原文件哈希不变；坏绑定与坏素材都给出可定位提示并保留当前工程。无素材双实例、v1／v2 读取与有损 v3 拒绝复跑通过。 [修复与读数](../work/m2-r-05d/README.md)

## 2026-12-05 · M2-R-04d 行为查询只读与目录接入

- `queryModuleBehavior` 的五个返回状态全部先深拷贝再深度冻结，`behavior`、证据、`scope`、`measuredScopes`、`limitations` 与 `evidenceIds` 不再指向输入目录；原复现脚本由退出 1 变为退出 0。公共 SDK 新增 `describeModuleBehavior` 与内建目录 `builtinModuleBehaviors`，白噪声与短脉冲在 Web Audio 离线 48 kHz 单声道返回 `verified`，其他后端、实时、44.1 kHz、立体声不借用证据。7 次改写全部被拒，目录与下一次查询不变；共享／独立 LFO、事务与两份 WAV 复跑通过。 [修复与读数](../work/m2-r-04d/README.md)

## 2026-12-05 · M2-R-03c、04c、05c 独立验收

- 515 项 Node、11 项契约、类型检查、编辑器构建和七个交付驱动通过，9 份 WAV 与交付逐字节一致。03c 候选复验通过。追加用例发现，SDK 行为查询返回可改写原目录的引用，隔离 v4 另存会清空素材与绑定。分别转 04d、05d，M2-R 正式验收与提交等待返修和评审。 [独立验收](../work/tech-leader-m2r-c/review.md)

## 2026-12-05 · M2-R-05c v4 正式工程入口（候选）

- v4 的打开、另存与重开已接到编辑器，但只在 `?trial=subgraph` 隔离入口生效，正常入口提示切换等待 ADR 0005 确认。真实界面回归：打开双实例 v4（修订 1），改 `pulse-a.intensity` 0.5→0.7（修订 2），另存 v4 并重开，11 项检查通过；另一实例 0.35 不变，右声道 0 个样本变化，左声道 1.40 倍，重开后 WAV 与编辑后逐样本相同，原始文件未改写，v1 仍可读。 [入口与评审材料](../work/m2-r-05c-v4/README.md)

## 2026-12-05 · M2-R-04c 公共模块目录与结构查询接入

- 公共 SDK 新增 `createGraphQuery`、`queryModuleBehavior` 与 `executionCapabilities()`，类型加在 `packages/contracts/src/query.ts`；查询结果深拷贝并深度冻结。外部调用方只依赖公共包，从空图用 `graph.apply` 重建共享与独立 LFO 参考图，两份 WAV 与 04 参考逐字节相同；声明式示例展开为同一批 15 条操作；事务回归通过，6 项公共测试随 `npm test`。 [接入与读数](../work/m2-r-04c-sdk/README.md)

## 2026-12-05 · M2-R-03c 补值接入与定时改参语义

- 执行准备入口确定为 `prepareExecutionPlan`，分析、试听、导出与渲染共用；普通保存继续写作者图。四份 WAV、编辑器改值与撤销、子图与 Legacy 边界复跑通过。
- 定时改参：图校验、工程打开与 `timeline.add` 都给出一致诊断「Timeline parameter.set is not executable in this version; use an envelope or trigger events.」，拒绝时修订与图不变；触发与包络两条正例通过；契约文档、`executionCapabilities()` 与校验共用同一句。 [语义与复跑](../work/m2-r-03c-timing/README.md)

## 2026-12-05 · M2-R 返修分工与编号

- Developer B 从 M5 参与 Studio 开发。M2-R 的独立复验由 Tech Leader 负责，Developer A 提交公共接口评审。下一批顺序为 M2-R-03c → M2-R-04c → M2-R-05c。新返修从 a 开始，之后逐轮递增；已有记录沿用旧编号。 [本批任务](development/tasks/plan/m2-r-soundgraph.md#本批任务)

## 2026-12-05 · M2-R-06 独立验收结果

- M2-R-04b 与 M2-R-05b 候选复验通过。Chrome 的 DSP 基线、模块目录、补值、查询及子图共 35 份 WAV 与交付逐字节一致。509 项 Node、11 项 Python 契约、类型检查与编辑器构建通过。公共 SDK 接入、执行准备与时间控制语义、v4 格式评审和 Developer B 独立复核未齐，M2-R 未完成，工作区保留待验交付。 [独立验收记录](../work/m2-r-06-acceptance/independent-review.md)

## 2026-12-05 · M2-R-06 独立验收准备

- 汇总 01–05 的复跑命令、证据路径和逐项结果：模块行为目录、时间与控制、公共 SDK、子图与重开、旧工程、事务保护六项都有实际读数。未通过清单 8 项，全部属于待评审或待实现，每项写明复现办法、负责人和所需评审。 [验收清单](../work/m2-r-06-acceptance/README.md)
- 本批统一回归：509 项 Node、11 项 Python 契约、契约类型检查与编辑器构建通过；M2-R-03b、04、05 的 Node 与浏览器驱动全部退出 0。A、B 正式评审与 Developer B 的 M2-R-01 独立复跑按原流程完成后再作正式验收。

## 2026-12-05 · M2-R-05b v4 交付与迁移回归

- v4 流程并入 `work/m2-r-05-subgraph/` 复跑入口：写出编辑后的 v3 与迁移后的 v4，迁移后作者图、布局、定义目录逐字段一致，实例参数 `pulse-a` 0.5／660、`pulse-b` 0.35／330；v4 重开后展开图相同，渲染 WAV 与编辑后的 v3 逐字节相同。
- 旧格式与有损样例改用本目录 `fixtures/` 自带文件，干净检出可复跑；有损 v3 拒绝保留节点位置 `graph.nodes[5] (sample-lossy)`。 [闭环与读数](../work/m2-r-05-subgraph/README.md)

## 2026-12-05 · M2-R-04b 查询结果只读

- 查询结果改为深拷贝并深度冻结，节点参数、端口、连线、输出、声层、路径和公开参数都不再指向原图或模块目录。7 次越权写入全部被拒，原图、目录和修订不变；独立复现脚本由退出 1 变为退出 0。
- 共享／独立 LFO 查询、两份 WAV 与六项事务回归保持不变。 [只读回归](../work/m2-r-04-query-sdk/README.md)

## 2026-12-05 · M2-R-03b、04、05 独立验收

- 509 项 Node、11 项契约、契约类型检查及编辑器构建通过。Chrome 独立复跑的 10 份 WAV 与交付逐字节一致。补值候选的 Git 正反应用和界面撤销通过。结构查询多了一项返修，读取结果可能直接改动原图和输出，修订号未变。子图 v3 闭环通过，独立补测 v4 重开和有损 v3 拒绝也通过，交付驱动转 M2-R-05b 补齐。下一批按 M2-R-04b → M2-R-05b → M2-R-06 执行。 [独立验收](../work/tech-leader-m2-r-batch/review.md) · [本批任务](development/tasks/plan/m2-r-soundgraph.md#本批任务)

## 2026-12-05 · M2-R-05 子图与工程重开

- 复用现有子图实现与隔离候选格式，跑通「封装 → 公开参数 → 另一工程复用 → 两个实例 → 只改一个实例 → 保存重开」。`pitchHz` 映射频率，`intensity` 同时映射增益与包络首点；工程 B 的 `pulse-a.intensity` 由 0.25 改为 0.5 后，展开图中 `pulse-a` 增益与包络首点为 0.5，`pulse-b` 保持 0.35、频率 330。
- 保存重开后展开图逐字段相同，WAV 逐字节相同。实际渲染：编辑后左路 RMS 2.00 倍、右路 0 个样本变化；工程 A、B、B 编辑后、B 重开后的 4 份 WAV 全部生成。旧工程 v1 与 v2 正常读取，候选格式被默认入口拒绝；10 项拒绝样例（零输入、双输出、重复 ID、嵌套、无目标参数、缺定义、版本不符、未知版本与格式）均返回现有诊断。 [闭环与读数](../work/m2-r-05-subgraph/README.md) · [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-05-子图与工程重开)

## 2026-12-05 · M2-R-04 结构查询与编程 SDK

- 交付独立查询层：声层成员、节点与连线按稳定 ID 查询、控制源与目标（含目标参数）、到输出的音频路径与可达性。控制目标表只登记 `anae.gain.modulationIn → gain`，并用实际 WAV 核对。
- 两张参考图由 `graph.apply` 批次生成：一只 2 Hz LFO 控制两路与两只同速 LFO 各控制一路。实测包络最大／最小比：共享图 4.314／4.313、相关 1.000；两只同速 LFO 为 4.314／1.610（深度比 2.68，理论 3）。事务回归通过：锁定、锁定节点改参、旧修订、重复命令幂等、批次原子失败、改参与撤销。
- 公共 SDK 已覆盖读图、模块与端口、全部图操作、提交记录、试听与渲染；缺少校验查询、撤销入口、按属性查询、子图与公开参数查询及通用控制目标登记。 [候选、读数与复跑](../work/m2-r-04-query-sdk/README.md) · [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-04-结构查询与编程-sdk)

## 2026-12-05 · M2-R-03b 补值记录收口

- 收回 `currentExecutionPreparation()` 与 `currentExecutionFills()`，引擎不再保存跨调用补值记录。新增 `prepareExecutionPlan`，把执行计划与本次调用的补值一起返回，测试和验证脚本直接检查这份结果。
- 负例补齐：A 图分析成功且本次补值 0.018；B 图用 `durationSeconds: -1` 渲染在校验处被拒（`Render duration is outside the supported range.`），其自身补值为 0、分析仍为 0.06。另一负例确认两阶段语义：含未绑定素材的图准备成功并补值，执行仍以 `UNSUPPORTED_CAPABILITY` 失败。
- 补丁重新生成，正向应用、反向撤销与提交版 dry-run 均通过；509 项 Node 测试、四组 WAV、子图与 Legacy 边界、无输出工程、Vue 改值与 Ctrl+Z 通过。顶层补值、子图排除与 Legacy 行为保持不变。 [复跑与读数](../work/m2-r-fill-entry/integration/README.md) · [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-03b-补丁可应用与规则边界)

## 2026-12-05 · M2-R 批次编排

- 当时安排 M2-R-03b → M2-R-04 → M2-R-05 连续实施，三张卡分别保留证据。短脉冲探针、补值试作和接入候选归入 M2-R-03 的历史证据。 [时间与控制](development/tasks/plan/m2-r-soundgraph.md#m2-r-03-时间与控制)

## 2026-12-05 · M2-R-03b 独立复验

- Git 隔离基线双向应用、四组 WAV、Vue 编辑与撤销和子图排除回归通过。507 项 Node、11 项契约、契约类型检查及构建通过。追加负例复现了渲染请求在准备前报错后仍保留另一张图的补值记录，接入候选保留在本地。 [复验与收口任务](../work/m2-r-fill-entry/integration/review-03b.md)

## 2026-12-05 · M2-R-03b 补丁可应用与规则边界

- 补丁生成器改为 Git 风格 diff，处理末尾无换行并补齐新文件换行。以 `patch/engine.before.ts` 为真实基线做隔离验证：正向应用退出码 0、三份哈希与工作区一致，反向撤销退出码 0、`engine.ts` 回到基线哈希且新文件被删除；同一补丁对已提交 `engine.ts` 也可 dry-run。本机无 `git`，用 GNU patch 2.7.5 验证并给出 Git 复核命令。 [补丁清单](../work/m2-r-fill-entry/patch/manifest.json)
- 补值范围收紧到作者图顶层：先补值、再展开子图、最后建计划，子图内部漏填不再补值并返回 `INVALID_GRAPH`。全局补值读取入口收回，改为绑定 `graphId`、`revision` 与 `purpose` 的 `currentExecutionPreparation()`，准备开始与打开工程时清空，失败请求返回 `undefined`。Legacy 路径永不补值，单独有用例。
- 507 项 Node 测试（新增 13 项）与编辑器构建通过；四组 WAV 与上轮逐字节相同，试听全部正常停止；空白与无输出工程可编辑；越界、`null`、未知模块与版本仍被拒绝。Vue 界面真实「打开」工程后把增益改为 0.2（修订 1），Ctrl+Z 撤销后修订 2、增益回到 0.5、`burst.duration` 仍缺省，三次补值都是 0.018。 [复跑与读数](../work/m2-r-fill-entry/integration/README.md) · [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-03b-补丁可应用与规则边界)

## 2026-12-05 · M2-R-03 接入候选复验

- 503 项 Node、11 项契约、类型检查和编辑器构建通过。Chrome 四组离线 WAV 与交付逐字节相同，试听生命周期、SDK 逆向提交与无输出工程编辑通过。Vue 界面撤销留到回归。 [验收](../work/m2-r-fill-entry/integration/candidate-review.md)
- 候选退回 M2-R-03b。Git 拒绝解析交付的补丁，补值还会进入展开后的子图，补值清单存在跨图状态。正式接入仍待前置评审。 [返修卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-03b-补丁可应用与规则边界)

## 2026-12-05 · M2-R-03 正式接入候选补丁与回归

- 沿真实编辑器、Core、SDK 与执行计划准备候选补丁：新增 `execution-prepare.ts` 承载唯一的补值规则，`engine.ts` 新增 `planForExecution`，让时长分析、试听、导出与渲染共用同一准备逻辑；打开工程不补值，空白工程与未接输出的工程照常打开和编辑。补丁 26 行新增、8 行删除，另加 83 行新模块与 204 行回归用例。 [补丁与结果](../work/m2-r-fill-entry/integration/README.md)
- 真实链路回归：503 项 Node 测试（新增 9 项）与编辑器构建通过；四组离线 WAV 与上一轮交付逐字节相同；四例试听均正常启动、停止与关闭；空白与无输出工程可打开并编辑，分析返回现有「no output」诊断；越界、`null`、未知模块与版本在打开时被 Core 拒绝，补值不会覆盖显式值。
- 真实撤销记录：编辑增益后修订 1，`diffGraphs` 生成的撤销操作经同一条 SDK 路径撤销，修订 2，增益回到 0.5，`burst` 参数仍为空，锁与作者图不变，撤销后分析仍为 0.018，试听在编辑后的修订上正常停止。
- 保存策略一页说明：普通保存写作者图，旧宿主能打开但分析与渲染仍报现有错误；写实便携副本由用户明确触发并走一次正常提交，修订号加一、可撤销、带可见提示。正式接入等 A、B 评审与 M2-R-01 独立复核。 [保存策略](../work/m2-r-fill-entry/integration/save-policy.md) · [接入候选](development/tasks/plan/m2-r-soundgraph.md#正式接入候选与回归)

## 2026-12-05 · M2-R-03 共用补值入口试作通过

- 24 项 Node 自检与 6 项 Chrome 对照通过。4 份独立离线 WAV 逐字节相同，4 个试听会话均正常启动、停止和关闭，派生图保留锁。图缺少输出时，现有 Core 可以打开，试作若在打开时构建执行计划会拒绝。正式接入要保留编辑入口，并复验实际撤销链。 [独立验收](../work/m2-r-fill-entry/review.md) · [接入候选](development/tasks/plan/m2-r-soundgraph.md#正式接入候选与回归)

## 2026-12-05 · M2-R-03 共用补值入口试作

- 在隔离试作里做了一个共用执行准备函数 `prepareExecution`，时长分析、实时试听与离线导出都先经它取得派生执行计划。补值只对已登记的 `anae.noise-burst@0.1.0` 缺省 `duration` 生效，值来自精确模块版本的目录默认值，并记录来源 `module-catalog-default`。原图、修订号、锁与命令记录都不变。
- 实际跑通打开旧工程、分析、开始与停止试听、离线导出。漏填工程补值后分析为 0.018，导出 WAV 与显式 0.018 逐字节相同；显式 0.06 的 WAV 与上轮探针逐字节相同；锁定用例照常补值且锁保留。试听从 `running` 正常停止并把上下文关到 `closed`。越界、`null`、`NaN`／`Infinity`、未知模块与版本继续被拒，补值不掩盖这些输入。
- 保存语义对照：保留原文件时文件不变，但不支持补值的宿主仍会在分析与渲染时报错；用户显式保存时写实 0.018，重开不再补值，修订号处理仍需评审。24 项 Node 自检与 6 项 Chrome 等价检查通过。公共契约、工程保存规则与 Renderer 未改，正式接入等 A、B 评审。 [试作记录](development/tasks/plan/m2-r-soundgraph.md#共用补值入口试作) · [试作目录](../work/m2-r-fill-entry/)

## 2026-12-05 · M2-R-03 短脉冲时长探针通过

- 复跑八档输入及 20 项 Node 自检。5 份离线 WAV 与交付逐字节相同。漏填 `duration` 时打开成功、分析及渲染报错的现象再次复现。探针补 0.018 秒与显式填写等价，另验显式 0.06 秒经两候选路径的 WAV 一致。 [验收](../work/m2-r-burst-duration/review.md)
- 后续用隔离试作验证一个共用执行入口、实时试听及保存语义，正式接入依赖原接口评审。 [试作记录](development/tasks/plan/m2-r-soundgraph.md#共用补值入口试作)

## 2026-12-05 · M2-R-03 前置探针：短脉冲时长

- 固定同一张短脉冲图、节点 `burst`、种子 31415 与 48 kHz 单声道 1 秒窗口，跑了漏填、显式 0.018 秒、合法非默认 0.06 秒、越界两端与三种非有限值。漏填档图校验通过、工程能保存重开、SDK 能提交（修订 0→1，补值提交 1→2），时长分析与渲染都在编译阶段报 `INVALID_GRAPH`。越界与非有限值在打开时被拒；对合法图提交同类值时 `parameter.set` 与 `node.add` 均被拒，修订号不变。 [读数与复跑](../work/m2-r-burst-duration/README.md)
- 在隔离探针里对照两种修法。A 在执行前拒绝并指名 `burst.duration`，会挡住这类旧工程。B 在进入执行的一个明确入口按模块目录默认值补入：旧工程能打开，补值后的 WAV 与显式 0.018 逐字节相同，时长分析与导出都是 0.018 且与最后非零样本 0.01783 秒一致，合法图逐字段不变、WAV 与直接渲染逐字节相同。推荐 B，代价是补值规则须写进公共契约或在保存时写实，入口要同时覆盖打开、试听、渲染与分析。
- 交付两份最小失败图与 5 份 WAV。Node 探针 20 项自检、Chrome 探针 6 项等价检查全部通过。公共校验、默认值规则、工程格式与 Renderer 未改，等前置确认。 [对照记录](development/tasks/plan/m2-r-soundgraph.md#短脉冲时长对照) · [对照目录](../work/m2-r-burst-duration/)

## 2026-12-05 · M2-R-02b 隔离切片通过

- 8 组独立离线 WAV 与交付和上一轮实测逐字节相同。未测后端、模式、采样率和声道均未被标为已验证。隔离 17 项 TS、8 项 Python、原型类型检查及项目回归通过。公共接入待 A、B 评审及 M2-R-01 的 B 独立复跑。 [复验记录](../work/m2-r-catalog/review-02b.md)
- 短脉冲时长差距先做兼容对照。 [对照记录](development/tasks/plan/m2-r-soundgraph.md#短脉冲时长对照)

## 2026-12-05 · M2-R-02b 验证范围与行为记录返修

- 实测证据改为绑定实际后端与运行条件：每条测量记录 `backendId`、`mode`、`sampleRateHz`、`channels` 和稳定证据 ID。查询接受可选条件，只认同一后端、同一模式且覆盖条件的测量；未验证原因分无记录、后端未登记、没有匹配测量和范围未覆盖四种。独立验收的复现脚本由 `verified` 改为 `unverified`。 [提案与字段表](../work/m2-r-catalog/proposal/module-behavior-catalog.md)
- 三个负例入库。新声明的后端不能借用 Web Audio 测量，Web Audio 的离线证据不能认证实时模式，44.1 kHz 与立体声报 `scope-not-covered` 并列出已测的 48 kHz 单声道离线范围。 [范围用例](../work/m2-r-catalog/tests/behavior-catalog.test.ts)
- 记录订正：种子输入为 `graph.seed`、`node.id`、`noise.color`，两种声源都用 `white`；短脉冲是均匀随机波形乘二次衰减包络，`duration` 标为必须有值、渲染器无回退、建议写入 0.018 秒。模块输出界限、渲染器 8 ms 淡入淡出和实测峰值分开记录。TS、JSON Schema 与样例已同步。
- 复跑隔离 Chrome 8 个用例全部通过，8 份 WAV 与独立验收保存的副本逐字节相同。17 项 TS 兼容与范围用例、8 项 Python Schema 与运行条件检查、原型类型检查通过。项目回归 494 项 Node、11 项契约、契约类型检查和编辑器构建通过。短脉冲缺参数保留为执行期缺口，交 M1／M2-R-03。公共接口未改，接入等 A、B 评审与 M2-R-01 独立复核。 [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-02b-验证范围与行为记录返修)

## 2026-12-05 · M2-R-02 首轮独立验收

- Chrome 离线复跑 8 组音频，所有 WAV 与交付逐字节相同。白噪声与 M2-R-01 对照一致，两个失败分支均复现。隔离测试 12 项 TS、6 项 Python 和类型检查通过，项目回归 494 项 Node、11 项 Python、契约类型检查和编辑器构建通过。 [独立验收](../work/m2-r-catalog/review.md)
- 目录退回返修。未测后端可借另一后端的证据得到 `verified`，种子字段也须从模块 ID 改为实际使用的噪声颜色。A、B 公共契约评审待回复。 [M2-R-02b](development/tasks/plan/m2-r-soundgraph.md#m2-r-02b-验证范围与行为记录返修)

## 2026-12-05 · M2-R-02 首轮切片：两个噪声源的行为目录

- 按精确 `moduleId@moduleVersion` 核对 `anae.white-noise@0.1.0` 与 `anae.noise-burst@0.1.0` 的源码和实际 WAV。白噪声把均匀随机值乘 0.25，绝对值上限 0.25，铺满请求的渲染或导出窗口，没有内部停止。短噪声的二次衰减在 `duration` 参数（0.005–0.08 秒，默认 0.018）处归零，实测最后一个非零样本落在参数时长以内。两者的种子都取自图种子、节点 ID 与颜色；渲染器另加 8 ms 首尾淡入淡出，实测峰值因此低于名义上限。
- 提出可选字段 `NodeDefinition.behavior` 和 `describeModuleBehavior(id, version, backendId)` 的五态查询：已验证、受后端限制、未验证、未知版本、未知模块。旧目录没有该字段时报未验证，旧插件清单照旧注册。公共包、图 Schema、工程格式和渲染算法未改，接入等 A、B 评审。 [提案与字段表](../work/m2-r-catalog/proposal/module-behavior-catalog.md)
- Chrome 158.0.8127.108 跑 8 个用例全部通过：3 秒白噪声在四个窗的 RMS 为 0.14503 至 0.14298，同图重渲 144,000 帧全同，图种子加 1 后 143,988 帧改变，接 0.2 增益的 1 秒 WAV 与 M2-R-01 记录的同图 WAV 逐样本相同，18／60／80 ms 短噪声都在参数时长内结束且其后全零。12 项 TypeScript 兼容用例与 6 项 Python Schema、证据检查通过。 [结果与验证读数](../work/m2-r-catalog/results/results.json) · [WAV 目录](../work/m2-r-catalog/results/)
- 两项失败样例入库。缺少 `duration` 的短噪声图能通过图校验，渲染返回 `INVALID_GRAPH`；不存在的模块与不存在的版本在图校验中都返回 `UNKNOWN_MODULE`，调用方无法分辨。 [失败图与记录](../work/m2-r-catalog/failures/failure-cases.json)
- 复跑 494 项 Node 测试、11 项 Python 契约、契约类型检查和编辑器构建通过。DSP 基线七组复跑全部通过，34 份文件与已记录结果逐字节相同。分支 `agent-real-model-validation`，HEAD `a04c505`；本机没有 `git` 可执行文件，按 `.git/index` 逐文件哈希比对：27 个已跟踪文件有改动，323 个文件仅行尾与索引不同。待 A、B 回复字段位置与查询入口后接入公共接口。 [任务卡](development/tasks/plan/m2-r-soundgraph.md#m2-r-02-模块行为目录)

## 2026-12-05 · M2-R 获批，首批 DSP 基线

- ADR 0007 原则批准从方案 A 开始，保留 B 的表达与持久化升级路径。M2-R 后期准备声明式方案样例，在 M3 初期对照三种声音程序表达。子图长期接口纳入音频输入输出、控制、公开参数和层次组合。工程验收以确定性参考为基线，专业听感单列。 [ADR](adr/0007-soundgraph-authoring-boundary.md) · [任务](development/tasks/plan/m2-r-soundgraph.md)
- Chrome 复跑七组工程，参考图和 SDK 重建图保存重读后，WAV 全部逐样本一致。白噪声的固定源电平由实现与实测核对。试用子图公开参数联动通过，左路强度加倍时右路样本全同。494 项 Node 测试、11 项 Python 契约、契约类型检查及编辑器构建通过。无模型请求，待 B 独立复核。 [可复跑测试及录音](../tests/dsp-baseline/README.md)

## 2026-12-05 · 启动 M2-R SoundGraph 架构返修

- 在 `a04c505` 功能分支工作区完成架构审查，暂停 M3 的案例优化。推荐先保留 0.2.0 底层图，在模块目录和公共 SDK 补行为描述、结构查询和可编辑组合，按失败用例评审 IR 或工程格式。 [审查](development/m2-r-soundgraph-audit.md) · [ADR 0007](adr/0007-soundgraph-authoring-boundary.md)
- 工作区复跑 494 项 Node、11 项 Python 契约、契约类型检查和编辑器构建，真实 API 调用 0 次。32 项 SDK 操作完整重建参考图。两个五秒 WAV 各 240,000 帧，有 17 帧相差 1 个 PCM16 量化单位。现有 Agent 建图工具缺包络，0.2.0 Schema 支持的定时改参在图校验被拒绝。 [基线与复跑](development/tasks/plan/m2-r-soundgraph.md#m2-r-01-固定可复验基线)
- 本轮为审查和待评审提案。M2-R 独立验收通过后，再恢复通用 Text Agent 开发。 [M2-R 实施与验收](development/tasks/plan/m2-r-soundgraph.md) · [M3 调整任务](development/tasks/plan/m3-text-agent.md#整改任务)

## 2026-12-05 · 展开开发任务总表

- 总表按 M1 到 M6 依次展开 35 项主任务与 163 项原有任务明细。每项都有交付与验收、负责人、前置或排期及状态。后续把 35 项主任务压成一张五列表，163 项原任务明细按主任务另列，可从每一行直接打开。 [开发任务总表](development/tasks/README.md)

## 2026-12-05 · 六阶段编号任务落地

- M1 至 M6 各有独立阶段页，共 35 项编号任务。当前活跃任务为 M3-04，Developer B 可并行准备 M5-02。旧验收按原文件追溯，交接页引用现行编号。 [任务表](development/tasks/README.md)

## 2026-12-05 · 产品里程碑归属修正

- 按项目负责人确定的顺序编排 M1 ANAE Core、M2 SoundGraph IR、M3 Text Agent、M4 Multimodal Agent、M5 ANAE Studio 与前端页面、M6 开放生态与宿主 Runtime。当前五秒洗衣机的文字生成验收归 M3。旧任务编号继续用于追溯。 [路线图](ROADMAP.md) · [任务索引](development/tasks/README.md)

## 2026-12-05 · 本轮独立验收与六阶段路线整理

- 复验过载、锁定、应用和撤销通过。五秒洗衣机在有本机时长记忆时可零请求追问并导出五秒，移除记忆后会回退半秒。进纸指令走普通路径。494 项测试、11 项契约、契约类型检查和生产构建通过。 [工程证据](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--本轮电平与时长独立验收)
- 独立 Qwen 生成 1/1、2 次请求、5,748 tokens。翻滚仍用一次性脉冲，共享控制只接到水声。匿名对照的两段 WAV 已统一全段参考电平，人工试听待完成。 [声音证据](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--本轮草稿与声音独立验收)
- 整理 M01–M06 的交付、时间和验收。活跃任务表仅记录当前交付和其前后依赖，旧编号放入历史索引。下一轮只领一份可辨认的五秒洗衣机，保留 Developer B 并行试用。 [路线图](ROADMAP.md) · [当前结构](development/agent-current-flow.md)

## 2026-12-05 · 本机峰值、分层判定与局部规则复验

- 替身过载从 1.906 降至 0.850，草稿与应用后 WAV 逐样本一致。公共契约未扩展，普通导出后的峰值索引释放待修。分层单测能区分控制缺失、渲染失败和静音，独立浏览器的两份真实图都有共享控制连线，面板却漏计了调制节点。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--本机峰值与分层归属独立验收)
- 关闭专用配方和深度思考，独立 Qwen 新建洗衣机与打印机各一次，两份 WAV 时长符合要求且无满刻度样本。两层机械动作仍从一次性脉冲起音。共 4 次请求、11,970 tokens。已重开的洗衣机可零请求修改滚筒控制，但直接导出半秒，无关的进纸指令也被规则接管。人工听评待验。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--局部追问与持续层独立验收)
- 交付工作区通过 491 项测试、11 项契约、契约类型检查及两条构建命令。提交通过的带通参数诊断、相应回归和验收文档。其余实现留在工作区返修。 [下一轮任务](development/tasks/m4-08e-plan-driven-generation.md#下一轮任务顺序)

## 2026-12-05 · 草稿电平与普通入口独立验收

- Chrome 脚本化替身中，过载草稿的量化前峰值从 1.906 降到 0.850，草稿和应用后的 PCM 样本一致，均无满刻度样本。正常电平、锁定和一次撤销通过。双声层各用独立节奏时，面板判据仍可能报共享节奏通过。公共 `RenderResult.peak` 被现行 Schema 拒绝，待 Developer B 复核消费方和试听。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--电平与分层节奏独立验收)
- 关闭配方及深度思考，独立跑 Qwen 洗衣机与打印机各一次，两份都生成足时长的 WAV，但对应翻滚和齿轮层没有周期起伏。局部追问一次被拒绝，正式工程未改。合计 7 次真实请求，20,160 tokens。当前会话无法接收音频输入，人工辨认状态为待验。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--普通入口与局部追问独立验收)
- 交付工作区通过 485 项测试、11 项契约检查、契约类型检查和两条构建命令。待返修实现留在工作区，本次 Git 提交记录验收和下一轮范围。

## 2026-12-05 · 共享节奏与建图返修独立复验

- 独立渲染洗衣机正反例，各 240,000 帧。两份整段音频都测到约 0.60 秒的起伏，但反例没有共享控制。修正检查，只有计划中的两层都受同一控制源驱动且接到输出，才进入音频检查。新增无关声层的回归。 [共享节奏](development/tasks/m4-08d-mechanical-sound-acceptance.md)
- 独立同条件复跑中，Qwen 关闭和开启低档思考各 2/2 生成计划与 WAV，没有回退，四次共享节奏均未通过。开启组的总用量与耗时在这组样本较高。另一次关闭思考的洗衣机在修正后仍用了未声明的带通参数 `Q`。 [建图](development/tasks/m4-08e-plan-driven-generation.md) · [深度思考](development/tasks/m4-20b-studio-thinking-mode.md)
- 480 项测试、11 项契约、类型检查和生产构建通过。验收修正了节奏错误归属、计划解析失败内容的展示和削波修正未成功时的提示。削波根因仍待修。PCM16 导出已经夹住超限样本，现有检查拿最后的峰值反推增益，无法知道削波前超出了多少。

## 2026-12-05 · 计划驱动建图与双供应商独立复验

- 同一 Qwen 关闭配方与深度思考时，旧流程洗衣机成功，计划版洗衣机因不存在的节点失败。计划版打印机三层接通，导出 144,000 帧。低档思考的洗衣机规划返回非 JSON，回退后有五秒草稿。 [建图](development/tasks/m4-08e-plan-driven-generation.md) · [深度思考](development/tasks/m4-20b-studio-thinking-mode.md)
- 真实 DeepSeek 关闭专用配方后做出四条接入混音的路径，确认应用后的 WAV 为 240,000 帧，峰值 0.4682。计划说共用节奏，实际图没有对应控制连线，声层连通通过，节奏与音质待验。 [DeepSeek](development/tasks/m4-20c-deepseek-provider.md)
- 验收修正了 DeepSeek 思考映射和默认型号、仅提示词对照的额外调用、规划取消和用量显示。471 项测试、11 项契约、契约类型检查和生产构建通过。下一步优先解决普通建图的非法操作和计划中的节奏关系。

## 2026-12-05 · Agent 编排与模型设置规划

源码复核确认普通建图仍只接收原始指令和工程摘要。新增后续三项，先让声层计划进入建图，再验证 Qwen 深度思考，最后接入 DeepSeek。按同一案例对照提示、编排、思考和供应商的实际音频与成本。 [编排设计与验收](development/agent-orchestration-and-providers.md)

## 2026-12-05 · Agent 专业声音设计能力规划

补充 TypeScript Agent 的已验收边界，以及声音知识、结构化设计、建图执行和渲染反馈的开发顺序。先用同一模型对照提示、规划、领域知识和反馈各自带来的效果。试听与可编辑工程作为质量证据。规划处于评审阶段，本轮交付为设计文档。 [能力规划](development/agent-sound-design-capability-plan.md)

## 2026-12-05 · 产物释放、持续层判据与普通入口复验

- M4-08d：WAV 与峰值记录一次释放（`takeRendered`），普通导出不再遗留峰值条目。声层归属按节点 id 的层 token 绑定，单向 `sharesRhythmWith` 会渲染两层，抽层保留仍指向保留节点的时间线事件。局部规则只在同时出现「滚筒」与「快」、且只有一条可达输出的候选控制时接管；进纸、齿轮、否定与多要求指令回到普通路径。导出或应用时把时长记在本机，重开五秒工程后直接导出追问草稿为 240,000 帧。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--产物释放声层归属与局部规则收紧本轮)
- M4-08e：分层测量新增「有声时段占比」与起伏次数，一次性脉冲单独判类；计划共享层被判缺口时用现有的单次修正预算再请一次模型改成持续源。真实 Qwen 两次五秒洗衣机和一次三秒打印机（关闭思考与配方）：2/3 建图成功，一次修正后仍判「翻滚一次性」或「混音被盖住」；打印机首答引用不存在的节点，修正后仍被拒。追问走本机规则，`lfo-rhythm` 2 → 2.8 Hz，工程差异只有一个参数，机壳层未动。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--持续层判据一次修正与普通入口复验本轮)
- 494 项全套测试、编辑器与整套构建通过。同响度匿名样本在 `work/prog-m408h/listen/`。


## 2026-12-05 · 共享控制判定与局部追问

- M4-08d：峰值撤回公共契约，改由渲染器随产物交给本机 `storeWav(wav, peak)`，引擎用 `takeWavPeak` 取；契约包恢复原样。分层判定新增结构门禁与「渲染失败」一类，正例、独立同速反例、静音、失败四种情况各有单测，面板文案能区分。真实草稿的翻滚 0.0 dB 被点名。脚本化与真实草稿的削波修正都生效（1.906→0.850、1.295→0.850）。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--共享控制正例独立同速反例与峰值改回本机层本轮)
- M4-08e：建图提示要求贯穿层用持续源；未声明参数报错列出合法参数，沿用一次修正预算；普通入口加本机局部追问「滚筒快一点」，只改驱动两层的 LFO 速率（1→1.4 Hz），工程差异只有一个参数、机壳层不动、混音周期 0.94→0.72 秒、未调用模型。真实一次洗衣机计划 4 层、建图 14 节点、声层 4/4、峰值 1.295→0.850，但翻滚仍 0.0 dB 听不出。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--持续翻滚参数错误与局部追问本轮)
- 491 项全套测试、编辑器与整套构建通过。


## 2026-12-05 · 量化前峰值、分层节奏与普通入口复验

- M4-08d 电平：渲染器在 PCM16 编码前返回峰值（`RenderResult.peak?`，新增可选字段），草稿修正按 `0.85 / 峰值` 计算。脚本化替身的两条满电平正弦首次量化前峰值 1.906，修正加一级 0.446 增益后 0.850、满刻度样本 0，草稿与应用后各 96,000 帧逐样本一致，应用后的图含 `draft-trim`，一次撤销回到只有 `osc`；正常电平与锁定声层回归通过。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--按量化前峰值修电平本轮)
- M4-08d 分层：新增 `layer-stem.ts` 与 `stem-check.ts`，分别渲染每一层再和混音比较，能判定静音层、不动的层、周期不同和混音被盖住。真实生成的洗衣机被判「翻滚几乎无声」或「翻滚 0.0 dB 不动」，打印机被判「齿轮几乎无声」；手工夹具仍判已实现。面板按层指出缺口。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--分层渲染与节奏缺口本轮)
- M4-08e 普通入口：同一 Qwen、关闭思考与配方，洗衣机 3 次与打印机 3 次，建图成功 5/6，有效计划 5/6，其中 4 次也成功建图，一次 `centerFreq` 未声明在修正后仍被拒；三份草稿削波修正到 0.850 且满刻度样本 0。同电平匿名试听材料在 `work/prog-m408f/listen/`（A 本轮、B 上轮、C 手工参考，来源在 listen-key.json）。3 份洗衣机草稿均无共享节奏通过记录，人工听评待验。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--普通入口重复生成与匿名试听本轮)
- 485 项全套测试、编辑器与整套构建通过。


## 2026-12-05 · 建图规则、节奏可听性与结构化计划

- M4-08e：建图提示补上参数、端口、输入占用与节点引用的规则；校验失败把 `calls[N]` 的位置和原因交回模型，最多追加一次，仍不合法就报错并保留工程。新增 `build-validation.test.ts` 覆盖引用不存在的节点、未声明参数、重复占用输入。真实 Qwen（思考关、配方关、计划驱动）洗衣机 3/3、打印机 3/3 建图成功，另一组 6 次也全部成功；上一轮的非法调用没有复现。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--普通建图非法操作返修本轮)
- M4-08d：新增 `rhythm-check.ts`，先看是否有一条控制输出同时驱动两个调制输入，再看 WAV 的慢速起伏与周期相关。手工五秒洗衣机夹具 240,000 帧、峰值 0.339、起伏 1.3 dB、相关 0.85，判「节奏已实现」；四条声路接通但没有控制连线的反例判「节奏未实现」。真实模型大多把一个 LFO 接到两层，但受控层太轻，整段起伏 0.0 dB，听不出来；把节奏放到响的那一层时才可听。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--计划节奏的可听验证本轮)
- M4-20b：计划调用改为请求 `response_format: json_object`，解析前去掉围栏和说明；DeepSeek 风格的思考字段拆出，不再混进 Qwen 请求。计划失败回退普通建图时面板与对话明确标注并单列统计。同条件各 6 次：关闭 6/6 计划、6/6 建图；开启 6/6 计划、6/6 建图，节奏通过从 0/6 升到 3/6，耗时与用量记录在每次结果里。 [M4-20b](development/tasks/m4-20b-studio-thinking-mode.md#2026-12-05--低档思考的计划解析返修与同条件对照本轮)
- 479 项全套测试、编辑器与整套构建通过。仍未解决：草稿峰值 1.0 时渲染修正没有生效；追问问句本轮未重跑；失败与重试的 Token 没有汇总。


## 2026-12-05 · 计划进建图、深度思考与 DeepSeek 入口

- M4-08e：已校验的计划随同一任务传给第二次调用（本地入口 `acceptPlan`，独立 `/agent/tasks` 请求体不变），建图提示先做计划的听觉特征再精简，节点用层 id 前缀。新增 `plan-coverage.ts`，按实际节点、连线和输出给出完成项与缺口，排除工程里原有的节点。真实 Qwen、配方关闭：洗衣机计划驱动成功那次 11 个节点、`motor-`／`tumble-`／`water-` 结构与共用节奏清楚，三层全部完成，草稿 240,000 帧、峰值 0.963；打印机计划驱动 11 节点，齿轮与纸张完成、电机缺输出。计划驱动洗衣机另有 3 次因模型非法参数或引用失败。修掉两个问题：保留的 `osc` 被误算进声层覆盖；渲染修正没有并入提交导致应用后峰值 1.0 而草稿 0.963。 [M4-08e](development/tasks/m4-08e-plan-driven-generation.md#2026-12-05--计划驱动普通建图本轮)
- M4-20b：左下对话加入「深度思考」，只在规划阶段发 `reasoning_effort: low`，建图保持常规；偏好写进本机模型设置，面板显示实际模式、规划耗时与两家返回的 Token 用量。开关往返与持久化通过；关与开各取到一次有效建图（关闭时三次建图失败，开启那次 7 节点、240,000 帧、峰值 0.893）。 [M4-20b](development/tasks/m4-20b-studio-thinking-mode.md#2026-12-05--对话深度思考开关本轮)
- M4-20c：模型设置升级为两家配置各存各的密钥（v2，旧 v1 自动迁移），DeepSeek 走官方端点、JSON 模式、解析 `usage` 且不把 `reasoning_content` 当正文；支持测试、保存、切回 Qwen，切换不额外花调用。替身覆盖旧配置读取、凭据隔离、连接失败与 thinking 偏好。本机没有 DeepSeek API Key，真实调用列为待验。 [M4-20c](development/tasks/m4-20c-deepseek-provider.md#2026-12-05--deepseek-入口与本机设置本轮)
- 471 项全套测试、11 项 Python 契约、契约类型检查、编辑器与整套构建通过。公共 SoundGraph、命令、事件与 SDK 类型未改；任务结果新增可选 `usage`。


## 2026-12-05 · 建图前的计划、按层建图与渲染检查

- M4-08b：新增本地计划入口 `POST /__anae/local-agent/plan` 与 `services/agent-runtime/src/plan.ts`，真实 Qwen 先给出可校验的声层计划，编辑面板和对话在生成任何节点之前显示。洗衣机原句得到电机低鸣、衣物翻滚、水流晃动、外壳震动四层并标出共用节奏；追问得到滚筒与机壳两层；陌生打印机得到三层。计划出现时草稿节点为 0、修订为 0。取消后显示「设计计划已取消。」，无效计划由 `tests/agent/sound-plan.test.ts` 覆盖。公共 `AgentProposal` 未改。 [M4-08b](development/tasks/m4-08b-washer-workbench.md#2026-12-05--建图前的声层计划本轮)
- M4-08c：新增 `anae.recipe.washer`（16 节点、5 层）与 `recipeLayerGroups`，草稿按层经现有 SDK 分批执行，面板显示每层实际节点与操作数，画布逐层高亮。真实洗衣机草稿五层全部完成（4/7、4/7、3/5、3/5、2/8），草稿期间修订 0，应用一次到修订 1（17 节点），一次撤销回到只有 `osc`；手工改参使草稿过期，锁定声层得到 `LOCKED_SCOPE`。 [M4-08c](development/tasks/m4-08c-agent-render-feedback.md#2026-12-05--按声层建图与画布进度本轮)
- M4-08d：新增 `draft-check.ts`，草稿先渲染再显示：检查输出连通、有无声音、接近满刻度的样本，可定位的削波修正一次并重新渲染。洗衣机草稿与应用后各 240,000 帧、峰值 0.4508，与草稿最大差 1 个最低有效位；打印机案例首次渲染触顶，修正一次后峰值 0.871、144,000 帧；打铁 0.120、护盾 0.281 没有被误改。追问「滚筒快一点，机壳声保持原样」只改 `washer-tumble-lfo.rate` 0.9→1.2，机壳层不变。同电平试听副本已备好。 [M4-08d](development/tasks/m4-08d-mechanical-sound-acceptance.md#2026-12-05--草稿渲染检查与陌生机械声本轮)
- 全套 462 项 TypeScript 测试、11 项 Python 契约、契约类型检查、编辑器与整套构建通过。计划入口只在本机开发路由，公共 Schema、SDK 类型与事件未改。


## 2026-12-05 · 声音设计流程重排

正常工作台已能回放建图操作。下一轮将增加建图前的声层计划，把实际草稿操作与声层对应，再通过渲染检查和试听复验洗衣机及陌生机械声。沿用 M4-08b、M4-08c、M4-08d，洗衣机手工工程作为听感参考，草稿过载检查并入最后一项。任务卡已更新，三项待开发。 [任务索引](development/tasks/README.md#当前验收组)

## 2026-12-05 · 洗衣机声音与工作台复验

- 独立 Chrome 在默认工作台提交「做一个滚筒洗衣机运行的声音，时长5秒」。真实 Qwen 给出 60 Hz 正弦、2 Hz 调制和增益三个新节点，只有电机底声，没有翻滚和机壳两层。草稿与应用后各导出 240,000 帧。两处试听均能播完 5 秒。未应用的 8 秒草稿没有改变正式导出，丢弃保持 5 秒，撤销洗衣机草稿则恢复 0.5 秒默认值。验收补上了时长随确认和撤销生效，以及混响尾长不改变总时长。 [M4-04b](development/tasks/m4-04b-agent-draft-render-duration.md)
- 重新打开两份手工工程并导出。受限工具版本已有电机、翻滚、机壳三层，只缺一次性渐入渐出。Programmer 的真实模型 WAV 有 13,354 个接近满刻度的样本，本次真机复跑峰值 0.6996。质量差距主要在声音分层与调参，部分出音存在过载。洗衣机手工工程尚未在配方目录中。 [M4-08](development/tasks/m4-08-agent-prototype-acceptance.md)
- 独立实测默认画布打铁、打铁余响、护盾展开、两句改写、陌生点击声和三次重复打铁。打铁余响只改共振衰减 0.70→0.95 秒。护盾只改四条展开包络。默认画布保留振荡器，输出切到新配方。451 项全套测试、11 项契约、类型检查和生产构建通过。 [M4-15](development/tasks/m4-15-generate-soundgraph.md)

## 2026-12-04 · 五秒时长、三种做法与配方边界

- M4-04b：渲染窗口从 0.08–2 秒放宽到 0.08–30 秒，渲染器导出这两个数，编辑器的导出规划与对话框上限读同一对值。新增 `request-duration.ts` 从指令里读「时长 5 秒」，草稿记住这个总时长并交给试听、草稿 WAV 与应用后导出三处。可控持续音与真实滚筒洗衣机两份都是 240,000 帧、草稿与应用后逐字节相同；短声加一秒混响在 5 秒窗口里 1.16 秒收完、之后静音；40 秒夹到 30 秒并提示，0 秒提示无效并回到分析时长；原短声、混响尾部和过期草稿回归通过。 [M4-04b](development/tasks/m4-04b-agent-draft-render-duration.md#2026-12-04--五秒总时长贯通试听与两份-wav本轮)
- M4-08：同一段五秒洗衣机声做了三份。全部 Studio 工具的手工版和只用 Agent 工具的手工版频谱与周期起伏接近（低频 74%、起伏 3.9 dB），差别在首尾：前者 −43.7／−40.2 dB，后者 −14.8／−13.3 dB，因为工具里没有一次性包络。真实 Agent 那份只有 4 个节点，起伏 0.06 dB、低频占 99.9%、峰值 1.0 削波：模型没接 LFO、没用带通分层，也没留增益余量。 [M4-08](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--同一段五秒声的三种做法本轮)
- M4-15：`recipeCatalogFor` 原来只在空画布或已含配方时给配方，默认画布的工程看不到配方。现在只要节点 ID 不冲突就开放；配方可以追加到已有节点的工程并保留原节点，只把输出改到配方混音器。真实 Qwen 复测：默认画布「做一个打铁音效」选中配方并保留 `osc`（`task-1`）；已应用打铁上「余响长一点」只改 `forge-metal.decay` 0.7→0.95（`task-3`）；护盾「展开慢一点，持续声保持原样」只动四条展开包络、持续层 88 Hz 未变（`task-4`、`task-5`）；两句改写与陌生音效各按预期走配方与普通生成，同一句重复三次三次命中。 [M4-15](development/tasks/m4-15-generate-soundgraph.md#2026-12-04--配方选择边界本轮)
- 全套 450 项 TypeScript 测试、11 项 Python 契约、契约类型检查、编辑器与整套构建通过。公共 Schema、SDK 类型与事件未改，只有渲染时长窗口和配方目录广告规则变化。

## 2026-12-04 · 对话配方独立验收

- 独立 Chrome 中，真实 Qwen 在空画布分别选中打铁与护盾配方。真实护盾追问把展开从 0.45 秒拉到 0.90 秒，三个锁定的持续节点保持原值。1.0–1.35 秒逐样本一致，0.5–0.9 秒电平增加 11.01 dB。一次撤销恢复前一版，WAV 仅一个样本差 1 个最低有效位。
- 本地替身复跑打铁余响、锁定拒绝、草稿过期、切换工程和双击应用。兼容复验把配方限定到声明支持的客户端，并保留追问中省略的既有参数。444 项全套测试、11 项契约、类型检查和生产构建通过。 [配方验收](development/tasks/m4-15-generate-soundgraph.md#2026-12-04--tech-leader-配方复验)
- 配方新建本轮在空画布验收，默认画布和陌生声音走普通生成。打铁的配方选择及余响追问效果仍有偏差。5 秒试听和导出仍受 2 秒上限限制。 [下一轮](development/tasks/README.md#当前验收组)

## 2026-12-04 · 配方接入对话与多轮调整

- 新增 `apps/anae-editor/src/sound-recipes.ts`：模型只回一个 `add-node`，模块 ID 用 `anae.recipe.forge` 或 `anae.recipe.shield`，参数是余响时长或展开时长加持续层电平。受信侧校验参数（未声明的拒绝、越界夹到区间），再用现有 SDK 把整张图建到副本上。工具 Schema、SDK 类型、事件和 SoundGraph 都没改，老客户端会把配方 ID 当成未注册模块拒绝。 [M4-15](development/tasks/m4-15-generate-soundgraph.md#2026-12-04--从文字选择配方本轮)
- 真实 Qwen 五个场景：`task-17` 打铁原句 ringSeconds 0.7（0.712 秒）、`task-18` 改写长余响 0.95（0.962 秒，0.2–0.5 秒高 4.4 dB）、`task-19` 护盾原句展开 0.45 秒、`task-20` 改写展开 0.95 秒（0.5–0.9 秒仍 −16.7 dB，过零率 2795 Hz）、`task-21` 陌生点击声没选配方，走普通工具。四组草稿导出与应用后有三组逐字节相同，一组差 1 LSB。 [结果](../work/prog-m415/m4-15-result.json)
- M4-03：配方草稿照旧走同一入口，对话多一行「配方 打铁 · ringSeconds 0.7 · 新建」。应用一次 1→2，一次撤销 2→3 回到空画布；双击只提交一次；手工改参后修订 2→3，试听、导出、应用全部停用且不产生下载；打开另一个工程后草稿清空。 [M4-03](development/tasks/m4-03-draft-and-commit.md#2026-12-04--配方进入普通画布草稿本轮)
- M4-06：护盾应用后把持续层从 88 Hz 手调到 112 Hz，锁定声源、调制和电平三个节点（修订到 6），再说「展开慢一点，持续声保持原样」。真实模型给出配方更新 `expandSeconds 0.9`，草稿只有 4 条包络操作；应用后工程差异只落在这 4 个展开节点，持续层三个节点整份 JSON 相同。WAV 的 0.5–0.9 秒从 −28.4 升到 −17.4 dB，1.0–1.35 秒更新前后逐样本相同，一次撤销后的 WAV 与更新前逐字节相同。 [M4-06](development/tasks/m4-06-multi-turn-and-locks.md#2026-12-04--配方多轮与锁定层本轮)
- 离线替身补验打铁：`ringSeconds 1` 只发一条 `parameter.set`，`forge-metal.decay` 0.7→1.0；锁定该节点后再要更短，返回 `LOCKED_SCOPE · The node forge-metal is locked.`，修订不变、不产生草稿。
- 全套 441 项 TypeScript 测试、11 项 Python 契约、契约类型检查、编辑器与整套构建通过。真实模型侧仍有两处不稳定：一次「做一个打铁音效」回成了 14 个普通工具的环境声（再发一次才选中配方），打铁「余响长一点」这条真实模型选择加混响而不是改配方。

## 2026-12-04 · 文本音效配方独立验收

- 独立 Chrome 重跑打铁和护盾配方。打铁改参后 WAV 从 0.712 增至 1.162 秒，保存重开后逐字节一致。护盾两份 1.9 秒变体的展开段可测出变化。画布单改增益曲线后重开，91,200 帧中 5 个样本差 1 个最低有效位。 [独立验收](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--tech-leader-配方复验)
- 真实基线 WAV 沿用此前复验结果，重新比对字节一致。另导出了每组整段 RMS 对齐的试听材料，听感由项目负责人确认。431 项全套测试、11 项契约、类型检查和生产构建独立通过。
- 下一轮依次验证文字选配方、普通画布草稿、追问只调整目标声音层。 [当前任务](development/tasks/README.md#当前验收组)

## 2026-12-04 · 文本音效配方与试听对照

- 打铁与护盾各交一份可调配方，外加手工参考和同峰值试听包。工程放在 `tests/fixtures/agent/`：`forge-recipe`、`forge-reference`、`shield-recipe`、`shield-recipe-long`、`shield-reference`。试听材料在 `work/prog-m408-quality/`，测量和复跑命令写在其中的 README。 [任务卡](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--文本音效质量两个配方与试听对照programmer-自测)
- 固定对照复用真实 Qwen 的两次运行：打铁 strike 基线 0.920 秒、峰值 0.1275；护盾基线 1.500 秒、峰值 0.4946。两份都是 48 kHz 单声道。打铁第一次运行让白噪声直接进共振器，电平整段走高，本轮没有采用。
- 打铁配方把一次噪声脉冲分成短击与金属余响两路。界面把余响从 0.70 秒改到 1.15 秒，修订 0→1，导出从 0.712 秒变成 1.162 秒；0.2–0.5 秒高 6.5 dB，0.5–0.9 秒高 14 dB。
- 护盾配方让音高与亮度两条包络在展开结束时归零，独立的持续层垫到 1.9 秒。短展开与长展开的开头对持续段分别差 10.1 和 8.0 dB，真实基线只有 0.9 dB，手工参考 9.6 dB。界面把增益包络从 0.45 秒推到 1.05 秒后，0.25–0.6 秒从 −19.5 升到 −16.9 dB，过零率 1694→3263 Hz。
- 两份工程都能保存重开并继续调参导出。打铁重开后逐字节相同；护盾重开后 91,200 帧一致，5 个样本差 1 LSB，是既有渲染抖动。
- 本轮没有实际试听，卡上写的是测量支持的听感预期；实际听感由 Tech Leader 复验和项目负责人确认。测试 431 项、契约 11 项、类型检查、编辑器与整套构建通过。

## 2026-12-04 · Agent 当前进度与交付

- 已复验真实对话、画布草稿、试听、确认应用、撤销、保存重开和 WAV 导出。打铁能生成一次短击及余响。两段护盾能生成并保留原混音器的连线，应用后的新增节点可以拖动。 [打铁复验](#2026-12-04--真实打铁音效复验) · [护盾复验](#2026-12-04--护盾连线画布与声音对照)
- 当前声音缺口是把文字要求转成可听的变化。真实护盾已有起音和持续层，展开时的音高与亮度变化不足。手工参考用同一引擎验证这些变化可做。 [试听对照](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--声音质量对照)
- Programmer 本轮只接一项 M4-08。固定参考和真实基线，验证两份可调配方，再交实际 WAV 供独立复验。比较窗待修项单独保留。 [当前任务](development/tasks/README.md#当前验收组)
- 最新 GitHub 功能分支基线为 `9546a49`。打铁、护盾和画布修复已有本地验收记录，准备与后续交付一起核对。

## 2026-12-04 · 护盾连线画布与声音对照

- 原失败来自新连线插入已经占满的两路混音器。真实 Qwen 复跑原句后新建混音器，旧连线保留。浏览器本地回放复现冲突，只重新规划一次。生成新声音时的混响不再与无关原稿做电平匹配。 [多轮复验](development/tasks/m4-06b-follow-up-edit-context.md#2026-12-04--两段护盾的已占用输入)
- 六个新节点应用后沿用草稿位置，鼠标拖动、撤销、重做和保存重开均通过。全套 425 项、11 项契约、类型检查和生产构建通过。 [画布复验](development/tasks/m4-15b-agent-conversation-preview.md#2026-12-04--应用草稿后的布局)
- 真实双层护盾与手工参考均导出 1.5 秒 WAV。真实草稿的早段和持续段相差 0.88 dB，手工参考相差 9.63 dB。先用打铁与护盾验证可调配方和听感，再扩大输入方式。 [试听对照](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--声音质量对照)

## 2026-12-04 · 真实打铁音效复验

- 真实模型漏填模块版本时，Provider 仅对目录能唯一确定版本的节点补齐，再走原有工具与 SDK 校验。默认画布可发现短噪声脉冲及模态共振。
- 普通画布向真实 Qwen 发送「做一个打铁音效」，生成两节点草稿。实际 WAV 长 0.92 秒，有一次起音及衰减尾部。试听保持原修订，草稿和应用后 WAV 一致，一次撤销恢复原 WAV。421 项全套测试、11 项公共契约、类型检查与生产构建通过。 [复现与测量](development/tasks/m4-02-agent-tool-calling.md#2026-12-04--打铁音效的建图失败)

## 2026-12-04 · Agent 当前交付与下一能力

- 文本对话的主要流程已通过技术复验。当前开发收尾集中在两个比较窗问题，试听交付复用已经通过的双层提示音工程。
- 两组固定短声的混响结果保留为已验收基线，扩大适用范围列入后续质量改进。下一项新能力是图片引导局部改图，先评审媒体接口并实测 Provider。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 双层提示音与混响独立验收

- M4-04b 的五组 WAV 通过独立 Chrome 复验。短声 24,000 帧，混响加参数均衡 55,680 帧，长尾 84,480 帧，手动 1.5 秒 72,000 帧，44.1 kHz 单声道 51,156 帧。每组草稿、应用后与正式导出内容一致。比较窗有两个问题：手动编辑后可导出名为「撤销后」的 WAV，应用前未使用比较窗时，应用后找不到比较按钮。 [复现](development/tasks/m4-04b-agent-draft-render-duration.md#2026-12-04--tech-leader-复验比较窗与导出)
- M4-06d 的真实 Qwen 固定短声达到 ±1 dB。330 Hz 和 880 Hz 分别为 −0.66、−0.09 dB，尾部可测，峰值无削波，草稿与应用后、原稿与撤销后两对 WAV 各自逐字节一致。固定短声验收通过。持续音及晚起音的适用范围继续在本卡验证。 [WAV 复算](development/tasks/m4-06d-reverb-level-preservation.md#2026-12-04--tech-leader-复验固定短声)
- M4-08 从空画布用真实 Qwen 建立双声源提示音和混响草稿，复验回放、试听、手调、锁定、应用、撤销、WAV 导出、保存重开及继续编辑。手工改参使草稿过期由脚本化来源复验。项目负责人试听和相关前置条件按原任务卡跟踪。 [浏览器记录](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--tech-leader-从空画布复跑)
- 417 项全套测试、49 项定向检查、11 项 Python 契约、契约类型检查和生产构建独立通过。后续按同三张卡推进比较窗来源、扩大混响电平适用范围，以及交付干净检出的复跑入口。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 草稿时长混响电平与原型流程自测

- M4-04b：`signalEndInfo` 原来把滤波器与振荡器一起当作持续声源，参数均衡器一接管输出，短声加混响就被判成持续音。现在滤波器按线性级处理，结束时间跟着输入走。草稿试听与草稿 WAV 改用导出面板的采样率与声道，时长继续走 `planDraftDuration`；新增比较窗，原稿、草稿、应用后、撤销后都按同一窗口渲染。五组浏览器场景对上：0.5 秒短声 24,000 帧、1.16 秒混响加均衡 55,680 帧、1.76 秒长尾 84,480 帧、持续音手动 1.5 秒 72,000 帧、44.1 kHz 单声道 51,156 帧。草稿与应用后、应用后与正式导出逐字节相同。 [结果](development/tasks/m4-04b-agent-draft-render-duration.md#2026-12-04--滤波器尾部导出设置与比较窗programmer-自测) · [JSON](../work/prog-m4/m404b/m4-04b-result.json)
- M4-06d：混响的干湿交叉淡化先把干声乘 `1 - wet`，`anae.gain` 上限是 1，单个增益级补不回来。新增并联干路补偿，干声按 `wet` 与混响输出在混音器相加，干声精确还原，原增益与起音锁定不动；补偿量先取解析值，再按实际渲染的 0–0.12 秒 RMS 校正。脚本化替身 −0.23 dB，真实 Qwen 330 Hz −0.23 dB、880 Hz +0.24 dB；尾窗 0.0053–0.0088 可测，峰值 0.476–0.489，应用一次、撤销一次，原稿与撤销后逐字节相同。 [结果](development/tasks/m4-06d-reverb-level-preservation.md#2026-12-04--并联干路补偿与三组自测programmer-本轮) · [JSON](../work/prog-m4/m406d/m4-06d-result.json)
- M4-08：从空画布用真实 Qwen 复跑完整流程。`task-23` 生成锯齿波、LFO、低通与增益组成的可编辑短声，`task-24` 追加混响与补偿；制作摘要、草稿节点与连线、7 步回放、试听、应用、手调增益、锁定起音、撤销、导出 0.5 秒 WAV（24,000 帧、峰值 0.8158）、保存重开与继续编辑都通过。离线替身 34 项覆盖取消、提交门和过期草稿。 [结果](development/tasks/m4-08-agent-prototype-acceptance.md#2026-12-04--从空工程复跑的浏览器流程programmer-准备) · [JSON](../work/prog-m4/m408/m4-08-result.json)
- 已知限制：持续音的中频湿声与干声同相或反相叠加，反相时干路最多还原干声，补不回这部分相消。M4-08 的激光声三轮回跑为 −1.09、−1.52、−1.57 dB，都超过 ±1 dB；M4-06d 的两份固定夹具不受影响，换个工程种子后的正相样例也能收敛到 −0.13 dB。包络工具、真实多模态与 v4 仍各自等待评审。
- 全套 417 项 TypeScript 测试、11 项 Python 契约测试、契约类型检查、编辑器构建与整套构建通过。分支 `agent-real-model-validation`，基线 `907c054`，本机没有 `git` 可执行文件，按内容归一化比对只有本轮改动的文件，未提交、未推送。

## 2026-12-04 · 两组真实混响独立复验

- 普通画布分别用锁定的 330 Hz 正弦和 880 Hz 方波向 Qwen 发出「再加一点空间感，保留现在的音量」。两次都添加 1 秒混响，草稿与应用后 WAV 各 55,680 帧、48 kHz 双声道，逐字节一致。各应用一次、撤销一次，原稿与撤销后的 7,680 帧 WAV 逐字节一致。
- 两组有声窗 RMS 分别下降 3.19、2.63 dB，仍未达到 ±1 dB。0.30–1.10 秒混响尾部为 −41.07、−45.51 dBFS，峰值 0.362、0.387，无削波。原稿与混响结果使用自动导出，长度不同。 [测量与复跑](development/tasks/m4-06d-reverb-level-preservation.md#2026-12-04--两组真实混响独立复验)
- 直接跑渲染器时长分析，原短声、1 秒混响、1.6 秒混响分别为 0.16、1.16、1.76 秒。混响后接参数均衡器会被归类为持续音。草稿导出仍固定 48 kHz 双声道。 [待修边界](development/tasks/m4-04b-agent-draft-render-duration.md#2026-12-04--独立复验与剩余边界)
- 全套 409 项、11 项公共契约、15 项定向检查、契约类型检查和编辑器构建通过。下一组依次完成 M4-04b、M4-06d，再准备 M4-08 整体浏览器验收。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 混响验收收口

- 真实混响保持音量统一回到 [M4-06d](development/tasks/m4-06d-reverb-level-preservation.md)。先对齐草稿与正式导出，再用固定夹具、固定测量窗一次完成真实验收。M4-06e 留作失败记录，包络工具等评审结论。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 混响时长与回放独立复验

- 独立 Chrome 用同一短声分别跑替身和真实 Qwen。替身有声窗 RMS 差 +0.008 dB，草稿与应用后 WAV 逐字节一致。真实任务添加合法混响并保留锁定，RMS 下降 3.96 dB，转 M4-06e。原稿自动导出 0.16 秒，真实草稿与应用后分别为 1.50、1.16 秒，转 M4-04b。 [WAV 复算](../work/tech-leader-m4-reverb/wav-review.json)
- 独立 Chrome 验证准备零高亮，随后依次高亮节点、连线、输出。同页普通重复事件及重复终态都只交付一次、计数为 1。 [浏览器记录](../work/tech-leader-m4-reverb/m4-07c-result.json)
- 408 项 TypeScript、11 项公共契约、34 项定向检查、契约类型检查和编辑器构建通过。34 项含三项 SDK 包络测试。真实 Agent 包络待工具评审。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 输入、混响与进度隔离独立复验

- 两条真实浏览器输入原样进入 Qwen 请求。应用混响后锁定起音和手调 0.45 均保留。复算两组 0.5 秒 WAV 的中段 RMS，分别下降 5.87 和 4.49 dB。混响节点通过，保持原音量和完整尾部验证转 M4-06d。 [真实任务](../work/tech-leader-agent-levels/m4-06c-real.json) · [WAV 复算](../work/tech-leader-agent-levels/wav-review.json)
- 延迟 A 的事件页和终态补读都未改写 B。跨终态重连和基本节点、连线高亮通过。回放在 0/3 提前高亮首节点，3/3 未高亮输出线，[1,2,2] 的同页重复计数仍为 0，转 M4-07c。 [浏览器复验](../work/tech-leader-agent-levels/m4-07-scripted.json)
- 408 项 TypeScript、11 项契约、20 项定向检查、契约类型检查和编辑器构建通过。本轮真实激光请求原样送达，包络仍待 Agent 工具评审。 [当前验收组](development/tasks/README.md#当前验收组)

## 2026-12-04 · 编辑器部署体验交接与 Agent 验收

- 模块列表可单独滚动，画布固定在工作区。构建版 Chrome 在 1440 × 900 把列表滚到底并把混音器拖上画布，画布位置和尺寸保持一致；640 × 800 验证模块点击放置。 [M2-33c](development/tasks/m2-33c-fixed-canvas-and-node-library.md)
- M4-01 本地 HTTP 服务复验通过，成功和取消都有事件记录。真实文本服务适配已进入源码，当前缺后端凭据，未向真实模型发请求。
- M4-02 复验未知工具拒绝、模拟和本地 HTTP 测试服务均可生成隔离草稿并导出真实 WAV。M4-03 在默认画布复验生成、试听、应用和撤销；应用只增加一次修订，一次撤销后的 WAV 与应用前逐字节相同。手工改动、切换工程、连续点击与锁定用例通过。
- 独立发布副本 377 项 TypeScript、11 项 Python 契约、11 项 CLAP、类型检查和两套构建通过。Developer B 从 main 体验现有编辑器；正式 v4 入口继续按 ADR 0005 单独评审。 [部署和复验](development/developer-b-handoff.md#from-main-deploy)

## 2026-12-04 · 真实 Provider 接入、外部回复校验与编辑器应用草稿

- M4-01 新增最小 Agent 后端：`services/agent-runtime` 的 OpenAI 兼容 Provider 与任务服务，`services/api` 的 HTTP 入口（任务、事件、取消、健康检查，没有写图路由）。端点、模型、密钥只从后端环境变量读取，缺配置时入口以退出码 1 停止并说明缺哪一项。离线覆盖缺配置、401、超时、取消、迟到回复和坏返回；本地脚本化测试服务跑通一次 HTTP 往返（5 条事件、3 个工具建议、耗时 121 ms）与一次取消。**真实模型调用未进行**：环境没有任何 `ANAE_AGENT_*` 凭据，连通状态待验。 [任务卡](development/tasks/m4-01-agent-service.md#2026-12-04--真实文本-api-接入凭据未配置) · [记录](../work/m4-01/offline-service-events.json)
- M4-02 修掉独立复验发现的两处问题：未知工具带 `output` 会被当成改输出，缺端点的连线会抛异常。新增共享的 `packages/agent-tools` 白名单解析器，`add-node`、`connect`、`set-output` 之外的工具有显式拒绝分支，缺字段返回带 `tools[i]` 路径的错误；`buildDraft` 入口再校验一次，外部 JSON 不会走到解引用。浏览器分别用内置模拟回复和本地 HTTP 测试服务生成草稿：两种来源得到同一草稿，原图峰值 32768、草稿 8192，均为 24,000 帧，原工程未变；未知工具被拒且工程不动。 [任务卡](development/tasks/m4-02-agent-tool-calling.md#2026-12-04--外部回复转草稿修复两项验收问题) · [结果](../work/m4-02/m4-02-result.json)
- M4-03 在正常编辑器加入最小 Agent 草稿入口：生成、试听、应用、丢弃。应用走现有 `commit`，一次 `graph.apply`、一个修订、进入撤销栈。浏览器实测应用后修订 0→1、47,974 个采样改变，一次撤销后 WAV 与撤销前逐字节相同；手工改参、切换工程、连续点击和锁定都给出明确结果且不误提交。草稿来源标注为模拟建议，真实 Provider 待凭据。 [任务卡](development/tasks/m4-03-draft-and-commit.md#2026-12-04--手动应用草稿本地验证) · [结果](../work/m4-03/m4-03-result.json)
- 当前工作区 377 项 TypeScript 测试（本轮新增 15 项：后端 13、草稿 2）、11 项 Python 契约、契约类型检查和编辑器构建通过。分支 `feat/m2-editor-checkpoints`，本机仍无 `git` 可执行文件；`.git/index` 比对得到 70 个已跟踪文件有改动、0 个缺失，本轮新增 `services/`、`packages/agent-tools/` 与编辑器 Agent 草稿文件。没有提交或推送。
- 下一项是 Tech Leader 独立复验。M4-01 的真实调用需要项目负责人授权的凭据；真实建议接入草稿与界面后，同一套浏览器脚本可直接复跑。契约层面的三条建议（请求携带工程摘要、建议内容的事件通道、`TIMEOUT` 错误码）仍需评审。

## 2026-12-04 · Agent 取消、真实草稿 WAV 与 v4 回归独立验收

- M4-01b 通过。独立重录六条场景：提交前取消／超时零次写入，提交中按实际结果发出唯一终态，成功先有提交事件，失败不改图。缺节点的新增命令在调用引擎前被拒绝。 [事件记录](../work/tech-leader-m4-api-gate/agent/events.json)
- M4-02 的本地草稿通过。独立 Chrome 生成草稿并从页面下载原图和草稿两个 48 kHz 双声道 WAV，均为 24,000 帧，峰值由 32768 降至 8192。原工程保持修订 0、一个节点、零连线、原输出。另发现当前试验构建器会把带 `output` 的未知工具误当成改输出，缺端点的连线会抛异常。接真实响应前在 M4-02 补工具白名单和运行时结构校验。 [浏览器状态](../work/tech-leader-m4-api-gate/m4-02/m4-02-result.json) · [WAV 对照](../work/tech-leader-m4-api-gate/wav-review.json) · [异常工具复现](../work/tech-leader-m4-api-gate/agent/tool-boundary.json)
- M2-52 兼容复验通过。旧工程打开与 WAV 对照通过，v4 隔离页另存重开通过，正常画布仍明确拒绝 v4 并保留工程。正常画布接入仍待审。 [浏览器回归](../work/tech-leader-m4-api-gate/m2-52/m2-52-result.json)
- 362 项 TypeScript、11 项 Python 契约、11 项 CLAP、契约类型检查和两套构建通过。音频验收为文件及峰值对照，主观听感待确认。
- 下一轮先接真实文本 API，再验证真实建议转化为隔离草稿，最后验收用户确认应用及撤销。此路径使用现有图与 SDK，v4 格式审批独立推进。 [任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · v4 接入复核、Agent 取消边界与本地草稿

- M2-52 的审批仍未齐：ADR 0005 还是提议，仓库里没有项目负责人确认格式或 Developer B 完成 Studio 兼容性审阅的记录，因此正常画布的 v4 打开与另存没有接线，本项不计为通过。按验收材料重跑了浏览器回归：正常画布仍拒绝 v4 且当前工程保留，v1 导出与参考 WAV 逐字节相同，v2 编辑、默认另存版本 2、重开后值保留，v4 隔离页改参另存重开与参考 WAV 逐字节相同。 [任务卡](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--本轮复核审批仍未齐) · [结果](../work/m2-52/m2-52-result.json)
- M4-01b 修掉了「任务已结束但工程仍改变」。原因是取消或超时在 `engine.apply` 进行中先写了终态，提交完成后 `run()` 看到终态直接返回。现在任务分 `planning`、`committing`、`ended` 三段：提交前取消或超时不会调用引擎，提交中取消或超时记为 deferred，终态按真实提交结果产生，成功必带 `graph.committed`。缺 `node` 的 `node.add` 等错误在调用引擎前就以 `INVALID_SCHEMA` 拒绝。六条场景写入 `work/m4-01b/events.json`，定向 16 项通过。 [任务卡](development/tasks/m4-01b-agent-commit-boundary.md#2026-12-03--返修与验证记录)
- M4-02 跑通了本地草稿。模拟模型把「在输出前加一个增益，把音量调低」变成三个工具调用，构建器用公共 SDK 查询 25 个模块、校验端口与参数，在工程副本上生成草稿。浏览器实测原图 24,000 帧、峰值 32768，草稿同样 24,000 帧、峰值 8192（比值 0.250），源工程修订 0、1 个节点、0 条连线保持不变。非法端口、越界参数、未注册模块、重复连线和锁定拒绝由 7 项定向测试覆盖。 [任务卡](development/tasks/m4-02-agent-tool-calling.md#2026-12-03--本地草稿验证记录) · [结果](../work/m4-02/m4-02-result.json)
- 当前工作区 362 项 TypeScript 测试（新增 16 项）、11 项 Python 契约、契约类型检查和编辑器构建通过。`tests/agent` 本轮加入 `tsconfig.json` 的 include，编辑器构建会检查这组测试。分支 `feat/m2-editor-checkpoints`，本机仍没有可用的 `git` 可执行文件；用 `.git/index` 解析与工作区比对得到 69 个已跟踪文件有改动、0 个缺失，本轮新增 `agent-draft.ts`、`pilot-agent.html`、`pilot-agent.ts` 和 `tests/agent/` 四个文件。没有提交或推送。
- 下一项是 Tech Leader 统一复验。M2-52 继续等审批；M4-01b 的契约建议（超时错误码、结构化返回、提交中的取消语义）需要契约负责人评审后再进正式后端。

## 2026-12-03 · Core 收尾与 Agent 离线独立验收

- M2-50c 通过。独立 Chrome 复跑不同输出的两份定义导入、四实例调参、拒绝坏定义、撤销和保存重开。两份定义 ID 不同，四类错误给出字段路径，重开保留定义、输出和调过的 316 Hz。旧四实例参考与三次重复导出逐字节一致。新混音保存前后有 10/48,000 个 16 位声道样本相差 1，同一修订连续导出也出现 6、8 个样本相差 1。该工程只在格式、帧数和工程语义相同的前提下接受这类差值，保留逐字节结果。其余可稳定复现的基线保留逐字节要求。浮点差异成因尚未独立定位。 [浏览器与 WAV](../work/tech-leader-m2-50c-52/m2-50c/m2-50c-result.json)
- M2-52 在当前版本的独立浏览器回归通过：正常画布仍拒绝 v4，原项目保留；普通 v1 WAV 与参考一致，v2 编辑、素材、保存重开和导出一致，隔离页 v4 改参并重开 WAV 一致。正式画布的打开及另存依旧待 ADR 0005 评审。 [回归结果](../work/tech-leader-m2-50c-52/m2-52/m2-52-result.json)
- M4-01 的七个离线测试和五条事件录制独立复跑通过。追加把提交暂停在写入前再触发取消或超时，随后放行：事件已经出现取消或失败，工程却从修订 0 变为 1，且无提交事件。缺节点字段的新增命令也通过初步校验。新用例转 M4-01b。 [事件记录](../work/tech-leader-m2-50c-52/agent/events.json) · [竞态复现](../work/tech-leader-m2-50c-52/agent-commit-race.json)
- 346 项 TypeScript、11 项 Python 契约、11 项 CLAP、契约类型检查及编辑器与 CLAP 构建通过。主观听感待项目负责人确认。下一轮按 M2-52、M4-01b、M4-02 推进，Agent 项限本地测试。 [任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-50c、M2-52、M4-01 本地自测

- M2-50c 修复了子图输出身份和坏定义提示。同一选区的两份定义输出分别在增益后和增益前，编号从 `anae.subgraph.user-2cd00fd6e9904801`（输出 `amp`，峰值 13107）变为 `anae.subgraph.user-dc2e24579cd1ea96`（输出 `fm`，峰值 32768），两份都能导入同一工程。四实例工程调参后另存重开，调过的 316 保留，WAV 与保存前最大差 1 LSB；已有四实例工程导出与仓库参考 WAV 逐字节相同（`12c38179…`）。`nodes:[null]`、坏端点、坏参数映射、坏连线都给出带路径的提示，画布、修订、定义和历史保持不变。 [任务卡](development/tasks/m2-50c-subgraph-output-identity.md#2026-12-03--实施与验证记录)
- M2-50c 顺带发现一个测量口径问题：这个四声部混音工程同一修订连续导出会出现最多 1 LSB 的差异，未改动的四实例工程连续三次导出则逐字节相同。是否把 ±1 LSB 作为这类工程的 WAV 对照口径，留给统一复验确认。
- M2-52 审批状态没有变化，正常画布的 v4 打开和另存仍未接线。本轮补做不改入口的本地复验：正常画布打开 v4 提示「不支持的工程文件版本：4」且修订、卡片不变；v1 与参考 WAV 逐字节相同；v2 带素材工程可编辑、默认另存仍是版本 2、重开值保留；v4 隔离页打开、改参、另存、重开与参考 WAV 逐字节相同。 [任务卡](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--待审批下的本地复验记录)
- M4-01 在测试和示例范围跑通本地替身。一条文本任务按 `agent.started` → `agent.plan` → `graph.committed` → `agent.succeeded` 完成，超时、取消、取消后迟到响应和坏结构都只产生一次终态，失败场景的图与修订不变。新增 7 项测试和离线录制脚本，实际事件流写入 `work/m4-01/events.json`。记录了 4 个契约缺口（超时码、结构化返回、取消边界、历史缺口），都没有改公共契约。 [任务卡](development/tasks/m4-01-agent-service.md#2026-12-03--本地验证记录)
- 当前工作区 346 项 TypeScript 测试、11 项 Python 契约、契约类型检查和编辑器构建通过。分支 `feat/m2-editor-checkpoints`，本机没有可用的 `git` 可执行文件，状态用 `.git/index` 解析后与工作区逐文件比对得到：68 个已跟踪文件有改动、0 个缺失、`.git` 外新增文件包含本轮与 M2-35 至 M2-52 的源码和文档。没有提交或推送。
- 下一项是 Tech Leader 统一复验；M2-52 继续等待项目负责人确认格式和 Developer B 的 Studio 兼容性审阅。

## 2026-12-03 · 多定义、可移植交接与 v4 接入材料独立验收

- M2-50b 的原复现通过。220／330 Hz 两份定义使用不同 ID，同一试用画布可导入四实例、分别调参，重开 WAV 与保存前及参考文件逐字节相同。缺整项 `nodes` 的文件明确提示。另发现仅改变同一选区的输出，子图仍共用 ID；直出与经过增益的真实 WAV 峰值分别为 1.0 和 0.4。文件中 `nodes: [null]` 仍会抛出未处理异常。两项转 M2-50c。 [浏览器主流程](../work/tech-leader-m2-52-review/result.json) · [边界](../work/tech-leader-m2-52-edge/edge-result.json) · [WAV](../work/tech-leader-m2-52-review/wav-review.json)
- M2-51b 技术复验通过。隔离源码副本未带历史 `work/`，从仓库夹具重跑 14 项定向测试、335 项全套、11 项契约、类型检查和构建。真正的 Chrome Web Audio 导出 v1 两层工程及 v4 试验工程，与仓库 WAV 逐字节相同。Developer B 审阅待完成。 [干净副本 WAV](../work/tech-leader-m2-52-review/clean-handoff.json)
- M2-52 验收材料通过审阅。实际用默认画布打开 v4，提示「不支持的工程文件版本：4」，当前工程未切换。正常画布的 v4 打开和另存有待项目负责人确认格式及 Developer B 审阅。调整验收文档，让隔离验证指向仓库内的复跑指南。 [验收材料](development/v4-editor-acceptance.md)
- 当前工作区的 335 项 TypeScript、11 项 Python 契约、11 项 CLAP、契约类型检查和两套构建均通过。音频结论基于实际 WAV，主观听感待人工确认。下一轮 M2-50c、M2-52、M4-01 本地验证。 [任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-50b、M2-51b、M2-52 统一自测

- 335 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建全部通过。
- M2-50b：内容寻址 ID 区分不同导出，四实例共工程、分别调参、保存重开 WAV 一致；坏 JSON 有具体诊断。
- M2-51b：仓库夹具和真实后端脚本落地；无 `work/` 干净副本的定向、全套、契约、类型检查和构建通过，真实 WAV 与夹具一致。
- M2-52：验收矩阵和接入步骤已交付；正常画布 v4 打开／另存未接线，等待格式批准和 Studio 审阅。
- 公共 SoundGraph 0.2.0、SDK 和默认入口未改；M2-52 的接线明确标记待审批。
- 证据：[M2-50b](development/tasks/m2-50b-subgraph-export-identity.md#2026-12-03--实施与验证记录) · [M2-51b](development/tasks/m2-51b-portable-sdk-handoff.md#2026-12-03--可移植交接记录) · [M2-52](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--验收材料记录) · [v4 验收材料](development/v4-editor-acceptance.md)

## 2026-12-03 · M2-50b 多份自制子图共存

- 自定义子图改用内容寻址 ID（源图、参数、包络和内部连线），不同声音得到不同 ID；导入、保存和重开保持原 ID／版本。
- 文件与粘贴共用完整结构校验；缺 `nodes`、坏 JSON、重复 ID／版本、采样、事件、跨层和参数不足都给出明确提示，当前画布、定义目录和修订保留。
- 从 220／330 Hz 两个源工程各导出一份定义，在同一目标工程导入四实例；分别改 A 后左 221→316 Hz、右 326→432 Hz，保存重开 WAV 逐字节一致（`12c38179…`）。
- 封装测试 5 项、全套 335 项、契约 11 项和编辑器构建通过。[任务卡](development/tasks/m2-50b-subgraph-export-identity.md#2026-12-03--实施与验证记录) · [测量](../work/m2-50b/measurements.json)

## 2026-12-03 · M2-51b 可移植 SDK 交接

- 新增 `tests/fixtures/handoff/`：手动工程、v4 子图＋采样工程、两份不同子图定义、多定义工程及对应 WAV；全部由本仓库生成，README 记录 SHA-256 和来源。
- 交接文档移除 9 个 `work/` 链接；新增浏览器真实后端脚本 `real-render.mjs` 和 Developer B 验收步骤。
- 复制不含 `work/` 的仓库、链接 `node_modules` 后：定向 14 项、全套 335 项、契约 11 项、类型检查和编辑器构建通过；真实 Web Audio 导出 `875de0c8…` 和 `3f5aa9dd…`，与夹具逐字节相同。
- [任务卡](development/tasks/m2-51b-portable-sdk-handoff.md#2026-12-03--可移植交接记录) · [交接文档](development/core-sdk-handoff.md) · [夹具说明](../tests/fixtures/handoff/README.md)

## 2026-12-03 · M2-52 v4 正常编辑器接入验收材料

- 新增 [`v4-editor-acceptance.md`](development/v4-editor-acceptance.md)：识别方式、入口、14 项验收矩阵、正常画布接入步骤、Studio／第三方影响和回退。
- 当前 v4 读取器、坏字段、未知版本、子图内采样拒绝、顶层采样、名称、布局、v1/v2/v3 回归均有证据；隔离页 v4 改参、另存和新配置重开 WAV 已通过。
- **正常编辑器画布的 v4 打开和另存未接线**，因为 ADR 0005 仍为提议、项目负责人未确认格式、Developer B 未完成 Studio 兼容性审阅；该项明确标记待审批，不能算已验收。
- [任务卡](development/tasks/m2-52-formal-project-editor-entry.md#2026-12-03--验收材料记录)

## 2026-12-03 · 工程试运行、子图复用和 SDK 独立验收

- M2-49 隔离试运行通过。子图内采样的定向用例通过，坏绑定被拒且当前项目保留。Chrome 实测 v4 两个子图与顶层采样共存，只改 A 后右声道 24,000 个样本一致，新 Chrome 配置重开 WAV 逐字节一致。v1、v2、v3 与各自的旧 WAV 基线一致，正式生产构建未包含隔离页。 [浏览器](../work/tech-leader-m2-49-51/verified/pilot/pilot-result.json) · [新配置](../work/tech-leader-m2-49-51/verified/fresh/fresh-result.json) · [旧工程](../work/tech-leader-m2-49-51/legacy/legacy-result.json)
- M2-50 单定义主流程通过。实际从画布封装，在第二工程放两份、连线、调其中一份并导出。另一声道 24,000 个样本一致，保存重开 WAV 逐字节相同。用两份不同源工程分别导出 220、330 Hz 的子图，却得到同一 ID 和版本，第二份导入被拒。文件导入缺字段的 JSON 会抛异常，页面没有新提示。两项由 M2-50b 返修。 [主流程](../work/tech-leader-m2-49-51/verified/author/result.json) · [边界复现](../work/tech-leader-m2-49-51/edge-retry/checks/author-boundaries.json) · [WAV 对照](../work/tech-leader-m2-49-51/wav-review.json)
- M2-51 的 SDK 流程通过。测试替身与浏览器真实后端均复验模块发现、改参、提交事件、修订冲突和锁定拒绝，真实后端输出 48 kHz WAV。交接文档有 9 个本地 `work/` 路径未纳入 Git，当前只能在持有旧产物的工作区完整复跑，移植转 M2-51b。 [真实 SDK](../work/tech-leader-m2-49-51/sdk/real/sdk-real.json) · [交接样例核对](../work/tech-leader-m2-49-51/handoff-paths.json)
- 333 项 TypeScript、11 项 Python 契约、11 项 CLAP、契约类型检查和编辑器／CLAP 构建通过。12 项本轮定向测试通过。WAV 已实测，主观听感待项目负责人确认。下一轮按 M2-50b、M2-51b、M2-52 推进。 [任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-49、M2-50、M2-51 统一自测

- 333 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建全部通过。
- M2-49：子图内部采样被拒绝；v4 隔离页完成两子图＋顶层采样打开、改 A、另存和新配置重开，右声道与素材绑定保持，坏文件保留当前工程，v1／v2／v3 回归通过。
- M2-50：从选区导出用户子图定义，第二工程导入并放置两份，A 改参、B 保持，保存重开 WAV 一致。
- M2-51：十项验收登记、SDK 真实 Core＋测试替身流程、样例／WAV、兼容说明、正式格式状态和 Agent 检查清单已交付。
- 公共 SDK、SoundGraph 0.2.0、默认入口和正式 v4 接入未改；v4 仅在隔离页验证，等待格式审批。
- 证据：[M2-49](development/tasks/m2-49-formal-project-pilot.md#2026-12-03--隔离试运行记录) · [M2-50](development/tasks/m2-50-author-reusable-subgraph.md#2026-12-03--试用封装与复用记录) · [M2-51](development/tasks/m2-51-core-sdk-upgrade-handoff.md#2026-12-03--交接记录) · [交接文档](development/core-sdk-handoff.md)

## 2026-12-03 · M2-49 子图内采样与 v4 隔离试运行

- `expandSubgraphs` 和 v3→v4 迁移拒绝子图定义内部的采样节点，诊断带定义版本、局部节点和调用实例；顶层采样节点继续按普通工程规则工作。
- 新增隔离页 `apps/anae-editor/pilot-v4.html`，只在开发服务器手动打开；v4 样例包含两份纯 DSP 子图、一个顶层内嵌 WAV 采样节点。
- 浏览器实测：A 音高 660→550，左声道 663→547 Hz，B 和采样所在右声道逐样本不变；另存后新 Chrome 配置重开，24,000 帧 WAV 逐字节相同（`875de0c8…`）。
- 坏素材引用被拒且当前工程保留；v1／v2／v3 重新打开并分别对照旧 WAV。全套 333 项、契约 11 项、类型检查和编辑器构建通过。[任务卡](development/tasks/m2-49-formal-project-pilot.md#2026-12-03--隔离试运行记录) · [WAV 测量](../work/m2-49/measurements.json)

## 2026-12-03 · M2-50 从选区封装和复用子图

- 新增 `subgraph-author.ts` 和试用页头「导出子图」「导入子图」：从选区生成零输入、单输出、两个公开参数的版本化定义；导入支持粘贴／文件，并一次放置两份实例。
- 拒绝外部入边、多出口、采样、嵌套、事件、跨声层、少于两个参数和重复 ID／版本；导出不改原画布，导入失败回退定义与工程。
- 实测：源工程导出 `anae.subgraph.user-custom@0.1.0`，第二工程导入两份；只改 A 频率 220→550，左声道 221→547 Hz，B 右声道 24,000 采样逐样本不变；保存重开 WAV 逐字节一致（`a887aebb…`）。
- 定义测试 3 项、全套 333 项、契约 11 项和编辑器构建通过。[任务卡](development/tasks/m2-50-author-reusable-subgraph.md#2026-12-03--试用封装与复用记录) · [测量](../work/m2-50/measurements.json)

## 2026-12-03 · M2-51 Core／SDK 交接

- 新增 [`core-sdk-handoff.md`](development/core-sdk-handoff.md)：十项验收逐项证据、样例与 WAV、兼容状态、正式格式审批状态、待确认事项和 Agent 开工检查清单。
- 新增 SDK 交接测试：真实 Core + 公共 SDK + 测试替身渲染器，覆盖模块查询、读图、有效改参、`lastCommit`、过期修订和锁定拒绝。
- 真实 Web Audio 适配器证据沿用 M2-31／M2-42／M2-46／M2-49 的 WAV；公共 SoundGraph 0.2.0、SDK 方法名和命令格式未改，v4 仍是待评审提案。[任务卡](development/tasks/m2-51-core-sdk-upgrade-handoff.md#2026-12-03--交接记录)

## 2026-12-03 · 迁移返修、变体队列和手动编辑器独立验收

- M2-48b 原故障通过复验。迁移的 6 项定向测试从仓库外运行通过；旧有损顶层采样、损坏字段和挂空绑定被拒绝。v3 和 v4 合法样例在 Chrome 渲染的 48 kHz 双声道 WAV 逐字节一致。另发现采样节点放在子图定义内部时仍会被放行，展开成两个没有绑定的采样节点。正式接入前由 M2-49 补齐。 [迁移复验](../work/tech-leader-m2-31/migration/result.json) · [子图内采样复现](../work/tech-leader-m2-31/migration/nested-sample-boundary.json)
- M2-28b 独立复验通过。连续采纳只有一次提交，一次撤销恢复原 WAV；队列前的手工编辑保留，换同 ID、同修订工程后旧候选清空。变体另存重开 WAV 与保存前一致。 [浏览器结果](../work/tech-leader-m2-31/variant/result.json)
- M2-31 技术复验通过。用独立 Chrome 从空画布制作两层、七节点工程，复验拖线、包络、锁定、独奏、复制、删除和撤销重做。用新的 Chrome 配置打开该次实际保存的工程，48 kHz 双声道、12,000 帧 WAV 逐字节相同。带素材 v2、试用变体和坏文件保护通过。FM 与模态共振 WAV 已复跑并测量；项目负责人听感待确认。 [画布操作](../work/tech-leader-m2-31/main/build-result.json) · [重开](../work/tech-leader-m2-31/fresh-verified/fresh-result.json) · [兼容](../work/tech-leader-m2-31/compat/compat-result.json) · [WAV 对照](../work/tech-leader-m2-31/wav-review.json)
- 全套 326 项 TypeScript、11 项 Python 契约、11 项 CLAP、契约类型检查、编辑器与 CLAP 构建通过。下一轮按 M2-49、M2-50、M2-51 推进；正式 v4 接入和 Agent 主开发各有评审关口。 [任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-48b、M2-28b、M2-31 统一自测

- 326 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建全部通过。
- M2-48b：早期有损 v3、损坏 v4 的字段／引用被拒绝；合法 v1／v2／v3→v4 保留名称、素材、绑定、定义、参数、布局和 WAV；测试从仓库外绝对路径也通过。
- M2-28b：双采纳只提交一次，单次撤销恢复父 WAV；前置手工编辑保留、旧候选过期拒绝；同 ID／同修订切换清空候选；保存重开 WAV 一致。
- M2-31：从空画布完成两层手动工程、组复制／批量删除／撤销重做、锁定和独奏；新 Chrome 配置重开 WAV 逐字节相同；带素材、试用变体、坏文件保护及 FM／模态试听用例已交付。
- 公共 SDK、正式 v4 入口和文件版本未改；工作区改动保留，等待 Tech Leader 统一复验和项目负责人听感确认。
- 证据：[M2-48b](development/tasks/m2-48b-formal-migration-validation.md#2026-12-03--实施与验证记录) · [M2-28b](development/tasks/m2-28b-variant-adoption-queue.md#2026-12-03--实施与验证记录) · [M2-31](development/tasks/m2-31-manual-prototype-acceptance.md#2026-12-03--手动整体验收记录) · [复跑说明](../work/m2-31/README.md)

## 2026-12-03 · M2-48b 迁移与正式字段校验

- v3 迁移遇到残留采样节点但无素材／绑定的文件直接拒绝，诊断带 `graph.nodes[索引] (节点 ID)`；源文件只读。合法 v3 → v4 仍通过。
- v4 读取复用普通工程布局、名称、绑定、素材规则，并拒绝数值名称、`null` 绑定、`[null]` 素材、非法布局、未知引用、坏 base64 和挂空素材引用；v2 缺失素材恢复保留，故意留空的采样节点仍可读。
- 测试夹具改为模块相对定位；从 `C:\` 以绝对路径运行 `formal-project.test.ts` 6 项通过。全套 326 项、契约 11 项、类型检查和编辑器构建通过。
- v3／v4 合法迁移 WAV 仍为 5,760 帧、23,084 字节、`865f0e28…`。[任务卡](development/tasks/m2-48b-formal-migration-validation.md#2026-12-03--实施与验证记录) · [结果](../work/m2-48/result.json)

## 2026-12-03 · M2-28b 变体采纳队列保护

- 采纳增加进行中标记、项目会话和父修订的队列内复核；连续触发两个候选只提交一次，排在候选前的手工编辑保留并被判过期，成功切换工程（含同 ID／同修订文件）清空旧候选。
- Chrome 实测：双触发修订 7→8，一次撤销恢复 660／0.4 且 WAV 回到基线；手工编辑 700 后旧候选被拒；同 ID 同修订文件打开后候选清空；采纳后另存重开 WAV 逐字节一致。
- 变体测试 3 项、全套 326 项、契约 11 项和编辑器构建通过。[任务卡](development/tasks/m2-28b-variant-adoption-queue.md#2026-12-03--实施与验证记录) · [结果](../work/m2-28b/result.json)

## 2026-12-03 · M2-31 手动编辑器整体验收样例

- 默认编辑器从空画布手动制作两层、7 节点、6 条节点连线加输出的短音效；实际完成摆点、拖线、改参、两个增益包络、锁定／解锁、Noise 独奏、框选两节点复制粘贴（7→9）、批量删除（9→7）、撤销删除和粘贴、参数撤销／重做。
- 保存前导出 48 kHz 双声道 12,000 帧 WAV（`3f5aa9dd…`）；新 Chrome 配置重开后导出逐字节相同。
- 兼容复验：带素材 v2、子图试用变体重开 WAV 与各自基线一致；坏候选提示 `INVALID_SCHEMA` 且当前修订／参数／画布不变。FM 与模态共振试听 WAV 和测量已附。
- [任务卡](development/tasks/m2-31-manual-prototype-acceptance.md#2026-12-03--手动整体验收记录) · [复跑说明](../work/m2-31/README.md) · [测量](../work/m2-31/measurements.json)

## 2026-12-03 · 保存保护、格式迁移与声音变体独立验收

- M2-47b 通过。Chrome 确认试用工程拒绝导入和改名，画布及修订保留。无素材试用工程保存重开、普通带素材 v2 工程重绑后保存重开，导出的 WAV 均与各自重开前逐字节相同。M2-47 的试用保存阻塞解除。 [浏览器结果](../work/tech-leader-m2-28-48/m2-47b/result.json)
- M2-48 的合法迁移样例通过。v3 与 v4 只读样例各渲染 48 kHz 双声道 5,760 帧，WAV 逐字节相同。复验发现修复前已丢素材的 v3 仍可被迁移并标为成功，v4 读取器也接受类型错误的名称、绑定与素材条目。迁移定向测试从仓库外单独运行时，3 项因样例定位报 `ENOENT`。需完成 M2-48b 后再评审正式接入。 [合法迁移](../work/tech-leader-m2-28-48/m2-48/result.json) · [失败边界](../work/tech-leader-m2-28-48/migration-boundaries.json)
- M2-28 主流程通过。同种子两次生成一致，试听和丢弃保持父图；单次采纳与撤销、保存重开均通过真实 WAV 对照。在同一浏览器回调内连续提交两个候选，修订从 7 跳到 9，一次撤销只回到第一个候选。整项等待 M2-28b。 [浏览器结果](../work/tech-leader-m2-28-48/m2-28/result.json) · [重复采纳](../work/tech-leader-m2-28-48/edges/duplicate-adoption.json) · [WAV 对照](../work/tech-leader-m2-28-48/wav-review.json)
- 324 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建均通过。独立复验覆盖播放控制及实际文件内容；主观听感留给项目负责人。
- 下一轮依次修复迁移边界、保护变体采纳，然后用现有入口准备多层音效的手动整体验收。 [当前顺序](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-47b、M2-48、M2-28 统一自测

- 324 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器与 CLAP 构建全部通过。
- M2-47b：试用导入／重绑／采样节点粘贴／改名被明确拒绝；保存兜底检查素材、绑定和名称，不写有损文件。带素材 v2 工程重绑、保存、新会话重开 WAV 逐字节一致。
- M2-48：ADR 0005 和规范提案给出 `anae-project`／`fileVersion: 4` 字段、v1／v2／v3／v4 兼容矩阵、Studio／第三方影响和回退；只读迁移测试保留调用、定义、参数、布局、名称、素材和计划，v3／v4 渲染 WAV 相同。
- M2-28：种子 424242 两次生成一致；试听／丢弃不改父图；手工编辑后旧候选被拒绝；采纳一次提交、一次撤销；同候选再次采纳和保存重开 WAV 逐字节相同；候选 1 与父工程频率／峰值可测不同。
- 公共 SDK、SoundGraph 0.2.0、默认入口和正式写入未改；v4 与声音变体正式入口等待评审。
- 证据：[M2-47b](development/tasks/m2-47b-trial-save-guard.md#2026-12-03--实施与验证记录) · [M2-48](development/tasks/m2-48-editor-project-format-review.md#2026-12-03--评审材料与验证记录) · [M2-28](development/tasks/m2-28-seeded-variants.md#2026-12-03--试用闭环实施与验证记录) · [保存保护](../work/m2-47b/result.json) · [迁移](../work/m2-48/result.json) · [变体](../work/m2-28/result.json)

## 2026-12-03 · M2-47b 试用保存保护

- 试用入口阻止素材导入、重绑、采样节点放置／粘贴和改名；保存前兜底拒绝采样节点、素材绑定和自定义名称，只提示具体原因，不写文件、不重置画布或修订。
- Chrome 复验：投放 WAV 被拒绝且无采样节点，修订仍为 7；重命名被拒绝且无改名窗口；保存重开仍无素材、WAV 一致；普通带素材工程重绑 `tone-05.wav`、保存、新会话重开后绑定和 WAV 一致。
- 试用保存测试 2 项、全套 324 项、契约 11 项、类型检查和编辑器构建（46 modules）通过。[任务卡](development/tasks/m2-47b-trial-save-guard.md#2026-12-03--实施与验证记录) · [结果](../work/m2-47b/result.json)

## 2026-12-03 · M2-48 正式工程格式与迁移评审材料

- 新增 [ADR 0005](adr/0005-editor-project-subgraphs.md) 和 [SoundGraph 规范提案](contracts/soundgraph.md#v4-正式工程格式)：`anae-project`／`fileVersion: 4`，保存调用图、`layout`、`nodeNames`、`sampleBindings`、`assets` 和精确版本定义，展开图按需生成。
- 给出 v1／v2／v3 试用／v4 正式／未知版本的打开、保存、另存、拒绝和恢复矩阵；说明 Studio、SDK、第三方工具及素材／名称／布局的无损规则。
- 只读迁移：v3 → v4 保留调用 ID、定义、参数和布局；v1／v2 → v4 保留名称、素材和绑定；未知版本、缺定义拒绝。迁移测试 4 项、全套 324 项、契约 11 项和类型检查通过；v3／v4 各渲染 0.12 秒 WAV 逐字节相同（`865f0e28…`）。
- [任务卡](development/tasks/m2-48-editor-project-format-review.md#2026-12-03--评审材料与验证记录) · [迁移 WAV](../work/m2-48/result.json)

## 2026-12-03 · M2-28 声音变体试用闭环

- 试用入口新增「声音变体」：种子 424242 生成 3 个候选，只改未锁定调用节点的公开数值参数；同种子两次生成完全一致，锁定节点／声层自动排除。
- 试听和丢弃不改父修订或 WAV；候选打开时手工改 A 后，旧候选采纳被“候选已过期”拒绝；采纳候选 1 一次提交、一次撤销，父 WAV 恢复。
- 候选 1 采纳后 A `1602 Hz／0.21`、B `173 Hz／0.52`；左声道约 1600 Hz、右声道约 168 Hz，与基线 663／326 Hz 可测不同；同候选再次采纳和保存重开 WAV 逐字节相同（`dbfaa817…`）。
- 变体测试 3 项、全套 324 项、契约 11 项和编辑器构建通过。[任务卡](development/tasks/m2-28-seeded-variants.md#2026-12-03--试用闭环实施与验证记录) · [结果](../work/m2-28/result.json) · [测量](../work/m2-28/measurements.json)

## 2026-12-03 · 子图试用编辑器独立验收

- M2-46b 通过。将工作目录切到不含 `work/` 的临时目录后运行候选文件定向测试，5 项通过。编辑器拒绝缺修订号的候选，保留当前工程。
- M2-47 无素材主流程及 M2-27 试用交付复验通过。Chrome 从磁盘打开两个子图实例，实测开始／停止、单项改参、锁定、撤销和重做。48 kHz 双声道 WAV 共 5,760 帧。只改 A 音高时，其左声道约 659.9 → 550.0 Hz，B 右声道 5,760 个样本完全相同。新 Chrome 配置重开后，WAV 与保存前逐字节相同。默认入口提示使用试用入口，普通和带素材旧工程的导出均与各自基线逐字节相同。播放操作及文件内容已复验，主观听感未评估。 [浏览器结果](../work/tech-leader-m2-47-160745/result.json) · [新配置重开](../work/tech-leader-m2-47-160745/fresh-profile.json) · [WAV 测量](../work/tech-leader-m2-47-160745/wav-review.json)
- M2-47 整体待返修。试用项目导入 WAV 后，采样卡片显示文件名，导出提示成功。重开后同一节点显示「未绑定」。候选文件没有素材字节和绑定，素材必须重新绑定。普通 v2 带素材工程的既有样例复验通过。 [浏览器复现](../work/tech-leader-m2-47-asset/asset-loss.json) · [M2-47b](development/tasks/m2-47b-trial-save-guard.md)
- 独立运行 TypeScript 315 项、Python 契约 11 项、CLAP 11 项、契约 TypeScript 类型检查、编辑器与 CLAP 构建，全部通过。
- 下一轮按 M2-47b → M2-48 → M2-28 自测交付。正式工程格式需评审，声音变体先在试用入口交付。 [当前顺序](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-46b、M2-47、M2-27 试用交付统一自测

- 315 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、`npm run build:editor` 和 `npm run build:clap` 全部通过。
- M2-46b：候选读取拒绝缺字段、损坏空图和 `null` 参数；合法空画布保留；旧普通／带素材夹具改为测试内生成，不再依赖 `work/`；有效候选 WAV 仍为 `a9fd0af3…`。
- M2-47：`?trial=subgraph` 试用入口从磁盘打开候选，画布保留两个调用节点，试听、停止和自动 0.12 秒导出正常；与同候选计划基线逐字节一致，前 0.11 秒与 M2-46 基线一致；坏候选保留当前工程，普通／带素材旧工程导出与基线一致。
- M2-27 试用：只把 A 音高 660→550，A 左声道约 547 Hz、峰值约 0.371 保持（强度 0.4 未变），B 右声道逐样本不变；撤销／重做、锁定、保存新会话重开和再次导出通过，样例为 `work/m2-47/m2-47-trial.soundgraph.json`。
- 公共 SDK、正式工程格式和默认入口未改；试用入口和候选格式等待格式评审。
- 证据：[M2-46b](development/tasks/m2-46b-candidate-input-validation.md#2026-12-03--实施与验证记录) · [M2-47](development/tasks/m2-47-editor-subgraph-trial.md#2026-12-03--实施与验证记录) · [M2-27 试用](development/tasks/m2-27-macro-parameters.md#2026-12-03--试用编辑器宏参数交付) · [候选校验](../work/m2-46/result.json) · [试用结果](../work/m2-47/result.json) · [试用测量](../work/m2-47/measurements.json)

## 2026-12-03 · M2-46b 候选输入校验与可复跑夹具

- 候选读取器在展开前验证图字段、节点参数（拒绝 `null`／非有限值）、连线、时间线和输出；合法空画布／无输出草稿保留，`{"nodes":[]}` 等损坏图在打开阶段返回 `INVALID_SCHEMA`。
- 旧普通工程和带素材工程改为测试内生成，`subgraph-project.test.ts` 不再依赖 `work/`；新增 5 类候选校验用例。有效候选保存重开 WAV 仍为 `a9fd0af3…`。
- `subgraph-project.test.ts` 5 项、全套 315 项、契约 11 项通过。[任务卡](development/tasks/m2-46b-candidate-input-validation.md#2026-12-03--实施与验证记录)

## 2026-12-03 · M2-47 编辑器子图试用入口

- 新增 `?trial=subgraph` 试用入口和页头标记；候选读写器移到 `apps/anae-editor/src/subgraph-project.ts`，默认入口遇到候选文件会提示切换。
- 画布保留两个子图调用节点，由定义生成合成模块描述；试听、时长和导出按当前修订展开并走执行计划，保存只写调用图、定义、布局和公开参数。
- Chrome 实测：从磁盘打开候选，两个调用及参数正确，试听/停止正常，编辑器 0.12 秒导出与同候选计划基线逐字节相同，前 0.11 秒与 M2-46 0.5 秒基线一致；坏候选被拒绝且当前工程不变；普通和带素材旧工程导出仍与各自基线一致。
- 试用引擎测试 3 项、全套 315 项和构建通过。[任务卡](development/tasks/m2-47-editor-subgraph-trial.md#2026-12-03--实施与验证记录) · [结果](../work/m2-47/result.json)

## 2026-12-03 · M2-27 试用编辑器宏参数交付

- 试用入口中两个能量脉冲调用各自显示音高和强度；参数提交走现有 SDK `parameter.set`，展开时强度仍同时写内部增益和包络首点。
- 只把 A 音高 660→550：A 左声道约 547 Hz、峰值保持约 0.371（强度 0.4 未变），B 右声道逐样本不变；Ctrl+Z／Ctrl+Y 恢复，锁定 A 后两个参数控件禁用。
- 保存候选后新浏览器会话重开，参数为 550／0.4 和 330／0.6，导出 WAV 与保存前逐字节相同；样例在 `work/m2-47/m2-47-trial.soundgraph.json`。
- [任务卡](development/tasks/m2-27-macro-parameters.md#2026-12-03--试用编辑器宏参数交付) · [WAV 测量](../work/m2-47/measurements.json)

## 2026-12-03 · 子图直连、宏参数与候选文件独立复验

- 独立复跑 311 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查和两套构建，全部通过。实际操作默认编辑器断开输出、改参和重接导出，WAV 与旧基线逐字节一致。
- M2-45b 的单实例直连及双实例经 Mixer 均通过 0.2.0 Schema，Chrome 实际 WAV 与手动图一致。M2-27b 的 A 左声道约 440→660 Hz，峰值保持约 0.186，B 右声道 24,000 个采样与独立渲染一致。两项技术复验通过。 [本机 WAV 测量](../work/tech-leader-m2-46/wav-review.json)
- 有效候选保存至磁盘后，在新的 Chrome 会话重新读取、构建执行计划并渲染，WAV 逐字节一致。另复现候选图缺必需字段和显式 `null` 参数被读取器误收。候选单测有两项读取未纳入 Git 的临时文件，模拟缺少 `work/` 目录时失败。下一批先修 M2-46b，再接入试用编辑器。 [复现结果](../work/tech-leader-m2-46/candidate-boundaries.json) · [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-45b、M2-27b、M2-46 统一自测复跑

- 311 项 TypeScript、11 项 Python 契约、11 项 CLAP 测试、契约类型检查、`npm run build:editor` 和 `npm run build:clap` 全部通过。
- M2-45b：展开标识改为 Schema 合法稳定映射，两份实例经 Mixer 和单实例直连两种用法都与手动图 WAV 逐字节一致；直连输出端点已重写。
- M2-27b：先设强度 0.2 再只改音高，左声道 440→660 Hz、峰值保持 0.1857（基准 0.1858），B 右声道逐样本不变；锁定整批拒绝和连续编辑保留未涉及值。
- M2-46：候选 sidecar 保存重开两个实例，定义版本、参数、连线和计划顺序一致，前后 WAV 逐字节相同；未知版本、缺定义和版本不匹配拒绝，旧普通／带素材工程读取不变。
- 生产编辑器、公共 SDK 和现有工程格式未接入正式子图保存；工作区改动保留，等待 Tech Leader 统一独立验收和格式评审。
- 证据：[M2-45b](development/tasks/m2-45b-subgraph-ids-and-output.md#2026-12-03--实施与验证记录) · [M2-27b](development/tasks/m2-27b-macro-partial-update.md#2026-12-03--实施与验证记录) · [M2-46](development/tasks/m2-46-candidate-project-subgraphs.md#2026-12-03--候选格式实施与验证记录) · [直连](../work/m2-45b/result.json) · [部分更新](../work/m2-27b/measurements.json) · [候选保存](../work/m2-46/result.json)

## 2026-12-03 · M2-45b 子图标识与直连输出返修

- 展开 ID 改为 `sg-<调用>-<局部>-<hash>`／`sgc-…`，符合 0.2.0 Schema 的字符和 128 字符上限；节点、连线、宏目标、宿主连线和最终输出共用 `subgraphNodeId`／`subgraphConnectionId`。
- 单实例直接作为宿主输出时，输出端点重写到内部输出；两份实例经 Mixer、单份直连两种用法的展开图都与手动图 WAV 逐字节一致（`cb5baeb8…`／`4657792d…`）。
- 新增 0.2.0 Schema 契约样例，展开图和指向展开节点的参数命令均通过；含冒号的旧 ID 被拒绝。SoundGraph 测试 18 项、宏测试 5 项、全套 311 项和 11 项契约通过。
- [任务卡](development/tasks/m2-45b-subgraph-ids-and-output.md#2026-12-03--实施与验证记录) · [结果](../work/m2-45b/result.json)

## 2026-12-03 · M2-27b 公开参数部分更新返修

- 首次展开补默认值；编辑时 `subgraphParameterOperations` 只为调用方明确提供的参数生成目标操作，不再把未提供的强度补成默认 0.8。
- 同一段 48 kHz 立体声 WAV：A 初始强度 0.2，只改 `pitchHz` 440→660 后左声道基频变为 660 Hz、峰值保持 0.1857（基准 0.1858）；B 右声道和仅 B 的独立渲染逐样本相同。
- 锁定内部目标仍整批 `LOCKED_SCOPE`；连续把音高改回 440 后强度仍是 0.2。宏测试 5 项、全套 311 项和构建通过。
- [任务卡](development/tasks/m2-27b-macro-partial-update.md#2026-12-03--实施与验证记录) · [WAV 测量](../work/m2-27b/measurements.json)

## 2026-12-03 · M2-46 子图工程候选保存格式

- 测试入口新增 `anae-subgraph-candidate`／`fileVersion: 3` 候选读写器：工程包装携带调用宿主图、布局和所需子图定义，读取时展开，不保存双份展开图。
- 两个实例（A 660 Hz／0.4、B 330 Hz／0.6）保存重开后，定义版本、实例参数、连线和计划顺序一致，0.5 秒 48 kHz 立体声 WAV 逐字节相同（24,000 帧、`a9fd0af3…`）。
- 未知候选版本、缺定义、版本不匹配、重复定义和损坏布局均拒绝；旧普通工程和带素材工程仍用现有编辑器读取器打开。候选测试 4 项、全套 311 项、契约 11 项和构建通过。
- 推荐 sidecar 作为正式格式过渡；候选文件在 `work/m2-46/candidate.soundgraph.json`，生产编辑器和公共 SDK 未接入。
- [任务卡](development/tasks/m2-46-candidate-project-subgraphs.md#2026-12-03--候选格式实施与验证记录) · [结果](../work/m2-46/result.json)

## 2026-12-03 · 子图与宏参数独立复验

- 303 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试、契约类型检查和两套构建通过。独立操作默认编辑器断开输出、编辑参数、重接、试听和导出。新旧路径缺输出时的直接调用诊断一致，重接后的 WAV 与旧基线逐字节一致。M2-44b 通过，执行计划接入完成技术验收。
- Chrome 独立渲染，两份能量脉冲展开后与手动平面图的 WAV 逐字节一致。A 参数改动后频率约 440→660 Hz、峰值 0.743→0.372；B 的 24,000 个声道采样和单独渲染完全一致。 [本机 WAV 测量](../work/tech-leader-m2-45/wav-review.json)
- 扩展复验中，0.2.0 Schema 拒绝展开结果中含冒号的标识；子图直连最终输出时，展开结果仍引用原调用节点。单独把音高改至 660 Hz 时，批量操作还会把强度从 0.2 改为默认 0.8。正式保存格式前先完成 M2-45b 和 M2-27b，再试做候选保存与重开。 [子图标识和输出](development/tasks/m2-45b-subgraph-ids-and-output.md) · [单参数更新](development/tasks/m2-27b-macro-partial-update.md) · [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-44b、M2-45、M2-27 统一自测复跑

- 303 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试、契约类型检查、`npm run build:editor` 和 `npm run build:clap` 全部通过。
- M2-44b：默认和旧路径的无输出直接试听／渲染都返回 `UNSUPPORTED_CAPABILITY · A mono or stereo audio output is required.`；时长分析保持 `INVALID_GRAPH · The graph has no output.`。编辑器断开输出后可继续改参，重接后导出 WAV 与 M2-24 基线逐字节一致。
- M2-45：两份能量脉冲子图展开后与手动平面图 WAV 逐字节一致（24,000 帧、`cb5baeb8…`）；节点编号、Mixer 路由、宿主和定义不变。
- M2-27 首阶段：`pitchHz` 440→660、`intensity` 0.8→0.4 后 A 左声道基频和峰值改变，B 右声道与独立基线逐样本相同；锁定内部目标时整批 `LOCKED_SCOPE`。保存格式给出调用节点、工程 sidecar、SoundGraph 0.3.0 三案，推荐先 sidecar。
- 公共 SDK、Renderer 契约和现有工程格式未改；工作区改动保留，等待 Tech Leader 统一独立验收后按项提交。
- 证据：[M2-44b](development/tasks/m2-44b-render-output-diagnostic.md#2026-12-03--实施与验证记录) · [M2-45](development/tasks/m2-45-source-subgraph-prototype.md#2026-12-03--实施与验证记录) · [M2-27](development/tasks/m2-27-macro-parameters.md#2026-12-03--首阶段实施与验证记录) · [诊断](../work/m2-44b/result.json) · [子图](../work/m2-45/result.json) · [宏](../work/m2-27/measurements.json)

## 2026-12-03 · M2-27 首阶段公开参数与宏映射自测

- 能量脉冲子图增加 `pitchHz`（40–2000 Hz）和 `intensity`（0–1）两个公开参数；`intensity` 同时映射到内部增益参数和增益包络首点，演示一个宏驱动两个内部参数。
- 同一定义展开两份做立体声隔离：A 改 `pitchHz 660`／`intensity 0.4` 后左声道 440→660 Hz、峰值 0.743→0.372；B 右声道逐样本不变，并与仅 B 的独立渲染一致。
- 批量改参复用 Core 的现有规则：锁定 `pulse-a::amp` 后整批返回 `LOCKED_SCOPE`，频率和增益都不产生部分修改。SoundGraph 测试 16 项、`macro.test.ts` 3 项、全套 303 项和构建通过。
- 给出调用节点、工程 sidecar、SoundGraph 0.3.0 三种保存方案，推荐先用 sidecar 过渡；正式保存、旧工程迁移和编辑器宏控件待评审。[任务卡](development/tasks/m2-27-macro-parameters.md#2026-12-03--首阶段实施与验证记录) · [WAV 测量](../work/m2-27/measurements.json)

## 2026-12-03 · M2-45 能量脉冲子图原型自测

- SoundGraph 包新增包内 `subgraph.ts`：版本化、零输入单输出的能量脉冲定义，展开时按 `${调用 ID}::${局部 ID}` 生成稳定节点与连接，并把宿主 Mixer 两路改接到内部输出；宿主和定义不修改。
- 两份实例的展开图与手动平面图通过现有执行计划渲染，0.5 秒 48 kHz 单声道 WAV 逐字节相同（24,000 帧、`cb5baeb8…`）；执行顺序为两份正弦先准备，再两个增益，最后 Mixer。
- 缺定义、版本不匹配、非法输出和生成 ID 冲突都有独立诊断；SoundGraph 测试 14 项、全套 298 项和 `npm run build` 通过。[任务卡](development/tasks/m2-45-source-subgraph-prototype.md#2026-12-03--实施与验证记录) · [结果](../work/m2-45/result.json)

## 2026-12-03 · M2-44b 无输出渲染诊断返修

- 计划适配器原先把无输出工程先交给 `buildExecutionPlan`，返回 `INVALID_GRAPH`；旧后端先做请求校验，返回 `UNSUPPORTED_CAPABILITY`。
- 渲染器导出 `validateRenderRequest`／`validatePreviewRequest`，复用旧后端的 gain、时长、声道和输出校验顺序；编辑器计划适配器先校验再构建计划。时长分析仍返回 `INVALID_GRAPH · The graph has no output.`。
- 浏览器实测默认和旧路径的直接试听／渲染错误码、消息逐字相同；编辑器断开输出后仍可改参，重接后试听、停止并导出，0.5 秒单声道 WAV 与 M2-24 基线逐字节一致。
- `engine-render-path.test.ts` 6 项、全套 296 项、`npm run build` 通过。[任务卡](development/tasks/m2-44b-render-output-diagnostic.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-44b/result.json)

## 2026-12-03 · 共振电平与执行计划接入独立复验

- 独立复跑 293 项 TypeScript、10 项契约、11 项 CLAP 测试、契约类型检查和两套构建，全部通过。M2-30b 在构建版编辑器导出低电平同频输入，48／44.1 kHz 峰值分别为 0.399／0.382，零触顶。原两档短噪声、静默和零增益通过复验。
- M2-43 六组旧／计划 WAV 逐字节一致。M2-44 默认编辑器实测普通试听、停止、独听、带素材工程重开和五类 WAV 导出，另复跑显式回退。一共 13 组文件对照一致。新计划路径双路播放时，停止 A 后 A 归零、B 保持信号，四路重叠离线渲染与独立基线一致。 [WAV 数据](../work/tech-leader-m2-44/wav-review.json) · [隔离数据](../work/tech-leader-m2-44/isolation-audio/result.json)
- 无输出工程两路都能编辑，导出面板都禁用。直接调用试听或渲染时，旧与新路径的错误码和消息不同，M2-44 待 M2-44b。接下来验证能量脉冲的子图展开和工程宏参数映射原型。 [诊断复现](development/tasks/m2-44b-render-output-diagnostic.md) · [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-30b、M2-43、M2-44 统一复跑

- 293 项 TypeScript 测试、10 项 Python 契约、11 项 CLAP 测试、契约类型检查、`npm run build:editor`、`npm run build` 和 `npm run build:clap` 全部通过。
- M2-30b：低电平同频样例 48／44.1 kHz 峰值 0.399／0.382，零触顶；原两档短噪声主峰 440.2／659.4 Hz、尾音 0.880／0.335 秒，导出峰值 0.047／0.099。
- M2-43：固定种子噪声、共享声源、触发门、FM、修复后的模态和带素材工程六组旧／计划 WAV 逐字节一致；计划时长、缺素材和缺输出诊断一致。
- M2-44：默认编辑器普通试听、独听、时长和导出走计划路径；旧单声道、旧立体声、带素材重开、FM、模态导出与各自基线逐字节一致，`?render=legacy` 回退也通过单声道对照。
- 公共 SDK、Renderer 契约和工程格式未改；工作区改动保留，等待 Tech Leader 统一独立验收后按项提交。
- 证据：[M2-30b 任务卡](development/tasks/m2-30b-modal-resonator-headroom.md#2026-12-03--实施与验证记录) · [M2-43 任务卡](development/tasks/m2-43-render-plan-adapter.md#2026-12-03--实施与验证记录) · [M2-44 任务卡](development/tasks/m2-44-editor-compiled-render-entry.md#2026-12-03--实施与验证记录) · [共振测量](../work/m2-30b/measurements.json) · [计划对照](../work/m2-43/result.json) · [编辑器结果](../work/m2-44/result.json)

## 2026-12-03 · M2-30b 模态共振输出电平返修

- 复现 Tech Leader 样例：0.01 的 440 Hz 短音经默认模态共振后线性峰值约 4.42，48 kHz 导出有 10,806 个样本触顶。原因是脉冲响应按单样本峰值归一化，不能约束同频输入累积的能量。
- 改为按整个模态脉冲响应的能量归一化。48／44.1 kHz 低电平样例峰值降到 0.399／0.382，零触顶，两档差约 0.36 dB；自动时长仍为 0.850 秒。
- 原两档短噪声仍保持主峰 440.2／659.4 Hz 和尾音 0.880／0.335 秒，导出峰值为 0.047／0.099（−26.5／−20.1 dBFS）。零增益与静默输入继续禁用导出。
- `modal.test.ts` 9 项、`npm test` 287 项和 `npm run build` 通过。修复后的 WAV 作为 M2-43 的模态基线。[任务卡](development/tasks/m2-30b-modal-resonator-headroom.md#2026-12-03--实施与验证记录) · [WAV 测量](../work/m2-30b/measurements.json) · [浏览器结果](../work/m2-30b/browser-result.json)

## 2026-12-03 · M2-43 Web Audio 执行计划适配自测

- SoundGraph 包新增内部入口 `buildExecutionPlan`／`ExecutionPlan`；Web Audio 包新增计划入口 `createPlanWebAudioRenderer`、`createPlanWebAudioPreview` 和计划时长分析，旧渲染器保留。
- 计划路径按输出反向求所需节点，再按计划顺序逐节点准备信号；逆序计划返回专门的 `INVALID_GRAPH`，未连到输出的节点被跳过。
- Chrome 真实 WAV 六组对照全部逐字节一致：固定种子噪声、共享声源、触发门、FM、修复后的模态、带素材工程；时长、缺素材和缺输出诊断也一致。计划测试 10 项、全套 293 项通过。
- [任务卡](development/tasks/m2-43-render-plan-adapter.md#2026-12-03--实施与验证记录) · [WAV 对照](../work/m2-43/result.json) · [脚本](../work/m2-43/compare.mjs)

## 2026-12-03 · M2-44 编辑器计划渲染入口自测

- 默认编辑器改为计划路径；普通试听、声层独听、自然时长和 WAV 导出都消费计划，`currentPlanTrace()` 记录实际用途和顺序。旧路径保留，可用 `openEngine(..., "legacy")` 或 `?render=legacy` 回退。
- 默认编辑器实测旧单声道、旧立体声、带素材重开、FM 和模态五类工程：试听、停止、独听和导出正常，导出 WAV 分别与既有基线逐字节相同；无输出工程返回原错误且导出禁用。
- 新增编辑器路径测试 3 项；全套 293 项通过。回退路径另用 `?render=legacy` 复跑单声道导出，与基线一致。
- [任务卡](development/tasks/m2-44-editor-compiled-render-entry.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-44/result.json) · [回退结果](../work/m2-44/legacy/result.json)

## 2026-12-03 · FM、共振与只读类型独立复验

- 独立复跑 287 项 TypeScript、10 项契约、11 项 CLAP 测试、契约类型检查和两套构建，全部通过。
- FM 在构建版编辑器中通过放置、接线、试听、停止、改参和保存重开。深度 0 与同频正弦逐字节一致，非零深度在 44.1／48 kHz 测得约定边带。旧快照赋值用例现报三个只读错误；重渲染的固定种子 WAV 与旧基线一致。
- 模态共振原两档的主峰约 440／660 Hz，保存重开 WAV 一致。另用峰值 0.01 的同频输入测试，40,800 个湿声样本中有 10,806 个达到满幅。M2-30 待增益返修。 [本机 WAV 数据](../work/tech-leader-m2-29-30/wav-review.json) · [M2-30b](development/tasks/m2-30b-modal-resonator-headroom.md)
- 下一批先返修共振增益，再把执行计划接到 Web Audio 及编辑器正常入口。 [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-29、M2-30、M2-40b 统一自测复跑

- 287 项 TypeScript 测试、10 项 Python 契约、11 项 CLAP 测试、契约类型检查、`npm run build:editor`、`npm run build` 和 `npm run build:clap` 全部通过。
- 默认编辑器 Chrome 实测三个节点链路：FM 两档深度、模态两档共振、快照 WAV 对照。FM 深度 0 与同频正弦逐字节一致；模态 A/B 主峰 440.2／659.4 Hz、尾音 0.880／0.335 秒；计划快照固定种子噪声与 M2-41 基线逐字节一致。
- 公共 SoundGraph、SDK、Renderer 和工程格式未改；新增节点和内部 `DeepReadonly` 类型不影响旧工程读取。工作区改动保留，等待 Tech Leader 统一独立验收后按项提交。
- 证据：[M2-29 任务卡](development/tasks/m2-29-fm-synth.md#2026-12-03--实施与验证记录) · [M2-30 任务卡](development/tasks/m2-30-modal-resonator.md#2026-12-03--实施与验证记录) · [M2-40b 任务卡](development/tasks/m2-40b-snapshot-deep-readonly-types.md#2026-12-03--实施与验证记录) · [FM 测量](../work/m2-29/measurements.json) · [模态测量](../work/m2-30/measurements.json) · [计划对照](../work/m2-40b/result.json)

## 2026-12-03 · M2-29 FM 合成节点自测

- 注册 `anae.fm@0.1.0`：载波 20–8000 Hz、调制比 0.25–12、调制指数 0–10；`f_mod = ratio × f_carrier`，频偏为指数 × 调制频率。深度为 0 时只建载波，输出与同频正弦逐字节一致。
- 默认编辑器实测：加入 FM、接线、两档深度试听、停止、保存重开和 48／44.1 kHz 导出。深度 0 与正弦 WAV 的 SHA-256 相同；深度 2 在 1320／2200／3080／3960／4840 Hz 量到边带，44.1 与 48 kHz 电平一致。非法载波频率被卡片拒绝并保留 440。
- `fm.test.ts` 8 项通过，`vue-tsc --noEmit` 通过；完整测试与构建留到三项完成后统一复跑。[任务卡](development/tasks/m2-29-fm-synth.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-29/browser-result.json) · [WAV 测量](../work/m2-29/measurements.json)

## 2026-12-03 · M2-30 模态共振节点自测

- 注册 `anae.modal-resonator@0.1.0`：共振频率 40–2000 Hz、T60 0.05–1.2 秒、增益 0–1。四条非谐模态合成峰值归一化的模态脉冲响应，与输入卷积；自动时长为激励结束加 T60。
- 同一段 20 ms 白噪声激励实测两档：440 Hz／0.9 秒与 660 Hz／0.35 秒。编辑器试听、停止、自动时长、保存重开和 44.1／48 kHz 导出都通过；A 主峰 440.2 Hz、尾音 0.880 秒，B 主峰 659.4 Hz、尾音 0.335 秒。静默工程禁用导出，非法频率被卡片拒绝。
- `modal.test.ts` 9 项通过，`vue-tsc --noEmit` 通过；完整测试与构建留到三项完成后统一复跑。[任务卡](development/tasks/m2-30-modal-resonator.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-30/browser-result.json) · [WAV 测量](../work/m2-30/measurements.json)

## 2026-12-03 · M2-40b 快照嵌套只读类型自测

- `ExecutionPlan.snapshot` 改为 `DeepReadonly<SoundGraph>`，递归约束节点、参数、端点、包络点、时间线和层字段；运行时 `deepFreeze` 保留。
- 新增编译期文件，12 个 `@ts-expect-error` 覆盖端点、参数对象、包络和时间线写入，正常读取继续编译；执行计划测试增加运行时冻结回归，19 项通过，`vue-tsc --noEmit` 通过。
- 在 Chrome 用计划快照复跑 M2-41 固定种子噪声 WAV，与 `fixed-noise-plan.wav`、`fixed-noise-original.wav` 逐字节一致，SHA-256 为 `4b638e6b…`。[任务卡](development/tasks/m2-40b-snapshot-deep-readonly-types.md#2026-12-03--实施与验证记录) · [对照结果](../work/m2-40b/result.json)

## 2026-12-03 · 快照与双路播放独立复验

- 独立复跑 268 项 TypeScript、10 项契约、11 项 CLAP 测试、契约类型检查和两套构建，全部通过。
- 在 Chrome 实测三份原图与计划快照的 WAV 对照，缺素材诊断一致。测量两个预览输出，停止 A 后 A 峰值归零，B 仍有信号。额外记录四路离线渲染确实重叠，四份 WAV 与单独基线一致。重新操作构建版编辑器，四份旧工程导出与相应基线一致。触发样例的两路均达到满幅，字节完全相同。 [本机 WAV 测量](../work/tech-leader-m2-42/wav-checks.json) · [本机隔离记录](../work/tech-leader-m2-42/isolation/result.json)
- M2-41、M2-42 的专项通过。M2-40 的运行时冻结有效，但严格 TypeScript 检查允许给快照里的端口、参数和时间线字段赋值，仍需通过 M2-40b。下一轮按约先交付 M2-29、M2-30，再修快照类型。 [返修卡](development/tasks/m2-40b-snapshot-deep-readonly-types.md) · [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-41 实测原图与计划快照的 Web Audio 输出

- 测试入口用 `buildExecutionPlan` 加 `createWebAudioRenderer`，从原图和 `plan.snapshot` 分别渲染；计划请求不读取原图字段。
- 真实 Chrome 对照通过：共享声源／增益包络立体声、固定种子白噪声单声道、触发门单声道三份 WAV 均与原图逐字节一致；未绑定素材两路都报 `Sample 1 is missing from this session.`。
- 268 项 TypeScript 测试通过，新增 6 项测试入口检查；生产入口未接计划。[任务卡](development/tasks/m2-41-plan-webaudio-comparison.md#2026-12-03--实施与验证记录) · [WAV 结果](../work/m2-41/result.json) · [测量](../work/m2-41/measurements.json)

## 2026-12-03 · M2-42 验证同一计划两次运行的隔离

- 同一份计划快照启动 A、B 两个预览会话：A、B 同时存活，停止 A 后 B 继续，A 的 `finished` 结算，B 直到手动停止才结束。
- 固定种子噪声计划离线交错启动 A1、B1、A2、B2，B1、B2 与 B 单独基线逐字节一致，A1、A2 也与基线一致。
- 运行顺序和 WAV 路径记录在任务卡；没有新增生产代码。[任务卡](development/tasks/m2-42-plan-render-isolation.md#2026-12-03--实施与验证记录) · [隔离结果](../work/m2-42/result.json)

## 2026-12-03 · M2-40 补齐执行计划的渲染快照

- 执行计划改为 `order` 加独立 `snapshot`。快照保存参数、包络、时间线、种子、图修订、连线、输出和层，执行顺序只保留节点 ID／模块版本。
- 快照经 `structuredClone` 和递归冻结；0.1.0／0.2.0、参数曲线、同刻事件、显式与缺省参数、两份计划隔离、缺输出和循环都有测试。修改原图后计划保持原值。
- 262 项 TypeScript 测试通过，新增 1 项快照测试；`npm run build` 通过。计划仍只在包内，生产渲染路径未改。[任务卡](development/tasks/m2-40-execution-plan-snapshot.md#2026-12-03--实施与验证记录) · [执行计划](../packages/soundgraph/src/execution-plan.ts)

## 2026-12-03 · 端点修复与执行计划独立复验

- Tech Leader 复验通过 M2-36b、M2-38 和 M2-39。旧空字符碰撞样例恢复正确接线和时长分析，含点号的不同目标均能连接，同一输入的真正重复连线仍被拒绝。独立核对计划顺序、缺输出草稿和快照隔离。 [本机复验](../work/tech-leader-m2-39/endpoint-and-plan.json)
- 261 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试、契约类型检查和两套构建通过。在构建版 Chrome 分别试听、停止并导出单声道、无素材立体声、带素材立体声和共享声源，与各自基线逐字节一致。 [本机 WAV 测量](../work/tech-leader-m2-39/wav-checks.json)
- 下一轮补计划的渲染数据、做真实 Web Audio 对照、验证同一计划的两次运行互相隔离。 [三项任务](development/tasks/README.md#当前验收组)

## 2026-12-03 · M2-36b、M2-38 与 M2-39 合并复测

- 261 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试通过，契约类型检查和编辑器与 CLAP 构建通过。
- 四组真实导出重新采集：单声道 48 kHz／1 声道／24,000 帧、无素材立体声 48 kHz／2 声道／24,000 帧、带素材立体声 48 kHz／2 声道／19,200 帧、共享声源 48 kHz／2 声道／24,000 帧。前三份分别与各自基线逐字节一致，共享声源两次导出一致。
- 试听、停止和监测正常；带素材工程素材恢复、自动时长和重开路径未变。哈希和路径见 [M2-37 合并记录](development/tasks/m2-37-webaudio-routing-integration.md#2026-12-03--两处端点返修后的合并复测记录)。

## 2026-12-03 · M2-39 生成内部执行计划

- 图校验拆出返回拓扑顺序的内部函数，公共 `validateSoundGraph` 保持原返回类型和错误优先级。包内新增执行计划，复用同一校验和顺序。
- 计划按音频和控制依赖排列全部节点，保留精确模块版本、连线端点和输出；共享节点只出现一次。样例顺序 `osc → lfo → gain → mix`，重复生成稳定。
- 缺输出、循环和非法图返回原有错误；计划数据冻结，与源图及多个工程隔离。类型和入口没有从包入口公开，编辑器仍走原路径。
- 261 项 TypeScript 测试通过，新增 4 项计划测试；`npm run build` 通过。[任务卡](development/tasks/m2-39-internal-execution-plan.md#2026-12-03--实施与验证记录) · [执行计划](../packages/soundgraph/src/execution-plan.ts)

## 2026-12-03 · M2-38 修正图校验的输入判重

- 输入端占用从拼接字符串改为先按节点 ID、再按端口 ID 的两级判断。节点 `a.b` 的 `audioIn` 与节点 `a` 的 `b.audioIn` 可以各接一条线。
- 修前同一合法图被误报 `Input a.b.audioIn already has a source.`；修后通过。同一实际输入接第二条线仍按原规则拒绝。
- 257 项 TypeScript 测试通过，新增 1 项测试；公开 Schema、SDK 和工程格式未改。[任务卡](development/tasks/m2-38-graph-input-endpoint-validation.md#2026-12-03--实施与验证记录)

## 2026-12-03 · M2-36b 按节点和端口分别索引接线

- `graph-routing.ts` 改为两级 Map，不再拼接节点和端口 ID。入线、出线、共享声源、重复 ID 和原顺序保持旧查询语义。
- 修前复现图的新查询返回 2 条线，时长分析报单源错误；修后入线各 1 条，`analyzeGraphDuration` 恢复持续发声。出线碰撞另测通过。
- 256 项 TypeScript 测试通过，新增 2 项碰撞回归；`npm run build` 通过。无公开接口或工程格式变化。[任务卡](development/tasks/m2-36b-routing-endpoint-key-collision.md#2026-12-03--实施与验证记录) · [修前审计](../work/tech-leader-routing/endpoint-audit.json)

## 2026-12-03 · 整理 M2 任务索引

- M2 明细按编号排列，补齐已有任务卡的条目。顶部保留当前批次的执行顺序，任务编号与依赖沿用原记录。 [任务索引](development/tasks/README.md)

## 2026-12-03 · 两处端点问题的返修交接

- 图校验复现了另一处端点误判。两个含点号的合法目标通过 0.2.0 JSON Schema，内部校验把它们误当成同一个输入。下一轮修接线表和图校验，再生成声音图的内部执行顺序。三项完成后复跑真实 WAV。 [M2-38 复现](development/tasks/m2-38-graph-input-endpoint-validation.md) · [三项任务交接](development/tasks/README.md#当前验收组)

## 2026-12-03 · 旧工程与接线表独立复验

- 重跑 254 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试、契约类型检查、编辑器和 CLAP 构建，均通过。
- 用构建版 Chrome 编辑器复跑旧工程另存、重开、坏文件拒绝、编辑和撤销。M2-35 通过技术复验。独立生成的单声道、无素材立体声和带素材立体声 WAV 与接入前基线逐字节一致，共享声源的两次导出也一致。七组导出对照均为 48 kHz，测得非静音且无削波。 [本机 WAV 测量](../work/tech-leader-routing/wav-checks.json)
- 复现不同端点 ID 拼接后碰撞。公共 JSON Schema 不支持本例的空字符，但 Core 接受这份内存图。旧路径的时长分析正常，现路径把另一节点的连线误算到增益输入，时长分析与渲染失败。M2-36 和 M2-37 等返修后验收。 [M2-36b](development/tasks/m2-36b-routing-endpoint-key-collision.md)

## 2026-12-03 · M2-37 试听和导出共用接线表

- Web Audio 渲染器在 `compileNode`、试听设置、自动时长和离线导出前创建同一张接线表；节点、音频入线、Mixer 端口和 LFO 控制线都读表。每次编译一张表，不跨播放共享。
- 浏览器对照通过：旧单声道工程 48 kHz／1 声道／24,000 帧与 M2-24 存档逐字节一致；无素材旧工程 48 kHz／2 声道／24,000 帧与 M2-35 基线一致；带素材旧工程 48 kHz／2 声道／19,200 帧与 M2-35 基线一致；共享声源图两次导出一致。
- 254 项 TypeScript 测试、10 项契约测试、11 项 CLAP 测试、契约类型检查和两套构建通过。SDK、工程格式、DSP 和编辑器入口未改。[任务卡](development/tasks/m2-37-webaudio-routing-integration.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-37/integration-result.json) · [WAV 测量](../work/m2-37/measurements.json)

## 2026-12-03 · M2-36 为渲染器生成接线表

- 新增包内 `graph-routing.ts`：一次编译建立节点、连线、入线、出线和端口索引，保留连线对象、原始顺序和端点标识；重复 ID 保持 `find` / `filter` 语义。
- 直接测试覆盖基础图、Mixer 多路、共享声源、LFO 控制线、无输出、未知端口、重复 ID 和两个工程的独立性。接线表不写回图，不持有 Web Audio 或素材状态。
- 254 项 TypeScript 测试通过，新增 6 项；`npm run build` 通过。渲染器和编辑器运行路径未改。[任务卡](development/tasks/m2-36-webaudio-graph-routing.md#2026-12-03--实施与验证记录) · [接线表](../packages/renderer-webaudio/src/graph-routing.ts)

## 2026-12-03 · 固定编辑器开发地址

- 编辑器启动端口固定为 5173，README 加入直接访问链接。当前入口返回 HTTP 200。再次启动会报告端口冲突，Vite 缓存隔离测试通过。

## 2026-12-03 · M2-35 旧版 SoundGraph 兼容基线

- 固定图 0.1.0／0.2.0 与文件封装 1／2 的读取、重存和错误拒绝。新增 2 项测试，覆盖跨保存重开的图语义，以及坏连接和未知图版本。
- 无素材旧工程导出 48 kHz、2 声道、24,000 帧；另存重开后再导出逐字节一致。带素材版本 2 工程导出 48 kHz、2 声道、19,200 帧，3 个素材重开后恢复，WAV 仍一致。
- 坏连接打开报 `Invalid connection bad at osc.missingIn.`，当前工程修订和节点不变；改参、撤销和再次导出通过，WAV 与失败前一致。
- 248 项 TypeScript 测试、10 项契约测试、11 项 CLAP 测试、契约类型检查和两套构建通过。无生产代码改动。[任务卡](development/tasks/m2-35-legacy-soundgraph-baseline.md#2026-12-03--实施与验证记录) · [兼容结果](../work/m2-35/compat-result.json) · [基线 WAV](../work/m2-35/baseline/)

## 2026-12-03 · Tech Leader 稳定性批次复验

- M2-25b、M2-25c 和 M2-26 通过独立技术复验。重跑 246 项 TypeScript、10 项 Python 契约、11 项 CLAP 测试、契约类型检查及编辑器和 CLAP 构建，均通过。当前交付在本地工作区，待项目负责人验收。
- 用构建版 Chrome 编辑器重新操作并导出。声层锁能保存重开，独立解锁和撤销可用。默认 SDK 的直接编辑、解锁和同批绕过均被拒绝。四次独奏、手动停止和快速重播只使用一个音频上下文，换工程后旧上下文关闭；监测故障后恢复。
- 旧 Mixer 以两路打开，增至三路后可撤销和重做，锁定第三路的来源时拒绝缩路，解锁后缩路并可保存重开。最初样例的基准 WAV 达到满幅，追加低电平样例复验。低电平样例的初始、缩路后及重开 WAV 为 48 kHz、双声道、24,000 帧，逐字节一致。
- 独奏前后的整体 WAV 逐字节一致。带素材旧工程的立体声 WAV（48 kHz、19,200 帧）与存档一致，单声道导出为同采样率和帧数且实测有信号。 [本机 WAV 测量](../work/tech-leader-stability/wav-checks.json)
- 下一轮按顺序固定旧工程的读写和 WAV 行为、生成渲染用的接线表、接入试听和导出。三项完成后统一复验。 [本轮任务表](development/tasks/README.md#当前验收组)

## 2026-12-03 · SoundGraph 升级前的稳定性批次

- 项目负责人同意开始下一阶段。任务索引将声层锁、独奏资源释放和 Mixer 端口校验排在本轮。每项自测后继续，三项完成后统一复验旧工程和 WAV。[本轮任务表](development/tasks/README.md#当前验收组)
- 后续表列出兼容读取、执行计划、子图与公开参数，以及 SDK 与手动编辑验收。正式 Studio 的接入与可提前开展的 Mock 原型已区分。FL Studio 分轨验证有自己的验收。
- 两处工作区的开发规则和个人沟通规范已拆开。规范使用本地 `Personal_AGENTS.md`。本轮核对了任务表列数、链接和本地规则配置，并复跑 235 项 TypeScript、10 项公共契约、11 项 CLAP 测试和契约类型检查，均通过。三项修复待实现和独立复验。

## 2026-12-03 · M2-26 Mixer 端口发现与提交校验

- `packages/soundgraph` 新增有效输入端口规则：Mixer 缺省两路，显式值必须是 1–8 整数；图校验、隐藏端口检查、SDK `listNodePorts` 和编辑器 Canvas 共用该规则。
- 第三路连接、2.5 路、越界值和影响锁定端点的缩路都在提交前或提交中原子拒绝，图、修订和最后提交事件不变。渲染器保留执行期端口检查。
- 编辑器用缺少 `inputs` 的旧工程复验：初始 2/8、增到 3 路、撤销/重做、锁定端点缩路拒绝、解锁后缩回 2 路；双声道 WAV 与基准逐字节一致。带素材旧工程左 445 Hz、右 656 Hz，WAV 也与存档一致。
- 246 项 TypeScript 测试、10 项契约测试、契约类型检查和编辑器与 CLAP 构建通过。公共图、命令、事件和工程格式未改。[任务卡](development/tasks/m2-26-mixer-port-validation.md#2026-12-03--实施与验证记录) · [浏览器结果](../work/m2-26/browser-result.json) · [素材回归](../work/m2-26/asset-regression.json)

## 2026-12-03 · M2-25b 声层锁授权与批量校验

- Core 新增默认关闭的 `allowLayerLock`，只有可信编辑器开启。默认宿主拒绝锁定、解锁和新增已锁声层；新增未锁层仍允许。
- 每次命令记录批次开始时的锁定声层，批次内新增、参数、包络、连线、时间线、输出和节点归属都同时受开始锁与当前锁保护。同批解锁改参再锁整批拒绝，图、修订和最后提交事件不变。
- 浏览器复验锁层、改另一层、撤销、保存锁定后重开、可信解锁和再次撤销；整体 WAV 与锁定前逐字节一致。新增 5 项 Core 测试，`layers-core` 共 8 项通过。[任务卡](development/tasks/m2-25b-layer-lock-authorization.md#2026-12-03--实施与验证记录) · [锁结果](../work/m2-25b/lock-result.json)

## 2026-12-03 · M2-25c 独奏试听的上下文复用

- 渲染器新增会话级 `PreviewContextHost`，普通试听和独奏共享同一 `AudioContext`；切换工程和组件卸载关闭上下文，单次播放仍各有快照与停止句柄。
- Chrome 记录：四次独奏自然结束只创建 1 个上下文；手动停止和快速重播仍为 1；切换工程关闭旧上下文，下一次试听创建第 2 个。分析器初始化失败后恢复，监测和音频继续复用当前会话上下文。
- 独奏起音左 445 Hz、右静音；尾音 656 Hz；整体 WAV 48 kHz、2 声道、24,000 帧，与修复前逐字节一致。新增 1 项上下文复用测试。[任务卡](development/tasks/m2-25c-solo-preview-context-lifecycle.md#2026-12-03--实施与验证记录) · [上下文结果](../work/m2-25c/context-result.json)

## 2026-12-02 · 项目负责人版架构说明

- 项目负责人原则认可 SoundGraph 升级方向。通俗版说明了当前能完成的创作、复用后的操作变化，以及先修稳旧工程再做新能力的顺序。保留工程师版的证据与方案。[项目负责人版](development/soundgraph-upgrade-overview.md) · [工程师版](development/soundgraph-upgrade.md)
- 本地协作和个人配置增加两类读者的写作要求与阶段汇报结构。本轮更新文档。

## 2026-12-02 · ANAE 定位与 SoundGraph 架构评审

- 从存档提交 `f778259` 核对实际源码、模块和接口。将 ANAE 的编程模型写入产品与架构文档。升级草案提出兼容读取、子图、公开参数、执行计划和实例隔离，等待人工评审。[审计与提案](development/soundgraph-upgrade.md) · [ADR 0004](adr/0004-soundgraph-ir-and-execution.md)
- 本轮复跑 235 项 TypeScript、10 项契约和 11 项 CLAP 测试，契约类型检查以及编辑器与 CLAP 构建全部通过。现有浏览器音频结果沿用已存档复验。十项升级验收中，子图、公开参数和新实例用例留在实施阶段。
- M2-25b 与 M2-25c 的返修继续纳入稳定性验收。此次提交给人工评审的内容为文档，现有引擎和公共 Schema 版本沿用基线。

## 2026-12-02 · M2-24b、M2-34b 与 M2-25 集中复验

- 独立复跑 235 项 TypeScript、10 项契约与 11 项 CLAP 测试，契约类型检查、编辑器及 CLAP 两套构建通过。在 Chrome 验证两次故障注入、两种 Vite 启动顺序和实际 WAV。M2-24b、M2-34b 通过复验，CLAP 复算为 0.430240。
- M2-25 在 Chrome 复验添加和移动声层、锁定与撤销、独奏和重开。真实导出的三份 48 kHz、双声道、24,000 帧整体 WAV 逐字节一致。[WAV 测量](../work/tech-leader-m2-25/layer-wav.json)
- 复验还发现两处问题。默认 SDK 可解除声层锁，同一批操作可改动原先锁定的节点。反复独奏四次后有四个音频上下文留在运行状态。本轮整合未验收，远端功能分支保持 `f9d2db3`。[锁定返修](development/tasks/m2-25b-layer-lock-authorization.md) · [独奏返修](development/tasks/m2-25c-solo-preview-context-lifecycle.md)

## 2026-12-02 · M2-25 声层分组与单独试听

- Core 补齐 `layer.add` 和 `layer.lock.set`：重复层、未知层、0.1 命令、锁定层内新增和编辑都被校验。编辑器新增声层面板，可创建层、选择新节点目标层、锁层、独奏，并通过节点详情把已有节点换层。
- 换层使用现有原子命令组合，没有新增公共操作。层锁进入编辑历史；因为没有 `layer.remove`，新增声层不进入撤销。
- 独奏只改变试听：保留所选层及下游共享混音、效果和输出，移除其他层上游分支，保留立体声和声像。空层或未连接输出会报错；工程拓扑、修订和整体导出不变。
- 浏览器制作起音、尾音两层和空层。独奏起音左 445 Hz、右静音；独奏尾音左右 656 Hz；整体导出 48 kHz、2 声道、24,000 帧，440 和 660 Hz 都在。锁层后另一层可改，空层独奏报错，保存重开保留层归属且清空独奏，整体 WAV 逐字节一致。
- 235 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。公共 SDK、SoundGraph Schema 和 `.soundgraph` 文件版本未改。[任务卡](development/tasks/m2-25-layers-and-solo.md#2026-12-02--实施与验证记录) · [测量](../work/m2-25/measurements.json)

## 2026-12-02 · M2-24 与 M2-34 Tech Leader 统一复验

- 221 项 TypeScript、10 项 Python 契约和 11 项 CLAP 测试通过。契约类型检查、编辑器和 CLAP 构建通过。在 Chrome 158 实际操作了默认编辑器，重跑十组监测场景，并导出了 WAV。正弦波的峰值比为 0.5，低通前后两段频带的相对能量下降了 34.62 dB，样例纯音与基线导出逐字节一致。[浏览器记录](../work/tech-leader-m2-24-34/ui-result.json) · [WAV 测量](../work/tech-leader-m2-24-34/wav-review.json)
- 独立从 CLAP 浏览器入口渲染的 WAV 为 48 kHz、单声道、9,600 帧，重复两次与交付文件逐字节一致。用本地模型重新打分为 0.430240。[扫频 WAV](../work/tech-leader-m2-24-34/clap.wav)
- 统一验收待返修。强制创建分析器失败时，分析支路在试听结束前仍连接。编辑器与 CLAP 的 Vite 服务并行时共用依赖缓存，复验观察到编辑器请求 Vue 模块返回 504。[M2-24b](development/tasks/m2-24b-monitor-setup-cleanup.md) · [M2-34b](development/tasks/m2-34b-isolate-vite-dev-cache.md)

## 2026-12-02 · M2-34b 隔离编辑器与 CLAP 的开发缓存

- 编辑器 Vite 使用 `node_modules/.vite-editor`，CLAP 使用 `node_modules/.vite-clap`；新增配置回归测试，检查两个 `cacheDir` 和根目录不同。
- 删除旧共享缓存后按两种顺序启动两端，分别保持 5173/5174 并行。每个顺序新开编辑器页面并刷新两次，Vue 模块都从 `.vite-editor/deps/vue.js` 返回 200，页面挂载，无 4xx/5xx 或加载失败。
- 并行时编辑器导出 WAV 为 48 kHz、单声道、24,000 帧、峰值 0.5，两种顺序字节一致；CLAP 扫频 WAV 为 48 kHz、16 位、单声道、9,600 帧，两种顺序字节一致，评分 0.430240。
- 225 项 TypeScript 测试、10 项契约测试、编辑器与 CLAP 构建和 11 项 CLAP 测试通过。Vite 项目锁仍需第二个进程加 `--bypass-lock`。[任务卡](development/tasks/m2-34b-isolate-vite-dev-cache.md#2026-12-02--实施与验证记录) · [测量](../work/m2-34b/measurements.json)

## 2026-12-02 · M2-24b 监测初始化失败释放支路

- 监测支路建立改为逐步回滚：分支、分离器和分析器创建失败时，立即断开已经建立的输出连接、分支和分离器。编辑器保存整个支路句柄，失败后显示「监测不可用」，试听和停止继续工作。
- 浏览器分别让第 1、2 次 `createAnalyser()` 抛错：第一次有 2 条支路连接、3 次断开，第二次有 3 条连接、3 次断开；修复前是 1 条连接、0 次断开。恢复原生方法后左右峰值回到 −28.0 dBFS，工程切换后 −34.0 dBFS，导出 WAV 24,000 帧、峰值 0.25。
- 224 项 TypeScript 测试通过，新增 3 项回滚测试；`npm run build` 通过。公共接口未改。[任务卡](development/tasks/m2-24b-monitor-setup-cleanup.md#2026-12-02--实施与验证记录) · [故障注入结果](../work/m2-24b/fault-injection.json)

## 2026-12-02 · M2-34 退役 Engine Lab

- 测试样例迁到 `tests/fixtures/tone-graph.ts`，Core、接线、模块发现和激光音测试改用公共包组装。删除 `apps/engine-lab/`、根 `vite.config.ts` 和页面专用的本地规则指令测试，共移除 3 项旧页面测试。
- 激光音配方和最小浏览器入口迁到 `benchmarks/clap/`。CLAP 从原来的 9 项通过、2 项缺样例，恢复为 11 项全部通过；浏览器渲染预算 1 的初始分数 0.430240，独立重渲染字节一致、分差 0。
- 默认 `npm run dev` 打开 ANAE 编辑器，`npm run build` 构建编辑器，`npm test` 运行全量 221 项 TypeScript 回归。默认编辑器添加增益、试听、停止和导出 0.5 秒 WAV 通过，WAV 与迁移前同工程字节一致；M2-24 的监测、停止重播和带素材工程重开在默认端口复跑通过。
- 10 项契约测试、契约类型检查、编辑器与 CLAP 构建通过。公共 SDK、SoundGraph Schema 和工程文件版本未改。[任务卡](development/tasks/m2-34-retire-engine-lab.md#2026-12-02--实施与验证记录) · [CLAP 结果](../work/m2-34/clap-run/) · [测量](../work/m2-34/measurements.json)

## 2026-12-02 · M2-24 峰值表、波形与频谱

- 试听观察支路从最终输出节点读取左右声道：显式两声道上混、声道分离和两个分析节点，动画帧读取时域峰值、波形和未平滑频谱。单声道复制到左右，立体声保留原始左右，支路不接扬声器。
- 440 Hz 经增益 0.5 和 0.25：面板 −28.0 与 −34.0 dBFS，主频 445 Hz；对应 WAV 24,000 帧、峰值 0.5 与 0.25、主频 440 Hz。噪声经 500 Hz 低通后，2–8 kHz 相对 100–400 Hz 能量降低 34.617 dB，频谱截图右侧亮度从 44.59 降到 27.13。
- 硬左和硬右面板分别只显示一侧，WAV 峰值 1.0/0 和 0/1.0；立体声素材左 445 Hz、右 656 Hz，重开后 WAV 逐字节一致。静音、停止、自然结束、连续试听、同图切换、缺素材、清空撤销和画布缩放平移均通过。M2-22c 锁定拒绝前后 WAV 相同。
- 224 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。渲染器工厂只增加可选观察回调，公共契约与 SDK 未改。[任务卡](development/tasks/m2-24-audio-monitoring.md#2026-12-02--实施与验证记录) · [样例](../work/m2-24/) · [测量](../work/m2-24/measurements.json)

## 2026-12-02 · Engine Lab 退役与前端交接计划

- M2-24 后安排 M2-34，迁走引擎回归和 CLAP 浏览器渲染，再删除 Engine Lab。接线测试仍引用旧示例图，原项目目录的 CLAP 渲染脚本仍依赖实验页。基线的 `npm test` 19 项通过。[M2-34 任务卡](development/tasks/m2-34-retire-engine-lab.md)
- CLAP 的 11 项 Python 测试在原目录全部通过。发布克隆有 2 项因缺少 `m1-05-input.json` 报错。任务卡已列入测试样例迁移和新克隆复验。
- 手动编辑验收后在同一个 ANAE 编辑器接入 Agent。Developer A 交付经过复验的基线、公共接口文档和可运行示例，Developer B 从双方确认的基线制作正式 Studio。[开发路线](ROADMAP.md) · [Developer B 交接单](development/developer-b-handoff.md)

## 2026-12-02 · M2-24 执行交接

- 计划从浏览器的试听输出读取峰值、波形和频谱。任务卡列出了 440 Hz 纯音、固定种子噪声、左右声道和含素材工程的浏览器及 WAV 验收步骤。[M2-24 执行交接](development/tasks/m2-24-audio-monitoring.md#执行交接)
- 本机使用发布克隆开工。GitHub 功能分支与本地 `HEAD` 都是 `f9d2db3`，其文件树与已复验的 `62d59b8` 相同。基线的 219 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查、ANAE 编辑器和 Engine Lab 构建均通过。本轮交付计划，浏览器监测和 WAV 对照留在实现后的验收。

## 2026-12-02 · M2-22c 锁定修复与整合检查点

- 撤销和重做按素材身份检查节点锁与声层锁。浏览器实测同句柄、锁定后立即撤销、解锁后撤销和重做。撤销被拒绝时试听可用，导出的 WAV 与锁定前逐字节一致。[锁定修复验收](development/tasks/m2-22c-sample-binding-history.md#2026-12-02--锁定修复与验收)
- 219 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查、编辑器与 Engine Lab 构建及原有 11 组浏览器场景通过。整合检查点以 `a4681eb` 为 Git 基线，包含其后的本地编辑器改动和 M2-23 工程素材保存，发布到 `feat/m2-editor-checkpoints`。下一项是 M2-24 试听峰值、波形和频谱。[功能分支](https://github.com/cks-aoba/AudioForge/tree/feat/m2-editor-checkpoints)

## 2026-12-02 · M2-22c 技术复验

- 独立复跑 217 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查和两套构建，全部通过。复算交付 WAV 后确认，A 的撤销、重做、重开和删除、清空后恢复均与 A 的原始导出相同，B 的重做和重开均与 B 的原始导出相同。
- 在独立浏览器页面重跑 11 组交付场景，全部通过。覆盖原有的听音启动、WAV 对照、工程重开、锁定拒绝与时间线回归。[浏览器复验](../work/dec02-m222c-review/ui-result.json)
- 浏览器实测绑定素材后锁定节点。数字句柄仍为 1 时，Ctrl+Z 移除了受保护的绑定，试听报素材缺失，导出被禁用。已把复现步骤和锁定验收写回 M2-22c。远端功能分支已核对为 `a4681eb`，当前整合版未提交或推送。[任务卡](development/tasks/m2-22c-sample-binding-history.md#2026-12-02--tech-leader-复验)

## 2026-12-02 · M2-22c 撤销与重做恢复采样素材

- 编辑历史新增绑定快照。绑定、导入、粘贴、删除和清空的素材身份与图操作落在同一条记录里；撤销和重做先执行图操作，再恢复布局、名称和按 `assetId` 解析的绑定表。标签、试听、导出和保存读取同一份绑定。
- 修复前：绑定单声道后撤销，卡片和导出仍是单声道 1 声道 14,400 帧；删除立体声输出节点后撤销，连线和节点恢复但绑定丢失。修复后：撤销回到未绑定并提示缺失，重做恢复；删除撤销后节点、连线、绑定和 WAV 一起恢复。
- A 立体声 48 kHz、2 声道、19,200 帧，B 单声道 48 kHz、1 声道、14,400 帧。A/B 的撤销、重做、保存后新会话重开和删除撤销导出均逐字节一致。清空、复制粘贴、导入节点、锁定拒绝后的历史继续使用、旧图隔离、版本 2 重开、损坏文件拒绝和 M2-20c 时间线回归均通过。
- 217 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。公共 SDK、SoundGraph Schema 和 `.soundgraph` 文件版本未改。[任务卡](development/tasks/m2-22c-sample-binding-history.md#2026-12-02--实施与验证记录) · [样例](../work/m2-22c/) · [复现记录](../work/m2-22c/repro-notes.md)

## 2026-12-02 · 素材与时间线集中验收

- 独立复跑 213 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建，均通过。
- 编辑器复验旧工程导入另一素材后仍提示缺失，门控 1 的 0.8 秒事件可以撤销和重做，门控 2 的锁定事件保留。新页面重开版本 2 工程，三份素材恢复，现场导出的 48 kHz、2 声道、19,200 帧 WAV 与保存前逐字节一致。损坏工程打不开，原工程保留。
- 发现素材内容未计入编辑历史。撤销显式绑定后，原输出仍导出单声道、14,400 帧的新素材。删除节点后撤销，输出连线恢复，素材却消失。已复现并登记 [M2-22c](development/tasks/m2-22c-sample-binding-history.md)。
- GitHub 功能分支经 API 核对仍为 M2-12 的 `a4681eb`。当前整合版未提交或推送。下一项先做 M2-22c，复验通过后再同步，随后进入 M2-24。

## 2026-12-02 · M2-23 工程素材的保存与重开

- `.soundgraph` 新增版本 2：外层 `assets` 保存工程实际引用的原始 WAV／MP3 字节，按内容 SHA-256 去重；`sampleBindings` 保留节点到素材的引用。16 MB 总上限，超出时停止保存。
- 打开时先完成封装、引用、哈希、解码和大小校验，全部通过后才切换工程与绑定。损坏内容、不可解码素材和超限文件保留当前工程；版本 1 工程继续兼容。
- 新会话只打开一个含单声道 WAV、立体声 WAV 和 MP3 的工程即可试听，保存前后 48 kHz、2 声道 WAV 字节一致，主频 440／660 Hz；重复引用只保存一份素材。
- 213 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。[任务卡](development/tasks/m2-23-portable-project-assets.md#2026-12-02--实施与验证记录) · [格式说明](development/soundgraph-file.md) · [样例](../work/m2-23/)

## 2026-12-02 · M2-20c 时间线撤销与其他锁定目标

- 时间线差分改为按目标分组，只删除和重建发生变化目标的事件。撤销删除 0.8 秒开门时不再移除锁定门控的 0.35 秒事件，同一门控的同刻开门仍排在关门之前。
- 编辑器复验：删除后修订 1，Ctrl+Z 后修订 2，自动 0.400 秒，撤销前后 WAV 逐字节一致；重做、保存重开、锁定目标修改被拒绝、删除节点后撤销恢复事件均通过。
- 211 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。[任务卡](development/tasks/m2-20c-timeline-undo-locked-target.md#2026-12-02--实施与验证记录) · [样例](../work/m2-20c/)

## 2026-12-02 · M2-22b 防止旧工程误绑定新素材

- 素材以原始字节的 SHA-256 身份绑定到节点，渲染器按节点 ID 解析素材；数值句柄不再单独证明身份。打开工程时用外层可选 `sampleBindings` 查找本会话素材并重映射句柄，未绑定节点继续报缺失。
- 旧工程导入新素材后仍为「未绑定」，显式点「绑定素材」才恢复。同句柄的 mono/stereo 工程各自使用正确素材；副本、同会话保存重开和坏文件/损坏工程回归通过。立体声导出 2 声道 19,200 帧，左 440 Hz、右 660 Hz。
- 209 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。公共 SoundGraph Schema 未改。[任务卡](development/tasks/m2-22b-sample-binding-isolation.md#2026-12-02--实施与验证记录) · [样例](../work/m2-22b/)

## 2026-12-02 · 换机覆盖复核与下一批交接

- 确认搬回的实现从 M2-17 扩展到 M2-22，包含回声与输出时长返修、增益包络、LFO、门控时间线、立体声和 WAV／MP3 采样。独立复跑 204 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建，均通过。
- 在本机编辑器复验立体声 WAV、单声道 MP3 和切回 WAV 时的面板显示，独立核对交付 WAV 的声道与帧数。两处已知缺陷仍可复现：旧输出误用本次导入的立体声素材；另一个门控锁定时撤销未锁定门控的编辑被拒绝。[复现样例](../work/dec02-review/) · [M2-22b](development/tasks/m2-22b-sample-binding-isolation.md) · [M2-20c](development/tasks/m2-20c-timeline-undo-locked-target.md)
- GitHub API 确认 `feat/m2-editor-checkpoints` 仍为 `a4681eb`（M2-12），`main` 仍为 `43e2f13`。当前目录无 Git 元数据，整合版本因已复现问题未提交或推送。
- 下一批依次处理素材误绑定、时间线撤销、工程素材保存与重开。M2-23 依赖 M2-22b 已独立复验的素材绑定。随后进入 M2-24 峰值表、波形与频谱。[任务索引](development/tasks/history.md#基础节点和工程编辑)

## 2026-12-01 · M2-20b、M2-21b 和 M2-22 技术验收

- 独立复跑 204 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建，全部通过。用 Chrome 131 从编辑器重新导出并测量文件。
- M2-20b 的静音、导出时长和单门控撤销用例通过。另一门控节点被锁定时，撤销会返回 `LOCKED_SCOPE`。[M2-20c](development/tasks/m2-20c-timeline-undo-locked-target.md)
- M2-21b 通过。立体声 WAV、单声道 MP3、切回立体声 WAV，面板与实际声道依次为 2、1、2。[任务卡](development/tasks/m2-21b-export-channel-display.md)
- M2-22 的三种音频导入、失败后保留工程、试听及立体声混响导出通过。刷新并打开旧工程后，导入的新素材可能误绑到旧节点。[M2-22b](development/tasks/m2-22b-sample-binding-isolation.md)

## 2026-12-01 · M2-22 WAV、MP3 导入与采样播放器

- 注册 `anae.sample-player@0.1.0`，节点用数值参数 `sampleId` 引用素材，公共 Schema 未改。渲染器新增素材查找入口，试听与离线渲染共用同一份解码结果；缺失素材时报 `Sample <n> is missing from this session.`。
- 编辑器新增会话内素材表与工具栏「导入素材」。WAV 按文件头采样率解码，MP3 用默认采样率；导入成功把播放器节点放在视口中心并显示素材名与时长，失败时工程、修订号与节点数都不变。
- 浏览器验证：单声道与立体声 WAV 分别导入为 0.30 秒、1 声道和 0.40 秒、2 声道，MP3 为 0.30 秒、1 声道。立体声素材经混响应自动导出 1.400 秒、48 kHz、2 声道、67,200 帧，声持续到 0.788 秒，左右峰值 0.2731 与 0.3306。空文件、坏文件、缺失素材都有明确提示，试听、停止与重播通过。
- 204 项 TypeScript 测试通过，其中 4 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-22-sample-player.md#2026-12-01--实施与验证记录) · [样例](../work/m2-22/)

## 2026-12-01 · M2-21b 导出面板声道显示

- 对话框顶部提示、声道选项和渲染请求改用同一个 `effectiveChannels`：MP3 时固定为单声道，WAV 时显示本次对话框内选过的声道，切回 WAV 会恢复先前的选择。
- 浏览器验证：选立体声 WAV 时提示与选项都写立体声，导出文件为 2 声道 14,400 帧；切到 MP3 时选项变为单声道且禁用，MP3 解码为 1 声道、0.300 秒；切回 WAV 恢复立体声并再次导出 2 声道文件。旧单声道工程默认单声道、12,000 帧；硬左样例选立体声后仍为 2 声道。
- 200 项 TypeScript 测试通过。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-21b-export-channel-display.md#2026-12-01--实施与验证记录) · [样例](../work/m2-21b/)

## 2026-12-01 · M2-20b 门控导出时长与同刻事件撤销

- 门控的自动时长改为按实际发声区间累计：只有开门到关门且时长大于零的区间计入结束时刻；仍在开门时沿用输入的结束时间；从未发声或区间时长为零时返回 0，对话框提示全程静音并禁用导出。重复关门不再拉长文件。
- 重叠样例的自动时长由 1.200 秒变为 0.700 秒、48 kHz 导出 33,600 帧；同刻样例由 0.800 秒变为 0.600 秒、28,800 帧；两次短触发加门控仍是 1.400 秒。
- 时间线撤销改为按目标顺序整条重写，同刻事件的先后不再颠倒。删除同刻样例的 0.8 秒开门后撤销，开门回到关门之前，导出声音不变；重做、保存重开与锁定保护均通过。
- 200 项 TypeScript 测试通过，其中 2 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-20b-gate-timing-and-undo.md#2026-12-01--实施与验证记录) · [样例](../work/m2-20b/)

## 2026-12-01 · M2-19b、M2-20 和 M2-21 技术验收

- 独立复跑 198 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查和两套构建，全部通过。用 Chrome for Testing 131 在编辑器重新操作并导出。工作区缺少 Git 元数据，本轮更新验收及任务文档。
- M2-19b 通过技术验收。4 Hz 样例无满刻度样本，峰值低于旁路，深度 0 与旁路字节一致。SDK 提交和工程打开均拒绝双来源，原子换线成功。[任务卡](development/tasks/m2-19b-modulation-level-and-connection.md)
- M2-20 的两次短触发和一段门控按预期发声。仅有关门事件时仍可导出全零文件。同刻撤销会反转事件顺序，使自动导出变成手动。[M2-20b 返修卡](development/tasks/m2-20b-gate-timing-and-undo.md)
- M2-21 的双采样率 WAV 声道、帧数及电平正确。导出面板在立体声 WAV 和单声道 MP3 两种情况下都会出现与实际文件不一致的显示。[M2-21b 返修卡](development/tasks/m2-21b-export-channel-display.md)
- 下一批按 M2-20b、M2-21b、M2-22 执行。[任务索引](development/tasks/README.md)

## 2026-12-01 · M2-21 单声道、立体声与声像

- 注册 `anae.pan@0.1.0`，参数 −1 到 1，编译为 `StereoPannerNode`。渲染器接受 `RenderRequest.channels` 的 1 或 2，WAV 编码新增交织写入，头部声道数、块对齐与数据长度随声道数计算。导出对话框新增「声道」选择，MP3 保持单声道。
- 声像为等功率分配：居中两侧各 −3.01 dB，硬左或硬右只有一侧有信号。单声道导出按 0.5 ×（左 + 右）缩混，因此居中音量不变、硬声像低 6 dB。单声道信号进入立体声工程时同时送入两个声道。
- 浏览器实测 44.1 与 48 kHz 的硬左、居中、硬右：立体声文件头为 2 声道、块对齐 4，帧数等于时长乘采样率；左右顺序与电平符合上表。两级声像、单双声道混接与旧单声道工程均复验通过，旧工程默认单声道，导出 12,000 帧与之前一致。
- 198 项 TypeScript 测试通过，其中 4 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-21-stereo-routing.md#2026-12-01--实施与验证记录) · [样例](../work/m2-21/)

## 2026-12-01 · M2-20 触发、门控与工程时间线

- 注册 `anae.gate@0.1.0`：音频输入加 `open`、`close` 两个事件输入，由工程时间线驱动。公共契约未改动，`timeline.add`、`timeline.remove`、`trigger` 和端口类型 `event` 都是现有能力。
- Core 补上时间线操作的字段校验与锁检查，删除节点时一并删除指向它的事件；SoundGraph 校验事件时间非负、目标必须是 `event` 端口、事件 ID 唯一。渲染器把门控编译为初始关闭的增益节点，按工程时间依次调度，同刻事件按工程顺序执行、后者生效。
- 时长分析按最后一个事件判断：最后关门则有限，最后开门则持续，没有事件则全程静音。顺带修正一处旧逻辑——无包络的增益不再把有限输入判成持续。
- 浏览器验证：两次短触发加一段门控的 WAV 在 0.198–0.302、0.498–0.602、0.898–1.400 秒发声，自动时长 1.400 秒；重叠样例发声到 0.702 秒；同刻样例在 0.6 秒结束；无事件工程提示全程静音。时间线添加、删除、撤销与锁定保护均通过。
- 194 项 TypeScript 测试通过，其中 7 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-20-triggers-and-timeline.md#2026-12-01--实施与验证记录) · [样例](../work/m2-20/)

## 2026-12-01 · M2-19b LFO 削波与控制输入校验

- 调制倍率改为只衰减：`1 - 深度 × (1 - 正弦) / 2`。深度 0 恒为 1，深度 1 在 0 到 1 之间变化，峰值不再超过该节点原来的电平。
- 4 Hz、基础增益 0.75、深度 1 的 1.2 秒 48 kHz WAV 峰值为 24,572 个量化单位，比旁路的 24,576 略低，满刻度样本从上一版的 10,130 个降为 0 个，周期仍是 250 ms。深度 0 与旁路的峰值和电平完全一致。
- `validateSoundGraph` 新增「每个输入端口只能接一个来源」。SDK 同批提交第二个控制来源被整批拒绝，修订号与图不变；含双来源的工程打开时提示 `Input amp.modulationIn already has a source.` 并保留当前工程；编辑器拖线仍以一次提交替换旧来源。
- 187 项 TypeScript 测试通过，其中 2 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-19b-modulation-level-and-connection.md#2026-12-01--实施与验证记录) · [样例](../work/m2-19b/)

## 2026-12-01 · M2-17c、M2-18b 和 M2-19 技术验收

- 独立复跑 185 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查和两套构建，全部通过。构建产物放在系统临时目录。用 Chrome for Testing 131 在编辑器重新操作并导出 WAV。
- M2-17c 通过技术验收。两个采样率下的短音与加长对照逐样本一致。需 2.008 秒的工程被拦截，SDK 请求 0.08 秒只生成对应帧数。[任务卡](development/tasks/m2-17c-export-duration-contract.md)
- M2-18b 通过技术验收。旧工程的归零点从 0.25 秒移到 0.68 秒，48 kHz WAV 从 12,000 帧增至 32,640 帧。撤销、重做、锁定和保存重开通过。[任务卡](development/tasks/m2-18b-envelope-actual-silence.md)
- M2-19 的 4 Hz 和 2 Hz 实测周期为 250 ms 和 500 ms，拆线恢复与保存重开通过。基础增益 0.75、深度 1 的 WAV 有 10,130 个满刻度样本。SDK 可以提交双控制源，随后的渲染失败。两项进入 M2-19b，之后做 M2-20 和 M2-21。工作区缺少 Git 元数据，本轮只更新文档。[返修卡](development/tasks/m2-19b-modulation-level-and-connection.md) · [任务索引](development/tasks/README.md)

## 2026-12-01 · M2-19 LFO 与控制连线

- 注册 `anae.lfo@0.1.0`，速率 0.1–20 Hz、深度 0–1，提供 `controlOut` 控制输出；`anae.gain` 增加 `modulationIn` 控制输入。模块列表新增「调制」分组。公共契约未改动：端口类型 `control`、连线同类型校验和环路拒绝都是现有能力。
- 渲染器把控制连线接成乘性调制：调制增益的本征值为 1，LFO 经深度增益接到该参数，参数读作 1 + 深度 × 正弦。含包络时两级相乘，包络已归零的声音保持静音，LFO 也不延长自动结束时刻。
- 浏览器验证：4 Hz 导出 1.2 秒的包络过零点间隔为 250 ms，2 Hz 为 500 ms；直接渲染的峰值接线时 0.00 dBFS、拆线后 −6.02 dBFS。误接控制与音频端口被拒绝且修订号不变，锁定后改速率返回 `LOCKED_SCOPE`，拆线后连线减为两条、自动时长仍 0.600 秒，撤销恢复，保存重开保留控制线。
- 185 项 TypeScript 测试通过，其中 9 项为本轮新增。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-19-lfo-and-control.md#2026-12-01--实施与验证记录) · [样例](../work/m2-19/)

## 2026-12-01 · M2-18b 已有包络的归零点编辑

- 包络条改为把圆点放在末尾连续零点中的第一个点上，也就是声音真正结束的位置。拖动只移动这个点，发声区间内的控制点原样保留，后面的多余零点丢弃，提交后的时间严格递增。
- 旧工程 `(0, 0.6)`、`(0.25, 0)`、`(1.50, 0)` 打开时圆点和自动时长都为 0.25 秒。拖到 0.68 秒后自动时长 0.680 秒、48 kHz 导出 32,640 帧；撤销恢复到 12,000 帧，重做回到 32,640 帧。方向键把读数改到 0.69 秒，保存重开后保持。锁定后拖动不改曲线。
- 中途归零后重新发声的曲线，圆点落在最后一次归零的 1.20 秒；拖到 1.60 秒后两个起伏控制点仍在。增益为 0 且曲线全为零时按全程静音处理。新增 2 项包络测试。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-18b-envelope-actual-silence.md#2026-12-01--实施与验证记录) · [样例](../work/m2-18b/)

## 2026-12-01 · M2-17c 自动导出上限与 SDK 渲染时长

- 渲染器恢复为按调用方请求的时长渲染。新增 `analyzeExportDuration`：在有声结束时刻上，含动态节点的链路再加一个 8 ms 淡出长度，然后向上取整到整样本。编辑器的对话框、2 秒上限判断和实际渲染都改用这份结果，三者共享同一份快照与采样率。
- 自动时长改为三位小数显示，与帧数逐位一致：压缩器和限幅器 0.265 秒（48 kHz 12,720 帧、44.1 kHz 11,687 帧），两级串联 0.271 秒（13,008 / 11,952 帧）。六份导出在发声区间内与 0.4 秒对照逐样本相同，区间边界也相同。
- 归零 1.994 秒的压缩器样例现在显示 2.008 秒并禁用导出；归零 1.980 秒的样例为 1.994 秒，48 kHz 导出 95,712 帧，结尾距文件末尾 386 帧，未被淡出压低。SDK 明确请求 0.08 秒时，48 kHz 渲染 3,840 帧、44.1 kHz 渲染 3,528 帧。
- 持续声手动时长、静音禁用、延迟与混响尾音均复验通过。175 项 TypeScript 测试通过。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-17c-export-duration-contract.md#2026-12-01--实施与验证记录) · [样例](../work/m2-17c/)

## 2026-12-01 · M2-17b、M2-15b 和 M2-18 技术验收

- 复跑 175 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查、编辑器和 Engine Lab 构建，全部通过。构建输出放到系统临时目录。浏览器复验使用 Chrome for Testing 131 和本地编辑器的 5173 端口。
- M2-17b 的单级和两级动态处理在两档采样率下保留了完整短音。接近 2 秒的测试中，短音被输出淡出压低 10.23 dB。直接调用 SDK 请求 0.08 秒也被拉长为 0.258 秒。两项已登记返修。[M2-17c](development/tasks/m2-17c-export-duration-contract.md)
- M2-15b 通过技术验收。100 ms 零反馈回声在两档采样率下相隔 4,800 和 4,410 帧。有反馈的回声间隔正确，静音延迟和混响禁用导出，待用户试听。[M2-15b 复验](development/tasks/m2-15b-delay-timing-and-silent-tails.md#2026-12-01--tech-leader-复验)
- M2-18 的拖动、撤销重做、清除、锁定和保存重开通过。旧工程末尾有连续零点时，卡片可把归零时间从 1.50 秒改到 1.51 秒，实际导出仍为 0.25 秒，已登记返修。工作区仍无 Git 元数据。[M2-18b](development/tasks/m2-18b-envelope-actual-silence.md)

## 2026-12-01 · M2-18 增益包络与短音

- 增益卡片上增加包络条：未设置时可「加包络」，设置后可拖动曲线右端的圆点改变归零时间，方向键以 10 ms 调整，Shift 为 100 ms。拖动期间只做本地预览，松手后通过公共 `envelope.set` 提交一次。
- 时间轴固定为 0–2 秒，与导出上限一致。锁定节点或声层时圆点和按钮都禁用。撤销、重做、清除包络和保存重开都复用 M2-08 的差分历史与既有工程文件格式。
- 浏览器验证：未加包络时为手动时长；加包络后自动 0.25 秒，拖动到 0.70 秒后自动时长同步；撤销回到 0.25、重做回到 0.70；保存重开后曲线与时长一致。导出的 0.25 秒短音在 48 kHz 为 12,000 帧、44.1 kHz 为 11,025 帧，末个有效样本都在 243.9 ms。清除包络后回到手动时长，锁定后拖动不改修订号。
- 175 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。样例与浏览器记录在 `work/m2-18/`。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-18-envelope-editing.md#2026-12-01--实施与验证记录) · [样例](../work/m2-18/)

## 2026-12-01 · M2-15b 零反馈回声时刻与静音尾音

- 延迟节点原来对所有工程都扣掉一个渲染块。Chrome 只在延迟节点位于反馈环路里时多出这块延迟，本轮改为只对 `feedback > 0` 扣除。零反馈 100 ms 的回声现在正好落在原声之后 4,800 帧（48 kHz）和 4,410 帧（44.1 kHz），误差 0 帧。
- 反馈工程的回声间隔仍与设定值一致（4,800/4,410 帧，200 ms 为 9,600/8,820 帧）。首次回声早 128 帧，这是反馈环路本身的限制，已在任务卡记录。
- 时长分析的延迟和混响分支在输入为静音时直接返回 0。静音输入经过延迟或混响后不再得到 0.1 或 0.3 秒，编辑器显示全程静音并禁用导出。
- 编辑器实际导出零反馈样例：48 kHz 8,160 帧、44.1 kHz 7,497 帧，间隔分别为 4,800 和 4,410 帧。0% 湿声只剩原声，混响与延迟加混响尾音保留，166 项 TypeScript 测试通过。
- 旧样例 `work/m2-15/` 和 `work/m2-17-review/` 不在当前工作区，本轮按任务卡描述重建，放在 `work/m2-15b/samples/`。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-15b-delay-timing-and-silent-tails.md#2026-12-01--实施与验证记录) · [样例](../work/m2-15b/)

## 2026-12-01 · M2-17b 动态节点的导出结尾

- 压缩器和限幅器各缓冲 6 ms 声音。Chrome for Testing 131 实测单级延迟 264 帧（44.1 kHz）和 288 帧（48 kHz），两级串联 528 帧和 576 帧。时长分析现在沿输出路径累加每级延迟，混音取最晚分路。
- 渲染器把分析出的结束时刻向上取整到整帧，并与调用方时长取较大值。输出路径含动态节点时额外留出一个 8 ms 淡出长度，收尾淡出不再压住处理后的尾音。
- 编辑器按当前采样率重算自动时长；点导出时用锁定的工程快照重算一次。压缩器与限幅器工程的自动时长由 0.251 秒变为 0.257 秒，导出 48 kHz 12,720 帧、44.1 kHz 11,687 帧。两级串联为 0.263 秒，导出 13,008 帧和 11,952 帧。
- 与同采样率的 0.27 秒和 1 秒加长渲染比较，六份工程的首末有效样本和峰值完全一致，淡出窗口内没有达到 −40 dBFS 阈值的样本。并联旁路、归零包络、延迟和混响尾音、静音禁用、持续声手动时长、2 秒上下限均复验通过。
- 163 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。工作区仍无 Git 元数据，本轮未提交。[任务卡](development/tasks/m2-17b-dynamics-render-end.md#2026-12-01--实施与验证记录) · [样例](../work/m2-17b/)

## 2026-12-01 · M2-17b 执行交接与本地检查

- 已按任务索引准备 M2-17b。源码中压缩器和限幅器的结束时间直接沿用输入，导出 WAV 又会在文件末尾做 8 ms 淡出。任务卡列出了可重建的短脉冲工程，并要求对照加长 WAV 检查起点、结尾和电平。[M2-17b 执行交接](development/tasks/m2-17b-dynamics-render-end.md#执行交接)
- 用 `npm.cmd ci --no-audit --no-fund` 恢复了 npm 依赖，在系统临时目录创建 Python 虚拟环境并安装 `jsonschema==4.23.0`。按任务索引复跑 158 项 TypeScript 测试、10 项 Python 契约测试和契约类型检查，全部通过。`npm.cmd run build:editor` 和 `npm.cmd run build` 均通过，两次构建都用 `--outDir` 输出到临时目录。
- `F:\Snoic_Kiln` 缺少 Git 元数据和 `work/m2-17-review/`。本轮完成代码走读和自动检查，浏览器测量及人工听感留待返修验收。待用户确认 M2-17b 范围后交给 Programmer。

## 2026-12-01 · 四种效果集中复验与换机交接

- 独立复跑 158 项 TypeScript 测试、10 项契约测试、契约类型检查及编辑器和 Engine Lab 构建，均通过。编辑器验证普通延迟自动导出 1.10 秒、长混响自动导出 1.60 秒和限幅详情。独立读取 WAV，100/200 ms 有反馈的回声间隔正确，混响重复输出一致，压缩缩小强弱差，限幅峰值符合 −6 dBFS 的样本精度。实际听感待人工确认。
- 零反馈设为 100 ms 时，重导 WAV 测得约 97.33 ms。全程静音过延迟或混响，仍错误给出可导出时长。登记 [M2-15b](development/tasks/m2-15b-delay-timing-and-silent-tails.md)。
- 压缩和限幅下，末尾极短脉冲自动导出为全静音，同一段输入加长导出后约 0.253 秒出现声音。登记 [M2-17b](development/tasks/m2-17b-dynamics-render-end.md)。原始复现工程、浏览器导出 WAV 和测量结果在 [work/m2-17-review](../work/m2-17-review/)。
- 工作区无 `.git`。远端 `main` 经核对为 `43e2f13`，功能分支 `feat/m2-editor-checkpoints` 为 M2-12 的 `a4681eb`。换设备时从本地工作目录搬运现行源码、锁文件、任务文档和复现样例，依赖在新设备重装。本轮未提交或推送。接手先计划 M2-17b 和 M2-15b，再规划 M2-18 参数包络。

## 2026-12-01 · M2-17 压缩与限幅

- 注册 `anae.compressor` 和 `anae.limiter`。压缩器阈值 -60–0 dBFS、比例 1–20，固定 attack 3 ms、release 100 ms、无补偿；限幅器峰值上限 -24–0 dBFS，内置压缩器后接硬削波 `WaveShaperNode`，保证样本峰值不超上限。
- 强弱交替工程压缩前强弱比 9.0，压缩后 1.8816，强段下降 6.07 dB；限幅把 1.0 峰值压到 0.50119（上限 -6 dBFS），处理延迟实测约 5.98 ms。延迟加压缩 33,600 帧、混响加限幅 28,800 帧，尾音均保留。
- 158 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验参数同步、撤销、越界拒绝和保存重开。[任务卡](development/tasks/m2-17-compressor-and-limiter.md#2026-12-01--实施与验证记录) · [样例](../work/m2-17/)

## 2026-12-01 · M2-16 混响

- 注册 `anae.reverb`，尾音长度 0.2–3 秒、干湿比例 0–1。脉冲响应按工程种子和节点 ID 生成指数衰减噪声并归一化到单位能量，`ConvolverNode` 关闭内置归一化后接干湿增益。
- 短尾 0.3 秒导出 19,200 帧、长尾 1.5 秒导出 76,800 帧；长尾 0.5–1.0 秒 RMS 为 0.005954，1.2–1.5 秒为 0.000236。0% 湿声与旁路逐样本一致；同工程重复导出的 WAV 字节一致；延迟加混响串联导出 57,600 帧。
- 153 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验试听延长、调参同步、撤销、保存重开和延迟回归。[任务卡](development/tasks/m2-16-reverb.md#2026-12-01--实施与验证记录) · [样例](../work/m2-16/)

## 2026-12-01 · M2-15 延迟

- 注册 `anae.delay`，参数为延迟时间 10–1000 ms、反馈 0–0.9、干湿比例 0–1。渲染器用 `DelayNode`、反馈环路和干湿求和，编译时扣除 128 样本渲染块，实测 100/200 ms 设定的回声间隔为 0.100/0.200 秒。
- 尾音按 -60 dB 截止计算自动时长，100 ms 工程导出 1.10 秒、52,800 帧，200 ms 工程 1.70 秒、81,600 帧；0% 湿声与旁路逐样本一致，零反馈保留一次回声。试听上限从 0.5 秒延长到自动时长（最多 2 秒）。
- 147 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验调参同步、撤销、停止/重播、保存重开、超界提示和旧工程导出。[任务卡](development/tasks/m2-15-delay.md#2026-12-01--实施与验证记录) · [样例](../work/m2-15/)

## 2026-12-01 · 延迟、混响与动态效果三轮交接

- 依次规划 [M2-15 延迟](development/tasks/m2-15-delay.md)、[M2-16 混响](development/tasks/m2-16-reverb.md) 和 [M2-17 压缩与限幅](development/tasks/m2-17-compressor-and-limiter.md)。定义回声间隔、混响尾音和样本峰值的验收办法。有限声音的尾音纳入试听和自动导出，沿用当前导出时长范围。

## 2026-12-01 · 导出快捷键与效果节点验收

- 独立复跑 142 项 TypeScript 测试、10 项契约测试、契约类型检查及编辑器和 Engine Lab 构建，均通过。
- 保持导出窗口打开，Ctrl+Z 恢复输出，下载 48 kHz、12,000 帧 WAV。Ctrl+Y 回到无输出并禁用。同图同修订切换时自动值由 0.25 秒刷新为 0.40 秒。[M2-33b](development/tasks/m2-33b-export-undo-shortcut.md)
- 在编辑器复验参数均衡和两个 Drive 的卡片与详情显示，并重开双效果工程。独立检验均衡 0 dB 与旁路 PCM 一致，800–1250 Hz 能量相对 0 dB 档约变化 +7.83 和 −5.94 dB。原报告用幅度比公式换算能量比，任务卡已更正。失真与饱和高档谐波上升，稳态均方根电平比原声高约 2.6–2.8 dB。实际听感待人工确认。[M2-13](development/tasks/m2-13-parametric-eq.md) · [M2-14](development/tasks/m2-14-distortion-and-saturation.md)

## 2026-12-01 · M2-14 失真与饱和

- 注册 `anae.distortion` 和 `anae.saturation`，归入「信号处理」。Drive 范围 1–10、默认 2，分别使用硬削波和 tanh 曲线，经 4x 过采样的 `WaveShaperNode` 渲染，最大输出限制在 0.5。
- 原声、失真低/高驱动、饱和低/高驱动五份 440 Hz 正弦 WAV 的峰值都在 0.2447–0.2483，THD 依次为 0.000004、0.232478、0.406826、0.173405、0.382000。双实例保存重开、同输出分叉、参数均衡和低通回归通过。
- 142 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验卡片与详情调参、撤销、越界拒绝和保存重开。[任务卡](development/tasks/m2-14-distortion-and-saturation.md#2026-12-01--实施与验证记录) · [样例](../work/m2-14/)

## 2026-12-01 · M2-13 参数均衡

- 注册 `anae.parametric-eq`，归入「信号处理」。中心频率 20–20000 Hz、Q 0.1–20、增益 -24–24 dB，三项支持包络；渲染器编译为峰值型 `BiquadFilterNode`，复用现有滤波与调度路径。
- 卡片和右键详情共用参数状态。0 dB 导出与旁路逐项一致。0 dB、+12 dB 和 −12 dB 三档的 800–1250 Hz 目标频段与两侧能量比分别为 0.827、4.709 和 0.225，样本峰值均在有效范围内。
- 133 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验调参同步、撤销、越界拒绝、保存重开和四种已有滤波。[任务卡](development/tasks/m2-13-parametric-eq.md#2026-12-01--实施与验证记录) · [样例](../work/m2-13/)

## 2026-12-01 · M2-33b 导出窗口内的撤销与重做

- 画布快捷键抽成纯策略：导出窗口打开时放行 Ctrl+Z、Ctrl+Y 和 Ctrl+Shift+Z，拦截复制、粘贴和 Del；重命名与清空确认保持全部隔离；输入框继续使用浏览器自身撤销。
- 导出窗口打开时撤销恢复输出后，自动 0.25 秒和修订 2 立即显示，48 kHz WAV 为 12,000 帧；Ctrl+Y 重新禁用导出。同图同修订切换和进行中导出的 96,000 帧旧快照复验通过。
- 128 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。[任务卡](development/tasks/m2-33b-export-undo-shortcut.md#2026-12-01--实施与验证记录) · [样例](../work/m2-33b/)

## 2026-12-01 · 返修与效果节点三轮交接

- Programmer 依次执行 [M2-33b 导出窗口快捷键](development/tasks/m2-33b-export-undo-shortcut.md)、[M2-13 参数均衡](development/tasks/m2-13-parametric-eq.md)、[M2-14 失真与饱和](development/tasks/m2-14-distortion-and-saturation.md)。每轮完成测试、交付记录和编辑器复验后进入下一轮，三轮结束后集中验收。节点的卡片调参、详情、模块发现和试听导出纳入本轮验收。

## 2026-12-01 · GitHub 旧版本补推

- Git Credential Manager 重新登录。基于 `chore/sk-000-baseline` 的 `11f2e58` 重建三个源码里程碑，依次推送到 `feat/m2-editor-checkpoints` 并逐笔核对远端分支。M2-10 为 `8ef3fe9`，M2-32 为 `9cf876d`，M2-12 为 `a4681eb`。三笔提交保留了远端已有的项目历史，本地测试产物留在工作目录。[远端提交](https://github.com/cks-aoba/AudioForge/commits/feat/m2-editor-checkpoints)
- 当前远端分支停在 M2-12。整合版本待 [M2-33b](development/tasks/m2-33b-export-undo-shortcut.md) 验收后补推。

## 2026-12-01 · 导出、滤波和画布集中验收

- 独立复跑 123 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建，均通过。
- 编辑器打开同图 ID 和同修订号的样例时，导出时长由自动 0.40 秒变为 0.25 秒。全程静音显示提示且导出禁用。核对交付 WAV，0.25 秒为 12,000 帧，0.75 秒为 36,000 帧。独立检查滤波文件的采样率、帧数及不同时间窗的频谱，低通扫频后期的高频比前期弱。实机听感待确认。[M2-32c](development/tasks/m2-32c-export-project-switch-and-silence.md) · [M2-12b](development/tasks/m2-12b-filter-parameter-automation.md)
- 编辑器验证节点右键、详情与卡片调参同步、重命名、清空和一次撤销恢复输出及名称。复制粘贴和框选沿用 Programmer 的浏览器记录及自动测试。最终整合版本复现导出对话框吞掉 Ctrl+Z，问题进入 [M2-33b](development/tasks/m2-33b-export-undo-shortcut.md)。
- GitHub API 核实 `main` 仍为初始提交，`chore/sk-000-baseline` 包含项目骨架。用 `work` 里的旧源码快照和共用入口重建了 M2-10、M2-32、M2-12，三个版本分别通过 91、99、102 项 TypeScript 测试，各 10 项契约测试及编辑器构建。补推顺序为 M2-10 → M2-32 → M2-12 → M2-33 修正后的当前版。HTTPS Git 连接失败，SSH 443 无可用登录，远端暂无变更。

## 2026-12-01 · M2-33 节点详情、命名与画布操作

- 画布加入单选、空白框选、右键菜单、右侧节点详情和重命名。卡片与详情共用参数草稿，一次提交一笔历史；名称写入工程可选的 `nodeNames`，随撤销和重做恢复。
- Ctrl+C、Ctrl+V、Del 和工具栏「清空画布」加入。复制保留名称、参数、包络、相对布局和组内连线；清空保留输出卡，批量操作遇到锁定节点或声层时整批拒绝。
- 123 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器分两阶段复验选择与框选、平移缩放、详情调参、重命名、保存重开、复制粘贴、批量删除、清空与一次撤销、输入框快捷键和切换工程重置剪贴板。[任务卡](development/tasks/m2-33-canvas-selection-and-editing.md#2026-12-01--第一阶段实施与验证记录) · [样例](../work/m2-33/)

## 2026-12-01 · M2-12b 滤波参数包络参与渲染

- 滤波图编译保留 `frequency` 和 `resonance`/`q` 包络，用现有 `scheduleParameter` 调度；试听和离线渲染共用同一条编译路径。
- 新增 5 项测试，覆盖 SDK 提交、首点晚于 0 秒、连续控制点、无包络、试听与离线一致、越界和时间序拒绝。114 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。
- 编辑器导出四种滤波的 48 kHz 扫频 WAV，均为 19,200 帧；频谱确认低通、高通和带通的频段随时间移动，陷波以正反扫频对比确认方向。保存重开的低通扫频工程导出的 WAV 与保存前逐字节一致，四种静态滤波的 44.1/48 kHz 导出复验通过。[任务卡](development/tasks/m2-12b-filter-parameter-automation.md#2026-12-01--实施与验证记录) · [样例](../work/m2-12b/)

## 2026-12-01 · M2-32c 切换工程后的导出与全程静音

- 增益基础值为 0 且包络全部为 0 时，持续静音从 0 秒开始。全程静音在导出对话框显示提示并禁用导出。
- 导出对话框监听工程会话和修订，图 ID 和修订号都相同的两份文件在切换后重新推导时长。发起导出时锁定快照、引擎实例和格式选项，切换工程不改变已发起的文件。
- 109 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。编辑器复验同修订切换、同图同修订切换、进行中导出、全程静音，以及原有 0.25 秒短音、手动时长和撤销恢复输出。[任务卡](development/tasks/m2-32c-export-project-switch-and-silence.md#2026-12-01--实施与验证记录) · [样例](../work/m2-32c/)

## 2026-11-30 · 节点调参与命名交接

- 在 [M2-33](development/tasks/m2-33-canvas-selection-and-editing.md#执行交接) 明确卡片继续提供常用滑杆，节点详情从右键菜单打开并支持精调。两处共用参数状态与提交。自定义名称随工程保存，可撤销和重做，沿用现有 SoundGraph 公共契约。

## 2026-11-30 · 画布基础操作计划

- 确认现有画布缺少选中、框选、节点菜单、复制粘贴、批量删除和清空。新增 [M2-33](development/tasks/m2-33-canvas-selection-and-editing.md)，先做选择与菜单，再做批量操作。清空保留输出卡，确认后提交整批删除，可一次撤销。列入 [M2-31 手动编辑器验收](development/tasks/m2-31-manual-prototype-acceptance.md)。

## 2026-11-30 · 自动时长、噪声和滤波集中复验

- 102 项 TypeScript 测试和 10 项契约测试通过，契约类型检查及编辑器、Engine Lab 两套构建通过。
- 追加静音点和导出窗口内撤销恢复通过。额外复现切换同修订工程后导出指向旧工程，以及全程静音误报 0.25 秒并允许导出。已登记 [M2-32c](development/tasks/m2-32c-export-project-switch-and-silence.md)。
- 白噪声固定种子可复现，同一节点分两路共享信号，独立节点信号不同。粉红噪声样本的低频相对能量高于白噪声。[M2-11 复验](development/tasks/m2-11-noise-sources.md#2026-11-30--tech-leader-复验)
- 四种滤波可启动试听，静态频段符合预期，44.1 和 48 kHz WAV 的采样率和帧数正确。Core 拒绝四种滤波器的越界频率。SDK 保存的滤波频率包络未参与渲染，已登记 [M2-12b](development/tasks/m2-12b-filter-parameter-automation.md)。

## 2026-11-30 · M2-12 基础滤波器

- 加入低通、高通、带通、陷波四种 `BiquadFilterNode` 模块，卡片显示截止/中心频率与共振量/Q；白噪声 → 滤波 → 0.4 秒归零增益 → 输出自动导出 0.40 秒。
- 频谱测量确认低通高频、高通低频、带通中频保留、陷波中心减弱；48 kHz 与 44.1 kHz 的 WAV 帧数均符合 `round(采样率×0.4)`。
- 102 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。样例与频谱在 [work/m2-12](../work/m2-12/)。[任务卡](development/tasks/m2-12-basic-filters.md#2026-11-30--实施与验证记录)
- 同一「白噪声 → 低通 → 增益 → 输出」工程：截止 1000→2000 修订 1，撤销 2、重做 3；保存重开修订 3，试听正常；自动 0.40 秒 WAV 19,200 帧。样例在 [final-downloads](../work/m2-12/final-downloads/)。

## 2026-11-30 · M2-11 白噪声与粉红噪声

- 注册 `anae.white-noise` 和 `anae.pink-noise`。渲染器按工程种子、节点 ID 和类型生成固定随机序列；同一节点分叉共用信号，不同节点得到独立序列。
- 重复导出的 WAV 字节一致，换种子后不同；同一节点两路 Mixer 输出为单路 2.000 倍（最大差 1 LSB），两个独立节点同种子波形不相关。粉红/白噪声低频高频能量比 16.02/0.74。
- 102 项 TypeScript 测试、10 项契约测试和两套构建通过。[任务卡](development/tasks/m2-11-noise-sources.md#2026-11-30--实施与验证记录) · [样例](../work/m2-11/)

## 2026-11-30 · M2-32b 自动时长与导出修订

- 包络末尾连续零点取第一个静音点；0.25 秒归零后追加 1.5 秒零点仍显示并导出 0.25 秒。中途静音后重新发声取最后一次静音起点。
- 导出对话框监听图修订并锁定独立快照；拆掉输出后打开对话框会提示，Ctrl+Z 恢复输出后立即显示修订 2 的自动 0.25 秒并允许导出。
- 102 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。[任务卡](development/tasks/m2-32b-natural-end-and-export-revision.md#2026-11-30--实施与验证记录) · [样例](../work/m2-32b/)

## 2026-11-30 · 下一批三轮执行交接

- 依次规划 M2-32b 自动时长返修、M2-11 白噪声与粉红噪声、M2-12 四种基础滤波。噪声和滤波沿用内建节点注册、SDK 发现和同一套试听与导出路径。各卡补了分轮验收、种子与分路回归、滤波参数和时长行为。[任务索引](development/tasks/README.md#当前验收组)

## 2026-11-30 · 三项集中验收

- 独立跑过 100 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查和两套构建。编辑器实测默认 Mixer 增加、撤销和重做，接线保留。损坏文件显示原因，旧工程历史可继续使用，合法工程重开后锁定和连线恢复。M2-08b、M2-09b 技术验收通过。
- 自动 0.25 秒短音和手动 1.5 秒持续声的导出流程通过复验。独立检查交付 WAV 帧数和 MP3 编码元数据，确认对应时长。在包络末尾追加一个静音点时自动显示 1.50 秒。导出窗口打开时用 Ctrl+Z 恢复输出，窗口仍显示没有输出。两项进入 [M2-32b](development/tasks/m2-32b-natural-end-and-export-revision.md)。

## 2026-11-30 · M2-32 自动与手动音频导出时长

- 导出前分析输出路径：增益包络末值为 0 时取结束时间，串联增益取最早结束，Mixer 全有限取最迟结束，任一路持续则要求手动时长。自动值显示在对话框，超出 0.08–2 秒时说明原因并禁用导出。
- 100 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。浏览器验证 0.25/0.50/0.40 秒自动值、持续 Mixer 手动输入、3 秒超界提示；WAV 0.25/1.5 秒为 12,000/72,000 帧，MP3 解码约 0.25/1.5 秒。样例在 [work/m2-32](../work/m2-32/)。[任务卡](development/tasks/m2-32-audio-export-duration.md#2026-11-30--实施与验证记录)
- 同一自动结束工程：增益 0.6→0.3 修订 1，撤销 2、重做 3；保存重开修订 3、试听正常；自动 0.25 秒的 WAV 12,000 帧、MP3 解码 0.25 秒。样例在 [final-downloads](../work/m2-32/final-downloads/)。

## 2026-11-30 · M2-09b 识别结构损坏的工程文件

- 打开 `.soundgraph` 先检查图的外层字段、集合和节点参数/包络结构，再做 SoundGraph 语义校验。缺少 layers、nodes 为字符串、节点 parameters 为数组时都返回具体原因，当前工程、布局和历史不变。
- 93 项 TypeScript 测试、10 项契约测试和两套构建通过。浏览器验证三种损坏文件、合法锁定工程重开和试听。[任务卡](development/tasks/m2-09b-reject-malformed-projects.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-08b 撤销使用默认参数的编辑

- 历史差分读取当前模块定义；Mixer 的 `inputs` 缺省时撤销生成默认 2，而不是 0。默认两路工程加到三路后可撤销、重做；显式三路工程缩路时恢复被移除的 in3 连线。
- 92 项 TypeScript 测试、10 项契约测试和两套构建通过。浏览器验证修订 1→2→3、锁定拒绝、解锁后历史和试听。[任务卡](development/tasks/m2-08b-undo-default-parameters.md#2026-11-30--实施与验证记录)

## 2026-11-30 · 导出时长方案确认

- M2-32 按 GameSynth 的规则交付。有限工程自动按结束时间导出，持续工程填写时长。现有增益包络可用于复验自动导出。画布编辑包络、延迟和混响的尾音在对应节点任务验收。[M2-32 执行交接](development/tasks/m2-32-audio-export-duration.md#执行交接)
- 本批建议依次完成 M2-08b、M2-09b 和 M2-32，每轮提交技术验证记录供集中验收。[任务索引](development/tasks/README.md#当前验收组)

## 2026-11-30 · M2-08 至 M2-10 集中验收

- 独立复跑 101 项测试、契约类型检查和两套构建。浏览器从 440 Hz 改到 441 Hz、撤销并重做，保存后刷新和重开，恢复修订 3 与 441 Hz，试听正常结束，WAV 和 MP3 导出均报告成功。
- 独立核对样例 WAV 的时长和 MP3 首帧的码率。44.1/48 kHz 的 0.5 秒 WAV 分别为 22,050/24,000 帧。导出对话框当前缺少时长输入，已登记 [M2-32](development/tasks/m2-32-audio-export-duration.md)。
- 另复现默认两路的 Mixer 增加一路后无法撤销，以及缺少 `layers` 字段的工程打开时无错误提示。分别登记 [M2-08b](development/tasks/m2-08b-undo-default-parameters.md) 和 [M2-09b](development/tasks/m2-09b-reject-malformed-projects.md)。

## 2026-11-30 · M2-10 音频导出格式与音质

- 导出菜单增加音频对话框。WAV 提供 44.1/48 kHz、16 位单声道；MP3 使用固定 `@audio/encode-mp3@2.0.1`（MIT，WASM libmp3lame），提供 128/192 kbps。WAV 和 MP3 共用同一 SDK 离线渲染快照，导出期间编辑不影响文件。
- 91 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建通过。浏览器实际分析：WAV 44.1/48 kHz 帧数 22,050/24,000；MP3 首帧 128/192 kbps、48 kHz；WAV/MP3 均解码为 0.5 秒。导出时改增益，文件仍是发起修订 4，当前修订到 5。[任务卡](development/tasks/m2-10-audio-export-quality.md#2026-11-30--实施与验证记录) · [第三方记录](third-party/audio-encode-mp3.md)
- 同一工程最终流程：添加三角波振荡器和增益、接线、调参，修订 5；撤销到 6、重做到 7；保存 `project.soundgraph`；刷新后重开修订 7、两条连线和增益 0.3；试听正常；导出 WAV 44.1 kHz（22,050 帧）和 MP3 128 kbps（48 kHz，8,832 字节），两者解码为 0.5 秒。样例在 [final-downloads](../work/m2-10/final-downloads/)。

## 2026-11-30 · M2-09 导出菜单与 SoundGraph 工程文件

- 工具栏增加打开和导出菜单。`.soundgraph` 使用 `fileVersion: 1`、`graph` 和独立 `layout`，保留模块版本、参数、连线、输出、锁定状态和位置。打开时先校验封装、图和布局，再替换引擎；成功后停旧试听并清空历史，失败保留当前工程和历史。
- 88 项 TypeScript 测试、10 项契约测试和两套构建通过。浏览器验证修订 5 保存、刷新、重开、布局/锁定/参数恢复、试听、继续编辑与撤销；损坏 JSON 和未知版本均保留修订 7 与历史。[任务卡](development/tasks/m2-09-export-menu-and-soundgraph-file.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-08 撤销与重做

- 编辑器加入会话内历史。图修改通过差分生成逆操作，删除节点时一并恢复关联连线与输出；节点拖动按一次拖动记录位置；锁定/解锁不进入历史。Ctrl+Z 撤销、Ctrl+Y 重做，输入框焦点保留系统撤销。
- 84 项 TypeScript 测试、10 项契约测试和两套构建通过。浏览器验证连续撤销 4→8、重做 8→12，删除恢复、移动恢复、锁定拒绝、撤销后新编辑清空重做，焦点在数字输入框时不拦截。[任务卡](development/tasks/m2-08-undo-and-redo.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-07 技术复验与三轮交接

- 独立复跑 90 项测试、契约类型检查及两套构建。浏览器复验锁定、拒绝删除和解锁，修订 0→1→2，拒绝期间保持 1。用户最终体验结果待记录。[M2-07 技术复验](development/tasks/m2-07-node-locking.md#2026-11-30--tech-leader-技术复验)
- 补充 M2-08 历史与锁定边界、M2-09 工程封装、M2-10 本地音频编码方案。三轮可在用户授权后连续执行。每轮验证并回填任务卡，三轮完成后集中验收。[任务顺序](development/tasks/README.md#当前验收组)

## 2026-11-30 · 完整开发任务规划

- 新增 49 张独立任务卡，接续 M2-10。计划覆盖基础节点与手动编辑器整体验收、Agent 与 Advanced、正式 Studio、插件工作台、领域包、DAW 适配和开源发布。每卡记录前置任务、负责人、范围、实现顺序和可复验的交付。
- 补齐 M2-08 至 M2-10 的执行交接。M2-31 是 Agent 的手动编辑基线，M5-05 是正式 Studio 的交接基线。首个 DAW 交付为实测的 FL Studio 分轨导入，其后另验可编辑工程和下一种 DAW。[任务索引](development/tasks/README.md) · [开发路线](ROADMAP.md)

## 2026-11-30 · M2-07 节点锁定与解锁

- 图、`graph.apply` 命令和 `graph.committed` 事件升级到 0.2.0。`NodeInstance` 增加可选 `locked`，新增 `node.lock.set`；插件清单和 Plugin API 保持 0.1.0。Core 在组装时绑定 `allowNodeLock`，默认关闭，编辑器显式开启；锁定保护参数、包络、删除、连线和输出引用，节点锁与声层锁叠加。0.1.0 图可读并迁移，迁移会话保留旧命令兼容，新图拒绝旧命令。决策见 [ADR 0003](adr/0003-node-locking-and-graph-0.2.0.md)。
- 80 项 TypeScript 测试、10 项契约测试、契约类型检查、编辑器构建和 Engine Lab 构建通过。浏览器锁定流程：修订 0→3 后锁定正弦波到 4；改参、删除、拆线、删除相邻增益都被拒绝且修订保持 4；解锁到 5、改频到 6；锁定增益到 7；编辑其他节点到 8；解锁增益到 9、改增益到 10、拆线到 11、重接到 12，试听正常结束。
- 锁定和解锁按钮可用键盘操作，卡片显示「已锁定」和金色边框；解锁后恢复编辑。M2-06b 的用户最终验收和 0.2.0 契约评审结论已记录在 [M2-07 任务卡](development/tasks/m2-07-node-locking.md#2026-11-30--实施与验证记录)。

## 2026-11-30 · M2-06b 独立验收与节点锁定计划

- 在编辑器缩到 47% 后，向右下点阵点击放置增益、拖入三角波振荡器，各新增一张卡，修订 0→1→2。待放置时点击节点卡片和端口，修订保持 2。独立跑过 76 项测试、契约类型检查与两套构建。技术验收通过，用户已最终验收。[独立验收记录](development/tasks/m2-06b-place-nodes-across-viewport.md#2026-11-30--tech-leader-验收)
- 下一项提出单节点锁方案。用户从卡片锁定一个节点，Core 保护该节点的声音设置和连线，锁随工程保存。等用户确认行为和维护者完成公共契约评审后开工。[M2-07 执行交接草案](development/tasks/m2-07-node-locking.md#执行交接)

## 2026-11-30 · M2-06b 视口空白区域放置

- 点击放置和拖放从会被缩放的世界层移到铺满视口的画布容器。空白目标判断排除节点卡片、按钮、端口和连线，其余可见点阵都按当前平移缩放换算后放置。
- 68 项 TypeScript 测试、8 项契约测试、编辑器构建通过。浏览器在 46.65% 缩放下点击和拖放各放置一个节点，修订号 0→1→2；节点移出视口后仍能在空白处放置，修订号到 7；节点/端口点击不放置；接线、拆线、重接和试听正常，画布无滚动条。[任务卡](development/tasks/m2-06b-place-nodes-across-viewport.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-06 验收与放置返修

- 独立复跑 76 项测试、契约类型检查和两套构建，均通过。浏览器在 47% 缩放时复现右下点阵点击和拖放都无法放置，中央空白处则能添加节点。已登记 M2-06b 并补充验收；返修通过后再做节点锁定。[M2-06 验收记录](development/tasks/m2-06-infinite-dot-canvas.md#2026-11-30--tech-leader-验收) · [M2-06b 返修卡](development/tasks/m2-06b-place-nodes-across-viewport.md)

## 2026-11-30 · M2-06 无限点阵画布与滚轮缩放

- 画布拆成视口和世界层。点阵铺满视口，右键无限制平移，滚轮以鼠标位置为锚点在 25%–200% 缩放。节点和连线共用同一套屏幕与工程坐标换算，放置和拖动去掉了旧的画布边界限制。
- 68 项 TypeScript 测试、8 项契约测试、编辑器构建通过。坐标测试扩展到 5 项，覆盖平移缩放往返、锚点、上下限和负坐标。
- 浏览器验证 121% 时锚点偏差 0 px，200%/25% 时偏差不超过 1.5 px；双向平移和缩放期间修订号不变，画布内无滚动条。平移缩放后放置、移动、接线、拆线和重接都能正常试听。[任务卡](development/tasks/m2-06-infinite-dot-canvas.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-04c 技术验收与画布缩放计划

- 独立复跑 72 项测试、契约类型检查和两套构建。用 SDK 复核注册方波及共享增益的渲染实例，复算四份 WAV，确认拆一路前后的峰值为 16384 和 8192。技术验收通过，编辑器听感待用户确认。[M2-04c 验收](development/tasks/m2-04c-shared-render-node-fan-out.md#2026-11-30--tech-leader-验收)
- M2-06 纳入以鼠标为中心的滚轮缩放。验收覆盖无滚动条、缩放后放置或移动节点、拉线和拆线。[M2-06 执行交接](development/tasks/m2-06-infinite-dot-canvas.md#执行交接)

## 2026-11-30 · M2-04c 一出多连共用渲染实例

- 渲染器按节点 ID 缓存编译结果，按 Signal 缓存 AudioNode；一次渲染内同一节点只创建一份实例。Mixer 每个已连接输入保留独立 lane，相同输出接 in1、in2 时仍按两路求和。试听和离线渲染共用这套行为。
- 64 项 TypeScript 测试、8 项契约测试、两套构建通过。新增 3 项测试，覆盖共享实例、跨渲染新建实例和预览清理；两个独立节点的实例分离由既有混音用例复验。
- 浏览器 WAV：一个 440 Hz 振荡器分两路各经 0.25 增益，峰值 16384；拆掉一路后峰值 8192，主频和 24,000 帧一致。同一输出直接接 Mixer in1、in2 时也是 16384 对 8192。M2-05 三个波形的谐波数值复验一致。[任务卡](development/tasks/m2-04c-shared-render-node-fan-out.md#2026-11-30--实施与验证记录)

## 2026-11-30 · M2-05 技术验收与下一项

- 独立复跑 69 项测试、契约类型检查和两套构建，核对分组交付记录并复算五份 WAV。三种新波形的谐波符合预期，拆掉方波后保留三角波成分。技术验收通过，用户可在编辑器复听。[验收记录](development/tasks/m2-05-module-palette-categories.md#2026-11-30--tech-leader-验收)
- 用当前 SDK 复现一个方波接 Mixer 两个输入时会创建两份振荡器。先做 [M2-04c](development/tasks/m2-04c-shared-render-node-fan-out.md)，再进入 [M2-06 无限点阵画布](development/tasks/m2-06-infinite-dot-canvas.md)。

## 2026-11-30 · M2-05 节点分类与基础振荡器

- 「添加模块」按声源、信号处理、路由与混音分组；声源新增三角波、方波和锯齿波。三个模块经公开 Plugin Registry 注册，SDK 可查询、添加、接线、试听和导出；点击放置与拖放都保留。
- 61 项 TypeScript 测试、8 项契约测试、`npm run build:editor` 和 `npm run build` 通过。新增 8 项测试：分类与未知模块 4 项，SDK 与三波形渲染 4 项。
- 浏览器验证分组、点击/拖放、两个三角波实例独立调频、两路 Mixer 拆线试听。同频 WAV 的三次谐波：三角波 -19.1 dB，方波 -9.5 dB；锯齿波二次谐波 -6.0 dB。Mixer 峰值 24146，断开方波后 12985。[任务卡](development/tasks/m2-05-module-palette-categories.md#2026-11-30--实施与验证记录)

## 2026-11-30 · 一出多连的渲染返修

- 一个振荡器接到 Mixer 的两个输入时，离线渲染替身记录了两次振荡器创建。已登记按节点实例复用渲染的返修，待 Programmer 交付当前任务后开工，并在新增噪声前验收。[M2-04c 返修卡](development/tasks/m2-04c-shared-render-node-fan-out.md)

## 2026-11-30 · M2-04b 技术验收与基础编辑计划

- 独立复跑 61 项测试、契约类型检查和两套构建。通过 SDK 验证两种锁定端点方向，拒绝删除时原图、修订号和最近提交事件保持原值。复算混音与单路 WAV 峰值为 28839 和 16384，技术验收通过。[M2-04b 验收记录](development/tasks/m2-04b-locked-mixer-connections.md#2026-11-30--tech-leader-验收)
- M2-05 之后安排无限点阵画布、节点锁定按钮和 Ctrl+Z、Ctrl+Y。独立节点锁定和历史记录在各自任务开工前评审。[基础编辑顺序](development/developer-a-roadmap.md#建议开发顺序)
- 已规划展开式导出菜单，暂定工程扩展名 `.soundgraph`。音频项提供 WAV、MP3 和相应质量选择，DAW 项标为待实现。[导出菜单与工程文件](development/tasks/m2-09-export-menu-and-soundgraph-file.md) · [音频格式与音质](development/tasks/m2-10-audio-export-quality.md)

## 2026-11-30 · M2-04b 锁定连线返修

- `node.remove` 删除节点前检查所有将被一并移除的连线；任一端在锁定层就返回 `LOCKED_SCOPE`，图、修订号和最近提交事件保持原值。公共契约保持 0.1.0。
- 新增 3 项 Core 测试：被删节点为连线起点、为终点，以及同批先合法改参再删除失败的回滚。全量 53 项 TypeScript 测试、8 项契约测试、编辑器构建通过。
- 编辑器复验两路混音、拆掉 880 Hz 输入和删除振荡器 2；440 Hz 试听正常。两份 WAV 峰值仍为 28839 和 16384。[任务卡](development/tasks/m2-04b-locked-mixer-connections.md#2026-11-30--实施与验证记录)

## 2026-11-30 · 节点分类与基础振荡器

- M2-05 合并节点分类与三角波、方波、锯齿波。在同一轮验收新模块能通过 SDK 查到，并能在「声源」中添加、接线和发声。[M2-05 执行交接](development/tasks/m2-05-module-palette-categories.md#执行交接)
- 通过 SDK 复验，Mixer 的模块定义列出八个端口，默认启用两个。`inputs = 2.5` 会被保存，渲染才返回 `INVALID_GRAPH`。已将启用端口发现和提交校验记录到 Agent 接入前的开发路线。[基础节点路线](development/developer-a-roadmap.md#基础节点与-agent-的开发顺序)

## 2026-11-30 · M2-04 验收复核与节点分类规划

- 独立复跑 58 项测试、契约类型检查及两套构建，并复算混音和单路 WAV。两份峰值分别为 28839 和 16384。混音具备 440 Hz 和 880 Hz 两个成分，拆掉一路后 880 Hz 降至量化噪声附近。[验收记录](development/tasks/m2-04-multi-voice-mixing.md#2026-11-30--tech-leader-验收)
- 复现删除未锁定节点会连带移除与锁定层相连的线。整项待返修。[M2-04b](development/tasks/m2-04b-locked-mixer-connections.md)
- [M2-05](development/tasks/m2-05-module-palette-categories.md) 将添加模块分为声源、信号处理和路由与混音。返修验收后再开工，分类完成后进入合成声源。

## 2026-11-30 · M2-04 多路渲染与混音

- 编辑器新增 `anae.mixer` 模块（默认 2 路、最多 8 路可增减，参数 `inputs` 控制启用路数）和节点删除按钮。Core 按既有契约实现 `node.remove` 级联删除；渲染器改为从输出递归编译，Mixer 按启用端口经 GainNode 求和，试听和离线渲染共用同一编译与多振荡器调度。公共契约保持 0.1.0，`node.remove` 只补 Core 实现，Schema 和 SDK 签名未改。
- 50 项 TypeScript 测试、8 项契约测试、`npm run build:editor` 和 `npm run build` 通过。新增 6 项删除测试、5 项混音渲染测试和 4 项输入数量测试；混音渲染测试共 10 项。
- 无头 Chrome 导出 revision 1 的混音 WAV 和 revision 2 的断开一路 WAV，两份都是 48 kHz、单声道、24,000 帧。峰值分别为 28839 和 16384；440 Hz 成分都约 16384，混音另有约 16384 的 880 Hz 成分，断开后 880 Hz 降到约 0.11。M2-03b 回归的直连和两级 0.5 增益 WAV 峰值分别为 32768 和 8192，与上一轮一致。
- 浏览器 DOM 操作检查了模块放置、默认 2 路、加号到 3 路、接线、减号自动拆线、删除、混音试听结束、提前停止、空 Mixer 提示和直连回归，页面没有脚本错误。用户可按任务卡的「编辑器验收」1–6 步复验，参考 WAV 在 `work/m2-04/mix.wav` 和 `work/m2-04/single-440.wav`。
- 已知问题：
  - 单个 Mixer 最多 8 路，需要更多时串联第二个 Mixer。
  - Mixer 没有每路独立音量或声像。
  - `inputs` 是拓扑参数，不能写包络；SDK 写入小数时渲染器会拒绝，写入 0 或大于 8 会在图校验阶段被拒绝。
  - 删除仍被下游使用的声源会触发下游增益的缺线提示。
  - 试听总增益仍受 0.08 限制。
  - 页面刷新后工程和位置回到初始状态。
- 完整记录见[任务卡](development/tasks/m2-04-multi-voice-mixing.md#2026-11-30--实施与验证记录)。

## 2026-11-30 · 失真节点规划

- 基础效果加入独立的失真节点。路线图记录了驱动量试听对照和限幅峰值的验收办法。[基础节点路线](development/developer-a-roadmap.md#基础节点与-agent-的开发顺序)

## 2026-11-30 · 画布平移与滑杆数值反馈

- M2-03b 已实现自由放置、移动、接线和串联增益。用户反馈右键无法平移，拖动滑杆时数字没有即时更新。M2-03c 记录了复现、修复范围和验收步骤。返修通过后进入多路渲染与混音。[M2-03c 执行交接](development/tasks/m2-03c-canvas-pan-and-live-values.md#执行交接)

## 2026-11-30 · 编辑器节点交互返修

- M2-03 用户验收发现卡片位置固定，同类节点无法重复添加，卡片上的频率和增益无法直接编辑。M2-03b 用自由放置、移动、拖线和拆线的方式验收同一张画布，并试听两个增益串联的声音。[返修卡](development/tasks/m2-03b-modular-node-editing.md)
- 通过现有 SDK 保存两个增益节点成功，串联后实时试听和离线渲染均返回 `UNSUPPORTED_CAPABILITY`。19 项实验页测试、9 项 SoundGraph 与 Core 测试及编辑器构建均通过。本轮更新返修计划。

## 2026-11-30 · ANAE 音频编辑器

- 后续用户在同一个 ANAE 音频编辑器里验收。第一版支持添加节点、拉线、调参、试听和导出 WAV。M2-02 的人工听感验收并入这条操作流程。[M2-03 执行交接](development/tasks/m2-03-first-editable-canvas.md#执行交接) · [双对话开发流程](development/two-chat-workflow.md)
- 基础节点和工程编辑在接入 Agent 前验收。开发路线已列出声源、信号处理、效果、调制与监测的覆盖目标。[Developer A 开发路线](development/developer-a-roadmap.md#基础节点与-agent-的开发顺序)
- 当前 M2-02 代码的 19 项实验页测试、9 项 SoundGraph 和 Core 测试，以及输出到临时目录的构建均通过。当前目录缺少可用的 Git 元数据。本轮更新了开发流程和任务交接。

## 2026-11-30 · M2-02 执行计划

- [M2-02 执行交接](development/tasks/m2-02-graph-wiring.md#执行交接)记录了 SDK 接线、浏览器试听与 WAV 对照的实现步骤。计划待确认。开工前需核对 M2-01 的人工验收和提交基线。
- 复跑 46 项基线测试，契约类型检查和输出到临时目录的构建均通过。当前目录缺少可用的 Git 元数据，分支、提交和工作区差异无法核对。

## 2026-11-30 · 双对话开发流程

- [双对话开发流程](development/two-chat-workflow.md)记录 Tech Leader、Programmer 和人工验收的分工，并提供两段开场提示词。两段对话通过编号任务卡交接。M2-02 可用于试跑，仍待确认开工。

## 2026-11-30 · 开发流程整理

- [Developer A 开发路线](development/developer-a-roadmap.md)记录目前能力、模块分工、逐轮验收和 B 的交接条件。建议将引擎接线和新画布分别作为 M2-02、M2-03，待确认后开工。本轮为文档更新。

## 2026-11-30 · 实验页后续用途

- 停止在现有 Engine Lab 页面上推进面向使用者的界面，撤回了本轮临时界面改动。现有页面保留作引擎与音频回归测试。新工作台先确认操作流程和模块职责，再另行实现。

## 2026-11-30 · M2-01 注册模块与显示声音图

- 实验页显示当前工程的振荡器、增益和输出。点节点可查看模块版本、端口、参数单位和范围。切换「三角波示例」后，可用同一试听和 WAV 流程体验注册模块。
- 通过公共 SDK 查询模块列表和详情。可信本地模块注册时检查版本、端口与参数定义，再注入现有 Web Audio 渲染器。公共契约保持 0.1.0。
- 46 项测试、类型检查与构建通过。Chrome 验证图中节点和连线、非法改参、切换时保留各工程的修改、音频播放和 WAV 导出。复跑 M1-04 后，初始和最优激光音的 WAV 与存档逐字节一致。
- M1-05 已提交为 `419cb32`。M2-01 待人工验收，下一项为 [M2-02 接线与试听](development/tasks/m2-02-graph-wiring.md)。

## 2026-11-30 · 写作规则

- 根目录原样收录 [自然语言写作规则](../自然语言写作规则.md)。[AGENTS.md](../AGENTS.md)将其列为任务开始前的必读文档，并注明来源和许可。

## 2026-11-30 · M1-05 初始化对照与盲听包

- 三条新提示 × 三个种子，共 9 组对照。LLM 起点取自本次 Codex 会话的冻结参数，每条提示三个种子共用。随机、LLM、LLM 加 CLAP 的平均分依次为 0.4134、0.4495、0.5234；搜索提高 7 组、持平 2 组。[记录及试听方法](../benchmarks/clap/README.md#m1-05--初始化对照与盲听)
- 225 次实际候选评分，另重渲染并复算 3 份样本，WAV 哈希相同，复算分差均为 0。九组的 LLM 起点和搜索首轮参数、WAV、分数相同。
- Chrome 验证 27 个匿名样本、音频解码和选票下载。已记录第 2 组选择样本 1。43 项测试、类型检查与构建通过，M1-04 搜索回归的初始与最佳 WAV 逐字节一致。公共契约保持 0.1.0。
- M1-04 已提交为 `2735a33`。M1-05 已记录一组人工盲听。

## 2026-11-30 · M1-04 有限预算参数搜索

- 搜索通过现有 SDK 和浏览器渲染激光音，检查 WAV 后由真实 CLAP 打分。固定增益与种子，保留最优参数、两个试听 WAV 和 24 轮记录。一次搜索的初始分数 0.430240，最优 0.529440，约耗时 8 秒。[实测结果](../benchmarks/clap/m1-04-result/summary.json)
- 完整复跑一次，24 组参数、分数及 WAV 一致。另从最优参数重渲染，音频逐字节一致，独立重算分差为 0。验收评分单独记在验证记录，未参与选择。
- 新增 4 项搜索测试，共 39 项测试、类型检查及构建通过。M1-03 已本地提交为 `30a3a1e`。公共契约保持 0.1.0。[任务卡](development/tasks/m1-04-parameter-search.md)

## 2026-11-30 · M1-03 参数化激光音

- [激光音编译](../apps/engine-lab/src/laser-sound.ts)将起始频率、结束频率、时长、衰减起点和增益转换为 SoundGraph 频率及增益包络。手动表单和本地指令共用编译，试听及 WAV 沿用已保存的图与时长。公共契约保持 0.1.0。
- Chrome 实测 0.4 秒的 1800→450 Hz 声音，末段约 450 Hz，峰值约 0.40，重复下载逐字节一致；改结束频率后末段约 900 Hz，推迟衰减可测得中段 RMS 升高。非法扫频被拒绝，旧版本仍可导出。试听启动、停止及结束复验通过。
- 15 项实验页测试、9 项 SoundGraph/Core 测试、8 项契约测试、3 项 CLAP 实验测试以及类型检查和构建通过。M1-02 已单独提交为 `eb73347`。[实验页验收](development/tasks/m1-03-laser-parameters.md)

## 2026-11-30 · M1-02 CLAP 短音评分

- A 在 Engine Lab 完成整体原型并通过验收后，B 才从 M3-01 开始正式前端。已同步路线图、任务索引和交接单。
- 完成独立 CLAP 实验脚本、六个受控 WAV 和四张真实矩阵。0.2 秒下降扫频在两种填充方式下均排名第一。另验证 Chrome 下载的扫频和纯音，默认填充下扫频描述对应得分分别为 0.4092 和 0.2089。
- 两次独立进程的矩阵最大差为 0。新增实验测试 3 项，原有 30 项测试、类型检查及构建通过。项目公共接口保持 0.1.0。当前原型后续可用默认 `repeatpad` 验证候选搜索。
- 本机 Conda `pytorch` 的 CUDA 版导入卡在 DLL 加载，实测采用项目内隔离的 PyTorch 2.8 CPU 版。模型权重与 LAION 发布的 SHA-256 一致。[实验记录](../benchmarks/clap/README.md) · [实际分数](../benchmarks/clap/results.json)

## 2026-11-30 · 编号任务与返修

- 将已落地的试听、工程编辑、WAV 导出分别归入 M0-01、M0-02、M1-01。M1-01 独立提交为 `0841d5a`。旧任务卡保留验收记录和提交映射。
- [任务索引](development/tasks/README.md)列出依赖、交付与状态。返修沿用原编号加 `b`，实际出现问题时建卡。本轮没有已登记的返修。
- 下一项为 [M1-02 CLAP 短音评分](development/tasks/m1-02-clap-baseline.md)。已检查 Python 依赖，评分实验待开工。
- 已核对 10 个唯一任务编号与 111 个本地文档链接，复跑 30 项测试和构建，全部通过。

## 2026-11-30 · 离线渲染与 WAV 导出

- Engine Lab 可下载当前已保存工程和时长对应的 WAV。试听和离线渲染共享 Web Audio 节点、包络和淡入淡出。导出沿用工程自身增益，文件名包含修订号。SDK 实现已有的 `AudioEngine.render`，公共契约仍为 0.1.0。
- Chrome 下载并解析了两个真实文件。纯音约 440 Hz、0.5 秒。扫频 0.2 秒，两段窗口测得约 981 Hz 和 344 Hz，归一化峰值约 0.60。导出未触发实时播放，试听与停止复验通过。
- `npm test` 13 项、SoundGraph 与 Core 独立测试 9 项、Python 契约测试 8 项、公共契约类型检查和 `npm run build` 均通过。导出仍限定于单声道的振荡器与增益节点。[验收方法](development/tasks/sk-010-core.md#离线渲染与-wav)
- 上轮本地指令原型已提交为 `01aaa51`，位于 `feat/sk-010-modules`。WAV 已按 M1-01 单独提交，见上方记录。

## 2026-11-30 · 本地指令到试听

- Core 独立验收后提交为 `dde8ec3`，位于本地 `feat/sk-010-modules`。此后按[功能模块](development/developer-a-roadmap.md)整块实现和验收，实验页集中验证可操作的交付。
- Engine Lab 可从本地短指令改频率、调音量或生成激光扫频。它用现有 `EngineCommand` 经 SDK 提交，通过 Core 校验后播放已保存的修订。页面显示实际补丁。当前由规则理解单条指令，不调用模型。
- `npm test` 10 项通过，SoundGraph 与 Core 独立测试 9 项、Python 契约测试 8 项通过。契约类型检查和 `npm run build` 通过。Chrome 验证无自动播放、实际输出约 880 Hz、停止释放振荡器、越界拒绝不改版本，以及扫频和增益指令生效。
- 指令体验和验收方法见[任务卡](development/tasks/sk-010-core.md#本地指令与试听)。

## 2026-11-30 · SoundGraph 提交和 Core 独立测试

- SoundGraph 已由用户验收。本地 Git 分支 `feat/sk-010-modules` 的 `e2b4b08` 只包含校验器和它的独立测试。
- Core 新增 5 项独立测试，覆盖保存、原子回滚、旧版本保护、锁定以及重试。当前目录和仅包含 Core、SoundGraph 与类型契约的临时目录均通过。
- Engine Lab 新增「用旧版本保存」。Chrome 实测保存 880 Hz 后，旧版本请求返回 `REVISION_CONFLICT`，已保存的频率、工程版本及最近一次提交事件保留。
- 4 项 SoundGraph 测试、7 项引擎测试、8 项契约测试、类型检查与 Vite 构建全部复跑通过。[Core 验收步骤](development/tasks/sk-010-core.md#anae-core-独立验收)

## 2026-11-30 · SoundGraph 独立测试

- 新增 4 项 SoundGraph 独立测试，覆盖合法配方、未知模块、接错端口和频率越界。现有校验实现已通过这些用例。
- 在当前目录和一个只放 SoundGraph 及类型契约的临时目录中，`node --test packages/soundgraph/src/index.test.mts` 均通过。7 项引擎测试、8 项契约测试、类型检查和 Vite 构建也通过。
- Engine Lab 已同步四个校验用例，采用下拉框、按钮和结果文字。Chrome 实测四个结果正确，当前工程的频率、连线和版本在演示后保持原值。4 项独立测试、7 项引擎测试和构建复跑通过。
- [SK-010 任务卡](development/tasks/sk-010-core.md#soundgraph-独立验收)提供配方走读和复现命令。当前工作目录无 Git 元数据，待用户走读验收后单独提交本模块。

## 2026-11-30 · 运行模式与用户素材

- 将 [Manual、Agent、Advanced 三种运行模式](PROJECT.md#运行模式与评价)和[导入素材的节点链路](PROJECT.md#导入素材与节点)记入产品说明。三种模式共用同一声音工程。当前仍先独立验收 SoundGraph。
- 明确 Agent 和 Advanced 都在工作台建图、连线、试听、评价和修订。「自动提交」开关决定草稿自动成为工程新版本，还是由用户试听后应用。[交互设计](PROJECT.md#自动提交)

## 2026-11-30 · 按模块验收与提交

- [Developer A 开发路线](development/developer-a-roadmap.md) 改为每次验收一个模块并单独提交。从 SoundGraph 开始。现有试听实验页作为本地演示，Agent 仍待实现。

## 2026-11-29 · 第一条可试听的引擎链路

- 新增 `apps/engine-lab`，供本地学习时改频率、增益和时长，保存纯音或下降扫频并手动播放。
- [任务索引](development/tasks/README.md) 已同步区分本地试听切片与 SK-010 的完整验收。
- 在 `packages/soundgraph`、`packages/anae-core`、`packages/sdk` 和 `packages/renderer-webaudio` 打通校验、提交、记录事件和真实渲染。使用现有契约的子集。工程保存在页面内存中，刷新恢复初始值。
- `npm test` 的 7 项引擎测试、Python 的 8 项契约测试，以及 `npm run build` 全部通过。Chrome 中验证了播放由点击触发、改参后波形约为 440 Hz 和 880 Hz、9000 Hz 被拒绝、扫频确实下降、停止和重播会释放旧振荡器。
- 由用户按 [README](../README.md#try-the-engine-lab) 亲自试听。离线 WAV、Agent、B 的 Studio 及完整事件流待实施。

## 2026-11-29 · 仓库协作规则

- 根目录 AGENTS.md 已调整为适用于维护者、贡献者和 Coding Agent 的协作规则。统一从 AGENTS.md 和任务卡进入新开发任务。
- 已检查仓库文档中相关引用，8 项契约测试通过。

## 2026-11-29 · 并行开发交接

- 已补齐 [Developer A 开发路线](development/developer-a-roadmap.md)和 [Developer B 交接单](development/developer-b-handoff.md)。双方先评审共同契约与事件示例，再从同一个提交各自开分支。
- 已读取 [AudioForge](https://github.com/cks-aoba/AudioForge) 远端的 `main` 初始提交。协作草案通过独立分支评审，状态仍为待人工确认。
- 本地复验 8 项契约测试通过。两份本地论文 PDF 的 SHA-256 与 arXiv 对应版本一致。

## 2026-11-29 · 架构与协作草案

- [SK-000](development/tasks/sk-000-architecture.md) 已准备评审。定位为面向程序化音频合成与声音设计的 Agent 原生开源框架。架构加入 Domain Pack 边界，核心契约覆盖时间事件、参数调制和通用节点。
- 发布待审的 0.1.0 公共契约草案。新增 Schema、TypeScript 签名、演示数据、契约测试、CI 配置和协作规范。具体实现与已知问题见 [STATUS](STATUS.md)。
- 本地环境为 Node.js 24.18.0、npm 11.16.0、Python 3.12.7、Git 2.56.0。契约测试 8 项通过，本机 TypeScript 6.0.3 检查通过，CI YAML 可解析，76 个本地文档链接和锚点已验证。npm registry 在本地受限，类型检查使用现有 VS Code 编译器。当前目录没有 Git 元数据。
- 待人工批准后认领 Core 和 Studio/Mock 小切片。已有的 [CLAP 短音验证](research/technical-feasibility.md#1-先跑通-clap-并检验短音信号)仍是独立研究任务。M0 试听页、运行时行为测试、实际音频和听评待实施。

## 已有研究

已完成两篇参考论文与许可核查，见[论文分析](research/paper-analysis.md)。之前的环境检查发现 Python 中可用 NumPy，未找到 PyTorch、Transformers 和 SoundFile。

## 2026-11-30 · M2-02 实施中

- 用户确认 M2-01 已通过人工验收。当前目录没有可用 Git 元数据，无法核对提交和差异。
- Core 和 Web Audio 已接通节点添加、连线和直连输出，公共契约签名不变。浏览器导出修订 1 和 2 的 WAV，峰值分别为 32768 和 8192；错误端口及自环均返回 `INVALID_GRAPH`，修订 2 可再次导出。
- 47 项测试、契约类型检查与构建通过。锁定及渲染边界等自动测试、试听启动与停止竞态检查和人工听感验收尚未完成。完整结果见 [任务卡](development/tasks/m2-02-graph-wiring.md#2026-11-30--实施与验证记录)。

## 2026-11-30 · M2-03 音频编辑器

- 新增 ANAE 编辑器，可在画布修改频率、添加增益并拖线，经 SDK 保存后试听和导出。公共契约不变；工程保存在页面内存中。
- 浏览器下载的 660 Hz、增益 0.25 样本为 24,000 帧，测得约 660 Hz、峰值 8192。自环被拒绝，取消拖线保留已保存工程；播放、重播、停止和结束状态已检查。
- 19 项实验页测试、9 项 Core 和 SoundGraph 测试与编辑器构建通过。异步启动竞态没有强制延迟复现，人工听感待验收。启动及完整记录见 [M2-03 任务卡](development/tasks/m2-03-first-editable-canvas.md#2026-11-30--实施与验证)。


## 2026-11-30 · M2-03b 自由节点画布

- 编辑器支持重复放置模块、拖动节点、拖线拆线及在卡片上独立调参。连线和参数经 SDK 保存；节点位置保存在页面内存。公共契约保持 0.1.0。
- 渲染器支持从输出回溯单振荡器和多级串联增益，闲置节点不影响输出。浏览器实测 660 Hz 直连与两级 0.5 增益的 WAV 均为 24,000 帧，峰值分别为 32768 和 8192；第二级改为 0.25 后峰值为 4096。
- 19 项实验页测试、10 项 Core、SoundGraph 与新增渲染测试和编辑器构建通过。移动、拆线重接、自环拒绝、越界、闲置节点及旧三角波和激光扫频均做了浏览器操作检查。人工听感待验收，当前目录缺少可用 Git 元数据。[完整记录](development/tasks/m2-03b-modular-node-editing.md#2026-11-30--实施与验证)


## 2026-11-30 · M2-03c 画布平移与滑杆联动

- 已实现右键平移和滑杆的即时数值草稿，公共契约不变。19 项实验页测试、10 项 Core 与渲染测试、1 项画布坐标测试及编辑器构建通过。
- 浏览器已验证节点接线、键盘调整滑杆、手输数值同步及试听。自动操作接口无法执行右键拖拽，画布外松手、平移后操作和鼠标按住滑杆时的显示尚待浏览器验收。[任务卡](development/tasks/m2-03c-canvas-pan-and-live-values.md#2026-11-30--实施与验证记录)记录详情。

## 2026-11-30 · M2-03c 复核与 M2-04 规划

- Tech Leader 复核 M2-03c 交付：代码走读确认右键平移和滑杆数值联动符合任务卡；在本目录复跑 30 项自动测试并重新构建编辑器，全部通过。剩余三项人工验收（右键拖动全程、画布外松手、按住滑杆拖动时数值跟随）等用户在浏览器执行，开发服务运行在 5176 端口。[复核记录](development/tasks/m2-03c-canvas-pan-and-live-values.md#2026-11-30--tech-leader-复核)
- 建立 [M2-04 多路渲染与混音](development/tasks/m2-04-multi-voice-mixing.md)：新增 `anae.mixer` 模块（最初计划 in1–in4 四路输入，后续调整为 1–8 路可增减）和渲染器多路编译，Core 按既有契约补上 `node.remove` 级联删除，公共契约保持 0.1.0。验收动作是两台振荡器经增益接入 Mixer 听到两路声音，断开一路只剩另一路，再删除未连接节点。待 M2-03c 验收通过后开工。
- 工作区状态：仍无 Git 元数据。沙箱写入曾被 Windows 权限挡住，已修复根目录权限（备份与恢复命令保存在 `D:\Intern\ANAE\acl-recovery-sonic-kiln-starter`）。测试在沙箱内复跑通过；构建因既有子目录对沙箱进程只读，改为一次性出沙箱执行完成。

> 重建说明（2026-12-04）：本轮编辑 PROGRESS 时，Windows PowerShell 把 UTF-8 文件按本地代码页读写，导致工作副本损坏。这里以已提交的基线（index blob，93,215 字符）为底，按任务卡、状态页和独立复验产物重建基线之后的记录。逐条命令与产物仍以各任务卡和 `work/` 下的结果文件为准。

## 2026-12-04 · Agent 草稿与 WAV 独立复验（摘要）

- Tech Leader 在构建版 Chrome 复验脚本化来源的生成、试听、应用与一次撤销；四份 WAV 的时长、峰值、RMS 与恢复关系通过。
- 发现两处问题：手工改参后过期草稿仍可导出；任务编号到达前取消后，后端任务仍会完成。分别转 [M4-03b](development/tasks/m4-03b-draft-lifecycle.md) 与 [M4-03c](development/tasks/m4-03c-agent-request-isolation.md)。

## 2026-12-04 · Agent 取消隔离与事件游标复验（摘要）

- [M4-03b](development/tasks/m4-03b-draft-lifecycle.md) 的过期拦截与两种取消通过独立复验；[M4-03c](development/tasks/m4-03c-agent-request-isolation.md) 的并行请求提示覆盖与 [M4-14b](development/tasks/m4-14b-agent-event-cursor.md) 的事件跳号、游标回退被复现并要求返修。
- 当时全套 394 项 TypeScript；真实入口仍缺配置。

## 2026-12-04 · Tech Leader 真实 Qwen 独立复验（摘要）

- 在正常画布发出真实请求：`task-2` 由 `qwen3.8-omni-flash` 在 1713 ms 返回合法增益建议，事件连续且只有一个成功终态。
- 第二个会话复用同一真实任务完成试听、双击应用与一次撤销；实际修订 0→1→2。
- 用 Python 重新解码两组浏览器 WAV：均为 0.5 秒，峰值与 RMS 一致；应用后与草稿、撤销后与原稿逐字节一致。当时 397 项 TypeScript、11 项契约通过。
- 发现本机 Studio 缺少 `task.created` 与 `task.terminal` 日志，转 [M4-01c](development/tasks/m4-01c-local-agent-task-logging.md)。

## 2026-12-04 · 空画布与本机日志独立复验（摘要）

- 独立 Studio 5182 重新生成半秒激光草稿：真实 Qwen `task-1` 返回合法结构、单一终态；本机日志关联一次创建和一次成功终态，耗时 3484 ms；三个替身日志测试复跑通过。
- 从顶部入口可自由输入、试听、导出、应用和撤销，保存重开后手调；草稿阶段正式图保持空白。两组 WAV 独立解码均为 0.5 秒、约 440 Hz，尾段 RMS 约为中段的 99.8%，草稿与应用后逐字节一致。
- 左下角与画布草稿转 [M4-15b](development/tasks/m4-15b-agent-conversation-preview.md)，实际扫频与淡出转 [M4-15c](development/tasks/m4-15c-agent-automation.md)。M4-21 自制脚步与材质夹具、六项离线契约测试通过，真实多模态待评审。当时 401 项 TypeScript、11 项公共契约、契约类型检查和编辑器构建通过。

## 2026-12-04 · 真实 Agent 三项：来源、草稿与 WAV 测量

- M4-01：SDK 模块目录（含 `anae.gain@0.1.0` 的版本、端口与参数区间）、任务级来源（`real`／`scripted`／`mock`）与脱敏日志落地；真实入口缺凭据时退出码 1。
- M4-02／M4-03：正常画布接入共享客户端，请求时记录代次、工程会话、图 ID 与修订；取消、迟到回复、锁定、手工改参、切换工程与双击均有明确结果。
- M4-04：四份实际 WAV（应用前、未应用草稿、应用后、撤销后）的时长、峰值、RMS 与 SHA-256 对照；撤销逐字节恢复。
- 当时 390 项 TypeScript、11 项契约、契约类型检查和编辑器构建通过。

## 2026-12-04 · 草稿生命周期、Agent SDK 与真实 API 补验

- M4-03b：试听、导出、应用统一校验工程 ID、基线修订与草稿代次；渲染完成后再复核；任务编号未返回时取消会在编号到达后立即调用后端取消并显示真实终态。
- M4-14：客户端整理为 `packages/agent-client`，提供 `health`／`createTask`／`snapshot`／`events(after)`／`cancel`／`waitForTerminal` 与 `mergeEvents`；接入文档与 B 复跑样例交付。
- M4-01：真实 Provider 仍缺授权配置；无凭据部分的四份 WAV 链路复跑通过。当时 394 项 TypeScript、11 项契约通过。

## 2026-12-04 · 并行请求隔离、连续游标与真实 API 复查

- M4-03c：每次请求分配独立的界面身份 `agentSerial`；取消 A 后立即生成 B，A 的迟到编号仍会取消自己的后端任务，但不再改写 B 的草稿、提示、来源或忙碌状态。
- M4-14b：`mergeEvents` 只交付从游标开始的连续事件，缺号停在缺口前、暂存后续条目，补齐后按序交付；重复只计数，终态只消费一次。
- M4-01：后端环境仍无 `ANAE_AGENT_*`，真实入口退出码 1；无凭据部分的四份 WAV 复跑通过。当时 396 项 TypeScript、11 项契约通过。

## 2026-12-04 · 真实 Qwen 全链路验收

- 项目负责人在 M4-20 保存了本机 Qwen 配置（`qwen3.8-omni-flash`，已记住）。画布经同源 `/__anae/local-agent` 发出 `task-1`：来源真实模型，服务端 1703 ms，事件 1–5 且只有一个 `agent.succeeded`；建议为 `anae.gain {gain:0.5}` 插在 `osc` 与输出之间。
- 同一草稿试听时修订 0，导出草稿后仍为 0；应用 0→1，一次撤销 1→2。四份 WAV 中应用前／撤销后 SHA-256 为 `411aa5bd…`，草稿／应用后为 `177f11e8…`；峰值 1.000000000→0.500000000，RMS 0.699501599→0.349750762。
- 可控替身覆盖锁定、过期、取消、丢弃、切换与双击。当时 397 项 TypeScript、11 项契约通过；密钥未读取、未打印。

## 2026-12-04 · 本机日志、空画布生成与多模态准备

- M4-01c：共享 `taskTerminalLogLine`，本机入口把 `log` 接到 HTTP 处理器、`onTerminal` 接到任务服务；替身覆盖成功、失败、取消并核对字段脱敏。真实 `task-1`（2623 ms）与 `task-2`（4131 ms）各恰好一条创建、一条终态。
- M4-15：面板新增可编辑指令，空画布模块目录改为全部可用模块，提示词补充空画布建链规则。真实 `task-2` 给出 `anae.sine`（440 Hz）→ `anae.gain {gain:0.5}` → 输出；应用、撤销回空画布、保存重开与手调通过；WAV 0.5 秒但无下扫／淡出，写出自动化工具提案待评审。
- M4-21：两份规格仍是评审草稿，只交付自制夹具（脚步 WAV 33,644 B、混凝土地面 PNG 18,659 B）、6 项离线契约测试与兼容性说明。当时 401 项 TypeScript 通过。

## 2026-12-04 · 左下角对话、包络对照与多轮锁定

- **流程记录。** 按 M4-15b → M4-15c → M4-06 推进。M4-15b 与 M4-06 用 5180／5181 的已保存 Qwen 设置做真实请求；M4-15c 因 Agent 自动化工具仍在评审，只交付离线对照与影响说明。公共 0.2.0 契约未改。
- **M4-15b 左下角对话与草稿。** Agent 入口移到画布左下角固定按钮，打开后是带消息记录的对话面板；助手消息由已校验草稿与正式图的差异生成（新增节点/参数、连线、改参、输出），不展示模型原文。画布叠加虚线草稿节点与连线，并给被改参的正式节点加标记。真实实测：空画布输入激光指令后对话 2 条消息，画布 2 个草稿节点、2 条草稿连线，正式节点 0、修订 1；试听与导出后仍为 0／1；应用后修订 2、节点 2；一次撤销回空画布（修订 3、节点 0）。替身回归：过期拦截、迟到/已知取消、丢弃、切换、并行隔离、锁定与双击均通过。 [任务卡](development/tasks/m4-15b-agent-conversation-preview.md#2026-12-04--左下角对话与画布草稿本轮) · [结果](../work/m4-15b/m4-15b-result.json)
- **M4-15c 包络与激光声。** 用现有 SDK 的 `envelope.set` 做了离线对照：频率 2000→1200→300 Hz 与增益 0.6→0.5→0 可在同一批提交，修订只加一；乱序、越界、不可自动化参数与锁定节点都被拒绝且不改图。工具提案（`set-envelope`，映射到 `envelope.set`）与对 Studio、旧客户端、旧工程、事件的影响写入 impact 说明。规格评审未完成，未改公共工具、未发真实包络请求，包络版激光验收待评审。 [任务卡](development/tasks/m4-15c-agent-automation.md#2026-12-04--离线包络对照与工具影响本轮) · [影响说明](../work/m4-15c/impact.md)
- **M4-06 多轮与锁定。** 应用激光草稿（正弦＋增益），手调增益 0.5→0.45 并锁定起音节点。第 1 轮「尾巴短一点」模型新增 `gain-final`，校验通过，应用/撤销/重做各一次，锁定节点与手调值不变；第 2 轮「再加一点空间感」模型复用已存在的节点 ID，草稿校验返回 `INVALID_GRAPH · nodeId already exists`，正式图不变。多轮机制与锁定保护通过；模型语义编辑质量不足，尾音控制需包络工具。 [任务卡](development/tasks/m4-06-multi-turn-and-locks.md#2026-12-04--多轮编辑锁定与手调本轮) · [结果](../work/m4-06/m4-06-result.json)
- 全套 401 项 TypeScript、11 项 Python 契约、契约类型检查和编辑器构建通过；M4-15c 的 3 项离线测试单独通过。分支 `codex/agent-real-model-validation`，无 `git` 命令，按 LF 归一化比对：37 个已跟踪文件有改动、5 个原 M5 卡在工作区已改名、48 个非 `work/` 新文件。未提交、未推送，他人改动保留。
- 下一项：Tech Leader 复验左下图与多轮链路；自动化工具评审通过后再做包络版激光与真实多模态。

## 2026-12-04 · 任务进度、重连与混响参数修正

- **流程记录。** 按 M4-15c → M4-06b → M4-07 推进。M4-15c 的 Agent 工具仍未评审，本轮维持离线对照与影响说明，未改公共工具；M4-06b 与 M4-07 在 5181 用已保存的 Qwen 设置做了真实请求。公共 0.2.0 契约未改。
- **M4-06b 混响参数与真实复验。** Provider 跟进示例由 `mix` 改为注册表的 `wet`；新增离线测试确认 `wet` 通过、`mix` 被拒。核对请求摘要：只有模块、目录与输出，缺节点 ID、参数、连线与锁定，扩展方案已提交评审（[summary-compat.md](../work/m4-06b/summary-compat.md)），未实施。真机：激光草稿应用后锁定起音、手调增益 0.45；两轮追问都新增静态增益（`gain-lower-2`、`gain-lower-3`），通过校验并可应用/撤销，锁定与手调保留；但模型没有选择混响，WAV 尾段/中段 RMS 0.945 与基线相同，真实混响与尾音效果待验。
- **M4-07 任务事件与恢复。** 新增共享 `reduceProgress`：只消费本任务的连续事件，重复不重复、缺号停在缺口前、终态一次、旧任务事件忽略、运行中的步骤在完成/终态时收尾。左下图显示进度列表，草稿生成时按已校验操作顺序显示「制作计划」与「草稿回放 n/N」；断线保留游标重试，取消后停止并显示 cancelled。脚本化实测：5 步进度、取消收尾、离线 1.3 秒后重连仍为 5 步无重复、取消 A 后生成 B 的进度不串；真实 Qwen 任务同样显示 5 步且无残留 running。
- **M4-15c** 仍等自动化工具评审：3 项离线包络测试通过，真实包络激光保持待验。
- 全套 407 项 TypeScript、11 项 Python 契约、契约类型检查和编辑器构建通过。未提交、未推送。

## 2026-12-04 · 实际输入修正、进度隔离与包络待评审

- **流程记录。** 按 M4-06c → M4-07b → M4-15c 推进。M4-06c 与 M4-07b 在 5181 用已保存的 Qwen 设置做了真实请求；M4-15c 的 Agent 自动化工具仍未评审，本轮只做兼容补测，未改公共工具。公共 0.2.0 契约未改。
- **M4-06c 实际输入。** 修复 `createTask` 传固定常量的问题：现在对话、草稿与 HTTP 请求共用当轮输入。CDP 抓包确认两条输入（「把音量调低」「再加一点空间感，保留现在的音量」）原样进入请求。真机：激光草稿（锯齿波＋LFO＋增益）应用后锁定 `laser-source`、手调增益 0.45；空间感请求字段正确，模型新增 `space-reverb`（anae.reverb），应用后锁定与 0.45 保留；WAV 0.5 秒，应用前峰值 0.4045／中段 RMS 0.2116／尾段 0.0687，加混响后 0.3157／0.1077／0.0347。 [任务卡](development/tasks/m4-06c-send-entered-instruction.md#2026-12-04--实际输入修正与真实验复本轮)
- **M4-07b 进度隔离与回放。** 每次异步返回（事件页、快照、终态补读、取消补读）后复核请求代次、任务 ID、工程会话与游标；过期响应直接停止，不再写共享进度。新增 `replaySteps` 把已校验操作映射为节点、连线、参数高亮，回放逐条推进。延迟 A 的事件页 3 秒、取消 A 后启动 B：B 保持 5 步、来源 task-4，A 的晚到页不改写（sameSteps）。 [任务卡](development/tasks/m4-07b-progress-isolation-canvas-replay.md#2026-12-04--进度隔离与逐条高亮本轮)
- **M4-15c** 仍等自动化工具评审：3 项离线包络测试通过，真实包络激光保持待验；本轮未改公共工具。
- 全套 408 项 TypeScript、11 项 Python 契约、契约类型检查和编辑器构建通过。分支 `codex/agent-real-model-validation`，未提交、未推送。
- 下一项：Tech Leader 复验 M4-06c/M4-07b；包络工具评审通过后再做真实激光包络验收。

## 2026-12-04 · 混响电平保持与四态回放

- **M4-06d 混响电平。** 新增固定短声夹具（330 Hz 锁定正弦 + 0.45 增益包络，带余量）；脚本化替身按“空间感”给出混响 + 参数均衡补偿。三份 1.5 秒 WAV 的有声窗口 RMS 差 0.008 dB，尾段约 −39 dB 可测，峰值 0.52 无削波；应用一次、撤销回两个节点，锁定保持。真实 Qwen 的电平保持仍待验（上一轮真实混响未补偿）。
- **M4-07c 回放与计数。** 计数 0 显示“准备”且无高亮；随后依次高亮草稿节点、草稿连线、输出线。`mergeEvents` 修正同页重复计数：`[1,2,2]` 只交付 1、2，重复数为 1。
- **M4-15c** 工具仍未评审，仅保留离线对照；真实包络激光待验。
- 提交/推送：本机没有 `git` 可执行文件（PATH 与常见安装目录均无），无法执行 `af81298` 之后的提交与推送；已在汇报中如实说明，需宿主提供 git 或代为提交。

## 2026-12-04 · 草稿时长接入与混响电平（部分）

- M4-04b：新增 `planDraftDuration` 并让草稿试听/导出复用正式导出规划；8 项单测通过，持续音草稿与应用后均为 0.5 秒。混响 + 均衡补偿的图被视为持续音，需手动 1.5 秒窗口；自动脚本未完成该窗口的浏览器证据。
- M4-06d：新增第二个不同频谱的短声夹具；本轮未跑真实 Qwen，真实“混响并保持原音量”仍待验，M4-06e 保留上次失败记录。
- 本轮没有提交或推送（本机无 git；按要求由 Tech Leader 提交）。
