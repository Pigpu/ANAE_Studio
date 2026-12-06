# Agent SDK 客户端接入（M4-14）

多模态输入、分析事件和条件候选见 [Agent SDK Specification 草案](../contracts/agent-sdk-specification.md)。

Studio 和 ANAE 编辑器共用同一个 Agent 任务客户端。它只依赖公共契约类型和既有 HTTP 任务接口，不引用渲染器、编辑器或 Core 的内部实现。

## 入口

```ts
import {
  AgentTaskClient, buildGraphSummary, mergeEvents, sourceLabel, terminalEventCount,
} from "../../packages/agent-client/src/index.ts";
```

- 包：`packages/agent-client/src/index.ts`
- 编辑器入口：`apps/anae-editor/src/agent-client.ts`（只做 re-export）

## API

| 方法 | 作用 | 返回 |
| --- | --- | --- |
| `health(force?)` | 读 `/healthz`，得到来源、Provider 和模式 | `Result<{ source, provider, mode }>` |
| `createTask({ instruction, summary }, signal?)` | 提交任务，只等受理，不等终态 | `Result<{ taskId }>` |
| `snapshot(taskId)` | 读任务快照（状态、来源、事件、结果、错误） | `Result<TaskSnapshot>` |
| `events(taskId, afterSequence)` | 按游标读取事件页；只交付连续事件，跳号时把后续条目暂存并报告缺口 | `Result<{ events, cursor, gap, duplicates, pending }>` |
| `cancel(taskId)` | 请求取消；任务已结束时返回真实终态 | `Result<{ accepted, terminal? }>` |
| `waitForTerminal(taskId, opts?)` | 轮询到终态，可传 `signal` 中止 | `Result<TaskSnapshot>` |
| `suggest({ instruction, summary }, opts?)` | 健康检查 + 提交 + 等待 + 白名单校验 | `Result<Suggestion>` |

`mergeEvents(known, incoming, afterSequence, buffered?)` 把新事件页并入本地游标：

- 只交付 `afterSequence + 1` 起连续的事件；遇到缺号立即停止，`gap: true`，缺号之后的条目放进 `pending`（下一次作为 `buffered` 传回）。
- 游标是「最后一条连续事件」的序号，跳过缺口或回退都不允许；重复读取同一页只增加 `duplicates`。
- 空页不改变游标；乱序页会先按序号排序再连续交付。
- 补齐缺号后，`pending` 与新页一起按顺序交付；终态事件只会被消费一次。

`terminalEventCount` 用来断言一次任务只有一个终态。

## 来源与事件规则

- 来源按任务判定：`/healthz` 与任务快照的 `mode`／`provider`／`source` 一致；`source` 为 `real`（真实模型）、`scripted`（脚本化 HTTP 测试服务）或 `mock`（内置模拟）。失败任务同样带来源。
- 事件 `sequence` 从 1 递增；调用方保存连续游标。重复请求同一页不会产生重复事件。
- 终态只有 `agent.succeeded`、`agent.failed`、`agent.cancelled` 之一；写入图的动作不在这条流里，工程提交仍由宿主在用户确认后走 `graph.apply`。
- 请求体里的 `graph.catalog` 由 `buildGraphSummary` 从公共 SDK 的模块表生成，含精确版本、端口与参数区间。

## 复跑样例

```powershell
# 1. 脚本化测试服务
$env:ANAE_API_PORT = "8788"
npm.cmd run dev:agent-api:mock

# 2. 另开终端跑样例（B 可直接复跑）
$env:ANAE_API = "http://127.0.0.1:8788"
node examples/agent-sdk/client-sample.mjs
```

样例会打印一份 JSON：来源、任务 ID、事件序号与游标、重复事件数、终态数量、建议工具数，以及第二个任务的取消结果。退出码 0 表示来源、单终态和取消三项都符合预期。

## 接入注意事项

- 每个后端端点建一个 `AgentTaskClient`；切换端点时新建实例，避免缓存来源。
- 轮询期间保留 `AbortSignal`，取消时先发 `cancel(taskId)` 再停止轮询；任务已结束就按快照显示真实终态。
- 若任务 ID 尚未返回用户就取消，宿主应保留这次请求的上下文，在 ID 到达后立即 `cancel`，并把后端最终状态显示出来（编辑器的 M4-03b 即按此实现）。
- 本客户端只读任务，不写工程。公共 0.2.0 图、命令和事件契约没有改动；新增的 `graph.catalog`、快照 `source`／`provider`／`mode` 字段属于既有 HTTP 接口的增量字段，旧调用方可忽略。
