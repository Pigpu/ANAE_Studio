# Agent SDK Programming 契约（M3-02c，草案 v1）

模型只产出受限结构化图操作，宿主校验后通过公开 Python SDK 构造草稿；模型生成的任何源码
都不执行。完整多轮局部修改属 M3-05，撤销/历史版本属 M3-11。

## 允许的操作（单批 1–128 条，未知操作整批拒绝）

- `{"type":"node.add","node":{id,moduleId,moduleVersion,layerId,parameters}}`
- `{"type":"connection.add","connection":{id,from:{nodeId,portId},to:{nodeId,portId}}}`
- `{"type":"parameter.set","nodeId","parameterId","value"}`
- `{"type":"output.set","output":{nodeId,portId}|null}`

模块、版本、端口和参数范围只来自宿主提供的真实模块目录；SDK 校验失败返回
`DRAFT_INVALID` 与诊断。单轮一次模型生成、不自动重试；宿主已有更严格上限时从严。

## 模型输出

```json
{"summary":"一句话声音设计说明","operations":[ ... ]}
```

## HTTP

### `POST /api/anae/v1/projects/{sessionId}/agent/draft`

请求：`{instruction, conversationId?, profileId?, expectedGraphRevision?}`。
成功返回 `{draft, conversation, events, model, provider, usage, latencyMs}`：

```text
draft = {draftId, conversationId, instruction, summary, operations[], operationCount,
         code, diff, baseGraphRevision, draftGraphRevision, model, provider, usage,
         latencyMs, createdAt, status:"created"}
events = [{type:"agent.started"|"model.requested"|"model.completed"|"draft.created",
           at, payload}]
```

失败：`DRAFT_INVALID`（解析/未知操作/SDK 校验）、`DRAFT_EMPTY`、`DRAFT_OVER_BUDGET`、
`REVISION_CONFLICT`、`PROVIDER_*`。失败不修改工程。

### `POST /api/anae/v1/projects/{sessionId}/agent/drafts/{draftId}/apply`

`{expectedGraphRevision?}`。仅当草稿处于 `created` 且当前修订等于 `baseGraphRevision` 时，
以一次撤销事务应用；返回 `{draftId,status:"applied",revision,graph,receipt,history}`。
过期返回 `REVISION_CONFLICT`；重复应用返回 `DRAFT_NOT_PENDING`。

### `DELETE .../agent/drafts/{draftId}`

标记 `discarded`；不影响工程。

## 隐私与历史

草稿操作、摘要、代码和诊断可写入工程旁历史（draft 记录）；不保存隐藏推理、密钥或原始
请求日志。请求、草稿与基础修订通过会话/历史关联；M3-11 再提供完整版本浏览与回滚。
