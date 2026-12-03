# M2-37 · 让试听和导出共用接线表

- **负责人** Developer A。
- **依赖** M2-35、M2-36 均自测通过。
- **状态** Tech Leader 独立技术复验通过，待项目负责人验收。 [复验记录](../../PROGRESS.md#2026-12-03--端点修复与执行计划独立复验)

在构建版编辑器复跑真实试听、停止和 WAV 导出。单声道、无素材立体声和带素材立体声三个样例与接入前基线逐字节一致，共享声源重复导出一致。返修后原碰撞样例恢复时长分析。 [复验记录](../../PROGRESS.md#2026-12-03--端点修复与执行计划独立复验) · [M2-36b](m2-36b-routing-endpoint-key-collision.md)

## 执行交接

### 目标

把接线表接入 Web Audio 现有编译流程。实际试听、时长分析和离线导出继续走原入口，用旧工程做接入前后对照，为下一阶段演进执行计划提供可重复的证据。

### 实施范围与顺序

1. 先用接入前的构建保留浏览器 WAV 和导出参数，或复用 M2-35 同浏览器、同设置的基线。范围为 `packages/renderer-webaudio/src/index.ts`、`packages/renderer-webaudio/src/graph-routing.ts`、相关 `tests/anae-editor/`、`tests/fixtures/`、本任务卡及 `docs/PROGRESS.md`。基线构建和生成的 WAV 留在本地验证目录。
2. 复用 `compileNode`、`settings` 和现有时长分析流程。以一次编译为单位创建接线表，让节点及输入查询读表。试听和离线导出沿用 `settings`，`analyzeGraphDuration` 和 `analyzeExportDuration` 共用同一编译准备路径。保持 Mixer 输入编号顺序、同一声源多处分发的缓存、环路和端口保护、素材解析、种子、时间线同刻顺序及监听生命周期。沿用现有错误码和诊断。
3. 延用当前 SDK、工程格式、节点版本、Web Audio DSP 和编辑器入口。新图格式、公开编译接口、子图、公开参数及跨平台运行时放在后续评审。

### 验收与回退

- 自测覆盖一次编译内共用声源、不同播放不共用临时状态、动态 Mixer 端口校验、缺素材或不合法输出的原有诊断，以及自动时长和导出设置一致。
- 在同一浏览器和设置下，打开 M2-35 中的无素材和有素材工程，并额外使用一份共享声源的图。实际试听和导出，核对停止、素材恢复、同图重开和时长。对照至少一份单声道和一份立体声 WAV，记录采样率、声道、帧数及样本比较，固定输入的确定性 WAV 应逐字节相同。若浏览器结果确实不稳定，保留原始样本、复现和差值，交给 Tech Leader 判断。
- 运行 `npm.cmd test`、`python -m unittest discover -s tests/contracts -p 'test_*.py'`、`python -m unittest discover -s benchmarks/clap -p 'test_*.py'`、`.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json`、`npm.cmd run build` 和 `npm.cmd run build:clap`。编辑器可用 `npm.cmd run dev:editor` 启动。把证据路径和可重复的操作步骤写回任务卡。
- 若新路径改变已有声音或错误行为，保留本轮证据并停止交付。回退时撤下本项的渲染接入，保留旧工程样例和接线表测试。

### 两处端点返修后的合并复测

Programmer 在 [M2-36b](m2-36b-routing-endpoint-key-collision.md)、[M2-38](m2-38-graph-input-endpoint-validation.md) 与 [M2-39](m2-39-internal-execution-plan.md) 自测通过后，复跑本卡的全部命令和浏览器检查。两份碰撞样例用于定向自动测试。编辑器里复用旧版单声道、无素材立体声、带素材立体声，以及共享声源四份样例。前三份与接入前存档比较，最后一份对照上次接入后的存档，并核对重复导出。

这一步的改动限于测试证据、卡片与进度记录。记录实际操作、导出的 WAV 路径、采样率、声道、帧数和哈希。保留原始验证档案。发现新的音频差异或失败诊断时，提交复现和影响给 Tech Leader 排查。

## 2026-12-03 · 实施与验证记录

### 变更

- `compileNode` 增加一次编译内共享的 `GraphRouting` 参数；节点查找、音频入线、LFO 控制线和 Mixer 端口都改为读表。
- `settings`、`analyzeGraphDuration` 和 `analyzeExportDuration` 走同一个 `compileOutput`，每次编译创建一张接线表。试听和离线导出仍沿用原 `settings`。
- Mixer 的隐藏端口、动态输入数、每路单源和共享声源缓存保持原顺序与诊断；缺失素材、非法输出、环路和时长检查仍走原入口。
- 没有修改 SDK、工程格式、节点版本、DSP 或编辑器入口；接线表不进入公共导出。

### 自动检查

```powershell
npm.cmd test
# tests 254, pass 254, fail 0

python -m unittest discover -s tests/contracts -p 'test_*.py'
# Ran 10 tests, OK

python -m unittest discover -s benchmarks/clap -p 'test_*.py'
# Ran 11 tests, OK

.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
# exit 0

npm.cmd run build
npm.cmd run build:clap
# 通过
```

现有测试继续覆盖：一次编译内共享声源只创建一个振荡器、两次渲染不共享临时实例、Mixer 隐藏端口和 2.5 路拒绝、缺失素材诊断、自动时长和导出设置一致、预览停止和监测生命周期。接线表新增 6 项直接测试。

### 浏览器前后对照

默认编辑器 `http://127.0.0.1:5173/`，接入前基线来自 M2-35 和 M2-24 存档，导出设置保持一致。样本测量见 [measurements.json](../../../work/m2-37/measurements.json)。

| 样本 | 设置 | 采样率 | 声道 | 帧数 | 对照 |
| --- | --- | --- | --- | --- | --- |
| 无素材旧工程 | 手动 0.5 s、立体声 | 48 kHz | 2 | 24,000 | 与 M2-35 `no-asset.wav` 逐字节一致 |
| 带素材旧工程 | 自动时长、立体声 | 48 kHz | 2 | 19,200 | 与 M2-35 `asset.wav` 逐字节一致 |
| 旧单声道工程 | 手动 0.5 s、单声道 | 48 kHz | 1 | 24,000 | 与 M2-24 `tone-05.wav` 逐字节一致 |
| 共享声源图 | 手动 0.5 s、立体声 | 48 kHz | 2 | 24,000 | 两次导出逐字节一致；左/右主频 445 Hz |

- 无素材工程试听左 656 Hz、右 656 Hz；带素材工程左 445 Hz、右 656 Hz。
- 共享声源图一个振荡器经两条增益和声像链进入 Mixer，试听左右均 445 Hz，峰值 −35.9／−32.4 dBFS。
- 逐字节比较结果：单声道 SHA-256 `107f7ad4…`，无素材立体声 `0d73508a…`，带素材立体声 `f236095f…`，共享声源 `a1ee4ff5…`。
- 四份 WAV 在 `work/m2-37/`：`mono.wav`、`stereo.wav`、`asset.wav`、`shared-source.wav`。

### 人工复现

1. 打开 `work/m2-24/tone-gain-05.soundgraph`，试听并停止，导出 0.5 s、单声道，比较 `work/m2-24/downloads/tone-05.wav`。
2. 打开 `work/m2-25/layers-saved.soundgraph`，导出 0.5 s、立体声，比较 `work/m2-35/baseline/no-asset.wav`。
3. 打开 `work/m2-24/portable.soundgraph`，试听、停止，按自动时长导出立体声，比较 `work/m2-35/baseline/asset.wav`。
4. 打开 `work/m2-37/shared-source.soundgraph`，试听、停止，导出两次并比较。

### 已知问题

- 接线表每次编译重建，尚未做跨编译缓存或增量更新。
- 表只提供查询，图合法性仍由 `validateSoundGraph` 和渲染器诊断负责。
- 本项没有改变试听和导出的错误码；旧的重复 ID 或无效图行为保持原样。
- 跨平台运行时和新图格式不在本项范围。

## 2026-12-03 · 两处端点返修后的合并复测记录

M2-36b、M2-38 和 M2-39 完成后，按本卡要求重跑全套检查并重新采集四组真实 WAV。结果在 [integration-result.json](../../../work/m2-37/integration-result.json) 和 [measurements.json](../../../work/m2-37/measurements.json)。

| 样本 | 设置 | 采样率 | 声道 | 帧数 | 哈希 | 对照 |
| --- | --- | --- | --- | --- | --- | --- |
| 旧单声道工程 | 0.5 s、单声道 | 48 kHz | 1 | 24,000 | `107f7ad4…` | 与 M2-24 `tone-05.wav` 逐字节一致 |
| 无素材旧工程 | 0.5 s、立体声 | 48 kHz | 2 | 24,000 | `0d73508a…` | 与 M2-35 `no-asset.wav` 逐字节一致 |
| 带素材旧工程 | 自动时长、立体声 | 48 kHz | 2 | 19,200 | `f236095f…` | 与 M2-35 `asset.wav` 逐字节一致 |
| 共享声源图 | 0.5 s、立体声 | 48 kHz | 2 | 24,000 | `a1ee4ff5…` | 两次导出一致；与上次接入后存档比较 |

- 无素材工程试听左右 656 Hz；带素材工程左 445 Hz、右 656 Hz；共享声源图左右 445 Hz，停止后监测回到空闲。
- 全套结果：261 项 TypeScript、10 项契约、11 项 CLAP 测试，契约类型检查和编辑器与 CLAP 构建通过。
- 两处端点回归测试在 `packages/soundgraph/src/index.test.mts` 与 `tests/anae-editor/webaudio-routing.test.ts`，未改变编辑器或导出入口。
