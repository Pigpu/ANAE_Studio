# ADR 0005 · 子图工程的正式保存格式与迁移

2026-12-06，项目负责人确认现有 v4 工程格式接入 Studio 普通「打开」。v4 打开后仍另存为 v4，旧工程沿用现有读写流程。Developer A 继续评审试用素材标识的兼容规则。 [普通入口验收](../../work/m2-r-v4-default/README.md)

2026-12-06 补充决定要求工程能保存新版子图定义、端口映射、传递定义依赖、内部素材绑定及自动化。以下 v4 矩阵留作旧工程兼容基线。M2-R-13 先验证旧读取器能否安全识别扩展定义。若会误读或丢数据，按评审确定的新封装版本另存并提供迁移，不覆盖源文件。内嵌素材按现有内容身份机制处理。文件保存定义和实例配置，运行时按实例重建状态。 [兼容提案](../development/m2-r-subgraph-implementation.md#公共契约升级建议)

## 背景

M2-27/M2-46 的 sidecar 候选格式 `anae-subgraph-candidate`／`fileVersion: 3` 已验证调用图、精确定义版本、布局和公开参数可以保存重开。但它不保存素材字节、素材绑定或节点名称；M2-47b 已改为在试用入口阻止这些操作并在保存时拒绝。

下一个正式工程格式需要同时覆盖：旧 v1／v2 普通工程、带素材 v2 工程、v3 试用候选，以及未来带子图的正式工程。公共 `SoundGraph` 0.2.0 是运行图的中间表示，不应为了编辑器布局、素材或子图目录而扩张。 [SoundGraph 规范](../contracts/soundgraph.md) · [ADR 0004](0004-soundgraph-ir-and-execution.md)

## 提议

### 工程包装

正式工程建议使用独立包装版本：

```json
{
  "format": "anae-project",
  "fileVersion": 4,
  "graph": { "schemaVersion": "0.2.0", "...": "调用图与宿主节点" },
  "layout": { "pulse-a": { "x": 80, "y": 120 } },
  "nodeNames": { "pulse-a": "主脉冲" },
  "sampleBindings": { "sample-...": { "assetId": "...", "name": "tone.wav", "sampleRate": 48000, "durationSeconds": 0.5, "channels": 1 } },
  "assets": [{ "assetId": "...", "name": "tone.wav", "mimeType": "audio/wav", "bytes": "..." }],
  "subgraphDefinitions": [{ "schemaVersion": "0.1.0", "id": "anae.subgraph.energy-pulse", "version": "0.1.0", "...": "完整定义" }]
}
```

- `graph` 是编辑数据：保留子图调用节点、宿主节点、连线、输出、层、锁定、公开参数和时序号；调用节点的 `moduleId`／`moduleVersion` 精确引用 `subgraphDefinitions`。
- `subgraphDefinitions` 是所需定义的完整内嵌副本，按 `id@version` 唯一；不依赖注册表当前默认版本。未使用定义不写入。
- `layout`、`nodeNames`、`sampleBindings`、`assets` 沿用 v2 工程语义；素材仍随工程内嵌。
- 展开图不作为作者数据保存。读取后由调用图和定义目录展开，再交给现有执行计划。若实现选择保存展开缓存，必须标记为可丢弃缓存，至少带 `sourceGraphId`、`sourceRevision`、定义摘要和展开器版本；不一致时丢弃并重新展开，或以明确错误拒绝，不能把缓存当编辑数据。
- 公共 `SoundGraph` 仍为 0.2.0。子图调用在工程包装层解释；不要求 SoundGraph Schema 识别子图模块。
- 变体种子和候选轨迹不进入首版 v4 作者数据。采纳后的公开参数已经写入调用节点；种子和历史只用于当次生成界面和测试。若以后要保留可复现的变体历史，应作为可选、无运行语义的编辑器元数据另议，不能改变运行图。

### 版本与兼容矩阵

| 来源 | 默认打开 | 当前保存 | 另存为 v4 | 展开图 | 素材／名称 | 拒绝与恢复 |
| --- | --- | --- | --- | --- | --- | --- |
| v1 普通工程 | 现有默认入口 | 现有 v2 | 支持只读迁移样例；正式实现待批准 | 无需，图即运行图 | v1 无素材字段；名称按现有读取 | 缺字段按现有错误；失败保留当前工程 |
| v2 普通／带素材 | 现有默认入口 | 现有 v2 | 支持迁移，保留 `layout`、`nodeNames`、`sampleBindings`、`assets` | 无需 | 完整保留 | 损坏素材沿用现有诊断；失败不覆盖原文件 |
| v3 试用候选 | 仅 `?trial=subgraph` | 试用候选 v3 | 支持无素材候选迁移；带素材／名称的 v3 本身已被限制 | 读取时展开 | v3 不保存素材和名称；迁移后为空 | 缺定义／版本不匹配拒绝；当前工程保留 |
| v4 正式工程 | 普通「打开」 | v4 | 原样 | 从调用图生成 | 完整保留 | 旧客户端遇到 v4 显示“需要更新”，不得按 v3 猜测 |
| 未知／损坏版本 | 拒绝 | 不写 | 不写 | 不执行 | 不读取 | 保留当前工程和未保存编辑；不覆盖源文件 |

迁移规则：

1. v1 → v4：复制 `graph`、`layout`、可选 `nodeNames`；`sampleBindings`／`assets` 为空；`subgraphDefinitions` 为空。
2. v2 → v4：复制全部包装字段，`subgraphDefinitions` 为空；素材和名称逐字段保留。
3. v3 → v4：确认候选符合无素材约束后，复制 `graph`、`layout`、`subgraphDefinitions`；`nodeNames`／`sampleBindings`／`assets` 为空。遇到 M2-47b 前写出的、仍含采样节点但缺少原绑定的文件时，拒绝迁移并提示恢复素材。
4. v4 → v3：不提供自动降级。只有无素材、无名称、无正式扩展的图才可由用户显式另存为试用候选；默认拒绝，避免静默丢数据。
5. 失败恢复：迁移只在内存产生候选；写入临时文件并校验成功后才替换目标。迁移前的工程、磁盘文件和未保存编辑保持不变。

### 迁移与字段校验

- v3 试用候选若仍含 `anae.sample-player` 节点，迁移直接拒绝，错误带 `graph.nodes[索引] (节点 ID)`。v3 没有素材字节和绑定字段，无法判断该节点是否原本有素材，因此不能标为无损迁移。源文件只读，不重写。
- v4 读取复用普通工程的布局、名称、绑定和素材规则，并额外检查引用：`nodeNames`／`layout` 键必须指向实际节点（`$output` 除外），`sampleBindings` 键必须是采样节点，绑定 `assetId` 必须指向内嵌素材；素材仍按 base64、唯一 ID 和 16 MB 上限校验。
- 故意留空的采样节点（无 `sampleBindings`）允许读取，不会自动补素材；绑定存在但素材字节缺失在 v2 仍按既有缺失素材恢复流程呈现。v4 正式文件把挂空绑定视为损坏并拒绝，避免把不完整文件当完整工程。
- 迁移测试按模块 URL 定位夹具，从仓库外以绝对路径运行也通过。
- M2-49 起，被调用的子图定义内部出现 `anae.sample-player` 时，展开、v3 迁移和 v4 读取都拒绝，错误带定义版本、局部节点和调用实例。首版只允许主画布顶层采样；子图内部素材、绑定和跨层资源留待后续格式扩展。
- 下一项补充限制：顶层采样节点仍按 v2／v4 的绑定规则处理，子图定义内部的采样节点在首版拒绝。当前的验证未覆盖该边界。 [M2-49](../development/tasks/m2-49-formal-project-pilot.md)

## 对 Studio、SDK 和第三方工具的影响

- **公共 SDK**：不改入口和 `SoundGraph` 0.2.0。Studio 若要编辑子图调用，需要读取工程包装和定义目录，或使用后续 Runtime 的目录 API。
- **Studio**：需要识别 v4 包装、按 `id@version` 解析内嵌定义、把调用节点当作可编辑实例，并在运行前展开。旧 Studio 打开 v4 必须提示版本过新；v1／v2 路径不变。
- **第三方读取工具**：只认识 SoundGraph 的工具会看到子图调用模块而不是展开节点。需要提供“导出展开 SoundGraph”或目录查询，不能假定调用节点是原生 DSP。展开图不是作者数据，工具不得回写。
- **CLAP／离线渲染**：继续使用展开后的图或执行计划，不需要读取布局、名称和素材绑定；素材仍由工程层解码后交给渲染器。
- **名称、布局、素材**：v4 按 v2 的字段和编码保存；节点名称按节点 ID 关联，布局按节点 ID 和 `$output` 关联，素材绑定按节点 ID 关联，素材字节按 `assetId` 去重。迁移后必须逐项比较这些字段，不能只比较音频。
- **定义版本**：工程内嵌定义优先于注册表；注册表只提供新放置实例的默认版本。定义缺失、重复或版本不匹配时拒绝打开，不自动替换。

## 可复跑证明

本轮提供只读迁移样例和测试，不启用生产写入：

- [`tests/fixtures/plan-render/formal-project.ts`](../../tests/fixtures/plan-render/formal-project.ts)：v3 → v4、v1／v2 → v4 的迁移和读取器。
- [`tests/anae-editor/formal-project.test.ts`](../../tests/anae-editor/formal-project.test.ts)：6 项，覆盖调用 ID、定义、参数、布局、名称、素材、早期有损 v3、损坏 v4、v2 缺失素材恢复、未知版本、缺定义和计划顺序；从仓库外绝对路径运行同样通过。
- [`tests/fixtures/plan-render/subgraph-v3-lossy.soundgraph.json`](../../tests/fixtures/plan-render/subgraph-v3-lossy.soundgraph.json)：保留采样节点但无素材／绑定的坏 v3 样例。
- [`tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json`](../../tests/fixtures/plan-render/subgraph-v3-trial.soundgraph.json)：仓库内 v3 样例。
- `work/m2-48/migrate-wav.mjs`：v3 与 v4 各渲染 0.12 秒 48 kHz 立体声 WAV，逐字节相同；结果写入 `work/m2-48/result.json`。

## 备选方案

| 方案 | 影响 |
| --- | --- |
| 直接把子图调用写入 SoundGraph 0.3.0 | 语义统一，但需要新 Schema、SDK、示例和第三方迁移，超出本轮评审范围。 |
| 只保存展开图 | 运行简单，但调用 ID、公开参数、定义版本和编辑器布局不可逆，无法继续编辑子图。 |
| 只保存调用图和定义，不保存展开缓存 | 读取时展开，文件最小且无一致性问题；本提案采用。 |
| 保存展开缓存并信任它 | 读取快，但缓存和调用图容易不一致；只能作为可丢弃缓存，不能作为编辑数据。 |

## 审批与回退

- 普通编辑器读取 `fileVersion: 4` 和 `format: "anae-project"`。Tech Leader 已验证编辑器的打开、另存、重开和旧工程兼容。Developer B 从 M5 开始参与正式 Studio 的接入。
- 若需要修改公共 SoundGraph Schema 或 SDK，另立公共契约评审，列出所有调用方、迁移方法和发布说明；本 ADR 不授权该变更。
- 回退时可将 v4 读取收回到试用入口，保留 v1／v2 默认路径、v3 试用和已有工程文件。
