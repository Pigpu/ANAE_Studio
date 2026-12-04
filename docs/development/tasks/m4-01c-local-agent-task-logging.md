# M4-01c · 本机真实 Agent 任务日志

- **负责人** A，Tech Leader 独立复验。
- **前置** [M4-01](m4-01-agent-service.md) 的真实建议与 [M4-20](m4-20-provider-settings-persistence.md) 的本机设置通路。
- **状态** Tech Leader 独立复验通过。真实请求与成功、失败、取消替身均已核对脱敏日志。

## 2026-12-04 · Tech Leader 复验

独立 Studio 与 Chrome 发出真实文本任务。日志按同一 ID 记录一次 `task.created` 和一次 `task.terminal`，终态为 `succeeded`，模型 `qwen3.8-omni-flash`，耗时 3484 ms。成功、失败、取消三项定向测试全过。 [浏览器记录](../../../work/tech-leader-m4-15/m4-15-result.json)

## 复现与执行交接

启动 `npm.cmd run dev:studio`，用本机已配置的模型从普通画布生成建议。任务快照与界面会显示来源、模型和终态，但本机服务日志缺少 `task.created` 和 `task.terminal`。原因是本机入口构造任务服务与 HTTP 处理器时，未接入独立后端使用的日志回调。

允许改动 `services/api/src/`、相关服务测试、启动说明、本卡和进度记录。让本机入口复用独立后端的脱敏任务日志。按任务 ID 关联创建和终态，记录来源、Provider、状态、耗时及错误码等已有安全字段。日志涉及异步任务时，用各自的任务 ID 与来源，避免读到别的任务状态。

## 验收

用可控替身使本机入口分别成功、失败与取消，核对每项一次创建、一次终态，来源、任务 ID 和失败码与接口对应。覆盖密钥、授权头、提示、工程数据和上游原始回复不入日志。正式日志是否能由真实画布任务产生，随下一次授权请求合并核对。

## 2026-12-04 · 本机入口复用任务日志（本轮）

### 改动

- 新增 `services/api/src/task-log.ts`：`taskTerminalLogLine(snapshot)` 与允许字段清单，独立入口和本机入口共用同一条终态日志格式。
- `services/api/src/local-model-settings.ts`：新增可注入的 `log` 出口（默认写一行 JSON 到 dev server 控制台），把 `log` 传给 `createApiHandler`，并把 `onTerminal` 接到 `AgentTaskService`。本机入口现在与独立后端一样输出 `task.created` 和 `task.terminal`，每条带时间戳。
- `services/api/src/index.ts`：终态日志改用共享函数，避免两处字段漂移。

### 定向测试

`services/api/test/local-agent-task-logging.test.ts`（3 项）：

| 用例 | 结果 |
| --- | --- |
| 成功能 | 恰好一次 `task.created`、一次 `task.terminal`；来源 `real`、Provider `openai-compatible`、`status=succeeded`、`model` 为设置模型、`latencyMs` 为数字、`errorCode=null` |
| 上游失败 | 一次创建、一次终态；`status=failed`，`errorCode` 为非空字符串 |
| 取消 | 一次创建、一次终态；`status=cancelled`，`errorCode=null` |

三项都断言：字段集合与允许清单完全一致；日志中不出现密钥、`Bearer`、指令原文、工程模块数据。

### 真实请求复验

`npm run dev:studio` 的本机入口（5181，与 5180 相同的已保存设置）在 M4-15 的真实请求中输出了：

```json
{"at":"...","event":"task.created","taskId":"task-2","source":"real","provider":"openai-compatible","mode":"real","graphId":"anae-editor","revision":1}
{"at":"...","event":"task.terminal","taskId":"task-2","source":"real","provider":"openai-compatible","mode":"real","status":"succeeded","latencyMs":4131,"model":"qwen3.8-omni-flash","errorCode":null}
```

同一进程内另有 `task-1` 的一组同类日志（2623 ms），每个任务 ID 只有一次创建和一次终态。日志见 `work/m4-15/dev-studio.log`。

### 复跑

```powershell
node --test services/api/test/local-agent-task-logging.test.ts
# 用保存凭据的 Windows 用户启动本机入口，发一次任务后查看控制台
npm.cmd exec -- vite --config vite.anae-editor.config.ts --host 127.0.0.1 --mode local-agent --port 5181 --strictPort --bypass-lock
```
