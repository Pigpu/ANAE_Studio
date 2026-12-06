# M2-R 首批返修交付包 · 07a/07b/08a/09a/09b

2026-12-06 · Programmer 交付 · 分支 `agent-real-model-validation`，规划基线 `57f0dac`。本机没有 git 可执行文件：HEAD 仍为 `57f0dac`，本地跟踪引用 `origin/agent-real-model-validation` 也停在 `57f0dac`；复验文档记录的已推送快照 `d5ee641` 未在本机 refs 中。本批**未提交、未推送**，提交与推送由 Tech Leader 验收后统一执行。工作区保留并行未提交改动，文件级范围见 [git-state/batch-changes.json](git-state/batch-changes.json)。

Developer A 于 2026-12-06 批准首批公共契约。Tech Leader 的独立复验、发布范围和读数见 [复验记录](../../docs/development/m2-r-first-batch-review.md#2026-12-06-第二轮独立复验)。WAV 与日志可用下面的命令重新生成。

本 README 为 UTF-8；含按预期拒绝样本的渲染批次会返回退出码 1（见“复跑命令”）。

## 一句话结论

首批独立复验的问题已全部修复并复跑：07a 端口声明与实际执行一致、08a 控制查询列全目标、09a 目录区分执行路径；本轮 07b 补齐“混音器全部可选输入为空”的执行准备诊断（画布可编辑、执行前定位到子图实例与输入），09b 补齐“运行时 ID 与显式路径冲突”的拒绝诊断。19 组既有 WAV 对照加 2 组新混音器正例全部差异样本为 0，1 组全部空接按预期拒绝；Node、Python、类型检查与构建通过。等 Tech Leader 复验与 Developer A 公共契约评审。

## 本轮两卡（07b、09b）

| 卡 | 修复 | 证据 |
| --- | --- | --- |
| M2-R-07b 混音器全部可选输入为空 | 严格展开（渲染、试听、时长分析共用）在展开后检查每个**可达** mixer 的活动输入槽至少有一个真实来源；全部空接时返回定位到子图实例与相关外部输入口的 `INVALID_GRAPH`，不再暴露内部展开 ID。打开/编辑仍用宽松展开，允许画布暂时未接线；悬空且不可达的 mixer 不影响执行准备。 | 复现→修复输出 `results/probe-07b-09b-after.json`；失败样例 `results/failure-samples.json` `mixer-no-source`；打开 vs 执行 `results/mixer-open-vs-execute.json`；WAV 正例 `mixer-one-lane-*`、`mixer-fixed-source-*`；`subgraph-ports.test.ts` 18 项。 |
| M2-R-09b 渲染器与路径查询冲突 | 运行时后端 ID 已隐含执行路径时（如 `webaudio-plan` → `plan`），显式 `conditions.path` 必须一致；冲突返回 `unverified / path-conflict` 和可定位 `diagnostic`，不返回证据或验证结论。家族 + 显式路径、运行时 ID 自动定位、未测条件与 26 模块对账保持。 | `module-catalog.test.ts` 13 项（含注入 plan/legacy 双路径测量的冲突用例）；复现→修复输出 `results/probe-07b-09b-after.json`。 |

## 首轮三卡修复（07a、08a、09a）

- **07a**：定义校验拒绝两个外部输入绑定同一单源内部目标并点名两个端口与目标；可选音频输入只能指向有可执行未连接行为的端口（mixer 空槽=静音），指向 filter／gain 等需信号目标时拒绝并点名外部端口；必选未接回归保留。
- **08a**：`GraphQueryControlLink.targetRoutes` 逐个返回内部目标（局部节点、局部端口、参数 ID），`targetThrough` 保留首个目标兼容；共享来源身份与只读结果保持。
- **09a**：目录区分 `webaudio` 家族与 `legacy`／`plan` 执行路径，证据按实际路径归属；`limited` 必须有匹配测量与证据；gate 为 limited 正例、lowpass 为反例；26 模块对账保留（plan 7 verified／1 limited／18 unverified，legacy 26 unverified）。

## 实际读数（本机 2026-12-06）

```text
node --test --test-isolation=none <81 个测试文件>        # tests 566 / pass 566 / fail 0
python -m unittest discover -s tests/contracts -p "test_*.py"   # Ran 11 tests, OK
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit        # exit 0
npm run build:editor                                     # exit 0（仅既有包体积提示）
node work/m2-r-09/scripts/enumerate-registry.mjs         # exit 0
node work/m2-r-09/scripts/check-measured-cases.mjs       # exit 0
```

Chrome 158.0.8127.108 离线 48 kHz 单声道：

- M2-R-07 批次：28 个渲染请求，26 份 WAV；2 个按预期拒绝（`mixer-all-empty` 与 `required-missing`），其余全部产生。`m2r07-analysis.json` `allPassed: true`；11 组对照（原有 9 组 + 混音器只接一路、固定内部来源 2 组）差异样本为 0。
- M2-R-08 批次：20 个渲染请求，19 份 WAV；1 个按预期拒绝（必选控制缺线）。`m2r08-analysis.json` `allPassed: true`；10 组对照差异样本为 0。
- 合计 21 组 WAV 对照全部通过；原有 19 组回归通过，新增 2 组混音器正例；新增 1 组全部空接预期拒绝。两路控制器幅度调制比 0.803／0.108 不变。
- 时长分析与试听从同一严格展开入口，`mixer-all-empty` 在时长分析就返回定位诊断（`probe-07b-09b-after.json` 的 `duration.error`），不会进入渲染器内部报错。

## 公共契约变化（候选，待 Developer A 评审）

- 子图执行准备新增“可达 mixer 至少一个有效来源”的检查与诊断（不新增持久化字段）；可选输入的未连接规则与单源占用规则沿用 07a。
- `UnverifiedReason` 增加 `"path-conflict"`；`ModuleBehaviorQuery` 的 `unverified` 增加可选 `diagnostic`；`ModuleCatalogEntry` 增加 `diagnostic: string | null`。其余 09a 字段（`executionPaths`、`path`、`targetRoutes`、`publicParameters`）不变。
- 未改 `SoundGraph` 0.2.0、工程 v4 封装和既有字段语义。

## 失败样例索引

| 场景 | 位置 |
| --- | --- |
| 混音器全部可选输入为空（执行准备） | `results/failure-samples.json` `mixer-no-source`；`results/mixer-open-vs-execute.json`；`results/m2r07-render/results.json` `mixer-all-empty` |
| 两个外部输入绑定同一内部目标 | `results/failure-samples.json` `shared-internal-target` |
| 可选音频输入指向需信号端口 | `results/failure-samples.json` `optional-input-requires-source` |
| 必选音频/控制输入未接 | `results/failure-samples.json` `required-unconnected`；`m2r08-render/results.json` |
| 端口类型变更、非法连线、重复来源、环路 | `results/failure-samples.json`；`subgraph-ports.test.ts` |
| 运行时 ID 与显式路径冲突 | `module-catalog.test.ts` 冲突用例；`results/probe-07b-09b-after.json` `conflictingSelectors` |
| 跨路径借用证据、受限无测量 | `module-catalog.test.ts` |
| 旧读取器拒绝新定义 | `legacy-reader/old-reader-result.json`（历史测量，解析器哈希固定；探针默认不覆盖，`--record` 需固定旧解析器） |
| 事件连线不可执行 | `work/m1-06-repro/result.json` |

## 未解决与未验证

- 事件执行（M1-06）仍未实现，子图事件端口保持显式 `UNSUPPORTED_CAPABILITY`；本批未改事件路径。
- 18 个模块没有数值证据；实时、44.1 kHz、立体声、旧路径 `legacy` 没有模块级测量。
- 控制仍只有 LFO→增益乘性调制、单源；加性/多源合并、平滑、曲线映射、运行中热改参未实现。
- 声道只验证声明兼容；逐端口立体声 WAV 证据待后续。
- 普通画布、嵌套、内部采样、公共 SDK 完整面与最终独立验收未开始。
- 若定义层面要承诺“所有可选输入可同时留空”，需要显式静音语义字段；本轮用执行准备诊断兜住，未新增持久化字段。

## 复跑命令

在工作区根目录 `D:\Intern\ANAE\sonic-kiln-starter\work\anae-agent-real-model-20261204` 执行：

```text
# 自动测试与构建（本沙箱需 --test-isolation=none；普通环境可直接 npm test）
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor

# 07b/09b 复现探针（修复后输出；修复前复现记录见复验文档）
node work/m2-r-07-09/tools/probe-07b-09b.mjs

# M2-R-07 证据：参考工程、渲染、分析、时长准备、旧读取器
node work/m2-r-07-09/tools/build-07-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json
node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-07-09/tools/check-duration.mts
node work/m2-r-07-09/legacy-reader/probe.mjs   # 默认只查看当前读取器，不覆盖历史证据

# M2-R-08 证据
node work/m2-r-07-09/tools/build-08-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r08-render.json
node work/m2-r-07-09/tools/analyze-08.mts

# M2-R-09 证据与装置自验
node work/m2-r-09/scripts/enumerate-registry.mjs
node work/m2-r-09/scripts/check-measured-cases.mjs
node work/m2-r-07-09/tools/validate.mjs
node work/m1-06-repro/probe.mjs
```

注意：`render.mjs`／`validate.mjs` 需要能正常启动 Chrome 的完全访问 shell；固定使用 5193／9356 端口。**渲染批次包含按预期拒绝的样本时整批返回退出码 1**，判定以 `results/*/results.json` 的 `renders[].ok` 和 `analyze-*.mts` 的 `allPassed` 为准。写中文文档请用 UTF-8 工具。

## Tech Leader 复验建议

1. 复制当前工作树（含本批未提交改动）到干净目录，或按 [batch-changes.json](git-state/batch-changes.json) 文件清单在 `57f0dac` 基线上覆盖本批文件；不要复制其他 `work/` 并行目录。
2. 先跑 `probe-07b-09b.mjs`：确认 `emptyOptionalMixer.duration.error` 是定位到 `Subgraph call call internal mixer mix` 的 `INVALID_GRAPH`，`conflictingSelectors.planAliasWithLegacyPath` 是 `unverified / path-conflict`。
3. 跑自动测试、类型检查、构建；再跑 07／08 的 build → render → analyze，核对 21 组对照差异 0、3 个预期拒绝（`mixer-all-empty`、`required-missing`、必选控制缺线）。
4. 核对 `mixer-open-vs-execute.json`（打开成功、严格展开拒绝）、混音器只接一路/固定内部来源 WAV、旧读取器历史证据、26 模块目录对账与 `path-conflict` 测试。
5. Developer A 评审公共契约候选字段；通过后统一提交并推送，再按任务表进入第二批 M1-06 → M2-R-11 → M2-R-12 → M2-R-13。

## 证据目录速查

- `work/m2-r-07-09/results/`：07 批 26 份 WAV、08 批 19 份 WAV、`m2r07-analysis.json`、`m2r08-analysis.json`、`failure-samples.json`、`mixer-open-vs-execute.json`、`probe-07b-09b-after.json`、`save-reopen.json`、`duration-prepare.json`、`harness-validation.json`。
- `work/m2-r-07-09/proposals/`：端口与迁移提案（含 07a／07b 返修章节）、控制与公开参数提案（含 08a）。
- `work/m2-r-09/proposal-catalog-status.md`：目录状态提案（含 09b）；`work/m2-r-09/` 另有枚举与对账数据。
- `docs/development/module-catalog-matrix.md`：26 模块矩阵与执行路径章节。
- `work/m1-06-repro/`：事件最小复现与失败图（第二批基线）。