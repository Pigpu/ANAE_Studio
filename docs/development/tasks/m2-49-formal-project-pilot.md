# M2-49 · 子图和采样共存的正式工程试运行

- **负责人** Developer A，Developer B 审阅 Studio 兼容性。
- **前置** [M2-48b](m2-48b-formal-migration-validation.md)；生产接入另需 [ADR 0005](../../adr/0005-editor-project-subgraphs.md) 确认。
- **状态** Tech Leader 独立复验通过隔离试运行和旧工程回归；正式入口由 [M2-52](m2-52-formal-project-editor-entry.md) 准备并按 ADR 评审。

## 执行交接

- 首先补一条校验：把能量脉冲定义内部的振荡器换为采样节点，去掉音高映射，保留增益。当前 v3 迁移和 v4 样例都放行，展开后出现两个缺素材的采样节点。首版只支持顶层采样节点和不含采样的子图。检查会被执行的子图定义和展开结果，报告定义版本、局部节点和调用实例。继续允许 v4 顶层故意未绑定的采样节点。 [独立复现](../../../work/tech-leader-m2-31/migration/nested-sample-boundary.json)
- 先在现有测试夹具及隔离浏览器入口完成 v4 打开、另存和新会话重开。用同一工程容纳两个纯 DSP 子图实例和一个绑定了内嵌 WAV 的顶层采样节点，核对名称和布局。修改其中一个实例的公开参数，比较真实导出。检查另一个实例、采样素材字节与绑定不变，并验证错误文件保留当前工程。
- 复用工程元数据和素材解码、现有 SDK、子图展开和执行计划，统一错误诊断。旧 v1/v2 保留原有读写行为，旧 v3 仍从试用入口读取。原磁盘文件保持可单独打开，v4 由明确的另存操作生成。
- 评审前改动限于测试、试验夹具、技术说明和任务记录。生产编辑器的显式 v4 入口在项目负责人确认格式、Developer B 审阅兼容性后接入，届时范围为 `apps/anae-editor/src/` 的工程读写和入口。公共 SDK、SoundGraph 0.2.0 和默认保存行为沿用现状。
- 运行工程读取定向测试、全套测试、契约、类型检查和编辑器构建。回退时保留普通与试用入口、原文件和渲染基线。

## 2026-12-03 · 隔离试运行记录

### 子图内部采样

- `expandSubgraphs` 在收集被调用定义时拒绝含 `anae.sample-player` 的定义，诊断包含定义版本、局部节点和调用实例；主画布顶层采样节点不受影响。
- v3 → v4 迁移也做同样检查，错误包含 `definition id@version`、`local node` 和 `call` 路径。
- 测试覆盖定义内采样、顶层采样、v3 迁移和 v4 读取；合法顶层采样仍通过。

### 隔离 v4 试运行入口

- 新增 [`apps/anae-editor/pilot-v4.html`](../../../apps/anae-editor/pilot-v4.html) + `src/pilot-v4.ts`，只在开发服务器手动打开，**不是默认入口**，页面顶部明确标记。
- 使用现有 `parseFormalProject`、`openTrialEngine`、Core／SDK、素材解码和执行计划；没有改默认编辑器主流程或公共 SDK。
- 样例 [`work/m2-49/v4-pilot.soundgraph.json`](../../../work/m2-49/v4-pilot.soundgraph.json)：两份纯 DSP 子图调用、一个内嵌 0.5 秒 WAV 的顶层采样节点、3 路 Mixer、布局和名称。

### 浏览器流程

1. 隔离页打开 v4：两份调用、顶层采样绑定 `quiet-tone.wav`、布局和名称显示正常。
2. 只把 A 的 `pitchHz` 从 660 改为 550；A 左声道约 663→547 Hz，B 右声道和采样部分所在右声道逐样本一致。
3. 另存 v4；新 Chrome 配置（独立 user-data-dir、9224）重开，参数仍为 550，导出 WAV 与修改后逐字节相同。
4. 打开挂空素材引用的坏 v4：提示 `INVALID_SCHEMA`，当前两份调用和参数保持不变。
5. 重新打开 v1 手动工程、v2 带素材工程和 v3 试用候选，导出 WAV 分别与各自基线逐字节相同。

### WAV 与字段

| 项 | 结果 |
| --- | --- |
| 修改前 WAV | 24,000 帧、96,044 字节、`8d4dc5d2…` |
| 修改后／新配置重开 | 24,000 帧、96,044 字节、`875de0c8…`，两者逐字节相同 |
| A 左声道 | 约 663.2 → 547.4 Hz |
| B 右声道 | 326.3 Hz，逐样本不变 |
| 名字／布局 | `Pulse A`、`Pulse B`、`Embedded Tone` 和 `pulse-a` 坐标保持 |
| 素材 | 1 个内嵌 WAV，assetId 与绑定一致，内容哈希匹配 |

### 自动检查

```powershell
node --test tests/anae-editor/formal-project.test.ts packages/soundgraph/src/index.test.mts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

- 工程／子图定向测试通过；全套测试、契约 11 项、类型检查和编辑器构建通过。
- 证据：[`pilot-result.json`](../../../work/m2-49/pilot-result.json) · [`fresh-result.json`](../../../work/m2-49/fresh-result.json) · [`measurements.json`](../../../work/m2-49/measurements.json) · [`legacy-result.json`](../../../work/m2-49/legacy-result.json)

### 已知问题与移交

- v4 仍是隔离试运行入口，默认编辑器、未使用 v4 的保存按钮和自动迁移未接入。
- 子图内部采样被拒绝是首版限制；未来若要支持，需重新定义素材边界、绑定和迁移规则。
- 顶层采样未绑定仍允许，绑定了挂空素材在 v4 拒绝；v2 的缺失素材恢复不变。
- 主观听感未评估。
