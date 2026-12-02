# M2-11 · 白噪声与粉红噪声

- **负责人** A。
- **前置** [M2-10](m2-10-audio-export-quality.md)、[M2-04c](m2-04c-shared-render-node-fan-out.md)。
- **状态** Tech Leader 技术验收通过，待用户确认听感。

## 执行交接

- **交付。** 在「声源」添加白噪声和粉红噪声。沿用图的种子与现有模块注册方式，让同一工程可以重复渲染。
- **改动范围。** `apps/anae-editor/src/`、`packages/renderer-webaudio/`、所在的本地模块实现和对应测试。
- **实现顺序。** 沿用增益和混音器的内建节点注册方式，通过现有注册表向 SDK 提供两条独立的模块定义。渲染器用 `SoundGraph.seed` 和节点 ID 生成稳定的随机序列，按实际采样率与时长构建音频缓冲源。复用现有图编译、节点实例缓存和试听、离线调度。模块卡片使用「声源」分类，噪声模块定义说明两种频谱特点及可接的音频输出。Plugin API、公共 SDK 和工程文件格式沿用现状。
- **边界与回归。** 同一个噪声节点分两路应共享信号，两个同类节点实例应有独立随机流。重新连线、调整布局或改变节点枚举顺序不会改变同一 ID 的随机序列。默认试听音量和停止清理沿用现有流程。直接接输出的噪声需要输入导出时长，接有归零包络的增益后可自动导出。

## 验收

分别把两种噪声接到增益和输出试听。从 SDK 查询模块定义。同一环境、图、种子与配置下重复导出 WAV，校验 PCM 样本一致。用替换种子后的样例确认波形变化，并用同配置的多个频段测量核对粉红噪声比白噪声更偏低频。复验同节点分叉、两个噪声实例、保存重开和两种导出时长模式。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-11-30 · 实施与验证记录

- **[engine.ts](../../../apps/anae-editor/src/engine.ts)**：内建注册 `anae.white-noise` 与 `anae.pink-noise`，无输入、一个音频输出，经 SDK 发现。
- **[renderer-webaudio](../../../packages/renderer-webaudio/src/index.ts)**：按 `graph.seed`、节点 ID 和噪声类型哈希出种子，用固定 PRNG 构建 `AudioBufferSourceNode`；白噪声为均匀随机，粉红噪声用 Paul Kellet 滤波器。同一节点信号在编译和构建缓存中共享，不同节点 ID 得到独立随机流。
- **[module-palette.ts](../../../apps/anae-editor/src/module-palette.ts)**：两种噪声加入「声源」，带中文名称和频谱提示。
- **[duration.test.ts](../../../tests/anae-editor/duration.test.ts)**：噪声直连为持续；噪声经归零增益为有限；滤波器尾部不猜结束时间。
- 样例：[white-seed42](../../../work/m2-11/white-seed42.soundgraph) · [white-seed43](../../../work/m2-11/white-seed43.soundgraph) · [pink-seed42](../../../work/m2-11/pink-seed42.soundgraph) · [fan-single](../../../work/m2-11/fan-single.soundgraph) · [fan-dual](../../../work/m2-11/fan-dual.soundgraph) · [independent-a](../../../work/m2-11/independent-a.soundgraph)

### 浏览器与音频结果

- 声源分组出现「白噪声」「粉红噪声」，SDK 列表可查询；两种噪声均可接到增益和输出并试听。
- 同一 0.4 秒白噪声工程连续导出两次，WAV 文件字节完全一致；换成 seed 43 后文件不同。
- 同一噪声节点分两路各经 0.5 增益进 Mixer，输出回归为单路的 2.000 倍，逐样本最大差 1 LSB；两个独立白噪声节点同 seed 导出，波形不相同，相关系数约 -0.03。
- 频谱测量（100–500 / 800–1200 / 2000–8000 Hz）：白噪声低频/高频能量比 0.74，粉红噪声 16.02。
- 噪声直连输出时导出对话框为手动时长 0.5；经 0.4 秒归零增益后自动显示 0.40 秒，WAV 为 19,200 帧。
- 样例与结果：[ui-result.json](../../../work/m2-12/ui-result.json) · [fan-result.json](../../../work/m2-11/fan-result.json) · [下载文件](../../../work/m2-11/downloads/)

### 已知问题

- 噪声源没有独立音量参数，使用固定幅度，整体音量由下游增益控制。
- 粉红噪声采用常用 IIR 近似，未做逐样本标准谱校准。
- 同节点分叉由渲染器的信号和 AudioNode 缓存保证，当前未在 UI 上单独显示共享状态。

## 2026-11-30 · Tech Leader 复验

- 编辑器声源分组可找到两种噪声。独立读取交付文件，同种子重复导出的 WAV 字节一致，换种子后不同。分两路的 WAV 与单路样本乘二相比，差异最多为 16 位音频的一个量化单位。两份独立节点样本的相关系数约为 −0.014。
- 用 Hann 窗比较 100–500 Hz 与 2,000–8,000 Hz 两段的平均能量。粉红噪声的低频/高频比约为 17.34，白噪声约为 0.82。试听听感由用户确认。
