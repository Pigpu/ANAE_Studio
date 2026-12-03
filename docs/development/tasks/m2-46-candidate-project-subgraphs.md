# M2-46 · 验证子图工程的候选保存格式

- **负责人** Developer A。
- **依赖** M2-45b、M2-27b 自测通过。
- **状态** 有效候选的保存重开和真实 WAV 对照通过。候选输入校验和干净环境测试待 [M2-46b](m2-46b-candidate-input-validation.md)。正式格式待评审。 [复验记录](../../PROGRESS.md#2026-12-03--子图直连宏参数与候选文件独立复验)

## 执行交接

- **目标** 给工程格式评审一份可以实际保存、重开和导出验证的候选文件，包含同一版本子图的两个独立实例和各自的公开参数。
- **范围** `tests/fixtures/plan-render/` 下的候选读写器和样例、相应测试、`docs/contracts/soundgraph.md`、本卡和进度。保留生产编辑器的现有读取和写入路径。按 [M2-27 的方案比较](m2-27-macro-parameters.md#保存格式评审材料)收敛候选；优先评估把所需定义和版本随工程包装携带，以一份可编辑数据为准，展开图由读取后生成。若候选同时包含编辑态和展开图，定义明确的一致性检查及冲突拒绝规则。
- **测试** 用候选读写器保存并重开带两个实例的样例，比较定义版本、参数、连线及前后真实 WAV。用旧版普通和带素材工程对照读取，并测试未知文件版本、缺少定义及版本不匹配。运行 `npm.cmd test`、两套构建及 M2-44b 的旧编辑器 WAV 检查。临时 WAV 留在本地。
- **评审交付** 列出推荐方案、存储字段、旧版和未知版错误行为、A／B 影响，以及正式编辑器导入所需的改动。候选测试通过后交 Tech Leader 和项目负责人评审，再决定生产格式与迁移。回退只撤候选和测试。

## 2026-12-03 · 候选格式实施与验证记录

### 候选格式

- 新增测试入口 [`tests/fixtures/plan-render/candidate-project.ts`](../../../tests/fixtures/plan-render/candidate-project.ts)，文件顶层字段：
  - `format: "anae-subgraph-candidate"`
  - `fileVersion: 3`
  - `graph`：仍包含两个子图调用节点的可编辑宿主图
  - `layout`：调用节点和宿主节点位置
  - `subgraphDefinitions`：只携带本次调用精确版本所需的定义
- `serializeCandidateProject` 从宿主图收集调用引用，只写入所需定义；`parseCandidateProject` 读取定义目录、校验格式和版本、展开调用图后再交给执行计划。文件不保存展开图，展开结果由读取生成，避免编辑态和展开态双份数据。
- 未知 `fileVersion`、缺失定义、定义版本不匹配、重复定义、损坏 JSON 和错误布局都有明确错误；旧普通工程和带素材工程继续走编辑器现有 `parseProject`，不进入候选读取器。

### 自动检查

```powershell
node --test tests/anae-editor/subgraph-project.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
npm.cmd run build
```

- 候选测试 4 项通过：双实例保存重开、未知版本、缺定义、版本不匹配、旧普通／带素材工程读取、旧工程不被误认为候选。
- 全套 311 项通过；契约测试 11 项通过（新增展开图 0.2.0 Schema 用例）；构建通过。
- 旧普通工程 `work/m2-24/tone-gain-05.soundgraph` 和带素材工程 `work/m2-24/portable.soundgraph` 的节点、输出、素材和绑定数量保持不变。
- M2-44b 的旧编辑器 WAV 检查复跑：断开输出、改参、重接、试听和 0.5 秒导出仍与 M2-24 基线逐字节相同。

### 保存重开与 WAV

脚本 [`work/m2-46/save-reopen.mjs`](../../../work/m2-46/save-reopen.mjs)：

1. 构造两个能量脉冲实例，A `pitchHz=660／intensity=0.4`，B `pitchHz=330／intensity=0.6`，接两个 Pan 再进 Mixer。
2. 用候选写入器保存 `work/m2-46/candidate.soundgraph.json`，再用候选读取器重开并展开。
3. 保存前和重开后各用执行计划渲染 0.5 秒、48 kHz、立体声 WAV。

| 项 | 结果 |
| --- | --- |
| 候选文件版本 | `format=anae-subgraph-candidate`、`fileVersion=3` |
| 定义 | `anae.subgraph.energy-pulse@0.1.0`，仅一份 |
| 实例参数 | A `{pitchHz:660,intensity:0.4}`、B `{pitchHz:330,intensity:0.6}` |
| 连线和输出 | 两条内部连接 + 两条 Pan 输入 + 两条 Mixer 输入，输出为 `mix.audioOut` |
| WAV | 保存前后逐字节相同，96,044 字节、24,000 帧，SHA-256 `a9fd0af3…` |
| 计划顺序 | 保存前后相同 |

- 候选文件、前后 WAV 和结果在 `work/m2-46/`，结果见 [`result.json`](../../../work/m2-46/result.json)。

### 推荐与兼容影响

- 推荐采用 sidecar 方案：现有 `SoundGraph` 继续表示展开后的运行图；工程包装增加 `subgraphDefinitions` 和调用节点／实例参数。候选实现进一步把调用节点保留在宿主图的 `nodes` 中，读取时展开，仍不改 0.2.0 Schema。
- 正式接入时，编辑器工程文件需要提升 `fileVersion`，加载器先读取定义目录，再展开调用图；保存时保留调用节点和公开参数，不写展开图。旧 `fileVersion` 1／2 按现有路径读取，不自动迁移。
- A（SoundGraph/Core/SDK）负责定义解析、展开和只读计划；B（编辑器）负责工程包装、布局和实例参数 UI。公共 SDK 入口不需要变化；正式格式和迁移需两位开发者评审。
- 未知候选版本当前拒绝读取；缺失定义和版本不匹配返回具体 ID／版本，不替换当前工程。

### 已知问题

- 候选读写器只在测试入口，不计入生产编辑器；布局坐标只保存基础 `{x,y}`，不含缩放或折叠状态。
- 定义目前随工程携带，但尚未定义定义内容哈希、签名或资源清单；大型定义和素材包需要正式格式的容量／完整性规则。
- 候选同时保存调用图和定义目录，正式接入时要确定“调用参数写入调用节点”还是独立实例表，并统一撤销、布局和锁定的映射。
