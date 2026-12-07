# M2-R-10a 兼容提案：v4 可选 `definitionLayouts` 字段

2026-12-06 · 工作副本 `work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b`，本机无 git，未提交未推送） · 提案人 canvas-builder · 相关实现：task-25（SDK 字段，sdk-builder）、task-26（本提案的画布接线与证据） · 待 Developer A 评审

## 1 背景

M2-R-10 让普通画布可以进入定义内部编辑，但定义内部节点布局只保存在会话内；另存 v4 后干净页面重开，再进入同一 `id@version` 的坐标回到确定性网格（TL 探针 `preserved:false`，同版 (220,60) ≠ 拖动后 (341,147)）。v4 顶层 `layout` 只描述主图节点，格式中没有定义内部布局的位置。

M2-R-14 公共 SDK 已按本提案新增可选字段 `definitionLayouts`（task-25 已实现并测试；本任务只从 `packages/sdk` 公共入口使用，未改 packages）。

## 2 字段格式

```ts
export type DefinitionLayouts =
  Readonly<Record<"definitionId@version", Readonly<Record<localNodeId, { x: number; y: number }>>>>;

interface SubgraphDocument { readonly definitionLayouts?: DefinitionLayouts; /* ... */ }
interface V4Project         { readonly definitionLayouts?: DefinitionLayouts; /* ... */ }
```

v4 文件形状（顶层）：

```json
{
  "format": "anae-project",
  "fileVersion": 4,
  "graph": { },
  "layout": { "主图节点 id": { "x": 0, "y": 0 }, "$output": { "x": 1010, "y": 110 } },
  "nodeNames": { },
  "sampleBindings": { },
  "assets": [ ],
  "subgraphDefinitions": [ ],
  "definitionLayouts": {
    "anae.subgraph.user-abc@0.1.3": { "gain-1": { "x": 341, "y": 147 } }
  }
}
```

规则：

1. **键**：精确版本 `definitionId@version`；同一 id 的不同版本是不同键。
2. **值**：仅该定义的内部 localNodeId（定义 `nodes[].id`）→ 画布坐标 `{x,y}`（有限数）。`$output` 不属于定义内部布局；进入内部编辑时由画布用确定性网格/默认位置补齐。
3. **写出**：`serializeV4Project(document)` 仅在 map 非空时写该顶层字段；无该字段的工程写回不新增字段（字节级不引入 null/空对象）。
4. **读入**：`parseV4Project` 严格校验形状（对象、`@` key、每点只允许有限数 x/y），错误带 `definitionLayouts.<key>...` 路径；其它未知顶层字段仍按既有严格策略拒绝。
5. **版本隔离**：内部编辑保存会产生新版本（M2-R-10 语义），新版本写入自己的键；被编辑旧版本的键保持不变（旧版本不被覆盖）。重复保存时，每个新版本继承“当前画布”的移动后坐标，因此最新版本能恢复最后位置，旧版本保持各自历史坐标。
6. **主图布局独立**：`layout` 仍只保存主图与 `$output`；`definitionLayouts` 不包含主图节点，也不影响 `layout`。
7. **归一化**：打开文件后画布会把 map 做一次容错清洗（丢弃未知版本/未知 localNodeId/非法点），保存时按当前目录裁剪；SDK 读入本身是严格失败而非静默清洗。

## 3 旧读者实测（固定版本）

夹具：`tests/fixtures/handoff/v4-pilot.soundgraph.json` + 注入 `definitionLayouts`（`evidence/m2r10a/v4-pilot-with-definition-layouts.json`）。
固定读者来自 `work/batch2-20261206/evidence/m2r13/legacy-reader/.patched/`（`legacy-reader-m2r13.mjs` 生成，源文件哈希固定）：

| 读者 | `subgraph-project.ts` SHA-256 | 读取含字段 v4 | 其自身另存保留字段 |
| --- | --- | --- | --- |
| published `50cc31d7` | `a60f7189…ee5d53` | 接受（忽略未知顶层字段） | 否，保存丢弃 |
| previous `2a0de26` | `e0ea0394…a59a1` | 接受（忽略未知顶层字段） | 否，保存丢弃 |
| 当前 app v4 reader | — | 接受 | 其 project 形状不含该字段（画布经 SDK 读写） |
| 当前公共 SDK | — | 接受并往返一致 | 是 |

实测 JSON：`work/batch3-20261206/evidence/m2r10a/definition-layouts.json`（`allAccepted: true`）；夹具不/含字段 SHA-256 见同文件 `fixture`。

## 4 影响与回退

- **旧读者**：可读，不报错；但旧版自己另存会丢失内部布局（降级为确定性网格，不影响声音/结构）。这属于 additive wrapper 字段的经典“旧读者可读不可保留”，不是兼容性破坏。
- **旧工程**：不带该字段的 v4 工程行为不变；写回不新增字段。
- **声音**：布局是纯视图数据，`render` 不读取；本任务实测拖动内部节点前后 WAV SHA 一致（`layout-session.json` 的 `wavUnchangedByLayoutEdits`）。
- **主图**：`layout` 内容与坐标不变；重开主图节点位置与保存前逐项一致。
- **回退**：删除该字段不影响打开（退回网格布局）；SDK 已有字段为可选，画布端可单独回退为“会话内布局 + 网格兜底”。
- **v3/旧格式**：v3 迁移为内存 v4 时无该字段；按普通 v4 处理。v1/v2 不涉及定义布局。
- **未知字段策略**：不改变现有“未知顶层字段拒绝”的严格策略；本字段是唯一新增的可选顶层键。

## 5 验收证据（task-26）

| 项 | 读数 |
| --- | --- |
| TL 探针修复前 | `preserved:false`；项目顶层无 `definitionLayouts`；重开同版/新版本 (220,60) |
| TL 探针修复后 | 同版 0.1.0 保持 (220,60)（旧版本不被覆盖）；当前版本 0.1.3 重开恢复 (341,147)；项目顶层出现 `definitionLayouts`；探针 82/82 检查通过 |
| 画布补充探针 12/12 | 旧版网格 (220,60)、最新版恢复 (341,147)、再拖到 (399,181) 保存成 0.1.4、0.1.3 键不变、主图 layout 无内部 id、主图坐标不变、WAV 同 SHA、干净重开新版 (399,181)/旧版 (220,60) |
| Node 测试 | 新增 `definition-layouts.test.ts`（6 项：读取/版本隔离/保存写新键/裁剪/清洗/比较）与 adapter v4 往返/畸形拒绝 2 项；专项 39/39 |
| 全量 | Node 695/695；`vue-tsc` 0；`npm run build:editor` 0 |

## 6 请 Developer A 评审的问题

1. 是否批准把 `definitionLayouts` 作为 v4 wrapper 的正式可选 additive 字段（顶层、仅非空写出）？
2. 旧读者“可读但另存丢字段”是否接受为格式兼容边界（旧版编辑器不应回写新文件）？是否需要在契约文档注明“旧版另存会丢内部布局”？
3. 版本隔离语义是否确认：新版本写自己的键、旧版本键不被覆盖？（是否需要在 `applyDefinitionUpgrade`/复制定义时复制布局键？当前画布在每次保存时把当前画布布局写到新版本键，等价于“新版本继承当前画布”。）
4. 是否需要对 map 做目录裁剪（丢弃未知 version/nodeId）？当前画布保存时裁剪；SDK 读取严格、未知键格式正确但目录不存在的条目目前会被 SDK 接受——是否需要 SDK 级别跨目录校验？
5. `definitionLayouts` 是否需要进入 workspace `readDocument()`（14b/14c 已透传）与 v4 保存的差异比较/撤销语义？当前画布把布局当作视图状态，不进入主图撤销历史（内部编辑撤销独立）；请确认该边界。
6. 契约/文档更新归属：字段类型与 Schema 描述建议由 14 的契约章节汇总；本提案只提供实测与画布接线语义。

## 7 复跑

```powershell
# TL 布局探针（会写入 work/batch3-20261206/evidence/tl-layout-reopen.json）
node work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs
# 画布补充探针（版本隔离/主图/WAV/干净重开）
node work/batch3-20261206/tools/probe-m2r10a-layout.mjs
# 旧读者实测（需先有 .patched 副本）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
node work/batch3-20261206/tools/m2r10a-definition-layouts.mts
# 专项测试
node --test --test-isolation=none tests/anae-editor/{definition-layouts,subgraph-adapter,subgraph-workspace,module-palette,subgraph-import-regression}.test.ts
```