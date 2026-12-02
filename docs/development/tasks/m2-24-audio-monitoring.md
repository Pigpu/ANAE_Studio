# M2-24 · 峰值表、波形与频谱

- **负责人** A。
- **前置** [M2-21](m2-21-stereo-routing.md)、[M2-12](m2-12-basic-filters.md)。
- **状态** Tech Leader 复验主流程通过，初始化失败后的支路清理待 [M2-24b](m2-24b-monitor-setup-cleanup.md)。

## 执行交接

### 目标与基线

在 ANAE 编辑器中点击「试听」，就能看到工程输出的峰值表、波形和频谱。峰值表显示最近一小段声音的最大振幅，用数字满刻度分贝（dBFS）表示。波形显示振幅随时间的变化，频谱显示各个频率的强弱。用户可以调低增益或接上滤波器，再点一次「试听」来检查变化。

从 `cks-aoba/AudioForge` 的 `feat/m2-editor-checkpoints` 开工。本机使用 `D:/Intern/ANAE/sonic-kiln-starter/work/github-m2-22c-publish`。克隆在写交接前干净，GitHub 分支与本地 `HEAD` 都是 `f9d2db3c873daa7e9387d51aa313994c995a9c84`。它与已验收的 `62d59b876091808ed48f3a340af63d5670634406` 有同一棵 Git 文件树，两笔提交同父。原项目目录现在也是同一分支和提交，其中有本地 `AGENTS.md` 和 `benchmarks/clap/` 的改动。用发布克隆开展 M2-24，便于单独复验和提交。换机后从同一功能分支拉取，并带上这份交接。素材回归复用 [M2-23](m2-23-portable-project-assets.md) 和 [M2-22c](m2-22c-sample-binding-history.md) 的用例。

### 允许修改的路径

- `apps/anae-editor/src/` 接入编辑器的试听会话、绘制和读数。图表放在工作区内、可平移缩放的画布之外。
- `packages/renderer-webaudio/src/` 只接入试听观察所需的 Web Audio 输出节点与会话清理。使用现有编译和离线渲染流程。
- `tests/anae-editor/` 增加峰值换算、频率坐标、声道和会话清理的回归测试。交付后在本卡和 `docs/PROGRESS.md` 记录命令、结果、复现步骤、接口影响和实测 WAV。`docs/STATUS.md` 在实现或验证状态变化时更新。

### 可复用的接口

- 编辑器的 `App.vue` 通过 `engine.startPreview()` 请求试听。SDK 校验工程修订后把图快照传给 `createWebAudioRenderer()`。现有 `PreviewSession.stop()`、`finished` 和 `AbortSignal` 可用于停止、自然结束和取消。沿用 `playGeneration`，在旧请求异步返回时丢弃它。
- `analyzeGraphDuration()` 和 `analyzeExportDuration()` 分析的是时长。沿用它们现有的调用和试听长度。峰值、波形和频谱需要从浏览器的音频节点中读取实际样本。样本播放器继续用 `engine.ts` 按节点和素材身份解析的绑定。
- `scheduleSignal()` 为试听和离线渲染共用。试听部分已经拿到 `output` 增益节点，可以在该节点上接一条观察支路。当前试听请求虽然填写了 `channels: 1` 和 `sampleRateHz: 48000`，但实际信号的左右声道和采样率要从 Web Audio 图读取。浏览器的 `AnalyserNode` 可读取最近的时域样本和频谱数据。[Web Audio 规范](https://www.w3.org/TR/webaudio/#AnalyserNode)

### 实施顺序与边界

1. 先在 Chrome 验证观察支路。让 Web Audio 渲染器在试听成功时交出与本次 `PreviewSession` 对应的输出节点。编辑器拿到 SDK 返回的当前会话后再启动监测。支路读取试听淡入淡出与保护增益之后、送往浏览器输出之前的信号。保留播放器原本的扬声器连线，分析支路的输出保持未连接。以单独的声道转换节点把单声道送到左右两侧，再分开读 L／R。两声道素材保留原来的左右声道，防止一侧被取平均后掩盖。
2. 用浮点样本求窗口内的 `max(abs(sample))`，再用 `20 * log10(peak)` 得到 dBFS。零幅度显示「静音」或 `−∞`，空闲显示「未试听」。波形用同一个样本窗口，振幅轴固定，便于对比增益变化。频谱先用 `fftSize = 2048`，频率格宽用 `AudioContext.sampleRate / fftSize`，读取 `getFloatFrequencyData()`。关掉频谱平滑，以便快速切换时清除旧读数。图表给出 Hz 和声道标识。静音时清空频谱的主峰标记，绘图时妥善处理浏览器返回的 `−Infinity`。
3. 用一个 `requestAnimationFrame` 循环更新图表，只在当前试听有效时运行。复用采样数组。手动停止、自然结束、重播、取消或失败、成功打开另一工程、成功清空画布和组件卸载时，都要取消更新、清空读数并断开分析支路。分析支路初始化失败时，显示监测不可用，用户仍可正常试听。打开损坏工程失败时继续显示当前有效会话。释放支路时只断开它的连线，保留原试听节点的停止淡出和清理时机。
4. 保留试听快照语义，播放期间编辑只影响下一次试听。分析状态保存在编辑器内存里，不写进工程、历史或修订。范围限于工程输出监测，节点级探测、峰值保持、导出自动归一化、Agent 与新 DSP 节点留给后续任务。

### 接口影响与审批

建议给 Web Audio 渲染器的 `createWebAudioRenderer()` 增加可选的本地观察回调。回调按 `PreviewSession` 提供本次试听的输出节点，原调用方可以沿用现有参数。SDK 和公共契约里的 `PreviewRequest`、`PreviewSession`、`Renderer`、`AudioEngine` 继续沿用现有签名，工程文件与 Schema 版本也沿用现状。此方案涉及渲染器工厂的公开签名扩展，由渲染器维护者 A 随本卡确认。实现时给现有调用方补兼容验证。如果实际需要扩大到 SDK 或公共契约，先列出受影响的调用方、错误行为和兼容办法，交 Tech Leader 和对应维护者确认。获批后在同一变更同步类型、Schema、示例、契约测试和文档，破坏性变更须两位开发者人工评审，架构决定记录 ADR。

### 测试命令

在 Git 克隆根目录执行。新克隆先用 `npm.cmd ci` 安装锁定的依赖。Python 契约测试使用 `jsonschema==4.23.0`。

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
npm.cmd run build
npm.cmd run dev:editor
```

自动测试至少覆盖已知峰值、零幅度、不同采样率下的频率换算，以及重播和工程切换时旧回调被丢弃。浏览器测试记录实际采样率、频率格宽、左右声道读数、使用的参数和对应 WAV 文件。按[共用验收规则](README.md#规划卡与验收)回填。

## 验收

1. 把 440 Hz 正弦波经增益接到输出。增益设为 `0.5`，点击「试听」，看到波形上下振荡，主峰落在 440 Hz 的一个频率格以内。增益改为 `0.25` 再播，稳态峰值应下降约 6 dB（允许 ±1 dB）。当前试听保护增益是 `0.08`，所以两个读数预期约为 −28 dBFS 和 −34 dBFS。分别导出 48 kHz、0.5 秒单声道 WAV，复算 24,000 帧、主频和约 0.5 的峰值比。离线 WAV 没有试听的保护增益，验收时用各自的电平基准。
2. 将同一个固定种子的白噪声节点先直连输出，然后经 500 Hz 低通接入输出。分别试听和导出。低通后的图表应显示高频减弱。读取两份真实 WAV，在相同的稳态时间段检查 2–8 kHz 相对 100–400 Hz 的能量比至少降低 6 dB。另用同一浏览器从基线和带监测的版本各导出一次同一确定性工程，使用相同的导出设置并比较 WAV 字节。
3. 把 440 Hz 正弦接到声像节点，分别拉到最左和最右。确认静音侧平直，活动侧显示峰值和频谱。导出立体声 WAV，核对声道顺序。再打开一份带立体声素材的版本 2 工程，例如左 440 Hz、右 660 Hz。核对两侧频谱、试听和真实 WAV，刷新后只打开工程文件也能恢复。
4. 把增益设为 0，确认试听中波形平直、没有频谱主峰。恢复声音后测试手动停止、自然结束和连续点「试听」，确认不留旧读数或旧声音。播放中切换到相同图 ID／修订号的另一工程，旧读数应清空，再点试听才显示新工程。缺素材或无输出导致试听失败时应显示现有错误，监测回到空闲。
5. 试听时用滚轮缩放、右键拖动画布，并检查拖节点、右键详情和接线。图表保持在画布变换之外，试听和观察不增加修订。清空后撤销可恢复工程。按 M2-22c 的同句柄用例回归素材锁定、撤销和重做，并核对锁定拒绝前后的真实 WAV。

## 2026-12-02 · 实施与验证记录

### 变更

- `createWebAudioRenderer()` 增加可选的第 4 个参数 `observe`。试听成功后回调本次 `PreviewSession` 的最终输出节点、会话和实际采样率；回调抛错时只放弃监测，不影响试听。现有 1–3 个参数的调用保持兼容。
- 编辑器 `engine.ts` 按会话保存最近一次观察结果，并通过 `takePreviewObservation(session)` 只交给匹配的试听请求。旧请求异步返回时由 `playGeneration` 丢弃。
- `App.vue` 在输出节点后接一条只读支路：`GainNode` 显式两声道上混，再分到左右 `ChannelSplitterNode` 和两个 `AnalyserNode`。单声道复制到左右，立体声保留原始左右。支路输出不连接扬声器。
- 每个动画帧读取时域与频域数据，峰值用窗口内 `max(abs(sample))` 换算 dBFS，波形按桶保留最大幅度，频谱关闭平滑。新增 `audio-monitor.ts` 和 `AudioMonitor.vue`，显示左右峰值、主频、固定 ±1 波形和 20 Hz–Nyquist 对数频谱。
- 手动停止、自然结束、重播、试听失败、成功切换工程、成功清空画布和组件卸载都会取消动画帧、清空读数并断开支路。损坏工程打开失败时保留当前会话。监测状态只存在编辑器内存，不写工程、历史或修订。

### 接口影响

- 只扩展 `packages/renderer-webaudio` 的工厂可选参数，`Renderer`、`PreviewSession`、公共 SDK、SoundGraph Schema 和工程文件格式未改。
- 现有 `createWebAudioPreview()` 和 `createWebAudioRenderer()` 调用不需要修改。新增失败路径只影响监测初始化，不改变试听结果。

### 自动检查

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
# tests 224, pass 224, fail 0

python -m unittest discover -s tests/contracts -p 'test_*.py'
# Ran 10 tests, OK

.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
# exit 0

npm.cmd run build:editor
npm.cmd run build
# 两套构建通过
```

新增 5 项测试：峰值与静音阈值、不同采样率的频率格、静音频谱主峰清空、波形降采样，以及观察回调拿到当前会话且抛错不打断试听。

### 编辑器复验

在 1600×1000 的无头 Chrome 中经 http://127.0.0.1:5183/ 操作，结果写入 [ui-result.json](../../../work/m2-24/ui-result.json)，截图在 [screenshots](../../../work/m2-24/screenshots/)。

1. 440 Hz 正弦经增益 0.5：左右峰值均为 −28.0 dBFS，主频 445 Hz，实际采样率 48,000 Hz、2,048 点、23.44 Hz/格。增益改为 0.25 后左右均为 −34.0 dBFS，主频 445 Hz。两次导出都是 48 kHz、单声道、24,000 帧，峰值 0.5 和 0.25，主频 440 Hz。试听保护增益使面板读数比 WAV 低约 28 dB。
2. 固定种子白噪声直连：面板主频 11531 Hz；经 500 Hz 低通后主频 422 Hz，峰值从 −34.0 降到 −46.4 dBFS。两份 WAV 在 100–400 Hz 与 2–8 kHz 的能量比分别为 13.778 dB 和 −20.839 dB，高频相对降低 34.617 dB。频谱截图的右侧平均亮度从 44.59 降到 27.13。
3. 声像硬左：左 −21.9 dBFS、右「静音」，左主频 445 Hz；立体声 WAV 左右峰值 1.0 和 0。硬右相反，WAV 峰值 0 和 1.0。
4. 版本 2 立体声素材：左主频 445 Hz、右 656 Hz，导出 48 kHz、2 声道、19,200 帧。刷新后只打开工程，再导出 WAV，与保存前逐字节一致。
5. 增益为 0：左右都显示「静音」，主频为「—」，波形平直；停止后回到「未试听」。自然结束 0.5 秒后回到空闲。连续点两次「试听」时旧会话没有清掉新读数。
6. 同一图 ID 和修订号的另一工程打开后监测回到空闲，再试听才显示新工程；缺素材时试听报原错误，监测保持空闲。
7. 试听中滚轮缩放和右键平移改变画布视角，监测面板不在画布变换内，修订号不变，监测继续。清空画布后监测清空，撤销恢复图后可重新试听。
8. M2-22c 锁定回归：旧采样节点绑定立体声后锁定，Ctrl+Z 被拒绝，修订不变；拒绝前后和重做后的 WAV 都是 48 kHz、2 声道、19,200 帧，SHA-256 相同。

M2-34 删除 Engine Lab 后，用默认 `npm run dev` 的 5173 端口重跑整套浏览器脚本，上述监测、停止重播、静音和带素材工程重开仍通过。默认编辑器导出与迁移前 M2-24 的 `tone-05.wav` 字节一致。

### 实测数据

| 项目 | 面板读数 | WAV |
| --- | --- | --- |
| 增益 0.5 | −28.0 dBFS，445 Hz | 0.5 峰值，440 Hz |
| 增益 0.25 | −34.0 dBFS，445 Hz | 0.25 峰值，440 Hz |
| 噪声直连 | 主频 11531 Hz | 高频/低频能量比 13.778 dB |
| 500 Hz 低通 | 主频 422 Hz，−46.4 dBFS | 高频/低频能量比 −20.839 dB |
| 硬左 | 左 −21.9 dBFS，右静音 | 2 声道峰值 1.0 / 0 |
| 硬右 | 左静音，右 −21.9 dBFS | 2 声道峰值 0 / 1.0 |
| 立体声素材 | 左 445 Hz，右 656 Hz | 2 声道、19,200 帧，重开字节一致 |

完整数值见 [measurements.json](../../../work/m2-24/measurements.json)。WAV 在 [downloads](../../../work/m2-24/downloads/)：`tone-05.wav`、`tone-025.wav`、`noise-direct.wav`、`noise-lowpass.wav`、`pan-left.wav`、`pan-right.wav`、`portable.wav`、`portable-reopen.wav`、`lock-before.wav`、`lock-rejected.wav`、`lock-redo.wav`。

### 人工验收

1. 用默认命令启动编辑器，打开 `work/m2-24/tone-gain-05.soundgraph`，点「试听」，确认左右峰值约 −28 dBFS、主频约 440 Hz，波形和频谱随声音出现。
2. 把增益改为 0.25，再点「试听」，确认峰值下降约 6 dB；分别导出 0.5 秒 WAV，复算帧数、峰值和主频。
3. 打开噪声直连和低通样例，比较面板频谱和真实 WAV 的高频能量。
4. 打开声像硬左、硬右和 `portable.soundgraph`，核对左右峰值、主频和立体声 WAV。
5. 测试静音、停止、自然结束、连续试听、工程切换、缺素材、清空撤销和画布缩放平移。
6. 按 M2-22c 的锁定用例检查拒绝前后的 WAV。

### 已知问题

- 监测读取的是试听保护增益之后的信号，面板峰值比离线 WAV 低约 28 dB，两者按各自电平基准验收。
- 分析窗口是 2,048 个样本，48 kHz 下约 42.7 ms；主频按 FFT 格取整，440 Hz 显示为 445 Hz，误差不超过一个 23.44 Hz 的格。
- 波形使用固定 ±1 振幅轴，低电平信号的线条很细；频谱用对数频率轴，低频格更宽。
- 监测不提供峰值保持、节点级探测、导出归一化或频谱平滑。
- 分析支路初始化失败时显示「监测不可用」，试听继续；本轮没有在真实浏览器中强制制造该失败。

## 2026-12-02 · Tech Leader 统一复验

- 在 Chrome 158 从默认入口重跑十组界面场景。增益减半时左右峰值均从 −28.0 降到 −34.0 dBFS，频谱主峰为 445 Hz，落在 440 Hz 的一个频率格以内。两份 WAV 都是 48 kHz、24,000 帧，实测主频 440 Hz，峰值 0.5 和 0.25。低通使 2–8 kHz 相对 100–400 Hz 的能量比下降 34.62 dB。
- 硬左、硬右、静音、停止重播、自然结束、工程切换、平移缩放、清空撤销、缺素材及锁定保护通过。立体声样例重开前后 WAV 逐字节一致，锁定拒绝与重做也保留相同的 WAV。使用相同浏览器导出的纯音与 `f9d2db3` 基线逐字节一致。[浏览器记录](../../../work/tech-leader-m2-24-34/ui-result.json) · [WAV 测量](../../../work/tech-leader-m2-24-34/wav-review.json)
- 在真实浏览器强制分析器创建失败。试听继续，但已接上的分析支路未立即断开。另开 [M2-24b](m2-24b-monitor-setup-cleanup.md) 返修。
