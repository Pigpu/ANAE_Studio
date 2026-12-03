# M4-01b · 让 Agent 的取消结果与工程写入一致

- **负责人** Developer A。
- **前置** [M4-01 本地验证](m4-01-agent-service.md#本轮本地验证)。
- **状态** 独立复验通过。提交前取消／超时保持原图，提交中终态和事件与实际写入一致。 [独立事件记录](../../../work/tech-leader-m4-api-gate/agent/events.json)

## 复现与影响

把离线替身的 SDK 提交暂停在写入前。分别在这段时间触发取消和超时，再放行提交。两种情况都先收到终态，随后工程修订从 0 变为 1、频率从 440 变为 550 Hz，事件流缺少 `graph.committed`。此外，缺具体节点字段的 `node.add` 目前可通过本地模型返回的初步校验。 [独立复现](../../../work/tech-leader-m2-50c-52/agent-commit-race.json)

## 执行交接

- 范围为 `tests/agent/`、相关契约示例和任务记录，沿用公共契约 0.2.0。用真实 Core、公共 SDK 和可控的延迟提交窗口复现。提交开始前取消或超时应使工程、修订与事件保持一致。已经进入不可撤回的提交时，按真实提交结果产生一次终态；成功必须包含 `graph.committed`，失败须有明确错误。验证重复取消、迟到响应和提交本身失败。
- 优先沿用现有命令验证判定结构化补丁。给缺 `node` 的 `node.add` 补覆盖，确保错误发生在改图之前。记录超时、补丁、取消和事件游标的契约建议与兼容影响。公共错误码、事件和 Schema 的任何变化单独评审。
- 运行定向测试、事件录制、`npm.cmd test`、Python 契约测试和契约类型检查。始终把替身来源写进样例。回退仅撤本次测试替身和说明。

## 2026-12-03 · 返修与验证记录

### 原因

`MockAgentRuntime.run()` 在 `engine.apply` 返回后还会检查 `state.terminal`。取消或超时在提交进行中先把终态写成 `agent.cancelled` 或 `agent.failed`，提交随后完成并改了图，`run()` 看到终态就直接返回，于是出现「已结束但工程变了」且没有 `graph.committed`。终态事件和真实写入之间没有先后约束。

### 修法

给任务加三个阶段：`planning`、`committing`、`ended`。

- 只有不在 `committing` 时才允许写终态。`planning` 期间取消或超时会立即结束任务；`run()` 在调用 `engine.apply` 前会再次检查终态，因此这类结束不会产生任何写入。
- 调用 `engine.apply` 之前把阶段切到 `committing`。这段时间内的取消和超时记为 deferred，只回调一次 `onDeferred`，不写终态。
- 提交返回后阶段切到 `ended`，按真实结果写一次终态：成功先写 `graph.committed` 再写 `agent.succeeded`；失败写 `agent.failed`，错误码沿用 Core 的返回值。
- 新增 `beforeCommit` 钩子作为「可控的延迟提交窗口」，只有测试使用；正式路径不传。

结构化补丁的校验也补齐了。`parseAgentOutput` 现在逐个操作检查必填字段：`node.add` 必须有 `node` 及其 `id`、`moduleId`、`moduleVersion`、`parameters`，`connection.add` 必须有 `connection` 和两端端点，`parameter.set`、`envelope.set`、`layer.add`、`timeline.add`、`output.set` 同样按契约检查。缺字段的补丁在调用引擎之前就以 `INVALID_SCHEMA` 失败，提示带 `operations[i].<字段>` 路径。

### 实测结果

事件录制见 [work/m4-01b/events.json](../../../work/m4-01b/events.json)，六条场景：

| 场景 | 事件序列 | 引擎调用 | deferred | 图与修订 |
| --- | --- | --- | --- | --- |
| 提交前取消 | `agent.started` → `agent.plan` → `agent.cancelled` | 0 | 无 | 不变，修订 0 |
| 提交前超时 | `agent.started` → `agent.plan` → `agent.failed` | 0 | 无 | 不变，修订 0 |
| 提交中取消 | `agent.started` → `agent.plan` → `graph.committed` → `agent.succeeded` | 1 | `cancel` | 修订 0→1，频率 550 |
| 提交中超时 | 同上 | 1 | `timeout` | 修订 0→1 |
| 提交中取消且提交失败 | `agent.started` → `agent.plan` → `agent.failed`（`NOT_FOUND`） | 1 | `cancel` | 不变 |
| 缺 `node` 的 `node.add` | `agent.started` → `agent.plan` → `agent.failed`（`INVALID_SCHEMA`） | 0 | 无 | 不变 |

- 提交进行中取消时，`terminalCount` 在放行前保持 0，放行后只有 1 个终态，且没有 `agent.cancelled`。
- 重复取消只记录第一个 deferred 原因，终态仍只有一个；任务结束后再次取消返回 `ok`。
- 计划阶段的迟到响应不会触发引擎调用，`lateEventCount` 为 0。
- 定向测试 16 项通过（新增 9 项、原 7 项），全套 362 项通过。

### 复跑命令

```powershell
node --test tests/agent/commit-boundary.test.ts tests/agent/mock-runtime.test.ts   # 16 项
node tests/agent/record-commit-boundary.ts                                          # 写 work/m4-01b/events.json
npm.cmd test                                                                        # 362 项
python -m unittest discover -s tests/contracts -p 'test_*.py'                        # 11 项
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json               # 通过
npm.cmd run build:editor                                                             # 通过（含 tests/agent 类型检查）
```

`tests/agent` 本轮加入 `tsconfig.json` 的 `include`，编辑器构建现在会检查这一组测试；此前它们只运行、不做类型检查。

### 契约建议与兼容影响

1. **超时错误码。** 建议在 `ContractError["code"]` 增加 `"TIMEOUT"`，约定超时仍用 `agent.failed`，只是 `code` 为 `TIMEOUT`。增加枚举值不改现有取值，事件类型不变。
2. **提交中的取消语义。** 建议在契约文档写明：`cancel` 只在提交开始前生效；提交开始后终态以真实提交结果为准，成功仍要发 `graph.committed`。这是文档补充，不改事件形状；如果要在事件里暴露「取消被延后」，需要新增 `agent.cancel.requested` 一类事件，单独评审。
3. **结构化返回。** 建议增加 `AgentProposal { operations: EngineCommand["operations"] }`，并要求先校验再 `graph.apply`，信封不合法返回 `INVALID_SCHEMA`。新增类型，现有事件和错误码不变。
4. **事件游标。** 现有 `sequence` 从 1 递增、订阅从 `afterSequence` 继续的规则够用；本次没有发现需要改契约的地方。

### 已知限制

- deferred 的取消或超时目前只保存在替身的任务状态里，没有写进事件载荷（为避免改动事件形状）。真实后端接入时需要决定是否暴露给界面。
- 提交中取消后如果引擎长时间不返回，任务会一直停在 `committing`，没有第二个超时兜底。契约里没有这类语义，建议在主开发时随超时策略一起评审。
- 回退：只撤 `tests/agent/mock-runtime.ts`、`commit-boundary.test.ts`、`record-commit-boundary.ts` 与 `tsconfig.json` 的 include 改动。
