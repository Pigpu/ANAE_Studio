# M2-R-10a 证据：子图内部布局 v4 往返

2026-12-06 · 工作副本 `work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b`，本机无 git，未提交未推送） · 任务 task-26（canvas-builder） · 写范围 `apps/anae-editor`、`tests/anae-editor`、`work/batch3-20261206/{tools,evidence/m2r10a,proposals}`

本目录包含两段证据：

- **SDK 字段**（task-25，sdk-builder）：`definition-layouts.json`、`v4-pilot-with-definition-layouts.json`、`README-sdk-field.md`（原 README 原样保留）。
- **画布接线与往返**（task-26，本文件）：TL 探针修复前后读数、画布补充探针、版本隔离/主图/WAV/干净重开、旧读者实测引用。

## 0 结论

- TL 布局探针：修复前 `preserved:false`（重开同版/新版本都回 (220,60)，v4 顶层无 `definitionLayouts`）；修复后探针退出码 0、82/82 检查通过，v4 顶层出现 `definitionLayouts`，当前版本 0.1.3 干净重开恢复移动后的 (341,147)，旧版本 0.1.0 保持 (220,60)（版本隔离）。
- 画布补充探针 12/12：旧版网格 (220,60)、最新版恢复 (341,147)、再拖到 (399,181) 保存为新版本 0.1.4、0.1.3 键不变、主图 `layout` 不含内部节点 id、主图 DOM 坐标不变、拖动前后 WAV 同 SHA、干净重开新版 (399,181) / 旧版 (220,60)。
- 旧读者（published `50cc31d7`、previous `2a0de26`）**接受**含字段文件（忽略未知顶层字段），但它们自己另存会丢弃该字段；当前公共 SDK 与画布完整往返。见 `definition-layouts.json`（`allAccepted:true`）与兼容提案。
- Node 695/695、`vue-tsc` 0、`npm run build:editor` 0；M2-R-10 原有 82/82 点击检查仍通过（TL 探针本轮全部跑完）。

## 1 复跑

```powershell
cd work/anae-batch3-20261206

# TL 布局探针（自启 vite/Chrome；写 ../evidence/tl-layout-reopen.json）
node work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs

# 画布补充探针（读 TL 保存的 v4；写 layout-session.json / screens / saved）
node work/batch3-20261206/tools/probe-m2r10a-layout.mjs

# 旧读者实测（固定读者副本由第二批工具生成）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
node work/batch3-20261206/tools/m2r10a-definition-layouts.mts

# 专项测试
node --test --test-isolation=none tests/anae-editor/definition-layouts.test.ts tests/anae-editor/subgraph-adapter.test.ts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/module-palette.test.ts tests/anae-editor/subgraph-import-regression.test.ts

# 全量/类型/构建
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor
```

探针使用 1440×1000 的模拟视口（默认 800×600 会把画布压到约 90px，端口/节点中心不可命中）。`evidence/m2r10a/harness-logs/` 是探针日志。

## 2 TL 探针读数（布局部分）

TL 探针复制：`work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs`；读数 JSON 为 `../tl-layout-reopen.json`，本目录归档为 `tl-before.json`（修复前复现）、`tl-after.json`（修复后）、`tl-original-before.json`（TL 第三批原始读数）。

| 读数 | 修复前 | 修复后 |
| --- | --- | --- |
| 拖动前 | (220,60) | (220,60) |
| 拖动后 | (341,147) | (341,147) |
| 同会话再进入旧版本 | (341,147) （旧版本被覆盖） | (220,60)（旧版本保持） |
| 干净重开同版本 0.1.0 | (220,60) | (220,60) |
| 干净重开当前版本 0.1.3 | (220,60) ❌ | (341,147) ✅ |
| v4 顶层字段 | 无 `definitionLayouts` | 有 `definitionLayouts` |
| 探针 82 项检查 | 布局读取失败前已跑完 | 82/82 通过，退出码 0 |

说明：TL JSON 的 `preserved` 布尔比较的是“移动后坐标”与 `definition.reopenedSameDefinitionVersion`（保存前的 **旧版本 0.1.0**）。按任务要求的版本隔离语义，旧版本键必须保持不变，因此该布尔在修复后仍为 false；正确的验收读数是 `reopenedNewVersion`（当前版本 0.1.3 = 341,147，旧版本 0.1.0 = 220,60）。`layout-session.json` 用独立断言把这两条语义分开记录（`cleanReopenNewVersionLayout` / `cleanReopenOldVersionLayout`）。

## 3 画布补充探针读数（`layout-session.json`，12/12）

输入：TL 探针保存的 v4（`saved/anae-editor-revision-13-v4.soundgraph.json`，含 `definitionLayouts` 0.1.1/0.1.2/0.1.3 与嵌套定义版本，旧版 0.1.0 无键）。

| 检查 | 读数 |
| --- | --- |
| `oldVersionKeepsOriginalGrid` | 进入 0.1.0：gain (220,60)（确定性网格） |
| `latestVersionRestoresMovedLayout` | 进入 0.1.3：gain (341,147)（v4 字段恢复） |
| `newVersionHasDraggedLayout` | 再拖到 (399,181) 退出保存 → 新版本 0.1.4 键内 gain = (399,181) |
| `latestVersionLayoutUnchanged` | 0.1.3 键保持 (341,147)（旧版本不被覆盖） |
| `oldVersionStillAbsentOrUnchanged` | 0.1.0 仍无键（未被新保存写入） |
| `savedProjectKeepsMainLayoutOnly` | v4 `layout` 仅主图 `osc/osc-…/call-…/$output`，无任何内部 localNodeId |
| `mainGraphPositionsUnchanged` | 保存前后主图 DOM 坐标逐项一致 |
| `wavUnchangedByLayoutEdits` | 拖动/保存前后 WAV SHA 相同（布局不影响声音） |
| `cleanReopenNewVersionLayout` | 新页面重开进入 0.1.4：gain (399,181) |
| `cleanReopenOldVersionLayout` | 同页进入 0.1.0：gain (220,60) |
| `cleanReopenMainPositionsUnchanged` | 重开后主图坐标与保存前一致 |
| `pageWavMatchesTlReading` | 页面重开渲染 SHA 与 TL P10 读数一致 |

`definitionLayouts` 键集合（保存后）：`…@0.1.1、0.1.2、0.1.3、0.1.4` 与嵌套定义版本；**不含** 0.1.0（旧版本从未移动/保存过布局）。截图：`screens/m2r10a-versions-panel.png`；保存文件：`saved/anae-editor-revision-13-v4.soundgraph.json`。

## 4 实现摘要

| 文件 | 状态 | 内容 |
| --- | --- | --- |
| `apps/anae-editor/src/definition-layouts.ts` | 新增 | `DefinitionLayouts` 画布侧纯函数：`definitionLayoutKey`、`layoutForDefinition`（读单版本、深拷贝）、`withDefinitionLayout` / `layoutAfterSave`（写新版本键、不动旧键）、`pruneDefinitionLayouts`（保存时按目录/节点裁剪、丢弃非法点）、`sanitizeDefinitionLayouts`（打开时容错清洗）、`sameDefinitionLayouts` |
| `apps/anae-editor/src/subgraph-adapter.ts` | 修改 | 切到 SDK 原生字段：`OpenedProjectState.definitionLayouts`（来自 `parseV4Project().project.definitionLayouts`）、`SaveState.definitionLayouts`（非空时写入 `SubgraphDocument`，由 SDK 只在非空时落盘）；删除 M2-R-10 阶段对 0.1.0 定义/输入映射的临时 mirror/strip 兼容层（14c 后公共 SDK 已直接接受这些文件，此前兼容层会干扰原生字段），保留“SDK reader 拒绝时回退 app v4 reader”并在回退时读取原始 JSON 的 `definitionLayouts`；`definitionLayouts` 路径的错误不触发回退（严格读失败） |
| `apps/anae-editor/src/App.vue` | 修改 | `definitionLayouts` 状态改为 v4 字段形状；打开 v4 时清洗恢复；进入内部编辑按版本布局（缺失/部分缺失用确定性网格补齐，并补齐 `$output` 卡）；退出保存把当前画布布局写到**新版本**键，旧版本键不变；保存工程时按目录裁剪后随 SDK 文档写出；v1/v2 打开仍清空 |
| `tests/anae-editor/definition-layouts.test.ts` | 新增 | 6 项：版本读取/深拷贝、单版本写入、保存写新键且旧键不变、裁剪、容错清洗、比较 |
| `tests/anae-editor/subgraph-adapter.test.ts` | 修改 | 追加 2 项：`definitionLayouts` 经公共 v4 字段往返（含主图 `layout` 保持、无字段文件不新增字段）；畸形定义布局被定位拒绝 |
| `work/batch3-20261206/tools/probe-m2r10a-layout.mjs` | 新增 | 画布补充探针（12 项断言，独立验证版本隔离/主图/WAV/干净重开） |
| `work/batch3-20261206/proposals/m2-r-10a-definition-layouts.md` | 新增 | 字段格式、旧读者实测、影响/回退、评审问题 |

未改 `packages/sdk`（字段由 task-25 实现）、`docs/**`、`subgraph-workspace.ts`（14b/lead）。

## 5 旧读者实测

见 `definition-layouts.json`（`allAccepted:true`）：

| 读者 | 读取含字段 v4 | 自身另存保留字段 | 备注 |
| --- | --- | --- | --- |
| published `50cc31d7` | 接受 | 否 | 忽略未知顶层字段；保存丢弃 |
| previous `2a0de26` | 接受 | 否 | 同上 |
| current app reader | 接受 | 否（project 形状不含该字段） | 画布经 SDK 读写该字段 |
| 当前公共 SDK | 接受并往返一致 | 是 | `parseV4Project` 严格校验 key/point，错误带 path；空 map 不写出 |

结论：该字段是 additive wrapper 字段，旧读者“可读但不可保留”，不构成旧文件不可读；旧编辑器另存新文件会丢内部布局需在契约文档标注（提案 §4/§6）。

## 6 测试与构建读数

| 检查 | 结果 |
| --- | --- |
| 专项（definition-layouts / adapter / workspace / palette / import-regression） | 39 项通过 |
| 全量 Node | 695 项通过、0 失败 |
| `vue-tsc --noEmit` | 退出码 0 |
| `npm run build:editor` | 退出码 0 |
| M2-R-10 点击检查 | TL 探针 82/82 通过（历史失声、双版本、内部编辑、v4 另存/重开、v1/v2/v3 兼容均未回归） |

## 7 未覆盖 / 限制

1. 旧读者自身另存会丢 `definitionLayouts`（格式兼容边界，提案中登记，不是本任务 bug）。
2. 定义内部布局不进入主图撤销历史（内部编辑撤销独立，主图快照恢复）；与 M2-R-10 既有边界一致。
3. 布局是视图数据：不参与声音/WAV、不影响主图 `layout`；v3 迁移为内存 v4 时无定义布局。
4. 画布对打开文件的布局做容错清洗（丢弃未知版本/节点/非法点）；SDK 读入仍是严格校验，两者分工在提案 §2/§6 记录。
5. TL 探针 `preserved` 布尔按“新旧版本隔离”语义在修复后仍为 false；正确读数见 §2 说明与 `layout-session.json`。

## 8 文件

- `tl-before.json` / `tl-after.json` / `tl-original-before.json`：TL 布局读数（修复前复现 / 修复后 / TL 第三批原始）
- `tl-before-run.log` / `tl-before-run-2.log` / `tl-after-run.log`：TL 探针运行日志
- `layout-session.json`：画布补充探针读数（12 项）
- `saved/anae-editor-revision-13-v4.soundgraph.json`：重开/保存往返的 v4 文件（含 `definitionLayouts`）
- `screens/m2r10a-versions-panel.png`：重开后的定义/版本面板截图
- `definition-layouts.json`、`v4-pilot-with-definition-layouts.json`、`chain-project-with-definition-layouts.json`、`README-sdk-field.md`：SDK 字段与旧读者证据（task-25）
- `harness-logs/`：harness vite/Chrome 日志