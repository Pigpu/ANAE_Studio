# DSP 模块目录矩阵（M2-R-09）

2026-12-06，Programmer 在独立副本 `work/anae-batch2-20261206` 分支 `agent-real-model-validation`（基线 `2a0de26`）核查 Studio 实际注册的全部 DSP 模块；M1-06 收尾按实际注册来源订正为 **24 个内建定义 + 3 个随附插件 = 27 个模块**（`anae.event-source` 属于内建 `baseDefinitions`）。本文逐个记录 ID 与版本、后端、用途、端口、参数、时间行为、控制与事件能力、证据等级和公共查询状态。自动比对入口是 [tests/anae-editor/module-catalog.test.ts](../../tests/anae-editor/module-catalog.test.ts)；公共目录实现是 [packages/sdk/src/module-catalog.ts](../../packages/sdk/src/module-catalog.ts)；本机枚举原始数据见 [work/m2-r-09/registry-enumeration.json](../../work/m2-r-09/registry-enumeration.json)（含 `groups` 与 `reconciliation` 来源对账）。

核查只做发现与比对，不新增 DSP、不改执行语义。Renderer 实现没有改动。

## 读法与状态

公共查询 `queryModuleBehavior(records, definitions, moduleId, moduleVersion, backendId, conditions)` 返回五种状态，目录 API 原样转出：

| 公共状态 | 触发条件 | 含义 |
| --- | --- | --- |
| `verified` | 存在与后端家族、执行路径、运行模式、采样率、声道都匹配的测量 | 该模块在该路径和条件下有数值证据 |
| `limited` | 有匹配测量，但后端或该路径记录列有限制 | 可执行且有数值证据，但已知限制（附带证据 ID 与测量范围） |
| `unverified` / `no-record` | 注册了定义，目录里没有行为记录 | 缺整个模块记录 |
| `unverified` / `no-matching-measurement` | 有记录，但没有该后端家族的测量 | 只有源码依据，未实测 |
| `unverified` / `backend-not-listed` | 记录没有声明被查询的后端 | 该后端没有支持声明 |
| `unverified` / `scope-not-covered` | 有测量，但不覆盖所查询的模式、采样率或声道 | 条件范围外不借用证据 |
| `unverified` / `path-not-covered` | 后端家族有测量，但不覆盖所查询的执行路径 | 路径之间不借用证据 |
| `unknown-module` / `unknown-version` | 定义里没有该模块或该版本 | 注册表里查不到 |

本文另用四类证据等级描述模块本身：

| 证据等级 | 判定 | 数量 |
| --- | --- | --- |
| 已实测 | `work/` 里有数值产物，且测量条件可追溯到脚本与后端 | 10 |
| 源码已说明、未实测 | 定义、编译和渲染代码能读出行为，没有该模块的数值产物 | 18 |
| 缺描述或描述不足 | 定义的 `description` 没覆盖会改变声音或调用方式的关键行为 | 14 个模块，11 条具体缺口（见下节） |
| 后端不支持或未实现 | 能力存在定义或端口，当前执行路径不执行 | 见「后端未实现范围」 |

本轮有数值证据的 10 个注册定义是 `anae.white-noise`、`anae.noise-burst`、`anae.sine`、`anae.gain`、`anae.lfo`、`anae.gate`、`anae.mixer`、`anae.delay`、M1-06 新增的 `anae.event-source` 与 M2-R-13b 新增的 `anae.sample-player@0.2.0`。这些测量都产生于编辑器计划适配器（执行路径 `plan`）：9 个返回 `verified`，`anae.sample-player@0.2.0` 的 start/stop/loop transport 有 WAV 与轨迹证据但按 `limited` 登记（实时试听、真实立体声素材等仍未测）。其余 18 个注册定义在两条执行路径上都只有源码依据，返回 `unverified` / `no-matching-measurement`，没有借白噪声、短脉冲或计划路径的证据。

## 注册入口与枚举范围

真实注册链在 [apps/anae-editor/src/engine.ts](../../apps/anae-editor/src/engine.ts)：`baseDefinitions`（25 个定义 / 24 个模块 ID，`:20-94`）交给 `createPluginRegistry<BaseAudioContext, OscillatorNode>("webaudio", baseDefinitions)`（`:96`），再 `register(waveformPlugin)`（`:97`），`registry.definitions()`（`:99`）就是宿主实际使用的模块表。随附插件是 [apps/anae-editor/src/oscillator-plugin.ts](../../apps/anae-editor/src/oscillator-plugin.ts) 的 `anae.waveform-plugin@0.1.0`，清单声明后端 `webaudio`、实时与离线均支持，模块为 `anae.triangle`、`anae.square`、`anae.sawtooth`（`:26-55`）。合计 **28 个注册定义 / 27 个模块 ID**（24 个内建 + 3 个随附插件；`anae.sample-player` 有 0.1.0 与 0.2.0 两个版本），模块 ID 无重复。

注册表工厂在 [packages/plugin-sdk/src/index.ts](../../packages/plugin-sdk/src/index.ts) `createPluginRegistry`（`:32-70`）。它检查定义格式、重复 ID，并要求插件同时声明实时与离线能力。

其他目录在本轮只记录、不当作宿主注册入口：

- `benchmarks/clap/tone-graph.ts` 自带 2 个定义（`anae.sine`、`anae.gain`），是基准脚本的独立定义表，不经过注册表。
- `tests/engine-lab/module-discovery.test.ts` 与 `tests/anae-editor/waveforms.test.ts` 各建一个测试用注册表，模块集合不完整，只用于验证注册规则和波形插件。
- `apps/studio/` 只有 `AGENTS.md`，没有源码；`services/` 下没有模块注册调用。
- 试用子图的调用节点由 `trialCallDefinitions()` 在打开工程时从 `subgraphDefinitions` 动态生成，不属于静态注册表；公共目录对这类动态定义没有记录，查询返回 `unverified` / `no-record`。

后端 ID 有两个实际值：渲染器工厂 `createWebAudioRenderer` 报 `webaudio`（`packages/renderer-webaudio/src/index.ts:1460-1470`），编辑器默认执行计划适配器 `createPlanWebAudioRenderer` 报 `webaudio-plan`（`:1473-1500`）。两者共用同一套编译与 `buildSignal` 代码。已评审的 M2-R-04d 记录把计划适配器的测量记在 `webaudio` 名下，本轮沿用同一口径；这个归并需要 Developer A 确认，见文末「待评审」。

## 总览

| 模块 ID@版本 | 角色 | 输入端口 | 输出端口 | 时间行为 | 控制 | 事件 | 证据等级 | 目录状态（48 kHz 单声道离线） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `anae.sine@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 已实测（经增益节点） | verified |
| `anae.fm@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.white-noise@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 已实测 | verified |
| `anae.pink-noise@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.noise-burst@0.1.0` | source | 无 | audioOut: audio | 一次性（参数时长） | 无 | 无 | 已实测 | verified |
| `anae.lowpass@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.highpass@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.bandpass@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.notch@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.parametric-eq@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.distortion@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.saturation@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.delay@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 + 回声尾 | 无 | 无 | 已实测 | verified |
| `anae.reverb@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 + 混响尾 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.modal-resonator@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 + 共振尾 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.compressor@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入（6 ms 延迟） | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.limiter@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入（6 ms 延迟） | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.gain@0.1.0` | processor | audioIn: audio；modulationIn: control | audioOut: audio | 跟随输入 | LFO 乘性调制 `gain` | 无 | 已实测 | verified |
| `anae.sample-player@0.1.0` | source | 无 | audioOut: audio | 一次性（素材长度） | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.sample-player@0.2.0` | source | start: event；stop: event | audioOut: audio | 事件起停 + 循环（参数） | 无 | start/stop 事件输入、loop 0/1 | 已实测 | limited |
| `anae.pan@0.1.0` | processor | audioIn: audio | audioOut: audio | 跟随输入 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.gate@0.1.0` | processor | audioIn: audio；open: event；close: event | audioOut: audio | 门控（时间线与事件连线） | 无 | 时间线 trigger 与节点事件连线均可执行；子图边界已实测 | 已实测 | verified |
| `anae.event-source@0.1.0` | source | 无 | eventOut: event | 一次性/定时重复（参数） | 无 | 输出无载荷 trigger，可扇出到多个事件输入 | 已实测 | verified |
| `anae.lfo@0.1.0` | modulator | 无 | controlOut: control | 连续 | 输出控制信号 | 无 | 已实测 | verified |
| `anae.mixer@0.1.0` | router | in1–in8: audio | audioOut: audio | 跟随输入 | 无 | 无 | 已实测（2 路） | verified |
| `anae.triangle@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.square@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 源码已说明未实测 | unverified |
| `anae.sawtooth@0.1.0` | source | 无 | audioOut: audio | 连续 | 无 | 无 | 源码已说明未实测 | unverified |

## 已实测证据

测量条件统一为 Web Audio 离线渲染、48 kHz、单声道。原有两条噪声记录沿用 M2-R-02b 的评审材料；新增六条来自 M2-R-01 基线参考图，数值由 [work/m2-r-09/scripts/check-measured-cases.mjs](../../work/m2-r-09/scripts/check-measured-cases.mjs) 对账到 [work/m2-r-baseline/results.json](../../work/m2-r-baseline/results.json)，归一化副本在 [work/m2-r-09/results/measured-cases.json](../../work/m2-r-09/results/measured-cases.json)。本轮没有重新渲染音频，引用的是既有产物。

| 模块 | 证据 ID | 测点 | 实测值（容差） |
| --- | --- | --- | --- |
| `anae.white-noise` | `webaudio-offline-white-peak`、`-rms`、`-gain-rms` | 3 秒连续白噪声峰值与窗口 RMS | 0.25（±0.0001）；RMS 0.14422（±0.004）；0.2 增益后 0.02901（±0.002） |
| `anae.noise-burst` | `webaudio-offline-burst-60ms-peak` 等 4 条 | 18/60/80 ms 峰值与结束样本 | 0.233 / 0.518 / 0.557（±0.01）；60 ms 最后非零样本 0.05965 s |
| `anae.sine` | `webaudio-offline-sine-440-magnitude` | 440 Hz 正弦经 0.4 增益后的幅度 | 0.39999（±0.004） |
| `anae.gain` | `webaudio-offline-gain-envelope-low` / `-high` | 0.2→0.4 线性包络两个窗口的幅度 | 0.28000（±0.006）、0.39999（±0.004） |
| `anae.lfo` | `webaudio-offline-lfo-upper-level` / `-lower-level` | 2 Hz、深度 0.8 驱动增益的上下电平 | 0.17881（±0.006）、0.03718（±0.006） |
| `anae.mixer` | `webaudio-offline-mixer-120hz` / `-280hz` | 两路输入在同一个输出里的分量 | 0.17881（±0.006）、0.17881（±0.006） |
| `anae.gate` | `webaudio-offline-gate-active-rms` / `-quiet-rms` | 三次开合窗口的 RMS | 开 0.28284（±0.004）；关 0（±0） |
| `anae.delay` | `webaudio-offline-delay-decay-ratio` | 80 ms 延迟、0.45 反馈下第二次回声与第一次的比 | 0.45000（±0.03） |

## 执行路径、限制与实测范围（M2-R-09a）

目录把「后端家族」「执行路径」「证据范围」「限制」分开表达：

- 后端家族仍是 `webaudio`（注册表、插件清单和目录记录的身份）。
- 执行路径目前有两条：`legacy`（旧渲染入口，运行时报告 backend id `webaudio`）和 `plan`（编辑器默认的计划适配器，运行时报告 `webaudio-plan`）。
- 公共查询可以直接用路径的运行时 id：`queryModuleBehavior(..., "webaudio-plan", conditions)` 解析为 `plan` 路径；也可以查询家族 `webaudio` 并传 `conditions.path = "legacy" | "plan"`。目录条目新增 `executionPaths`，每条路径独立给出 `status`、`unverifiedReason`、`evidenceIds`、`measuredScopes` 和 `limitations`；`summary.paths` 按路径分别统计。
- `limited` 必须先有匹配该路径与运行条件的测量，然后才附带证据 ID、测量范围和限制；没有测量的受限能力仍然是 `unverified`。

| 模块 | `plan` 路径 | `legacy` 路径 | 说明 |
| --- | --- | --- | --- |
| `anae.white-noise`、`anae.noise-burst`、`anae.sine`、`anae.gain`、`anae.lfo`、`anae.mixer`、`anae.delay`、`anae.event-source` | `verified` | `unverified`（`path-not-covered`） | 测量来自 M2-R-01／02b、M1-06 与 M2-R-13b 的计划适配器运行；旧路径只有源码依据，查询不能借用。 |
| `anae.gate` | `verified` | `unverified`（`path-not-covered`） | 时间线触发、节点事件连线与子图事件边界都有 WAV／轨迹对照（M1-06、M2-R-11）。 |
| `anae.sample-player@0.2.0` | `limited` | `unverified`（`path-not-covered`） | 起停/循环/复播有 Chrome 与事件轨迹证据；实时试听、真实立体声素材、嵌套定义内 transport 未测。 |
| 其余 18 个注册定义 | `unverified`（`no-matching-measurement`） | `unverified`（`no-matching-measurement`） | 两条路径都没有该模块的数值证据。 |

正反例对照（自动检查在 [module-catalog.test.ts](../../tests/anae-editor/module-catalog.test.ts)）：

- 跨路径正例：`anae.sine` 查询 `webaudio-plan` 返回 `verified`，`scope[].path = "plan"`。
- 跨路径反例：`anae.sine` 查询 `webaudio` + `path = "legacy"` 返回 `unverified` / `path-not-covered`，测量范围仍标为 `plan`，不冒充旧路径证据。
- 受限正例（注入记录）：具有同路径测量的 backend 记录若声明 `limited`，返回 `limited` 并带证据 ID／范围／限制；内建 9 个实测模块当前全部 `verified`，没有内建 limited 项。
- 受限反例：`anae.lowpass` 没有测量，即使后端记录有 `limited` 声明也返回 `unverified` / `no-matching-measurement`。
- 未测条件反例：`anae.gate` 在实时、44.1 kHz 或立体声条件下返回 `unverified` / `scope-not-covered`。
- 全量对账：注册表 28 个定义 / 27 个模块 ID（M1-06 `anae.event-source`、M2-R-13b `anae.sample-player@0.2.0`）与目录记录保持 1:1，`plan` 路径计数 9 verified／1 limited／18 unverified，`legacy` 路径 28 全部 unverified。
- M2-R-13 候选（2026-12-06）：子图定义新增 0.3.0 `samples[]`、内部 sample-player 支持与 `anae.sample-player@0.2.0` transport（start/stop 事件输入、loop 0/1）；0.1.0 定义与旧 v4 工程保持原行为。13c 修正 v4 打开路径：采样只从本文件 embedded assets 解析，冷/热会话缺素材诊断一致；多层定义素材依赖随工程另存闭包转移。

## 逐模块卡片

### 声源

**`anae.sine@0.1.0`** · 已实测 · verified

- 用途：单音正弦振荡器，M3 首批与 07/08 参考图的默认声源。
- 端口：无输入；`audioOut`（audio）。
- 参数：`frequency`，Hz，20–8000，默认 440，可自动化。
- 时间：连续；渲染起点开始振动，渲染窗口结束停止。每个渲染从新相位开始。
- 控制与事件：无控制输入、无事件口。
- 证据：定义 `engine.ts:21`；编译 `packages/renderer-webaudio/src/index.ts:634-640`；构声 `:1254-1261`；时长 `:780-783`；实测见上表。
- 限制：测得的是经增益节点后的 440 Hz；其他频率、直接单节点渲染、实时播放与立体声未测。

**`anae.fm@0.1.0`** · 源码已说明未实测 · unverified

- 用途：两算子 FM，正弦载波加正弦调制器。
- 端口：无输入；`audioOut`（audio）。
- 参数：`frequency`（Hz，20–8000，默认 440，可自动化）；`ratio`（ratio，0.25–12，默认 2，不可自动化）；`depth`（ratio，0–10，默认 2，不可自动化）。`depth` 是调制指数，频偏 = depth × ratio × 载波频率。
- 时间：连续；渲染窗口内持续。
- 控制与事件：无。
- 证据：定义 `engine.ts:22-26`；编译 `index.ts:619-633`；构声 `:992-1027`；`tests/anae-editor/fm.test.ts` 覆盖编译行为。
- 限制：没有音频测量；旁带电平、混叠与实时播放未验证。

**`anae.white-noise@0.1.0`** · 已实测 · verified

- 用途：带种子的连续白噪声。
- 端口：无输入；`audioOut`（audio）。
- 参数：无。
- 时间：连续；渲染起点到窗口结束。每帧用一次性的 AudioBufferSource，不循环。
- 控制与事件：无。
- 证据：定义 `engine.ts:27`；编译 `index.ts:343-355`；构声 `:1222-1253`；时长 `:784`；M2-R-02b 记录与产物 `work/m2-r-catalog/results/results.json`。
- 限制：模块输出界 0.25；8 ms 淡入淡出与实测峰值分开记录；实时播放、44.1 kHz、立体声未测。种子取自 `graph.seed`、`node.id`、`noise.color`。

**`anae.pink-noise@0.1.0`** · 源码已说明未实测 · unverified

- 用途：带种子的连续粉红噪声。
- 端口：无输入；`audioOut`（audio）。
- 参数：无。
- 时间：连续；渲染窗口内持续。
- 控制与事件：无。
- 证据：定义 `engine.ts:28`；编译 `index.ts:343-355`；构声 `:1222-1253`（同一噪声分支，颜色为 `pink`）；种子 `:232-250`。
- 限制：没有电平和频谱测量；输出不是均匀分布，也没有归一化。行为记录里的 `[-3.5, 3.5]` 是按滤波系数算出的保守解析界，不是实测值。

**`anae.noise-burst@0.1.0`** · 已实测 · verified

- 用途：一次短噪声脉冲，常用来激励模态共振或做撞击声。
- 端口：无输入；`audioOut`（audio）。
- 参数：`duration`，s，0.005–0.08，默认 0.018，不可自动化，必须显式写入（执行准备会从目录默认值补 0.018）。
- 时间：一次性；渲染起点开始，参数时长结束，尾部是二次衰减。最后几个非零样本会早于声明时长，因为尾巴落到 PCM16 量化步长以下。
- 控制与事件：无。
- 证据：定义 `engine.ts:29-31`；编译 `index.ts:343-355`；构声 `:1222-1253`；时长 `:784`；M2-R-02b 记录与产物。
- 限制：模块输出界 0.7；60 ms 实测峰值 0.518；实时与 44.1 kHz、立体声未测。

**`anae.sample-player@0.1.0`** · 源码已说明未实测 · unverified

- 用途：播放宿主导入并解码的 WAV/MP3 素材。
- 端口：无输入；`audioOut`（audio）。
- 参数：`sampleId`，unitless，1–2147483647，默认 1，不可自动化。这个值是当前会话的素材句柄，不是可移植素材 ID。
- 时间：一次性；渲染起点开始播放。实际结束点是素材解码长度与渲染窗口的较小者；行为记录的类型没有「素材结束」这一类，卡片与记录用 `input-end` 表达。
- 控制与事件：无；没有循环、没有传送触发。
- 证据：定义 `engine.ts:81`；编译 `index.ts:534-546`；构声 `:1181-1197`；时长 `:829`；宿主解析接口 `:174-182`；`tests/anae-editor/sample.test.ts` 覆盖编译与绑定。
- 限制：宿主没绑定素材时执行报 `UNSUPPORTED_CAPABILITY`（`Sample N is missing from this session.`）；v4 工程把 `sampleBindings` 和素材字节放在模块记录之外；声道跟随素材，行为记录类型没有「跟随素材」选项；无电平、音高与声道映射测量。

### 信号处理

**`anae.lowpass@0.1.0`** · 源码已说明未实测 · unverified

- 用途：低通滤波。
- 端口：`audioIn`（audio）→ `audioOut`（audio）。
- 参数：`frequency`（Hz，20–20000，默认 1000，可自动化）；`resonance`（dB，-40–40，默认 0，可自动化）。
- 时间：跟随输入；输入静音后没有输出。
- 控制与事件：无。
- 证据：定义 `engine.ts:32-35`；编译 `index.ts:357-382`；构声 `:1052-1064`；时长 `:789`；`tests/anae-editor/filters.test.ts` 覆盖编译。
- 限制：没有频响测量。`resonance` 按 Web Audio 约定作为 Q 传给 lowpass，单位是 dB，最大可把截止点抬升 40 dB；记录里的 `[-1, 1]` 是名义输入范围，不是带共振后的硬界。

**`anae.highpass@0.1.0`** · 源码已说明未实测 · unverified

- 用途：高通滤波。
- 端口与参数：同低通，`frequency` 与 `resonance` 单位、范围、默认值相同。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:36-39`；编译、构声、时长行号同低通；`filters.test.ts`。
- 限制：同低通，没有频响测量。

**`anae.bandpass@0.1.0`** · 源码已说明未实测 · unverified

- 用途：带通滤波。
- 端口：`audioIn` → `audioOut`。
- 参数：`frequency`（Hz，20–20000，默认 1000，可自动化）；`q`（ratio，0.1–20，默认 1，可自动化）。bandpass 的 Q 是线性品质因数。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:40-43`；编译 `index.ts:357-382`；构声 `:1052-1064`；`filters.test.ts`。
- 限制：中心增益、带宽与瞬态没有测量。

**`anae.notch@0.1.0`** · 源码已说明未实测 · unverified

- 用途：陷波滤波。
- 端口：`audioIn` → `audioOut`。
- 参数：`frequency`（Hz，20–20000，默认 1000，可自动化）；`q`（ratio，0.1–20，默认 1，可自动化）。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:44-47`；编译与构声同滤波分支；`filters.test.ts`。
- 限制：陷波深度与带宽没有测量。

**`anae.parametric-eq@0.1.0`** · 源码已说明未实测 · unverified

- 用途：单段 peaking 参数均衡。
- 端口：`audioIn` → `audioOut`。
- 参数：`frequency`（Hz，20–20000，默认 1000，可自动化）；`q`（ratio，0.1–20，默认 1，可自动化）；`gain`（dB，-24–24，默认 0，可自动化）。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:48-52`；编译 `index.ts:357-382`；构声 `:1052-1064`；`tests/anae-editor/reverb.test.ts` 里作为前置链覆盖编译。
- 限制：均衡曲线与 +24 dB 提升后的余量没有测量。

**`anae.distortion@0.1.0`** · 源码已说明未实测 · unverified

- 用途：硬削波失真。
- 端口：`audioIn`（audio）→ `audioOut`（audio）。
- 参数：`drive`（ratio，1–10，默认 2，不可自动化）。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:53-55`；编译 `index.ts:383-401`；曲线 `:252-262`；构声 `:1065-1075`；时长 `:790`；`tests/anae-editor/distortion.test.ts`。
- 限制：曲线把驱动后的信号钳到 ±1 再乘 0.5，所以 ±0.5 是源码界而非实测峰值；没有谐波与电平测量。

**`anae.saturation@0.1.0`** · 源码已说明未实测 · unverified

- 用途：tanh 软饱和。
- 端口：`audioIn` → `audioOut`。
- 参数：`drive`（ratio，1–10，默认 2，不可自动化）。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:56-58`；编译 `index.ts:383-401`；曲线 `:252-262`；构声 `:1065-1075`；`distortion.test.ts`。
- 限制：tanh 曲线按 `0.5 / tanh(drive)` 归一，±0.5 是源码界；没有谐波与电平测量。

**`anae.delay@0.1.0`** · 已实测 · verified

- 用途：带反馈与干湿比的延迟。
- 端口：`audioIn` → `audioOut`。
- 参数：`timeMs`（unitless，10–1000，默认 200，不可自动化；定义单位只能写 unitless，实际按毫秒解释）；`feedback`（ratio，0–0.9，默认 0.3）；`wet`（ratio，0–1，默认 0.3）。
- 时间：跟随输入，输入结束后还有回声尾。时长分析按 `ceil(log(0.001)/log(feedback)) × timeMs` 追加；反馈为 0 或 wet 为 0 时不追加。行为记录类型没有「输入结束后加尾」这一类，`timing.stop` 只能写 `input-end`，尾部写在后端限制里。
- 控制与事件：无。
- 证据：定义 `engine.ts:59-63`；编译 `index.ts:402-422`；构声 `:1076-1106`；时长 `:791-798`；实测见上表；`tests/anae-editor/delay.test.ts`。
- 限制：只测了 80 ms、0.45 反馈、wet 1 一组；模块内部反馈不生成图级环路，图校验仍拒绝用户环路；三个参数都没有包络支持。

**`anae.reverb@0.1.0`** · 源码已说明未实测 · unverified

- 用途：用生成冲激响应的卷积混响。
- 端口：`audioIn` → `audioOut`。
- 参数：`tailSeconds`（s，0.2–3，默认 1，不可自动化）；`wet`（ratio，0–1，默认 0.3，不可自动化）。
- 时间：跟随输入，输入结束后延续 `tailSeconds`。冲激响应按节点从 `graph.seed` 和 `node.id` 生成并归一化到单位能量。
- 控制与事件：无。
- 证据：定义 `engine.ts:64-67`；编译 `index.ts:423-441`；构声 `:1107-1126`；冲激响应 `:315-330`；时长 `:799-804`；`tests/anae-editor/reverb.test.ts`。
- 限制：没有衰减时间、音色与电平测量；`tailSeconds` 与 `wet` 没有包络支持；尾部同样无法用行为记录类型表达。

**`anae.modal-resonator@0.1.0`** · 源码已说明未实测 · unverified

- 用途：短激励打进四条非谐模态，得到金属余响。
- 端口：`audioIn` → `audioOut`。
- 参数：`frequency`（Hz，40–2000，默认 440）；`decay`（s，0.05–1.2，默认 0.6，按 T60 解释）；`gain`（linear，0–1，默认 0.8）。三个参数都不可自动化。
- 时间：跟随输入，输入结束后延续 `decay`。
- 控制与事件：无。
- 证据：定义 `engine.ts:68-72`；编译 `index.ts:442-462`；构声 `:1127-1140`；冲激响应 `:291-313`；时长 `:805-810`；`tests/anae-editor/modal.test.ts`。
- 限制：模态比固定为 1、2.756、5.404、8.933；输出电平受激励与归一化影响，没有测量；尾部无法用行为记录类型表达。

**`anae.compressor@0.1.0`** · 源码已说明未实测 · unverified

- 用途：向下压缩。
- 端口：`audioIn` → `audioOut`。
- 参数：`threshold`（dB，-60–0，默认 -24）；`ratio`（ratio，1–20，默认 4）。两个参数都不可自动化。
- 时间：跟随输入；Web Audio 动态压缩器先缓冲 6 ms，输出整体后移这个常数。
- 控制与事件：无。
- 证据：定义 `engine.ts:73-76`；编译 `index.ts:463-479`；构声 `:1141-1154`；固定 6 ms 延迟 `:16-19`；时长 `:811-817`；`tests/anae-editor/dynamics.test.ts`。
- 限制：knee、attack、release 在渲染器里固定（0、3 ms、100 ms），定义没有对应参数；没有增益衰减曲线测量。这是缺描述项。

**`anae.limiter@0.1.0`** · 源码已说明未实测 · unverified

- 用途：限制样本峰值。
- 端口：`audioIn` → `audioOut`。
- 参数：`ceiling`（dB，-24–0，默认 -1，不可自动化）。
- 时间：跟随输入；压缩级带来 6 ms 延迟。
- 控制与事件：无。
- 证据：定义 `engine.ts:77-79`；编译 `index.ts:480-494`；构声 `:1155-1173`；削波曲线 `:264-272`；`dynamics.test.ts`。
- 限制：实现是 20:1 压缩器加硬削波，不是前视 brickwall limiter；过冲与失真没有测量。

**`anae.gain@0.1.0`** · 已实测 · verified

- 用途：电平控制；当前唯一可接控制信号的模块。
- 端口：`audioIn`（audio）、`modulationIn`（control）→ `audioOut`（audio）。
- 参数：`gain`（linear，0–1，默认 0.6，可自动化）。
- 时间：跟随输入；`gain=0` 且没有包络时立即静音；包络可以在窗口内提前归零。
- 控制：`modulationIn` 最多接一个控制源，编译只接受 LFO。调制是乘性的，衰减因子为 `1 - depth/2 + (depth/2) × sine`，只衰减不放大。公共查询的 `controlTargets` 只登记 `anae.gain.modulationIn → gain`。
- 事件：无。
- 证据：定义 `engine.ts:80`；编译 `index.ts:495-522`；构声 `:1028-1051`；时长 `:818-827`；控制表 `packages/sdk/src/query.ts:19-22`；实测见上表。
- 限制：只测了一条 0.2→0.4 的线性包络；直接改 gain 参数、实时播放和其他包络未测。

**`anae.pan@0.1.0`** · 源码已说明未实测 · unverified

- 用途：等功率立体声声像。
- 端口：`audioIn` → `audioOut`。
- 参数：`pan`（ratio，-1–1，默认 0，不可自动化）。
- 时间：跟随输入。
- 控制与事件：无。
- 证据：定义 `engine.ts:82`；编译 `index.ts:547-561`；构声 `:1198-1209`；时长 `:828`；`tests/anae-editor/stereo.test.ts`。
- 限制：单声道输入会生成双声道信号，单声道渲染在目标端下混，`pan` 在单声道 WAV 里听不出效果；声道平衡与增益没有测量。这是缺描述项。

**`anae.gate@0.1.0`** · 已实测 · verified · 时间线与事件连线

- 用途：按时间线触发开合音频门。
- 端口：`audioIn`（audio）、`open`（event）、`close`（event）→ `audioOut`（audio）。
- 参数：无。
- 时间：门控；渲染起点为关闭，`open` 触发打开，`close` 触发关闭。从未打开则全程静音；渲染结束时仍开着则输入一直响到窗口末尾；同刻事件按工程顺序执行，后一个生效。
- 控制与事件：事件口接受 `graph.timeline` 里目标指向本节点 `open`/`close` 的 trigger，也接受事件连线（M1-06）。同刻顺序固定为时间线先、连线后，后者生效；子图事件边界由 M2-R-11 接通，外部事件可打开内部 Gate、内部事件可触发外部 Gate。事件载荷不支持；时间线 `parameter.set` 仍被拒绝。
- 证据：定义 `engine.ts:83`；编译 `index.ts:562-592`；构声 `:1210-1221`；时长 `:830-852`；图校验 `packages/soundgraph/src/validation.ts:158-183`；能力查询 `packages/sdk/src/query.ts:284-293`；实测见上表。
- 限制：只测了三组 0.1 s 开合；同刻顺序、仍开着结束、从未打开三种情况有测试级覆盖但没有数值测量。

### 调制与路由

**`anae.event-source@0.1.0`** · 已实测 · verified · 确定性触发源

- 端口：无输入；输出 `eventOut: event`。
- 参数：`atSeconds`（0–30 s，默认 0.1）、`intervalSeconds`（0–10 s，默认 0）、`count`（1–16，默认 1）；`count > 1` 要求 `intervalSeconds > 0`。
- 时间行为与确定性：从实例/渲染起点按 `atSeconds + index × intervalSeconds` 发触发，无随机源；同一图快照在时长分析、试听与离线渲染得到同一事件列表。
- 控制与事件：输出无载荷 trigger，可扇出到多个事件输入；事件 payload 不支持。
- 证据：M1-06 的 Gate 轨迹与 WAV 对照（时间线基线 byte-identical、重复与扇出、停播/复播），见 `work/batch2-20261206/evidence/m1-06/`。
- 未覆盖：实时可听监听的客观指标、事件时间随自动化/运行中改参、其他事件类别。

**`anae.lfo@0.1.0`** · 已实测 · verified

- 用途：正弦低频振荡器，给控制口输出连续控制信号。
- 端口：无输入；`controlOut`（control）。
- 参数：`rate`（Hz，0.1–20，默认 4，不可自动化）；`depth`（ratio，0–1，默认 0.5，不可自动化）。
- 时间：连续；渲染起点到窗口结束，每个渲染重新起相位。
- 控制：输出信号为 `(depth/2) × sine`。当前唯一能接收它的目标是 `anae.gain.modulationIn`，接别处会在编译期失败。
- 事件：无。
- 证据：定义 `engine.ts:84-87`；编译 `index.ts:523-533`；`buildLfo` `:959-971`；构声 `:1174-1180`；控制表 `query.ts:19-22`；实测见上表。
- 限制：只测了 2 Hz、深度 0.8 驱动两条增益；多来源混合、平滑、实时播放未测。这是缺描述项：定义描述没有说明它是正弦、只衰减、只接增益。

**`anae.mixer@0.1.0`** · 已实测 · verified

- 用途：把最多 8 路音频输入合并成一路。
- 端口：`in1`–`in8`（audio）→ `audioOut`（audio）。定义始终列出 8 个输入口。
- 参数：`inputs`（unitless，1–8，默认 2，不可自动化）指定当前有效输入数；接到有效数之外的口会在编译期报错。
- 时间：跟随输入；所有已接输入结束后输出结束，任一路连续则输出连续。
- 控制与事件：无。
- 证据：定义 `engine.ts:88`；输入口 `engine.ts:18`；编译 `index.ts:593-618`；构声 `:978-991`；时长 `:853-864`；实测见上表。
- 限制：只测了 2 路；每路没有独立增益，多路相加后可能超过名义范围；空连接与越界口有编译期错误但没做数值测量。

### 随附插件（波形）

**`anae.triangle@0.1.0`** · 源码已说明未实测 · unverified

- 用途：三角波振荡器。
- 端口：无输入；`audioOut`（audio）。
- 参数：`frequency`（Hz，20–8000，默认 440，可自动化）。
- 时间：连续；渲染窗口内持续。
- 控制与事件：无。
- 证据：定义 `apps/anae-editor/src/oscillator-plugin.ts:7-24`；清单 `:26-42`；`createNode` `:43-55`；渲染器回退路径 `index.ts:634-640`、构声 `:1254-1261`；注册表 `packages/plugin-sdk/src/index.ts:32-70`；`tests/anae-editor/waveforms.test.ts` 验证注册与 `OscillatorNode.type`。
- 限制：没有频谱、电平与混叠测量；描述里的「柔和、奇次谐波」是未验证的主观标签。

**`anae.square@0.1.0`** · 源码已说明未实测 · unverified

- 用途：方波振荡器。
- 端口：无输入；`audioOut`（audio）。
- 参数：`frequency`（Hz，20–8000，默认 440，可自动化）。
- 时间：连续。
- 控制与事件：无。
- 证据：同三角波，模块定义同一工厂 `oscillator-plugin.ts:7-24`，`createNode` 按模块 ID 设 `OscillatorNode.type`。
- 限制：没有测量；描述里的「明亮、空心」是未验证的主观标签。

**`anae.sawtooth@0.1.0`** · 源码已说明未实测 · unverified

- 用途：锯齿波振荡器。
- 端口：无输入；`audioOut`（audio）。
- 参数：`frequency`（Hz，20–8000，默认 440，可自动化）。
- 时间：连续。
- 控制与事件：无。
- 证据：同三角波。
- 限制：没有测量；描述里的「明亮、谐波连续」是未验证的主观标签。

## 未实测清单与缺口

18 个模块只有源码和测试级证据。测试用 Fake Web Audio 节点检查创建了哪种节点、参数怎么调度，没有产生音频数值。

| 模块 | 现有测试证据 | 缺什么 |
| --- | --- | --- |
| `anae.fm` | `tests/anae-editor/fm.test.ts` | 旁带、混叠、电平 |
| `anae.pink-noise` | `tests/anae-editor/duration.test.ts` | 频谱斜率、电平、分布 |
| `anae.lowpass` / `highpass` | `tests/anae-editor/filters.test.ts` | 截止点、斜率、共振峰值 |
| `anae.bandpass` / `notch` | `filters.test.ts` | 中心/陷波深度、带宽 |
| `anae.parametric-eq` | `tests/anae-editor/reverb.test.ts` 前置链 | 均衡曲线、提升余量 |
| `anae.distortion` / `saturation` | `tests/anae-editor/distortion.test.ts` | 谐波、电平、削波后峰值 |
| `anae.reverb` | `tests/anae-editor/reverb.test.ts` | 衰减时间、音色、电平、尾长 |
| `anae.modal-resonator` | `tests/anae-editor/modal.test.ts` | 模态频率、衰减、电平 |
| `anae.compressor` / `limiter` | `tests/anae-editor/dynamics.test.ts` | 增益衰减、过冲、延迟 |
| `anae.sample-player` | `tests/anae-editor/sample.test.ts`、`engine-render-path.test.ts` | 电平、音高、声道映射、缺素材诊断 |
| `anae.pan` | `tests/anae-editor/stereo.test.ts` | 双声道平衡；单声道渲染下无效 |
| `anae.triangle` / `square` / `sawtooth` | `tests/anae-editor/waveforms.test.ts` | 频谱、别名、电平 |

### 缺描述或描述不足

定义里的 `description` 能说明用途，但以下行为会改变调用方式或声音，描述里没写：

| 模块 | 缺口 | 建议写进描述的内容 |
| --- | --- | --- |
| `anae.compressor` | 定义只列 threshold 与 ratio | knee 0、attack 3 ms、release 100 ms 固定，另有 6 ms 延迟 |
| `anae.limiter` | 写「brickwall」 | 实现是 20:1 压缩加硬削波，不是前视限幅 |
| `anae.delay` | `timeMs` 单位写 unitless | 数值按毫秒使用；参数单位枚举里没有 ms |
| `anae.reverb` / `anae.modal-resonator` | 描述没提尾音 | 输入结束后分别追加 `tailSeconds` 与 `decay` |
| `anae.gate` | 没写初始状态 | 渲染起点关闭；从未打开无输出；渲染结束时仍开着会继续响 |
| `anae.lfo` | 只写「控制连接」 | 正弦波、深度按 `(depth/2)` 缩放、只衰减、当前只接 gain |
| `anae.sample-player` | 没写宿主前置 | 必须由宿主绑定解码素材；`sampleId` 是会话句柄；无循环与触发 |
| `anae.pan` | 没写声道条件 | 立体声语义只在双声道渲染里成立，单声道下混后听不出 |
| `anae.mixer` | 没写隐藏口规则 | 8 个口固定存在；`inputs` 之外的口接了会编译失败 |
| `anae.fm` | 没写 depth 含义 | depth 是调制指数，频偏 = depth × ratio × 载波频率 |
| 三个波形插件模块 | 用了听感词 | 「柔和/明亮/空心」没有测量依据，应改为可测描述或标注主观 |

### 后端未实现范围

- **事件连线**：M1-06 起 Gate 的 `open`/`close` 接受节点事件连线；M2-R-11 起事件可跨子图边界（外部→内部、内部→外部、子图→子图，timeline 指向 call 事件输入会重写为内部事件）。事件载荷仍不支持，`parameter.set` 跨边界留到后续。
- **定时改参**：`TimelineEvent` 的 `parameter.set` 类型和 Schema 都能表达，图校验以 `UNSUPPORTED_CAPABILITY` 拒绝，诊断是 `Timeline parameter.set is not executable in this version; use an envelope or trigger events.`。
- **控制目标**：只有 `anae.gain.modulationIn`，源只接受 LFO；其他参数不能接控制线，控制深度只能靠 LFO 的 depth 与 gain 包络间接调整。
- **采样播放**：需要宿主解码素材并绑定，公共图里没有素材字节；未绑定执行失败。
- **声像**：单声道渲染下 StereoPanner 被目标端下混，pan 不产生可听差异。
- **尾音表达**：Delay、Reverb、Modal 的结束点是「输入结束 + 尾」，行为记录类型只有 `input-end`，目录把尾长写在限制文本里。
- **插件能力**：波形插件只返回 `OscillatorNode`，插件渲染器接口只覆盖振荡器工厂；效果插件、其他后端没有实现。
- **子图调用节点**：动态生成的定义没有目录记录；`listModuleCatalog` 对这类定义返回 `unverified` / `no-record`。
- **实时与其余条件**：所有测量都是离线、48 kHz、单声道。实时、44.1 kHz、立体声查询返回 `scope-not-covered`。延迟前置（`previewGainLimit = 0.08`）没有测量。
- **其他后端**：没有 native/wasm 等后端注册，查询返回 `backend-not-listed`。

## M3 首批与 07/08/11 关键模块

| 模块 | 当前状态 | 能用来做什么 | 注意点 |
| --- | --- | --- | --- |
| `anae.sine` | verified | 单音声源、参考图载波 | 只测 440 Hz 经增益 |
| `anae.noise-burst` | verified | 撞击、共振激励 | `duration` 必须显式或由执行准备补 0.018 |
| `anae.white-noise` | verified | 噪声床、持续纹理 | 输出界 0.25 |
| `anae.pink-noise` | unverified | 可用，但没有电平依据 | 未归一化 |
| `anae.lowpass` / `highpass` | unverified | 频谱塑形 | 无实测频响，共振可达 +40 dB |
| `anae.distortion` | unverified | 削波增谐 | 无实测谐波 |
| `anae.reverb` | unverified | 空间尾音 | 无衰减测量；尾长 0.2–3 s |
| `anae.delay` | verified | 回声节奏 | 只测一组参数 |
| `anae.gain` | verified | 电平、包络、LFO 调制 | 控制只走 modulationIn |
| `anae.lfo` | verified | 驱动 gain 的周期起伏 | 唯一控制目标 |
| `anae.gate` | verified | 时间线与事件连线开合 | 事件连线、同刻顺序、重复与跨子图边界已实测 |
| `anae.mixer` | verified | 多路合并 | 有效输入数受 `inputs` 限制 |
| `anae.pan` | unverified | 双声道声像 | 单声道渲染无效 |
| `anae.sample-player` | unverified | 宿主素材播放 | 需要绑定；无循环/触发 |
| `anae.modal-resonator` | unverified | 短脉冲金属余响 | 常用组合是 noise-burst → modal |

07（子图音频端口）需要的纯音频模块、08（共享控制）需要的 gain 与 LFO、11（子图事件）需要的 Gate 三项都有可执行路径与目录记录；M1-06 补充了通用事件生产者与 Gate 事件连线，M2-R-11 接通子图边界，能力声明与实测范围一致。

## 复跑与自动校验

```text
# 注册表枚举（打印 JSON；本机沙箱禁止子进程写文件，故由编辑器工具落盘）
node work/m2-r-09/scripts/enumerate-registry.mjs

# 实测证据对账：归一化副本与 M2-R-01 基线产物逐值比对
node work/m2-r-09/scripts/check-measured-cases.mjs

# 目录与公共查询测试
node --test --test-isolation=none tests/anae-editor/module-catalog.test.ts tests/anae-editor/public-sdk-query.test.ts

# 本轮改动范围类型检查（仓库根 tsconfig 含 App.vue 既有报错，见说明）
node node_modules/typescript/bin/tsc --noEmit --project work/m2-r-09/tsconfig.check.json
```

实际读数：

- `check-measured-cases.mjs`：10 个归一化测点与基线 `results.json` 的 7 个用例逐值一致，退出 0。
- 目录与公共查询测试：20/20 通过。
- 本轮范围类型检查：0 个错误。
- 仓库根 `tsc --project tsconfig.json`：`apps/anae-editor/src/main.ts` 的 `./App.vue` 类型声明报错（vue-tsc 才能解析），另加并行任务新文件 `tests/anae-editor/subgraph-ports.test.ts` 的报错；本轮改动的 `packages/sdk` 与 `tests/anae-editor/module-catalog.test.ts` 没有诊断。
- 全量 Node 回归（80 个测试文件）：529 项通过；另一个并行任务新增的 `subgraph-ports.test.ts` 有 7 项失败，该文件只引用 `packages/soundgraph` 与工程读写，不引用本轮改动，失败留给该任务处理。

## 给 Developer A 的状态含义建议

1. `verified` 只表示「在本后端、本模式、本采样率、本声道有数值测量」，不表示所有参数、所有输入都测过。记录里的 `limitations` 要一起读，`scope` 与 `evidenceIds` 给出可复算的测点。
2. 只有源码依据的模块返回 `unverified` / `no-matching-measurement`，这是正确行为，不要为了「已注册」把它改成 `verified`。目录查询、Graph 校验和文档使用同一句话。
3. 后端记录 `status: "limited"` 现在承担两种含义：能力部分支持（Gate 事件、采样播放）和「已实现但未测」。建议下一版契约把「未测」从 `limited` 拆成单独字段或状态，否则外部消费者分不清限制来自执行还是证据。
4. `listModuleCatalog(definitions, backendId, conditions)` 的入口是数据先行：外部消费者从公共 SDK 的 `listModules()` 拿到定义，再调用目录接口，不引用 apps 代码。是否把「从 engine 直接取目录」也做成公共入口，需要评审。
5. 行为记录类型缺三类表达：输入结束后的尾（Delay、Reverb、Modal）、素材长度结束（Sample Player）、非固定声道（Sample Player）。当前用 `input-end` 与 `limitations` 兜住，建议在契约评审时决定是否扩展枚举，扩展属于破坏性变更，走两位开发者评审。

## 未解决项与待评审

- **后端标识**：`webaudio` 与 `webaudio-plan` 是否算两个后端。当前目录把计划适配器的测量归到 `webaudio`，与 M2-R-04d 已评审记录一致；需要 Developer A 确认，确认前不改记录。按当前记录，查询 `webaudio-plan` 全部返回 `unverified` / `backend-not-listed`，外部调用方要知道编辑器默认路径与目录后端 id 的这一层差别。
- **事件执行**：M1-06 已完成基础事件链（可注册的确定性事件源、普通 Event 连线驱动 Gate、离线/试听/时长共享调度），M2-R-11 已完成子图事件边界；事件载荷仍不支持，更多事件类别留待评审。
- **测量范围**：全部测量都是离屏 48 kHz 单声道。实时预览、44.1 kHz、立体声没有数据，公共查询按 `scope-not-covered` 返回未验证。
- **未测模块**：18 个模块没有数值产物。补齐要按模块挑代表参数与信号，先定指标和容差，再写复跑脚本；本轮不做。
- **缺描述**：上述 11 项需要改 `engine.ts` 或插件里的定义描述。`engine.ts` 不在本任务写范围，建议单开任务或在 07 的注册入口变更里一并处理。
- **目录位置**：`builtinModuleBehaviors` 现在放在 `packages/sdk`。Developer A 需要确认公共目录继续留在 SDK，还是迁到宿主或契约包；M2-R-04d 已把这个问题列为待评审。
- **子图调用节点的目录记录**：动态定义不会有静态记录，`unverified` / `no-record` 是唯一诚实答案。M2-R-14 的能力目录是否要为它们生成记录，需要单独设计。

## 改动文件

| 文件 | 内容 |
| --- | --- |
| [packages/sdk/src/module-behaviors.ts](../../packages/sdk/src/module-behaviors.ts) | 28 个注册定义的行为记录；原白噪声、短脉冲两条保持不变，M1-06 新增 event-source、M2-R-13b 新增 sample-player@0.2.0 记录 |
| [packages/sdk/src/module-catalog.ts](../../packages/sdk/src/module-catalog.ts) | 新增 `listModuleCatalog` 与目录类型 |
| [packages/sdk/src/index.ts](../../packages/sdk/src/index.ts) | 只加目录导出 |
| [tests/anae-editor/module-catalog.test.ts](../../tests/anae-editor/module-catalog.test.ts) | 注册表与目录自动比对、状态与证据一致性测试 |
| [work/m2-r-09/registry-enumeration.json](../../work/m2-r-09/registry-enumeration.json) | 真实入口枚举结果 |
| [work/m2-r-09/results/measured-cases.json](../../work/m2-r-09/results/measured-cases.json) | 基线实测值的归一化副本与来源 |
| [work/m2-r-09/scripts/enumerate-registry.mjs](../../work/m2-r-09/scripts/enumerate-registry.mjs) | 枚举脚本 |
| [work/m2-r-09/scripts/check-measured-cases.mjs](../../work/m2-r-09/scripts/check-measured-cases.mjs) | 实测证据对账脚本 |