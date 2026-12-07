# M2-R-10 普通画布使用子图 · 证据

2026-12-06 · 工作副本 `work/anae-batch3-20261206` · 分支 `soundgraph` · 基线 `faf624b`
写范围：`apps/anae-editor/src/**`、`tests/anae-editor/**`、`work/batch3-20261206/{tools,evidence/m2r10,brief}`；本任务未修改 `packages/**`、`docs/**`。

## 0 结论

- 阶段 0–4 全部实现并经真实浏览器点击验证：`ui-session.json` 共 **82 项布尔读数全部为 true**（P0–P13 加旧格式冒烟）。
- 普通新建页面可以：封装选区为子图（0.2.0／含采样 0.3.0）、导入/导出定义、查看定义与实例面板、进入内部编辑（节点/连线/端口/公开参数/内部采样）并退出保存为主图新版本并显式升级实例、嵌套定义与递归拒绝、内部采样绑定与 v4 保存/干净重开（WAV 同 SHA）、撤销（图+目录快照）、失败保留、v1/v2/v3/v4 兼容矩阵。
- 历史缺陷「导入子图后宿主采样失声」：导入前后与撤销后 WAV 逐字节一致（`8c7c4dc9…4cacb6`），宿主绑定与定义素材表不变；Node 负例证明两参重建会清空绑定并让渲染报 `UNSUPPORTED_CAPABILITY / missing from this session`。
- 双版本面板：0.1.0「采样播放器」、0.2.0「采样播放器（事件起停）」可区分，放置节点版本正确，旧工程按节点 `moduleVersion` 打开。
- 离线复核：`render-input.json` → render.mjs formal 渲染的 WAV 与页面渲染 `wav/p10-reopened.wav` **逐字节一致**（48044 字节 / 24000 帧）。

复跑命令：

```powershell
cd work/anae-batch3-20261206
node work/batch3-20261206/tools/probe-m2r10-canvas.mjs          # 完整 P0–P13 点击探针（自启 vite 5193 + 隔离 Chrome 9356）
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r10/render-input.json
node work/m2-r-07-09/tools/wav.mjs work/batch3-20261206/evidence/m2r10/offline-render/p10-reopened-formal.wav work/batch3-20261206/evidence/m2r10/wav/p10-reopened.wav
node --test --test-isolation=none tests/anae-editor/{module-palette,subgraph-workspace,subgraph-import-regression,subgraph-adapter}.test.ts
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor
```

探针用 `Emulation.setDeviceMetricsOverride(1440×1000)` 固定工作台视口（默认 800×600 会把画布挤成 90px 高，端口中心不可命中）；这是装置设置，不改变产品代码或读数含义。harness 日志写在 `evidence/m2r10/harness-logs/`。

## 1 点击证据读数（`ui-session.json`）

| 编号 | 检查 | 关键读数 |
| --- | --- | --- |
| P0 | 双版本面板 | 两个条目名称分别「采样播放器」「采样播放器（事件起停）」；点击放置的节点 `moduleVersion` 0.1.0／0.2.0；0.2.0 节点有 `start`/`stop` 事件端口（可命中、共享 22px 行高）与 `loop` 参数；渲染成功 SHA `6f45f339…f01f37` |
| P1 | 历史采样失声回归（v4-pilot） | 打开→导入 `definition-220`→Ctrl+Z 三步 WAV 均 `8c7c4dc9…4cacb6`（逐字节一致）；宿主绑定 `sample-main→d7e7efca…` 全程不变；目录 1→2→1（撤销恢复目录快照）；节点 6→8→6 |
| P2 | 最小宿主采样对照 | 导入前后 WAV 均 `8267df0a…b6c5d9`；绑定不变 |
| P3 | 普通画布封装 | 新页面放 sine+gain→接线→框选→「封装子图」：目录 1 份定义，原 2 节点替换为 1 个 call 实例，徽标「子图工程」，渲染成功（峰值 19661 非静音） |
| P4 | 三类信号接线 | sine→gain（audio）、LFO→gain.modulationIn（control）、event-source→sample-player0.2.0.start（event）三种连接同时存在；渲染成功；试听按钮可启动并停止 |
| P5 | 内部编辑往返 | 进入内部视图（徽标「正在编辑 …」）→ 内部加 delay 并接线 → 退出保存：主图节点集不变、目录新增 1 个版本（2 份）、渲染 SHA 由 `9ca531a7…` 变为 `9d3cd2ec…` |
| P6 | 端口与映射 | 内部新增 `audioIn1`（audio，映射内部 pan.audioIn）→ 退出保存为新版本并升级实例；call 卡片出现该端口；主图 sine 接上 `audioIn1`；渲染成功 |
| P7 | 公开参数 | 定义新增公开参数 `timeMs`（映射内部 delay）→ 实例参数 200→100：渲染 SHA `9d3cd2ec…`→`6d9cb601…`，声音随实例参数变化 |
| P8 | 嵌套与递归 | 把 call 实例再封装成第二份定义，其 `nestedModules` 含第一份定义版本；内部视图尝试调用自身被拒（「不能把定义 … 调用自身，会形成递归子图」），内部节点数不变，放弃修改后主图不变 |
| P9 | 内部采样 | 内部放 sample-player 0.2.0→绑定 `tests/fixtures/multimodal/footstep.wav`→退出保存：定义升级为 schema 0.3.0、`samples` 1 槽、会话定义素材 1 份；主图渲染成功且非静音（峰值 23074） |
| P10 | 另存 v4 与干净重开 | 导出 `anae-editor-revision-13-v4.soundgraph.json`：`fileVersion=4`、6 份定义、1 份内嵌素材；新页面打开后 WAV 与保存前同 SHA `a7e93272…`；离线 formal 渲染与页面渲染逐字节一致 |
| P11 | 失败与回退 | 坏定义被拒（INVALID_SCHEMA 带定位）；重复定义被拒（INVALID_GRAPH）；锁定节点封装被拒（LOCKED_SCOPE）；删除被引用定义被拒并点名 2 个实例；四次操作后目录/图保持不变（`failure-p11-*.json`） |
| P12 | 撤销 | 封装后 Ctrl+Z：目录 1→0、节点恢复 2、渲染可用；导入后 Ctrl+Z：目录 1→0；内部编辑加节点后 Ctrl+Z：内部图 3→2 且随后放弃修改不污染主图 |
| P13 | 旧格式矩阵 | v1 正常打开渲染（`07a0bc2d…`）；v2 正常打开渲染（`b797bfa4…`）；合法 v3「子图试用」渲染（`97aea30a…`）并另存为 v4（`fileVersion=4`，1 份定义）；有损 v3 被拒（「候选格式不支持素材采样节点」）且当前工程保留；v4 由 P1/P10 覆盖 |
| legacy | 阶段 0 冒烟 | v1/v2 打开不产生子图徽标；v3 试用徽标出现且状态含「迁移为 v4 内存工程」 |

WAV 共 21 个在 `wav/`；截图见 `screens/`（双版本面板、封装、三类信号）；导出工程归档在 `saved/`。

## 2 实现摘要

### 2.1 新增/修改文件

| 文件 | 内容 |
| --- | --- |
| `apps/anae-editor/src/subgraph-adapter.ts`（新） | M2-R-14 公共 SDK 唯一接线点：`wrapSelectionForEditor`（封装）、`importDefinitionValue`（导入校验：目录+嵌套+环+采样槽）、`documentForSave`/`serializeProjectForSave`（v4 保存、素材闭包、缺失素材拒绝）、`openV4ProjectObject`/`openV4ProjectText`（SDK 读 v4 + SDK 素材解析，SDK 读形状缺口时回退 app v4 reader）、`rebuildEditorEngine`（统一四参重建入口，历史失陷缺陷不变式）、`saveEditedDefinition`（内部编辑→新版本+实例升级计划）、`definitionToGraph`/`graphToDefinition`、`cycleBlocker`、`definitionDeleteBlocker`、`instanceViews`、布局与素材辅助 |
| `apps/anae-editor/src/SubgraphPanel.vue`（新） | 定义列表（schema/端口/参数/采样/依赖/实例数、进入内部编辑/导出定义/删除定义）、实例列表（选中节点）、内部编辑区（端口增删/映射、公开参数增删/目标、内部采样绑定/移除、退出保存/放弃） |
| `apps/anae-editor/src/subgraph-workspace.ts`（新，阶段 0） | 端口行布局纯函数与 call 卡片高度；与模板和 `coords` 共用 |
| `apps/anae-editor/src/module-palette.ts` | 版本感知显示（0.1.0/0.2.0 采样播放器不同名称与提示） |
| `apps/anae-editor/src/engine.ts` | `reopenTrialEngine`（四参重建）；阶段 0 起所有重建经适配器统一入口 |
| `apps/anae-editor/src/history.ts` | `HistoryEntry.catalog`：目录 before/after 快照，撤销/重做与图操作同一事务 |
| `apps/anae-editor/src/App.vue` | 常显「封装子图/导入子图/子图面板」；统一 v4 保存路由（含定义/素材一律 v4，保留显式 v3 候选导出）；v3 打开迁移为 v4 内存工程；内部编辑状态机（主图快照、独立撤销栈、退出新版本+显式升级实例）；撤销恢复目录；三类接线与事件落点；面板与保存失败保留 |
| `apps/anae-editor/src/style.css` | 端口行、面板、编辑徽标、隐藏文件输入样式 |
| `tests/anae-editor/module-palette.test.ts` | 双版本分组/顺序/显示名/版本解析 |
| `tests/anae-editor/subgraph-workspace.test.ts`（新） | 端口行号/行中心/参数偏移/call 卡片高度/高表头偏移 |
| `tests/anae-editor/subgraph-import-regression.test.ts`（新） | 导入前后绑定与素材表不变、导出时长不变；两参重建负例；撤销目录；最小工程；失败重建保留当前引擎 |
| `tests/anae-editor/subgraph-adapter.test.ts`（新） | 封装（含 0.3.0 采样槽）、导入校验定位、定义↔内部图往返、采样槽、递归检查、删除阻塞、v4 保存素材闭包与缺失素材拒绝 |

### 2.2 设计取舍

- 内部编辑保存采用「同 id 新 patch 版本 + 显式升级受影响实例」（`copySubgraphDefinition` 语义的新版本），旧版本保留在目录中，未升级的实例继续可解析；破坏连接兼容的修改会先被 `planDefinitionUpgrade` 的 breaking 列表拒绝并留在内部视图。
- 主图与目录的撤销在同一历史条目里（`catalog` 快照），撤销先按当前目录移除引用、再以目标目录重建，重做反向；任一重建失败整条撤销拒绝、工程保持。
- 历史失陷缺陷的不变式固化在适配器 `rebuildEditorEngine`：所有换图/换目录动作固定四参调用 `openTrialEngine`，携带当前宿主采样绑定与定义内部素材。
- 保存统一走 `serializeProjectForSave`：内嵌素材闭包由内容 id 计算，缺失时拒绝保存并保留当前工程；普通 v1/v2 功能工程仍写历史 0.2.0 `.soundgraph`。
- 0.1.0 定义保持冻结形状读写；内部编辑只对 0.2.0/0.3.0 定义开放（与 SDK 语义一致）。

## 3 Node／类型／构建读数

| 检查 | 结果 |
| --- | --- |
| 全量 Node 测试 | 676 项通过、0 失败（含新增 31 项阶段专项） |
| `vue-tsc --noEmit` | 退出码 0 |
| `npm run build:editor` | 退出码 0（vite >500kB chunk 警告为既有产物提示） |
| 探针 | `node work/batch3-20261206/tools/probe-m2r10-canvas.mjs` 退出码 0，82/82 检查通过 |
| 离线对照 | formal 渲染 `offline-render/p10-reopened-formal.wav` 与页面 `wav/p10-reopened.wav` 逐字节一致 |
| 历史证据 | 失败样例 `failure-p11-*.json`、`failure-p13-lossy-v3.json`；读数 `ui-session.json`、`renders.json`、`render-input.json` |

## 4 M2-R-14 SDK 缺口（已在适配器写兼容层，未改 packages/**）

1. `parseV4Project` 的 v4 形状检查要求所有 schema 版本的 `outputs[].source`，但已批准的 0.1.0 定义用独立 `output` 端点：打开时适配器把 `output` 镜像进 `outputs[].source` 供 SDK 读，保存后剥回 0.1.0 形状。
2. 同一形状检查把定义输入映射 `{nodeId, portId}` 判为未知字段 `portId`。适配器先试 SDK reader，失败时回退 app 已评审的 v4 reader 读结构，再用 SDK `resolveV4ProjectSamples` 解析素材（该回退在报告 diagnostics 中登记）。
3. `copySubgraphDefinition` 单独校验定义，嵌套调用会被拒；适配器改为「克隆 + 新版本 + 全目录 document 校验」。
4. 仍缺（本地已绕过或未用）：公开的 `validateSubgraphDefinition(definition, modules, catalog)`、`importSubgraphDefinition`、`exportSubgraphDefinition`、定义级 `resolveSubgraphSamples`、`instantiateSubgraph`；目前导入校验用临时 document + `validateSubgraphDocument` 实现，放置用 `wrapSelection`/`subgraphCallNode`，槽位解析在适配器内扫描。

## 5 已知限制 / 未覆盖

1. 定义内部布局持久化：M2-R-10 阶段只在会话内记忆；**M2-R-10a（task-26）已补齐**——v4 顶层可选 `definitionLayouts`（SDK task-25 字段 + 画布接线），见 `../m2r10a/{README.md,layout-session.json,tl-after.json}` 与 `../proposals/m2-r-10a-definition-layouts.md`。旧读者可读但另存会丢该字段（兼容提案登记）。
2. 定义编辑权限/锁未接（简报 R14）：MVP 不检查定义锁。
3. 内部编辑只能在主图退出后撤销；内部编辑期间的撤销不并入主图历史（简报 R3 约定），主图历史在进入前快照、退出后恢复。
4. 试听证据采用页面按钮状态 + 离线渲染替代（headless 实时音频不可听，简报 R12）。
5. 事件徽章文案对 0.2.0 采样播放器显示端口 id `start`/`stop`（`eventAction` 仅映射 open/close），与时间线事件目标标签一致，未在本任务扩展文案。
6. 探针的 v3 合法迁移另存只断言 `fileVersion=4` 与定义数；完整旧读取器矩阵沿用第二批固定证据（`work/batch2-20261206/evidence/m2r13/legacy-reader/`）。