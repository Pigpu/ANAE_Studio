# M2-39 · 生成声音图的内部执行计划

- **负责人** Developer A。
- **依赖** M2-36b 与 M2-38 自测通过。
- **状态** Tech Leader 独立技术复验通过，待项目负责人验收。 [复验记录](../../PROGRESS.md#2026-12-03--端点修复与执行计划独立复验)

## 执行交接

### 目标

为一个合法的声音图生成确定的处理顺序。例如振荡器和 LFO 都要在使用它们的增益之前，增益又要在混音器之前。首版在 SoundGraph 包内生成和验证，供 Tech Leader 评审下一轮渲染接入。

### 范围与实施

1. 修改范围为 `packages/soundgraph/src/index.ts`、该包中需要提取的内部图校验模块和执行计划模块、`packages/soundgraph/src/index.test.mts` 及对应的包内测试、本卡和 `docs/PROGRESS.md`。
2. 复用现有的整图验证和依赖排序。内部验证可以返回已经算出的节点顺序，公开的 `validateSoundGraph` 仍返回原有结果类型并保留错误优先级。音频线和控制线一起参与排序。分支共享节点只排一次。相同输入快照重复生成相同的顺序，同级节点可沿用现有遍历次序。
3. 首版计划保留整张已校验图的顺序，只包含按顺序排列的节点 ID、精确模块 ID 和版本、连接端点、输出引用。返回进程内的只读数据，数组和记录与源图隔离。空输出图仍可通过日常编辑校验，生成执行计划时明确拒绝。计划不负责筛除与输出无关的节点、扩展子图、执行 DSP 或创建运行实例。
4. 计划类型和入口只在包内部使用，不从包入口公开；现有编辑器和 Web Audio 继续使用原入口和行为。它是 [ADR 0004 草案](../../adr/0004-soundgraph-ir-and-execution.md) 下的可测试增量。后端接入、公共接口和格式版本另行评审。

### 验收与回退

- 单测覆盖音频和控制依赖、共享声源、稳定顺序、多个工程互相隔离、原图保持不变、缺输出和非法循环。同时保留公开校验对草稿的行为及现有诊断。
- 运行 `node --test packages/soundgraph/src/*.test.mts` 和 `npm.cmd test`。如果新增测试文件未被现有脚本纳入，将新用例放进已有的 `index.test.mts`。三项完成后，执行 [M2-37 的合并复测](m2-37-webaudio-routing-integration.md#两处端点返修后的合并复测)，保留浏览器真实 WAV 对照并运行卡片上的契约检查和构建。
- 交付可比对的样例执行顺序、错误结果和音频证据。需要回退时只撤本任务的内部实现与测试，保留两项端点修复。

## 2026-12-03 · 实施与验证记录

### 变更

- 图校验拆到包内 `validation.ts`。`validateGraphWithOrder` 返回已有的 Kahn 拓扑顺序；原 `validateSoundGraph` 保留在包入口，仍返回 `Result<void>`，错误文字和优先级不变。
- 新增包内 `execution-plan.ts`：`buildExecutionPlan(graph, definitions)` 复用同一校验和顺序，返回按依赖排列的全部节点、精确模块 ID／版本、已复制的连线端点、输出引用。
- 计划节点、连接和输出使用 `Object.freeze`，数组与记录不与源图共享；不带输出时返回 `INVALID_GRAPH`，循环继续返回校验阶段的错误。
- `ExecutionPlan` 类型和 `buildExecutionPlan` 没有从 `packages/soundgraph/src/index.ts` 导出；编辑器、SDK 和 Web Audio 继续使用原入口。

### 执行顺序样例

测试图包含 440 Hz 振荡器、LFO、增益和两路 Mixer：

```text
osc (anae.sine@0.1.0)
lfo (anae.lfo@0.1.0)
gain (anae.gain@0.1.0)
mix (anae.mixer@0.1.0)
```

连线保持 `osc-gain`、`lfo-gain`、`osc-mix`、`gain-mix`。LFO 控制线和音频线一起参与依赖；共享的 `osc` 只出现一次；重复生成 `deepEqual` 相同。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts
# 11 tests, pass 11

npm.cmd test
# tests 261, pass 261, fail 0

npm.cmd run build
# 通过
```

新增 4 项计划测试：音频／控制／共享源顺序、稳定重复与源图不变、两个工程隔离与冻结、缺输出和循环／非法图错误。原 7 项公共校验测试继续通过。

### 人工验收

1. 运行包内测试，核对样例顺序和冻结行为。
2. 检查 `index.ts` 没有导出 `buildExecutionPlan` 或 `ExecutionPlan`。
3. 打开编辑器试听和导出，确认仍走原路径。

### 已知问题

- 计划包含整张已校验图，不筛除输出不可达的节点；该筛选留给后续执行阶段。
- 计划不生成运行实例、不执行 DSP、不展开子图。
- 公开校验仍允许空输出草稿；只有生成计划时拒绝。
