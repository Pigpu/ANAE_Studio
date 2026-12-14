# M3-02 SDK Programming 设计准备

2026-12-13 · Programmer · M3-01 附带产出，不实施。输入来自
[模型 Provider 合同](../contracts/agent-model-provider.md)、
[执行事件合同](../contracts/agent-execution-events.md)、
[M3 任务卡](tasks/plan/m3.md) 与当前 Studio / Python SDK 的实际能力。

M3-02 的目标是让模型在受限范围内选择模块、参数、端口，生成可校验的 SoundGraph 草稿与
可读 Python 代码。方案采用 **Skill + 动态工程上下文 + 工具调用**，不建 RAG，不建向量
数据库。

## 1. 现有能力与缺口

已具备：模块目录与参数范围查询、图与代码视图、代码校验/预览/应用 HTTP 后端、文档级
事务与撤销、渲染与音频分析。

已知缺口按优先级：

| 缺口 | 现状 | M3-02 需要 |
| --- | --- | --- |
| 画布与脚本双向同步 | `ScriptStage.vue` 能展示当前工程生成的脚本；用户改脚本后不能回写画布 | Ctrl+Enter 调用 `/code/apply`，应用后刷新画布与历史 |
| 未应用代码保护 | 切换视图或工程时脚本草稿可能丢失 | 脏标记、离开确认、明确“已应用/未应用” |
| 代码错误定位 | 校验返回行号列号，但脚本视图未逐项标出 | 行内标记、首个错误跳转、服务端拒绝时保留草稿 |
| 共享工程历史 | 脚本应用与画布编辑是两个入口 | 应用走同一次文档事务，历史深度与撤销一次回退 |
| 草稿布局 | 代码新增节点没有位置 | 新节点按层/依赖自动布局，保留其他节点位置 |
| 子图内部采样槽 | 高层 SDK 不能创建 0.3.0 定义内部采样槽 | 在 M3-02 第一个迭代补 builder，不新增工程格式 |

`ScriptStage.vue` 与 `POST /code/apply` 的接入是 M3-02 的首要交付，不属于 M3-01。

## 2. Skill 设计

一个 ANAE Skill 文档（Markdown，随服务端发布）描述：

- SoundGraph 的结构：图层、节点、三类端口、参数、包络、时间线、子图、输出；
- 允许的操作集：`node.add`、`connection.add`、`parameter.set`、`subgraph.*`、
  `output.set`，以及每种操作的必填字段和拒绝条件；
- 模块选择方法：从动态目录按类别、端口、参数范围筛选，禁止凭记忆写模块 ID；
- 失败处理：读诊断、只改出错处、限次重试、放弃时返回原因；
- 代码风格：生成的 Python 使用公开 `anae` 门面，不导入内部模块。

Skill 由服务端注入系统提示，不写入用户工程，也不走第三方市场。版本随合同
`anae-agent/1` 与 M3-02 的任务卡冻结。

## 3. 动态工程上下文

每次请求由宿主组装，不缓存为长期记忆：

```json
{
  "graph": {"graphId": "...", "revision": 7, "nodeCount": 12, "output": {...}},
  "selection": {"nodeIds": ["gain-1"], "layerId": "main"},
  "catalog": [{"id": "anae.lowpass", "version": "0.1.0", "inputs": [...],
               "outputs": [...], "parameters": [{"id": "cutoff", "unit": "Hz",
               "minimum": 20, "maximum": 20000, "default": 1200}]}],
  "locks": {"nodeIds": [], "layerIds": ["main"]},
  "limits": {"maxNewNodes": 24, "maxOperations": 48, "budgetMs": 60000}
}
```

目录只包含本次允许使用的模块与版本；上下文大小设上限，超出时先裁剪与当前指令无关的
节点细节，而不是截断 JSON。

## 4. 工具调用（M3-02 实现）

建议工具集，全部是“提议”而非直接写入：

| 工具 | 输入 | 宿主校验 |
| --- | --- | --- |
| `graph.propose_operations` | 操作数组 | 模块/版本存在、端口方向、参数范围、层与锁、输出合法 |
| `graph.read_summary` | 无 | 只读，返回当前图摘要 |
| `catalog.search` | 类别/端口/关键词 | 返回目录条目 |
| `code.propose_source` | Python 源码 | `validate_code` + 预览执行 + 图差量 |
| `plan.create` | 声层、时间行为、约束 | 计划校验后写入会话，不写工程 |

工具结果回传要区分：`accepted`、`rejected`（带结构化诊断）、`needs_confirmation`。
宿主负责最终事务；模型永远拿不到任意代码执行权。

## 5. 草稿与确认

- 一次 Agent 编辑产出 `draftId`，包含操作差量、代码、渲染结果、诊断与基线修订；
- 草稿绑定基线修订，工程被其他入口改动后草稿过期，拒绝应用并提示重新生成；
- 用户确认后以一个文档事务提交（图 + 布局 + 定义 + 素材），撤销一下退回原状态；
- 试听由用户手势触发，渲染在服务端完成；
- 事件用 M3-01 预留的 `plan.created`、`node.created`、`connection.created`、
  `parameter.changed` 等，可视化与执行解耦。

## 6. 验收草案

- 从空工程生成一声金属碰撞，草稿通过校验、渲染、保存重开一致；
- 连续两轮只缩短尾音，其余节点、锁、素材不受影响；
- 非法模块、越界参数、错误端口返回可读诊断且不写工程；
- 代码视图往返：画布 → 代码 → 应用 → 图等价；
- 撤销一次回到应用前状态；旧草稿在工程被改后拒绝；
- 受限操作集与预算由 Tech Leader 在 M3-02 开工前冻结。

## 7. 不在本任务范围

完整 RAG、向量数据库、任意 Python/JavaScript 执行、长期记忆、完整 SoundPlan 自动构建。
