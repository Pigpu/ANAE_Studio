# M4-20c · DeepSeek API 与本机模型设置

- **负责人** A，B 审阅设置入口。
- **前置** [M4-20](m4-20-provider-settings-persistence.md)、[M4-20b](m4-20b-studio-thinking-mode.md)。
- **状态** 2026-12-05 已独立复验真实 DeepSeek 的规划、普通建图和应用后 WAV。深度思考的请求参数由替身验证。听感和共用节奏继续验收。

## 2026-12-05 · Tech Leader 独立复验

用隔离的 Studio 和 Chrome 切换到已配置的 DeepSeek。配置中的 `deepseek-chat` 这次由供应商识别为 `deepseek-flash`。关闭配方与深度思考，以洗衣机原句生成四层，新增 13 个节点，确认应用时修订 0→1。草稿和应用后的 WAV 均为 48 kHz 单声道、240,000 帧、峰值 0.4682。两份音频有 11 个采样各差 1 个最低有效量化单位。规划 1,964 tokens，建图 3,448 tokens。

实际图的四条音频链均接入混音，但没有共享控制连线或参数包络。中段每 200 毫秒均方根电平的范围约 0.04 dB。当前的声层状态证明图已接通，不能证明计划中的周期关系已实现。

验收时把新配置的默认模型更新为官方当前列出的 `deepseek-flash`，保留用户已有模型配置。适配器明确传递思考开关，连接测试与建图默认关闭、开启时规划低档。替身实测检查请求与最终 JSON，真实低档和打印机留待对照。 [DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)

把 DeepSeek 加到现有本机模型设置。支持填写模型、API Key、测试、保存与切回 Qwen。连接测试和任务明确使用所选供应商的官方端点及密钥，保持旧 Qwen 设置可读取。后端复用当前加密存储，按模型能力设置思考参数并区分推理字段和最终 JSON。

替身覆盖配置保存、旧配置读取、凭据隔离、错误响应和任务取消。获授权的 DeepSeek Key 已在本机配置后，用 Studio 复跑真实规划、草稿和 WAV。未取得真实凭据时如实记录替身验证，留待独立实测。 [编排设计](../agent-orchestration-and-providers.md)

## 2026-12-05 · DeepSeek 入口与本机设置（本轮）

### 改动

- 设置存储升级到 v2：`{version:2, active, thinking, profiles:{qwen, deepseek}}`，每个供应商各存自己的模型与受 DPAPI 保护的密钥，沿用同一加密与原子写入。读到旧的 v1 文件时按 Qwen 配置迁移，旧密钥继续可用。
- 设置接口：`GET` 返回当前供应商、两个配置的已配置状态与 `thinking`；`PUT` 支持 `{provider, model, apiKey, remember}`（会先对该供应商的官方端点做一次连接测试）与只改偏好的 `{provider}`／`{thinking}`（不花模型调用）；`DELETE` 清除当前供应商的密钥。
- DeepSeek 走 `https://api.deepseek.com/v1`，请求体用 `response_format: {type: "json_object"}`，解析 `choices[0].message.content` 与 `usage`，不把 `reasoning_content` 当正文；Qwen 仍是流式文本。
- 界面：模型设置里有 Qwen / DeepSeek 两个选项，各自显示是否已保存密钥；切到另一家且已有密钥时是「切换」（不测试），没有密钥时必须填写并测试；「切回 Qwen」同样走这个路径。

### 替身验证（`services/api/test/local-model-settings.test.ts`）

| 场景 | 结果 |
| --- | --- |
| 读取旧 v1 文件 | 迁移成 Qwen 配置，`provider: qwen`、已配置 |
| 保存 DeepSeek | 请求发往 `deepseekBaseUrl`，带 DeepSeek 自己的 Key；两个配置互不覆盖 |
| 任务走 DeepSeek | `/agent/tasks` 返回 `succeeded`，`result.usage` 为 `{11, 3, 14}`，快照里没有密钥 |
| 切回 Qwen（不带密钥） | 只写偏好，不产生模型调用 |
| thinking 偏好单独保存 | 写入文件，`GET` 返回 `thinking: true` |
| 连接失败 | 返回 502，旧配置保持（原有用例继续通过） |
| 旧 Qwen 配置读取与清除 | 原有用例继续通过 |

### 界面探针

`node work/prog-m408e/settings-probe.mjs`：两个选项都显示状态（「Qwen（百炼 · 北京）已保存密钥」「DeepSeek（官方端点）未配置」），Programmer 自测时旧版默认型号为 `deepseek-chat`，不填 Key 时表单因必填拦下提交；切回 Qwen 后设置回到 `provider: qwen`，Qwen 密钥仍在。

### 真实 DeepSeek 调用

Programmer 自测时本机未配置 API Key。真实调用由独立验收记录。

### 测试与构建

| 命令 | 结果 |
| --- | --- |
| `node --test services/api/test/local-model-settings.test.ts` | 2 项通过 |
| `npm test` | 471 项通过 |
| `python -m unittest discover -s tests/contracts -p "test_*.py"` | 11 项通过 |
| `npm run build:editor`、`npm run build` | 均通过 |

### 复跑

```powershell
node work/prog-m408e/settings-probe.mjs
node --test services/api/test/local-model-settings.test.ts
```

### 兼容影响

- 本机设置接口的返回体扩展了 `thinking` 与 `profiles`，`provider` 从 `openai-compatible` 变成 `qwen`／`deepseek`；只有本机编辑器使用这个内部入口。
- `AgentTaskResult` 增加可选的 `usage`，快照里多一个字段，旧客户端忽略即可。
- 公共 SoundGraph、命令、事件与 SDK 类型未改。

### 待验

- 用真实 DeepSeek 复跑打印机与低档思考的音频对照。
