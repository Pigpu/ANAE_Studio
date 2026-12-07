# M2-R-14c 提案：默认 v4 另存保留未迁移定义格式

2026-12-06 · Programmer · 候选，待 Developer A 评审 · 复验记录 [m2-r-third-batch-review](../../../docs/development/m2-r-third-batch-review.md)

## 1. 问题

已批准 v4 工程可以内嵌 `0.1.0`／`0.2.0`／`0.3.0` 定义。Tech Leader 复验发现：公共 SDK 读取 `v4-pilot-original.json` 后按普通默认另存，会把 0.1.0 定义写成 0.2.0；已发布读者 `50cc31d7`（早于统一端口模型，只认 0.1.0 定义）因此返回 `INVALID_SCHEMA: subgraphDefinitions[0].schemaVersion must be 0.1.0`，原文件本来可打开。当前读者展开图与 WAV 等价，但“已发布读者能重新打开原本支持的工程”被破坏。

## 2. 规则（候选）

- 公共读取仍返回**归一运行时视图**（0.1.0 的顶层 `output` 归一为 `outputs[0].source`，`targets` 端点化；0.2.0/0.3.0 原样），现有调用方语义不变。
- 读取同时把未迁移定义的原始 schemaVersion/字段形状记录为 in-memory provenance `definitionFormats: Record<"id@version",{schemaVersion, rawDefinition}>`；该字段只存在于内存文档，可 JSON 克隆，经 workspace state/snapshot/undo/readDocument 透传，**不写进 v4 文件**。
- 默认 `documentToV4Project` / `serializeV4Project`：对未被显式迁移的定义按原 schemaVersion 与形状写出；0.1.0 保持顶层 `output`、`outputs[]` 无 `source`，0.2.0 原样，0.3.0 保留 `samples[]`。不含 provenance 的新定义按当前归一形状写。
- 只有显式 `migrateDocumentDefinitions(document)` 才丢弃 provenance、把 0.1.0 归一为语义等价的 0.2.0 写出；迁移触发与提示留 Developer A 决定。
- 0.1.0 定义允许 description 原地展示编辑并合并回原 shape；端口文本/结构修改要求显式新版本（与 14b 版本保护一致）。
- 不带 `definitionLayouts` 等新字段的文件默认写回不新增字段；严格未知字段策略不变。

## 3. 实测（`evidence/m2r14c/`）

- 固定旧读者矩阵 12/12 `allOk`：`v4-pilot`、`tests/fixtures/handoff/m2r10-plan-mix-v4`、`legacy-project` 的 0.1.0 原文与默认另存**均被 published `50cc31d7`、previous `2a0de26` 接受**（修复前 published 拒绝另存）；0.2.0/0.3.0/mixed/13e 两素材与别名/13c nested+stereo/13d 内嵌别名的 schemaVersion 集合保持，当前 app reader 展开图、素材/定义采样槽/解析 handle 与原文一致，源文件 sha256 不变，写出文件不含 in-memory 字段。
- Chrome formal 8/8 对 WAV 逐字节相同：`v4-pilot` `62377316…`、plan-mix `1f30d35d…`、legacy-project `f54f2227…`、chain `f5094dcb…`、wrapped-independent `ecfcd5f9…`、13e `2b1e56ca…`、13c nested `9c74929a…`（48 kHz 单声道 28800 帧）。`wav-analysis.json allPassed:true`。
- 专项 35/35；全量 Node 695/695、Python 11/11、契约 TS 0、`vue-tsc` 0、`build:editor` 0。14a 兼容矩阵与 Chrome 对照已按保留规则重生成（8/8，pair sha 相同）。

## 4. 兼容与回退

- 默认另存对 0.1.0 工程保持旧读者可读，是 14a“旧定义形状兼容”的写出侧补全；14a 曾选择的“写出归一为 0.2.0”被本卡取消。
- provenance 只影响写出选择，不改变运行时展开/执行；显式迁移会改变定义 schemaVersion（字节会变、语义等价），调用方需主动选择。
- 回退：删除 provenance 与写出分支，恢复“总是写归一形状”，旧读者另存兼容缺陷随之回归。

## 5. Developer A 评审问题

1. 默认保留旧定义格式、显式迁移才归一，是否作为 v4 公共契约；显式迁移的入口/提示/是否需要用户确认。
2. `definitionFormats` provenance 是否公开为 `SubgraphDocument` 字段（当前为 in-memory、不落盘），还是改为解析结果的独立副作用；旧调用方兼容性。
3. 0.1.0 定义允许 description 原地编辑并写回原 shape 的边界是否足够；端口 displayName 是否必须新版本。
4. 严格未知字段拒绝是否继续；`definitionLayouts` 之外未来字段的兼容策略。
5. 旧读者“接受含新字段文件但自身另存丢弃”是否可接受；是否需要更高 fileVersion 或迁移提示。
