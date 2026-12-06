# M2-R-13c 采样依赖与会话一致性提案（候选）

2026-12-06 · Programmer 提交 Developer A 评审 · 基线 `2a0de26` · 复验反例 [m2-r-second-batch-review](../../../anae-batch2-tl-20261206/docs/development/m2-r-second-batch-review.md)

## 结论

1. **v4 工程必须自包含**：打开 v4 工程时，宿主采样绑定与定义内部采样槽只从**本文件 embedded assets** 解析；不得回退到会话里其他工程留下的素材缓存。缺少素材时冷、热会话给出同一诊断：打开提示“N 个定义内部素材不在文件中”，渲染返回定位到实例路径 `a / hit` 的 `INVALID_GRAPH`（`needs content … which is not available in this session`）。实现上把解析逻辑抽成纯函数 `resolveFormalProjectSampleUsage(project, resolvedAssets)`（`apps/anae-editor/src/formal-project.ts`），App 打开路径、render.mjs 的 formal 模式与测试共用；函数不接收会话缓存，因此结果与打开顺序无关。
2. **素材依赖闭包**：`definitionSampleAssetIds()` 遍历项目全部定义（含多层嵌套定义的 `samples[]`），另存 v4 时按该闭包嵌入 assets；嵌套定义 A→B（B 含内部采样）随工程转移到新会话后仍可打开并渲染。`resolveFormalProjectSampleUsage` 同步做 0.3.0 定义的 placeholder→content id remap 与 trial 素材表构建。
3. **旧格式与迁移不变**：v1/v2 读取、合法 v3 迁移、有损 v3 拒绝、旧 v4 顶层采样工程与 0.2.0/0.3.0 混合定义工程保持 13a 行为；`0.2.0 + samples` 不被新读取器接受（要求 0.3.0），旧解析器对该字段的静默丢弃反例保留在 13a 矩阵。
4. **边界**：多素材（两个 assetId、主机 binding 一起解析）、立体声素材（逐声道写入 buffer，渲染 2 声道）、16 MB 工程素材上限（恰好上限接受、超过拒绝）都有自动检查；16 MB 边界在读取/保存的工程封装层测试，不在浏览器里灌 16 MB 素材。

## 公共契约变化（候选）

- 新增纯函数导出 `resolveFormalProjectSampleUsage(project, resolvedAssets): FormalProjectSampleUsage`（app 内部模块，非公共 SDK）；字段：`nodes`、`bindings`、`resolvedBindings`、`remappedDefinitions`、`trialSampleAssets`、`missingBinding?`、`missingInternalSamples`。
- 语义：**打开 v4 工程不读取会话素材缓存**；缺素材诊断在冷/热会话一致；另存时素材依赖闭包包含多层定义的 `samples[]`。
- 不改 SoundGraph、工程 v4 封装与 0.3.0 定义字段；无迁移版本变化。render 装置的 `formal` 模式同步使用该纯函数，保证证据与真实打开路径一致。

## 证据

- 冷/热会话一致（真实 Chrome 编辑器 UI）：`work/batch2-20261206/evidence/m2r13c/ui-session.json` —— coldMissing 与 warmMissing 的 status 与 render 结果逐字段相同；冷页面保存后重开同 sha256；原文件不变；9/9 检查通过。
- 嵌套定义 + 素材跨工程转移与 WAV：`evidence/m2r13c/wav-analysis.json` —— 两层定义（外层 0.2.0 包内层 0.3.0 采样）与平铺参考 byte-identical；另存重开、复制转移文件同 sha256。
- 多素材/立体声：同一工程两个 assetId、立体声素材 L=220 Hz/R=330 Hz 渲染为 2 声道且左右内容独立，重开同 sha256。
- 16 MB 边界与缺素材/错误标识：`tests/anae-editor/formal-project-samples.test.ts`（5 项）与 13a 旧读取器矩阵。

## 需要评审的问题

1. “v4 工程自包含、不读会话缓存”的规则是否作为正式兼容语义；显式重绑/导入同一字节素材是否允许（当前允许按内容哈希复用，但只限本文件 bytes）。
2. `resolveFormalProjectSampleUsage` 的位置与命名；是否应上移为公共 SDK 能力（M2-R-14）。
3. 缺素材时打开提示 + 渲染 `INVALID_GRAPH` 的双层诊断是否可接受，还是应在打开阶段直接拒绝。
4. 多层定义的素材依赖闭包是否需要显式 deps 清单字段（当前由定义 `samples[]` 递归遍历得到）。

## 回退

删除纯函数并把 App/render 打开路径恢复为“本文件优先、会话缓存兜底”即回到 13a 行为；这会重新引入冷/热不一致，不建议。工程格式与旧格式兼容不受影响。