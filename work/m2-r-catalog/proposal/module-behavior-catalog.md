# M2-R-02b 模块行为目录 · 返修稿（待 A、B 评审）

2026-12-05 · Programmer 返修。范围仍是 `anae.white-noise@0.1.0` 与 `anae.noise-burst@0.1.0`。公共接口、图 Schema、工程格式和渲染算法都没有改动。本目录提供字段提案、兼容用例、带条件的确定性验证和失败样例。

本轮按 [M2-R-02 独立验收](../review.md) 的两项返修修改：证据绑定到实际后端与运行模式并记录测量范围；订正种子输入、短脉冲波形和 0.018 秒的含义。Tech Leader 的 D1–D6 建议列为待 A、B 确认的选项，本轮没有据此改公共接口。

## 结论

两个声源的实际发声可以写成精简的机器可读记录。查询现在回答「这个模块、这个版本、这个后端、这组运行条件下有没有实测证据」，五种状态与四种未验证原因分开。换一个未测后端或未测运行模式，查询返回未验证，不再借用 Web Audio 的离线证据。

## 已核对的事实

| 事实 | 白噪声 | 短噪声脉冲 |
| --- | --- | --- |
| 波形 | 每个样本取均匀随机值 | 每个样本取均匀随机值，再乘二次衰减包络 |
| 包络 | 无 | 0.7 × (1 − i／(N−1))²，N = ceil(duration × 采样率) |
| 模块输出界限（单位增益） | 0–0.25 | 0–0.7 |
| RMS | 0.25／√3 ≈ 0.14434 | 随 duration 变化，不写固定值 |
| 时长 | 不设内部停止，铺满请求的渲染或导出窗口 | 由 `duration` 参数决定，0.005–0.08 秒，向上取整到整帧 |
| 建议写入值 | 无参数 | 0.018 秒。渲染器没有回退值，图上必须显式写 |
| 起音 | 渲染起点 | 渲染起点 |
| 结束 | 窗口结束 | 参数时长末尾；包络最后一点为 0 |
| 种子 | FNV-1a 哈希 `${graph.seed}:${node.id}:${color}`，两种声源的 color 都是 `white` | 同左 |
| 后端 | webaudio，离线渲染已验证 | webaudio，离线渲染已验证 |

渲染路径对所有模块统一加 8 ms 首尾线性淡入淡出（`fadeSeconds = 0.008`）。模块输出界限、淡入淡出和实测峰值是三件不同的事：3 秒白噪声的实测峰值正好到 0.25，短噪声的包络理论最大值为 0.7，而 60 ms 实测峰值为 0.518。目录把界限写在 `output.range`，把淡入淡出与实测峰值写在后端限制和证据里。

源码位置：噪声编译在 `packages/renderer-webaudio/src/index.ts` 的 `compileNode`（343–355 行），缓冲填充在 `buildSignal` 的 noise 分支（1222–1252 行）。

## 实际 WAV

Chrome 158.0.8127.108，48 kHz 单声道，离线渲染。本轮复跑的 8 份 WAV 与独立验收保存的副本逐字节相同。

| 用例 | 实测 |
| --- | --- |
| 白噪声 3 秒 | 峰值 0.25；0.15–0.25、1.0–1.1、2.0–2.1、2.85–2.95 秒四个窗的 RMS 为 0.14503、0.14422、0.14363、0.14298；时长分析返回 continuous |
| 同一张图重新渲染 | 144,000 帧全部相同 |
| 图种子加 1 | 143,988 帧不同，RMS 仍在 0.14244–0.14519 |
| 白噪声接 0.2 增益 1 秒 | RMS 0.02901、0.02885、0.02877（数学期望 0.02887），峰值 0.04999；与 M2-R-01 记录的同图 WAV 逐样本相同 |
| 短噪声 60 ms | 第一个非零样本在第 1 帧，最后一个在第 2863 帧（0.05965 秒），其后全零；峰值 0.51752 |
| 短噪声建议值 18 ms | 最后一个非零样本 0.01783 秒，其后全零；峰值 0.23264 |
| 短噪声 80 ms | 最后一个非零样本 0.07956 秒，其后全零；峰值 0.55737 |

最后几个非零样本早于参数时长，原因是二次衰减尾巴掉到 PCM16 最小量化单位以下，量化后成为零。

## 字段提案

行为记录是宿主维护的独立目录项，按精确模块与版本登记，`schemaVersion` 跟随记录格式升版。

| 字段 | 必需 | 含义 | 白噪声 | 短噪声 |
| --- | --- | --- | --- | --- |
| `schemaVersion` | 是 | 记录格式版本 | `"0.1.0"` | `"0.1.0"` |
| `moduleId`、`moduleVersion` | 是 | 记录对应的精确模块 | `anae.white-noise`、`0.1.0` | `anae.noise-burst`、`0.1.0` |
| `role` | 是 | 声源、处理、调制或路由 | `source` | `source` |
| `output.signal`、`channels`、`unit` | 是 | 输出类型、声道、单位 | audio、mono、linear | audio、mono、linear |
| `output.range` | 是 | 单位增益下模块自身输出的绝对上下界 | `[-0.25, 0.25]` | `[-0.7, 0.7]` |
| `output.rms` | 否 | 可测的固定电平 | `0.14434` | 不写 |
| `output.distribution` | 是 | 载波的样本分布 | `uniform` | `uniform` |
| `output.envelope` | 是 | 乘到载波上的包络 | `none` | `quadratic-decay` |
| `timing.continuity` | 是 | 持续或一次性 | `continuous` | `one-shot` |
| `timing.start` | 是 | 起音条件 | `render-start` | `render-start` |
| `timing.stop` | 是 | 停止条件 | `render-end` | `parameter: duration`，含 `required`、`fallback: "none"`、`suggestedDefault: 0.018` 与范围 |
| `determinism.seedInputs` | 是 | 种子取自哪些值 | `graph.seed`、`node.id`、`noise.color` | 同左 |
| `backends[]` | 是 | 后端 ID、宿主声明与限制 | webaudio | webaudio |
| `evidence[].kind` | 是 | `source` 或 `measured` | 2 条源码、3 条实测 | 2 条源码、4 条实测 |
| `evidence[].backendId`、`mode`、`sampleRateHz`、`channels` | 实测必需 | 测量时的后端与条件 | webaudio、offline、48000、1 | 同左 |
| `evidence[].id` | 实测必需 | 公开结果可以引用的稳定证据 ID | 3 个 | 4 个 |

实测证据仍保留 `artifact`、`caseId`、`field`、`value`、`tolerance`，指向 `results.json` 里的具体字段。测试会重新读取该文件，并把 `backendId`、`mode`、`sampleRateHz`、`channels` 与结果文件的运行条件逐项核对。这样「声明与渲染一致」可以自动检查。

类型定义见 `prototype/behavior-catalog.ts`，数据见 `prototype/descriptions.ts`，JSON Schema 见 `proposal/behavior-record.schema.json`，导出的样例见 `proposal/example-records.json`。

## 查询：五种状态与四种未验证原因

`queryModuleBehavior(definitions, registry, moduleId, moduleVersion, backendId, request?)`，`request` 可给 `mode`、`sampleRateHz`、`channels`，省略的条件不参与筛选。

| 状态 | 触发条件 | 附带信息 |
| --- | --- | --- |
| `verified` | 模块与版本存在，后端已声明，且有实测证据覆盖请求条件 | 行为记录、实测范围、证据 ID |
| `limited` | 后端声明为 limited | 行为记录与限制列表 |
| `unverified` | 见下方四种原因 | `reason`、已知版本，以及已测范围 |
| `unknown-version` | 模块存在，版本不存在 | 已知版本列表 |
| `unknown-module` | 模块不存在 | 无 |

| 未验证原因 | 含义 |
| --- | --- |
| `no-record` | 模块已登记，但没有行为记录。旧目录的每个模块都落在这一档。 |
| `backend-not-listed` | 记录里没有这个后端。 |
| `no-matching-measurement` | 后端已声明，但没有这个后端的任何实测证据。新声明的后端不能借用别的后端的测量。 |
| `scope-not-covered` | 有该后端的实测，但运行模式、采样率或声道不在其中。返回值列出已测范围。 |

三个负例已经入库：

1. 给白噪声记录追加一个 `{ id: "unmeasured-backend", status: "verified" }`，查询该后端返回 `unverified`、`no-matching-measurement`。返修前的原型返回 `verified`，独立验收的复现脚本现在通过。
2. Web Audio 的离线证据不能认证实时模式。查询 `{ mode: "realtime" }` 返回 `unverified`、`scope-not-covered`，并列出 `offline / 48000 / mono`。
3. 查询 44.1 kHz 或立体声返回 `scope-not-covered`，说明现有记录只覆盖 48 kHz 单声道离线渲染。

## 兼容方案

1. 图与 Schema 不动。行为记录不进 SoundGraph，0.2.0 工程照旧读取和保存。
2. 目录是宿主维护的独立数据，按精确模块与版本登记。旧目录没有行为记录时，查询对每个已登记模块返回 `unverified`、`no-record`，不报错。
3. 旧插件清单照旧通过注册。实测：不带行为字段的清单注册成功；带行为字段的清单也能通过当前的字段校验，但注册表不把它当作已验证能力，查询仍返回 `unverified`、`no-record`。
4. 查询入口建议为 SDK 的 `describeModuleBehavior(id, version, backendId, conditions?)`。`listModules` 与 `describeModule` 的签名、错误码和返回结构保持原样。
5. 行为记录的 `schemaVersion` 独立升版。旧记录在新版本中可以显式拒绝或保留读取，具体策略随第一次真实升版决定。

## 失败与边界样例

| 样例 | 现象 | 影响 |
| --- | --- | --- |
| `failures/burst-missing-duration.soundgraph` | 引擎能打开（图校验通过），渲染返回 `INVALID_GRAPH`「Noise burst duration must be between 0.005 and 0.08 seconds.」 | 目录把 `duration` 标为必须有值、无回退。执行时才发现缺参数属于 M1／M2-R-03 的评估范围，本轮不改渲染器。 |
| `failures/unknown-module.soundgraph` | 打开时返回 `UNKNOWN_MODULE` | 与下一行的错误无法区分 |
| `failures/unknown-version.soundgraph` | 打开时返回 `UNKNOWN_MODULE` | 新查询把它报为 `unknown-version` 并给出已知版本 |

## Tech Leader 建议与待 A、B 确认项

| 议题 | Tech Leader 建议 | 本轮状态 |
| --- | --- | --- |
| D1 字段位置 | 首轮用宿主维护的独立目录，按精确模块、版本、后端查询 | 原型已按这个形状实现，`NodeDefinition` 未改。A、B 待确认 |
| D2 查询入口 | SDK 提供独立查询，沿用现有 Core 查询和图校验 | 提案保留独立查询建议。A、B 待确认 |
| D3 插件自报 | 保留自报说明，标明未独立验证；可信宿主负责验证状态 | 用例覆盖：插件声明不产生已验证结果 |
| D4 证据载荷 | 公开结果提供证据 ID 与适用范围，仓库路径与值留在测试记录 | 查询结果返回 `evidenceIds` 与 `scope`；记录仍带测试细节。是否把细节移出记录待确认 |
| D5 状态 | 保留五种结果，并用原因区分未登记、范围未覆盖和没有匹配证据 | 四种原因已实现并有用例 |
| D6 缺失表示 | 沿用现有 `describeModule` 返回形状，由独立查询报告是否有行为记录 | 未改 `describeModule`，`no-record` 承担该信息 |

## 复跑

```text
npm run dev:editor -- --port 5191 --strictPort
# 另开隔离 Chrome：--headless=new --remote-debugging-port=9354 --user-data-dir=<独立目录>
node work/m2-r-catalog/verify/run.mjs
node work/m2-r-catalog/verify/failures.mjs
node work/m2-r-catalog-review/check-backend-evidence.mjs
node --test work/m2-r-catalog/tests/behavior-catalog.test.ts
python -m unittest discover -s work/m2-r-catalog/tests -p "test_*.py"
node node_modules/typescript/bin/tsc -p work/m2-r-catalog/tsconfig.json
node work/m2-r-catalog/tools/export-records.mjs   # 修改记录后重新导出
```

`verify/run.mjs` 重写 `results/` 下的 WAV 与 `results.json`（含 `backendId`、`mode`、`rate`、`channels`），8 个用例全部通过时退出码为 0。`check-backend-evidence.mjs` 是独立验收的返修复现脚本，用来确认未测后端不再返回 `verified`。

## 未验证与限制

- 只核对了两个噪声源。Gate、Gain、LFO 和带尾音的效果器留给下一批目录用例。
- 实测条件只有 webaudio 后端的离线渲染、48 kHz、单声道。实时预览、44.1 kHz 和立体声都未测，查询会按条件如实返回 `scope-not-covered`。
- 实时预览另有 `previewGainLimit = 0.08` 的监听上限，本轮没有测量。
- 短脉冲缺 `duration` 的执行缺口保留给 M1／M2-R-03。
- 未改动任何公共包、Schema、工程格式或 Agent 工具。

## 证据文件

- `results/results.json`：8 个用例的实测读数与运行条件。
- `results/dsp-baseline-rerun.json`：M2-R-01 七组基线的复跑比对。
- `failures/failure-cases.json`：三个失败图的实际诊断。
- `work/m2-r-catalog-review/results/`：独立验收保存的同批 WAV，本轮复跑与它逐字节相同。