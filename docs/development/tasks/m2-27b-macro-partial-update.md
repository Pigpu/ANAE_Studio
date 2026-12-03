# M2-27b · 单独改一个公开参数时保留其他数值

- **负责人** Developer A。
- **依赖** M2-45b 自测通过。
- **状态** Tech Leader 独立技术复验通过。 [复验记录](../../PROGRESS.md#2026-12-03--子图直连宏参数与候选文件独立复验)

## 复现与影响

先展开一份 `pitchHz=440`、`intensity=0.2` 的能量脉冲，再将 `{ pitchHz: 660 }` 转成批量改参。当前实现会为未传入的参数补默认值，所以实际提交同时将增益和包络首点改成 0.8。用户只调音高时，音量也被意外重置。 [实际命令与数值](../../../work/tech-leader-m2-45/prototype-boundaries.json)

## 执行交接

- 修改限于包内子图参数映射、`tests/anae-editor/macro.test.ts`、对应子图用例、规范草案、任务卡和进度。初次展开可以填默认值。部分编辑只改调用方提供的值和对应目标，复用现有 Core 原子提交，保留锁定保护和实例隔离。
- 测试先设强度 0.2，再只调音高，确认增益和现有包络保留，另一实例无变化。用真实 48 kHz WAV 核对频率变化，并和对应幅度的参考文件比较。另核对初次展开的缺省值、超范围、锁定整批拒绝和历史恢复。
- 运行 `node --test tests/anae-editor/macro.test.ts packages/soundgraph/src/index.test.mts`、`npm.cmd test` 和 `npm.cmd run build`。保存文件编辑器和现有公共 SDK 入口保持现状。

## 2026-12-03 · 实施与验证记录

### 原因与修正

- `mapSubgraphParameters` 原先总为未传入的公开参数补默认值；`subgraphParameterOperations` 复用它，所以只改 `pitchHz` 时也生成强度 0.8 和包络 0.8 的操作。
- 新增 `SubgraphMappingOptions.defaults`：初次 `expandSubgraphs` 保持补默认值；`subgraphParameterOperations` 使用 `defaults: false`，只为调用方明确提供的参数生成目标操作。
- 宏操作继续走 Core 现有批量 `parameter.set`／`envelope.set`，锁定保护、原子性和实例隔离都不变。

### 自动检查

```powershell
node --test tests/anae-editor/macro.test.ts packages/soundgraph/src/index.test.mts
npm.cmd test
npm.cmd run build
```

- `macro.test.ts` 5 项通过：新增“先设强度 0.2，再只改音高”用例，确认操作只有频率一条、增益和包络仍是 0.2、另一实例保持默认；再改回 440 后强度仍保留。
- SoundGraph 测试 18 项、全套 311 项通过；构建通过。
- 公共 SDK、编辑器保存格式和现有命令类型未改。

### 真实 WAV 对照

脚本 [`work/m2-27b/compare.mjs`](../../../work/m2-27b/compare.mjs)：A 初始 `pitchHz=440`、`intensity=0.2`，只提交 `{ pitchHz: 660 }`；B 默认强度 0.8。

| 文件 | 左声道 | 右声道 | 左峰值 | 右峰值 |
| --- | --- | --- | --- | --- |
| 修改前 | 440 Hz | 440 Hz | 0.1858 | 0.7432 |
| 只改音高 | **660 Hz** | **440 Hz** | **0.1857** | **0.7432** |
| 仅 B 独立渲染 | 静音 | 440 Hz | 0 | 0.7432 |

- 左声道频率 440→660 Hz，峰值保持不变，证明强度和包络没有被重置；右声道逐样本不变，并与仅 B 的独立渲染逐样本相同。
- 实际提交的 operations 只有 `parameter.set / frequency / 660`。
- 结果在 [`work/m2-27b/result.json`](../../../work/m2-27b/result.json) 和 [`measurements.json`](../../../work/m2-27b/measurements.json)。

### 已知问题

- 公开参数保存和编辑器宏控件仍未实现，本项只在测试入口验证。
- 部分更新只支持调用方显式传入的键；传入 `undefined` 不是合法 JSON 数值，不在支持范围。
- 历史恢复由现有 Core 修订和编辑器历史负责；本项验证了连续两次部分提交都保留未涉及的值。
