# Agent 本地替身（M4-01 / M4-01b / M4-02）

这里放 Agent 的本地验证材料：一个遵守公共 `AgentRuntime` 和 `ExecutionEventSource` 契约的模拟运行时，以及一条本地草稿链路。全部使用真实 Core 和公共 SDK，没有真实模型、网络和凭据。

## 文件

| 文件 | 用途 |
| --- | --- |
| `mock-runtime.ts` | 模拟运行时：可注入时钟、可替换模型、结构化补丁校验、提交边界与终态保护。 |
| `mock-runtime.test.ts` | 基础生命周期：完成、超时、取消、迟到响应、坏结构、游标。 |
| `commit-boundary.test.ts` | 提交边界：提交前取消／超时、提交中取消／超时、提交失败、重复取消、缺字段的 `node.add`。 |
| `record-events.ts` | 录制基础生命周期事件，写入 `work/m4-01/events.json`。 |
| `record-commit-boundary.ts` | 录制提交边界事件与契约建议，写入 `work/m4-01b/events.json`。 |
| `draft.test.ts` | 本地草稿：模块查询、新增节点／连线／输出、非法端口、越界参数、锁定拒绝、重复连线。 |

草稿构建器在 `apps/anae-editor/src/agent-draft.ts`，浏览器样例是 `apps/anae-editor/pilot-agent.html`（隔离入口，不是编辑器功能）。

## 覆盖范围

- 一条文本任务从创建到完成：`agent.started` → `agent.plan` → `graph.committed` → `agent.succeeded`，序号从 1 递增。
- 超时：由可注入时钟推进，`agent.failed` 只出现一次，图与修订不变。
- 取消后迟到的响应：`agent.cancelled` 只出现一次，随后到达的模型响应被丢弃。
- 提交边界：提交开始前取消或超时不会调用引擎；提交开始后取消或超时记为 deferred，终态按真实提交结果产生，成功必带 `graph.committed`。
- 返回结构不合法：`operations` 不是数组、空数组、`null` 条目、未知 `type`、缺 `node` 的 `node.add` 都在提交前被拒绝。
- 本地草稿：模拟模型把「在输出前加一个增益，把音量调低」变成三个工具调用，在工程副本上生成草稿，原工程只读。

## 离线复跑

在仓库根目录运行：

```powershell
node --test tests/agent/mock-runtime.test.ts tests/agent/commit-boundary.test.ts tests/agent/draft.test.ts
node tests/agent/record-events.ts
node tests/agent/record-commit-boundary.ts
npm.cmd test
```

浏览器样例需要开发服务器和 Chrome：

```powershell
npm.cmd exec -- vite --config vite.anae-editor.config.ts --host 127.0.0.1 --port 5212 --strictPort
# 另开终端启动 Chrome（CDP 9266，独立用户目录）
node work/m4-02/run-m4-02.mjs
```

产物写入 `work/m4-01/`、`work/m4-01b/` 和 `work/m4-02/`，这些目录是本地产物，不提交。

## 契约缺口

`docs/development/tasks/m4-01-agent-service.md` 和 `m4-01b-agent-commit-boundary.md` 记录了缺口、影响和最小调整方案：超时错误码、结构化返回、取消与提交的先后语义、事件游标。真实模型、正式后端和界面接入不在本轮范围。