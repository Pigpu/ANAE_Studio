# M4-03c · 并行请求状态隔离

- **负责人** A。
- **前置** [M4-03b](m4-03b-draft-lifecycle.md) 已复验的过期草稿与单次取消。
- **状态** Tech Leader 独立复验通过。旧任务的迟到终态不再覆盖新任务提示，M4-03b 的过期拦截、取消和四份 WAV 回归通过。

## Tech Leader 独立复验

在构建版 Chrome 取消 A 后立即生成 B，独立验证 A 的编号在 B 成稿前或成稿后返回。A 尚在运行时成功取消，已结束时保留其真实终态。两种情况下 B 正常成稿，提示保持为 B 的结果，正式图保持修订 0。脚本化 HTTP 的试听、应用、撤销、过期拦截与取消均通过。 [A 先返回](../../../work/tech-leader-multimodal-baseline/overlap-early.json) · [A 迟到](../../../work/tech-leader-multimodal-baseline/overlap.json) · [浏览器回归](../../../work/tech-leader-multimodal-baseline/review.json)

## 复现

用脚本化服务延迟第一条任务的受理响应。用户在任务编号返回前取消，再立即发起第二条任务。第二条任务生成草稿后，第一条任务的编号才到达。界面原先显示「草稿已生成（task-2）」，随后被「已请求取消 task-1」覆盖。新草稿仍然存在，工程保持修订 0。 [Chrome 记录](../../../work/tech-leader-agent-followup/overlap.json)

## 执行交接

- **范围。** 编辑器的 Agent 草稿状态和定向回归测试。
- **修复。** 为每次请求保存自己的取消信息和可更新界面的身份。旧任务仍用其原端点和 ID 尝试取消，但不得修改后续请求的提示、来源、错误、草稿和忙碌状态。旧渲染完成时释放暂存的音频，不下载文件或覆盖新提示。

## 验收

复跑取消 A 后立即生成 B，分别让 A 的响应落在 B 生成前和生成后。用换工程和丢弃覆盖已开始的草稿渲染。保留 M4-03b 的过期拦截、取消和四份 WAV 回归。

## 2026-12-04 · 修复记录与浏览器复验

### 原因

旧请求结束时，`settleCancelled` 收到的是「当前」代次，而不是该请求自己的身份。取消 A 再生成 B 后，A 的迟到编号返回时传入的是 B 的代次，守卫自然通过，于是 A 的取消结果覆盖了 B 的提示和来源行。界面没有「某个请求是否仍然拥有面板」的概念。

### 修法

- 每次生成分配一个自增的 `agentSerial`，作为面板的 UI 所有权。请求在发起时记住自己的 serial。
- `settleCancelled(client, taskId, serial)` 始终调用后端取消并等待真实终态，但只在 `agentSerial` 仍等于该请求的 serial 时更新提示、来源和「后端状态」。旧请求的取消照常发生，界面不动。
- 换工程、丢弃草稿都会递增 serial 并中止在途请求，因此它们的取消结果也不会回写。
- 取消 A 后立即生成 B 时，B 的 `generate` 重新设置提示与忙碌状态；A 的 `finally` 只在代次匹配时清标志，不会把 B 的「进行中」清掉。
- 草稿导出在渲染完成后先 `takeWav` 取走并释放文件，再检查草稿是否仍有效；过期时不下载、不覆盖提示。

### 浏览器实测（构建版编辑器，脚本化 HTTP 来源）

测试用两个只延迟 `POST /agent/tasks` 响应的代理：8790 延迟 1.2 秒，8791 延迟 5 秒；后端 Provider 延迟 2.5 秒。

| 场景 | 结果 |
| --- | --- |
| A 的编号在 B 成稿前返回（1.2 秒） | A=`task-1` 终态 `cancelled`；B=`task-2` 终态 `succeeded`；B 的提示仍是「草稿已生成（task-2）」，来源行仍是 `task-2`，无「已取消」覆盖；修订 0 |
| A 的编号在 B 成稿后返回（5 秒） | A=`task-3` 此时已自行结束（`succeeded`），取消请求照常发出并读到真实终态，但界面不改写；B=`task-4` 的草稿、提示、来源保持原样；修订 0 |
| 丢弃草稿 | 提示「已丢弃草稿，工程未改变」，草稿清空 |
| 切换工程 | 提示「工程已切换，未应用的 Agent 草稿已丢弃」，修订 36 |

第二种情况下 A 的后端任务在编号返回前已经完成，所以无法取消成 `cancelled`；这正是「任务已经结束时如实显示状态」的路径。编号早于任务结束的取消（1.2 秒场景，以及 M4-03b 的 `task-10`）都确实把后端任务改成了 `cancelled`。

### 回归

- M4-03b：过期草稿三个入口仍分别返回「导出／试听／应用已阻止」且无下载；迟到编号取消 `task-8`、已知编号取消 `task-9` 均为 `cancelled`。
- 四份 WAV：应用前／撤销后 SHA-256 仍为 `411aa5bd…`，草稿／应用后仍为 `83607a9e…`；峰值 1.000000000→0.250000000，RMS 0.699501599→0.174875615。

### 复跑

```powershell
# 编辑器 5173（npm run dev:editor 已在运行）、脚本化服务 8788（ANAE_SCRIPT_DELAY_MS=2500）
# 代理：8790 延迟 1200 ms，8791 延迟 5000 ms，均指向 8788
$env:ANAE_PROXY_PORT="8790"; $env:ANAE_DELAY_MS="1200"; node work/m4-03b/delay-proxy.mjs
$env:ANAE_PROXY_PORT="8791"; $env:ANAE_DELAY_MS="5000"; node work/m4-03b/delay-proxy.mjs
node work/m4-03c/run-m4-03c.mjs
node work/m4-03b/run-m4-03b.mjs          # M4-03b 回归
$env:ANAE_EDITOR_URL="http://127.0.0.1:5173/?agentApi=http://127.0.0.1:8788"; node work/m4-04/run-m4-04.mjs
```

产物：[M4-03c 结果](../../../work/m4-03c/m4-03c-result.json) · [M4-03b 回归](../../../work/m4-03b/m4-03b-result.json) · [四份 WAV](../../../work/m4-04/m4-04-result.json)。
