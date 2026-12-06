# M2-R 首批独立复验

2026-12-06 · Tech Leader 使用独立副本复跑首批候选。工作区基线为 `57f0dac`，此前已推送的进度快照为 `d5ee641`。本轮保留原工作区的实现改动，未提交或推送首批候选。

## 复验结果

| 范围 | 独立读数 | 结论 |
| --- | --- | --- |
| M2-R-07 多路音频 | Chrome Web Audio 离线 48 kHz 单声道，21 个渲染请求中 20 个产生 WAV，1 个必选端口缺线按预期拒绝。8 组配对差异样本为 0。220 Hz 与 660 Hz 按指定端口分路，交换源后跟随映射。延迟及混响尾音、时长分析、保存重开通过。 | 正例通过，端口反例转 07a。 |
| v4 向后兼容 | 上一笔主分支的旧读取器对新版定义和包含它的 v4 文件均返回 `INVALID_SCHEMA`。新读取器读同一份文件成功。 | 建议保留 v4，继续用独立的定义版本识别，并在新旧消费者提供可定位诊断。 |
| M2-R-08 控制与公开参数 | 20 个渲染请求中 19 个产生 WAV，1 个必选控制端口缺线按预期拒绝。10 组配对差异样本为 0。两只控制器的分路幅度比为 0.803／0.108。 | 音频执行通过，公共查询反例转 08a。 |
| M2-R-09 模块目录 | 从实际注册链复核 26 个模块，参考范围为 `offline / 48000 / mono`，8 个有数值证据，18 个只有源码说明。重新运行了目录枚举和既有证据对账。 | 目录枚举通过，证据范围及状态见 09a。 |
| M1-06 最小失败例 | 13 条断言通过。普通图中的新事件连线进入执行计划，旧渲染路径只能保持初始关门，计划渲染返回 `No renderer for this oscillator.`。已有时间线触发仍能在 0.1 s 开门、0.7 s 关门。 | 复现关闭，事件执行与真实音频验收继续在 M1-06。 |
| 项目回归 | Node 559 项、Python 契约 11 项、编辑器类型检查及构建通过。构建仅有原有包体积提示。 | 候选运行结果。 |

`render.mjs` 对包含必选端口未接反例的批次返回退出码 1。两个分析脚本均复验了要求的拒绝信息并返回通过。混响逐样本对照使用相同展开节点 ID 以固定随机响应；自然 ID 对照按先定尾音容差通过。用于比较的全部 WAV 由程序生成，生成质量和主观听感在后续另验。

## 已复现的问题

| 卡片 | 如何复现 | 实际结果与验收目标 |
| --- | --- | --- |
| M2-R-07a | 对 `cases/08/shared-control-v2.json` 增加一个外部控制端口，绑定已被原端口占用的 `gainA.modulationIn`。 | 定义校验通过，两路接入后展开才拒绝。单输入允许一个来源时，应在定义校验报告互相冲突的外部端口和内部目标。合法单口扇出保持可用。 |
| M2-R-07a | 将 `cases/chain-project.json` 的 `audioIn` 声明为可选，移除对应宿主连线，打开后分析时长。 | 打开成功，执行准备报内部滤波器需要输入。可选端口必须有可执行的未连接行为。现有模块支持空槽时可保留无连线语义。需要真实输入且没有可执行默认值时，校验定义并给出外部端口诊断。 |
| M2-R-08a | 读取现有共享控制案例，让外部 LFO 经 `call.mod` 驱动 `gainA` 和 `gainB`，同时查询控制链及展开图。 | 展开有两个目标，查询的 `targetThrough` 只返回 `gainA`。同名 `gain` 参数 ID 去重后也无法补回 `gainB`。查询应返回全部内部目标及其参数对应关系，并保留共享来源身份和只读结果。 |
| M2-R-09a | 查同一已测模块的 `webaudio` 与实际计划适配器 `webaudio-plan`。再对照旧渲染路径与计划路径的 M1-06 失败。 | 当前只有 `webaudio` 目录身份可取得该份证据，计划执行路径查询无匹配记录。两条路径在事件、错误和执行准备上已有行为差异。目录保留实际执行路径，未经过测量或明确等价验证的路径返回未验证。 |

## 建议与待评审

- **端口与工程。** 保留稳定端口 ID、音频默认必选、控制与事件默认可选、合法扇出、旧定义原版本保存和 v4 封装。可选行为按端口的实际处理能力校验。声道字段目前只验证声明之间的兼容；请把这一范围写进公共契约，等立体声 WAV 验证后再扩大支持声明。事件端口先保留显式诊断，实际事件类别、时间戳、载荷和执行语义由 M1-06／11 评审。
- **控制与查询。** 建议首版保留一个目标一个控制来源、已实测的 LFO 乘性调制和直接／线性映射。顺序为默认值、实例公开值、实例自动化、外部调制。自动化映射沿用当前整段替换与首点映射规则，补齐冲突和目标检查。执行准备时更新参数；运行中热改、加性／多源合并、平滑和其他映射方式按可查的后端能力记录。新增查询字段先把扇出完整定位做好再冻结。
- **模块证据。** 将可执行性、已知限制和验证范围分别表达。只有具备匹配证据的受限能力才可报 `limited` 并附测量条件及证据 ID。仅有源码说明使用 `unverified`，可同时列出该模块的限制。目录可保留 Web Audio 作为后端家族名，执行路径应单独保留或由正式后端 ID 表达。补同模块跨路径和超出测量范围的对照，18 个未测模块继续显示未验证。
- **交付文件。** 交付包 README 及两张任务计划存在无效 UTF-8。两张计划从已提交的干净版本恢复，并用本次结果回填。原始字节留在独立复验副本。交付包 README 由 09a 从提案、清单和结果重建为 UTF-8。

Developer A 的公共契约正式评审保持待办。07a、08a、09a 可按顺序修复并统一交付独立复验。M1-06 使用已复现的普通图作开发基线，M2-R-11 依赖它的实际事件执行。M2-R-06 完成后再恢复 M3。 [对应任务](tasks/plan/m2-r-soundgraph.md#首批返修与复验)

## 07a、08a、09a 独立复验

2026-12-06 在新副本复跑 564 项 Node、11 项 Python 契约、编辑器类型检查和构建。Chrome 158 离线 48 kHz 单声道完成 43 次渲染请求，产生 41 份 WAV，其余两次为预期的必选端口缺线。19 组 WAV 对照差异样本均为 0。时长、目录枚举和测量对账通过。以已发布的旧读取器复核，新版定义在旧 v4 读取器被明确拒绝，新读取器可打开同一份文件。交付包 README 已校验为 UTF-8。

| 卡片 | 已复验 | 遗留 |
| --- | --- | --- |
| M2-R-07a | 两个外部端口绑定同一单源内部目标会在定义校验被拒绝。另一路有信号时，可选混音槽留空能实际渲染。可选口映射到必须接线的滤波器或增益节点被校验挡住。 | 两个混音槽都来自可选端口且全部留空时，定义校验、打开和展开都成功，分析时长才返回 `Connect at least one audio source …`。转 07b。 |
| M2-R-08a | 一个 LFO 的查询返回 `gainA.modulationIn → gain` 和 `gainB.modulationIn → gain` 两个内部目标，与展开图的两条调制连线一致。兼容字段和只读结果保持。 | 本卡技术复验通过。新增公共字段仍走 Developer A 评审。 |
| M2-R-09a | 正常查询区分 `plan` 和 `legacy`。实际目录有 26 个模块，计划路径为 7 已验证、1 受限且已测、18 未验证。旧路径均未验证。 | 有两种路径的测量时，显式 `path: "legacy"` 可以覆盖 `webaudio-plan` 运行时 ID，查询返回 `verified`，同时标上计划后端和旧路径证据。转 09b。 |

07b 的问题在某个混音器的**全部**音频入口为空时出现。保留普通工程可编辑的行为，执行准备应检查实际接线并在子图边界报告需要至少一个有效来源。若接口承诺所有可选端口都可同时留空，定义应能保证有固定来源或显式提供静音语义。继续复验内置来源、只接一路和全部空接三种图。

09b 应保留家族查询加显式路径，以及运行时 ID 自动定位路径。两个选择条件指向不同路径时，应返回可定位的冲突诊断，不能出具验证结论。新增反例的 legacy 测量为注入测试数据，只验证公共查询的选择逻辑。 [复现脚本](../../work/m2-r-07-09/tools/probe-07b-09b.mjs)

本轮未提交或推送候选。两张返修卡一起复验，公共契约评审由 Developer A 完成。随后按既定范围进入 M1-06。

## 2026-12-06 第二轮独立复验

M2-R-07b、M2-R-09b 技术复验通过，M2-R-08a 回归通过。Developer A 随后批准首批公共契约。

### Git 与验收副本

- 项目根目录的 Git 远端是 `cks-aoba/AudioForge`。Programmer 工作区是独立的 `cks-aoba/ANAE_Studio` 仓库，分支及其本地跟踪引用都在 `57f0dacffbe4caa5f182fc4332518f3479cc6149`，暂存区为空。工作树包含本批与并行任务的改动。
- 直接向 GitHub 查询，功能分支为 `d5ee641fbf51d80bb14f6e810256da56b6d02317`，`main` 为 `7b23fc2a2a67b7b015ba3596b25aa4e317f7246b`。功能分支领先 Programmer 本地基线一笔。该笔提交已包含普通 v4 打开入口、素材处理及相关进度。两个原工作区均保留原状。
- 先在本地交付快照复现 Programmer 的工作树，再在功能分支的独立克隆中按清单覆盖本批文件及所需依赖。功能分支副本沿用远端的 `App.vue`、`formal-project.ts` 和 `samples.ts`。其中 `App.vue` 的本地额外修改属于并行 Agent 工作。提交范围包含执行准备与 SDK 的依赖改动、对应测试，以及目录测试引用的既有 `work/m2-r-baseline/results.json`。首次复制漏带这份基线读数，补齐后对应测试通过。提交前剔除并行的 M4 峰值采集代码，复跑功能分支副本。 [交付文件清单](../../work/m2-r-07-09/git-state/batch-changes.json)

### 音频执行

- 普通画布打开 `empty-mixer-project.json`，显示 v4 标记和空接子图。试听按钮显示定位诊断。引擎试听、离线渲染、时长分析返回同一个 `INVALID_GRAPH`，均指向子图实例 `call`、内部混音器 `mix` 和外部输入 `audioIn`、`extraIn`。重复映射在定义校验被拒绝，必选音频和控制输入缺线仍各有定位诊断。 [执行及画布探针](../../work/m2-r-07-09/tools/tl-execution-and-canvas.mjs) · [实际输出](../../work/m2-r-07-09/results/tl-execution-and-canvas.json) · [端口测试](../../tests/anae-editor/subgraph-ports.test.ts)
- 只接一路和自带固定来源的混音器都成功启动试听，两组包裹图均生成非静音 WAV，RMS 为 0.699559 和 0.699502。把空混音器留在画布上，以相同振荡器直连输出，试听和时长分析成功，WAV 与去掉闲置混音器的图逐字节一致。实测规则足以处理本轮空接用例。
- Chrome 158.0.8127.108 在两份独立副本上以离线 48 kHz 单声道各复跑 48 次。功能分支副本 07 批 28 次产生 26 份 WAV，拒绝 `mixer-all-empty`、`required-missing`。08 批 20 次产生 19 份 WAV，拒绝 `required-control`。两个渲染命令均退出 1，分析脚本均退出 0 且 `allPassed: true`。11 组与 10 组确定性对照的差异样本均为 0，独立控制器的幅度比分别为 0.802948、0.108153。自然 ID 的混响参考按原定尾音容差检查。 [07 分析](../../work/m2-r-07-09/results/m2r07-analysis.json) · [08 分析](../../work/m2-r-07-09/results/m2r08-analysis.json)

### 工程兼容

- 功能分支副本使用实际模块注册表读入三份 v4 工程，涵盖旧的 0.1.0 子图定义与新的 0.2.0 定义。三份都通过保存重开，图、定义版本及元数据一致，原始文件内容保持一致。旧定义 WAV 与平铺参考相同。
- 已推送的 `d5ee641` 上，旧读取器以 `INVALID_SCHEMA` 拒绝同一份带 0.2.0 定义的 v4 工程，提示 `subgraphDefinitions[0].schemaVersion must be 0.1.0`，且文件内容保持一致。该读取器的 SHA-256 为 `50cc31d7cb0ef9a72e78fdeb8cf910d6838d74570df48eb9abd02b9c35ed53e9`。交付包的通用旧读取器探针会把空模块表传给当前读取器。当前读取器因此缺少内部节点定义，本轮以 `baseNodeDefinitions()` 复核实际入口。 [v4 读取](../../apps/anae-editor/src/formal-project.ts) · [旧读取器证据](../../work/m2-r-07-09/legacy-reader/old-reader-result.json)

### 公共契约

- **M2-R-08a 查询通过。** 一个 LFO 的 `targetRoutes` 返回 `gainA.modulationIn → gain` 与 `gainB.modulationIn → gain`。兼容字段 `targetThrough` 保留第一个目标，查询结果以及路由子对象保持只读。 [共享控制测试](../../tests/anae-editor/subgraph-control.test.ts)
- **M2-R-09b 查询通过。** 同一目录注入 plan 与 legacy 两条测量后，`webaudio-plan` 加显式 `legacy` 返回 `unverified / path-conflict` 和点名两条路径的诊断。查询的匹配结果没有证据 ID、范围或验证结论，目录条目的主结果证据数组为空。家族加路径、运行时 ID 自动定位、一致的显式路径、`scope-not-covered` 以及 `limited` 附带匹配证据、范围和限制均通过。逐路径目录与行为记录可独立查阅。注入的 legacy 数据只验证选择规则。26 项对账为 23 个内建及 3 个随附插件，计划路径 7 已验证、1 受限且有匹配测量、18 未验证，旧路径 26 项未验证。10 个派生测量与留存证据对账通过。 [目录测试](../../tests/anae-editor/module-catalog.test.ts) · [模块矩阵](module-catalog-matrix.md)
### Developer A 公共契约批准

2026-12-06，项目负责人以 Developer A 身份在交接对话确认「我以 Developer A 身份批准上述首批公共契约」。批准覆盖以下规则。

- **混音器与声道声明。** 画布和工程读取允许暂时空接。通向执行输出的混音器如果没有任何有效来源，试听、离线渲染和时长分析都报告缺线，并指出实例、混音器和外部输入。保留现有持久化格式。声道字段用于检查声明兼容性。
- **共享控制。** `targetRoutes` 列出全部实际目标及端口、参数。旧调用方继续从 `targetThrough` 取得首个目标，查询保持只读。
- **执行路径与证据。** 互相冲突的选择返回 `unverified / path-conflict`。查询结果可带 `diagnostic?: string`，目录主条目用 `diagnostic: string | null`。当前请求的主结果没有匹配证据，逐路径条目继续展示各自的测量。目录证据保持本轮验证范围，实际音频测量为离线 48 kHz 单声道。

首批契约评审与独立技术复验分别通过。授权范围为本批提交到 `agent-real-model-validation`。 [端口提案](../../work/m2-r-07-09/proposals/port-model-and-migration.md) · [控制提案](../../work/m2-r-07-09/proposals/control-and-public-parameters.md) · [目录提案](../../work/m2-r-09/proposal-catalog-status.md)

### 回归与交接

| 运行范围 | Node | Python 契约 | 类型与构建 | Chrome 离线 |
| --- | --- | --- | --- | --- |
| Programmer 自测报告 | 566/566 | 11/11 | 通过 | 48 请求，45 WAV，3 个预期拒绝，21 组差异样本为 0 |
| Tech Leader 独立交付快照 | 566/566 | 11/11 | 通过 | 结果一致 |
| Tech Leader GitHub 功能分支副本 | 552/552 | 11/11 | 契约类型、编辑器类型与构建通过 | 结果一致，另有普通画布、试听及悬空支路探针 |

两份副本相差 14 项测试，分别来自并行工作的 `local-follow-up.test.ts`（5 项）和 `stem-check.test.ts`（9 项）。构建仅提示既有包体积。18 个无模块级测量的模块，以及实时、44.1 kHz、逐端口立体声和 legacy 的模块级音频测量，均保持原证据范围。浏览器探针验证了试听会话及错误呈现，主观听感待另验。M1-06 的 13 条复现断言继续通过，普通事件连线依旧无法触发 Gate。

在功能分支副本根目录复跑。Chrome 驱动需能启动本地 Vite 与无头浏览器。

```text
npm test
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/typescript/bin/tsc -p packages/contracts/tsconfig.json
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor
node work/m2-r-07-09/tools/probe-07b-09b.mjs
node work/m2-r-07-09/tools/build-07-cases.mts
node work/m2-r-07-09/tools/build-08-cases.mts
node work/m2-r-07-09/tools/tl-execution-and-canvas.mjs
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r08-render.json
node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-07-09/tools/analyze-08.mts
node work/m2-r-07-09/tools/check-duration.mts
node work/m2-r-09/scripts/enumerate-registry.mjs
node work/m2-r-09/scripts/check-measured-cases.mjs
node work/m1-06-repro/probe.mjs
```

本轮规定用例未复现新缺陷，07c、09c 无返修卡。Tech Leader 以已核实的远端提交为底收录首批变更。提交附可复跑样例、诊断和分析报告。原始 WAV 及运行日志留在独立复验副本，按命令可重生成。第二批按 M1-06 → M2-R-11 → M2-R-12 → M2-R-13 逐卡留证、统一交付。之后依次验收 M2-R-14、M2-R-10、M2-R-06，正式通过 06 后恢复 M3。 [任务卡](tasks/plan/m2-r-soundgraph.md#本批任务)
