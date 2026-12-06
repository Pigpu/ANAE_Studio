# M4-14 · Agent SDK 与任务事件契约

- **负责人** A，B 审阅客户端接入。
- **前置** [M4-01](m4-01-agent-service.md) 的本地服务、[M4-01b](m4-01b-agent-commit-boundary.md) 与 [M4-03b](m4-03b-draft-lifecycle.md)。先验本地客户端，真实服务随 M4-01 补验。
- **状态** 共享客户端的本地正常路径已由 Tech Leader 独立复验，游标缺口处理待 [M4-14b](m4-14b-agent-event-cursor.md) 修复。Developer B 接入审阅和真实任务补验待进行。

## Tech Leader 独立复验

用独立脚本化服务重跑接入样例。成功任务返回事件 1 至 5 与单一终态，第二项任务取消后为 `cancelled`。用独立输入发现页内缺号时可能跳过事件，空页也可能使游标后退。 [样例结果](../../../work/tech-leader-agent-followup/sdk-sample.json) · [游标复算](../../../work/tech-leader-agent-followup/cursor-review.json)

## 执行交接

- **交付。** 支持启动、查询、取消和按游标读取任务的前端客户端。事件记录任务 ID、图修订和来源，分别对应建议、草稿、实际提交与渲染产物。
- **改动范围。** Agent 客户端、现有后端适配、契约文档及对应测试。若需要新增公共类型或事件字段，先评审 Studio 接入、旧项目读写、协作者迁移和回退，再同步更新类型、Schema、样例与测试。
- **实现顺序。** 复用现有 HTTP 接口和 `ExecutionEventSource`。先用脚本化 Provider 和既有测试替身做确定性的行为测试，再用真实任务跑同一客户端。提供少量带来源标记的事件样例供 B 复现界面问题。

## 验收

同一客户端可读取本地脚本化服务和真实任务，能正确显示来源。测试验证成功、坏回复、取消、重复事件和游标重读。正式图只在实际 SDK 提交后更新。

## 2026-12-04 · 客户端整理与复跑样例

### 交付物

- `packages/agent-client/src/index.ts`：Studio 与编辑器共用的任务客户端。编辑器侧的 `apps/anae-editor/src/agent-client.ts` 现在只是 re-export。
- `docs/development/agent-sdk-integration.md`：接入说明、API 表、来源与事件规则、兼容性说明。
- `examples/agent-sdk/client-sample.mjs`：B 可直接复跑的样例，覆盖启动、查询、按游标读事件、去重、单终态与取消。

### 客户端入口

| 方法 | 说明 |
| --- | --- |
| `health(force?)` | 读 `/healthz`，得到 `source`／`provider`／`mode`，并缓存到切换端点为止 |
| `createTask({ instruction, summary }, signal?)` | 提交任务，只等受理；返回任务 ID |
| `snapshot(taskId)` | 读快照：状态、来源、事件、结果、错误 |
| `events(taskId, afterSequence)` | 按序号读取事件页；页内去重并报告跳号 |
| `cancel(taskId)` | 请求取消；任务已结束时返回真实终态而不是「已取消」 |
| `waitForTerminal(taskId, opts?)` | 轮询到终态，支持 `AbortSignal` |
| `suggest(...)` | 健康检查＋提交＋等待＋工具白名单校验的组合入口 |

`mergeEvents(known, incoming, afterSequence)` 负责游标合并与去重，`terminalEventCount` 用于断言单一终态。来源按任务判定，失败任务同样带 `source`；`source` 为 `real`、`scripted` 或 `mock`。

### 实测

- 定向测试 12 项（`tests/agent/agent-client.test.ts`）：模块目录、来源映射、四类过期判定、事件页去重与跳号、单终态、客户端启动／查询／分页／取消、已完成任务的取消结果、`suggest` 的真实来源与工具校验。
- 样例实际输出（脚本化服务）：`task-14` 成功，事件序号 1–5、游标 5、单终态 1；重复读取同一页未产生重复事件；`task-15` 取消后后端终态 `cancelled`；退出码 0。
- 编辑器本轮改用它处理「任务 ID 到达前取消」，见 [M4-03b](m4-03b-draft-lifecycle.md#2026-12-04--修复记录与浏览器复验)。

### 复跑

```powershell
node --test tests/agent/agent-client.test.ts
$env:ANAE_API_PORT = "8788"; npm.cmd run dev:agent-api:mock
$env:ANAE_API = "http://127.0.0.1:8788"; node examples/agent-sdk/client-sample.mjs
```

### 兼容性

- 公共 0.2.0 图、命令与事件契约未改；没有新增公共类型或事件字段，因此 Studio 旧调用与旧工程的读写不受影响。
- 客户端读取的 `graph.catalog`、快照 `source`／`provider`／`mode`、`/healthz.source` 都是既有 HTTP 接口的增量字段，旧调用方可忽略。
- 若后续要把「建议结果」做成事件字段或新增公共类型，按任务卡要求先提交 Studio 接入、旧工程读写和协作者迁移的影响说明，再改类型与 Schema；本轮没有触发该评审。
