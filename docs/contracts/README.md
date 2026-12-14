# ANAE 公共契约 0.2.0

状态为已评审并随 M2-07 实施，等待用户验收。当前图、命令和事件的线数据以 [JSON Schema 0.2.0](anae-0.2.0.schema.json) 为准，TypeScript 使用[公共类型](../../packages/contracts/src/index.ts)。[0.2.0 示例工程和事件](examples/tone-session-0.2.0.json)供两个维护者用同一输入讨论、验证和接入；[0.1.0 Schema](anae-0.1.0.schema.json) 和[示例](examples/tone-session.json)保留用于旧图读取和迁移。Schema 采用 Draft 2020-12，根定义为 SoundGraph，其他可序列化 DTO 位于 `$defs`。接口函数、`AbortSignal`、渲染句柄和事件迭代器是进程内类型，后端选择传输方式时定义对应的请求响应映射。[JSON Schema 规范](https://json-schema.org/draft/2020-12)

## 公开数据与接口

可查阅 [SoundGraph Specification](soundgraph.md)、[Core SDK Specification](core-sdk.md)、[Plugin SDK Specification](plugin-sdk.md)、[Agent Runtime](agent-specification.md) 和 [Agent SDK 与事件](agent-sdk-specification.md)。M2-R 的候选能力按 [ADR 0007](../adr/0007-soundgraph-authoring-boundary.md) 评审。当前公开 Schema 和类型以本页版本为准。

M3-01 起，模型调用与 Agent 执行事件的现行合同是
[Agent Model Provider API](agent-model-provider.md) 和
[Agent Execution Events](agent-execution-events.md)（代际 `anae-agent/1`）。
`agent-specification.md` 与 `agent-sdk-specification.md` 描述的是 M2.5 之前的原型设计，
保留作历史参考，不再代表当前产品入口。

| 契约 | 约定 |
| --- | --- |
| SoundGraph、NodeDefinition、ParameterDefinition、Connection | 实例引用精确的模块 ID 和版本。定义提供有方向的音频、控制和事件端口。参数携带单位、范围、默认值、描述和可否写包络。`NodeInstance.locked` 是可选布尔值，缺省为未锁定；它随图保存，保护该节点的参数、包络、删除和涉及它的连线。 |
| PluginManifest、Plugin、PluginRegistry | 清单记录插件版本、API 版本、类别、模块定义、渲染后端和实时/离线能力。插件清单和 Plugin API 保持 `0.1.0`。可信宿主通过 `register` 注册插件。注册前验证清单与后端工厂的一致性，成功后模块可通过通用查询读取。工厂返回与所选后端匹配的节点句柄。 |
| EngineCommand、EngineEvent | 一条 `graph.apply` 包含唯一命令 ID、目标图、期望修订号和非空操作批次。提交事件携带同一次变更的修订号和操作。`node.lock.set` 切换单节点锁；锁定和解锁各提交一次。锁定操作和带锁的新节点只对显式授权的宿主开放。 |
| AgentExecutionEvent | 同一任务发布开始、计划、工具开始与结果、评价、优化迭代及最终状态。图编辑、参数包络和渲染事件来自 Engine，使用同一任务流。 |
| Agent Model Provider API（M3-01） | `/api/anae/v1/agent`：Provider 模板、BYOK 脱敏配置、连接测试、模型列表与能力、会话、运行、SSE 事件、取消与调用统计。密钥只留在后端；错误码与 HTTP 映射见单独合同。 |
| Agent Project History（M3-02b） | 工程旁 `.anae/history/<project-key>/project-history.v1.json`；版本、绑定、会话/运行/草稿摘要、隐私白名单与损坏容错；路由 `/projects/{sid}/project-history`。 |
| Agent SDK Programming（M3-02c） | 模型只输出 `node.add` / `connection.add` / `parameter.set` / `output.set`，单轮 ≤128 条；宿主经公开 Python SDK 校验并生成草稿，用户确认才应用；`/projects/{sid}/agent/draft`。 |
| Agent Execution Events（M3-01） | 信封 `eventId / runId / conversationId / sequence / timestamp / type / payload`；本轮九类事件为 `agent.started`、`model.requested`、`model.delta`、`model.reasoning`、`model.usage`、`model.completed`、`agent.completed`、`agent.cancelled`、`agent.failed`；节点/连线/渲染等事件保留名称与语义，尚未发射。 |
| Renderer | 输入已验证的图快照、目标秒数、采样率 Hz 和声道数。离线返回版本关联的产物引用。实时试听接收线性增益并返回可幂等停止的句柄，完成或取消后释放节点。 |
| DawAdapter | `describe` 声明已验证的目标版本和可用导出格式，目标版本为空表示尚未验证绑定。 `export` 接收图快照、可选目标版本和已渲染产物，返回产物引用和诊断信息。草案格式为 WAV 分轨和参数 JSON。 |
| AudioEngine、AgentRuntime、ExecutionEventSource | SDK 统一提供创建与读取工程、模块发现、操作提交、试听和渲染。Agent 绑定同一 SDK，运行时负责启动、取消及读取工作事件。 |

### 图验证与并发

- JSON Schema 校验字段、类型、版本和基本范围。加载机器输入后另查有限数、图内 ID 唯一、模块版本存在、默认值与实例值落在定义范围、端口方向与类型匹配、层引用可解析、连接无环。空工程可保存，渲染要求有效音频输出。命令提交的末态必须合法。删除节点时，在同一批次显式处理连接、定时事件和输出引用。
- 一次补丁要么完整提交并将修订号加一，要么拒绝且原状态保持原值。过期修订返回 `REVISION_CONFLICT`。同一图上重复发送同一个命令 ID 与同一内容时返回已有提交结果，事件只产生一次。ID 相同而内容不同返回 `INVALID_GRAPH`。业务失败返回稳定错误码、可显示消息及可选 JSON Pointer。取消返回 `CANCELLED`，已经提交的操作保留。
- 限定允许修改的层、节点和参数。SDK 绑定的权限上下文来源于受信宿主，Agent 请求不能自行授权。编辑和优化都做范围校验，涉及锁定层或锁定节点的连线及定时事件也纳入校验。被拒绝时返回 `LOCKED_SCOPE`。节点锁与声层锁叠加，任一层锁生效就保护该节点的参数、包络、删除、连线和输出引用。`node.lock.set` 和带锁的新节点只对显式授权的宿主开放，普通 SDK 客户端默认无权限。使用修改权限前后比较，防止同一批次通过解锁绕过范围。
- 时间一律以相对工程原点的秒表示。同刻事件按工程中出现的顺序处理。触发事件指向事件输入，定时赋值指向可自动化的参数。当前草案采用线性包络，首点前使用基础参数值，末点后保持末点值。包络时间点必须严格递增。同一参数在同一工程中只使用包络或定时赋值其中一种，避免两种指令争用。控制端口的调制含义由模块定义和后端提供。
- 同一引擎、模块版本、渲染配置和种子下比较重复渲染结果。草案不规定不同浏览器间逐样本相同。输入的上限、采样率支持及后端能力由具体渲染器检查，能力不满足时明确返回错误。试听由显式用户手势触发，使用低默认音量并清理旧试听会话。

### 事件、快照与恢复

每条事件有 `taskId`、`sequence`、`schemaVersion`、`type` 和类型化 `payload`。同一任务的 Engine 与 Agent 共享序列，序号从 1 开始，跨任务按工程修订号关联。只在图提交成功后发布 `graph.committed`。草案对同一任务同时进行多项渲染不作约定，第一条路径按顺序渲染。

订阅者以 `events(taskId, afterSequence)` 从上次处理序号之后恢复，首次传 0。客户端保存连续游标，丢弃重复事件，遇见跳号时从最后连续位置重放。历史不可读时，客户端重新读取图的权威快照并标记历史缺口。当前快照若比提交事件更新，显示事件历史但不把旧操作应用到新图。任务有一次终态，成功、失败和取消均结束正常事件流。计划、工具和错误摘要使用能公开展示的简短消息，去除凭据和内部推理内容。

### Mock 到真实实现

组装入口把一个符合 `Runtime` 的实现注入 Studio。`Runtime.mode` 标识引擎绑定，`agent.started.payload.mode` 标识本次 Agent 任务来源。MockAudioEngine 读取固定工程和模块定义，按共享用例处理命令与冲突。MockAgentRuntime 加载成功、冲突、取消场景，同一来源按游标重放。演示产物的 `artifact.kind` 为 `fixture`，演示评价的 `source` 为 `fixture`。混合接入时，界面分别标识引擎、任务和评价来源。真实绑定从实际任务日志读取事件，使用真实渲染器和评价器。

共同的行为测试以 Runtime 工厂为输入。测试读取初稿、应用一条合法改参、检查快照及提交事件、重试同一命令、提交过期或越权修改、断线重放、取消并等待终态。Mock 与真实实现分别跑同一套测试。后端能力专属测试额外验证真实 WAV、浏览器试听和评价来源。

## 兼容性与本地验收

当前 `0.2.0` 是已评审并实施的图、命令和事件契约；插件清单和 Plugin API 继续使用 `0.1.0`。调用端遇到未知版本时明确拒绝。0.1.0 图可以读取并在 Core 内迁移为 0.2.0，保留原修订、节点、参数、连线、时间线和输出；旧图中缺省的节点锁视为未锁定，已有声层锁继续有效。由 0.1.0 图创建的 Core 在迁移会话中继续接受旧版命令，新 0.2.0 图拒绝 0.1.0 命令。`node.add` 携带 `locked: true` 需要宿主权限，避免通过新节点夹带锁状态。已有工程按注册时的精确模块版本解析，迁移要显式保存。批准后，兼容扩展经共同契约测试，接入端要协同发布。由于草案使用封闭对象，新增字段也要检查旧客户端能否读，不能凭字段可选就假定兼容。破坏性变更务必更新版本、说明影响和迁移方式、增加旧版本样例并经人工审查。版本决定记录在 [ADR 0003](../adr/0003-node-locking-and-graph-0.2.0.md)。

在仓库根目录执行以下检验。Python 固定使用当前验证过的 jsonschema 版本，TypeScript 编译只检查签名和正反例。

```powershell
python -m pip install jsonschema==4.23.0
python -m unittest discover -s tests/contracts -p 'test_*.py' -v
npm exec --yes --package=typescript@6.0.3 -- tsc --project packages/contracts/tsconfig.json
```

现有测试检查 Schema、序列化数据、静态类型和示例事件一致性。真实引擎及 Mock 的共同运行时验收在两个实现可用后执行。[开发任务](../development/tasks/README.md)
