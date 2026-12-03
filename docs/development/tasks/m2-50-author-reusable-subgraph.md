# M2-50 · 从已有节点封装并复用自己的声音子图

- **负责人** Developer A。
- **前置** [M2-45b](m2-45b-subgraph-ids-and-output.md)、[M2-27](m2-27-macro-parameters.md)、[M2-31](m2-31-manual-prototype-acceptance.md)。
- **状态** 单个自制定义的封装、复用和保存已独立复验。不同子图共存及坏文件反馈转 [M2-50b](m2-50b-subgraph-export-identity.md)。

## 执行交接

- 在试用范围提供最小的「从选区导出子图定义」和「导入定义并放置实例」操作。把用户自己连接的振荡器、增益和包络封装成一个零外部输入、单音频输出的定义，用两个现有合法数值参数作为公开控制。优先复用现有子图定义、展开器和模块描述。单独导出定义保留原画布，导入后节点放置走现有提交和撤销。
- 校验唯一出口、选择边界、参数映射和定义 ID／精确版本冲突。拒绝当前范围外的入边、采样、跨声层、嵌套和事件依赖，给出具体原因。导入失败保留已有定义与当前工程。无须实现原地替换、内联展开编辑或全局社区库。
- 从一个工程的真实画布封装，再到第二个试用工程导入并放两份实例。修改 A 的公开参数，核对 WAV 中 A 变化且 B 不变。保存重开仍可编辑，定义版本、映射和 WAV 可复现。试用路径使用现有 v3 另存行为，可独立于 v4 生产决定推进。
- 范围为 `apps/anae-editor/src/`、`packages/soundgraph/src/` 已有内部校验和数据边界、对应测试、样例和任务记录。公开 SDK 和公共图格式沿用现状；若要变更，先记录方案及调用方影响。运行定向测试、全套测试、契约、类型检查和编辑器构建。回退仅撤试用封装入口。

## 2026-12-03 · 试用封装与复用记录

### 实现

- 新增 `apps/anae-editor/src/subgraph-author.ts`：
  - `definitionFromSelection` 读取当前画布选区，不修改原图；
  - 首版要求同一声层、零外部输入、恰好一个 `audioOut` 外部输出、至少两个数值参数；
  - 拒绝采样节点、嵌套子图、事件端口、外部入边、多出口和跨声层；
  - 公开参数取选区前两个合法数值参数，线性映射到内部节点参数。
  - `validateImportedDefinition` 复用包内定义校验，额外拒绝采样、事件、跨声层、少于两个参数和重复 ID／版本。
- 试用页头新增「导出子图」「导入子图」：
  - 导出下载 `anae.subgraph.user-custom@0.1.0` JSON，画布不变；
  - 导入支持粘贴或选择文件，成功后重新装载试用引擎、更新模块列表，并一次提交两份实例；提交失败回退定义目录和工程。
- 保存仍使用现有 v3 试用候选格式，定义随 `subgraphDefinitions` 保存。

### 浏览器流程

1. 打开 [`author-source.soundgraph.json`](../../../work/m2-50/author-source.soundgraph.json)，框选 FM 振荡器和增益，点击「导出子图」。
2. 打开 [`target.soundgraph.json`](../../../work/m2-50/target.soundgraph.json)，粘贴定义并导入；自动放置两份 `call-*` 实例。
3. 把 A、B 分别接到左右 Pan，再接到 Mixer 与输出；只把 A 的 `frequency` 从 220 改为 550。
4. 导出 48 kHz 双声道 WAV：A 左声道约 221→547 Hz，B 右声道 24,000 个采样逐样本不变。
5. 保存 v3 候选；新会话重开后两份实例仍在，A 仍为 550，导出 WAV 与保存前逐字节相同。

| 文件 | 左声道 | 右声道 | SHA-256 |
| --- | --- | --- | --- |
| 修改前 | 221.1 Hz | 221.1 Hz | `0982e2d6…` |
| 修改 A 后 | 547.4 Hz | 221.1 Hz | `a887aebb…` |
| 重开后 | 547.4 Hz | 221.1 Hz | `a887aebb…` |

### 样例与自动检查

- 定义：[`user-custom.subgraph.json`](../../../work/m2-50/user-custom.subgraph.json)
- 保存工程：[`custom-project.soundgraph.json`](../../../work/m2-50/custom-project.soundgraph.json)
- 结果：[`result.json`](../../../work/m2-50/result.json) · [`measurements.json`](../../../work/m2-50/measurements.json)
- `node --test tests/anae-editor/subgraph-author.test.ts` 3 项通过；全套测试、契约 11 项、类型检查和编辑器构建通过。

### 已知问题

- 首版只封装一层、零输入、单输出和两个参数；不支持多输出、嵌套、采样、事件或跨层。
- 公开参数取选区前两个合法数值参数，暂不支持用户勾选或重命名。
- 导入后自动放置两份实例，未提供选择端口、布局模板或社区库。
- 定义版本冲突拒绝导入；没有“覆盖升级”操作。
- 正式 v4 接入与公共 SDK 不变，本功能只存在于试用入口。
