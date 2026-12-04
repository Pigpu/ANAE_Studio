# M4-14b · 事件跳号与连续游标

- **负责人** A，B 审阅接入示例。
- **前置** [M4-14](m4-14-agent-sdk-contract.md) 本地共享客户端。
- **状态** 连续游标、补齐和不回退通过 Tech Leader 独立复验。Developer B 的接入复验待进行。同页重复事件正确只交付一次，计数问题转 [M4-14c](m4-14c-event-duplicate-count.md)。

## Tech Leader 独立复验

用脚本化服务跑接入样例，收到连续 1 至 5 且一个终态。用 `[1,3]` 验证只交付 1，续读位置为 1，补到 2 后交付 2、3。传入游标 5 的空页保持在 5。补测同一页 `[1,2,2]` 时只交付 1、2，重复数为 0。 [SDK 样例](../../../work/tech-leader-multimodal-baseline/sdk-sample.json)

## 复现

事件序号为 1、3 时，客户端报告无缺口并把游标设为 3。客户端从 3 续读会跳过第 2 条。已缓存第 1 条再读取第 3 条也有同样结果。传入游标 5、缓存只含第 1 条、收到空页时，游标会退到 1。 [复算结果](../../../work/tech-leader-agent-followup/cursor-review.json) · [公共事件规则](../../contracts/README.md)

## 执行交接

- **范围。** 共享 Agent 客户端、接入示例与定向测试。沿用现有 HTTP 和 0.2.0 事件协议。
- **修复。** 合并后从上一游标向前找最后一条连续事件，遇见缺口停在缺口前，标记需要重读。保留暂存的后续条目，补齐后按顺序交付。更新接入示例，让运行结果明确核验缺口、重复与游标行为。

## 验收

覆盖页内缺号、跨页缺号、乱序及补齐、重复和空页。确认游标不跳过缺失事件且不会后退。历史无法重放时按既有契约重新读权威快照，终态保留一次，不重复执行工程命令。

## 2026-12-04 · 修复记录与样例复跑

### 原因与修法

`mergeEvents` 原来把所有收到的条目排序后直接交付，游标取最后一条序号：收到 1、3 时游标会变成 3 并报告无缺口；缓存已交付的第 1 条、游标传 5 时，游标又退回 1。根因是「交付」与「收到」混在一起，没有连续性判断。

现在：

- 只交付从 `afterSequence + 1` 开始的连续事件；遇到缺号立即停止。
- 游标是最后一条连续事件的序号，不跳过缺口，也不因空页后退。
- 缺号之后的条目进入 `pending`；下一次调用作为 `buffered` 传回，补齐后与新页一起按顺序交付。
- 重复条目（序号不大于游标、或已在缓存／暂存中）只计入 `duplicates`；乱序页先排序再连续交付。
- 终态事件被消费一次后，再读同一页不会重复交付。

### 定向测试

`tests/agent/agent-client.test.ts` 新增 3 项（合计 14 项）：

| 用例 | 结果 |
| --- | --- |
| 页内缺号：先到 1、3 | 交付 `[1]`，游标 1，`gap=true`，暂存 `[3]` |
| 补齐第 2 条 | 交付 `[2, 3]`，游标 3，暂存清空 |
| 跨页缺号（1、2 后直接来 5） | 游标停在 2，暂存 `[5]`；空页不回退；带暂存的空页仍报告缺口 |
| 乱序页 `3,1,2` | 按 `1,2,3` 交付，游标 3 |
| 重复页（游标 3 再读 2、3） | 不交付，`duplicates=2`，游标 3 |
| 终态重复读取 | 第一次 1 个终态，第二次不再交付 |

### 复跑样例

`examples/agent-sdk/client-sample.mjs` 增加缺口演示并核对游标：

```
first.eventSequences = [1,2,3,4,5]，cursor = 5，duplicatesDropped = 3，terminalEvents = 1
gapDemo: firstPageEvents = [1]，cursorAfterGap = 1，gapReported = true，
         buffered = [3]，deliveredAfterFill = [2,3]，cursorAfterFill = 3
cancel: task-N 终态 cancelled
ok = true，退出码 0
```

实际运行（脚本化服务）：`task-13` 成功读取 5 条事件、游标 5、单终态；缺口演示的游标停在 1，补齐后交付 `[2,3]`；取消任务终态 `cancelled`。

### 接入影响

- `mergeEvents` 新增可选第四参数 `buffered`，返回值新增 `pending`；`AgentTaskClient.events` 的返回类型随之带上 `pending`。按 `afterSequence` 使用游标的调用方行为不变，但此前依赖「跳号也交付」的调用方需要改为把 `pending` 传回。
- 事件协议（0.2.0）没有改动；这是客户端读取语义的修正。
- 接入文档已更新：`docs/development/agent-sdk-integration.md` 的「来源与事件规则」。

### 复跑

```powershell
node --test tests/agent/agent-client.test.ts
$env:ANAE_API_PORT = "8788"; npm.cmd run dev:agent-api:mock
$env:ANAE_API = "http://127.0.0.1:8788"; node examples/agent-sdk/client-sample.mjs   # 期望 ok:true，退出码 0
```
