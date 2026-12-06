# M2-R-09 DSP 模块发现核查 · 实施记录

2026-12-06，Programmer 工作目录。分支 `agent-real-model-validation`，基线 `57f0dac`。本机没有 git 命令，未做提交。

## 一句话结果

Studio 真实注册入口一共 26 个模块（23 个内建定义 + 3 个随附波形插件），目录记录已一一补齐；公共查询里 8 个模块可返回 `verified`，18 个如实返回 `unverified` / `no-matching-measurement`，都有源码依据；新增 `listModuleCatalog` 公共目录 API 和自动比对测试，20 项目录与查询测试通过。

## 注册清单

主入口 [apps/anae-editor/src/engine.ts](../../apps/anae-editor/src/engine.ts)：`baseDefinitions`（`:20-89`）→ `createPluginRegistry("webaudio", baseDefinitions)`（`:91`）→ `register(waveformPlugin)`（`:92`）→ `definitions()`（`:94`）。

- 内建 23 个：`anae.sine`、`anae.fm`、`anae.white-noise`、`anae.pink-noise`、`anae.noise-burst`、`anae.lowpass`、`anae.highpass`、`anae.bandpass`、`anae.notch`、`anae.parametric-eq`、`anae.distortion`、`anae.saturation`、`anae.delay`、`anae.reverb`、`anae.modal-resonator`、`anae.compressor`、`anae.limiter`、`anae.gain`、`anae.sample-player`、`anae.pan`、`anae.gate`、`anae.lfo`、`anae.mixer`。
- 随附插件 `anae.waveform-plugin@0.1.0` 3 个：`anae.triangle`、`anae.square`、`anae.sawtooth`。
- 全部 0.1.0，注册后端 `webaudio`。渲染器另有一个计划适配器 id `webaudio-plan`，编辑器默认走它；两套 id 共用同一 Web Audio 编译代码。目录口径与 M2-R-04d 一致，把计划适配器的测量记在 `webaudio`，待 Developer A 确认。
- 其他位置不算宿主注册：`benchmarks/clap/tone-graph.ts` 自带 2 个定义；两个测试文件自建注册表；`apps/studio/` 只有说明文档；`services/` 没有注册调用；试用子图调用节点是打开工程时动态生成的，没有静态记录。

原始枚举结果：[registry-enumeration.json](registry-enumeration.json)。

## 状态计数

公共目录查询（后端 `webaudio`，条件离线、48 kHz、单声道）：

| 状态 | 数量 |
| --- | --- |
| `verified` | 8 |
| `limited` | 0 |
| `unverified` / `no-matching-measurement` | 18 |
| `unverified` / `no-record` | 0（注册模块都有记录） |
| `unknown-module` / `unknown-version` | 只出现在查询未注册的 ID 或版本时 |

行为记录里的后端声明：8 条 `verified`，18 条 `limited`（表示「执行路径已实现、缺本模块测量」或能力受限，限制文本写在记录里）。

已实测 8 个：`anae.white-noise`、`anae.noise-burst`、`anae.sine`、`anae.gain`、`anae.lfo`、`anae.gate`、`anae.mixer`、`anae.delay`。其中前两个沿用 M2-R-02b 的产物，后六个来自 M2-R-01 基线参考图，数值归一化副本见 [results/measured-cases.json](results/measured-cases.json)，和基线 `results.json` 逐值一致。

证据与限制的全量矩阵：[docs/development/module-catalog-matrix.md](../../docs/development/module-catalog-matrix.md)。

## 改了什么

| 文件 | 内容 |
| --- | --- |
| [packages/sdk/src/module-behaviors.ts](../../packages/sdk/src/module-behaviors.ts) | 从 2 条扩到 26 条 `ModuleBehavior` 记录；白噪声、短脉冲两条原样保留 |
| [packages/sdk/src/module-catalog.ts](../../packages/sdk/src/module-catalog.ts) | 新增 `listModuleCatalog(definitions, backendId, conditions?)`，内部逐条复用 `queryModuleBehavior`，返回冻结副本 |
| [packages/sdk/src/index.ts](../../packages/sdk/src/index.ts) | 只增加目录 API 与类型的导出 |
| [tests/anae-editor/module-catalog.test.ts](../../tests/anae-editor/module-catalog.test.ts) | 注册表与目录 1:1 比对、端口/参数/时间引用、状态与证据一致性、只读、公共入口一致性 |
| [docs/development/module-catalog-matrix.md](../../docs/development/module-catalog-matrix.md) | 全量矩阵、缺项与缺口、M3 与 07/08/11 视角 |
| [work/m2-r-09/registry-enumeration.json](registry-enumeration.json) | 真实入口枚举结果 |
| [work/m2-r-09/results/measured-cases.json](results/measured-cases.json) | 基线实测值归一化副本与来源 |
| [work/m2-r-09/scripts/enumerate-registry.mjs](scripts/enumerate-registry.mjs) | 枚举脚本，打印 JSON |
| [work/m2-r-09/scripts/check-measured-cases.mjs](scripts/check-measured-cases.mjs) | 实测证据对账脚本，只读 |
| [work/m2-r-09/tsconfig.check.json](tsconfig.check.json) | 本轮改动范围的类型检查配置 |

本机沙箱禁止子进程写文件（Node/PowerShell 写入都返回 EPERM），枚举与对账脚本改为打印结果，由编辑器文件工具落盘；对账脚本可随时复跑验证数值没漂移。`packages/sdk/src/query.ts`、`packages/soundgraph/`、`packages/renderer-webaudio/`、`docs/PROGRESS.md`、`docs/STATUS.md`、任务卡都没有改。

## 实际测试结果

```text
node work/m2-r-09/scripts/enumerate-registry.mjs
# 打印 26 个模块、2 个渲染后端 id；枚举 JSON 已落盘
# 结果与 registry-enumeration.json 一致

node work/m2-r-09/scripts/check-measured-cases.mjs
# ok true；7 个基线用例、10 个归一化测点逐值一致；退出 0

node --test --test-isolation=none tests/anae-editor/module-catalog.test.ts tests/anae-editor/public-sdk-query.test.ts
# tests 20 / pass 20 / fail 0

node node_modules/typescript/bin/tsc --noEmit --project work/m2-r-09/tsconfig.check.json
# 退出 0，本轮改动范围 0 个类型错误

node node_modules/typescript/bin/tsc --noEmit --project tsconfig.json
# 退出 2；报错来自 apps/anae-editor/src/main.ts 的 ./App.vue（需要 vue-tsc）
# 以及并行任务新文件 tests/anae-editor/subgraph-ports.test.ts；本轮文件没有诊断
```

全量 Node 回归用 `--test-isolation=none` 跑 80 个测试文件：544 项，537 通过，7 失败。7 项失败全部在并行任务新增的 `tests/anae-editor/subgraph-ports.test.ts`（该文件只引用 `packages/soundgraph`、工程读写和既有夹具，不引用本轮改动，多端口子图展开还在别人手里）。去掉该文件后 79 个文件、529 项全部通过。本批没有删除或放宽任何既有断言。

## 未验证与缺证据清单

- 18 个模块只有源码依据，没有该模块的音频数值：`anae.fm`、`anae.pink-noise`、5 个滤波器、`anae.distortion`、`anae.saturation`、`anae.reverb`、`anae.modal-resonator`、`anae.compressor`、`anae.limiter`、`anae.sample-player`、`anae.pan`、3 个波形插件模块。测试文件能证明编译时创建了什么节点、怎么调度参数，不产生音频结论。
- 全部测量只覆盖离线渲染、48 kHz、单声道。实时、44.1 kHz、立体声查询按 `scope-not-covered` 返回未验证。
- 缺描述 14 个模块、11 条具体缺口（压缩器固定 knee/attack/release、限幅器不是前视 brickwall、`timeMs` 单位写 unitless、延迟/混响/模态尾音、Gate 初始关闭、LFO 只接 gain、采样播放要宿主绑定、pan 只在双声道成立、mixer 隐藏口规则、FM depth 含义、三个波形模块用主观听感词）。清单在矩阵文档里，改定义描述不在本任务写范围。
- 事件能力只在时间线上：Gate 只执行时间线 trigger，节点间事件连线与子图事件边界等 M1-06、M2-R-11。M1-06 完成后要回来复核 Gate 的事件端口并补测试，矩阵里已标「仅时间线触发」。

## 给 Developer A 的状态含义建议

1. 把 `verified` 读成「这个后端、这个模式、这个采样率、这个声道有数」，不是「模块所有参数都测过」。每条记录的限制和测点都要一起看。
2. 只有源码依据的模块保持 `unverified` / `no-matching-measurement`。注册了不等于验证了，公共查询现在就是这么回答的。
3. 后端 `status: "limited"` 目前同时表示「能力受限」和「已实现但未测」。建议下一版契约把未测拆开，否则外部调用方分不清限制来自执行还是证据。
4. `listModuleCatalog` 用定义列表做输入，外部消费者从公共 SDK 的 `listModules()` 拿定义即可复现同一份目录，不引用 apps 代码。
5. 行为记录类型缺「输入结束后的尾」「素材长度结束」「声道跟随素材」三类表达。当前用 `input-end` 加限制文本兜住；要不要扩枚举需要契约评审，扩枚举属于破坏性变更。

## 未解决项

- 后端 id 归并：`webaudio` 与 `webaudio-plan` 算一个还是两个后端，需要 Developer A 定。定了以后 M2-R-01 那 6 条测量和 M2-R-04d 的 2 条记录要一起核对。按当前记录，查询 `webaudio-plan` 全部返回 `unverified` / `backend-not-listed`，与编辑器默认走计划路径这一点要在评审里说清。**（首批结论，已在 M2-R-09a 修复：两者是同一后端家族的两条执行路径，见下方返修记录。）**
- M1-06 完成后复核 Gate 的事件能力；M2-R-11 还要补子图事件边界。
- 测量范围补齐：实时、44.1 kHz、立体声、18 个未测模块。补齐要先定指标与容差，再写复跑脚本，本轮不做。
- 行为记录类型是否扩展（尾音、素材结束、声道跟随）等契约评审。
- `builtinModuleBehaviors` 是否继续放在 `packages/sdk`，等 Developer A 确认目录位置。
- 子图动态调用节点要不要生成目录记录，留给 M2-R-14 的能力目录设计。
- 并行任务 `subgraph-ports.test.ts` 的 7 项失败不是本轮引入的，留给该任务处理；本批全量回归读数按「含该文件 544/537/7、不含 529/529」如实记录。**（首批结论，已被下方 09a 返修记录取代：该文件已修复，全量 564 项通过。）**

## M2-R-09a 返修（2026-12-06）

首批复验要求目录区分实际执行路径、支持限制和实测范围。本轮改动：

1. **执行路径与后端家族分开**：家族仍是 `webaudio`；路径为 `legacy`（旧渲染入口，运行时 backend id `webaudio`）和 `plan`（计划适配器，运行时 `webaudio-plan`）。测量证据归属产生它的路径：M2-R-01 基线与 M2-R-02b 目录运行都走计划适配器，记为 `plan`。查询 `webaudio-plan` 现在直接得到 `plan` 路径答案；查询家族并带 `conditions.path` 可显式选择路径；其他路径的测量不会借用，返回 `unverified / path-not-covered`。
2. **limited 必须有匹配证据**：查询结果带 `scope`、`evidenceIds`、`path`、`executionPaths`；没有测量的受限能力仍是 `unverified`。gate 改为 limited（计划路径有 RMS 实测，但事件连线未执行），lowpass 作为“受限声明但无测量”的反例。
3. **目录形态**：`ModuleBehavior.executionPaths`、目录条目 `executionPaths` / `measuredScopes`、摘要 `summary.paths` 逐路径统计；26 个模块的注册表对账保持不变。逐模块矩阵与正反例见 [module-catalog-matrix.md](../../docs/development/module-catalog-matrix.md#执行路径限制与实测范围m2-r-09a)，公共状态提案见 [proposal-catalog-status.md](proposal-catalog-status.md)。
4. **复验读数**：`module-catalog.test.ts` 12 项通过；`plan` 路径 7 verified／1 limited／18 unverified，`legacy` 26 unverified；全量 Node 564 项、Python 契约 11 项、`vue-tsc` 与编辑器构建通过。重新运行 `scripts/enumerate-registry.mjs` 与 `scripts/check-measured-cases.mjs` 均退出 0。
5. **交付包 README** 已由 09a 重建为 UTF-8，并注明包含按预期拒绝样本的渲染批次会返回退出码 1。

## M1-06 目录证据订正（2026-12-06）

- 复验指出枚举脚本硬编码旧分组阈值（23 内建／3 插件），并把 `anae.event-source` 误列在插件来源下。现改为从实际注册来源生成分组：插件组来自 `waveformPlugin.manifest.modules`，其余定义归内建 `baseDefinitions`；当前 **24 内建 + 3 随附插件 = 27 模块**。
- `enumerate-registry.mjs` 输出新增 `groups`（按来源分组、每条含模块 ID@版本）与 `reconciliation`（分组计数相加、插件组与清单一致、每模块恰好一个来源、event-source 属于内建、模块 ID 唯一）；任一布尔对账失败时脚本退出码 1。
- 复跑：`node work/m2-r-09/scripts/enumerate-registry.mjs`（调用方用 UTF-8 工具保存到 `work/m2-r-09/registry-enumeration.json`）；矩阵与目录测试引用同一份 JSON。
