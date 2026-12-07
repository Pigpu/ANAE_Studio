# M2-R-10 普通画布子图工作流实施简报

2026-12-06 · 只读分析（未修改任何产品代码）· 工作副本 `work/anae-batch3-20261206` · 分支 `soundgraph` · 基线 `faf624b` · 写范围 `work/batch3-20261206/brief/`

阅读范围：`apps/anae-editor/src/{App.vue,engine.ts,formal-project.ts,subgraph-project.ts,subgraph-author.ts,project-file.ts,samples.ts,history.ts,module-palette.ts,trial-save.ts,clipboard.ts,selection.ts}`；`packages/{soundgraph,sdk,contracts}`；`docs/development/{tasks/plan/m2-r-soundgraph.md,m2-r-subgraph-implementation.md,m2-r-second-batch-closeout-review.md}`；`docs/contracts/*.md`；`work/{batch2-20261206,m2-r-07-09,m2-r-v4-default,tech-leader-subgraph-ui}`；`tests/anae-editor` 与 `tests/fixtures`。所有行号以基线 `faf624b` 的文件为准。

## 0 结论

- 引擎与数据层已经完成 M2-R-10 需要的大部分子图能力。定义 0.1.0／0.2.0／0.3.0 的读取与校验、多端口映射、公开参数与包络映射、精确版本嵌套与深度限制、内部采样槽与展开注入、v4 工程读写与素材自包含都已实现，并且有 WAV 和 Node 证据。
- M2-R-10 的主要工作集中在编辑器界面与工作流，音频引擎的改动很少。当前普通新建画布没有子图入口，封装只能导出定义文件，没有定义与实例面板，没有内部编辑视图，没有端口与公开参数编辑，没有嵌套创建入口，内部采样在试用模式被多处代码拒绝。
- 卡片记录的「导入子图后两个实例失声」缺陷在代码层面已经被 M2-R-13 修复。`App.vue:2467` 与 `App.vue:2493-2496` 两次重建引擎都传入了当前采样绑定和定义素材表。仓库里没有这次修复的点击级回归证据，也没有 Node 级用例。M2-R-10 要先把复现探针和回归用例补齐，再动入口和工作流。
- 当前普通画布与试用入口的实际差别只有两处：是否加载子图定义目录，是否允许采样节点。把这两处差别去掉即可，不需要第二套画布。
- 模块面板给 `anae.sample-player` 0.1.0 和 0.2.0 渲染了两个同名按钮，两个按钮都添加 0.1.0。版本信息需要贯穿面板条目、放置动作和节点创建，旧工程继续按节点自带的 `moduleVersion` 打开。
- M2-R-14 的公共 SDK 目前没有子图创作接口。`packages/sdk/src/index.ts` 只有查询、模块目录和 preview engine 三类导出。先由 14 提供最小创作、校验和实例化接口，10 再接线；14 未就绪时用第 6 章的边界文件隔离，不把创作逻辑塞进 `App.vue`。
- 事件输入端口当前没有可接线的落点。模板里事件输入是一个带 `data-event-node` 的 `span`（`App.vue:2968`），接线松手时查找的是 `[data-input-node]`（`App.vue:2010`）。因此鼠标无法从事件输出拉线到事件输入。普通画布要完成三类信号接线，这一处必须修。

## 1 当前普通画布与试用入口

### 1.1 状态机与入口

| 状态 | 定义处 | 含义 | 置位 | 复位 |
| --- | --- | --- | --- | --- |
| `graph` | `App.vue:68` | 当前作者图 | `refresh()`（`App.vue:632`） | 打开工程时整体替换 |
| `graphId` | `App.vue:69` | 引擎图 ID | 打开工程时赋值 | 同上 |
| `trialMode` | `App.vue:70` | 是否处于试用引擎（可带定义目录） | v4 打开 `2814`、v3 打开 `2729`；导入沿用当前值 | v1／v2 打开 `2888` |
| `trialDefinitions` | `App.vue:71` | 定义目录 | v4 打开 `2816`、v3 打开 `2731`、导入 `2472`／回退 `2498` | v1／v2 打开 `2890` |
| `formalMode` | `App.vue:72` | 当前工程按 v4 保存 | v4 打开 `2815` | v1／v2 打开 `2889` |
| `trialEntryRequested` | `App.vue:73-75` | 允许从普通「打开」进入 v3 试用路径；可由 `?trial=subgraph` 预置 | `chooseTrialFile`（`2392`） | v1／v2 打开 `2891` |
| `definitionOpen`／`definitionText` | `App.vue:76-77` | 导入定义对话框 | `openDefinitionDialog`（`2423`） | 导入成功或关闭 |
| 引擎侧 `trialActive`／`trialCatalog`／`trialSampleAssets` | `engine.ts:137,138,144` | 试用引擎是否激活、目录、定义内部素材 | `openTrialEngine`（`391-406`） | `openEngine`（`368-381`） |

三个入口的实际行为如下。

1. 全新页面：`onMounted`（`App.vue:2933`）拉取模块列表并 `refresh()`，图来自 `engine.ts:328` 的初始正弦工程。此时 `trialMode=false`、`formalMode=false`、`trialDefinitions=[]`，头部没有「导出子图」「导入子图」按钮（模板 `2938` 上 `v-if="trialMode"`）。
2. 普通「打开」（`chooseFile` `2390` → `openFile` `2828`）：v4 文件走 `openFormalFile`（`2742-2826`），打开后 `trialMode=true`、`formalMode=true`，按钮出现，徽标显示「v4 工程」；v3 文件在 `trialEntryRequested=false` 时提示改走「子图试用」（`2844-2848`）；v1／v2 走 `parseProject`（`2852`）与 `openEngine`（`2881`），三个试用相关状态全部复位（`2888-2891`），保存回到 v2 `.soundgraph`。
3. 「子图试用」（`chooseTrialFile` `2391-2395`）：置 `trialEntryRequested=true` 后打开文件，v3 文件走 `openTrialFile`（`2683-2736`）。`openTrialFile` 拒绝含采样节点的 v3 工程（`2689-2696`），然后调用两参数版 `openTrialEngine`（`2697`）。打开后 `trialMode=true`、`formalMode=false`，保存写 v3 候选格式。

保存分流在 `saveProject`（`App.vue:2266-2389`）：`formalMode` 写 v4（`2268-2327`）；`trialMode` 写 v3 候选（`2329-2353`），写之前先过 `trialSaveBlocker`（`trial-save.ts:27-38`）；普通模式写 v2 `.soundgraph`（`2355-2389`）。带定义目录的工程一旦不在 `formalMode`，v2 保存会把 `trialDefinitions` 整段丢掉。

### 1.2 画布编辑的现有部件

| 能力 | 位置 | 说明 |
| --- | --- | --- |
| 命令提交 | `queueEdit` `633-641`、`apply` `642-652`、`commit` `653-684` | `commit` 一次 `graph.apply`，再按 `diffGraphs` 记撤销；工程切换用 `projectSession` 作废排队操作 |
| 撤销／重做 | `restoreHistory` `1640-1670`，栈在 `453-454` | 历史条目只含图操作、布局、节点名、采样绑定、显式时长；定义目录不在其中 |
| 选区与框选 | `setSelection` `601-604`、`beginSelection` `1788`、`finishSelection` `1801` | 选中集合驱动封装入口 |
| 接线 | `beginWire` `1984`、`end` `2001-2018`、`disconnect` `2019` | `end` 按 `[data-input-node]` 找落点；`$output` 单独处理 |
| 端口坐标 | `coords` `621-628` | 输入端口只有 mixer 按端口序号算高度，其余端口恒为 `y+80`；输出端口恒为 `y+80` |
| 节点卡片高度 | `nodeCardHeight` `588-592` | mixer 单独计算，gain 232，其余固定 155 |
| 模块面板 | `moduleGroups` `572-576`、模板 `2944`、`pendingModule` `251`、`addModule` `1929-1940` | 试用模式过滤 sample-player，普通模式过滤 `anae.subgraph.*` |
| 节点详情 | `openDetailsFromMenu` `1820`、模板 `3122-3143` | 可改参数、锁、声层；封装或内部编辑的入口没有 |
| 右键菜单 | `openNodeMenu` `1808`、模板 `3144-3151` | 五个动作：详情、重命名、复制、删除、锁定 |
| 复制粘贴 | `copySelection` `1677`、`pasteSelection` `1684-1717` | 试用模式下由 `trialPasteBlocker` 拦截采样节点与自定义名称 |

### 1.3 子图相关现有函数

| 函数 | 位置 | 作用 | 现状判断 |
| --- | --- | --- | --- |
| `exportSelectedSubgraph` | `App.vue:2403-2422` | 从选区调 `definitionFromSelection`（版本写死 `0.1.0`），下载 `id@0.1.0.subgraph.json` | 只在 `trialMode` 可用；不加入目录、不放置实例；零输入、单音频输出、两个公开参数 |
| `openDefinitionDialog` / `chooseDefinitionFile` / `importDefinitionFile` | `2423-2445` | 打开导入对话框，支持粘贴或选文件 | 只在 `trialMode` 可用 |
| `importDefinitionText` | `2449-2512` | `validateImportedDefinition` 校验；`openTrialEngine`（`2467`）重建引擎；`commit` 放置两份实例（`2480-2491`）；失败时重建回退（`2493-2503`） | 已传四参，采样绑定保留；校验未传嵌套目录（`2459` 只传三参），嵌套定义会被拒 |
| `validateImportedDefinition` | `subgraph-author.ts:284-323` | 结构校验、重复检查、0.1.0 首版限制；`validateSubgraphDefinition` 调用在 `320` 只传两参 | 0.3.0 已放行采样与事件；嵌套需要第三参目录，当前缺失 |
| `definitionFromSelection` | `subgraph-author.ts:183-277` | 选区封装成 0.1.0 定义；拒绝采样 `195`、嵌套 `196`、事件端口 `199-201`、外部入边 `203-204`、多出口 `206`、非 `audioOut` 出口 `214`、参数少于两个 `225` | M2-R-10 要的 0.2.0／0.3.0 封装、输入端口、多输出、任意公开参数都不支持 |
| `openTrialEngine` | `engine.ts:391-406` | 用定义目录建 trial 引擎；第 3、4 参是宿主采样绑定与定义内部素材 | 唯一能带目录的引擎入口；重建必须传齐四参 |
| `openFormalFile` | `App.vue:2742-2826` | v4 打开：解码内嵌素材（`2759`）、`resolveFormalProjectSampleUsage`（`2770`）、`openTrialEngine` 四参（`2782`） | 已能打开含内部采样的工程，也是 M2-R-10 重开路径的基础 |
| `saveProject` 的 v4 分支 | `App.vue:2268-2327` | 收集宿主绑定素材与定义内部素材（`2296-2302`），按 16 MB 上限校验，写 `subgraphDefinitions` 与 `assets` | 只在 `formalMode` 进入；内部采样保存已覆盖 |
| `resolveFormalProjectSampleUsage` | `formal-project.ts:169-225` | 纯函数：只从本文件素材解析宿主绑定与定义采样槽，返回重映射后的定义与 `trialSampleAssets` | 打开路径、formal 渲染和测试共用；M2-R-14 拟公开同能力 |
| `definitionSampleAssetIds` | `formal-project.ts:114-125` | 收集定义采样槽的素材内容 ID | 保存时用于嵌入素材 |
| `migrateTrialToFormal` | `formal-project.ts:44-77` | v3 候选转 v4，遇到采样节点拒绝并给出路径 | 只有测试和探针调用，`App.vue` 没有接 |

### 1.4 采样与 v4 数据链路

- 会话素材表在 `samples.ts:39-40`，按自增 handle 存 `SampleAsset`；内容身份是原始字节的 SHA-256（`samples.ts:62-78`）。
- 宿主节点绑定在 `App.vue:260 sampleBindings`，引擎侧对应 `engine.ts:111 currentBindings`；`rememberSampleBinding`（`2598-2601`）同时写 UI 表与引擎，撤销时 `restoreBindings`（`1625-1628`）用 `resolveSampleBindings` 恢复。
- 定义内部素材走 `trialDefinitions[].samples`（0.3.0）与 `engine.ts:144 trialSampleAssets`。`openTrialEngine` 第 4 参把这张表交给 `buildEngine`（`332`），`expandTrialGraph`（`190-206`）用 `trialSampleHandles`（`169-182`）把槽位映射成会话 handle。
- v4 保存时 `definitionSampleAssetIds(trialDefinitions)` 收集槽位内容 ID（`App.vue:2300`），`findSampleByAssetId` 从会话表取字节；缺素材时保存失败并保留文件（`2303-2306`）。

### 1.5 模块面板与 sample-player 双版本

- 两个版本在 `engine.ts` 中注册：0.1.0 在 `83`，0.2.0 在 `88-91`（新增 `start`／`stop` 事件输入和 `loop` 参数）。
- `module-palette.ts` 的显示表以模块 ID 为键，`anae.sample-player` 只有一条（`37`），名称「采样播放器」。`groupModules`（`65-76`）按 ID 分类，不去重、不分版本。
- 普通模式下 `moduleGroups`（`App.vue:572-576`）过滤掉 `anae.subgraph.*`，两个 sample-player 定义都会进入同一个分组。模板 `2944` 以 `m.id` 作 `:key`，两个按钮因此同名、同 key、同显示文本。
- 点击任一按钮只把 `m.id` 写入 `pendingModule`（`2944`），`addModule`（`1930`）用 `modules.value.find(m => m.id === moduleId)` 取第一个定义，结果总是 0.1.0，`node.add` 用的 `def.version` 也是 0.1.0（`1937`）。
- 「导入素材」固定添加 0.1.0（`App.vue:2627`）。0.2.0 的创建入口是面板按钮，按钮又有上面的问题，所以现在没有任何界面路径能新建 0.2.0 节点。
- 旧工程不受影响：节点自带 `moduleVersion`，`defFor(id, version)`（`App.vue:458`）按精确版本取定义，打开与渲染沿用原版本。

### 1.6 M2-R-10 验收项对照

| 验收项 | 现状 | 缺口 |
| --- | --- | --- |
| 普通新建画布使用子图 | 普通画布没有封装、导入、导出按钮 | 入口常显；首次封装或导入后切到带目录的 trial 引擎 |
| 封装选区 | 只有 0.1.0 导出文件；不加入目录、不放实例 | 0.2.0／0.3.0 封装、加入目录、放置实例、撤销 |
| 导入／导出子图 | 试用模式可用；校验缺嵌套目录；导入后不注册定义内部素材 | 普通入口可用；目录校验；素材注册；定义文件导出 |
| 定义与实例查看 | 无 | 新面板 |
| 进出内部编辑视图 | 无 | 内部图合成、快照恢复、写回定义 |
| 端口与映射编辑 | 无 | 端口表与内部端点选择 |
| 公开参数编辑 | 实例参数已可改（call 节点参数来自调用定义）；定义级参数没有编辑 | 定义参数表与目标映射 |
| 嵌套创建 | 引擎支持精确版本与深度限制；试用面板已显示目录中的 call 模块 | 封装允许嵌套、目录校验、循环检查、保存闭包 |
| 内部采样 | 引擎与 v4 读写支持 0.3.0；界面多处拒绝采样 | 定义内添加／绑定采样、写 `samples`、注册素材、保存闭包 |
| 主图接线 | 音频与控制输入可拖线；事件输入没有落点；call 多端口导线坐标错误 | 事件输入落点；端口行布局与 `coords` 修复 |
| 试听 | v4 工程已可通过 trial 引擎展开试听（`play` `2113-2151`） | 内部编辑后重建保持 |
| 另存 | v4 保存已带定义与素材 | 带定义或素材的工程统一写 v4 |
| 干净会话重开 | v4 打开已支持，13e 有 WAV 证据 | 内部编辑与嵌套后的重开证据 |
| 撤销与失败回退 | 图操作可撤销；导入失败已回退；目录变化不入历史 | 目录快照、封装与定义编辑的撤销、失败保留 |
| v1／v2／v3／v4 覆盖 | v1／v2／v4 打开已有；v3 只能试用打开 | 接 `migrateTrialToFormal`、有损 v3 拒绝、回归证据 |

## 2 最小实现路径

### 2.1 总体方案：单一画布加目录状态

建议把入口合并成「一个画布 + 一个定义目录」，不再区分普通画布、试用画布与 v4 画布三套观感。`trialMode` 保留为「引擎带定义目录」的兼容标记，`formalMode` 保留为「当前工程按 v4 保存」的标记，界面按钮与能力的判断改看目录与工程格式。合并后的行为如下。

1. 头部常显「封装子图」「导入子图」「子图」三个按钮。没有目录时点击封装或导入，先把当前普通引擎换成带目录的 trial 引擎（目录可以只有一个定义），此后 `trialMode=true`。
2. 徽标按工程状态显示：「v4 工程」（`formalMode`）、「子图工程」（有目录但未打开 v4）、「子图试用入口」（`trialEntryRequested`，兼容旧链接）。
3. 打开 v1／v2 工程仍复位三个子图状态并回到 v2 保存；打开 v4 工程仍进入 `formalMode`；v3 工程打开时先迁移成 v4 内存工程，再按 v4 走。
4. `?trial=subgraph` 链接保留，用于旧文档与旧探针，新的正常流程不依赖它。

新增状态建议：

| 状态 | 类型 | 用途 |
| --- | --- | --- |
| `subgraphPanelOpen` | `ref(false)` | 定义与实例面板 |
| `editingDefinition` | `ref<{id,version}>()` | 正在内部编辑的定义；空表示主图 |
| `mainSnapshot` | `ref<MainSnapshot>()` | 进入内部编辑时保存的主图快照 |
| `definitionLayouts` | `Map<string, Record<string, Point>>` | 会话内定义节点布局；v4 不持久化定义布局 |
| `catalogRevision` | `ref(0)` | 目录每次变更自增，供面板刷新与探针断言 |
| `encapsulateOpen`／`encapsulateDraft` | `ref` | 封装对话框（端口、公开参数选择） |

### 2.2 唯一引擎重建入口

主编辑器里所有「换图或换目录」的动作统一走一个函数，函数内部固定调用四参 `openTrialEngine`，重建失败时不覆盖当前引擎与状态。当前要收口的调用点如下。

| 位置 | 现状 | 处理 |
| --- | --- | --- |
| `App.vue:2467` | 导入定义成功，四参 | 改走统一入口 |
| `App.vue:2493-2496` | 导入放置失败回滚，四参 | 改走统一入口 |
| `App.vue:2697` | v3 打开，两参 | v3 迁移到 v4 后不再走这里；若保留旧路径，补 `currentSampleBindings()` 与空素材表 |
| `App.vue:2782` | v4 打开，四参 | 保留，或由统一入口承担 |
| `pilot-v4.ts:120` | 试点页，三参 | 试点页不属 M2-R-10 验收面；在任务卡里登记，避免被当成主编辑器回归 |
| 新增：封装后、导入后、进入内部编辑、退出内部编辑、素材注册后 | — | 全部走统一入口 |

建议签名与行为：

```ts
function rebuildEditorEngine(options: {
  graph?: SoundGraph;                    // 缺省用当前 graph.value 深拷贝
  catalog?: readonly SubgraphDefinition[]; // 缺省用 trialDefinitions.value
  bindings?: ReadonlyMap<string, SampleAsset>;  // 缺省用 currentSampleBindings()
  sampleAssets?: ReadonlyMap<string, SampleAsset>; // 缺省用 currentTrialSampleAssets()
}): Result<void>
```

重建成功后同步 `graph.value`、`trialDefinitions.value`、`sampleBindings.value`，并 `refresh()`；失败时返回错误，由调用方决定提示文案。引擎侧 `buildEngine`（`engine.ts:330-362`）把绑定表与定义素材表捕获进 renderer 闭包，所以素材表变化必须重建，不能只改模块级变量。

### 2.3 封装选区

封装由 SDK 的创作函数完成，编辑器负责选参数、重建、放实例、记历史。建议流程：

1. 校验选中节点非空、没有跨声层（沿用 `subgraph-author.ts:192-193` 的单层限制）。
2. 调 SDK `createSubgraphFromSelection({ graph, selectedIds, modules, catalog, options })`。`options` 含版本、说明、公开参数选择、是否包含采样槽。
3. 端口由选区边界推导：选区外的入边生成本定义的输入端口（kind 取目标端口），一个外部来源可映射多个内部目标；选区外的出边生成输出端口（source 取来源端点）；没有入边时为零输入；没有出边时要求作者从对话框选定出口，或使用当前 `graph.output`。
4. 公开参数对话框默认勾选可自动化的数值参数（排除 `inputs`、`sampleId`、`loop`），作者可增删。参数 ID 去重规则沿用 `subgraph-author.ts:229-232`。
5. 选区含 `anae.sample-player` 时，新定义按 0.3.0 生成，同时写入每个内部采样节点的 `samples` 槽位。
6. 用 `validateSubgraphDefinition(definition, modules, catalog)` 校验，第三参必传，这样嵌套依赖与循环检查才生效（`subgraph.ts:458-475`）。
7. `rebuildEditorEngine({ catalog: [...trialDefinitions, definition] })`。
8. `commit([{ type: 'node.add', ... }], '封装子图')` 放一份实例，参数取定义默认值，`layerId` 用当前声层，位置放在选区右侧或视口中心。
9. 成功后 `trialMode=true`、`catalogRevision++`、选中新实例、消息说明「原节点保留，可用 Ctrl+Z 撤销」。失败时目录与图都不变，提示错误。
10. 原选区节点保留，这样封装不破坏现有声音；「用实例替换选区」作为对话框选项，第二阶段再补。

`definitionFromSelection`（`subgraph-author.ts:183-277`）现有的五类限制（零输入、单音频输出、两个公开参数、拒绝采样、拒绝嵌套）属于 0.1.0 首版边界。新封装函数放在 SDK，编辑器不再直接调用该函数；`subgraph-author.ts` 保留为旧格式兼容与测试夹具。

### 2.4 导入、导出与 v3 迁移

- 导入：按钮常显。`importDefinitionText`（`2449-2512`）改成带嵌套目录的校验，调用形态为 `validateImportedDefinition(parsed, trialDefinitions.value, modules.value, trialDefinitions.value)`，第 4 参由 M2-R-14 或适配器提供。定义含 `samples` 时逐个内容 ID 用 `findSampleByAssetId` 查会话素材，缺一个就拒绝并点名槽位，成功后合并 `trialSampleAssets` 再重建，最后放置两份实例（保持现有交互，现有探针与历史证据都按两份实例记录）。放置失败沿用现有回退路径，改走统一重建入口。
- 导出定义：从定义面板选择定义，下载 `id@version.subgraph.json`。选区按钮不再直接下载，避免「导出文件但目录里没有」的割裂状态。
- 导出工程：带目录或采样绑定的工程一律写 v4。`saveProject`（`2266-2389`）的路由改为：`formalMode || trialMode || trialDefinitions.length > 0 || Object.keys(sampleBindings).length > 0` 时走 v4 分支；纯 v1／v2 功能工程继续写 v2。v3 候选导出保留一个显式入口，只用于旧格式回归。
- v3 打开与迁移：`openTrialFile`（`2683-2736`）先用 `parseCandidateProject` 解析，再调 `migrateTrialToFormal`（`formal-project.ts:44-77`）。成功时把迁移后的工程交给一个抽出来的 `applyOpenedProject(project)`（从 `openFormalFile` 中抽出打开后半段），`formalMode=true`，保存写 v4。有损 v3（含采样节点但没有素材字节）由迁移函数拒绝并给出 `graph.nodes[i] (id)` 路径，当前工程保持不变。
- 旧试用保存路径：`serializeCandidateProject`（`subgraph-project.ts:697-732`）只用于显式导出 v3；该函数只写「被调用到」的定义（`713`），不计算依赖闭包，保留它时要加闭包或在界面上标为旧格式导出。

### 2.5 定义与实例面板

新增 `SubgraphPanel.vue`，数据来自 `trialDefinitions`、`graph`、`modules`。面板分三块：

| 区块 | 内容 | 动作 |
| --- | --- | --- |
| 定义列表 | `id@version`、schemaVersion、输入／输出数量、公开参数数、采样槽数、依赖（内部 call 引用的 `id@version`）、实例数、问题标记（缺依赖、未绑定采样、版本被引用） | 进入内部编辑、导出定义、删除定义（有实例或嵌套引用时拒绝并点名）、升级 schema（可选） |
| 实例列表 | call 节点 ID、定义 `id@version`、所在声层、公开参数值、连线摘要 | 选中节点、进入定义、跳到节点详情 |
| 编辑区 | 端口表、公开参数表、采样槽表（进入内部编辑后显示） | 见 2.7 到 2.10 |

面板放在左侧模块库下方或右侧检查器中，样式只加新类名。数据只读展示时也要能定位错误：例如定义依赖缺失时列出「哪些实例受影响」。

### 2.6 进入与退出内部编辑

内部编辑复用同一张画布，把定义内部图当作临时作者图编辑。建议实现为 `App.vue` 里的 `enterSubgraph(id, version)` 与 `exitSubgraph({ save })`，图与定义的互转函数放 `subgraph-workspace.ts`。

进入步骤：

1. 校验定义存在、当前没有拖动或输入焦点（调用 `cancel()` `2925` 清掉临时状态）。
2. `stop()` 停止试听，`snapshotMainState()` 保存主图快照：`graphId`、`graph` 深拷贝、`positions`、`nodeNames`、`sampleBindings`、`activeLayerId`、`soloLayerId`、`undoStack`、`redoStack`、`projectSession`、`explicitExportDuration`。
3. `definitionToGraph(def, catalog)` 合成内部图：`graphId = "definition:<id>@<version>"`、`revision = 0`、layers 取节点 `layerId` 的并集（至少一个 `main`）、nodes 与 connections 深拷贝、`output = def.outputs[0]?.source ?? null`、timeline 为空。
4. `openTrialEngine(defGraph, catalog, new Map(), currentTrialSampleAssets())` 建定义编辑引擎；`trialMode=true`，这样内部图里也能放嵌套 call 模块。清空并交换撤销栈，positions 用 `definitionLayouts.get(key)`，取不到时按确定性网格排布（例如每行四个，`x=40+180*col`，`y=60+150*row`）。
5. 设 `editingDefinition = {id, version}`，头部徽标改为「正在编辑 <id>@<version>」，画布显示内部节点，面板切到端口／参数／采样编辑。
6. 内部编辑期间的普通操作全部走现有 `commit`／`apply`，作用在定义图上；试听按钮暂时禁用，避免把内部图当完整工程试听（内部图没有 `graph.output` 之外的输出语义）。

退出（保存）步骤：

1. `graphToDefinition(def, graph.value, definitions)`：节点与连线深拷贝，`layerId` 归一为 `main`；`graph.output` 写回 `outputs[0].source`；其余输出由面板维护。
2. 校验端口映射目标仍存在、采样槽完整、`validateSubgraphDefinition(updated, modules, nextCatalog)` 通过。失败时留在内部视图，提示具体路径。
3. 在目录中原地替换同 `id@version` 的定义（MVP 决策，见风险 R4），记录 `definitionLayouts`。
4. `rebuildEditorEngine({ graph: mainSnapshot.graph, catalog: nextCatalog, bindings: mainSnapshot.sampleBindings, sampleAssets: currentTrialSampleAssets() })`。
5. 恢复 positions、nodeNames、activeLayerId、soloLayerId、主图撤销栈、`explicitExportDuration`；`projectSession += 1`；`editingDefinition = undefined`；`refresh()`。
6. 任一步失败时保留内部视图与主图快照，用户可修正后重试或选择「放弃修改」退出。
7. 放弃修改时按第 5 步恢复，但目录与素材表保持不变。

撤销界限：内部编辑期间使用独立撤销栈，退出后不并入主图历史。主图的撤销记录仍是进入前的状态，这样主图与目录不会出现「撤销只回退一半」的中间态。该限制写进任务卡（风险 R3）。

### 2.7 端口与内部映射编辑

端口数据结构见 `subgraph.ts:35-60`，校验规则在 `subgraph.ts:541-727`。

- 新增输入端口：选择 kind（audio／control／event）、显示名、`required`（audio 默认必选，control／event 默认可选）、声道策略（可选），再从内部节点端口列表里选目标，按 kind 过滤且排除已有内部连线占用的端口。空 targets 或端口重复直接拒绝。
- 新增输出端口：选择 kind 与内部来源端点（节点加端口），校验来源是输出端口且 kind 一致。
- 改名：只改 `displayName`／`description`，不改 `id`，这样主图已有连接不受影响。
- 删除端口：扫描主图 `graph.connections` 与 `graph.timeline` 是否引用该 call 节点的端口，有引用时拒绝并列出实例与连线；没有引用时删除端口并同步更新定义。
- 修改 kind：已有主图连线时拒绝；无连线时允许，并重新校验内部目标 kind。
- 0.1.0 定义：端口按「零输入、单音频输出」只读展示，节点与连线仍可编辑，保存仍写 0.1.0；提供「升级到 0.2.0」按钮作为可选动作，升级规则依赖 M2-R-14 的结论。
- 事件输入端口的落点修复见 2.11，否则无法从主图拉线进事件输入。

### 2.8 公开参数编辑

- 定义参数表字段沿用 `SubgraphParameterDefinition`：`id`、`description`、`unit`、`minimum`、`maximum`、`default`、`automatable`、`targets[]`。目标支持 `parameter` 与 `envelope-start` 两种 kind（`subgraph.ts:13`），MVP 只做 `parameter` 单目标。
- 新增参数：选择内部节点参数作为目标，`id` 默认取参数 ID，重复时加节点前缀；`default` 取目标参数当前值，范围取目标参数范围与定义范围的交集。
- 修改范围或默认值：检查所有实例的 call 节点参数是否仍在范围内，越界时列出实例并拒绝，避免出现打开即非法的工程。
- 实例参数编辑沿用现有节点参数控件（模板 `2972`），不需要新代码；面板只展示实例参数与目标映射。
- 执行路径已经是 `mapSubgraphParameters` 与 `subgraphParameterOperations`（`subgraph.ts:732,785`），界面编辑只改定义与 call 节点参数。

### 2.9 嵌套创建

- 内部编辑视图的模块面板在 trial 模式下已经显示目录中的 call 模块（`App.vue:572-576` 只过滤 sample-player），点击放置就能创建嵌套调用。`addModule` 需要按版本取定义（见第 4 章）。
- 封装允许选区包含 call 节点。`definitionFromSelection` 的嵌套拒绝（`subgraph-author.ts:196`）只对旧路径保留，新封装走 SDK 时取消该限制。
- 校验必须传目录第三参，否则 `validateSubgraphDefinition` 会把嵌套 call 当成不可校验节点拒绝（`subgraph.ts:458-463`）。
- 循环检查：封装或添加 call 节点前，从新定义出发沿依赖做深度优先搜索，遇到自身 `id@version` 或形成环时拒绝，消息给出依赖链。运行时展开仍会再查一次（`subgraph.ts:1793` 起），界面提前报错能让作者在保存前看到依赖链。
- 依赖闭包：导入、封装、v4 保存都要写全量依赖。v4 保存已经写全 `trialDefinitions`（`App.vue:2320`），导入与 v3 迁移需要补闭包，修 batch2 设计记录里的 R7（`work/batch2-20261206/brief/m2-r-11-13-design.md:107`）。

### 2.10 内部采样配置

- 数据格式：定义 0.3.0 的 `samples[]`（`subgraph.ts:110-121`），素材字节仍存 v4 的 `assets`。
- 界面流程：内部视图里添加 `anae.sample-player`（0.1.0 或 0.2.0）→ 绑定素材文件（复用 `importSample`，`samples.ts:140-166`）→ 写入槽位 `{ localNodeId, assetId, name }` → 会话素材表已由导入登记 → 合并 `trialSampleAssets` → 退出时重建 → 主图试听或渲染时由 `trialSampleHandles`（`engine.ts:169-182`）注入 handle。
- 新定义版本：封装时选区含 sample-player，直接生成 0.3.0；给已有的 0.2.0 定义添加 sample-player 时提示将升级到 0.3.0，作者确认后再改 `schemaVersion`。校验规则在 `subgraph.ts:482-538`：每个 sample-player 必须有且只有一条槽位，槽位 assetId 必须是内容身份。
- 保存：v4 分支的 `definitionSampleAssetIds`（`App.vue:2300`）已经覆盖定义槽位，嵌套定义的槽位也包含在目录遍历里（`formal-project.ts:114-125`）。
- 重开：`openFormalFile` 走 `resolveFormalProjectSampleUsage`（`2770`），缺素材诊断沿用 13c／13d 规则。
- 要解除的现有拦截：`moduleGroups` `573-575`、`addModule` `1931-1934`、`chooseSample` `2592-2595`、`importSampleFile` `2614-2617`、`chooseRebind` `2638-2641`、`rebindSampleFile` `2652-2655`、trial 保存分支 `2329-2353` 与 `trialSaveBlocker`（`trial-save.ts:27-38`）、`definitionFromSelection` `195`。v3 的采样拒绝（`subgraph-project.ts:714-723`、`openTrialFile` `2689-2696`）继续保留，带素材的工程只走 v4。

### 2.11 主图接线修复

1. 事件输入落点：模板 `2968` 的事件输入是 `span`，只带 `data-event-node`／`data-event-port`。把它改成带 `:data-input-node` 与 `:data-input-port` 的 `.port.in` 按钮（保留 `eventAction()` 文案与 `data-event-*`），`end()`（`2010`）就能找到落点，时间线目标选择不受影响。
2. 端口行布局：音频输入当前是流式 `<span>`（`2966`），control 与 event 输入按 index 绝对定位在 `96+index*20`（`2967-2968`），三类端口会重叠。抽一个 `portRows(node)` 返回 `{ audio, control, event }` 三组，模板按统一行高 22px 渲染，`coords` 用同一函数算输入 y。
3. 输出端口：模板 `2970` 把所有输出平铺在一行，`coords` 里输出端口恒为 `y+80`。call 节点多输出时导线起点全叠在一点，改为按输出顺序排成竖列并让 `coords` 用 index 计算。
4. `coords`（`621-628`）：输入 index 只对 mixer 生效，改成通用端口行查询；输出 index 用定义里的 outputs 顺序。
5. 卡片高度：`nodeCardHeight`（`588-592`）增加 call 分支，按「端口行数 × 22 + 参数行数 × 36 + 标题栏」计算，避免多端口或多参数卡片溢出。
6. `$output` 特殊逻辑不变：主图输出仍只有一个 `graph.output`。定义多输出通过面板映射，内部画布只显示 `outputs[0]` 对应的输出线。

### 2.12 试听、另存与重开

- 试听：`play`（`2113-2151`）已经让 trial 引擎走 plan 展开，call 图会先展开再校验。内部编辑退出并重建后即可继续试听；定义内部图不提供试听。
- 另存：`saveProject` 路由统一按 2.4 的规则写 v4。v4 分支已经收集宿主绑定与定义槽位素材（`2296-2302`），需要补的是入口条件与文件名保持。
- 重开：`openFile` → `isFormalProjectText` → `openFormalFile`。验收要求是干净页面重开后的 WAV 与保存前同 SHA，定义版本、素材数、布局、名称全部保持。
- 版本兼容：v1／v2 走原路径；v3 迁移后写 v4；已有 v4 原样重开。旧读取器矩阵沿用 13a 的固定旧读取器证据（`work/batch2-20261206/evidence/m2r13/legacy-reader/`）。

### 2.13 撤销与失败回退

- 目录快照：`HistoryEntry`（`history.ts:10-21`）增加可选字段 `catalogBefore`／`catalogAfter`（`readonly SubgraphDefinition[]` 深拷贝）。`commit` 的「是否有变化」判定（`674-676`）把目录纳入；`restoreHistory`（`1640-1670`）先恢复目录并重建引擎，再执行图操作，目录与图任一步失败时整条撤销失败并保留当前状态。
- 一次操作一条记录：封装、导入、放置实例、删除定义、端口／参数编辑都通过 `commit` 或显式记录，保证一次 Ctrl+Z 回到操作前。
- 失败回退：先校验、再重建、最后提交。导入已有回退样例（`2493-2503`）沿用；封装失败时不改目录、图与位置。
- 定义内部编辑的撤销不并入主图，见 2.6 的界限说明。

### 2.14 文件级改动计划

M2-R-14 先行，涉及 packages：

| 文件 | 改动 | 依据 |
| --- | --- | --- |
| `packages/soundgraph/src/subgraph.ts` | 新增 `createSubgraphFromSelection`、`applyDefinitionOperations`、端口增删改、公开参数增删改、`setSampleSlot`、`subgraphDependencyClosure`、`subgraphDependencies`；`validateSubgraphDefinition` 的目录第三参语义保持不变 | 现有校验 `420-727`、参数映射 `732-835`、端口规则 `541-727`、采样规则 `482-538` |
| `packages/sdk/src/subgraph.ts`（新） | 对外 facade：`listSubgraphs`、`readSubgraph`、`createSubgraphFromSelection`、`importSubgraphDefinition`、`exportSubgraphDefinition`、`editSubgraphDefinition`、`defineSubgraphPorts`、`defineSubgraphParameters`、`instantiateSubgraph`、`describeSubgraph`、`listSubgraphInstances`、`resolveSubgraphSamples` | M2-R-14 卡 `plan/m2-r-soundgraph.md:350-353`、契约 `soundgraph.md:19-33` |
| `packages/sdk/src/index.ts` | 导出新 API 与类型 | 现有导出 `1-17` |
| `packages/contracts/src/index.ts` | 需要时新增 `SubgraphCatalog`、`DefinitionOperation`、`SubgraphInstanceInfo` 等 DTO，Schema 同步 | 契约 README |
| `packages/soundgraph/src/index.test.mts`、`tests/anae-editor/public-sdk-query.test.ts` | 创作与查询正反例 | 现有测试风格 |
| `docs/contracts/soundgraph.md`、任务卡 | 候选改正式、补接口与失败样例 | AGENTS 要求 |

M2-R-10 在 apps/anae-editor：

| 文件 | 改动 | 复用点 | 风险 |
| --- | --- | --- | --- |
| `App.vue` | 新增状态与面板接线、入口常显、统一 v4 保存、v3 迁移、导入素材注册、内部编辑进出、`coords`／卡片高度／事件落点 | `633-684`、`2266-2389`、`2449-2512`、`2828-2920`、`621-628` | 代码量大，按阶段拆提交 |
| `apps/anae-editor/src/subgraph-workspace.ts`（新） | `definitionToGraph`、`graphToDefinition`、`snapshotMainState`／`restoreMainState`、`portRows`、目录增删改、依赖检查、确定性布局 | `subgraph-author.ts` 的 ID 与校验风格 | 与 SDK 类型对齐 |
| `apps/anae-editor/src/subgraph-adapter.ts`（新） | 只从 `packages/sdk/src/index.ts` 引创作与校验接口；14 未就绪时提供 fallback 并标 TODO | `subgraph-author.ts` | 边界漂移，评审看 import 图 |
| `apps/anae-editor/src/SubgraphPanel.vue`（新） | 定义列表、实例列表、端口表、参数表、采样槽表 | 现有模态框表单风格 | 样式与 `style.css` |
| `apps/anae-editor/src/module-palette.ts` | 版本身份与显示名 | `14-42`、`65-76` | 所有 `moduleName(id)` 调用点 |
| `apps/anae-editor/src/engine.ts` | 统一重建入口，四参强制；素材表合并辅助 | `368-406`、`421-428` | 重建语义 |
| `apps/anae-editor/src/history.ts` | 目录快照字段 | `10-21` | 快照体积小 |
| `apps/anae-editor/src/trial-save.ts` | v3 拦截保留，文案指向 v4 | `14-38` | 旧格式回归 |
| `apps/anae-editor/src/style.css` | 面板、端口行、编辑徽标 | 现有类名 | 视觉回归 |
| `tests/anae-editor/module-palette.test.ts` | 双版本用例 | 现有 5 项 | — |
| `tests/anae-editor/subgraph-workspace.test.ts`（新） | 纯函数正反例 | — | — |
| `tests/anae-editor/subgraph-import-regression.test.ts`（新） | 导入前后绑定保持、渲染成功 | `trial-engine.test.ts` | — |
| `tests/anae-editor/{trial-save,formal-project}.test.ts` | 适配 v4 路径，保留有损 v3 拒绝 | 现有用例 | — |
| `work/batch3-20261206/tools/*.mjs`、`evidence/` | 点击探针、夹具、WAV 对照 | `probe-m2r13d-session.mjs` | 需要完整访问 shell |

## 3 历史「带采样素材 v4 工程导入子图后两个实例失声」

### 3.1 复现步骤

旧缺陷现场是 Tech Leader 的普通界面探针，读数保存在 `work/tech-leader-subgraph-ui/result.json`：

1. 全新页面启动，`startup` 记录 `export:false, import:false, tryButton:true`，三个子图按钮里只有「子图试用」存在。
2. 普通「打开」一个 v4 工程后，`afterV4Open` 记录 `export:true, import:true, badge:"v4 工程"`。
3. 打开含采样素材的 v4 工程并渲染，`withSamplesBeforeImport` 记录 `ok:true, wavBytes:192044`。
4. 点「导入子图」导入一份定义，页面放入两份实例，`afterV4Import` 记录 `ok:true, wavBytes:192044`。
5. 再次渲染同一工程，`withSamplesAfterImport` 记录 `ok:false, error:"UNSUPPORTED_CAPABILITY: Sample 1 is missing from this session."`。

第 3 步与第 5 步的差别说明：导入前工程能渲染，导入动作成功后原有宿主采样绑定丢失。两份新实例只是页面上的两个节点，与失声没有因果关系。

### 3.2 根因与当前状态

`work/batch2-20261206/brief/m2-r-11-13-design.md` 的 §6 R9（`453`、`665` 行）记录了根因：旧版 `App.vue` 在导入定义成功后用 `openTrialEngine(plain, nextCatalog)` 重建引擎，只传图和目录，当前采样绑定与定义素材表都没有传。重建后 `currentBindings` 被清空，`sampleResolver`（`engine.ts:317-326`）按节点 ID 查不到绑定，宿主采样节点因此解析不到素材。

当前基线的对应代码已经改成四参调用：

- `App.vue:2467`：`openTrialEngine(plain, nextCatalog, currentSampleBindings(), currentTrialSampleAssets())`。
- `App.vue:2493-2496`：放置失败回滚同样传四参。
- `engine.ts:391-406`：`openTrialEngine(graph, catalog, bindings, sampleAssets)` 第 3、4 参生效。
- `engine.ts:444-448`：`currentTrialSampleAssets()` 返回当前定义素材表。
- `engine.ts:190-206`：`expandTrialGraph` 在展开时注入素材 handle；`engine.ts:146 activeExpandedBindings` 记录展开节点到素材的映射，`sampleResolver` 同时查这两张表。

结论：代码层面的缺陷已修复，缺的是证据与回归保护。仓库里没有点击级用例证明「有宿主采样绑定的 v4 工程导入子图后仍能发声」，也没有 Node 用例断言导入前后 `currentBindings`／`currentTrialSampleAssets` 不变。M2-R-10 第一阶段先补这两类证据（第 5 章 P1、P2）。

### 3.3 现有证据与可复用探针

| 证据 | 路径 | 用途 |
| --- | --- | --- |
| 缺陷现场读数 | `work/tech-leader-subgraph-ui/result.json` | 原始证据，字段 `startup`、`afterV4Open`、`withSamplesBeforeImport`、`withSamplesAfterImport` |
| 根因记录 | `work/batch2-20261206/brief/m2-r-11-13-design.md:141,453,665` | R9 条目与统一重建入口建议 |
| 四参修复说明 | `work/batch2-20261206/proposals/m2-r-13-sample-and-migration.md:75` | 记录第 4 参与重建路径传参 |
| 普通界面打开／另存／重开 | `work/batch2-20261206/tools/probe-m2r13d-session.mjs` | `startHarness`、打开文件、渲染取 SHA、另存、新页面重开 |
| 采样 v4 界面探针 | `work/batch2-20261206/tools/tl-probe-sample-ui.mjs` | 打开 v4、导出菜单点击、下载捕获、冷／热会话对照 |
| 多标识 v4 界面探针 | `work/m2-r-v4-default/probe/assets.mjs` | 冷／热／重开三段会话、样本句柄断言、素材计数 |
| v4 打开与兼容探针 | `work/m2-r-v4-default/probe/{subgraphs,compatibility}.mjs` | 打开 v4、改参、另存、v1／v2／v3 分流 |
| 可复用夹具 | `tests/fixtures/handoff/v4-pilot.soundgraph.json`（宿主采样 `sample-main` 绑 `quiet-tone.wav`，两份子图实例，mixer 三路，输出 mix）、`tests/fixtures/handoff/definition-220.subgraph.json`（可导入定义）、`work/batch2-20261206/evidence/m2r13d/inputs/canonical-v4.json`（0.3.0 定义内部采样加两实例）、`tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json` 与 `subgraph-v3-lossy.soundgraph.json`（合法与有损 v3） | 复现与回归 |

`v4-pilot.soundgraph.json` 适合做回归：`sample-main` 绑定内嵌 WAV，mixer 的 `in3` 接宿主采样，另两路接两份子图实例。导入定义后新的两份实例未接线，撤销一次导入再渲染，WAV 应当与导入前逐字节一致。更干净的对照是新增一份只含宿主采样与输出的最小 v4 夹具，导入前后渲染结果应当完全相同。

## 4 模块面板的 sample-player 双版本

### 4.1 现状机制

- 两个版本在 `engine.ts` 注册：0.1.0 在 `83`，0.2.0 在 `88-91`。0.2.0 增加 `start`／`stop` 两个事件输入和 `loop` 参数，0.1.0 的定义与行为没有改动。
- `registry.definitions()`（`engine.ts:106-109`）返回两个定义，`listModules` 会把两份都交给编辑器。旧工程里的节点自带 `moduleVersion`，`defFor(id, version)`（`App.vue:458`）按精确版本取定义，所以旧工程打开与渲染不受影响。
- `module-palette.ts` 的显示表以模块 ID 为键，`anae.sample-player` 只有一条（`37`），名称「采样播放器」。`groupModules`（`65-76`）按 ID 分类，不去重、不分版本。
- 普通模式 `moduleGroups`（`App.vue:572-576`）只过滤 `anae.subgraph.*`，两个定义同时进入「声源」组。模板 `2944` 用 `m.id` 作 `:key`，两个按钮同名、同 key、同显示文本。
- 点击按钮只把 `m.id` 写进 `pendingModule`（`2944`），`addModule`（`1930`）用 `find(m => m.id === moduleId)` 取第一条定义，`node.add` 的 `moduleVersion` 也就固定为 0.1.0（`1937`）。
- 「导入素材」固定添加 0.1.0（`App.vue:2627`）。0.2.0 没有可用的新建路径，因为面板按钮实际添加的是 0.1.0。
- 第二批收尾复验已经记录该现象：「浏览器模块面板显示两个同名『采样播放器』，两个入口都向现有添加动作传同一 ID，添加动作按 ID 取首个定义。将版本区分和普通画布点击检查纳入 M2-R-10。」（`docs/development/m2-r-second-batch-closeout-review.md:20`）

### 4.2 目标行为

- 面板出现两个可区分的条目：0.1.0 显示「采样播放器」，0.2.0 显示「采样播放器（事件起停）」；tooltip 或副标题标出版本。
- 点击任一条目，放置出的节点使用对应 `moduleVersion`。0.2.0 节点显示 `loop` 参数与 `start`／`stop` 事件输入。
- 「导入素材」保持添加 0.1.0，与历史工程、既有证据和 `serializeProject` 的默认一致；需要 0.2.0 时从面板添加，再用节点卡片上的「绑定素材」绑文件（模板 `2954` 已有 `sample-rebind` 按钮），这条路径要求采样节点支持在普通画布添加，见 2.10 的拦截清单。
- 旧工程按原版本打开：`canonical-host-v4.json` 与 `v4-pilot.soundgraph.json` 里的采样节点都是 0.1.0，重开后 `moduleVersion` 与渲染结果不变。

### 4.3 修复点

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `module-palette.ts` | `14-42` | 显示信息允许带版本：`moduleDisplayFor(id, version?)`，为 0.2.0 提供独立名称与提示；`moduleName(id)` 保留给旧调用点 |
| `module-palette.ts` | `65-76` | 分组条目直接使用 `NodeDefinition`，调用方按 `m.version` 区分；新增 `moduleLabel(m)` 统一返回显示名 |
| `App.vue` | `251`、`1929-1940`、`1975-1976`、`2944` | `pendingModule` 改为 `{id, version}`；`addModule(moduleId, version, point)` 用 `defFor(id, version)` 取定义；模板 `:key` 改为 `id@version`，点击传 `m.id` 与 `m.version`，显示用 `moduleLabel(m)`；拖拽 `dataTransfer` 带上版本 |
| `App.vue` | `572-576` | 普通模式保留两个版本；M2-R-10 后续阶段去掉 trial 模式对 sample-player 的过滤（2.10） |
| `tests/anae-editor/module-palette.test.ts` | 文件末尾 | 新增用例：两个版本同时分组、顺序稳定、显示名不同、按版本解析到对应定义 |
| `work/batch3-20261206/tools/probe-m2r10-canvas.mjs` | P0 用例 | 点击两个按钮，断言新节点 `moduleVersion` 分别为 0.1.0 与 0.2.0 |

`moduleIdPrefix` 两个版本相同（`sample`），节点 ID 前缀不区分版本，不影响 `defFor` 的精确版本查询。节点重命名、锁定、复制粘贴都按节点自身的 `moduleVersion` 工作，不需要额外改动。

### 4.4 验收

1. Node 用例覆盖分组与版本解析；`trial-save.test.ts` 的采样节点夹具改用 0.2.0 也通过。
2. 浏览器探针 P0 断言两个按钮各自添加正确版本，且 0.2.0 节点渲染时 `loop` 参数可见、`start`／`stop` 事件输入存在。
3. 旧的 v4 采样工程（`canonical-host-v4.json`、`v4-pilot.soundgraph.json`）打开后节点仍是 0.1.0，渲染 SHA 与改动前一致。

## 5 浏览器点击证据方案

### 5.1 装置与接口

新探针复用 `work/m2-r-07-09/tools` 的装置，`startHarness` 负责进程生命周期，`browser.mjs` 提供 CDP 客户端：

```js
import { startHarness } from "../../m2-r-07-09/tools/harness.mjs";
const harness = await startHarness();   // vite 127.0.0.1:5193 strictPort + 隔离 Chrome CDP 9356
try { /* harness.page.evaluate / send / waitFor / navigate */ }
finally { await harness.close(); }
```

- `harness.page.send(method, params)`：原始 CDP 调用，用于 `DOM.getDocument`、`DOM.querySelector`、`DOM.setFileInputFiles`、`Page.setInterceptFileChooserDialog`、`Page.setDownloadBehavior`。
- `harness.page.evaluate(expression)`：`Runtime.evaluate`，开 `awaitPromise`、`returnByValue`、`userGesture`。
- `harness.page.waitFor(predicate, label)`：轮询本地谓词，谓词一般写成 `() => page.evaluate(...)`。
- `harness.page.navigate(url)`：页面导航并等待加载，用于「新页面重开」。
- `harness.close()` 返回 closeReport，记录 Chrome 与 vite 的 pid、退出码、端口是否释放、profile 是否删除。
- 装置细节见 `work/m2-r-07-09/tools/README.md`：Chrome 需要完全访问的 shell（受 Windows 受限令牌沙箱会因 mojo 命名管道被拒而自终止，见 README 第 26 到 28 行与第 181 行），端口被占用时直接失败，不自动换端口。
- 离线 WAV 对照用 `work/m2-r-07-09/tools/render.mjs`（`mode` 支持 `preview`／`trial`／`formal`，formal 模式复用 `resolveFormalProjectSampleUsage`，见 `render.mjs:284-336`）和 `work/m2-r-07-09/tools/wav.mjs`（容差判定：优先逐字节，否则差异样本 ≤ 0.01% 且最大差 ≤ 1 LSB）。

### 5.2 可复用的探针写法

| 写法 | 来源 | 在新探针里的用途 |
| --- | --- | --- |
| `open(file)`：拦截文件选择、`DOM.setFileInputFiles`、等状态栏出现文件名 | `work/batch2-20261206/tools/probe-m2r13d-session.mjs:32-58` | 打开 v1／v2／v3／v4 与另存后的文件 |
| `render()`：页面内 `import("/src/engine.ts")`，`engine.readGraph`、`engine.render`、`takeWav`、页面内算 SHA-256 | 同上 `45-57`，`work/m2-r-v4-default/probe/subgraphs.mjs:70-81` | 每次点击后核对声音 |
| 导出菜单点击与下载捕获 | `probe-m2r13d-session.mjs:67-78`、`assets.mjs:108-126` | 另存 v4、读取下载文件 |
| 冷／热／重开三段会话 | `work/m2-r-v4-default/probe/assets.mjs:132-164` | 素材与绑定回归 |
| `currentTrialCatalog()`／`currentTrialSampleAssets()` 断言 | `probe-m2r13d-session.mjs:51-52` | 目录与定义素材 |
| 节点点击与参数编辑 | `work/m2-r-v4-default/probe/subgraphs.mjs:117-145` | 打开详情、改参 |
| 页面 `navigate(harness.pageUrl)` 后重开 | `probe-m2r13d-session.mjs:80-81` | 干净会话重开 |

### 5.3 新探针与点击链

新增 `work/batch3-20261206/tools/probe-m2r10-canvas.mjs`，一个文件跑完整链路并写 `work/batch3-20261206/evidence/m2r10/ui-session.json`。页面内选择器清单：

| 目标 | 选择器 |
| --- | --- |
| 顶部按钮 | `.open-button`、`.trial-open`、`.subgraph-export`、`.subgraph-import`、`.sample-button`、`.play`（试听）、`.export-toggle`、`.export-popover [role=menuitem]` |
| 状态与徽标 | `.status`、`.trial-badge` |
| 模块面板 | `.module-group`、`.module-group h3`、`.module`、`.module strong` |
| 画布与节点 | `.canvas-scroll`、`.canvas`、`.node[data-node-id]`、`.node .port.out`、`.node .port.in[data-input-node]`、`.node .sample-label`、`.sample-rebind` |
| 属性 | 输出端口 `aria-label$="输出 <portId>"`；输入端口 `[data-input-node="<id>"][data-input-port="<portId>"]`；参数 `input[type=number][aria-label$="数值"]` |
| 定义与工程 | `input.open-input`（文件选择，第一个）、`input.definition-input`、`.definition-modal textarea`、`.definition-modal .confirm` |
| 新增面板 | `.subgraph-panel`、`.subgraph-definition-row`、`.subgraph-instance-row`、`.enter-subgraph`、`.exit-subgraph`、`.subgraph-port-row`、`.subgraph-sample-row`（实现时按这些类名落地） |

放置节点：点击 `.module` 后，在 `.canvas-scroll` 上派发 `click`，`placeModule`（`1976`）会按坐标放置。框选多个节点：在空白处派发 `pointerdown`，在窗口上派发若干次 `pointermove` 形成矩形，再派发 `pointerup`，`finishSelection`（`1801`）按 `nodesInRect` 选中。接线：在输出端口按钮上派发 `pointerdown`（`beginWire` `1984`），在窗口上派发 `pointerup`，落点坐标取输入端口按钮的中心（`end` `2010` 用 `elementFromPoint` 找 `[data-input-node]`）。节点之间留出足够间距，避免卡片互相覆盖。

建议用例矩阵：

| 编号 | 目标 | 点击链 | 断言 |
| --- | --- | --- | --- |
| P0 | 双版本面板 | 打开页面，点击两个采样播放器条目各一次 | 新节点 `moduleVersion` 为 0.1.0 与 0.2.0；0.2.0 节点出现 `loop` 参数与 `start`／`stop` 端口 |
| P1 | 历史缺陷回归 | 打开 `v4-pilot.soundgraph.json` → 渲染 → 「导入子图」选 `definition-220.subgraph.json` → 渲染 → Ctrl+Z → 渲染 | 导入前后渲染都成功；`currentSampleBindings()` 与 `currentTrialSampleAssets()` 在导入前后相同；撤销后 WAV 与导入前逐字节一致 |
| P2 | 最小采样对照 | 打开只含宿主采样与输出的新夹具 → 渲染 → 导入定义（新实例未接线）→ 渲染 | 两次 WAV 逐字节一致；导入动作成功 |
| P3 | 普通画布封装 | 新建页面 → 放 sine 与 gain → 接线 → 框选两节点 → 点「封装子图」→ 确认对话框 | `currentTrialCatalog()` 长度 1；出现一份 call 实例；`trialMode=true`；试听与渲染成功 |
| P4 | 三类信号接线 | 放 `anae.lfo` 接 gain 的 modulation 输入；放 `anae.event-source` 接采样播放器 0.2.0 的 start；放音频链 | 图里三种 kind 的连接都存在；渲染成功；试听按钮可启动与停止 |
| P5 | 进入与退出内部编辑 | 右键 call 节点 → 「进入子图」→ 改内部节点参数 → 「退出并保存」 | 画布显示内部节点 ID；退出后主图节点数与连线不变；渲染结果随内部参数变化 |
| P6 | 端口与映射 | 进入内部 → 新增 `audioIn` 端口映射到内部 gain 输入 → 退出 → 主图放 sine 接 call 的 `audioIn` | 端口存在；连线成功；渲染成功 |
| P7 | 公开参数 | 定义里新增参数映射到内部 `frequency` → 退出 → 改实例参数 | 实例参数生效；WAV 频率变化符合预期 |
| P8 | 嵌套 | 用已有一份定义和普通节点一起封装成第二份定义（或内部视图放 call 节点）→ 展开渲染 | 依赖关系可查；递归定义被拒；渲染与平铺等价 |
| P9 | 内部采样 | 进入定义 → 放采样播放器 0.2.0 → 导入 `tests/fixtures/multimodal/footstep.wav` → 绑定 → 退出 → 主图接 event-source → 渲染 | 定义 `samples` 有槽位；渲染非静音；另存 v4 后干净页面重开同 SHA |
| P10 | 另存与重开 | 导出菜单 → 「导出 SoundGraph」→ 捕获下载 → 页面导航重新加载 → 打开下载文件 → 渲染 | 文件 `fileVersion=4`；定义与素材数量保持；WAV 同 SHA |
| P11 | 失败与回退 | 粘贴坏定义 `{"nodes":[null]}`；导入重复定义；对锁定节点封装；删除被引用定义 | 提示带路径；目录、图、修订不变；当前工程保留 |
| P12 | 撤销 | 封装后 Ctrl+Z；导入后 Ctrl+Z；内部编辑期间 Ctrl+Z；退出后主图 Ctrl+Z | 每次撤销后图、目录、实例数、渲染结果回到操作前 |
| P13 | 旧格式 | v1 → 普通打开；v2 → 普通打开；合法 v3 → 「子图试用」→ 另存；有损 v3 → 打开；旧 v4 采样工程 → 打开；新 v4 → 打开 | v1／v2 可渲染；v3 迁移后写 v4 且 WAV 与迁移前一致；有损 v3 被拒且当前工程保留；v4 原样重开 |

### 5.4 Node 层断言与命令

```powershell
cd <仓库根>   # work/anae-batch3-20261206

# 新点击探针（自启 vite 与隔离 Chrome；需要完全访问的 shell）
node work/batch3-20261206/tools/probe-m2r10-canvas.mjs

# 历史缺陷的 Node 级回归（不进浏览器，断言导入前后绑定与素材表）
node --test --test-isolation=none tests/anae-editor/subgraph-import-regression.test.ts

# 全量 Node 与专项
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
node --test --test-isolation=none tests/anae-editor/{module-palette,subgraph-workspace,trial-save,formal-project,subgraph-samples,subgraph-project}.test.ts

# 契约、类型、构建
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/typescript/bin/tsc --project packages/contracts/tsconfig.json
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor

# 离线 WAV 对照（formal 模式可直接吃 v4 工程文件）
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r10/render-input.json
node work/m2-r-07-09/tools/wav.mjs before.wav after.wav
```

历史证据与回归装置的复跑命令：

```powershell
node work/batch2-20261206/tools/probe-m2r13d-session.mjs   # 采样 v4 打开／另存／重开
node work/batch2-20261206/tools/tl-probe-sample-ui.mjs     # 历史缺陷同族探针
node work/m2-r-v4-default/probe/subgraphs.mjs              # 需外部起 dev 与 Chrome（ANAE_EDITOR／ANAE_CHROME）
node work/m2-r-v4-default/probe/assets.mjs
node work/m2-r-v4-default/probe/compatibility.mjs
```

### 5.5 证据目录与判读

- 探针输出：`work/batch3-20261206/evidence/m2r10/ui-session.json`（每一步的状态、目录大小、素材表键、WAV SHA）、`wav/*.wav`、`screens/*.png`（可选，CDP `Page.captureScreenshot`）。
- 失败样例单独落盘：`failure-*.json`，记录错误码、消息、点击前的图与目录快照，证明「失败保留当前工程」。
- 判定口径沿用第二批：渲染成功以 `engine.render` 返回 `ok` 且有 WAV 为准；声音一致优先逐字节，达不到时按 0.01% 样本与 1 LSB 容差，并同时保留逐字节读数；进程与端口清理看 `closeReport`。
- 预期拒绝的用例（有损 v3、坏定义、递归定义）可以放在同一探针里，但整批退出码会非 0，判读按 JSON 里的逐项布尔值，不按退出码。

## 6 M2-R-14 公共 SDK 最小接口清单

### 6.1 边界与原则

M2-R-10 只应通过公共 SDK 完成定义的创建、校验、编辑、实例化、导入导出与素材解析。渲染与试听仍走编辑器内部引擎，因为 `openTrialEngine` 是编辑器宿主能力，M2-R-14 的验收也不要求把编辑器引擎公开。建议 14 先交付下表 P0 部分，10 的封装与内部编辑依赖这些函数；P1 部分服务于 14 自身的「外部消费者重建代表图」验收。

约束：

- 纯函数优先，输入不修改，返回 `Result`，错误码沿用 `INVALID_SCHEMA`、`INVALID_GRAPH`、`UNKNOWN_MODULE`、`UNSUPPORTED_CAPABILITY`、`REVISION_CONFLICT`、`LOCKED_SCOPE`，消息带 JSON 路径或实例路径。
- 定义内容身份由 SDK 计算（把 `definitionContentId` 从 `subgraph-author.ts` 移入 SDK 或 soundgraph 公共入口），创建、复制、校验使用同一算法。
- 定义文件不保存会话 handle；采样槽只存内容身份。
- 编辑事务原子提交：端口、参数、采样槽、节点、连线的修改要么全部生效，要么全部拒绝。
- 嵌套校验必须显式传目录，缺目录时返回可定位错误，不静默放行。

### 6.2 P0 接口（M2-R-10 直接使用）

| API | 签名（建议） | 行为 | 主要错误 | 10 中的调用点 |
| --- | --- | --- | --- | --- |
| `listSubgraphs` | `(catalog: readonly SubgraphDefinition[]) => Result<readonly SubgraphSummary[]>` | 返回 `id`、`version`、`schemaVersion`、端口数、参数数、采样槽数、依赖引用；输入顺序稳定，便于面板与探针断言 | `INVALID_GRAPH`（目录重复版本） | 定义面板、探针目录断言 |
| `readSubgraph` | `(id: Id, version: Version, catalog) => Result<SubgraphDefinition>` | 精确版本读取，返回可编辑副本 | `UNKNOWN_MODULE` | 进入内部编辑 |
| `describeSubgraph` | `(definition, catalog) => Result<SubgraphDescription>` | 归一化端口与参数（`normalizeSubgraphDefinition` 结果加依赖与深度），给面板与调用方同一份描述 | `INVALID_GRAPH`、`UNKNOWN_MODULE` | 面板、端口表 |
| `createSubgraphFromSelection` | `(input: { graph, selectedIds, modules, catalog, options: { version, description?, schemaVersion?, ports?, publicParameters?, includeSamples? } }) => Result<SubgraphDefinition>` | 选区封装成 0.2.0 或 0.3.0；推导输入与输出端口、公开参数、采样槽；生成内容身份 ID；校验后返回 | `INVALID_GRAPH`（跨层、无出口、端口冲突、参数越界）、`UNSUPPORTED_CAPABILITY` | 封装（2.3） |
| `validateSubgraphDefinition` | `(definition, modules, catalog) => Result<void>` | 复用 soundgraph 校验，强制第三参目录 | 同现有 | 导入、封装、内部编辑保存 |
| `importSubgraphDefinition` | `(value: unknown, context: { existing: readonly SubgraphDefinition[], modules, catalog? }) => Result<SubgraphDefinition>` | JSON 或对象导入：结构校验、重复检查、嵌套依赖预检、采样槽合法性 | `INVALID_SCHEMA`、`INVALID_GRAPH`、`UNKNOWN_MODULE` | 导入定义 |
| `exportSubgraphDefinition` | `(definition) => Result<string>` | 规范化 JSON 文本，字段顺序稳定 | `INVALID_SCHEMA` | 导出定义 |
| `editSubgraphDefinition` | `(definition, edit: SubgraphDefinitionEdit, context: { modules, catalog }) => Result<SubgraphDefinition>` | 原子应用端口、参数、采样槽、节点、连线修改；返回新定义（ID 规则见 6.4） | `INVALID_GRAPH`、`UNSUPPORTED_CAPABILITY` | 内部编辑保存、端口与参数编辑 |
| `instantiateSubgraph` | `(definition, options: { layerId, parameters?, idFactory, position? }) => Result<{ operations: readonly GraphOperation[]; nodeId: Id }>` | 生成 `node.add` 操作，参数取定义默认值与覆盖值 | `INVALID_GRAPH` | 封装、导入放置实例 |
| `subgraphDependencyClosure` | `(catalog, roots: readonly DefinitionRef[]) => Result<readonly SubgraphDefinition[]>` | 计算传递依赖闭包并去重，供导入与保存使用 | `UNKNOWN_MODULE`、`INVALID_GRAPH`（环） | 导入、v3 迁移、保存 |
| `subgraphDependencies` | `(definition) => readonly DefinitionRef[]` | 列出直接依赖 | — | 面板依赖列、循环检查 |
| `subgraphInstances` | `(graph, catalog) => Result<readonly SubgraphInstanceInfo[]>` | 列出 call 节点、定义引用、参数、层与引用计数 | `UNKNOWN_MODULE` | 实例列表、删除定义前检查 |
| `resolveSubgraphSamples` | `(definition, lookup: (assetId: Id) => unknown) => Result<{ slots: readonly SubgraphSampleSlotInfo[]; missing: readonly Id[] }>` | 只做槽位到会话素材的解析，不读全局缓存；与 `resolveFormalProjectSampleUsage` 的规则一致 | `INVALID_GRAPH` | 导入、内部采样、保存前检查 |

### 6.3 P1 接口（M2-R-14 验收与外部消费者）

| API | 签名（建议） | 说明 |
| --- | --- | --- |
| `createSubgraphSession` | `(options: { core, renderer, catalog, assets? }) => Promise<Result<SubgraphSession>>` | 给外部消费者提供「带目录的渲染与试听」入口；内部等价于编辑器 `buildEngine` 的展开注入，渲染前校验必选端口与采样槽 |
| `applyDefinitionUpgrade` | `(definition, targetVersion, catalog) => Result<SubgraphDefinition>` | 定义版本升级与实例迁移策略，M2-R-14 卡要求；10 只在界面上暴露入口 |
| `copySubgraphDefinition` | `(definition, options: { version?, id? }) => Result<SubgraphDefinition>` | 独立复制产生新身份，供「另存为新定义」 |
| `lockSubgraphDefinition` | `(definition, scope) => Result<locked>` 或权限上下文参数 | 定义编辑权限；10 的锁集成放到后续阶段 |

类型建议放在 `packages/sdk/src/subgraph.ts` 并由 `packages/sdk/src/index.ts` 导出：

```ts
interface SubgraphSummary { id: Id; version: Version; schemaVersion: string; inputs: number; outputs: number; parameters: number; samples: number; dependencies: readonly DefinitionRef[]; }
type SubgraphDefinitionEdit =
  | { kind: "input.add" | "input.update" | "input.remove"; ... }
  | { kind: "output.add" | "output.update" | "output.remove"; ... }
  | { kind: "parameter.add" | "parameter.update" | "parameter.remove"; ... }
  | { kind: "sample.set" | "sample.remove"; ... }
  | { kind: "graph.apply"; operations: readonly GraphOperation[] };   // 内部节点与连线
interface SubgraphInstanceInfo { nodeId: Id; definition: DefinitionRef; layerId: Id; parameters: Readonly<Record<Id, number>>; }
```

### 6.4 定义身份与版本规则

M2-R-14 卡要求「定义升级影响与独立复制、实例修改、锁、修订冲突、幂等、原子失败、草稿应用和撤销」都有明确规则。M2-R-10 的内部编辑需要一个最小约定：

- 新建定义：ID 由内容身份生成（沿用 `subgraph-author.ts:171-173` 的算法），版本默认 `0.1.0` 或调用方指定。
- 原地编辑：内部编辑保存时建议保持 `id@version` 不变，所有引用方同时生效；界面在保存前提示「这份定义的 N 个实例会一起变化」。该选择把版本升级留给 M2-R-14 的 `applyDefinitionUpgrade`，10 只调用。
- 另存为新定义：复制出新 ID 或新版本，原定义不变；10 在面板提供「另存定义」。
- 删除定义：先查 `subgraphInstances` 与嵌套依赖，有引用时拒绝并列出引用位置。

如果 14 决定「编辑必须产生新版本」，10 的内部编辑保存路径改成「写新版本 + 逐实例迁移」，工作量与风险都会上升，需要 14 与 Developer A 先给出结论。建议在 14 的接口评审里冻结这一条。

### 6.5 SDK 未就绪时的临时边界

新增 `apps/anae-editor/src/subgraph-adapter.ts` 作为唯一接线点：

- 对外导出与 6.2 同名的函数；SDK 就绪时内部直接转调 `packages/sdk/src/index.ts`；未就绪时用 `subgraph-author.ts`、`subgraph-workspace.ts` 与 `packages/soundgraph/src/index.ts` 的组合实现，并写 `TODO(M2-R-14)` 标记。
- `App.vue` 与未来组件只 import 适配器，不直接 import `subgraph-author.ts` 的创作函数。
- 切换时只改适配器文件内部实现，调用点不动；用一个提交记录切换前后的函数对照。
- 评审举证：对 `apps/anae-editor/src` 做 import 扫描，确认创作与校验入口都指向适配器；引擎与纯视图函数可以继续用应用内部模块。

适配器里必须保留的兜底行为：导入/封装前的目录校验、采样槽解析、依赖闭包。三项都是防止「导入成功但保存丢定义」的关键路径，缺任何一项都不能以「SDK 未就绪」为由跳过。

## 7 风险与实施顺序

### 7.1 风险清单

| 编号 | 风险 | 可能性 | 影响 | 应对 |
| --- | --- | --- | --- | --- |
| R1 | 重建引擎再次漏传绑定，历史缺陷回归 | 中 | 高：采样工程失声 | 统一重建入口固定四参；Node 级绑定断言；P1／P2 点击回归；review 时检查所有 `openTrialEngine` 调用点 |
| R2 | 事件输入无法接线，多端口 call 导线坐标重叠 | 高（已存在） | 高：三类信号接线验收不通过 | 2.11 的端口行布局与事件落点修复；P4／P6 探针先写 |
| R3 | 撤销只覆盖图操作，目录变化留下半撤销状态 | 中 | 中：验收要求覆盖撤销 | `HistoryEntry` 增加目录快照；先恢复目录再执行图操作；失败整条回退 |
| R4 | 定义原地编辑改变所有引用实例，内容身份与版本语义未评审 | 高 | 高：影响格式与兼容 | 14 的接口评审冻结版本规则；10 按冻结结论接线；任务卡记录 MVP 限制 |
| R5 | v3 迁移丢定义或素材 | 中 | 高：旧文件损坏 | 复用 `migrateTrialToFormal` 的拒绝规则；迁移后立即校验并保留源文件；P13 覆盖合法与有损 v3 |
| R6 | 定义内部素材未注册或保存丢字节 | 中 | 高：重开失声 | 导入时逐个内容 ID 查会话素材；`definitionSampleAssetIds` 收集；16 MB 校验；P9／P10 |
| R7 | 嵌套依赖闭包不完整，重开 `UNKNOWN_MODULE` | 中 | 中：嵌套验收不通过 | 14 提供闭包 API；导入、封装、v3 迁移与保存统一调用；P8 |
| R8 | 双版本面板改动影响拖拽、复制粘贴与既有调用点 | 中 | 中：普通编辑回归 | `pendingModule` 类型变化用 grep 全量改；模块面板专项测试；P0 |
| R9 | M2-R-14 未就绪阻塞 10 的封装与内部编辑 | 高 | 高：排期 | 14 先交付 6.2 P0；10 用适配器分阶段；阶段 0 与阶段 1 的入口合并不依赖创作 API |
| R10 | `App.vue` 继续膨胀，样式改动波及既有界面 | 中 | 中：回归面大 | 新逻辑放 `subgraph-workspace.ts` 与 `SubgraphPanel.vue`；CSS 只加新类；按阶段提交 |
| R11 | 多端口卡片布局改动影响普通模块显示 | 中 | 中：视觉回归 | 只对 call 节点走新分支，普通节点保持原布局；截图对比 |
| R12 | headless 环境实时试听不可用 | 低 | 低：证据缺口 | 试听点击做尽力断言，失败时用离线渲染补证据并在报告里写明范围 |
| R13 | v4 不能保存定义内部布局，重开后节点位置丢失 | 低 | 低：体验 | 会话内布局加确定性网格；持久化需要格式评审，登记为遗留 |
| R14 | 定义编辑绕过节点锁与权限 | 低 | 中：权限语义 | MVP 在任务卡写明定义内部暂不接锁；后续跟 14 的权限上下文 |
| R15 | 旧读取器与旧格式回归失败 | 中 | 中：兼容性关口 | 沿用 13a 固定旧读取器矩阵；v1／v2／v3／v4 探针每次回归 |

### 7.2 建议实施顺序

阶段 0（0.5 到 1 天，先修缺陷与接线基础）

1. 写 P1／P2 点击探针与 `subgraph-import-regression.test.ts`，先把历史缺陷固化成可复跑证据。
2. 修双版本面板（第 4 章）与事件输入落点、端口行布局、`coords`、卡片高度（2.11）。
3. 回归旧 v4 采样工程、v1／v2／v3 分流，确认这些改动没有影响原有声音。

阶段 1（1 到 1.5 天，入口合并与工程读写）

1. 常显子图按钮，建立统一重建入口与四参约束。
2. 接 14 的 `createSubgraphFromSelection`、`importSubgraphDefinition`、`instantiateSubgraph`；封装与导入放置实例。
3. `saveProject` 统一 v4；v3 打开迁移到 v4；有损 v3 拒绝。
4. 验收：普通新建页面能封装、导入、另存 v4、干净重开；P3／P10／P13 通过。

阶段 2（1 到 1.5 天，查看与内部编辑）

1. 定义与实例面板；进入／退出内部编辑；主图快照恢复。
2. 内部图编辑走现有 `commit`；保存写回定义并重建主图。
3. 撤销的目录快照。
4. 验收：P5、P11、P12 通过。

阶段 3（1 到 1.5 天，端口、参数、嵌套与采样）

1. 端口与映射编辑、公开参数编辑。
2. 嵌套创建与依赖闭包。
3. 内部采样：解除 trial 拦截、写 0.3.0 槽位、注册素材、保存与重开。
4. 验收：P4、P6、P7、P8、P9 通过。

阶段 4（0.5 到 1 天，证据与回归）

1. 跑完整点击链与全部用例，补 WAV 对照与截图。
2. 全量 Node、Python 契约、类型检查、构建、旧读取器矩阵、v1／v2／v3／v4 回归。
3. 回填任务卡、PROGRESS、STATUS、契约候选章节与交付包。

### 7.3 验收自检（对齐卡片）

| 卡片验收项 | 证据 |
| --- | --- |
| 普通新建页面完成三类信号接线 | P4 探针 JSON 与 WAV |
| 进入子图修改内部节点和映射 | P5／P6 |
| 嵌套 | P8 与重开证据 |
| 内部采样 | P9 与 v4 保存重开同 SHA |
| 试听 | 试听点击状态或离线渲染替代说明 |
| 另存、干净会话重开 | P10 与下载文件字段断言 |
| 错误定位到实例或端口 | P11 失败样例 JSON |
| 导入子图后原有采样分路 WAV 一致 | P1／P2 |
| 撤销、失败回退 | P12 与失败样例 |
| v1／v2 读取、合法 v3 迁移、有损 v3 拒绝、现有 v4 回归 | P13 |

## 附录 A 关键函数行号索引

`apps/anae-editor/src/App.vue`

| 符号 | 行号 |
| --- | --- |
| 状态 `graph`／`graphId`／`trialMode`／`trialDefinitions`／`formalMode`／`trialEntryRequested` | `68-75` |
| `moduleGroups` | `572-576` |
| `queueEdit`／`apply`／`commit` | `633-684` |
| `restoreHistory` | `1640-1670` |
| `copySelection`／`pasteSelection` | `1677-1717` |
| `addModule` | `1929-1940` |
| `dropModule`／`placeModule` | `1975-1976` |
| `beginWire`／`end`／`disconnect` | `1984-2019` |
| `play`／`stop` | `2112-2151` |
| `saveProject` | `2266-2389` |
| `chooseFile`／`chooseTrialFile` | `2390-2395` |
| `exportSelectedSubgraph` | `2403-2422` |
| `openDefinitionDialog`／`importDefinitionText` | `2423-2512` |
| `chooseSample`／`importSampleFile`／`chooseRebind`／`rebindSampleFile` | `2591-2673` |
| `openTrialFile` | `2683-2736` |
| `openFormalFile` | `2742-2826` |
| `openFile` | `2828-2920` |
| 模板头部按钮与徽标 | `2938` |
| 模块面板模板 | `2940-2949`，模块按钮 `2944` |
| 节点卡片模板 | `2952-2988`，采样标签 `2954`，端口 `2956-2971`，参数 `2972` |
| 导入子图对话框 | `3096-3103` |
| 节点详情面板 | `3122-3143` |
| 右键菜单 | `3144-3151` |

`apps/anae-editor/src/engine.ts`

| 符号 | 行号 |
| --- | --- |
| baseDefinitions，sample-player 0.1.0／0.2.0 | `22-104`，`83`、`88-91` |
| `currentBindings`／`trialCatalog`／`trialActive`／`trialSampleAssets`／`activeExpandedBindings` | `111`、`137-146` |
| `trialSampleHandles`／`expandTrialGraph` | `169-206` |
| `planForExecution`／`buildPlanRenderer` | `234-309` |
| `sampleResolver`／初始图 | `317-328` |
| `buildEngine` | `330-362` |
| `openEngine`／`openTrialEngine`／`closePreviewContext` | `368-413` |
| `previewEngineFor`／`bindSampleNode`／`replaceSampleBindings`／`unbindSampleNodes`／`sampleForNode` | `421-441` |
| `currentSampleBindings`／`currentTrialSampleAssets`／`takeWav` | `442-449` |
| `analyzeDuration`／`analyzeExport` | `450-473` |

其余文件：

| 符号 | 位置 |
| --- | --- |
| `migrateTrialToFormal`／`serializeFormalProject`／`isFormalProjectText`／`migrateLegacyToFormal` | `formal-project.ts:44-107` |
| `definitionSampleAssetIds`／`remapDefinitionSampleAssets` | `formal-project.ts:114-149` |
| `resolveFormalProjectSampleUsage`／`parseFormalProject` | `formal-project.ts:169-302` |
| `serializeCandidateProject`／`parseCandidateProject`／`isCandidateProjectText` | `subgraph-project.ts:683-812` |
| `parseDefinitionValue`／`validateDefinitionModules` | `subgraph-project.ts:194-211`、`613-643` |
| `definitionFromSelection`／`validateImportedDefinition`／`definitionContentId` | `subgraph-author.ts:183-323`、`171-173` |
| `HistoryEntry`／`diffGraphs` | `history.ts:10-21`、`136-140` |
| 模块显示表／`groupModules` | `module-palette.ts:14-42`、`65-76` |
| `trialSaveBlocker`／`trialPasteBlocker` | `trial-save.ts:14-38` |
| `importSample`／`loadProjectAssets`／`findSampleByAssetId` | `samples.ts:140-166`、`200-274`、`50-53` |
| `serializeProject`／`parseProject`／`layoutForGraph`／`MAX_PROJECT_ASSET_BYTES` | `project-file.ts:218-288`、`8` |

## 附录 B 测试与夹具索引

| 文件 | 覆盖 | 与 M2-R-10 的关系 |
| --- | --- | --- |
| `tests/anae-editor/trial-engine.test.ts` | trial 引擎、call 图可编辑、失败保持 | 内部编辑引擎的模板 |
| `tests/anae-editor/subgraph-author.test.ts` | 0.1.0 封装、导入校验、路径错误 | 新封装函数要扩这一组 |
| `tests/anae-editor/subgraph-project.test.ts` | v3 读写、坏字段拒绝 | v3 迁移回归 |
| `tests/anae-editor/formal-project.test.ts` | v3 迁移、坏格式、v1／v2 迁移 | v3 打开路径 |
| `tests/anae-editor/formal-project-samples.test.ts` | 素材解析、别名、嵌套槽、16 MB | 内部采样与保存 |
| `tests/anae-editor/subgraph-samples.test.ts` | 0.3.0 校验、两实例展开、缺素材诊断 | 内部采样与展开 |
| `tests/anae-editor/nested-subgraphs.test.ts` | 嵌套校验、深度、参数复合、v4 重开 | 嵌套创建 |
| `tests/anae-editor/subgraph-control.test.ts`／`subgraph-events.test.ts`／`subgraph-ports.test.ts` | 控制、事件、端口映射 | 端口与接线 |
| `tests/anae-editor/module-palette.test.ts` | 分组、显示名、前缀 | 双版本面板 |
| `tests/anae-editor/trial-save.test.ts` | v3 保存与粘贴拦截 | v3 路径保留 |
| `tests/anae-editor/sample-binding.test.ts`／`sample-history.test.ts` | 按节点 ID 解析、绑定撤销 | 历史缺陷的 Node 级基础 |
| `tests/anae-editor/public-sdk-query.test.ts`／`sdk-handoff.test.ts` | 公共查询与引擎入口 | 14 的接口测试风格 |
| `tests/fixtures/handoff/v4-pilot.soundgraph.json` | 宿主采样加两份子图实例 | P1／P2 |
| `tests/fixtures/handoff/definition-220.subgraph.json`／`definition-330.subgraph.json` | 可导入的 0.1.0 定义 | P1／P3 |
| `tests/fixtures/handoff/multi-project.soundgraph` | v3 两份定义四实例 | P13 |
| `tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json`／`subgraph-v3-lossy.soundgraph.json` | 合法与有损 v3 | P13 |
| `work/batch2-20261206/evidence/m2r13d/inputs/canonical-v4.json` 等 | 0.3.0 内部采样工程 | P1／P9 |
| `work/m2-r-05-subgraph/{fixtures,results}` | v1／v2／v3／v4 历史夹具 | P13 |

## 附录 C 证据与探针路径

| 路径 | 内容 |
| --- | --- |
| `work/tech-leader-subgraph-ui/result.json` | 历史缺陷现场读数 |
| `work/batch2-20261206/brief/m2-r-11-13-design.md` | R7／R9 根因与修复建议 |
| `work/batch2-20261206/proposals/m2-r-13-sample-and-migration.md`／`m2-r-13b-sample-transport.md`／`m2-r-13c-sample-session.md`／`m2-r-13d-embedded-alias.md` | 采样与定义格式提案 |
| `work/batch2-20261206/evidence/{m2r13,m2r13b,m2r13c,m2r13d,m2r13e}/` | 采样、迁移、界面证据 |
| `work/batch2-20261206/tools/{tl-probe-sample-ui.mjs,tl-probe-embedded-alias.mjs,probe-m2r13d-session.mjs,probe-m2r13c-session.mjs}` | 界面探针 |
| `work/m2-r-07-09/tools/{harness.mjs,browser.mjs,render.mjs,wav.mjs,validate.mjs}` | 浏览器与 WAV 装置 |
| `work/m2-r-v4-default/probe/{subgraphs,assets,compatibility}.mjs` | v4 普通入口与旧格式探针 |
| `work/m2-r-v4-default/results-*/ui.json` | 32 项普通入口检查读数 |
| `docs/development/m2-r-second-batch-closeout-review.md` | 第二批批准与模块面板双版本记录 |
| `docs/contracts/soundgraph.md` | 定义 0.2.0／0.3.0 与第二批候选规则 |
| `docs/development/tasks/plan/m2-r-soundgraph.md:350-359` | M2-R-14 与 M2-R-10 卡面 |