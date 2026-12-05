# M4-20b · Studio 对话深度思考开关

- **负责人** A，B 可并行核对正式 Studio 表现。
- **前置** [M4-20](m4-20-provider-settings-persistence.md)、[M4-08e](m4-08e-plan-driven-generation.md)。
- **状态** 独立复验确认开关可切换，低档规划仍会返回无效 JSON。质量提升尚未证实。

## 2026-12-05 · Tech Leader 独立复验

关闭思考时，洗衣机规划通过，实际 1,973 tokens、5.7 秒，建图报不存在的节点。打开思考时，同一提示得到非 JSON 的计划，普通建图回退得到 240,000 帧、峰值 0.9276 的草稿。两份结果缺乏可配对的计划驱动音频，不能据此判断音质提升。

验收修正了计划用量字段读取和连接故障误报为取消。隔离配置可以关、开、再关闭；模型无效响应未被当作可用计划。当前 UI 展示成功阶段的用量，失败及重试消耗还没有完整汇总。

在 Agent 对话中增加「深度思考」，后端按本次任务快照映射已配置 Qwen 的档位。首版仅在规划使用低档，关闭时复用当前兼容请求。记忆开关偏好，续读实际任务状态，界面显示经校验的设计计划和执行摘要。覆盖取消、超时、能力不足、空或截断 JSON。

使用同一模型、提示和编排对照关与开，复跑洗衣机和打印机，记录实际用量、等待时长、声层覆盖，以及同电平试听结果。 [编排设计](../agent-orchestration-and-providers.md)

## 2026-12-05 · 对话深度思考开关（本轮）

### 改动

- 左下 Agent 对话新增「深度思考（只在规划阶段）」开关。关闭时与旧行为一致（`reasoning_effort: "none"`）；开启时只有 `/plan` 这一步发 `reasoning_effort: "low"`，建图调用保持常规。
- 偏好写进本机模型设置（同一份 `model-settings-v1.json` 的 v2 结构，`thinking` 字段），经 `PUT /__anae/model-settings {"thinking":true}` 保存；开关只影响新任务，正在运行的任务用开始时的快照。
- 面板显示本次实际模式：计划行带 `thinking:off` / `thinking:low`（DeepSeek 下是 `thinking:model` 或 `thinking:unsupported`）、规划耗时和供应商返回的 Token 用量；对话头部显示「规划 N tokens · 建图 N tokens」。

### 实测

| 项 | 关闭 | 开启 |
| --- | --- | --- |
| 开关行为 | 点击后变「已开启」，设置接口返回 `thinking:true`，再点回关闭 | 同左 |
| 规划调用 | 3 层计划，5.6–5.9 秒，`thinking:off` | 一次规划返回非 JSON（`设计计划不是 JSON`），没有可用的计划 |
| 建图 | 三次都因模型非法调用失败，没有草稿 | 建图成功：7 节点，240,000 帧，峰值 0.8925 |
| 用量 | 规划 452 tokens（探针调用），建图 3214 tokens | 建图 3996 tokens |

两侧都只有一次有效样本，规划耗时和用量的差异还不足以说明问题；真正能对比的是「模型偶尔会在低档思考下把 JSON 写坏」，这一条要更多样本。

### 错误与边界

- 取消：规划请求途中取消，面板显示「设计计划已取消。」（沿用 M4-08b）。
- 空响应／截断 JSON：Provider 把解析失败映射为 `INVALID_SCHEMA`，信息里带原因（本轮修掉了 `usage: null` 导致的误判）；面板显示「设计计划不可用：…」并继续走普通建图。
- 超时：`completeText` 与建图共用 29 秒请求超时，超时返回 `INTERNAL · timeout`。
- 选中模型不支持某档：DeepSeek 下显示 `thinking:unsupported`（模型名不含 reasoner）或 `thinking:model`。

### 测试与构建

| 命令 | 结果 |
| --- | --- |
| `npm test` | 471 项通过（含设置接口的 thinking 偏好持久化） |
| `npm run build:editor`、`npm run build` | 均通过 |

### 复跑

```powershell
node work/prog-m408e/settings-probe.mjs   # 开关往返与设置接口状态
node work/prog-m408e/runs.mjs             # 同一案例关与开
```

结果在 `work/prog-m408e/m4-08e-runs.json`。

### 待验

- 同一案例各跑 3 次以上，统计规划耗时、Token 与建图成功率；本轮只各取到一次有效建图。
- 深度思考开启时模型把 JSON 写坏的那次，需要判断是提示问题还是 `reasoning_effort` 的影响。
