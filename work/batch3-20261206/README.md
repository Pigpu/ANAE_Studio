# ANAE 第三批交付包 · M2-R-14 公共子图 SDK、M2-R-14a v4 旧定义兼容、M2-R-10 Studio 普通画布

2026-12-06 · Programmer 交付（含第三批复验返修 14b／14c／10a）· GitHub 分支 `soundgraph` · 基线提交 `faf624b9d0ac444f3c67ce5439b4658a795643cd` · 工作副本 `work/anae-batch3-20261206`

## 0. 背景与开工核对

- GitHub 上 `soundgraph` 最新引用为 `faf624b9d0ac444f3c67ce5439b4658a795643cd`，包含第二批验收提交、13e 修复、Developer A 第二批契约批准和 `docs/development/m2-r-second-batch-closeout-review.md`。
- 从该提交克隆独立副本，分支 `soundgraph`，工作树初始干净；origin 指向 `https://github.com/cks-aoba/ANAE_Studio.git`。本机无 git 可执行文件（dulwich 读 refs/status），本批**未提交、未推送**，由 Tech Leader 复验后统一提交。
- 开工基线自测：Node 622/622、Python 契约 11/11、`vue-tsc --noEmit` 0；证据见 `git-state/baseline.json`。
- 其他工作区与并行改动保留；本批写入仅在本副本。

## 1. 三张交付卡结果

| 卡 | 实现 | 证据 | 读数 |
| --- | --- | --- | --- |
| M2-R-14 公共子图 SDK 与能力目录 | `packages/sdk` 加性公共入口：定义封装/编辑/复制/显式版本升级、`SubgraphWorkspace` 图+定义原子事务（修订/幂等/草稿预检/一步撤销）、v4 公共读写与素材解析、统一模块目录、分层只读查询与展开来源、公共 plan 渲染/试听注入、PCM16 WAV 解码；独立消费者只 import `packages/*`。 | `proposals/m2-r-14-public-subgraph-sdk.md`；`evidence/m2r14/{README.md,wav-analysis.json,wav/,event-traces.json}`；`examples/subgraph-sdk/` | Chrome 158 离线 48 kHz：21/21 WAV、180/180 分析检查通过；B/D/E/F/G 封装与平铺 sha 相同；H 两实例峰值比 2.000；I 分路相加最大 1 LSB；combined 覆盖音频/控制/事件/嵌套/内部采样；事件轨迹两条 gate 均调度在 0.05 s；事务（升级/冲突/重放/撤销/锁/原子回滚/草稿预检）测试通过；专项 30/30 |
| M2-R-14a v4 旧定义形状兼容 | 公共 `parseV4Project` 接受已批准的 0.1.0/0.2.0/0.3.0 定义形状（0.1.0 顶层 `output`、端点 `targets`、已批准可选字段），归一为统一文档；写出以归一形状为规范；新增 `normalizeDocumentDefinition(s)`。 | `evidence/m2r14/compat/{compat-matrix.json,wav-analysis.json,render-input.json,wav/}` | 8/8 真实夹具：公共读 ok、读→写→读 definitions/graph/assets/layout/names/bindings 全等、现有 app reader 接受且展开图逐字段相同；Chrome formal v4-pilot 原文/往返 sha `62377316…` 相同、m2r10 plan-mix `1f30d35d…` 相同（28800 帧）；21 份 M2-R-14 WAV 重跑后 sha 与修复前一致 |
| M2-R-10 Studio 普通画布使用子图 | `subgraph-adapter.ts` 唯一公共 SDK 接线点，`SubgraphPanel.vue` 定义/实例面板与内部编辑；常显封装/导入/导出、定义与实例查看、进出内部编辑、端口与内部映射、公开参数、嵌套/递归拒绝、内部采样、三类信号接线、试听、v4 统一另存、v3 迁移/有损拒绝、图+目录撤销、失败保留；历史采样失声回归与双版本面板修复。 | `evidence/m2r10/{README.md,ui-session.json,wav/,screens/,downloads/,saved/,offline-render/,failure-*.json}`；`brief/canvas-m2r10-plan.md` | 真实浏览器点击探针 82/82 检查通过（P0–P13 + 旧格式）；21 份页面 WAV；历史缺陷导入前后/撤销后 WAV 逐字节一致 `8c7c4dc9…4cacb6`；P10 v4 另存→干净重开同 sha `a7e93272…`；离线 formal 渲染与页面渲染逐字节一致；采样播放器 0.1.0/0.2.0 面板可区分并按版本放置 |

## 2. 实际读数（本机 2026-12-06）

```text
node --test --test-isolation=none <全部测试文件>        # tests 678 / pass 678 / fail 0
python -m unittest discover -s tests/contracts -p "test_*.py"   # Ran 11 tests, OK
node node_modules/typescript/bin/tsc --noEmit --project packages/contracts/tsconfig.json   # 0
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit        # 0
npm run build:editor                                     # 0（仅既有 chunk 体积提示）
```

- M2-R-14：`examples/subgraph-sdk/build.ts` 0；Chrome 21/21 渲染、分析 180/180；M2-R-14 专项 30/30。
- M2-R-14a：兼容矩阵 8/8、`allOk:true`；Chrome formal 对照 2 对、sha 相同。
- M2-R-10：点击探针 82/82；页面 WAV 21 份；离线 formal 渲染与页面渲染逐字节一致。
- 首批 21 组 WAV 对照（07 批 11 + 08 批 10）：两份分析报告 `allPassed:true`，差异样本 0；48 个渲染请求 / 45 份 WAV，3 个预期拒绝（必选音频缺线、必选控制缺线、全部空接混音器），渲染命令退出 1 属预期。
- 第二批回归全部 `allPassed`：M1-06（8 WAV、12 事件检查）、M2-R-11（8 WAV）、12a 深度 12 项、13a 两次冷会话（各 8 WAV、旧读取器矩阵 exit 0）、13b 两次冷会话（20 WAV、事件轨迹 27/27、WAV 19/19）、13c 单声道/立体声 + UI 9/9、13d 四组 WAV + UI 13/13 + TL 探针、13e 原探针/两素材变体 + 13c/13d 回归。
- 说明：第二批 13a/13b 的部分确定性输入 WAV 不随仓库提交；回归前用 `build-m2r13-cases.mts` 重建 13a 素材、再 `build-m2r13b-cases.mts` 重建 13b 输入，然后按原顺序渲染/分析即可通过（13b 分析依赖 13a 的 `render/run1|run2/results.json`）。

## 3. 公共契约与格式变化（候选，待 Developer A 评审）

- **M2-R-14 新公共入口**（全部加性，旧 `createGraphQuery`/`createPreviewEngine`/`listModuleCatalog` 语义不变）：`wrapSelection`、`createSubgraphWorkspace`/文档操作与编辑、`copySubgraphDefinition`/`editSubgraphDefinition`/`planDefinitionUpgrade`、`parseV4Project`/`serializeV4Project`/`resolveV4ProjectAssets`/`resolveV4ProjectSamples`、`listUnifiedModuleCatalog`、`createSubgraphQuery`、`prepareSubgraphDocumentExecution`/`renderSubgraphDocument`、`decodePcm16Wav`。类型集中在 `packages/sdk/src/subgraph-types.ts`（未进 `packages/contracts`，见提案问题 1）。
- **M2-R-14a 归一规则**：v4 内嵌定义按已批准形状读取；0.1.0 定义归一为语义等价的 0.2.0 端口视图（`output`→`outputs[0].source`），0.2.0 原样，0.3.0 保留 schemaVersion 与 `samples[]`；写出为归一形状（旧定义字节会变、语义等价）；未知字段仍严格拒绝。
- **M2-R-10 画布规则**：普通画布只经 `subgraph-adapter.ts` 使用公共 SDK；内部编辑默认“同 id 新版本 + 显式升级选中实例”，不静默改变已有实例；图与目录在同一历史条目撤销；带定义/素材的工程统一写 v4，v1/v2 旧保存路径保留，v3 打开迁移为内存 v4；有损 v3 拒绝。
- 契约候选章节已追加到 `docs/contracts/{soundgraph,core-sdk,plugin-sdk}.md`；Developer A 评审问题见 M2-R-14 提案 §8/§10（类型归属、文档修订语义、0.1.0 写出归一、严格未知字段、旧格式边界、素材解析形状、渲染入口、统一目录状态、升级/删除顺序、错误码、冻结策略、混响种子等）。

## 4. 复跑命令

```text
# 全量回归
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/typescript/bin/tsc --noEmit --project packages/contracts/tsconfig.json
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor

# M2-R-14 独立消费者 + 证据
node examples/subgraph-sdk/build.ts
node work/batch3-20261206/tools/build-m2r14-evidence.mts
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14/render-input.json
node work/batch3-20261206/tools/analyze-m2r14.mts
node --test --test-isolation=none tests/anae-editor/public-subgraph-sdk.test.ts

# M2-R-14a 兼容矩阵
node work/batch3-20261206/tools/m2r14a-compat.mts
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14/compat/render-input.json
node work/batch3-20261206/tools/analyze-m2r14a.mts

# M2-R-10 普通画布点击证据（自启 vite 5193 + 隔离 Chrome 9356）
node work/batch3-20261206/tools/probe-m2r10-canvas.mjs
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r10/render-input.json

# 首批 21 组 WAV
node work/m2-r-07-09/tools/build-07-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json
node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-07-09/tools/build-08-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r08-render.json
node work/m2-r-07-09/tools/analyze-08.mts

# 第二批回归（按序；13a 输入 WAV 需先生成）
node work/batch2-20261206/tools/build-m1-06-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m1-06/render-input.json && node work/batch2-20261206/tools/analyze-m1-06.mts && node work/batch2-20261206/tools/probe-m1-06-events.mts
node work/batch2-20261206/tools/build-m2r11-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r11/render-input.json && node work/batch2-20261206/tools/analyze-m2r11.mts
node work/batch2-20261206/tools/tl-probe-depth-order.mjs && node work/batch2-20261206/tools/probe-m2r12a-depth.mjs && node work/batch2-20261206/tools/build-m2r12-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json && node work/batch2-20261206/tools/analyze-m2r12.mts
node work/batch2-20261206/tools/build-m2r13-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input.json && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input-run2.json && node work/batch2-20261206/tools/analyze-m2r13.mts && node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
node work/batch2-20261206/tools/build-m2r13b-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input.json && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input-run2.json && node work/batch2-20261206/tools/analyze-m2r13b.mts
node work/batch2-20261206/tools/build-m2r13c-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input.json && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input-stereo.json && node work/batch2-20261206/tools/analyze-m2r13c.mts && node work/batch2-20261206/tools/probe-m2r13c-session.mjs
node work/batch2-20261206/tools/build-m2r13d-cases.mts && node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json && node work/batch2-20261206/tools/analyze-m2r13d.mts && node work/batch2-20261206/tools/probe-m2r13d-session.mjs && node work/batch2-20261206/tools/tl-probe-embedded-alias.mjs
node work/batch2-20261206/tools/tl-probe-alias-overlap.mjs && node work/batch2-20261206/tools/probe-m2r13e.mjs
node work/m2-r-09/scripts/enumerate-registry.mjs && node work/m2-r-09/scripts/check-measured-cases.mjs
```

包含预期拒绝的渲染批次退出码 1，判定以 `results.json` 逐样本诊断、实际 WAV 和 `analyze-*.mts` 的 `allPassed` 为准。Chrome 需完全访问 shell（5193/9356 端口）；中文文档用 UTF-8 工具写。

## 5. 最小正反例与失败样例

| 场景 | 结果 |
| --- | --- |
| 公共 v4 读旧定义（0.1.0 顶层 `output`、端点 `targets`） | 修复前 `INVALID_SCHEMA`；修复后 8 个真实夹具全部通过，写出归一形状，现有 app reader 接受且展开图逐字段相同 |
| 公共 v4 读未知字段/0.2.0+samples | 明确 `INVALID_SCHEMA`，不静默丢字段（13a 反例保持） |
| 公共 SDK 越界修改（过期修订、重复 editId 不同内容、非法批次、锁、删除被引用定义） | `REVISION_CONFLICT`/`INVALID_GRAPH`/`LOCKED_SCOPE` 定位诊断；原子回滚、草稿预检不提交、一步撤销可恢复 |
| 普通画布导入子图后宿主采样（历史缺陷） | 导入前/后/撤销后 WAV 逐字节一致 `8c7c4dc9…`；两参重建负例报 `Sample 1 is missing from this session` |
| 普通画布失败样例 P11 | 坏定义 `INVALID_SCHEMA` 定位、重复定义 `INVALID_GRAPH`、锁定节点 `LOCKED_SCOPE`、删除被引用定义点名实例；目录/图保持不变（`failure-p11-*.json`） |
| 有损 v3 / 坏 v4 / 缺素材 | 有损 v3 拒绝且当前工程保留；坏字段定位；真正缺素材冷/热诊断一致（13c/13e 证据保持） |
| 首批预期拒绝 | 必选音频缺线、必选控制缺线、全部空接混音器，3 个按预期拒绝，其余 45 份 WAV 正常 |
| 渲染批次退出 1 | 仅因包含预期拒绝样本；分析脚本 allPassed 且差异样本 0 才是判定依据 |

## 6. 未覆盖与待确认

- **M2-R-14**：实时试听点击/释放、立体声、MP3 等非 PCM16 WAV 解码（宿主注入 `options.decode`）、封装内混响逐字节一致（IR 种子依赖展开节点 ID，属渲染器改动）、内建模块定义在 SDK 中有只读镜像（应用注册表仍是实际来源）、类型未进 `packages/contracts`。Developer A 评审问题见提案 §8/§10。
- **M2-R-14a**：公共写出会把 0.1.0 定义归一为语义等价的 0.2.0（字节会变）；严格未知字段策略对“未来新增字段”前向不兼容；0.1.0 定义不支持原地结构编辑。
- **M2-R-10**：定义内部布局不写 v4（格式无字段，重开回退确定性网格）；定义编辑权限/锁未接；内部编辑撤销不并入主图历史；headless 试听以按钮状态+离线渲染替代，未做可听实时试听；0.2.0 采样播放器事件徽标仍显示端口 id；界面视觉定稿留 M5；探针 v3 迁移另存只断言 `fileVersion=4` 与定义数，完整旧读取器矩阵沿用第二批固定证据。
- 本批未提交未推送；提交与推送由 Tech Leader 负责。正式 M2-R-06 由 Tech Leader 从干净副本执行。

## 7. 文件级清单

完整清单（修改的已跟踪文件、新增文件、docs 修改、证据目录）见 `git-state/batch3-changes.json`，基线信息见 `git-state/baseline.json`。按类别：

- **源码**：`packages/sdk/src/{index.ts,subgraph-types.ts,subgraph-authoring.ts,subgraph-document.ts,subgraph-workspace.ts,subgraph-query.ts,module-discovery.ts,project-v4.ts,wav-decode.ts,builtin-modules.ts}`；`apps/anae-editor/src/{App.vue,engine.ts,module-palette.ts,history.ts,style.css,subgraph-adapter.ts,SubgraphPanel.vue,subgraph-workspace.ts}`。
- **测试**：`tests/anae-editor/{public-subgraph-sdk.test.ts,subgraph-adapter.test.ts,subgraph-import-regression.test.ts,subgraph-workspace.test.ts,module-palette.test.ts}`。
- **消费者/证据/工具**：`examples/subgraph-sdk/{build.ts,fake-context.ts,README.md,out/}`；`work/batch3-20261206/{README.md,baseline 清单,proposals,evidence/m2r14,evidence/m2r10,brief,tools,git-state}`。
- **文档**：`docs/development/tasks/plan/m2-r-soundgraph.md`、`docs/development/tasks/README.md`、`docs/contracts/{core-sdk,plugin-sdk,soundgraph}.md`、`docs/STATUS.md`、`docs/PROGRESS.md`。
- **未改动**：SoundGraph 0.2.0/工程 v4 持久化格式版本、v1/v2/v3 旧读取器行为；`packages/contracts` 与 `packages/soundgraph` 本批未改（14a 复用其归一语义）；其他工作区与已提交历史保留。

## 8. Tech Leader 复验建议

1. 在 `faf624b9d0ac444f3c67ce5439b4658a795643cd` 的干净副本上应用本批文件（清单见 `git-state/batch3-changes.json`），保留 Programmer 副本。
2. 跑 §4 全量回归：Node 695/695、Python 11/11、契约 TS 0、`vue-tsc` 0、build 0；三张返修卡证据见 §9。
3. 复跑 M2-R-14：消费者 build、`render-input.json` 21 WAV、`wav-analysis.json` 180/180；14a 兼容矩阵 8/8 与 Chrome formal 对照。
4. 复跑 M2-R-10：点击探针 82/82，核对历史失声三步 WAV 同 sha、P10 v4 另存/干净重开同 sha、离线 formal 与页面 WAV 逐字节一致。
5. 复跑首批 21 组与第二批全部回归（§4 命令；注意 13a/13b 输入 WAV 先生成）。
6. 三张返修卡按 §9.5 顺序复验；TL 布局探针 `preserved:false` 与原始契约探针的旧假设按 §9.2 说明判读。
7. Developer A 完成第三批（含返修）公共契约评审（M2-R-14 提案 §8/§10/§11/§12、14b/14c/10a 各自提案、画布集成规则）后，由 Tech Leader 提交并推送 `soundgraph`；随后 Tech Leader 在干净副本执行 M2-R-06，通过后恢复 M3。

## 9. 第三批复验返修（M2-R-14b／14c／10a，2026-12-06）

Tech Leader 第三批独立复验记录 `docs/development/m2-r-third-batch-review.md` 发现三项返修；三卡候选修复、证据与文档已完成，未提交未推送。开工核对 GitHub `soundgraph` 与本地基线均为 `faf624b9d0ac444f3c67ce5439b4658a795643cd`，保留原有未提交改动。

### 9.1 结果与读数

| 卡 | 修复 | 证据 | 实际读数 |
| --- | --- | --- | --- |
| M2-R-14b 嵌套版本保护与撤销后的重放 | `definition.edit`/`definition.put` 的结构保护改为主图可达定义闭包（直接 + 嵌套递归）；展示元数据仍可原地改；显式新版本 + `call.upgrade` 可用；撤销后 graph/definition 修订单调推进并作废被撤销 editId/commandId，旧定义/旧修订/旧图命令都不能重新写入 | `evidence/m2r14b/{README.md,result.json,tl-contract-probes-after.json}`；`tools/probe-m2r14b.mjs`；`tests/anae-editor/subgraph-version-guards.test.ts`；提案 `proposals/m2-r-14b-nested-version-guards.md` | 直接/嵌套 × edit/put 四组全部 `LOCKED_SCOPE`、前后 220 Hz、修订不变；显式升级成功（outer@0.2.0、440 Hz）；撤销后 graph 0→1、definition 1→2，旧 editId `INVALID_GRAPH`、旧修订 `REVISION_CONFLICT`、新修订编辑成功；图命令提交/重放/撤销/旧命令拒绝/新命令成功；同批非法 graph.apply 整体回滚；专项 4/4 |
| M2-R-14c v4 普通另存保留旧定义格式 | 公共读取仍归一；原始定义形状存 in-memory provenance `definitionFormats`（不落盘、workspace 透传）；默认写出保留未迁移定义原 schemaVersion/形状，显式 `migrateDocumentDefinitions()` 才归一 | `evidence/m2r14c/{README.md,preserve-matrix.json,wav-analysis.json,inputs/,wav/}`；`tools/m2r14c-preserve.mts`、`analyze-m2r14c.mts`；提案 `proposals/m2-r-14c-preserve-v4-formats.md` | 固定旧读者矩阵 12/12 `allOk`；0.1.0 扫描原文与默认另存均被 published `50cc31d7`、previous `2a0de26` 接受（修复前 published 拒绝另存）；0.2/0.3/mixed/13e/13c/13d schemaVersion、展开图、素材/采样槽/handle、源文件 sha 保持；Chrome formal 8/8 对 WAV 逐字节相同（`62377316…`、`1f30d35d…`、`f54f2227…`、`f5094dcb…`、`ecfcd5f9…`、13e `2b1e56ca…`、13c `9c74929a…`），`wav-analysis allPassed` |
| M2-R-10a 子图内部布局 v4 往返 | SDK 新增可选 `definitionLayouts` v4 字段（严格校验、仅非空写出、无字段文件不新增、其它未知字段仍拒）；画布 `definition-layouts.ts` 按版本保存/恢复内部节点坐标，退出保存写新版本 key、旧版本不变、主图 layout 不变 | `evidence/m2r10a/{README.md,layout-session.json,tl-before.json,tl-after.json,definition-layouts.json,saved/,screens/}`；`tools/tl-probe-m2r10-layout.mjs`、`probe-m2r10a-layout.mjs`；提案 `proposals/m2-r-10a-definition-layouts.md` | TL 布局探针修复后 82/82、退出码 0：v4 出现 `definitionLayouts`，当前版本 0.1.3 干净重开 (341,147)，旧版本 0.1.0 保持 (220,60)；补充探针 12/12（多版本隔离、再拖到 (399,181) 写 0.1.4、主图 DOM 坐标不变、拖动/保存前后 WAV 同 SHA、干净重开新版/旧版/主图正确）；旧读者接受含字段文件但自身另存丢弃该字段（additive 边界） |

### 9.2 返修复跑命令

```powershell
# M2-R-14b（TL 原始探针用于复现；修复后验收用适配探针）
node work/batch3-20261206/tools/tl-third-batch-contract-probes.mjs         # 原始，复现缺陷/读取 guard 与 v4 兼容
node work/batch3-20261206/tools/tl-third-batch-contract-probes-after.mjs   # 修复后验收：11/11 检查
node work/batch3-20261206/tools/probe-m2r14b.mjs
node --test --test-isolation=none tests/anae-editor/subgraph-version-guards.test.ts

# M2-R-14c（先生成固定旧读者 .patched）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
node work/batch3-20261206/tools/m2r14c-preserve.mts
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14c/render-input.json
node work/batch3-20261206/tools/analyze-m2r14c.mts
node --test --test-isolation=none tests/anae-editor/public-subgraph-sdk.test.ts

# M2-R-10a（Chrome/Vite 需完全访问 shell）
node work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs
node work/batch3-20261206/tools/probe-m2r10a-layout.mjs
node work/batch3-20261206/tools/m2r10a-definition-layouts.mts

# 全量回归（Node/Python/契约 TS/vue-tsc/build + 首批/第二批）
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/typescript/bin/tsc --noEmit --project packages/contracts/tsconfig.json
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor
# 首批 21 组与第二批命令沿用 §4（13a/13b 输入 WAV 先由确定性 builder 生成）
```

说明：TL 原始布局探针的 `preserved` 字段比较“移动坐标 vs 重新进入旧版本 0.1.0 的坐标”；按多版本隔离语义，修复后旧版本保持 (220,60)、当前版本 0.1.3 为 (341,147)，因此 `preserved:false` 是预期，正确验收读数是 `reopenedNewVersion`。TL 原始契约探针在“撤销后再次提交旧请求/二次撤销”处设计为暴露缺陷，修复后按新语义使用 `tl-third-batch-contract-probes-after.mjs`（同一 fixtures/入口，11/11 通过）。

### 9.3 新增/修改文件（本返修）

- **源码**：`packages/sdk/src/{subgraph-workspace.ts,project-v4.ts,subgraph-types.ts,subgraph-authoring.ts}`；`apps/anae-editor/src/{App.vue,subgraph-adapter.ts,definition-layouts.ts}`。
- **测试**：`tests/anae-editor/{subgraph-version-guards.test.ts,definition-layouts.test.ts,public-subgraph-sdk.test.ts,subgraph-adapter.test.ts}`。
- **工具/证据/提案**：`work/batch3-20261206/tools/{probe-m2r14b.mjs,tl-third-batch-contract-probes-after.mjs,m2r14c-preserve.mts,analyze-m2r14c.mts,probe-m2r10a-layout.mjs,m2r10a-definition-layouts.mts,tl-probe-m2r10-layout.mjs}`；`evidence/{m2r14b,m2r14c,m2r10a,tl}`；`proposals/{m2-r-14b-nested-version-guards.md,m2-r-14c-preserve-v4-formats.md,m2-r-10a-definition-layouts.md}`。
- **文档**：任务卡/索引 14b/14c/10a 行与结果、`docs/contracts/{core-sdk,soundgraph}.md` 候选章节、`docs/STATUS.md`、`docs/PROGRESS.md`、本 README、`git-state/batch3-changes.json`。

### 9.4 未覆盖与待确认

- 14b：多步撤销/重做、同批删除父/子定义的完整事务矩阵未做；修订单调推进与撤销后 id 作废的错误码/契约待 Developer A。
- 14c：显式迁移触发/提示、`definitionFormats` provenance 公共形态待 A；0.1.0 端口文本编辑需新版本；旧读者对 0.2.0/0.3.0 的拒绝是既有历史边界。
- 10a：旧读者接受含 `definitionLayouts` 文件但自身另存会丢弃布局；内部布局不进主图撤销历史；新字段冻结与 fileVersion 策略待 A。
- 既有 14/10 未覆盖项保持：实时可听试听/释放、SDK 立体声与非 PCM16 解码、封装内混响逐字节一致、定义权限/锁、界面视觉定稿随 M5。

### 9.5 Tech Leader 复验补充

1. 先跑 §9.2 三卡命令，确认 `evidence/{m2r14b,m2r14c,m2r10a}` 的 `allPassed`/`allOk`/固定读者矩阵与预期读数一致；再跑 §4 项目全量、首批 21 组与第二批回归。
2. 重点复验：Outer→Inner 同版 edit/put 均拒绝且状态不变；撤销后旧 editId/旧修订/旧图命令不能再写入；默认另存 0.1.0 工程后 published `50cc31d7` 与 previous `2a0de26` 均可打开且展开图/WAV 等价；画布内部拖动→退出→另存→干净重开同版本坐标一致、旧版本/主图坐标不变。
3. 通过后由 Developer A 完成第三批（含返修）契约评审，Tech Leader 统一提交并推送 `soundgraph`；随后在干净副本执行 M2-R-06，正式通过后恢复 M3。
