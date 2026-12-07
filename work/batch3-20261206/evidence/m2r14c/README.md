# M2-R-14c 证据：v4 默认另存保留未迁移定义格式

2026-12-06 · Programmer 候选实现证据（task-25；本机无 git，未提交未推送）。

- 工作区：`work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b9d0ac444f3c67ce5439b4658a795643cd`）
- 复现来源：`docs/development/m2-r-third-batch-review.md` §M2-R-14c 与 `work/batch3-20261206/tools/tl-third-batch-contract-probes.mjs`
- 提案：`work/batch3-20261206/proposals/m2-r-14-public-subgraph-sdk.md` §11；10a 见 §12 与本目录同级 `../m2r10a/`
- 未改 `apps/anae-editor`、`subgraph-workspace.ts`（14b 由 lead 维护）、任务卡/STATUS/PROGRESS

## 0. 复跑命令（仓库根目录）

```powershell
# 固定旧读者副本（published 50cc31d7 / previous 2a0de26 的 .patched）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs

# 读取/另存/固定读者矩阵/展开图/素材与采样解析对照（12 个真实夹具）
node work/batch3-20261206/tools/m2r14c-preserve.mts

# Chrome formal 对照：原文件 vs 公共读→默认另存文件（8 对，48 kHz 单声道）
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14c/render-input.json
node work/batch3-20261206/tools/analyze-m2r14c.mts

# 专项测试（只 import packages 公共入口）
node --test --test-isolation=none tests/anae-editor/public-subgraph-sdk.test.ts
```

读数为实际运行结果：`m2r14c-preserve.mts` allOk（12/12）；`render.mjs` 退出 0，8 对 WAV 全部哈希相同，
`analyze-m2r14c.mts` `allPassed: true`；专项 35/35；全量 Node 695/695、Python 11/11、契约 TS/`vue-tsc`/`build:editor` 均 0。渲染装置默认端口被并行画布任务占用时，证据输入已配置备用
端口 `harness: {vitePort: 5293, chromePort: 9456}`，仍与占用者串行重试。

## 1. 缺陷与修复设计

第三批复验：`v4-pilot-original.json` 的内嵌定义是 0.1.0，已发布读者 `50cc31d7` 与固定读者 `2a0de26` 都接受；
公共 SDK 普通重写后定义变成 0.2.0，`50cc31d7` 返回 `INVALID_SCHEMA`。要求默认另存保留未迁移定义的文件形状与
Schema 版本，运行时归一视图继续可用；显式迁移另提案。

实现（`packages/sdk/src/project-v4.ts`、`packages/sdk/src/subgraph-types.ts`）：

- `parseV4Project` 仍返回**归一运行时视图**（0.1.0 → 0.2.0 端口视图，id/version/节点/连线/参数不变），
  同时把原始定义形状保存在 **in-memory provenance** `definitionFormats`：
  `Record<"id@version", { schemaVersion, rawDefinition }>`。只记录与原形状不同的定义（当前为 0.1.0）。
  该字段跟随 `V4Project`（仅内存）与 `SubgraphDocument`，可 JSON 克隆；`serializeV4Project` 不写出它。
- 默认 `documentToV4Project` / `serializeV4Project` 对**未迁移**定义按原始 schemaVersion/字段形状写出：
  0.1.0 保持顶层 `output`、`outputs[]` 无 `source`；0.2.0/0.3.0 原样（0.3.0 的 `samples[]` 保留）；
  `inputs[].targets` 仍是端点对象。写出按当前读取器规则校验后落盘，源文件不被修改。
- 显式迁移 API：`migrateDocumentDefinitions(document)` 丢弃 provenance，把 0.1.0 归一为等价 0.2.0 再写出；
  这是唯一会把旧定义变成新形状的公共入口。
- 定义被编辑时：新版本按归一形状写；原地仅 presentation 元数据（description；0.2.0/0.3.0 的端口
  displayName/description）可安全合并回原形状（写前校验归一视图不变）；0.1.0 的端口文本不可表示，仍要求显式新版本
  （`editSubgraphDefinition` 对 0.1.0 只允许 description 原地改）。结构修改必须新版本（14b 版本锁）。
- 工作区：state/snapshot/undo/readDocument 已由 14b 透传 `definitionFormats`；本卡专项测试验证
  `createSubgraphWorkspaceFromProject` 的 `readDocument()` 保留 provenance，并经公共写出仍为 0.1.0。
- 先前的 14a 写出选择（0.1.0 → 0.2.0）由本轮 14c 取代；14a 的兼容矩阵/证据已按保留规则重生成。

## 2. 固定读者与展开图矩阵（`preserve-matrix.json`，12/12）

固定读者：published `50cc31d7`（M2-R-07 发布版，只认 0.1.0 定义）、previous `2a0de26`（13 基线，认 0.1.0/0.2.0）、
current app reader。每项检查：公共读成功、默认写出、重读运行时视图与 provenance 相同、原始 schemaVersion 保留、
0.1.0 文件形状保留、文件不含 in-memory 字段、素材/定义采样槽/解析 handle 不变、现有 app reader 接受写出且展开图与原文相同。

| 夹具 | 原/写出 schemaVersion | published 原文/写出 | previous 原文/写出 | current 接受 | 展开图相同 | 素材/槽/handle 相同 |
| --- | --- | --- | --- | --- | --- | --- |
| `tests/fixtures/handoff/v4-pilot.soundgraph.json` | 0.1.0 / 0.1.0 | 接受/接受 | 接受/接受 | 是 | 是 | 是 |
| `tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json` | 0.1.0 / 0.1.0 | 接受/接受 | 接受/接受 | 是 | 是 | 是 |
| `work/m2-r-07-09/cases/legacy-project.json` | 0.1.0 / 0.1.0 | 接受/接受 | 接受/接受 | 是 | 是 | 是 |
| `work/m2-r-07-09/cases/chain-project.json` | 0.2.0 / 0.2.0 | 拒绝/拒绝（预期） | 接受/接受 | 是 | 是 | 是 |
| `work/m2-r-07-09/cases/empty-mixer-project.json` | 0.2.0 / 0.2.0 | 拒绝/拒绝（预期） | 接受/接受 | 是 | 是 | 是 |
| `.../m2r13/inputs/mixed-definitions-v4.json` | 0.2.0+0.3.0 / 同 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是 | 是 |
| `.../m2r13b/inputs/wrapped-independent-v4.json` | 0.3.0 / 0.3.0 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是 | 是 |
| `.../m2r13e/inputs/canonical-v4.json`（13e 两素材） | 0.3.0+0.2.0 / 同 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是 | 是 |
| `.../m2r13e/inputs/overlapping-v4.json`（13e 别名重叠） | 0.3.0+0.2.0 / 同 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是 | 是 |
| `.../m2r13c/inputs/nested-multilayer-v4.json` | 0.3.0+0.2.0 / 同 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是 | 是 |
| `.../m2r13c/inputs/stereo-multi-v4.json` | （无子图定义） | 接受/接受 | 接受/接受 | 是 | 是 | 是 |\n| `inputs/13d-embedded-alias-original.json`（13d 别名：assets/定义槽/绑定同为 `local-…`） | 0.3.0+0.2.0 = 同 | 拒绝/拒绝 | 拒绝/拒绝 | 是 | 是（别名形状保留；handle 一致） | 是 |

关键读数：0.1.0 夹具的默认写出被 published `50cc31d7` **接受**（修复前被拒绝）；所有夹具的 schemaVersion 集合与
原文一致；写出的 0.1.0 定义仍含顶层 `output` 且 `outputs[0].source` 不存在；`definitionFormats` 不出现在文件；
12/12 原文件字节在读写后不变（`sourceUnchanged: true`）。

## 3. Chrome WAV 对照（现有 app v4 reader 的 formal 模式）

每个 pair 渲染“原文件”和“公共读→默认另存文件”。设备：Chrome 158.0.8127.108 headless-new，离线 48 kHz 单声道，
0.6 s，`work/m2-r-07-09/tools/render.mjs`，退出 0；`analyze-m2r14c.mts` `allPassed: true`。

| pair | 原文件 sha256 | 写出文件 sha256 | 帧 | peak |
| --- | --- | --- | --- | --- |
| `v4-pilot-0.1.0` | `623773166daebb8a78120e6c7167f828498c39fac1ac4796b1080153003ae675` | 相同 | 28800 | 0.5491 |
| `m2r10-plan-mix-0.1.0` | `1f30d35daf3f524e9592a59cdd127ef687587cf0a910b01ccc9e19810673b206` | 相同 | 28800 | 0.4031 |
| `legacy-project-0.1.0` | `f54f2227a86c9ea17a92317c0b1b065c7624650f2e6f08c8050a8f5af1656071` | 相同 | 28800 | 0.7432 |
| `chain-0.2.0` | `f5094dcbdf0aa0730a4663b9afd4edc3690ed80e342ddcfcc20c387582ea2725` | 相同 | 28800 | 0.5140 |
| `wrapped-independent-0.3.0` | `ecfcd5f9bc2627bac03a31227b4cae8674ed82540ef12ef49face2a77840b9f2` | 相同 | 28800 | 0.3433 |
| `13e-canonical-two-assets` | `2b1e56cad60cee61a65cb89d78e868fb39f73caf472f05ba59f618a072763f6b` | 相同 | 28800 | 0.6433 |
| `13e-overlapping-alias` | `2b1e56cad60cee61a65cb89d78e868fb39f73caf472f05ba59f618a072763f6b` | 相同 | 28800 | 0.6433 |
| `13c-nested-multilayer` | `9c74929a814546ba…` | 相同 | 28800 | 0.2747 |

8/8 对原文件与默认另存 WAV 逐字节相同：保留旧定义形状的另存文件经现有 app reader 打开、展开与渲染后，
声音与原文件一致。13e 两素材/别名重叠工程与 13c 多层采样工程也保持素材闭包、采样槽与解析 handle 不变。

## 4. 文件

| 文件 | 内容 |
| --- | --- |
| `preserve-matrix.json` | 12 个夹具的读写、固定读者、展开图、素材/采样、源文件不变读数 |
| `inputs/` | 每个夹具的 original/written v4 JSON（可审计） |
| `render-input.json` | 8 对 Chrome formal 渲染任务（备用端口） |
| `wav/results.json` | 16 份 WAV 的 sha256/帧/peak 与引擎证据 |
| `wav-analysis.json` | 8 对 sha256 对照与 `allPassed` |
| `../m2r10a/` | 10a `definitionLayouts` 字段与旧读者读数 |

## 5. 未覆盖 / 边界

- 默认保留旧形状时，0.1.0 的端口 displayName/description 无法原地表示；这类编辑（或任何结构修改）需要显式新版本，
  与 14b 版本锁一致。
- 显式迁移（`migrateDocumentDefinitions`）会改变定义 schemaVersion，需 Developer A 批准其触发时机/提示。
- 工作区持久化由 lead 的 14b 接线；本卡测试验证公共 workspace `readDocument()` 已保留 provenance，若 14b 后续
  字段改名需同步。
- 固定读者矩阵中 published 对 0.2.0/0.3.0 的拒绝是既有历史边界（该发布版早于统一端口模型），不是本轮缺陷。
- `work/batch3-20261206/evidence/m2r10/saved/plan-subgraph-mix-revision-7-v4.soundgraph.json` 会被并行画布任务
  重存（本轮观测到其定义被改成 0.2.0），因此 14c 证据改用稳定的 `tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json`
  并注明该易变路径不用于判据。