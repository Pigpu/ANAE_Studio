# M1-06 最小复现：平铺事件连线在 Web Audio 执行链中断开

| 项 | 内容 |
| --- | --- |
| 日期 | 2026-12-06 |
| 工作区 | `work/anae-agent-real-model-20261204`（独立 git 仓库） |
| 分支 / 基线 | `agent-real-model-validation` / `57f0dac` |
| 任务 | M1-06 执行通用事件连线（提前探针，只做复现与缺口分析） |
| 写范围 | 仅 `work/m1-06-repro/`；未修改产品源码、产品注册表、测试或文档目录 |
| Git | 本机没有 git 可执行文件，未执行、未提交任何 git 操作 |

## 0. 一句话结论

**定义可写、图校验通过、执行计划保留，但执行不通**：本地注入的定时事件生产者 `anae.test.trigger-source@0.1.0` 的 `eventOut → anae.gate.open/close` 事件连线能通过 `validateSoundGraph`、能进入 `buildExecutionPlan`（顺序与连线都在），但 Web Audio 渲染链没有任何沿事件连线传递触发的通路——legacy 路径渲染成功却只调度 Gate 的初始关闭（没有 0.1s open、没有 0.7s close），默认 plan 路径则把事件生产者当作未知/无 renderer 的节点直接报 `UNSUPPORTED_CAPABILITY: No renderer for this oscillator.`。

## 1. 交付物与复跑

```text
work/m1-06-repro/
├── README.md                     ← 本文件
├── flat-event-gate.soundgraph    ← 最小平铺失败图（纯 JSON SoundGraph，图 fixture）
├── probe.mjs                     ← Node 可复跑探针，输出 JSON 并自校验 13 项断言
└── result.json                   ← probe.mjs 的实际输出（13/13 passed）
```

在仓库根目录 `work/anae-agent-real-model-20261204/` 复跑：

```text
node work/m1-06-repro/probe.mjs
```

- 退出码 `0`：全部断言符合当前失败样例预期；`1`：源码/环境变化使断言不符。
- 探针直接 `node` 可跑，不依赖 `node:test`；宿主若需要测试运行器形式，可用
  `node --test --test-isolation=none work/m1-06-repro/probe.mjs`（实测同样 exit 0）。
- 探针会写 `work/m1-06-repro/result.json`。若运行环境禁止进程写仓库内文件（本例的
  DSH 子代理沙箱即如此），它会回退写到系统临时目录，并在 stderr 打印实际路径；
  stdout 仍是同一份 JSON。交付的 `result.json` 就是该 JSON 的原样落盘。
- 沙箱下 Node 测试运行器的子进程管道可能被拒（EPERM），所以脚本采用普通 `node`
  进程运行；探针自身不 spawn 子进程。
- `result.json` 的 `sourceFingerprints` 记录本次运行读到的产品源码/夹具文件字节数与
  SHA-256 前 16 位。该工作区同时有并行的 M2-R-07/09 候选改动（`packages/soundgraph`、
  `packages/contracts`、`apps/anae-editor`、`packages/sdk` 在本次会话中被修改），
  指纹用于判断证据对应的文件状态；文档里的行号可能随并行改动漂移，以函数名、
  指纹和 `result.json` 为准。

环境：Node `v24.18.0`（win32/x64），TypeScript 源文件由 Node 原生类型剥离直接加载，
无需安装新依赖。

## 2. 最小平铺失败图

`flat-event-gate.soundgraph` 是一份符合 `SoundGraph 0.2.0` 的纯 JSON：

| 节点 | 模块 | 参数 | 说明 |
| --- | --- | --- | --- |
| `open-source` | `anae.test.trigger-source@0.1.0` | `atSeconds: 0.1` | 本地注入的定时事件生产者（**不在产品注册表**） |
| `close-source` | `anae.test.trigger-source@0.1.0` | `atSeconds: 0.7` | 同上 |
| `osc` | `anae.sine@0.1.0` | `frequency: 440` | 可确定声源 |
| `gate` | `anae.gate@0.1.0` | `{}` | 现有 Gate，`audioIn:audio`、`open:event`、`close:event` |

| 连线 | from | to | 类型 |
| --- | --- | --- | --- |
| `open-source-gate-open` | `open-source.eventOut` | `gate.open` | event → event |
| `close-source-gate-close` | `close-source.eventOut` | `gate.close` | event → event |
| `osc-gate` | `osc.audioOut` | `gate.audioIn` | audio → audio |

输出：`gate.audioOut`。`timeline: []`（关键：图中**没有**任何 target 指向 Gate 的时间线事件，
开关动作只能来自事件连线）。

本地事件生产者定义（只在探针内注入给 `validateSoundGraph` / `buildExecutionPlan` /
`createAnaeCore`，不写入产品注册表）：

```json
{
  "id": "anae.test.trigger-source",
  "version": "0.1.0",
  "description": "本地测试用定时事件生产者；不在产品注册表中",
  "inputs": [],
  "outputs": [{ "id": "eventOut", "kind": "event" }],
  "parameters": [
    {
      "id": "atSeconds", "description": "Event time from instance start",
      "unit": "s", "minimum": 0, "maximum": 30, "default": 0.1,
      "automatable": false
    }
  ]
}
```

期望事件轨迹（本任务要固定的参考语义，当前**未实现**）：

```text
t=0.10s  open-source.eventOut → gate.open   → Gate 打开
t=0.70s  close-source.eventOut → gate.close → Gate 关闭
```

## 3. 实测结果（`result.json` 的 checks 摘要）

> 本节数据来自 `result.json`（`generatedAt: 2026-12-06T05:40:32.663Z`），运行时刻的
> 源码指纹见该文件 `sourceFingerprints`。工作区有并行候选改动，复跑前请先对比指纹。

产品注册表现状由只读导入 `apps/anae-editor/src/engine.ts` 的
`baseNodeDefinitions()` 得到：26 个模块，包含 `anae.gate@0.1.0`，**不包含**任何事件
生产者；编辑器默认渲染路径为 `"plan"`。用产品定义直接 `createAnaeCore(fixtureGraph, …)`
被拒：`UNKNOWN_MODULE: Unknown module anae.test.trigger-source@0.1.0.`

### a) 图校验接受事件连线（同类端口）

| 用例 | 实际结果 |
| --- | --- |
| fixture 原图 | `{ ok: true }` |
| `eventOut → gate.audioIn`（错类型） | `INVALID_GRAPH: Invalid connection event-output-to-audio-input at gate.audioIn.` |
| 两个生产者接到同一个 `gate.open` | `INVALID_GRAPH: Input gate.open already has a source.` |

即：类型规则、单来源规则都生效，事件-事件连线本身完全合法。

### b) 执行计划保留节点与连线

- `buildExecutionPlan(fixtureGraph, localDefinitions)` → `ok: true`
- 执行顺序：`["open-source", "close-source", "osc", "gate"]`
- plan snapshot 中事件连线仍在：`open-source-gate-open`、`close-source-gate-close`
- snapshot `timeline` 为空

### b2) 公共写入入口 + 注入定义可以真正建出这张图

`createAnaeCore(emptyGraph, localDefinitions)` 后通过一次 `graph.apply` 提交
4 个 `node.add`、3 个 `connection.add`、1 个 `output.set`：`ok: true`，revision 0 → 1，
两条事件连线原样存储；`listModules()` 能看到本地定义、`describeModule()` 可查询。
**所以“定义可写、校验通过、计划保留”成立，缺口只在执行。**

### c) Web Audio 执行路径：事件连线不产生任何 Gate 动作

按 `tests/anae-editor/timeline.test.ts` 的做法，把 `globalThis.OfflineAudioContext`
替换为捕获型假实现，实际跑 `createWebAudioRenderer(...).render()`（1s / 48kHz / mono）：

```text
legacy 渲染：renderOk = true（产出 96044 字节 WAV）
Gate 增益节点调度事件（实际）：
  [ { kind: "set", value: 0, timeSeconds: 0 } ]
即只有“初始关闭”一条；0.1s open 与 0.7s close 都不存在。
Gate 实际事件轨迹： [ { timeSeconds: 0, open: false } ]
```

同一份编译结果驱动的时长分析也把图当成静音：

```text
analyzeGraphDuration(fixture)      → { kind: "finite", seconds: 0 }
analyzeExportDuration(fixture, 48k) → { kind: "finite", seconds: 0 }
```

默认的 plan 渲染路径（编辑器默认）直接失败：

```text
createPlanWebAudioRenderer(...).render({ plan })
→ UNSUPPORTED_CAPABILITY: No renderer for this oscillator.

analyzePlanDuration(plan)
→ UNSUPPORTED_CAPABILITY: No renderer for this oscillator.
```

原因链（已实测，不是推断）：`neededNodeIds()` 沿**全部**连线回溯，事件连线把
`open-source` / `close-source` 拉进“需要准备的节点”集合；`compileOutputInOrder()`
按 plan 顺序逐个 `compileNode()`，事件生产者落到 `compileNode` 末尾的“通用振荡器”
分支，没有 renderer → 失败。补充实验：即使宿主给事件生产者注册一个 renderer，
可扩展点也只有 `OscillatorFactory`（必须返回振荡器并带 `frequency` 参数），于是得到
`INVALID_GRAPH: The oscillator frequency is missing.`——渲染器根本没有“事件输出”的执行概念。

### d) 基线与对照：时间线 trigger 能正常驱动同一 Gate

把图换成“同一 osc→gate，`timeline` 两条 target 指向 `gate.open/close` 的 trigger”
（事件连线全部移除），legacy 与 plan 两条路径都成功：

```text
Gate 增益节点调度事件（legacy 与 plan 相同）：
[
  { kind: "set", value: 0, timeSeconds: 0 },
  { kind: "set", value: 1, timeSeconds: 0.1 },
  { kind: "set", value: 0, timeSeconds: 0.7 }
]
analyzeGraphDuration → { kind: "finite", seconds: 0.7 }
```

**对照结论**：Gate 对“时间线 trigger”的调度本身是好的；差异只来自“事件连线”这条
通路——同样 0.1s open / 0.7s close 的内容，写成时间线事件能执行，写成事件连线不能。

### 对照总表

| 用例 | 图校验 | 执行计划 | legacy render | plan render | 实际 Gate 事件 |
| --- | --- | --- | --- | --- | --- |
| 事件连线图（本任务失败样例） | 通过 | 通过（含 2 条事件边） | 成功但静音 | 失败 `No renderer for this oscillator.` | 仅 `set(0)@0s` |
| 时间线 trigger 基线 | 通过 | 通过 | 成功 | 成功 | `set(0)@0s`、`set(1)@0.1s`、`set(0)@0.7s` |

## 4. 缺口定位（按文件 / 职责）

| 职责 | 位置（本次运行时刻源码；基线 57f0dac + 并行候选） | 现状 | M1-06 需要补什么 |
| --- | --- | --- | --- |
| 注册入口 | `apps/anae-editor/src/engine.ts:20-89`（`baseDefinitions`；`anae.gate` 定义在 `:83`） | 26 个模块，只有 `anae.gate` 声明了 event 输入，没有任何 event 输出模块 | 在公共注册路径增加至少一个可注册的确定性定时事件生产者；产品注册表不硬编码测试模块 |
| 插件/渲染绑定 | `packages/plugin-sdk/src/index.ts:11-76`（`validDefinition` / `createPluginRegistry` / `resolveRenderer` 返回 `createNode`，即 `OscillatorFactory`） | 渲染扩展点只表达“音频振荡器源”，没有事件生产者/事件输出绑定 | 增加事件生产者到执行计划的编译绑定（不是音频工厂）；`PluginManifest`/后端能力声明需能区分“产生音频/产生事件” |
| 图校验 | `packages/soundgraph/src/validation.ts:105-139`（连线检查，含通道策略） | 只检查 `output.kind === input.kind`、通道兼容、单来源、无环；事件连线合法 | 保留现有规则；若要区分事件类别（open/close 语义仍由目标端口决定）则在事件端口上补类别/兼容检查，不要只靠端口 id |
| 时间线持久化 | `packages/soundgraph/src/validation.ts:158-183`、`packages/contracts/src/index.ts:79-82` | `timeline` 事件 target 指向节点端口，0.2.0 兼容读取 | 保留 timeline 语义不变；新事件连线不新增持久化字段，除非最小失败图证明必须升级（当前不能证明） |
| 图路由 | `packages/renderer-webaudio/src/graph-routing.ts:38-70` | 全部连线（含 event 边）都建立了索引，但没有按端口类型/事件语义的查询 | 增加“事件输入 → 来源连线/来源生产者”的查询；事件边应与 audioIn 的音频递归明确分离 |
| 编译调度 | `packages/renderer-webaudio/src/index.ts:332-644`（`compileNode`）、`646-656`（`neededNodeIds`）、`664-689`（`compileOutputInOrder`） | Gate 只读 `graph.timeline.filter(target.nodeId === gate)`；`neededNodeIds` 把事件生产者当音频依赖 | 把“事件收集/调度”从音频信号递归中拆出：先按计划顺序编译事件生产者得到 `(timeSeconds, open/close, 来源顺序)`，再在 Gate 编译时与 timeline trigger 合并；事件生产者不进入音频编译递归 |
| Gate 编译/构建 | `packages/renderer-webaudio/src/index.ts:562-592`、`1210-1220` | 合并后的事件数组已能正确 `setValueAtTime`（时间线基线已证明） | 只需把事件连线来源并入 `GateSignal.events`，调度处不用改语义 |
| 时长分析 | `packages/renderer-webaudio/src/index.ts:780-865`（gate 分支）、`886-934` | 复用同一编译结果；事件连线图被判为 finite 0s，导出按钮会得到 0 秒 | Gate `signal.events` 一旦包含事件连线来源，时长分析自动正确；同时要让 plan 路径不再因事件生产者而报错 |
| 执行计划语义 | `packages/soundgraph/src/execution-plan.ts:48-74` | `ExecutionPlan` 只有节点顺序 + 图快照，所有节点一视同仁 | 明确“事件生产步骤 / 音频 DSP 步骤”分类，或在文档与类型注释中规定事件生产者步骤的执行时机（相对实例起点，先于音频构建即可）；避免渲染器把事件生产者当音频节点准备 |
| 公共契约 | `packages/contracts/src/index.ts:25-29`（`PortDefinition`）、`:149-154`（`RenderRequest`） | 端口只有 `kind` 和可选通道策略；没有事件实例/事件数据/宿主外部事件入口 | M1-06 首个切片可以不加持久化字段，但需在契约文档记录事件类别、时间戳、同刻顺序、数据、未连接、停播/重播语义；M2-R-11 才需要外部事件入口与跨边界负载 |
| 编辑器渲染路径 | `apps/anae-editor/src/engine.ts:104`（默认 `"plan"`）、`172-243`（`planForExecution`/`buildPlanRenderer`） | 默认走 plan；事件图会在 plan 编译阶段失败 | 修好 plan 编译后默认路径直接可用；`legacy` 仅作对照，不应作为自动回退掩盖 plan 失败 |

### 失败样例定位（症状 → 代码）

| 症状 | 定位 |
| --- | --- |
| 事件连线不被 Gate 消费 | `packages/renderer-webaudio/src/index.ts:571-575`：只取 `graph.timeline` 且 `target.nodeId === id` |
| 事件生产者被当音频依赖编译 | `packages/renderer-webaudio/src/index.ts:646-656`：`neededNodeIds` 沿 `routing.incoming(id)`（不分端口类型）回溯 |
| plan 渲染报 `No renderer for this oscillator.` | `packages/renderer-webaudio/src/index.ts:634-635`：未知模块落到通用振荡器分支 |
| 事件图被判静音/0 秒 | `packages/renderer-webaudio/src/index.ts:830-851`：gate 的 `signal.events` 为空 → `{ seconds: 0 }` |
| 产品注册表不接受事件生产者 | `apps/anae-editor/src/engine.ts:20-89` 无该模块；`packages/anae-core/src/index.ts:63` 校验时由 `packages/soundgraph/src/validation.ts:98` 返回 `UNKNOWN_MODULE` |

## 5. 预期语义（供 M1-06 实现与 M2-R-11 使用，当前未实现）

> 以下是本探针建议固定的最小语义，需要 M1-06 任务卡评审确认后再写进契约/测试。
> “现状”列只是本次基线实测结果。

| 语义项 | 建议规则 | 现状 |
| --- | --- | --- |
| 事件类别 | 第一个切片只支持离散 trigger 事件；动作由目标事件输入端口决定（`gate.open` / `gate.close`），事件本身不携带动作。事件端口 `kind: "event"`，类别/负载先不持久化。 | 端口只有 `kind`，无类别，但校验不阻止 event→event |
| 时间戳 | 生产者参数 `atSeconds` 为相对实例起点（渲染/试听 t=0）的秒数，有限且 ≥ 0；越界/非有限应在提交或编译时给 `INVALID_GRAPH` 诊断。 | 校验只覆盖 timeline 时间，不覆盖生产者参数语义 |
| 同刻顺序 | 同一 Gate 同一时刻的多个事件按“项目顺序”稳定排序，后者决定 Gate 状态（沿用现有“later wins”）；建议合并顺序：timeline 事件保持数组顺序在前，事件连线按来源节点在 `graph.nodes` 中的项目顺序、再按连接在 `graph.connections` 中的顺序在后。具体顺序需 M1-06 评审固定。 | Gate 对 timeline 已实现“项目顺序 + 后者胜”；事件连线无任何顺序概念 |
| 重复触发 | 每次事件实例都生效；同状态重复 open/close 幂等（`setValueAtTime` 重复写同一值），不做去重。 | 无执行通路 |
| 事件数据 | 首个切片不带负载；未来若需要负载（力度、音高、类别），必须单独提案并升级契约/工程格式，不能静默扩展。 | 契约无事件实例/负载表示 |
| 未连接 | 事件输入允许未连接（Gate 不动作）；事件输出允许未连接（生产者无副作用，不报错）。单输入仍限制一个来源。 | 校验已允许未连接；事件输出未连接无诊断问题 |
| 停播与重播 | 每次渲染/试听从 t=0 重建事件轨迹；停止释放节点，重播不残留旧事件/旧状态；离线与实时共用同一语义和顺序。 | timeline 基线已满足；事件连线无调度 |
| 兼容 | 保留 0.2.0 时间线 trigger 语义与读取；只含 timeline 的旧图行为不变；同一 Gate 同时有 timeline 和事件连线时按上面的合并规则处理。 | 本次实跑 `node --test --test-isolation=none tests/anae-editor/timeline.test.ts`：11 tests / 11 pass（未改动该文件） |

## 6. 与 M1-06 / M2-R-11 的边界建议

### M1-06（平铺图）

1. 先只做平铺：事件生产者 → Gate 等现有消费者；不碰子图展开。
2. 事件生产者进产品注册表与公共目录，但“生产者模块 id/版本”在评审前可用测试模块名（如本探针的 `anae.test.*`）；不要让声音名称/测试关键词进入默认生产路径。
3. 执行链路最小改动建议：
   - `compileNode` 增加“事件生产者 → 事件轨迹”的编译分支，或新增独立的 `compileEvents()` 阶段；
   - Gate 的事件数组 = timeline trigger（过滤 target 为自身）∪ 沿事件连线到达的实例（排序后）；
   - `neededNodeIds` / `compileOutputInOrder` 不能再把事件生产者当音频依赖：事件生产者要么单独准备，要么在音频递归里跳过但仍在计划顺序里表达；
   - `GateSignal.events` 与 `buildSignal` 的 `setValueAtTime` 调度保持不变（时间线基线已证明正确）。
4. 测试建议：把本目录 fixture 作为公开夹具；断言 Gate 增益调度事件恰为 `[0@0, 1@0.1, 0@0.7]`（与时间线基线相同）；同时保留 `tests/anae-editor/timeline.test.ts` 全绿；`analyzeGraphDuration` 应得到 `finite 0.7`。
5. 诊断：未知事件生产者、越界 `atSeconds`、Gate 不支持的事件目标端口都要有稳定错误码与文本。
6. 离线/实时共用同一事件调度语义（同一 `Signal` 编译结果），不做两套。

### M2-R-11（子图事件边界，依赖 M1-06）

1. 复用 M1-06 的事件实例/时间戳/同刻顺序语义，不在子图层另立一套。
2. 子图定义端口：当前并行候选（M2-R-07，`packages/soundgraph/src/subgraph.ts`）的 0.1.0 旧定义仍要求零输入、单音频输出（约 `:321-328`），而候选 v0.2.0 已把定义端口扩为统一端口（Audio/Control/Event 各 0..n，含输入/输出映射与 required/optional）。M2-R-11 应在这份候选评审冻结后接入事件端口，不要基于旧单输出模型另写一套。
3. 事件执行边界：当前候选在展开时显式拒绝事件执行——子图调用的事件输入连接返回 `UNSUPPORTED_CAPABILITY ... not executable until M2-R-11`（约 `:712-714`），timeline 事件指向子图调用也返回同类错误（约 `:730-737`）。M2-R-11 要把这两处拒绝替换成真实执行与来源追踪：外部事件 → 内部 Gate、内部事件生产者 → 外部消费者，并保留“定义版本 + 实例路径 + 局部 ID”的可反查来源（参考 `expandSubgraphs` 的调用输出重映射代码）。
4. 外部事件入口需要新的宿主级入口（`RenderRequest`/预览请求增加事件输入，或定义事件注入契约）；这是 M2-R-11 的范围，M1-06 不应提前发明持久化字段。
5. 子图定义内的 timeline 与事件连线如何共存需要明确边界：建议 timeline 仍是宿主级 0.2.0 持久化语义，子图边界只走事件连线，避免两套时间语义混用；当前候选对“timeline 指向子图调用”显式拒绝（约 `:730-737`），可直接作为 M2-R-11 的待办清单。
6. 验收矩阵 E（双向事件）：外部事件打开内部 Gate、内部事件驱动外部消费者；用本目录的“期望轨迹 + WAV + 时间线基线”作为平铺参考，再对照子图边界结果。

> 注：`packages/soundgraph/src/subgraph.ts` 在本探针运行期间正被并行 M2-R-07 候选修改
> （基线 57f0dac 上约 400 行，本次运行指纹见 `result.json` 中约 38 KB 的版本）。上面的
> 行号是候选状态；评审/合并后请以函数名与最新文件为准。

## 7. 已知限制 / 未验证项

- 本次只证明调度层（Gate gain 的 `setValueAtTime` 事件数组）差异；假 `OfflineAudioContext` 返回静音缓冲，未验证真实 WAV 波形。真实 WAV 对照属于 M1-06 实施后的验收。
- 未验证浏览器实时试听（`createWebAudioPreview`/`AudioContext`）路径；但离线与实时共用 `scheduleSignal`，修复点相同。
- 事件生产者是探针本地定义，不是产品模块；模块命名、参数单位、是否需要多个事件输出端口、是否支持事件类别，均待 M1-06 评审。
- 本次实跑了 `tests/anae-editor/timeline.test.ts`：11 tests / 11 pass（未改动该文件）；但没有运行整个仓库测试套件。
- 工作区并行候选：探针运行期间 `packages/soundgraph`、`packages/contracts`、`apps/anae-editor`、`packages/sdk` 正被并行的 M2-R-07/09 任务修改，证据对应的文件指纹已写入 `result.json` 的 `sourceFingerprints`。并行候选的中间状态可能让 Node 类型剥离暂时无法加载 SoundGraph 入口（本会话观察到一次 `ERR_INVALID_TYPESCRIPT_SYNTAX: A method cannot be readonly`，随后由并行任务修复）；复跑失败时先确认并行候选是否可加载，再判断是否为探针问题。
- 沙箱环境限制：本会话内 Node 进程不能直接写仓库内文件，`result.json` 由探针 stdout 原样落盘；在正常本机环境复跑会直接写目标文件。

## 8. 复跑记录

以下为 2026-12-06 13:40（`result.json` 的 `generatedAt: 2026-12-06T05:40:32.663Z`）实跑：

```text
node work/m1-06-repro/probe.mjs
→ exit 0；result.json: checksSummary { total: 13, passed: 13, failed: 0 }

node --test --test-isolation=none work/m1-06-repro/probe.mjs
→ exit 0（测试运行器下 1/1 pass）

node --test --test-isolation=none tests/anae-editor/timeline.test.ts
→ exit 0（11 tests / 11 pass；现有时间线 trigger 行为未改动）
```

关键期望值（断言就在 `probe.mjs` 内，改源码会使其失败并给实际值）：

| 断言 | 期望 |
| --- | --- |
| `validateSoundGraph(eventGraph)` | `ok: true` |
| 错类型 event→audio 连线 | `INVALID_GRAPH` |
| `buildExecutionPlan` 顺序 | `["open-source","close-source","osc","gate"]`，2 条事件边在 snapshot |
| `createAnaeCore(..., localDefinitions).apply(...)` | `ok: true`，revision 1，2 条事件边 |
| 产品定义 `createAnaeCore` | `UNKNOWN_MODULE` |
| legacy render Gate 事件 | 仅 `set(0)@0s`（无 0.1s/0.7s） |
| plan render | `UNSUPPORTED_CAPABILITY: No renderer for this oscillator.` |
| 时间线基线 Gate 事件 | `set(0)@0s`、`set(1)@0.1s`、`set(0)@0.7s`（legacy 与 plan 相同） |
| 时间线基线时长 | `finite 0.7s` |