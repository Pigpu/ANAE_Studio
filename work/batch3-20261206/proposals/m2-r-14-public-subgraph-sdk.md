# M2-R-14 公共子图 SDK 与能力目录 · 候选提案

2026-12-06 · Programmer 候选实现，待 Developer A 评审、Tech Leader 复验（未提交、未推送）。

- 任务：`task-19` / M2-R-14
- 工作区：`work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b9d0ac444f3c67ce5439b4658a795643cd`；本机无 git 可执行文件）
- 证据：`work/batch3-20261206/evidence/m2r14/README.md`
- 独立消费者：`examples/subgraph-sdk/`
- 测试：`tests/anae-editor/public-subgraph-sdk.test.ts`（35 项，只 import `packages/*` 公共入口；含 14a/14c/10a 兼容回归）
- 未修改 `apps/anae-editor`；未改 `packages/contracts` 既有类型、`packages/plugin-sdk`、Schema JSON、任务卡与 STATUS/PROGRESS

## 1. 目标与边界

M2-R-14 把此前散在 `packages/soundgraph`（定义/展开/校验）与 `apps/anae-editor`（v4 工程、封装、素材解析）的
子图能力收敛成**公共 SDK**：外部消费者只 import `packages/*` 即可创建/封装/编辑定义与实例、管理端口与内部映射、
公开参数与自动化、精确版本与依赖、接线、校验、试听/离线渲染、v4 工程导入导出，并从同一目录发现内建、插件与子图条目。

边界：

- 不搬 `apps/anae-editor` 的工程读写；v4 公共读写是在 `packages/sdk` 内独立实现（严格子集 + 明确诊断），
  用现有 Chrome WAV 装置的 `formal` 模式（走编辑器批准的 v4 读取器）反向验证产出的文件可被现有读取器接受。
- 旧 v1/v2 读取与 v3 试用迁移仍归 **M2-R-10 宿主**；公共 v4 读取器遇到它们返回明确的
  `UNSUPPORTED_CAPABILITY` 边界诊断，不静默读、不丢字段。
- 渲染/试听复用 `packages/renderer-webaudio` 的公共 `plan` 入口；SDK 只接收结构化 renderer（不新增对渲染包的依赖）。
- 内建模块定义是应用注册表的只读镜像（见 §8 评审问题），本卡不迁移应用注册表。

## 2. 契约变化（全部加性）

`packages/contracts` 未改：新类型放在 `packages/sdk/src/subgraph-types.ts`，因为类型引用 `SubgraphDefinition`
（来自 `packages/soundgraph`），而 soundgraph 依赖 contracts，反向放会形成循环。`packages/contracts` 的
`ContractError` 复用现有错误码（含可选 `path`），未新增错误码。

| 层 | 新增公共入口 | 文件 |
| --- | --- | --- |
| 定义/实例作者 | `wrapSelection`、`editSubgraphDefinition`、`copySubgraphDefinition`、`planDefinitionUpgrade`、`subgraphCallNode`、`derivePublicParameters`、`definitionCallModules`/`modulesWithDefinitions` | `packages/sdk/src/subgraph-authoring.ts` |
| 文档/执行 | `validateSubgraphDocument`、`subgraphDocumentDiagnostics`、`definitionCycleDiagnostics`、`definitionCatalogFacts`、`definitionDependencyClosure`、`expandSubgraphDocument`、`prepareSubgraphDocumentExecution`、`renderSubgraphDocument`、`startSubgraphDocumentPreview`、`bindDocumentSamples`、`documentSampleHandles` | `packages/sdk/src/subgraph-document.ts` |
| v4 工程 | `serializeV4Project`、`parseV4Project`、`detectProjectFile`、`normalizeDocumentDefinition(s)`、`v4ProjectToDocument`、`documentToV4Project`、`projectSampleClosure`、`resolveV4ProjectAssets`、`resolveV4ProjectSamples`、`contentIdentityOf` | `packages/sdk/src/project-v4.ts`、`packages/sdk/src/wav-decode.ts` |
| 统一目录 | `listUnifiedModuleCatalog`、`findUnifiedModuleEntry`，内建镜像 `builtinModuleDefinitions`、`bundledPluginManifests` | `packages/sdk/src/module-discovery.ts`、`packages/sdk/src/builtin-modules.ts` |
| 图查询 | `createSubgraphQuery`、`catalogDefinitionFacts`、`catalogDependencyClosure` | `packages/sdk/src/subgraph-query.ts` |
| 事务 | `createSubgraphWorkspace`、`createSubgraphWorkspaceFromProject` | `packages/sdk/src/subgraph-workspace.ts` |

既有入口（`createGraphQuery`、`listModuleCatalog`、`createPreviewEngine`、`expandSubgraphs*` 等）语义不变。

## 3. API 草案

### 3.1 文档模型

`SubgraphDocument = { graph, subgraphDefinitions, assets?, layout?, nodeNames?, sampleBindings? }` 是公共作者文档；
`V4Project` 是批准包装 `{ format: "anae-project", fileVersion: 4, graph, layout, nodeNames, sampleBindings, assets, subgraphDefinitions }`。
`ProjectDiagnostic = { code, message, path? }` 定位到字段；`Result` 保持契约既有形状。

### 3.2 封装（wrapSelection）

从图 + 选区生成精确版本定义，并把选区改写为一次 call（可关闭）：

- 外部→选区的每条来源端点生成一个输入端口（`targets` = 它实际喂到的内部输入；一个输入可扇出多个内部目标，沿用 M2-R-07a 规则）；
- 选区→外部（或宿主 output）的每条内部输出端点生成一个输出端口（`source` 唯一）；
- audio 输入默认 required，control/event 默认 optional；端口 id 由端点稳定派生，`displayName` 只是元数据；
- 跨声层、锁定节点、含 `anae.sample-player` 但未给内容标识、timeline 指向被选节点等返回带 `path` 的拒绝；
- 返回 `{ definition, hostGraph, callNodeId, operations }`；`operations` 是普通 `graph.apply` 批次（Core 规则可独立验证），
  本卡测试用工作区提交该批次并断言与 `hostGraph` 一致（除 revision）。
- 公开参数：调用方显式给出，或按“前两个 automatable 数值参数”派生（沿用旧封装可读性）。

### 3.3 定义编辑与版本升级

- `editSubgraphDefinition(definition, edits, modules?, catalog?)`：`description`、端口 `displayName/description/required`、
  输入 `targets`、输出 `source`、端口增删、公开参数增删改、定义内采样槽增删；每次编辑后走 soundgraph 定义校验并带定位。
- **版本语义（本卡核心决定）**：只要某个 `id@version` 仍被 call 使用，原地编辑只允许 presentation 元数据
  （description、端口 displayName/description）；结构变更返回 `LOCKED_SCOPE`，要求新版本。
  这样“升级定义”永远不会静默改变已有实例。未使用的版本可原地改。
- `planDefinitionUpgrade(graph, definitions, modules, toDefinition, options?)` 回答“升级影响谁”：
  `{ from, to, affectedCallNodeIds, breaking[], warnings[], operations[] }`。端口删除/类型变更、公开参数消失、
  新值越界、实例锁定列为 breaking（带 path），并给 `operations`（`connection.remove`/`timeline.remove`/`node.remove`/
  `node.add`/`connection.add`/`timeline.add`/`output.set`）——只有显式提交才会改变实例。
- `copySubgraphDefinition` 产生新身份；同一身份复制被拒绝。
- 工作区 `call.upgrade` 操作把升级纳入同一原子文档提交；`upgradeCallOperations` 会恢复宿主 output 与 timeline。

### 3.4 工作区事务（SubgraphWorkspace）

- 状态：graph（Core revision）+ exact 定义目录 + v4 assets + 编辑器 metadata + `definitionRevision`（独立 CAS 计数）。
- `SubgraphDocumentEdit = { editId, expectedGraphRevision, expectedDefinitionRevision, operations[] }`，
  操作：`graph.apply`（最多一条）、`definition.put/remove/edit`、`call.upgrade`、`asset.put/remove`、`metadata.set`。
- 提交流程：先按声明顺序暂存 catalog/asset/metadata 变更 → 用**暂存后的模块表**执行唯一一条 Core `graph.apply`
  （Core 的修订、锁、幂等、原子性规则照旧）→ 对“图 + 定义 + 元数据”整体校验 → 全部通过才发布；
  失败时 graph/definitions/assets/metadata/修订全部不变（测试覆盖）。
- `editId` 重放：同签名返回上次提交结果（`replayed: true`），不同内容返回 `INVALID_GRAPH`；`applyGraph` 的 commandId
  重放同样支持。`preflight` 只返回暂存结果不发布。`snapshot()`/`undo()` 提供一步撤销（撤销清空重放表）。
- 已知顺序限制：同一次编辑里“删除定义 + 删除/升级使用它的 call”目前不允许（删除定义先检查当前图使用），
  需要两步提交；见 §8 Q9。

### 3.5 v4 工程导入导出

- `serializeV4Project(document, modules?)`：严格写批准 v4；要求定义内 `samples[]` 的内容素材出现在 `assets`
  （否则“保存会丢声音”直接拒绝），metadata 引用必须解析；输出字段顺序稳定、内容确定性。
- `parseV4Project(text, modules?)`：
  - 先按顶层/定义/端口/参数/节点/连线/素材/绑定白名单检查未知字段——**未知字段直接拒绝并给 path**，
    避免旧读取器静默丢字段；文件版本边界：v4 读，v1/v2（`fileVersion: 1|2`）与 v3 试用格式返回
    `UNSUPPORTED_CAPABILITY`，消息注明由 M2-R-10 宿主读取/迁移；未知 `fileVersion` 拒绝。
  - 再按精确版本校验定义（有 modules 时校验内部端口）、图、metadata 交叉引用；内部采样素材缺失是**定位警告**，
    不阻止读，保持“文件可打开、缺素材在执行准备定位”的批准规则。
- 素材解析：`resolveV4ProjectAssets` 解码内嵌 PCM16 WAV（其他容器由宿主通过 `options.decode` 注入），
  按内容身份分配 handle；`resolveV4ProjectSamples` 复用 13d/13e 规则：只从本文件已核对素材解析，
  查找顺序“本文件声明别名 → 内容标识”，选中的素材按内容身份登记，槽与 binding 归一为内容 ID，返回
  `{ nodes(含 sampleId handle), bindings, resolvedBindings, remappedDefinitions, definitionSampleAssets,
  sampleHandles(definitionId@version\0localNodeId), missingBinding?, missingInternalSamples }`——即 13d 批准时
  留给 M2-R-14 的“编辑器内部解析函数公开形态”。
- 引擎执行：`prepareSubgraphDocumentExecution` 把顶层 `sampleBindings` 与定义 `samples[]` 注入会话 handle，
  展开（严格 required 输入/样本）、`buildExecutionPlan`，返回展开图、plan、展开来源与 handle 表；
  `renderSubgraphDocument`/`startSubgraphDocumentPreview` 只接受结构化 plan renderer/preview，
  SDK 不 import 渲染包（依赖方向与现状一致）。

### 3.6 统一模块目录

`listUnifiedModuleCatalog({ modules?, plugins?, subgraphDefinitions?, backendId?, conditions?, behaviors? })`
从**一个入口**合并：内建 DSP 模块（默认镜像 24 ID / 25 定义）、插件清单模块（默认随附波形插件 3 个，声明
backend/realtime/offline/category）、精确版本子图定义。每条按四层返回：

- `structure`：端口、参数、内部结构（节点/连线数、精确依赖、采样内容 ID）；
- `declared`：插件 manifest 的 backend/realtime/offline/category；内建/子图未声明的字段为 `null`/空数组，不猜；
- `measured`：与 `listModuleCatalog`/`queryModuleBehavior` 同一答案（状态、证据 ID、测量范围、限制、diagnostic、behavior）；
  子图条目固定 `status: "structural"`，`evidenceIds: []`、`behavior: null`——**不可伪称实测**；
- `labels`：description、behavior role、主观 tags（`builtin/dsp/<role>`、`plugin/<category>`、`subgraph`）。

结果深拷贝 + 深冻结。子图条目从定义推导（`subgraphCallDefinition` + 定义事实），精确 `id@version`，不缓存。

### 3.7 分层图查询

`createSubgraphQuery(graph, definitions, modules)` 是只读、深冻结、无副作用的查询面：

- `instances()` / `instance(callNodeId)` / `definitionUsage(id, version?)`：call 实例、定义版本、端口、公开参数、关联连线；
- `definitions()` / `definitionFacts` / `dependencyEdges()` / `dependencyClosure(id, version)`：精确版本结构与传递依赖；
- `expansionSources()` / `instancePaths(callNodeId?)` / `sourcesForExpandedNode(nodeId)`：
  复用 `expandSubgraphsWithSources` 反查展开节点→定义版本、实例路径、局部 ID（嵌套路径深度可查）；
- `publicParameters()` / `controlSources()` / `controlTargets(callNodeId)`：复用 M2-R-08a 的 `GraphQuery`；
- `expandedGraph()` / `expansionDiagnostic()`：作者级宽松展开（允许暂未接必选输入），执行准备仍走严格路径。

## 4. 兼容与回退

- 全部为新增导出，既有导出/类型/Schema 未改；`apps/anae-editor` 未改，M2-R-10 可逐步接入。
- v4 产出经现有 Chrome `formal` 读取器实跑（21 个渲染含 6 个 formal）：新 SDK 写出的文件能被现有编辑器读取并渲染，
  不需改文件版本。
- 回退：删除 `packages/sdk/src/{subgraph-*,project-v4,module-discovery,wav-decode,builtin-modules}.ts` 与
  `index.ts` 的加性导出即可；已写出的 v4 文件仍是批准格式，旧读取器行为不变。
- 风险：公共 v4 读取器严格拒绝未知字段 → 与“未来加字段”前向兼容冲突（见 §8 Q4）；
  内建定义镜像与应用注册表有重复（见 §8 Q6）。

## 5. A–L 重建映射

| 矩阵 | 本卡证据 | 读数 |
| --- | --- | --- |
| A 声源 | `a-source`、`combined` | 无音频输入发声，公开 `pitch=330`，peak 0.4000 |
| B 效果链 | `b-flat`/`b-wrapped`（滤波+失真在封装内，混响在宿主） | sha256 相同 `ba8e074d…`；尾音含在 0.5 s 窗口 |
| C 共享控制 | `c-shared-control`/`c-independent-control` + 查询 | 查询：共享两条连线同一 `sourceNodeId=lfo`，独立分别为 `lfoA/lfoB`；调制窗口 RMS 比 ≥ 1.2 |
| D 控制输出 | `d-flat`/`d-wrapped` | 子图内 LFO control 输出驱动宿主 gain，sha 相同 `e2e22edf…` |
| E 双向事件 | `e-in-*`/`e-out-*` + Node 调度轨迹 | 两方向均与平铺 sha 相同 `a9988298…`；两条 gate 打开都调度在 0.05 s |
| F 多输入多输出 | `f-flat`/`f-wrapped`（2 in / 2 out） | sha 相同 `d9d79eb3…` |
| G 嵌套 | `g-nested`/`g-direct` | 两层定义参数跨层，sha 相同 `222201f3…`；实例路径深度 2 |
| H 内部采样 | `h-sample-combined`/`h-sample-single`（v4 formal） | 峰值比 2.000；v4 内嵌 PCM16，公共/现有读取器均可读 |
| I 实例隔离 | `i-combined` vs `i-a`+`i-b` | 分路相加最大 1 LSB；220/330 Hz 双音占比均 > 0.1 |
| J 工程兼容 | v4 往返 + 旧格式边界 + 全量回归 | 未知字段/0.2.0+samples 拒绝；v1/v2/v3 返回 M2-R-10 边界诊断；695 Node 全过 |
| K SDK 重建 | `examples/subgraph-sdk` | 21 用例、A–I 全覆盖；只 import `packages/*` |
| L 事务权限 | 工作区 + 专项测试 + `sdk-report.transactions` | 升级不静默改实例、`REVISION_CONFLICT`、重放 `replayed:true`、撤销回修订 0、锁、原子回滚、草稿预检 |

Chrome 证据：Chrome 158.0.8127.108 headless-new，离线 48 kHz 单声道，21/21 渲染成功，180/180 分析检查通过
（详见 evidence README；`wav-analysis.json` `allPassed: true`）。

## 6. 测试与回归（本机实测）

- `node --test --test-isolation=none` 全量：**695 tests / 695 pass / 0 fail**（622 基线 + 本卡 35 项 +
  同工作区并行任务的 26 项新测试也全过）。
- 本卡专项：`public-subgraph-sdk.test.ts` 28/28。
- `python -m unittest discover -s tests/contracts -p "test_*.py"`：11/11。
- `tsc --noEmit --project packages/contracts/tsconfig.json`：0；`vue-tsc --noEmit`：0；`npm run build:editor`：0。
- 本卡未跑首批 21 组 WAV（按协作约定交 lead 统一复跑）。

## 7. 未解决与限制（如实）

1. 混响 IR 种子取自展开节点 ID：封装内混响与平铺不能逐字节一致（统计可比）。证据 B 把混响放封装外取得逐字节一致；
   若要求封装内混响一致，需后端把 IR 种子改为图级种子+定义内容（渲染器改动，另卡评审）。
2. 同一次编辑内“删定义 + 删/升级其 call”不支持（需两步）；见 Q9。
3. 公共 v4 读取器严格未知字段策略是前向不兼容的（刻意，防静默丢字段）；见 Q4。
4. 内建模块定义镜像重复，建议 M2-R-10 让应用从公共列表注册后删除镜像；期间 `module-catalog.test.ts` 继续对账应用侧。
5. 样本解码公共侧只含 PCM16 WAV；MP3/其他容器由宿主解码注入。
6. 证据为离线 48 kHz 单声道；实时试听点击/释放、立体声、设备切换未在本卡实测（M2-R-10/06 范围）。
7. 未新增 JSON Schema 类型（新类型只在 TS SDK 层）；若评审要求进 contracts，需要拆分 `SubgraphDefinition` 的依赖方向。
8. `builtinModuleDefinitions` 的 `sample-player` 有两个精确版本（0.1.0/0.2.0），目录条目按版本分列。

## 8. Developer A 评审问题

1. **类型归属**：新类型放 `packages/sdk/src/subgraph-types.ts`（避免 contracts→soundgraph 反向依赖）可接受，还是要求进
   `packages/contracts`？若进 contracts，建议把 `SubgraphDefinition` 系列也随之下移（涉及 soundgraph 依赖方向）。
2. **文档修订语义**：`definitionRevision` 与图 revision 分立、编辑必须同时给 `expectedGraphRevision` 和
   `expectedDefinitionRevision` 是否合适？是否要求统一成一个 document revision？
3. **原地编辑规则**：定义被实例使用时只允许 presentation 元数据原地改，其余必须新版本——是否批准这条“不静默升级”规则？
4. **v4 严格读写**：公共读取器对未知字段一律 `INVALID_SCHEMA`（防静默丢字段）会造成未来加字段的旧 SDK 拒绝新文件；
   是否接受，或需要“未知字段警告 + 保留原文”的模式？
5. **旧格式边界**：v1/v2/v3 由 M2-R-10 宿主读取、公共 v4 读取器只返回 `UNSUPPORTED_CAPABILITY` 边界诊断，是否批准？
6. **样本公开形态**：`resolveV4ProjectSamples` 的返回形状（nodes 注入 handle、remappedDefinitions、sampleHandles 键格式、
   missingBinding/missingInternalSamples）是否可直接作为公共契约？其他容器的 `options.decode` 边界是否够清楚？
7. **渲染/试听入口**：`renderSubgraphDocument`/`startSubgraphDocumentPreview` 用结构化 plan renderer 类型（SDK 不 import
   renderer-webaudio）是否可接受？还是应移到 contracts/Runtime 层？
8. **统一目录形态**：`source: builtin|plugin|subgraph` 与四层 `structure/declared/measured/labels`、子图
   `measured.status: "structural"` 的命名与状态语义是否批准？是否需要与 `listModuleCatalog` 合并为单一入口？
9. **升级/删除顺序**：目前同一次原子编辑不能“删定义+删其 call”。是否要求支持（工作区先执行图命令再检查删除引用）？
   代价是失败路径更复杂，需明确回滚语义。
10. **错误码**：新诊断复用 `INVALID_SCHEMA/INVALID_GRAPH/LOCKED_SCOPE/NOT_FOUND/UNSUPPORTED_CAPABILITY` 是否够用？
    例如“未知字段”“定义升级不兼容”“旧格式边界”是否要独立错误码（会影响旧调用方分支）。
11. **只读/冻结**：查询与目录全部深拷贝+深冻结（与 04b/04d 一致）是否继续作为硬约束？
12. **混响种子**：封装内混响逐字节一致是否在本阶段要求？若是，需要渲染器把 IR 种子改为与展开 ID 无关，建议另卡。

## 9. 文件清单（本卡新增/修改）

- 新增：`packages/sdk/src/{subgraph-types,subgraph-authoring,subgraph-document,project-v4,subgraph-query,module-discovery,wav-decode,subgraph-workspace,builtin-modules}.ts`
- 修改：`packages/sdk/src/index.ts`（仅追加导出）
- 新增：`examples/subgraph-sdk/{README.md,build.ts,fake-context.ts}` 及其生成物 `examples/subgraph-sdk/out/`
- 新增：`tests/anae-editor/public-subgraph-sdk.test.ts`
- 新增：`work/batch3-20261206/evidence/m2r14/`（README、render-input、wav/、wav-analysis）
- 新增：`work/batch3-20261206/tools/{build-m2r14-evidence,analyze-m2r14,m2r14a-compat,analyze-m2r14a,m2r14c-preserve,analyze-m2r14c,m2r10a-definition-layouts}.mts`
- 新增：`work/batch3-20261206/evidence/m2r14/compat/`（兼容矩阵、round-trip 工程、Chrome formal 对照 WAV 与分析）
- 新增：`work/batch3-20261206/evidence/{m2r14c,m2r10a}/`（14c 保留矩阵/固定读者/8 对 WAV；10a 布局字段与旧读者读数）
- 追加：`docs/contracts/{core-sdk,plugin-sdk,soundgraph}.md` 候选章节
- 未改：`packages/contracts`、`packages/soundgraph`、`packages/anae-core`、`packages/plugin-sdk`、`apps/anae-editor`、Schema JSON；
  `subgraph-workspace.ts` 由 lead 的 14b 维护。
- 新增类型/字段（14c/10a）：`SubgraphDocument.definitionFormats`、`SubgraphDocument/V4Project.definitionLayouts`、
  `migrateDocumentDefinitions()`。

## 10. M2-R-14a 修复：已批准 v4 旧定义形状兼容（2026-12-06）

### 10.1 缺陷与根因

Tech Leader 集成复验发现公共 `parseV4Project` 读不了多数已批准 v4 工程。两个根因都在公共读取器的**形状白名单**：

1. 输出端口校验无条件要求 `outputs[].source`；已批准的 0.1.0 定义没有 `source`，唯一音频输出写在顶层
   `output: {nodeId, portId}`（v4-pilot、m2r10 saved 的 `anae.subgraph.energy-pulse` 等）。
2. 定义输入 `targets[]` 是**端点对象** `{nodeId, portId}`，读取器误用了公开参数 target 的字段表
   （`nodeId/parameterId/kind/scale/offset`），因此把合法 `portId` 判成未知字段（chain/empty-mixer/mixed/r13b/m2r10 等）。

### 10.2 修复

- **读取形状**：输入端口 `targets[]` 按端点白名单校验；输出端口按 schemaVersion 分支——0.1.0 接受冻结端口形状
  （`id/kind/channels`）并要求顶层 `output` 端点，0.2.0/0.3.0 保持 `outputs[].source`；可选 `displayName/description/
  required/channels` 等已批准字段继续接受。未知字段仍拒绝（防静默丢字段）。
- **归一为公共文档**：读取后每个定义经 `normalizeDocumentDefinition` 归一。0.1.0 走 soundgraph 既有的
  `normalizeSubgraphDefinition`：顶层 `output` → `outputs[0].source`，schemaVersion 记为 0.2.0，id/version、nodes、
  connections、parameters、调用图完全不变；0.2.0/0.3.0 已是统一端口视图，原样保留（0.3.0 的 `samples[]` 与
  schemaVersion 保留）。归一幂等，并作为公共类型/查询/工作区的统一入口。
- **写出规范形状**：`serializeV4Project` 以归一后的统一端口视图校验与组装；默认写出**保留未迁移定义的原始文件形状**
  （0.1.0 顶层 `output`、无 `source`；0.2.0/0.3.0 原样），只有显式 `migrateDocumentDefinitions()` 才把 0.1.0 换成
  等价 0.2.0 形状。`inputs[].targets` 一律写成端点对象。文件名/布局/名称/绑定/素材/图与修订语义不变；源文件不被修改。
- 14a 首版曾选择“写出即归一为 0.2.0”；第三批独立复验（14c）证明这会让已发布读者 `50cc31d7` 拒绝另存文件，因此改为
  默认保留、显式迁移，详见 §11。14a 的兼容矩阵/证据已按 14c 规则重新生成（写出保留 0.1.0）。
  该选择同时保留统一运行时视图：`parseV4Project` 仍返回归一端口视图，原始形状作为 in-memory provenance 随文档
  （`definitionFormats`），不写进文件。

### 10.3 真实夹具兼容矩阵

`work/batch3-20261206/tools/m2r14a-compat.mts`（数据：`evidence/m2r14/compat/compat-matrix.json`）：

| 夹具 | 原定义版本 | 公共读 | 0.1.0 归一 | 写出保留原形状 | app reader 接受写出 | app 展开图与原文相同 |
| --- | --- | --- | --- | --- | --- | --- |
| `tests/fixtures/handoff/v4-pilot.soundgraph.json` | 0.1.0 | ok | 1 | 是（0.1.0） | ok | 相同 |
| `work/m2-r-07-09/cases/chain-project.json` | 0.2.0（targets 端点） | ok | 0 | 是（0.2.0） | ok | 相同 |
| `work/m2-r-07-09/cases/empty-mixer-project.json` | 0.2.0（targets 端点） | ok | 0 | 是（0.2.0） | ok | 相同 |
| `work/batch2-20261206/evidence/m2r13/inputs/mixed-definitions-v4.json` | 0.2.0 + 0.3.0 | ok | 0 | 是（0.3.0+samples） | ok | 相同 |
| `work/batch2-20261206/evidence/m2r13b/inputs/wrapped-independent-v4.json` | 0.3.0 + samples | ok | 0 | 是（0.3.0+samples） | ok | 相同 |
| `work/batch3-20261206/evidence/m2r10/saved/anae-editor-revision-13-v4.soundgraph.json` | 0.2.0 ×4 | ok | 0 | 是（0.2.0） | ok | 相同 |
| `tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json` | 0.1.0 | ok | 1 | 是（0.1.0） | ok | 相同 |
| `work/batch3-20261206/evidence/m2r10/inputs/minimal-host-sample-v4.json` | 0.2.0 | ok | 0 | 是（0.2.0） | ok | 相同 |

8/8 全过（14c 规则重跑）：公共读成功；读→写→读后 definitions/graph/assets/layout/names/bindings 逐字段相同；
写出保留每个定义的原始 schemaVersion 与 0.1.0 文件形状、且不写 in-memory provenance；现有 app `parseFormalProject`
接受写出文件，且与原文件的展开图逐字段相同。

### 10.4 Chrome 渲染对照（现有 app v4 reader 的 formal 模式）

`evidence/m2r14/compat/`：每个 pair 渲染“原文件”和“公共读→写文件”，`wav/results.json` + `wav-analysis.json`：

| pair | 原文件 sha256 | round-trip sha256 | 帧 | peak |
| --- | --- | --- | --- | --- |
| `v4-pilot`（0.1.0 定义） | `623773166daebb8a78120e6c7167f828498c39fac1ac4796b1080153003ae675` | 相同 | 28800 | 0.5491 |
| `m2r10-plan-mix`（0.1.0 定义） | `1f30d35daf3f524e9592a59cdd127ef687587cf0a910b01ccc9e19810673b206` | 相同 | 28800 | 0.4031 |

两对 WAV 逐字节相同，证明写出的 0.2.0 归一形状被现有读取器接受且渲染语义与原文一致
（`work/m2-r-07-09/tools/render.mjs`，Chrome 158，48 kHz 单声道，`formal` 模式，退出 0）。

### 10.5 测试与回归

- 14a 在专项测试增加 2 项（当前专项 35/35，只 import packages 入口）；
  14c 起断言改为默认保留原形状（读出 0.1.0、写出仍是 0.1.0），见 §11。
- 全量 Node：695/695（622 基线 + 本卡 35 + 并行任务新增）。
- Python 契约 11/11、契约 TS 0、`vue-tsc` 0、`npm run build:editor` 0。
- M2-R-14 原证据重跑：21/21 WAV、180/180 检查仍 allPassed，逐用例 sha256 与修复前一致（`a-source eff98a4f…` 等）。

### 10.6 对 M2-R-10 适配器的影响

公共 `parseV4Project` 现在能直接读这些已批准 v4（0.1.0/0.2.0/0.3.0、端点 targets），且 14c 起默认写出保留旧形状。M2-R-10 画布若此前为
“公共 reader 读不了旧定义 → 回退 app reader”而保留兜底，该兜底对这些形状**不再必要**；但 M2-R-10 若要求
**逐字节保留旧定义形状**的保存路径，公共 SDK 现已满足（默认保留；只有显式 `migrateDocumentDefinitions` 才改变 schemaVersion）。
建议 M2-R-10 采用公共 reader 读取与默认保存（保留旧形状），避免两份读取器行为漂移；是否保留 app reader 兜底由 M2-R-10
负责人决定。公共 reader 仍不支持 v1/v2/v3 文件（返回 `UNSUPPORTED_CAPABILITY`），这些继续由宿主处理。

### 10.7 剩余风险

1. **显式迁移会改变版本**：`migrateDocumentDefinitions()` 把 0.1.0 写成 0.2.0（语义等价）；默认另存不再改变形状（14c）。
2. 严格未知字段策略不变：包含未来新增字段的 v4 会被当前公共 reader 拒绝（防静默丢字段），需版本递增。
3. 公共 reader 不含 v1/v2/v3 迁移；旧格式仍归 M2-R-10 宿主。
4. 0.1.0 定义只读归一，不支持原地结构编辑（`editSubgraphDefinition` 仍拒绝 0.1.0，需先写新一轮版本）。

### 10.8 追加 Developer A 评审问题（14a 时提出；14c 结论见 §11）

13. **0.1.0 写出归一**：读入 0.1.0 定义、写出时保存为等价 0.2.0 形状（id/version/图不变、已用 app reader + Chrome
    证明渲染一致）是否批准？若要求字节保留，需要公共文档额外保留原始形状或另开 legacy writer。
14. **归一位置**：`normalizeDocumentDefinition(s)` 作为公共入口供宿主显式归一，还是仅在 reader 内隐式发生？
15. **M2-R-10 兜底**：公共 reader 修复后，普通画布是否统一改用公共 reader（并接受写出归一），还是继续对旧 v4 用 app reader？
16. **版本字段语义**：0.1.0→0.2.0 的 schemaVersion 变化是否需要像工程 fileVersion 一样留迁移记录/提示？

## 11. M2-R-14c 返修：v4 默认另存保留未迁移定义格式（2026-12-06）

### 11.1 缺陷与复现

第三批独立复验（`docs/development/m2-r-third-batch-review.md` §M2-R-14c，探针
`work/batch3-20261206/tools/tl-third-batch-contract-probes.mjs`，修复前读数 `evidence/tl/tl-contract-probes-before.json`）：

- `v4-pilot-original.json` 内嵌 0.1.0 定义，published `50cc31d7` 与 previous `2a0de26` 都接受；
- 公共 SDK 普通重写后定义变 0.2.0，published `50cc31d7` 返回 `INVALID_SCHEMA`
  （`subgraphDefinitions[0].schemaVersion must be 0.1.0`）；previous/当前读者可读；
- 14a 的“写出即归一”选择因此不可接受：默认另存必须保留未迁移定义的文件形状与 Schema 版本。

### 11.2 修复设计（`project-v4.ts` + `subgraph-types.ts`）

- **运行时视图与文件形状分离**：`parseV4Project` 继续返回归一运行时视图（0.1.0 → 统一端口视图，id/version/
  节点/连线/参数/调用图不变）；同时把原始定义形状作为 **in-memory provenance** 保留：
  `SubgraphDocument.definitionFormats?: Record<"id@version", { schemaVersion, rawDefinition }>`。
  仅记录“归一后与原文不同”的定义（当前为 0.1.0）；0.2.0/0.3.0 无需条目。该字段可 JSON 克隆，
  `serializeV4Project` 明确不写出；`V4Project` 解析结果携带同一 provenance 供 `v4ProjectToDocument` 使用。
- **默认写出保留原形状**：`documentToV4Project` / `serializeV4Project` 对未修改定义按原 schemaVersion/字段形状写出
  （0.1.0 顶层 `output`、`outputs[]` 无 `source`，`inputs[].targets` 端点对象；0.2.0/0.3.0 原样，0.3.0 保留
  `samples[]`），并先按当前读取器形状校验；源文件不被修改。文件的 schemaVersion 集合与原文一致。
- **显式迁移**：新增 `migrateDocumentDefinitions(document)`：丢弃 provenance，把 0.1.0 归一为等价 0.2.0 后再写出；
  这是唯一会把未迁移旧定义变成新文件形状的公共入口（触发时机/提示待 Developer A，见 11.6）。
- **presentation 编辑的兼容**：`editSubgraphDefinition` 对 0.1.0 允许 `description.set`（归一视图返回；写回时把
  description 合并进原始 0.1.0 对象，写前校验归一视图未变）；0.1.0 的端口 displayName/description 无法在文件形状中
  表示，仍要求显式新版本。0.2.0/0.3.0 的 presentation 编辑同样合并回原 shape。结构修改必须新版本（14b 版本锁）。
- **事务/撤销**：`definitionFormats` 随文档状态进入 workspace（14b 已接线 state/snapshot/undo/readDocument）；
  本卡测试验证 `createSubgraphWorkspaceFromProject(...).readDocument()` 保留 provenance，公共写出仍为 0.1.0。
- 14a 的兼容矩阵/证据/Chrome 对照已按 14c 规则重新生成（写出保留旧形状），旧结论“写出归一为 0.2.0”标注为被取代。

### 11.3 固定读者与展开矩阵（`evidence/m2r14c/preserve-matrix.json`，12/12 allOk）

固定读者：published `50cc31d7`、previous `2a0de26`（`.patched` 副本，由
`work/batch2-20261206/tools/legacy-reader-m2r13.mjs` 生成）、current app reader。

| 夹具 | schemaVersion（原=写） | published | previous | current | 展开图相同 | 素材/采样槽/handle | 源文件不变 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| v4-pilot（handoff） | 0.1.0 = 0.1.0 | 接受/接受 | 接受/接受 | 接受 | 相同 | 相同（无素材） | 是 |
| m2r10-plan-mix（handoff 稳定副本） | 0.1.0 = 0.1.0 | 接受/接受 | 接受/接受 | 接受 | 相同 | 相同（无素材） | 是 |
| legacy-project（0.1.0） | 0.1.0 = 0.1.0 | 接受/接受 | 接受/接受 | 接受 | 相同 | 相同（无素材） | 是 |
| chain-project | 0.2.0 = 0.2.0 | 拒绝/拒绝（历史边界） | 接受/接受 | 接受 | 相同 | 相同 | 是 |
| empty-mixer | 0.2.0 = 0.2.0 | 拒绝/拒绝（历史边界） | 接受/接受 | 接受 | 相同 | 相同 | 是 |
| mixed-definitions | 0.2.0+0.3.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同 | 是 |
| wrapped-independent（0.3.0+samples） | 0.3.0 = 0.3.0 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同 | 是 |
| 13e canonical（两素材） | 0.3.0+0.2.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同（2 素材，闭包保留） | 是 |
| 13e overlapping（别名重叠） | 0.3.0+0.2.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同 | 是 |
| 13c nested-multilayer | 0.3.0+0.2.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同（多层采样闭包） | 是 |
| 13c stereo-multi | 无定义 | 接受/接受 | 接受/接受 | 接受 | 相同 | 相同（多素材/立体声） | 是 |\n| 13d 内嵌别名（assets/定义槽/绑定均 `local-…`） | 0.3.0+0.2.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 接受 | 相同 | 相同（别名形状保留、handle 一致） | 是 |

关键读数：0.1.0 工程默认另存后被 published `50cc31d7` **接受**（修复前被拒绝）；所有写出的定义保持原
schemaVersion；写出的 0.1.0 仍含顶层 `output` 且无 `outputs[].source`；文件不含 in-memory `definitionFormats`；
当前 app reader 对原/写文件展开图逐字段相同；素材、定义采样槽、解析后的 handle 一致；原文件 sha 不变。

> 注：`evidence/m2r10/saved/plan-subgraph-mix-revision-7-v4.soundgraph.json` 会被并行画布任务重存（本轮观测到定义
> 被改成 0.2.0），故本轮使用稳定的 `tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json` 作为 0.1.0 判据。

### 11.4 Chrome formal WAV 对照（原文件 vs 默认另存）

设备：Chrome 158.0.8127.108 headless-new，离线 48 kHz 单声道，0.6 s，`formal` 模式（现有 app reader），
`work/m2-r-07-09/tools/render.mjs` 退出 0；`analyze-m2r14c.mts` `allPassed: true`，8/8 对 sha256 相同：

| pair | sha256（原 = 写） | 帧 | peak |
| --- | --- | --- | --- |
| v4-pilot-0.1.0 | `623773166daebb8a78120e6c7167f828498c39fac1ac4796b1080153003ae675` | 28800 | 0.5491 |
| m2r10-plan-mix-0.1.0 | `1f30d35daf3f524e9592a59cdd127ef687587cf0a910b01ccc9e19810673b206` | 28800 | 0.4031 |
| legacy-project-0.1.0 | `f54f2227a86c9ea17a92317c0b1b065c7624650f2e6f08c8050a8f5af1656071` | 28800 | 0.7432 |
| chain-0.2.0 | `f5094dcbdf0aa0730a4663b9afd4edc3690ed80e342ddcfcc20c387582ea2725` | 28800 | 0.5140 |
| wrapped-independent-0.3.0 | `ecfcd5f9bc2627bac03a31227b4cae8674ed82540ef12ef49face2a77840b9f2` | 28800 | 0.3433 |
| 13e-canonical-two-assets | `2b1e56cad60cee61a65cb89d78e868fb39f73caf472f05ba59f618a072763f6b` | 28800 | 0.6433 |
| 13e-overlapping-alias | 同上（两工程应等价发声） | 28800 | 0.6433 |
| 13c-nested-multilayer | `9c74929a814546ba…`（全量见 `wav-analysis.json`） | 28800 | 0.2747 |

### 11.5 测试与回归

- 专项 `tests/anae-editor/public-subgraph-sdk.test.ts` 35/35（只 import packages 入口）；14a 的写出断言改为
  默认保留，新增：迁移 API、0.1.0 presentation 编辑保留形状、workspace provenance/layout 透传。
- 全量 Node、Python 契约、契约 TS、`vue-tsc`、`build:editor` 读数见 §6 最终更新（本轮复跑）。
- 全量 Node 695/695、Python 契约 11/11、契约 TS 0、`vue-tsc` 0、`build:editor` 0；M2-R-14 原证据（21 WAV/180 检查）
  重跑仍 allPassed，逐用例 sha256 与 14c 前一致。

### 11.6 剩余风险与 Developer A 评审问题

17. **默认保留 vs 显式迁移**：批准“默认另存保留旧定义文件形状与 schemaVersion；只有
    `migrateDocumentDefinitions()` 才写 0.2.0”吗？显式迁移的触发 UI/提示由 M2-R-10 决定。
18. **provenance 位置**：`SubgraphDocument.definitionFormats`（in-memory，不落盘，可 JSON 克隆）作为公共契约是否可接受？
    或需要改为独立 sidecar 类型/不暴露给外部消费者？
19. **presentation 编辑边界**：0.1.0 仅允许 description 原地改（端口文本需要新版本）；0.2.0/0.3.0 的端口
    displayName/description 合并回原 shape。是否批准？
20. **M2-R-10 保存策略**：画布默认保存应采用公共“保留”路径；旧 app reader 兜底仅保留给 v1/v2/v3 迁移？
21. **工作区字段**：`definitionFormats`/`definitionLayouts` 随 workspace snapshot/undo 保留（14b 接线）是否作为
    L 矩阵验收的一部分？

## 12. M2-R-10a：v4 可选 `definitionLayouts` 字段（2026-12-06）

### 12.1 字段与 API

```ts
export type DefinitionLayouts =
  Readonly<Record<"definitionId@version", Readonly<Record<localNodeId, { x: number; y: number }>>>>;
interface SubgraphDocument { definitionLayouts?: DefinitionLayouts; /* ... */ }
interface V4Project         { definitionLayouts?: DefinitionLayouts; /* ... */ }
```

- v4 顶层可选字段；读取严格校验（对象、key 含 `@` 且 id/version 非空、point 仅 `x`/`y` 有限数；错误带 path），
  保留原始值；写出仅在 map 非空时包含，不含字段的文件默认写回不新增；其它未知字段策略不变。
- 为 canvas-builder 提供的接线方式：读取用 `parseV4Project(text).project.definitionLayouts`（或
  `v4ProjectToDocument(...)`），写时把字段合入 `SubgraphDocument` 后 `serializeV4Project`；14b workspace
  的 `readDocument()` 已透传。
- 与 14c 独立：布局与原始定义形状 provenance 同时保留，互不覆盖。

### 12.2 旧读者实测（`evidence/m2r10a/definition-layouts.json`）

| 读者 | 含字段文件 | 自身另存 |
| --- | --- | --- |
| published `50cc31d7` | 接受 | 丢弃该字段 |
| previous `2a0de26` | 接受 | 丢弃该字段 |
| current app reader | 接受 | project 形状不含（画布经 SDK 读写保留） |
| 当前公共 SDK | 接受并往返一致 | 保留 |

结论：字段对旧读者“可读但不可保留”（旧 reader 忽略未知顶层字段）；属于 additive wrapper 字段，
旧版另存会丢布局需在 10a 提案登记，不是缺陷。专项测试 35/35 中包含 layout 往返/畸形拒绝/未知字段策略。

### 12.3 追加 Developer A 评审问题

22. **布局字段位置/形状**：顶层 `definitionLayouts: Record<"id@version", Record<localNodeId,{x,y}>>` 是否批准？
    旧读者会静默丢弃该字段，是否接受“旧版另存丢布局”作为 10a 已知边界？
23. **画布契约**：M2-R-10 是否统一经公共 SDK 读写该字段（推荐），并要求旧 app reader 兜底只用于 v1/v2/v3？
