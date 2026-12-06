# 当前 Text Agent 结构

2026-12-05 按功能分支工作区核对。此图对应 M3 Text Agent。Agent 在目前的浏览器编辑器 `apps/anae-editor` 里工作。编辑器掌握正式工程、草稿和渲染。服务端负责联系模型并返回文字计划或建图建议。

```mermaid
flowchart TD
    U["用户输入一句话"] --> S["浏览器编辑器<br/>读取工程、修订号和模块目录"]
    S --> P["本机后端 /plan<br/>Qwen 或 DeepSeek 写声音计划"]
    P -->|"通过校验的计划"| B["本机后端 /agent/tasks<br/>模型给出节点、连线和参数"]
    P -. "计划失败时直接建图" .-> B
    B --> D["公共 SDK 校验操作<br/>在副本中建立 SoundGraph 草稿"]
    D --> W["Web Audio 渲染<br/>检查 WAV、分层节奏和电平"]
    D -. "可修的非法操作" .-> R["最多一次模型修正<br/>两类问题共用预算"]
    W -. "指定的分层失败" .-> R
    R --> B
    W --> A["草稿试听、导出与确认"]
    A -->|"应用"| C["SDK 提交正式工程<br/>整批可撤销一次"]
    S -. "命中本机局部规则" .-> L["SDK 校验并生成局部草稿"]
    L --> A
```

## 各部分负责什么

| 部分 | 当前实现 |
| --- | --- |
| 编辑器与工程 | 编辑器保存完整 SoundGraph、节点锁、声层锁和修订号。发给模型的是本次指令、工程摘要及允许使用的模块目录。手动编辑与 Agent 应用都经过公共 SDK。 [入口](../../apps/anae-editor/src/App.vue) · [Agent 客户端](../../packages/agent-client/src/index.ts) |
| 规划 | 默认本机入口先请求结构化声音计划，包含时长、各声层作用、变化和共享节奏。深度思考开关只作用于规划。通过校验的计划进入建图。 [本机路由](../../services/api/src/local-model-settings.ts) · [计划实现](../../services/agent-runtime/src/plan.ts) |
| 建图 | TypeScript Runtime 组织模型请求。建议由一组受限操作组成，例如加节点、连线、指定输出。配方可按目录启用，覆盖报告按节点命名和模块类型归到计划声层。编辑器通过 SDK 把建议校验到工程副本。 [建图提示](../../services/agent-runtime/src/provider.ts) · [草稿操作](../../apps/anae-editor/src/agent-draft.ts) |
| 渲染和修正 | Web Audio 负责发声，编辑器检查 WAV 峰值、声层起伏、活跃时段及共享控制。过载修正用量化前峰值在本机调整增益。可定位的非法操作和指定声层失败共用一次模型修正预算。现有修正包括一次性脉冲、实际静音与缺少起伏。 [渲染器](../../packages/renderer-webaudio/src/index.ts) · [分层判据](../../apps/anae-editor/src/stem-check.ts) |
| 确认应用 | 草稿可试听、导出或丢弃。点击应用才写正式工程。提交再次校验修订与权限，一次撤销恢复整批。特定滚筒加速指令可用本机规则生成参数草稿，不需要模型请求。 [局部规则](../../apps/anae-editor/src/local-follow-up.ts) · [契约](../contracts/README.md) |

## 洗衣机卡在哪里

模型能写出「翻滚和水声跟着一个节奏」的计划，但仍会为翻滚选一个响完就停的声源。独立样本里的控制线只连了水声。现有分层检查先报缺共享控制，这一类缺口不会触发模型修正。另一个 Programmer 样本修出了持续的两层，但电机在混音里把翻滚盖住了。

这组结果作为架构返修的对照。M3 案例优化已暂停。当前在 M2-R 用人工工程、公共 SDK 和实际 WAV 核对通用编程能力，独立验收通过后再恢复 M3。 [验收记录](tasks/m4-08e-plan-driven-generation.md#2026-12-05--本轮草稿与声音独立验收) · [返修任务](tasks/plan/m2-r-soundgraph.md)

当前判断来自浏览器测量。M3 的完整评价回路另有验收。图片与参考音频属于 M4 Multimodal Agent，正式前端接入属于 M5 ANAE Studio。 [六阶段路线](../ROADMAP.md)
