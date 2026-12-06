# M2-R-13b 采样播放器的独立起停、循环与复播：模块版本、事件端口与播放规则

- 任务：`task-15` / M2-R-13b（候选实现与证据，未提交、未推送）
- 工作副本：`work/anae-batch2-20261206`（分支 `agent-real-model-validation`，基线 `2a0de26`；本机无 git 可执行文件）
- 设计输入：`work/batch2-20261206/brief/m2-r-11-13-design.md` §4.5 / §6 C-9；复验记录 `work/anae-batch2-tl-20261206/docs/development/m2-r-second-batch-review.md`「M2-R-13b」
- 前置：13a 提案 `work/batch2-20261206/proposals/m2-r-13-sample-and-migration.md`（定义 0.3.0 + `samples[]` + 展开 handle 注入已完成）
- 证据根目录：`work/batch2-20261206/evidence/m2r13b/`
- 状态：**提案候选 + 实现候选**。13b 的核心规则先在此冻结，再用 Node Fake 上下文事件轨迹与真实 Chrome WAV 实测；本文件不含「已验收」结论。

## 0. 结论摘要

1. **模块版本**：新增 `anae.sample-player@0.2.0`，`0.1.0` 定义、注册、渲染分支与所有旧工程**一字不改**。旧图按 `moduleId + moduleVersion` 精确解析，仍命中 `0.1.0`；新图只有在作者显式写 `moduleVersion: "0.2.0"` 时才使用新语义。回退方式是移除 0.2.0 注册与渲染分支，旧行为完全恢复（引用 0.2.0 的图会得到显式 `UNKNOWN_MODULE`，不会静默降级）。
2. **事件端口**：`0.2.0` 增加两个 `event` 输入：`start`、`stop`。事件仍是无载荷触发（沿用 M1-06 的 `{timeSeconds, sequence}` 语义；payload 继续拒绝）。时间线 `trigger` 指向某实例的 `start`/`stop` 与事件连线**同时**支持，同刻顺序沿用 M1-06：先时间线（按项目顺序），再事件连线（按连线项目顺序、每个源的 sequence），后发生者后应用。
3. **参数**：只增加一个现有数值 `ParameterDefinition`：`loop`（`unit: "unitless"`，`0..1`，默认 `0`，不可自动化）。**不新增参数类型、不改 Schema**。`sampleId` 与 0.1.0 完全一致（会话 handle，由宿主/展开注入）。
4. **播放规则**（无 start 连线时默认兼容 0.1.0）：编译出的 start 事件为空 → 视为在图/渲染窗口起点隐式 start（0.1.0 行为），`loop` 仍然生效；一旦存在任何 start 事件（连线或时间线），完全由事件驱动，第一个 start 之前静音。start 开始播放；播放中 stop 立即停止；`loop=1` 循环到 stop 或渲染窗口结束；再次 start 从头复播（同实例**单声部**：新 start 会在同刻截断上一声部，不叠加）；stop 时无声部则为无操作。两个实例各自独立 buffer source、独立参数、独立事件表，只共享只读 PCM。
5. **已实现与证据**：Node 专项测试（Fake OfflineAudioContext 捕获每个实例的 `AudioBufferSourceNode.start/stop` 与 `loop` 标志）覆盖普通图两实例独立起停/循环/复播、一个停止另一个继续、同刻顺序、未连接 start 默认行为、0.1.0 兼容、0.3.0 子图内 0.2.0 经事件输入跨边界独立控制；真实 Chrome WAV（48 kHz 单声道 + 一项立体声输出）对照平铺参考与 0.1.0 旧工程哈希，读数见 `evidence/m2r13b/README.md`。
6. **需要 lead 统一对账**：模块目录 27→28 项（`module-catalog.test.ts`、`work/m2-r-09/registry-enumeration.json`、`docs/development/module-catalog-matrix.md`）、`packages/sdk/src/module-behaviors.ts` 增加 0.2.0 行为记录。本卡**未改**这些 lead 维护的文件，具体待改项与建议记录见 §9。

## 1. 现状与目标

13a 已经打通「定义 0.3.0 的 `samples[]` → 展开注入会话 handle → 两个实例各自独立 `AudioBufferSourceNode`」，但 `anae.sample-player` 仍只有 `0.1.0`：节点在渲染窗口起点一次性发声，不能停止、不能循环、不能复播，也没有事件端口（`packages/renderer-webaudio/src/index.ts:572-584`、`:1248-1264` 的 sample 分支；`apps/anae-editor/src/engine.ts:83` 的注册）。

M2-R-13b 要补的是**声音级 transport**，不是用 Gate 静音冒充停止：

- 同一份不可变 PCM 的两个实例独立 start / 播放中 stop / loop / 再次 start（复播）；
- 一个实例 stop 时另一个继续；
- 普通图与子图内都可用（子图定义 0.3.0 内放 `sample-player@0.2.0`，通过定义的事件输入跨边界控制，展开后两个 call 实例互不影响）；
- 旧 0.1.0 工程读取、渲染、WAV 字节不变；
- 事件仍无载荷；不新增参数类型。

## 2. 模块版本与注册

### 2.1 定义（`apps/anae-editor/src/engine.ts`，`baseDefinitions`）

保留现有行：

```ts
// 0.1.0：一行都不改
{ id: "anae.sample-player", version: "0.1.0", description: "Play an imported WAV or MP3 sample", inputs: [], outputs: [{ id: "audioOut", kind: "audio" }], parameters: [{ id: "sampleId", ... }] },
```

新增（紧邻其后）：

```ts
{
  id: "anae.sample-player", version: "0.2.0",
  description: "Play an imported WAV or MP3 sample with start/stop event transport and optional looping",
  inputs: [{ id: "start", kind: "event" }, { id: "stop", kind: "event" }],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [
    { id: "sampleId", description: "Imported sample handle", unit: "unitless", minimum: 1, maximum: 2147483647, default: 1, automatable: false },
    { id: "loop", description: "Loop until a stop event (0 = play once, 1 = loop)", unit: "unitless", minimum: 0, maximum: 1, default: 0, automatable: false },
  ],
}
```

理由：

- **版本而不是改 0.1.0**：端口/语义变化对旧图是破坏性的；`moduleId@version` 是既有精确解析键，新增版本是最小、可回退的扩展。SoundGraph 版本仍是 0.2.0，工程仍是 v4，Schema 不变。
- **`loop` 用数值参数**：现有 `ParameterDefinition` 只有数值形态，`0/1` 已能表达开关且可被工程/命令/UI 的参数通道统一处理；不为此新增布尔参数类型（若评审要求布尔类型，再单独走 Schema 变更，属本卡外）。
- **端口名 `start`/`stop`**：transport 词汇；与 Gate 的 `open`/`close` 不冲突（Gate 语义是门限，不是播放停止）。
- **UI 影响（如实记录）**：`App.vue` 的模块面板按 `definition.id` 展示，新增版本会让「采样播放器」在面板出现第二个版本条目（显示名相同）；`App.vue` 不在本卡写范围，是否需要去重/显示版本号由 lead 决定（见 §9）。参数面板会自动显示 `loop` 数值输入，`sampleId` 仍被现有过滤隐藏，行为不变。

### 2.2 版本精确解析与旧图

- `anae-core`/`soundgraph` 的节点解析键是 `(moduleId, moduleVersion)`；旧工程节点写 `"moduleVersion": "0.1.0"`，继续命中 0.1.0 定义，读取/校验/渲染路径不变。
- 定义 0.3.0 内 `samples[]` 的展开注入只按 `moduleId === "anae.sample-player"` 判定、不按版本判定，因此 **0.3.0 定义内既可用 0.1.0 也可用 0.2.0** 的内部采样节点；展开注入 `sampleId` 的既有逻辑（`packages/soundgraph/src/subgraph.ts:1502-1531`）不需要改。13a 的定义（内部 0.1.0）保持原样可用，本卡不迁移它们。
- 渲染器 sample 分支：`0.1.0` 走原路径（一个 source，`start(窗口起点)`/`stop(窗口终点)`，时长=素材时长）；`0.2.0` 走新 transport 路径。

## 3. 事件端口与同刻顺序

- `start`、`stop` 都是 `kind: "event"` 输入，端口本身无参数、无载荷。
- 两个来源合并成一维事件表（与 Gate 完全同构，复用 M1-06 规则）：
  1. **时间线 trigger**：`graph.timeline` 中 `type === "trigger" && target.nodeId === 实例 id && target.portId ∈ {start, stop}`；rank 0，order = 时间线项目顺序。指向 0.2.0 实例其它端口 → `UNSUPPORTED_CAPABILITY` 定位诊断。
  2. **事件连线**：`routing.incoming(id)` 中 `to.portId ∈ {start, stop}` 的连线；驱动者必须是 event 生产者（`anae.event-source` 或子图展开后的事件源），否则 `UNSUPPORTED_CAPABILITY` 点名输入与驱动节点。rank 1，order = 连线序号 × 1e6 + 源内 `sequence`。
- 排序键：`timeSeconds` → `rank` → `order`；**后应用者后发生**。同一时刻 start 与 stop 的先后由该表顺序决定（见 R5/R7）。
- 子图边界：0.3.0 定义可声明 `inputs: [{id:"start",kind:"event",targets:[{nodeId:"hit",portId:"start"}]}, {id:"stop", ...}]`，也支持一个公共事件输入扇出到多个内部事件输入；展开器（M2-R-11）按 `kind: "event"` 通用映射，**不需要改 soundgraph**。宿主时间线 trigger 指向 call 的 `start`/`stop` 也会被展开成内部节点上的时间线 trigger（`subgraph.ts:1576-1614`）。
- 事件 payload 继续不支持：时间线 `payload/data` 由既有校验拒绝（`soundgraph/src/validation.ts:178-184`）；事件连线无载荷，本卡不扩展。

## 4. 播放规则（本卡冻结的规范语义）

以下规则是**通用模块能力**，不针对具体素材、案例或关键词。

- **R1 默认行为（无 start 事件源）**：若某 0.2.0 实例编译出的 start 事件表为空（既无连到 `start` 的连线，也无指向 `start` 的时间线 trigger），则视为在渲染窗口起点隐式 start，行为与 0.1.0 一致；`loop` 仍生效。只连了 `stop` 时同样从起点播，stop 到达即停。
  - 「是否有 start 事件」看**编译后的 start 事件数量**，不由端口是否被连线名推断；这样 0.3.0 定义中未接线的可选事件输入自动回退到 0.1.0 兼容行为，接了线则完全事件驱动。规则对普通图与展开后的子图一致。
- **R2 start 触发**：start 事件在 `timeSeconds` 处开始一个从素材 0 位置的声部。第一个 start 之前静音（不是从 0 播放）。
- **R3 播放中 stop**：stop 事件在 `timeSeconds` 处停止该实例当前正在播放的声部（loop 与一次性都一样）；停止是采样级调度（`AudioBufferSourceNode.stop(t)`），不是 Gain 静音，因此之后不再有该声部的输出。
- **R4 loop**：`loop=1` 时声部循环素材，直到 stop 或渲染窗口结束；`loop=0` 时声部在 `start + 素材时长` 自然结束，或 stop 先到。素材时长按解码后的秒数（与解码采样率一致），不做拉伸/重采样策略变更。
- **R5 复播**：stop 之后再收到 start，创建新的 `AudioBufferSourceNode` 从素材 0 重新开始；同一实例可以多次 start/stop。
- **R6 播放中再次 start（同实例单声部）**：新 start 在**同一时刻**截断上一声部并从头开始（retrigger），不与上一声部叠加。理由：transport 是单声部播放器语义，时长分析与事件轨迹唯一；需要多层同时发声时用多个实例（本卡的两实例证据正是这个用法）。此选择若被评审否决（要求复音叠加），实现改为对每个 start 独立保留声部即可，规则其余部分不变。
- **R7 同刻顺序**：同一 `timeSeconds` 的多个事件按 §3 排序后**依次应用**：例如「timeline start + 连线 stop 同刻」→ start 后 stop，声部长度为 0、该刻起静音；「连线 stop + timeline start 同刻」→ timeline 先应用（此时可能无声部，stop 无操作），随后 start 开始播放。该规则完全复用 M1-06 Gate 的同刻顺序，不引入新约定。
- **R8 重复 start / 重复 stop**：没有「播放中」声部时 stop 为无操作（幂等）；连续 start 即 R6 的 retrigger；连续 stop 不累积状态。
- **R9 零长度声部**：start 与 stop 在同刻应用时按 R7 决定是否有声部；被同刻截断的声部调度为 `start(t)/stop(t)`，在真实 Web Audio 中输出 0 帧，事件轨迹中如实记录。
- **R10 渲染窗口裁剪**：渲染器只调度 `窗口起点 + startTime < 窗口终点` 的声部；窗口结束时仍在播放的声部统一 `stop(窗口终点)`。窗口外的 start 不建立 buffer source，窗口起点前的静音保持静音；离线渲染帧数/时长仍由请求决定，不因 transport 改变。
- **R11 时长分析**：`analyzeGraphDuration`/`analyzePlanDuration`/`analyzeExportDuration` 使用同一 transport 规则：
  - 一次性声部结束于 `min(start + 素材时长, stop)`，取所有声部最大结束时间；起播前静音不计时长。
  - 某个 loop 声部到事件表结束仍未 stop → `continuous`（与 LFO/持续振荡器同类，导出时长由上层按窗口上限处理）。
  - 没有任何声部（例如 start 在分析窗口外）→ 0；R1 隐式 start 时按 0.1.0 的结果（素材时长 / loop 时 continuous）。
- **R12 试听（preview）**：与离线渲染共享同一编译与调度；`PreviewSession.stop()` 仍对全部已调度 source 调用 `stop(now+fade)`，loop 声部也会被停止；`onended` 计数覆盖 transport source，保证会话能正常结束。渲染窗口内没有可听声部时调度一个零长度静音 source，避免空 source 列表使 `finished` 永不结算（不发声，仅生命周期用途）。
- **R13 两实例独立**：每个节点实例编译出自己的 `SampleSignal`（含独立 `loop`、独立事件表、独立声部列表），`buildSignal` 为每个声部创建独立 `AudioBufferSourceNode`；两个实例只共享只读解码 PCM（各自拷入自己的 `AudioBuffer`），不共享任何 transport 状态/参数/定时。一个实例 stop 只调用自己的 source。
- **R14 子图内**：0.3.0 定义内 0.2.0 节点的事件输入经定义公共事件输入跨边界映射；展开后每个 call 实例的事件目标、start/stop 时间、`loop`（可经定义数值参数 `targets` 到内部 `loop`）互相独立。普通图与子图的规则完全一致（同一渲染器端口）。
- **R15 诊断**：
  - `sampleId` 缺失/非正整数 → `INVALID_GRAPH`（沿用 0.1.0 文案）。
  - 素材字节缺失 → `UNSUPPORTED_CAPABILITY`：「Sample \<n\> is missing from this session.」（沿用 0.1.0）。
  - `loop` 不是有限数且不为 0/1 → `INVALID_GRAPH`（渲染执行期拒绝，参数范围仍由 Core 先校验）。
  - start/stop 连线驱动者不是 event 生产者 → `UNSUPPORTED_CAPABILITY`，点名实例输入和驱动节点。
  - 时间线 trigger 指向 0.2.0 实例的未知端口 → `UNSUPPORTED_CAPABILITY`，点名事件 id 与端口。

## 5. 状态与确定性

- 编译期状态：事件表排序后的 `(timeSeconds, start)` 列表、`loop` 布尔、`implicitStart` 标记，全部来自同一份图快照（图与时间线在渲染/试听/时长分析一次调用内不变）。
- 运行期状态：仅存在于本次 `buildSignal` 创建的节点与调度中；不同渲染/试听调用互不共享，因此「停止后再次 start」不会残留上一次调用的声部。
- 确定性：无随机源；事件排序是确定性的；声部创建顺序=事件顺序；同一图在相同窗口重复渲染应逐字节一致（真实 Chrome 两次冷会话验证）。`graph.seed`/`node.id` 不参与 transport 决策（不引入新的种子输入）。
- 并发实例：同一素材 handle 的两个实例各自拷贝 PCM、各自调度，互不写共享状态；不存在「后创建的实例覆盖先创建实例参数」的路径。

## 6. 兼容与回退

| 对象 | 影响 |
| --- | --- |
| 0.1.0 模块定义/注册 | 不变（定义对象、描述、端口、参数都不动） |
| 0.1.0 节点渲染 | 不变：单 source、窗口起点 start、窗口终点 stop、时长=素材时长；本卡用旧 v4 工程 WAV 与 13a 记录哈希对照 |
| 旧 v4/v3/v1/v2 工程 | 不引用 0.2.0，读取/另存/渲染路径不变 |
| 0.3.0 定义（13a 已交付） | 内部 0.1.0 采样节点继续工作；新定义可选用 0.2.0 |
| 事件与 Schema | 无 Schema 变更；事件仍无载荷 |
| 模块目录 | 注册表定义条目 27→28（模块 id 仍 27）；行为目录需新增 0.2.0 记录；由 lead 对账 |
| 回退 | 删除 `engine.ts` 中 0.2.0 定义与 `renderer` 中 0.2.0 分支即可回到 13a 状态；引用 0.2.0 的工程会显式 `UNKNOWN_MODULE`，不会静默按 0.1.0 执行 |

## 7. 实现范围（候选）

- `packages/renderer-webaudio/src/index.ts`：`SampleSignal` 增加可选 transport（不改变 0.1.0 形状）；`compileNode` 增加 0.2.0 分支（事件合并/排序、loop 校验、诊断）；`buildSignal` sample 分支按事件创建独立 source 并记录 `start/stop` 调度；`signalEndInfo` 增加 transport 结束时间模拟；`scheduleSignal` 支持逐 source 的自定义调度（0.1.0 路径完全不变）。
- `apps/anae-editor/src/engine.ts`：仅新增 `anae.sample-player@0.2.0` 定义注册；其余（展开、sample resolver、四入口）复用 13a。
- 不改 `packages/soundgraph/src/subgraph.ts`、`apps/anae-editor/src/{App.vue,formal-project.ts,subgraph-project.ts}`、`docs/**`、`packages/sdk/src/module-behaviors.ts`（lead 统一对账）。
- 测试：新增 `tests/anae-editor/sample-player-transport.test.ts`；更新 `tests/anae-editor/subgraph-samples.test.ts` 末尾「模块目录保持 0.1.0」这一条 13a 断言（新增版本是 13b 的既定结果，非 lead 对账文件）。
- 证据工具：`work/batch2-20261206/tools/{build,probe,analyze}-m2r13b.*` + `work/batch2-20261206/evidence/m2r13b/`。

## 8. 证据与验收计划

1. **Node 专项**：`node --test --test-isolation=none tests/anae-editor/sample-player-transport.test.ts`。Fake OfflineAudioContext 记录每个 instance 的 buffer source：`start/stop` 时间、`loop` 标志、buffer 引用；覆盖普通图两实例独立起停/循环/复播、一个停止另一个继续、同刻顺序（时间线优先）、未连接 start 默认、0.1.0 兼容、子图 0.3.0 内 0.2.0 经事件输入跨边界两实例独立控制。
2. **事件轨迹**：`probe-m2r13b.mts` 用同一 Fake 上下文导出 `event-traces.json`（每个实例的 events / voices / schedule / loop / implicitStart），并跑定义校验、注册表、时长语义的正反例。
3. **真实 Chrome WAV**（`render.mjs` 的 `formal` 模式，48 kHz；单声道为主，另加一项立体声输出）：两实例同一 assetId 的普通图与 0.3.0 子图；分别表达独立开始/停止/循环/复播；用 PCM 段/峰值/哈希与平铺参考对照：
   - 一个停止另一个继续：分路渲染相加 vs 合并、A 停止后窗口与 B 单路对照；
   - 循环重复：相邻循环窗口 PCM 相等；
   - 复播一致：两次爆发窗口 PCM 相等；
   - 子图封装 vs 平铺参考逐字节一致（同 sha256）；
   - 0.2.0 未接 start 默认 vs 0.1.0 旧工程逐字节一致；
   - 旧 0.1.0 工程 WAV 与 13a 证据哈希对照不变；
   - 两次独立冷会话（新 Chrome + 新 vite）全部 sha256 相同。
4. **回归**：全量 Node（基线 595，本卡新增测试只增不减；module-catalog 预期失败只记录不修改）、`vue-tsc --noEmit`；不跑首批 21 组 WAV（lead 统一跑）。

## 9. 需要 lead 统一对账的具体项（本卡未改）

1. `packages/sdk/src/module-behaviors.ts`：必须在 `declaredModuleBehaviors` 中新增一条 `anae.sample-player@0.2.0` 记录（`withExecutionPaths` 会自动补 legacy/plan 路径）。建议字段：
   - `role: "source"`，`output: audioOutput("input", [-1, 1])`；
   - `timing: { continuity: "gated", start: { at: "event", portId: "start" }, stop: { at: "event", portId: "stop" } }`；
   - `determinism: deterministic("…start/stop 事件表 + loop；事件无载荷；同刻顺序沿用 M1-06…")`；
   - `backends: limitedBackend([...])`：source-only 证据 + `loop/retrigger` 语义 + 无 loop 时 stop 的边界 + 「未连接 start 时回退 0.1.0 行为」等限制；**不要标 verified**（本卡是 WAV/事件轨迹证据，没有数值 artifact 用例）；
   - `evidence`: engine.ts 的 0.2.0 定义、renderer 的 compile/build/signalEndInfo 分支、`tests/anae-editor/sample-player-transport.test.ts`、`work/batch2-20261206/evidence/m2r13b/event-traces.json`（`sourceWithoutLines` 可引用）。
2. `tests/anae-editor/module-catalog.test.ts`：`definitions.length`/`catalog.entries.length` 27→28；`registeredModuleIds` 需能表达两个版本的 `anae.sample-player`（当前是 `id → @0.1.0` 的映射，建议改成显式 `id@version` 清单或对 sample-player 特判）；distinct 模块 id 仍 27。枚举证据测试要求 `work/m2-r-09/registry-enumeration.json` 重新生成：builtinCount 24→25、totalModules 27→28、groups 含 `anae.sample-player@0.2.0`。
3. `docs/development/module-catalog-matrix.md`、`work/m2-r-09/README.md`、`docs/STATUS.md`/`PROGRESS.md`/任务卡：按实际读数回填；矩阵中 0.2.0 的证据状态建议 `limited`（本卡有真实 WAV + 事件轨迹，但不是数值测量用例）。
4. `App.vue` 模块面板对同 id 双版本的展示（去重或显示版本号）与画布节点「添加 0.2.0」的默认参数，属 UI 范围，本卡未改；建议 lead 决定是否单列 UI 小项。
5. 13a 已有的 `tests/anae-editor/subgraph-samples.test.ts` 末条断言（sample-player 只有 0.1.0）本卡会最小更新为「0.1.0 与 0.2.0 并存」，以反映 13b 的既定版本扩展；其余 13a 断言不改。

## 10. 需要 Developer A 评审的问题

1. **版本策略**：新增 `anae.sample-player@0.2.0`（保留 0.1.0）是否接受？模块目录 27→28 的对账由 lead 统一改，是否同意「定义条目 +1、模块 id 不变」的口径？
2. **事件端口**：`start`/`stop` 两个 event 输入 + 时间线 trigger 同时支持，同刻顺序沿用 M1-06，是否满足既有事件契约？事件无载荷保持不变是否可接受？
3. **参数形态**：`loop` 用现有数值参数 `0/1`（不改 Schema、不新增参数类型）是否可接受，还是要求布尔参数类型 + Schema 变更（那将是独立的契约评审）？
4. **默认行为**：无 start 事件源时回退 0.1.0 行为（从窗口起点播放，loop 仍生效）是否同意？替代方案是「未接 start 即静音」，但那会让未接线实例静默，且与 0.1.0 语义分叉。
5. **同实例声部语义**：播放中再次 start 采用 retrigger（单声部，前一 voice 同刻截断），而不是复音叠加；需要评审确认。复音可作为后续版本参数（如 `polyphony`）另议。
6. **时长语义**：loop 无 stop 时 `analyzeGraphDuration` 返回 `continuous`、导出时长交给上限窗口；一次性 stop 后按最后声部结束时间。是否同意？
7. **子图内部版本**：0.3.0 定义内允许 0.2.0 采样节点（展开注入逻辑按 moduleId 判定，不需要再升定义版本）；是否需要限制「同一工程内 0.1.0/0.2.0 混用」或补迁移/提示？
8. **证据口径**：13b 的 Chrome WAV 是「段落/窗口/PCM 对照 + 哈希」而非频谱数值测量；目录状态按既有规则应给 `limited`/`unverified`，本卡建议 `limited` + 证据引用，请评审确认是否足够。

## 11. 已知风险与未覆盖

1. **UI 未改**：`App.vue` 不在本卡写范围；模块面板双版本展示、画布默认参数、事件端口连线 UI 的可用性只到「定义存在」级别，未做 UI 点击级验证。
2. **模块目录与行为目录**：按本卡写范围未改；在 lead 对账前，`module-catalog.test.ts` 会因 27→28 与缺少 0.2.0 行为记录而失败（本卡记录实际失败项，不自行修改）。
3. **浏览器素材范围**：Chrome 证据沿用 48 kHz、单一 0.1 s 素材；立体声只验证「2 声道输出 + L/R 一致」，没有真正的立体声素材（13a 已标注的缺口继续保留）。
4. **seed/实时**：离线渲染与 Fake 上下文验证确定性；真实实时试听（不同 sampleRate、设备时钟）未测量。
5. **嵌套定义**：0.3.0 定义嵌套包含 0.2.0 内部采样时，保存闭包（M2-R-12 遗留）与事件映射仍沿用既有展平实现；本卡不新增嵌套证据，仍建议由 12/13 收尾统一处理。
6. **旧读取器**：模块版本只在运行时注册表与渲染器分支，不写入 SoundGraph/工程 Schema；旧读取器对工程的接受/拒绝结论不变（13a 矩阵仍适用），本卡未重跑旧读取器矩阵。

## 12. 实测读数（2026-12-06，`work/anae-batch2-20261206`）

- **专项 Node**：`tests/anae-editor/sample-player-transport.test.ts` 13/13 pass（两实例独立起停/循环/复播、同刻顺序、默认行为、0.1.0 兼容、0.3.0 子图内 0.2.0 跨边界、诊断/时长）。
- **Node 全量**：616 tests / 608 pass / 8 fail。8 个失败全部在 `tests/anae-editor/module-catalog.test.ts`，原因均为新增 0.2.0 后的 27→28 与缺少行为记录（§9 待 lead 对账项；本卡未修改该文件）。
- **Node 探针**：`probe-m2r13b.mts` 27/27（真实 v4 工程经 `openTrialEngine` render；轨迹见 `evidence/m2r13b/event-traces.json`）。
- **真实 Chrome WAV**：两次独立冷会话各 10/10 渲染成功、20 份 WAV、全部跨会话 sha256 相同。关键对照：
  - `wrapped-independent` = `flat-independent`（`c781e5db…`），子图定义内两实例与平铺逐字节一致；
  - `autoplay-020` = `legacy-010` = 13a `legacy-top-level`（`9c8f63d4…`），0.2.0 未接 start 回退 0.1.0、旧工程 WAV 未变；
  - A 在 0.22 s 停止后 A 单路 12480/12480 帧静音，mix 与 B 单路逐样本相同（一个停止、另一个继续）；
  - loop 4 个窗口、replay 2 个窗口 PCM 逐字节相同；同刻 start+stop 整段静音；2 声道输出 L/R 与单声道 PCM 相同。
- **WAV 分析**：`analyze-m2r13b.mts` 19/19 `allPassed`（`evidence/m2r13b/wav-analysis.json`）。
- **未完成/依赖**：`vue-tsc --noEmit` 在收尾时被一个非本卡的未完成测试文件（`formal-project-samples.test.ts:39`）阻塞，本卡改动文件无类型错误；模块目录/行为目录与全量 616/616 需 lead 完成 §9 对账后确认。