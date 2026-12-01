# M2-05 · 节点分类与基础振荡器

- **负责人** A。**依赖** [M2-04b 删除节点时保护锁定连线](m2-04b-locked-mixer-connections.md) 修复并通过验收。
- **交付** 在现有编辑器的「添加模块」区域按用途找节点，从「声源」添加三角波、方波和锯齿波，接线后真实试听并导出。
- **状态** 技术验收通过，待用户确认编辑器听感。

## 执行交接

### 节点分类

当前模块按钮由 `engine.listModules()` 的返回值生成。按用途显示三组。「声源」放正弦波、三角波、方波和锯齿波，「信号处理」放增益，「路由与混音」放混音器。分类、中文名称和说明用同一份编辑器展示配置维护。SDK 返回哪些模块，列表就显示哪些模块。未知模块归入「其他」，空分类不显示。后续滤波、失真、调制等节点随各自任务归类。[当前模块列表](../../../apps/anae-editor/src/App.vue)

### 声源和 SDK

新模块 ID 为 `anae.triangle`、`anae.square` 和 `anae.sawtooth`，初始版本均为 `0.1.0`。统一使用正弦波已有的 `audioOut` 和 `frequency` 定义，包括 440 Hz 默认值、20–8000 Hz 范围及频率包络。每个模块的描述应写清波形和用途，调用方通过 `listModules()` 发现模块，通过 `describeModule(id, version)` 读取描述、端口和参数，再通过 `apply()` 添加实例。为模块类型使用独立的稳定 ID，为每次放置创建单独的节点实例 ID。

沿用编辑器组装入口和现有 Web Audio 振荡器工厂。可参考 Engine Lab 的注册方式，用公开 Plugin Registry 按模块 ID 和版本解析工厂，由工厂选择 Web Audio 波形。把同一个解析器传给现有渲染器，复用频率调度、Mixer、实时试听和离线渲染。新增模块可由既有 SDK 查询，公共契约和 SDK 签名沿用 0.1.0。输出仍由画布上的输出卡管理。[编辑器组装](../../../apps/anae-editor/src/engine.ts) · [振荡器注册参考](../../../apps/engine-lab/src/triangle-plugin.ts)

### 修改范围与验收

允许修改 `apps/anae-editor/src/` 和必要的 `tests/anae-editor/`。结果回填本卡和 `docs/PROGRESS.md`，实现或验证状态变化时更新 `docs/STATUS.md`。复用现有拖放、点击放置和 SDK 提交。实现中若发现需要修改公共接口或渲染器扩展边界，先列出具体问题并交回 Tech Leader。

1. 在编辑器里确认三组标题及各模块。点击放置一个新波形，再拖入另一个。重复添加同一波形，确认实例可以独立调频。
2. 用相同频率、时长和增益分别试听并导出三个新波形，核对主频相同、谐波不同。可对照方波和三角波的三次谐波，以及锯齿波的二次谐波，确认模块生成了正确波形。
3. 把两种新波形分别经增益接入 Mixer，试听并导出。断开一路后复查剩余声源，回归正弦波直连和已有混音。增益设在有足够余量的范围内，便于比较声音。
4. 从同一 SDK 验证三个新 ID 和版本都可查询，参数上下限可校验，且可经 SDK 添加、接线、渲染。运行 `npm test`、`node --test tests/anae-editor/*.test.ts` 和 `npm run build:editor`，记录实际结果及浏览器试听和 WAV 对照。

本卡验收后先做 [M2-04c 一出多连共用渲染实例](m2-04c-shared-render-node-fan-out.md)，再进入 [M2-06 无限点阵画布](m2-06-infinite-dot-canvas.md)。基础编辑任务完成后，白噪声和粉红噪声用同一分类入口验收。[基础节点路线](../developer-a-roadmap.md#基础节点与-agent-的开发顺序)

## 2026-11-30 · 实施与验证记录

### 改动文件

- [module-palette.ts](../../../apps/anae-editor/src/module-palette.ts)：维护分类、中文名、说明和节点 ID 前缀。列表按声源、信号处理、路由与混音、其他分组，空组不显示，未知模块归入其他。
- [oscillator-plugin.ts](../../../apps/anae-editor/src/oscillator-plugin.ts)：用公开 Plugin Registry 注册 `anae.triangle`、`anae.square`、`anae.sawtooth`，版本均为 0.1.0。工厂按 `moduleId` 设置 Web Audio 的 triangle、square、sawtooth 波形，频率参数沿用 440 Hz 默认值和 20–8000 Hz 范围。
- [engine.ts](../../../apps/anae-editor/src/engine.ts)：注册插件，`registry.definitions()` 交给 Core，`registry.resolveRenderer` 传给渲染器。试听和离线渲染共用同一个解析器。
- [App.vue](../../../apps/anae-editor/src/App.vue)、[style.css](../../../apps/anae-editor/src/style.css)：侧栏按组渲染，保留点击放置和拖放；节点名称、ID 前缀和分类来自同一份配置。
- [module-palette.test.ts](../../../tests/anae-editor/module-palette.test.ts)、[waveforms.test.ts](../../../tests/anae-editor/waveforms.test.ts)：新增 8 项测试，覆盖分组、未知模块、三个模块的 SDK 查询、添加、频率包络、独立实例、参数校验、接线和渲染。
- 公共契约保持 0.1.0，SDK 签名和渲染器工厂签名未改。

### 实际测试

- `npm test`：19 项通过。
- `node --test tests/anae-editor/*.test.ts`：24 项通过。
- `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts`：61 项通过。
- `npm run build:editor`：通过，23 个模块。
- `npm run build`：实验页构建通过，28 个模块。
- `python -m unittest discover -s tests/contracts -p 'test_*.py'`：8 项通过。
- 合计 69 项测试通过，其中 TypeScript 61 项、Python 契约 8 项。

### 浏览器验证

分组侧栏显示「声源」正弦波、三角波、方波、锯齿波，「信号处理」增益，「路由与混音」混音器；空分类不显示。截图在 [palette.png](../../../work/m2-05/palette.png)。

点击放置三角波和锯齿波，拖放方波，三张卡片分别生成 `tri-`、`sq-`、`saw-` 前缀的实例 ID。再放一个三角波并把第一个设为 660 Hz，第一个显示 660 Hz，第二个保持 440 Hz，两个实例互不覆盖。

把三角波和方波分别经 0.4 增益接入 Mixer in1、in2，修订号到 13；试听显示“正在试听当前工程”，随后“试听已结束”。拆掉「增益 2 → 混音器 1」后修订号到 14，试听仍能正常开始和结束。

同频 440 Hz、0.4 增益、0.5 秒、48 kHz 单声道的 WAV 测量如下，dB 为相对基频的幅度：

| 波形 | 峰值 | 基频幅度 | 2 次（880 Hz） | 3 次（1320 Hz） | 4 次（1760 Hz） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 正弦波 | 13107 | 13107 | -103.1 dB | -124.0 dB | -115.6 dB |
| 三角波 | 12985 | 10626 | -102.2 dB | -19.1 dB | -131.8 dB |
| 方波 | 12989 | 14155 | -130.0 dB | -9.5 dB | -116.7 dB |
| 锯齿波 | 12734 | 7080 | -6.0 dB | -9.5 dB | -12.0 dB |

三角波的三次谐波约 -19.1 dB，方波约 -9.5 dB，两者的偶次谐波都接近零；锯齿波的二次谐波约 -6.0 dB。三种波形的谐波结构区别明确。NumPy FFT 独立复算结果一致。

两路 Mixer 用 440 Hz 三角波和 660 Hz 方波，WAV 峰值 24146，440 Hz 幅度 10626，660 Hz 幅度 14155；拆掉方波那一路后峰值 12985，440 Hz 保持 10626，660 Hz 降到 0。文件在 `work/m2-05/triangle.wav`、`square.wav`、`sawtooth.wav`、`mix.wav` 和 `single.wav`。六次 `startPreview` 会话都正常开始并结束。

### 用户验收流程

1. 刷新 http://127.0.0.1:5176/ 。侧栏应出现三组标题，声源里有四个波形。
2. 点击放置一个三角波，拖入一个方波，再点击放置一个锯齿波。重复放一个三角波，把第一个改成 660 Hz，确认第二个仍是 440 Hz。
3. 每个新波形各接一个 0.4–0.5 的增益到输出，点试听并导出 WAV；可对照 `work/m2-05/` 下的参考文件，比较三种波形的谐波差异。
4. 把三角波和方波分别经增益接入 Mixer in1、in2，Mixer 接输出；试听并导出。拆掉方波那一路后再试听、导出，确认剩余三角波仍可播放。
5. 回归：正弦波经增益直连输出试听，M2-04 的两路正弦混音和拆线操作保持原样。

### 已知问题

- 无头浏览器只能确认试听会话开始和结束，实际音色需要你用扬声器或耳机判断。
- 分类配置在编辑器侧维护；新增模块若未加入配置，会落在「其他」。
- 谐波数值来自 0.4 增益的离线 WAV，现场试听受扬声器和音量影响。
- 当前目录没有 Git 元数据，无法核对分支或提交。

## 2026-11-30 · Tech Leader 验收

独立复跑 61 项 TypeScript 测试、8 项 Python 契约测试、契约类型检查及编辑器和实验页构建，均通过。核对模块分组的代码、测试和浏览器交付记录，并独立复算五份 WAV。三角波和方波的三次谐波分别为 −19.08 dB 和 −9.54 dB，锯齿波的二次谐波为 −6.02 dB，均相对 440 Hz 基频。混音中 660 Hz 分量为 14154.92，拆掉方波一路后降为 0.00，440 Hz 分量保持 10626.24。

技术验收通过。用户可按上文从「声源」添加三角波、方波和锯齿波复听。另用当前 SDK 和离线音频上下文替身复现，一个方波节点接 Mixer 两个输入会创建两份振荡器实例。该问题归入 [M2-04c](m2-04c-shared-render-node-fan-out.md)。
