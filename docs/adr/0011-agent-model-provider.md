# ADR 0011 · 统一模型 Provider 放在 Python 服务

2026-12-13 · M3-01 · 状态：Programmer 自测完成，待 Tech Leader 评审

M2.5 之后 Studio 的正式后端是 `services/anae-api`（FastAPI + Python SDK），正式前端是
`apps/anae-editor`（Vue 3）。此前另有一套 Agent 原型（`services/agent-runtime`、
`services/api`、`packages/agent-client`、`apps/anae-editor/src/pilot-agent.ts`），只接在
Vite 开发中间件和已退役的 `App.vue` 上，不在产品入口里。M3-01 需要一套所有后续任务复用的
模型调用基础设施，本 ADR 记录选型。

## 决定

1. 模型 Provider、BYOK 配置、Agent 会话与执行事件全部放进
   `services/anae-api/anae_agent`，通过 `/api/anae/v1/agent/*` 暴露；Studio 只经这个
   HTTP 合同调用模型。
2. Provider 是独立模块，业务代码只依赖 `ModelProvider` 接口，不接触厂商响应格式。
3. 首个适配器是 OpenAI Chat Completions 兼容实现，云端与本地共用；本地只是目标地址
   校验更严（回环/局域网、可无密钥），不是第二套协议。另有明确标注的 Mock 适配器。
4. 事件走 HTTP SSE（`GET /runs/{id}/events`），不引入消息中间件、WebSocket 或第二个服务。
5. 旧 TypeScript 原型保留为历史参考，不删除、不扩展，也不再是新功能的接线点；它的
   测试继续留在 `npm test` 里做回归。

## 理由

- **单一后端与单一密钥边界。** 正式 Studio 已经通过 FastAPI 管理工程、修订和渲染；再把
  模型调用放进 Python 进程，密钥、超时、取消和统计只有一处实现。若继续用 Vite 中间件，
  生产构建（FastAPI 直接托管 `dist`）里根本没有这些路由。
- **复用现有服务生命周期。** 会话锁、单进程模型、`Cache-Control: no-store`、错误信封和
  健康检查都已有约定；Provider 作为路由家族接入，不需要新的端口、CORS 策略或部署单元。
- **协议只写一次。** 云端与本地服务都按 OpenAI 兼容协议调用，差异集中在地址校验、默认值
  和密钥要求。为每家厂商写完整 Provider 会在没有真实密钥的环境里产生无法验证的代码。
- **Python 便于后续任务。** M3-02 之后模型要生成受限 SDK 操作、M3-06 要做音频分析、
  M3-08 要优化参数，这些能力都在 Python Core/SDK 一侧；让模型调用与工具执行处于同一进程
  语言，可以减少一次跨语言编解码。
- **SSE 足够且可恢复。** 一个用户、一次一条回复；SSE 支持断线后按 `after` 续读，浏览器
  `fetch` 流即可消费，不需要长连接管理或消息总线。

## 被否方案

- **只做 TypeScript Provider，经 Vite 中间件供前端。** 生产入口是 FastAPI 托管的静态
  构建，Vite 中间件不在其中；密钥会跨进程传回 Node，形成第二套存储与第二个服务入口。
- **前端直连模型厂商（BYOK 在浏览器）。** 违反“密钥只在后端”，且无法统一脱敏、重定向
  保护和调用统计。
- **WebSocket 或独立 Agent 服务。** 当前没有多路并发或服务间通信需求，引入会多一个部署
  单元和一套鉴权。

## 后果

- 服务重启会清空对话、运行记录与进程内统计；刷新页面只能恢复服务仍持有的会话。界面和
  文档都明确说明这一点，长期记忆与持久化不在 M3-01 范围。
- 服务是单进程单 worker；多用户或多实例需要另行设计会话存储与密钥托管。
- Windows 用 DPAPI 保护密钥；其他平台退化为“仅本次会话有效”并提示用户，不提供明文
  持久化。
- 旧原型的 `complete()` 只返回建议、不看流式，无法承载本轮聊天；保留它仅供历史回归，
  文档标注为 superseded。

## 相关

- 合同：[模型 Provider](contracts/agent-model-provider.md) ·
  [执行事件](contracts/agent-execution-events.md)
- 实现：`services/anae-api/anae_agent`、`services/anae-api/app.py`、
  `packages/anae-api-client/src/index.ts`、`apps/anae-editor/src/studio/agent`
- 报告：[M3-01 Model Provider](../development/m3-01-model-provider.md)
- 历史原型：[Agent 任务编排](0006-agent-task-orchestration.md)（原文件不在当前工作树，
  见 work/anae-architecture-migration）；旧实现入口 `services/agent-runtime/src/provider.ts`
