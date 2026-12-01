# M2-04c · 一出多连共用渲染实例

- **负责人** A。**依赖** 当前 [M2-05 节点分类与基础振荡器](m2-05-module-palette-categories.md) 交付并验收。
- **交付** 一个 SoundGraph 节点从同一输出端口连出多条线时，每次渲染只创建该节点的一份实例，各条线接收同一信号。
- **状态** 已通过独立技术验收，待用户确认编辑器听感。

## 执行交接

### 复现

把一个振荡器的 `audioOut` 同时接到 Mixer 的 `in1` 和 `in2`，再把 Mixer 接到输出。当前渲染器按每条输入路径回溯并实例化。上一轮用离线音频上下文替身记录工厂调用，同一个振荡器会创建、启动两份实例。两路正弦波可以听起来相同，遇到有随机状态或内部状态的节点，两路的处理结果可能不同。[渲染代码](../../../packages/renderer-webaudio/src/index.ts)

M2-05 交付后已通过 SDK 用方波复现，同一个方波节点在两路相接时也创建了两份实例。当前基线的 69 项测试、契约类型检查和两套构建通过。当前目录缺少可用 Git 元数据，使用其他 worktree 时先核对 M2-05 实现和本卡。

### 实现范围

允许修改 `packages/renderer-webaudio/src/` 与必要的 `tests/anae-editor/`，在本卡和 `docs/PROGRESS.md` 回填实际结果。实时试听和离线渲染共用同一编译行为。按工程节点实例 ID 复用渲染节点，复用范围为一次渲染。不同节点实例各自调度。保留每条连接的目标端口。特别要验证相同输出接 Mixer 的两个输入仍按两路相加。若两个逻辑输入映射到同一个 Web Audio 输入，需要保留独立的输入线路，因为 Web Audio 会合并端点相同的重复连接。沿用现有 SDK 和公共契约。[Web Audio 连线规范](https://www.w3.org/TR/webaudio-1.0/#AudioNode)

### 验收

- 用一个声源接入 Mixer 两个独立输入，确认创建和启动一次、两条路径都参与混音，停播和结束时只清理该实例一次。再放两个同类型的独立节点，确认各有自己的渲染实例。
- 在编辑器用一个振荡器分到两个增益，再接到 Mixer。两路增益均设为 0.25，导出后拆掉一路再导出。主频和时长相同，两路峰值约为单路的两倍。另验证同一输出直接接 Mixer 不同输入时的求和。
- 运行 `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts` 和 `npm run build:editor`，记录试听与 WAV 对照结果，并复查 M2-05 的三个新波形。

## 2026-11-30 · 实施与验证记录

### 改动文件

- [渲染器](../../../packages/renderer-webaudio/src/index.ts)：编译阶段按节点 ID 缓存 Signal，构建阶段按 Signal 对象缓存 AudioNode。一次渲染内，同一个 SoundGraph 节点只创建一份振荡器、增益链和 Mixer 求和节点，各条输出线共用它的输出。
- Mixer 的每个已连接输入在求和外再建一个独立的 GainNode lane。相同输出接 in1、in2 时，两条 lane 分别接收同一信号，Web Audio 不会把两个端点合并成一次求和。
- 调度阶段只对唯一振荡器调用 start/stop；清理阶段按节点集合各断开一次；预览的 finished 按唯一声源计数。试听和离线渲染共用这套编译与构建。
- [mixer.test.ts](../../../tests/anae-editor/mixer.test.ts)：新增 3 项测试，覆盖共享实例、跨渲染新建实例和预览清理；两个独立节点的实例分离由既有混音用例复验。
- 公共契约保持 0.1.0，SDK 签名和渲染器工厂签名未改。

### 实际测试

- `npm test`：19 项通过。
- `node --test tests/anae-editor/*.test.ts`：27 项通过。
- `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts`：64 项通过。
- `npm run build:editor`：通过，23 个模块。
- `npm run build`：实验页构建通过，28 个模块。
- `python -m unittest discover -s tests/contracts -p 'test_*.py'`：8 项通过。
- 合计 72 项测试通过，其中 TypeScript 64 项、Python 契约 8 项。

### WAV 与浏览器验证

一个 440 Hz 正弦波分两路，各经 0.25 增益接入 Mixer in1、in2。两路 WAV 为 48 kHz、单声道、24,000 帧，峰值 16384，440 Hz 幅度 16384；拆掉一路后峰值 8192，440 Hz 幅度 8192。两路峰值正好是单路的两倍，主频和时长相同。NumPy FFT 独立复算一致。文件在 `work/m2-04c/two-paths.wav` 和 `work/m2-04c/one-path.wav`。

同一输出直接接 Mixer in1、in2，Mixer 后再经 0.25 增益时，两路峰值 16384，拆掉一路后 8192，峰值比同样为 2。文件在 `work/m2-04c/direct-two.wav` 和 `work/m2-04c/direct-one.wav`。这说明两条 lane 都参与了求和，没有因为端点重复而被合并。

编辑器操作：一个正弦波输出分别接两个增益，再接到 Mixer in1、in2；试听显示“正在试听当前工程”，随后“试听已结束”。拆掉「增益 2 → 混音器 1」后修订号到 9，再次试听仍正常开始和结束，页面没有脚本错误。

单元测试同时确认：同一输出接 Mixer 两个输入时只创建一个振荡器，start、stop、disconnect 各一次；两个独立节点创建两份实例；同一张图连续两次渲染各创建一份新实例；预览停止和结束时只清理共享实例一次。

M2-05 复验：三角波三次谐波仍约 -19.1 dB，方波约 -9.5 dB，锯齿波二次谐波约 -6.0 dB；两路 Mixer 峰值 24146，断开一路后 12985。数值与本卡开工前一致。

### 用户验收流程

1. 刷新 http://127.0.0.1:5176/ 。
2. 放一个正弦波、两个增益和一个 Mixer。两个增益都设为 0.25，把正弦波输出分别接到两个增益，再接到 Mixer in1、in2，Mixer 接输出。试听并导出两路 WAV。
3. 拆掉其中一个增益到 Mixer 的连线，再试听并导出。对照两份 WAV：主频都是 440 Hz，帧数都是 24,000，两路峰值约 16384，单路约 8192。
4. 再试一次把同一个输出直接接到 Mixer 的 in1 和 in2，确认试听时两路都参与求和。可对照 `work/m2-04c/direct-two.wav` 和 `direct-one.wav`；页面不显示实例数量，实例复用由 `node --test tests/anae-editor/mixer.test.ts` 验证。
5. 复查 M2-05 的三个新波形试听和 WAV，确认音色与谐波数值没有变化。

### 已知问题

- 界面没有显示“创建了几份渲染实例”的计数器；共享逻辑由自动测试和 WAV 峰值验证。
- Mixer 每个输入多了一个内部 lane 增益节点，默认增益为 1，不改变原有电平。
- 复用范围限于一次渲染；下一次试听或导出会重新创建实例。
- 当前目录没有 Git 元数据，未执行提交；M2-06 等本卡验收通过后再开工。

## 2026-11-30 · Tech Leader 验收

独立复跑 64 项 TypeScript 测试、8 项 Python 契约测试、契约类型检查和两套构建，均通过。另用现有 SDK 建立「方波 → 一个增益 → Mixer 两个输入」，以离线音频上下文替身连续渲染两次。每次都只创建、启动和清理一次方波实例，共用增益的输出接到 Mixer 两条独立输入线。第二次渲染使用新的实例。

独立复算两种接法的四份 WAV。无论经两个增益分路或把同一输出直接到 Mixer 的两个输入，两路和单路峰值分别为 16384 和 8192。四份 WAV 都是 440 Hz、48 kHz、单声道、24,000 帧。技术验收通过，实际听感按上面的用户流程确认。下一项为 [M2-06 无限点阵画布与滚轮缩放](m2-06-infinite-dot-canvas.md)。
