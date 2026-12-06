# M2-R-13d 内嵌素材旧标识重映射提案（候选）

2026-12-06 · Programmer 提交 Developer A 评审 · 基线 `2a0de26` · 复验反例 [m2-r-second-batch-closeout-review](../../../docs/development/m2-r-second-batch-closeout-review.md)

## 结论

1. **根因**：v4 工程允许嵌入素材声明占位/旧标识。`loadProjectAssets` 按文件声明的 ID 建 `resolved` 映射，素材对象本身带内容 ID；`remapDefinitionSampleAssets` 先把子图 `samples[]` 槽改成内容 ID，`resolveFormalProjectSampleUsage` 随后只用内容 ID 查 `resolved`，于是漏掉本文件已经核对并解码的素材，误报“定义内部素材不在文件中”，渲染返回 `INVALID_GRAPH`。
2. **修复**：`resolveFormalProjectSampleUsage` 在纯函数内部用 `resolved` 的值再建内容 ID 索引；素材解析顺序为“本文件声明 ID → 本文件素材内容 ID”。该索引只来自本文件 bytes，不读取会话素材缓存，13c 的“v4 自包含”规则保持不变。宿主采样绑定、定义内部槽、嵌套定义的槽与 `trialSampleAssets` 都走同一解析 helper。
3. **归一行为**：同一内容被多个声明 ID 引用时只登记一个内容 ID；另存 v4 时定义槽、宿主 binding、嵌入 assets 均写内容 ID；干净页面重开与内容 ID 对照工程 WAV 逐字节一致。原文件不被改写（读取→另存只写新文件）。
4. **真正缺素材**：本文件未嵌入、声明 ID 也不在文件内 resolved 的素材仍判缺失；冷/热会话诊断逐字段一致（13c 反例保持）。

## 公共契约变化（候选）

- 无新字段、无格式版本变化；语义更明确：**v4 内嵌素材的声明 ID 是文件内别名，读取时归一为内容 ID；素材解析只在本文件已核对的素材范围内进行**。
- `resolveFormalProjectSampleUsage(project, resolvedAssets)` 仍是编辑器内部纯函数（M2-R-14 再评审是否公开）；formal 渲染装置与普通打开共用它，保证证据与真实入口一致。

## 证据

- `evidence/m2r13d/wav-analysis.json`：4 组旧标识 vs 内容标识工程（普通、嵌套、旧 v4 宿主绑定、同内容多标识）WAV byte-identical；源文件哈希不变。
- `evidence/m2r13d/ui-session.json`：真实编辑器 UI 13/13 —— 冷/热打开旧标识工程渲染同哈希、另存 v4 后干净页面重开同哈希、定义槽与 loadedIds 均为内容 ID、原文件不变。
- `evidence/m2r13d/tl-embedded-alias-after.json`：Tech Leader 原探针修复后 aliasCold/aliasWarm 渲染成功且与 canonical 同 sha256。
- `evidence/m2r13d/missing-cold-warm.json`：13c 缺素材冷/热一致性重跑通过。
- 测试：`tests/anae-editor/formal-project-samples.test.ts` 10 项（新增 5 项旧标识/多标识/嵌套/宿主/缺素材）。

## 需要评审的问题

1. “声明 ID 是文件内别名、读取归一为内容 ID”的语义是否作为 v4 正式规则确认。
2. 解析 helper 的查找顺序（声明 ID 优先，其次内容 ID）与多标识去重规则是否冻结。
3. 是否需要在另存时把宿主 `sampleBindings` 的显示名/元数据也一并归一（当前 assetId 归一，name 保留文件值）。
4. helper 继续留在编辑器内部，M2-R-14 是否需要公共 SDK 暴露。

## 回退

删除内容 ID 索引、恢复仅声明 ID 查找即回到 13d 前的反例行为；v4 格式与旧格式兼容不受影响。