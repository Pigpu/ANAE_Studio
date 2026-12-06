# M2-R-07 子图统一端口与旧定义迁移提案

2026-12-06 · Programmer 提交 Developer A 评审 · [任务卡](../../../docs/development/tasks/plan/m2-r-soundgraph.md#m2-r-07-子图音频输入输出) · [实施提案](../../../docs/development/m2-r-subgraph-implementation.md#公共契约升级建议) · [ADR 0007](../../../docs/adr/0007-soundgraph-authoring-boundary.md)

本文是 M2-R-07 的候选实现说明和待评审决定。相关代码已经落地并有测试与实测证据，但在 Developer A 评审和项目负责人确认前仍按候选状态登记，不改变公共 SoundGraph 0.2.0。

## 结论

1. 底层 `SoundGraph` 保持 0.2.0：调用图、连线、节点、参数和事件全部沿用现有格式，子图调用仍是 `moduleId@moduleVersion` 普通节点。
2. **子图定义单独升到 0.2.0**，用 `inputs`／`outputs` 端口绑定表达任意数量、可混用的音频、控制、事件端口，以及显式内部映射。
3. **工程封装保持 v4**：旧读取器遇到 0.2.0 定义会明确拒绝（`subgraphDefinitions[i].schemaVersion must be 0.1.0`），不产生工程值、不改源文件，因此满足“明确拒绝且不丢数据”的保留条件，不必再升包装版本。实测见 [old-reader-result.json](../legacy-reader/old-reader-result.json)。
4. 0.1.0 定义只读适配：读取时补成“零输入、单音频输出”的端口视图；**保存不自动改写**原定义版本，升级与迁移事务留给 M2-R-12／13 评审。

## 当前实现（候选人）

| 位置 | 内容 |
| --- | --- |
| [subgraph.ts](../../../packages/soundgraph/src/subgraph.ts) | `SubgraphDefinitionV1`／`V2`、`normalizeSubgraphDefinition`、`subgraphCallDefinition`／`subgraphCallDefinitions`、`validateSubgraphDefinition`、`expandSubgraphs`、稳定展开 ID。 |
| [validation.ts](../../../packages/soundgraph/src/validation.ts) | `channelIncompatibility`：连接与子图边界的声道声明检查；`validateGraphWithOrder` 接入。 |
| [contracts/index.ts](../../../packages/contracts/src/index.ts) | `PortDefinition.channels?` 加性字段（`mono`／`stereo`／`input`），只用于运行时模块目录，不写入 `.soundgraph`。 |
| [subgraph-project.ts](../../../apps/anae-editor/src/subgraph-project.ts) | 工程读取同时接受 0.1.0／0.2.0 定义；0.2.0 端口结构逐字段校验；打开工程用 `requireInputsConnected: false`，执行准备才强制必选输入。 |
| [engine.ts](../../../apps/anae-editor/src/engine.ts) | 试用引擎用 `subgraphCallDefinitions` 生成调用节点的真实端口，宿主图因此能在 Core 校验中定位错误。 |

## 提议的定义 0.2.0

```ts
interface SubgraphDefinitionV2 {
  schemaVersion: "0.2.0";
  id: string; version: string; description: string;
  inputs: SubgraphInputPort[];
  outputs: SubgraphOutputPort[];
  parameters: SubgraphParameterDefinition[];
  nodes: NodeInstance[];
  connections: Connection[];
}

interface SubgraphInputPort {
  id: string;                    // 稳定 ID，连接只认它
  kind: "audio" | "control" | "event";
  displayName?: string;          // 只影响显示，可改
  description?: string;
  required?: boolean;            // 默认：audio = true，control/event = false
  channels?: "mono" | "stereo" | "input";   // 仅 audio
  targets: Endpoint[];           // 至少一个内部输入；多个 = 输入扇出
}

interface SubgraphOutputPort {
  id: string;
  kind: "audio" | "control" | "event";
  displayName?: string;
  description?: string;
  channels?: "mono" | "stereo" | "input";
  source: Endpoint;              // 唯一内部输出来源
}
```

端口 ID 在定义内全局唯一（输入与输出共用一个命名空间），保证查询与诊断不歧义。显示名不参与连接、查询和展开；改显示名只改元数据，所有已保存连线继续有效（测试：`subgraph-ports.test.ts` 的 “renaming a port display name keeps every saved connection”）。

## 展开语义

- 调用节点对外暴露定义的外部端口：宿主图把子图调用当普通模块接线，Core 校验在调用端口上报告未知端口、跨类型和越界公开参数。
- 连接重写：进入 `call.<input>` 的宿主连线变成到每个内部目标的连线；从 `call.<output>` 出去的宿主连线变成从内部来源出发的连线；调用节点本身从执行图中消失。
- 稳定 ID：内部节点 `sg-<call>-<local>-<hash>`，内部连线 `sgc-…`，输入扇出的第 2 条起 `sgi-…`；同一输入重复展开结果逐字节一致，两个实例互不冲突。
- 必选输入：默认 audio 必选、control／event 可选。编辑和打开工程允许暂时未接；执行准备（渲染、试听、时长分析）返回 `INVALID_GRAPH`，消息带调用 ID 和外部端口 ID，例如 `Subgraph call call input port audioA (audio) is required but has no source.` 可选音频输入未接时不建立内部连线，内部目标按无输入运行（例如 mixer 空槽为静音）。
- 类型与结构校验：定义内端口在输入输出间唯一；内部目标必须是同种类输入端口；外部输出必须有唯一同种类内部来源；内部连线必须同类型、单来源、无环；公开参数目标必须存在且范围合法。宿主连接的类型变更由调用定义校验定位，例如把音频输入改成控制后，原宿主音频连线报 `Invalid connection osc-call`。
- 事件边界：事件端口可以声明和保存，但本批不执行。时间线事件指向子图调用、或宿主连线接入事件输入时，展开返回 `UNSUPPORTED_CAPABILITY … until M2-R-11`，不静默丢弃。控制端口已能展开并接线（M2-R-08 在此之上实现执行顺序与查询）。
- 声道策略：`mono`／`stereo`／`input` 是声明；单声道源进立体声输入视为隐式上混，允许；立体声源进声明为单声道的输入需要显式下混，拒绝（`channel-incompatible`）。未声明（`undefined`）与 `input` 不约束对方。当前 Web Audio 后端按整图请求的声道数渲染，尚无逐端口立体声证据，所以策略只校验“声明对声明”的兼容性，不假装验证后端未实现的能力。

## 版本与迁移

| 对象 | 处理 | 理由 |
| --- | --- | --- |
| `SoundGraph` | 保持 0.2.0，无 Schema 变更 | 子图调用仍是普通模块引用；端口绑定属于定义数据，不是运行图字段。 |
| 子图定义 | 0.1.0 → 0.2.0（独立版本） | 旧定义无法表达多端口与输入映射；独立版本不牵动 SoundGraph。 |
| 工程封装 | 保持 v4 | 旧读取器对 0.2.0 定义明确拒绝，见实测；不误读、不静默丢字段。 |
| v1／v2／v3 工程 | 沿用现有路径 | 与本次无关；v3 试用候选继续按原规则。 |
| 保存策略 | 保留定义原始版本，不自动升级 | 避免静默改写；显式升级、影响哪些实例与素材，留 M2-R-12／13 评审。 |

旧读取器实测（更改解析器之前执行，源码哈希固定在结果中；`legacy-reader/probe.mjs` 现在默认只查看当前读取器、不加 `--record` 不会覆盖该历史文件）：

- 输入：`legacy-reader/v2-definition.json`（0.2.0 定义）+ 含该定义的 v4 工程文本。
- 结果：`parseDefinitionValue` 与 `parseFormalProject` 都返回 `INVALID_SCHEMA: subgraphDefinitions[0].schemaVersion must be 0.1.0`；源定义文件哈希不变；没有生成半成品工程值。
- 结论：v4 可以保留。新读取器同时接受 0.1.0 与 0.2.0，未知版本拒绝并保留当前工程。

## 失败样例

| 场景 | 实际诊断 | 证据 |
| --- | --- | --- |
| 必选音频输入未接 | `INVALID_GRAPH: Subgraph call call input port audioA (audio) is required but has no source.` | `subgraph-ports.test.ts` · `cases/failures/required-unconnected.*`（待补） |
| 可选音频输入未接 | 展开成功，内部 mixer 槽位无连线；展开图通过校验 | `subgraph-ports.test.ts` |
| 未知输入端口 | `Subgraph call call has no input port nope.` | `subgraph-ports.test.ts` |
| 跨类型宿主连线 | `Invalid connection …: … is audio but subgraph input … is control.` | `subgraph-ports.test.ts` |
| 同一输入两个来源 | `Input call.audioA already has a source.` | `subgraph-ports.test.ts` |
| 端口类型变更后旧连线 | 宿主图校验 `Invalid connection osc-call`；定义校验报告内部目标不匹配 | `subgraph-ports.test.ts` |
| 内部映射缺失端口 | `Subgraph … input audioA targets gainA.missingIn, which is not an input port.` | `subgraph-ports.test.ts` |
| 定义内部环路 | `Subgraph … contains a cycle.` | `subgraph-ports.test.ts` |
| 立体声源入单声道输入 | `channel-incompatible: a stereo output cannot feed a mono input …` | `subgraph-ports.test.ts` |
| 事件输入／时间线指向调用 | `UNSUPPORTED_CAPABILITY … until M2-R-11` | `subgraph-ports.test.ts` |
| 旧 0.1.0 定义 | 正常展开，输出端点映射与旧行为一致；保存保持 0.1.0 | `subgraph-ports.test.ts`、`index.test.mts` |

## 验收证据

自动测试（本机 2026-12-06，工作区含本批未提交改动）：

- `tests/anae-editor/subgraph-ports.test.ts`：15 项通过。
- soundgraph 包：43 项通过；全量 Node 回归在最后一段复跑读数。
- `vue-tsc --noEmit`：通过（App.vue 类型检查不走 tsc）。
- 类型检查、测试命令见文末。

Chrome 158.0.8127.108 离线渲染（`work/m2-r-07-09/tools/render.mjs`，21 个渲染；结果 `results/m2r07-render/results.json`，分析 `results/m2r07-analysis.json`，全部 `allPassed: true`）：

| 对照 | 结果 | 数字 |
| --- | --- | --- |
| 零输入声源：平铺 vs 封装 | 逐字节一致 | 24,000 帧，sha256 `21c7f92c…` 相同 |
| 滤波→失真→延迟链（含尾音，1.5 s） | 逐字节一致 | 72,000 帧，sha256 `315bcf67…` 相同，平铺/封装/改显示名/保存重开四种渲染同一哈希 |
| 单次脉冲→延迟尾音 | 逐字节一致，尾音等长 | 两版尾音都结束于 0.7215 s；时长分析两版都返回 `finite 0.738 s` |
| 脉冲→滤波→失真→混响链尾音（同有效节点 ID） | 逐字节一致 | 72,000 帧 sha 相同；尾音结束 0.6048 s |
| 同一混响链但节点 ID 自然命名 | 预期不同（混响 IR 种子含节点 ID） | 28,229/72,000 样本不同；尾音结束差 5.9 ms（容差 250 ms），两版尾音都非零 |
| 多路输入输出：220 Hz/660 Hz 分别送 A/B 口 | 输出跟随端口映射 | `dual-a` 220 Hz 幅度 0.5000，660 Hz 1.5e-7；`dual-b` 反过来；交换源后 `dual-swapped` 与 `dual-b` 哈希相同；`dual-mixed` 两频各 0.5000 |
| 旧 0.1.0 定义 vs 平铺参考 | 逐字节一致 | 24,000 帧 sha 相同 |
| v4 工程保存→重开→展开 | 展开图逐字节相同 | `results/save-reopen.json`：v4 与 v3 候选都 `expandedEqualsInMemory: true`；渲染 sha 与内存版相同 |
| 必选输入未接 | 渲染入口返回定位诊断 | `INVALID_GRAPH: Subgraph call call input port audioIn (audio) is required but has no source.` |

渲染装置自验证（`tools/validate.mjs`）：同一页复杂图重复渲染 14/240000 样本差 1 LSB，跨页 16/240000，历史 audit 也有 17/240000；按“≤0.01% 样本、≤1 LSB”的预设容差判定 within tolerance；trial 展开三条渲染逐字节一致。容差与读数登记在 `results/harness-validation.json`。

工程往返与旧读取器：

- v4 工程 `cases/chain-project.json` 保存 3,240 字节，重开定义仍是 `0.2.0`，展开图与内存版一致。
- 旧 v1 定义工程 `cases/legacy-project.json` 重开后定义保持 `0.1.0`，展开图一致。
- v3 候选工程保存后定义版本保持 `0.2.0`。
- 旧读取器对 0.2.0 定义的实测拒绝记录见 `legacy-reader/old-reader-result.json`。

## 复跑

在工作区根目录运行：

```text
node work/m2-r-07-09/tools/build-07-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json
node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-07-09/tools/check-duration.mts
node work/m2-r-07-09/tools/validate.mjs

node --test --test-isolation=none tests/anae-editor/subgraph-ports.test.ts
node --test --test-isolation=none packages/soundgraph/src/index.test.mts
node work/m2-r-07-09/legacy-reader/probe.mjs
```

旧读取器探针应在改动前的读取器上运行；本仓库已完成该次测量，结果固定在 `legacy-reader/old-reader-result.json`（包含解析器源码哈希）。

## 需要 Developer A 评审的决定

1. **端口字段与默认必选规则**：audio 默认必选、control／event 默认可选是否可接受；是否需要把“可选行为”做成显式枚举（静音／默认控制值／无触发）。
2. **输入扇出**：一个外部输入映射多个内部输入（本轮已实现）是否保留，还是首版限制一对一并要求内部显式分路。
3. **声道策略**：接受“声明式校验、单→双隐式上混、双→单拒绝、未声明不约束”的首版边界；`PortDefinition.channels` 作为加性运行时字段是否批准进入公共类型。
4. **事件边界**：本批只声明不执行、时间线与事件连线显式拒绝，M2-R-11 再接执行与来源追踪；是否需要提前固定事件端口持久化字段。
5. **旧定义保存**：读取适配但不自动升级、保存保持原版本；显式升级事务放在 M2-R-12／13 是否可接受。
6. **工程封装**：以“旧读取器明确拒绝 0.2.0 定义”为证据保留 v4，不做版本升级。

## M2-R-07a 返修（2026-12-06）

首批独立复验发现两个定义校验问题，现已修复并补齐正反例。

1. **同一单源内部目标被两个外部输入绑定**。定义校验现在按内部输入维护占用表：第二个外部输入绑定同一目标时立即拒绝，并同时指出两个外部端口和内部目标：

   ```text
   Subgraph anae.subgraph.m2r07a-shared-target@0.1.0 input ports modA and modB
   both target gain.modulationIn, which accepts a single source.
   ```

   合法形状保持不变：一个外部输入可以映射到多个不同的内部输入（扇出），测试与本批 WAV 继续通过。失败样例见 `results/failure-samples.json` 的 `shared-internal-target`。

2. **可选音频输入的未连接行为**。`required: false` 是一个执行承诺，必须指向能处理缺失来源的内部端口。新增经验证的能力表 `packages/soundgraph/src/input-capabilities.ts`：当前只有 `anae.mixer` 的 `in1`–`in8` 把空槽当静音（且 mixer 至少还要有一路已连接），滤波器、增益等需要真实信号的输入没有未连接默认行为。定义校验对“可选音频输入指向需信号端口”直接拒绝并点名外部端口：

   ```text
   Subgraph ... input audioIn is optional but target filter.audioIn requires a source;
   make the input required or target an input that accepts an empty slot.
   ```

   正例：`anae.subgraph.m2r07a-optional-lane`（必选输入进 trim，可选输入进 mixer 空槽）在 Chrome 中与平铺图逐字节一致，v4 保存重开展开一致；反例：可选输入指向 filter／gain 被拒绝。必选输入未接的执行准备拒绝保持原有回归。

3. **声道声明范围**已写入公共契约：当前只校验声明之间的兼容（单→双上混允许、双→单要求显式下混），没有逐端口立体声 WAV 证据，等立体声验证后再扩大支持声明。

## M2-R-07b 返修：混音器全部输入为空（2026-12-06）

首批返修复验发现：当子图的全部音频入口都声明为可选、且都指向 mixer 的不同空槽时，定义校验、打开工程和展开都成功，只有时长分析/渲染才在渲染器内部报 `Connect at least one audio source to sg-call-mix-…`。诊断只给内部展开 ID，无法定位子图实例和输入。

修复规则：

1. **画布与打开保留未接线状态**：`required: false` 的端口仍可在画布上暂时不接线；读取工程使用 `requireInputsConnected: false` 的宽松展开，不报错。
2. **执行准备检查实际接线**：严格展开（渲染、试听、时长分析共用的准备入口）在展开后检查每个**可达** mixer 的活动输入槽是否至少有一个真实来源（内部固定连接或宿主连接）。检查只覆盖会进入执行的节点，画布上其他悬空 mixer 不影响。
3. **诊断定位到子图实例与相关输入**：

   ```text
   Subgraph call call internal mixer mix has no connected audio source;
   input port(s) audioIn, extraIn are unconnected and the definition has no fixed internal source.
   ```

   普通（非子图内部）的可达 mixer 若全部为空，返回 `Mixer <id> has no connected audio source in the prepared graph.`。没有输出的图不执行该检查，交给后续“无输出”诊断。
4. **经验证的两种可执行形态**：只接一路外部输入（mixer 另一槽空）与固定内部来源（内部节点占用一路，外部输入全部空接）都正常执行，Chrome WAV 与平铺图逐字节一致；全部空接在执行准备被拒绝，v4 工程仍可打开（记录在 `results/mixer-open-vs-execute.json`）。
5. **需评审的持久化问题**：如果希望定义层面承诺“所有可选输入可以同时为空”，需要新增显式静音语义字段（例如端口级 `whenUnconnected: "silence"`）；当前实现用执行准备诊断兜住，不新增持久化字段。

失败样例 `mixer-no-source`、修复后复现输出 `results/probe-07b-09b-after.json`，证据见 [交付包](../README.md)。

## 回退

- 删除子图定义 0.2.0 分支与端口绑定后，0.1.0 定义、v4 工程和现有执行路径恢复到本批之前的行为；`PortDefinition.channels` 为可选字段，回退时删除不影响旧数据。
- 回退后旧文件仍可读取；本批新增测试和证据单独保留，便于复查。