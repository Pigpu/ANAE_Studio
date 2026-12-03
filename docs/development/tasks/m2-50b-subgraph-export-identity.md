# M2-50b · 让多份自制子图可以在同一工程使用

- **负责人** Developer A。
- **前置** [M2-50](m2-50-author-reusable-subgraph.md) 的试用入口。
- **状态** 220／330 Hz 双定义、四实例保存重开及缺 `nodes` 提示已独立复验。不同输出仍撞 ID、非对象节点无诊断的问题转 [M2-50c](m2-50c-subgraph-output-identity.md)。

## 复现与影响

从两份不同的源工程各导出一份用户子图，音高分别为 220 和 330 Hz。两份文件都使用 `anae.subgraph.user-custom@0.1.0`。在同一目标工程导入第一份后，第二份因定义版本冲突被拒绝。再通过文件入口导入只有 ID 和版本、缺少 `nodes` 的 JSON，浏览器抛出异常，页面仍显示上一条冲突提示，工程修订保持原样。 [浏览器复现](../../../work/tech-leader-m2-49-51/edge-retry/checks/author-boundaries.json)

## 执行交接

- 范围限于 `apps/anae-editor/src/` 的试用子图封装和导入、相应测试与文档。让独立导出的定义获得可区分且满足现有校验的 ID。ID 和版本写入文件后在导入、保存和重开时保持稳定。已有旧定义可读。对同 ID 与版本但内容不同的数据仍明确拒绝，不替换现有定义。
- 入口先校验完整 JSON 结构，再调用定义验证和图命令。文件选择与粘贴使用一致诊断。错误文件保留当前画布、定义目录和历史。正常导入、放置和撤销继续使用现有路径。
- 实际从不同工程各导出一份，在同一目标工程导入两份、放置并连接音频。保存、新会话重开后仍可逐个调参，用真实 WAV 对照。检查重复或坏文件、原工程保留及旧候选读取。运行定向测试、`npm.cmd test`、契约检查、类型检查和编辑器构建。公共 SDK 和文件版本沿用现状；回退只撤本次试用保护。

## 2026-12-03 · 实施与验证记录

### 标识与校验

- 新增内容寻址 ID：`anae.subgraph.user-<16 hex>`，由源 graph ID、选区节点参数、包络和内部连线计算；不同声音得到不同 ID，同一选区重复导出得到同一 ID。
- 文件写入的 ID／版本由导入、候选保存和重开原样保留，不再用固定 `user-custom` 或追加后缀。
- `validateImportedDefinition` 先验证完整 JSON 结构（`schemaVersion`、`id`、`version`、`inputs`、`outputs`、`parameters`、`nodes`、`connections`、`output`），再检查重复、采样、事件、跨层和参数数量；文件选择和粘贴共用同一函数。
- 同 ID／版本的定义一律拒绝并说明“已存在，内容不会被替换”；已有旧 ID 的定义仍可读取。
- 缺失 `nodes` 的 JSON 返回“子图定义缺少 nodes 数组”，不再抛异常；当前画布、定义目录和修订不变。

### 浏览器复验

1. 从 220 Hz 源工程导出 `anae.subgraph.user-071f0ae0f9d58dcd@0.1.0`，从 330 Hz 源工程导出 `anae.subgraph.user-e2da34c12fe749a0@0.1.0`；ID 不同、版本相同。
2. 同一目标工程先后导入两份定义，自动放置四个实例；分别接线。
3. 把第一份实例 A 改为 320 Hz、第二份实例 A 改为 430 Hz；同组另一实例保持 220／330。
4. 导出前后真实 WAV：左声道 221→316 Hz，右声道 326→432 Hz；保存后新会话重开，参数和 WAV 逐字节一致。
5. 粘贴缺少 `nodes` 的定义：提示“缺少 nodes 数组”，修订和四个实例保持不变；取消后定义目录未变。

| 文件 | SHA-256 | 说明 |
| --- | --- | --- |
| 修改前 | `69c4e678…` | 24,000 帧、96,044 字节 |
| 修改后 | `12c38179…` | 左 316 Hz、右 432 Hz |
| 重开后 | `12c38179…` | 与修改后逐字节相同 |

### 样例与检查

- 两份定义：[definition-220.subgraph.json](../../../work/m2-50b/definition-220.subgraph.json) · [definition-330.subgraph.json](../../../work/m2-50b/definition-330.subgraph.json)
- 多定义工程：[m2-50b-multi.soundgraph.json](../../../work/m2-50b/m2-50b-multi.soundgraph.json)
- 结果：[result.json](../../../work/m2-50b/result.json) · [measurements.json](../../../work/m2-50b/measurements.json)
- `subgraph-author.test.ts` 5 项通过；全套测试、契约 11 项、类型检查和编辑器构建通过。

### 已知问题

- 内容 ID 包含源 graph ID；同一声学内容从不同工程导出会得到不同 ID，符合“不同导出可区分”，但不是全局内容哈希。
- 同一内容从同一工程重复导出得到相同 ID，第二次导入按重复定义拒绝。
- 不支持覆盖升级；正式版本迁移仍待评审。
- 首版仍只支持同层、零输入、单输出、两个参数，不含采样／嵌套／事件。
