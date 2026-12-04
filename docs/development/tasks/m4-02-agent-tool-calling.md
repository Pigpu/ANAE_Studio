# M4-02 · 模块发现与受限建图

- **负责人** A。
- **前置** [M4-01](m4-01-agent-service.md)、[M2-26](m2-26-mixer-port-validation.md)。
- **状态** 已在正常画布复验真实 Qwen 建图。用户报告的缺版本问题有定向回归，「做一个打铁音效」已实测生成可编辑的单次敲击。

## 2026-12-04 · 打铁音效的建图失败

普通编辑器向真实模型发送「做一个打铁音效」，用户收到 `INVALID_SCHEMA`，第一条建点建议缺少 `moduleVersion`。修复范围为文本 Provider、编辑器发送的节点目录及相应测试。只有目录能唯一确定版本的漏填节点，才能补齐版本后继续原来的工具和 SDK 校验。普通画布同时提供噪声、音量调制和金属共振模块。验收使用原句和真实 Provider，核对可编辑草稿、实际 WAV 和正式工程修订。

第一次真实复跑生成了白噪声、模态共振和增益，但白噪声会持续给共振器送入能量，WAV 没有明确的锤击起音。给现有 Web Audio 节点目录加入独立版本的短噪声脉冲，令 Agent 能用静态参数建出一次激励。Studio 可随模块目录发现它。已有工程继续使用原模块，含新节点的工程需要能加载该模块的编辑器。声音图格式、SDK 工具和事件沿用现有契约。

最终在带默认振荡器的普通画布再次发送原句。真实 Qwen 选择 20 ms 的 `anae.noise-burst@0.1.0`，接入 850 Hz、0.9 秒衰减的 `anae.modal-resonator@0.1.0`。实际 WAV 为 48 kHz 单声道 44,160 帧，峰值 0.128。把 WAV 等分为五窗，首窗和末窗 RMS 分别为 0.0337 和 0.000123，验证声音在一次短击后衰减。试听时正式图不变，草稿与应用后 WAV 逐字节一致，一次撤销恢复原始振荡器和原 WAV。

离线回归构造缺版本的模型回复，用唯一目录版本补齐。目录为空、模块不在目录、同模块有多个版本、显式非法版本以及附带未知字段的回复都保持拒绝。另验默认画布的目录、确定性噪声脉冲、共振后时长、421 项全套测试、11 项契约、类型检查和生产构建。

## 2026-12-04 · Tech Leader 独立复验

构建版正常画布用脚本化服务生成增益草稿，来源与任务快照一致，原工程保持修订 0。已锁定节点时，建议被 `LOCKED_SCOPE` 拒绝。真实模型的工具选择和建图仍待授权连通。 [浏览器记录](../../../work/tech-leader-agent-review/recheck/review.json)

## 本轮任务 2 · 真实建议生成正常画布草稿

- [任务 1](m4-01-agent-service.md#本轮任务-1--真实文本连通与来源) 独立验收通过后，由 Programmer A 修改 `apps/anae-editor/src/`、相关编辑器和 Agent 测试及本卡。M4-02 和 [M4-03 的手动应用](m4-03-draft-and-commit.md#本轮任务-2--确认应用和撤销) 组成同一验收项。
- 复用现有 HTTP 请求、任务终态和来源检查，提取隔离页可复用的客户端逻辑。在正常画布输入「在输出前加一个增益，把音量调低」，保留任务来源与 ID、请求时的会话身份、图 ID 和修订。收到回复后先比较原基线，再把 `unknown` 建议交给 `buildDraftFromProposal`。保留共享工具白名单、精确模块版本、有效端口、参数、连线、输出、锁和权限检查。
- 复用当前隔离图构建。内部已有在 Core 副本上执行 `graph.apply` 的逻辑，把这次写入也接到现有 `createPreviewEngine` 的 SDK `apply` 入口，避免前端继续直接调 Core 写图。正式图仍只读。用相同的图描述和 SDK 校验试听。固定案例要求保留原节点，增加一个合法增益，原输出连入增益，增益作为最终输出。报告实际衰减值，不能用预设补丁替换真实建议。
- 在建议返回后以及草稿构建／试听完成时再次核对会话与修订。取消请求就标记该代任务无效，有任务 ID 时调用后端取消并停止轮询和试听。即使取消碰到迟到的任务 ID 或响应，旧请求也不能重新显示草稿。脚本化测试覆盖坏响应、未知模块／端口、越界、锁定及请求过程中的手工编辑、切换同 ID 工程和取消。真实路径在正常画布复验并保留来源，测试回放单独标记。

## 执行交接

- **交付。** 让 Agent 在 ANAE 编辑器中发现节点，并通过公共 SDK 生成一项可验证的工程修改。
- **改动范围。** `services/agent-runtime/`、`services/api/`、`packages/sdk/`、`apps/anae-editor/src/`、`docs/contracts/` 和对应测试。
- **实现顺序。** 固定结构化工具集合，复用 SDK 的模块枚举、详情、可用端口和图编辑。先实现查询，再在隔离的临时图上校验并试听一条补丁。正式工程的草稿管理与应用交给 [M4-03](m4-03-draft-and-commit.md)。
- **边界与回归。** 覆盖未注册模块、错误端口、超范围参数、越权和伪造工具请求。新增模块沿用通用工具。

### 本轮本地验证

- 范围为 `tests/agent/` 和具备真实 Web Audio 路径的浏览器夹具。用模拟模型返回已知结构化补丁，完成「在输出前加一个增益，把音量调低」。用公共 SDK 查询模块、复制工程快照，在独立草稿图上验证新增节点、连线和参数。禁用自动写入正式工程；正式工程草稿的应用与撤销留给 M4-03。
- 浏览器导出原图和草稿 WAV，比较时长、峰值及声音差异，核对原工程 ID、修订、节点和连接不变。非法端口、超范围参数和锁定拒绝均保留原图。运行定向测试、全套测试、契约、类型检查和编辑器构建。
- 正式模型、后端和 UI 仍按主开发前置进入。保持公共契约版本；缺口写进交接。

## 验收

输入「在输出前加一个增益，把音量调低」。检查候选中的节点、连线和参数，再试听。

### 下一轮执行交接 · 真实回复转成隔离草稿

- 独立复现发现未知工具带合法 `output` 会被解释成改输出，缺少端点的 `connect` 会抛异常。真实 API 的回复按 `unknown` 处理，在进入建图前用显式白名单及必填字段解析，禁止默认分支把未知工具变成合法操作。复测未知工具、缺字段、坏类型、锁定、超范围、错误端口和空操作。 [独立复现](../../../work/tech-leader-m4-api-gate/agent/tool-boundary.json)
- 复用现有公开 SDK、隔离图及 Web Audio。把通过验证的工具建议应用到工程副本，导出原始 WAV 与草稿 WAV，确认峰值变化、时长相同，原工程节点、连接、修订和输出保持原样。用模拟响应复跑自动化；有 M4-01 的真实环境时，用同一条指令复验实际模型响应并区分证据来源。
- 范围为 Agent 后端桥接、ANAE 编辑器的草稿逻辑和试验入口及对应测试。保留公共 SDK 和文件版本。提交当前工程留给 M4-03。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-03 · 本地草稿验证记录

### 交付物

- `apps/anae-editor/src/agent-draft.ts`：模拟模型、工具调用类型、校验和草稿构建。只读源工程；草稿在副本上生成。
- `apps/anae-editor/pilot-agent.html` 与 `src/pilot-agent.ts`：浏览器样例。点一次按钮完成「指令 → 工具调用 → 草稿 → 两次真实渲染」，不进入默认编辑器。
- `tests/agent/draft.test.ts`：7 项定向测试。
- `work/m4-02/run-m4-02.mjs`：浏览器复跑脚本，导出两份 WAV 并记录结果。

### 一段指令怎么变成草稿

1. 模拟模型只认固定指令「在输出前加一个增益，把音量调低」，返回三个工具调用：新增 `agent-gain`（`anae.gain`，`gain=0.25`）、把当前输出端接到它的 `audioIn`、把输出改到它的 `audioOut`。
2. 构建器先用公共 SDK 查询：`readGraph` 取当前工程，`listModules` 取模块表（浏览器实测 25 个），`describeModule` 取 `anae.gain@0.1.0` 的参数定义。
3. 逐个校验工具调用：模块已注册、端口存在且类型一致、参数已声明且在范围内、端口未被占用、节点和声层未锁定。错误提示带 `calls[i].…` 路径。
4. 把校验通过的工具调用编译成 `node.add`、`connection.add`、`output.set`，在**工程副本**上用新建的 Core 走同一条 `graph.apply` 路径生成草稿。源工程从未传给写入路径。
5. 草稿用 `previewEngineFor` 单独建引擎渲染，源工程保持只读。

### 实测结果

| 项 | 原图 | 草稿 |
| --- | --- | --- |
| 修订 | 0 | 1 |
| 节点 | `osc`（`anae.sine`，440 Hz） | 另加 `agent-gain`（`gain=0.25`） |
| 连线 | 无 | `osc.audioOut → agent-gain.audioIn` |
| 输出 | `osc.audioOut` | `agent-gain.audioOut` |
| WAV | 48 kHz／16 位立体声，24,000 帧，0.5 秒，峰值 32768 | 同格式，24,000 帧，0.5 秒，峰值 8192 |

- 峰值比 0.250，正好等于增益 0.25；两份 WAV 都是 96,044 字节，SHA-256 不同。
- 生成草稿后重新读源工程：修订仍为 0、1 个节点、0 条连线、输出仍是 `osc.audioOut`，与生成前逐字段相同。
- 页面没有未处理异常。产物：[结果](../../../work/m4-02/m4-02-result.json) · `work/m4-02/downloads/agent-original-48k.wav` · `work/m4-02/downloads/agent-draft-48k.wav`。

### 覆盖的拒绝路径（定向测试）

| 用例 | 结果 |
| --- | --- |
| 目标端口不存在（`audioInn`）、源端口不是输出（`osc.audioIn`） | `INVALID_GRAPH`，提示带 `calls[1].to.portId` / `calls[1].from.portId` |
| 参数越界（`gain=2`）、参数未声明（`volume`） | `INVALID_GRAPH`，提示带 `calls[0].parameters.…` |
| 未注册模块（`anae.unknown`） | `UNKNOWN_MODULE` |
| 节点被锁定 | `LOCKED_SCOPE`，源工程修订不变 |
| 重复接到同一输入端口 | `INVALID_GRAPH` |
| 模型不认识的指令、工程没有输出 | `UNSUPPORTED_CAPABILITY` / `INVALID_GRAPH` |

### 复跑命令

```powershell
node --test tests/agent/draft.test.ts          # 7 项
npm.cmd test                                   # 362 项
python -m unittest discover -s tests/contracts -p 'test_*.py'          # 11 项
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json # 通过
npm.cmd run build:editor                                              # 通过

# 浏览器样例（服务同 M2-52 记录：vite 5212、Chrome CDP 9266）
node work/m4-02/run-m4-02.mjs
```

### 边界与契约

- 本轮只做本地测试和浏览器样例。默认编辑器没有入口，没有真实模型、后端或网络调用；页面明确标注为隔离样例。
- 草稿只存在于内存副本中，没有写回正式工程；应用、撤销与提交留给 M4-03。
- 契约缺口沿用 M4-01b 的记录：Agent 结构化返回仍没有正式类型（本地用 `{ operations }`）；工具调用集合是本项目本地约定，未进公共契约。两者都需要评审后再进正式后端。
- 回退：删除 `agent-draft.ts`、`pilot-agent.html`、`pilot-agent.ts`、`draft.test.ts` 和本记录即可，不影响编辑器默认入口与公共 SDK。

## 2026-12-04 · 外部回复转草稿（修复两项验收问题）

### 修复

1. **未知工具被当成改输出。** 原因是 `buildDraft` 用 `if` 判断已知工具，最后的 `else` 分支把任何剩余对象都按 `set-output` 处理。现在工具名走显式白名单：`packages/agent-tools/src/index.ts` 的 `parseProposal`／`parseToolCalls` 只接受 `add-node`、`connect`、`set-output`，遇到其它 `tool` 返回 `UNSUPPORTED_CAPABILITY`（带 `tools[i].tool` 路径）。`buildDraft` 改成 `switch` 并在末尾保留拒绝分支，`set-output` 只在命中该工具时执行。
2. **缺端点的连线抛异常。** 外部回复先经同一解析器校验：`connect` 必须带 `from.nodeId/portId` 和 `to.nodeId/portId`，缺字段返回 `INVALID_SCHEMA`（`tools[i].from needs nodeId and portId`），不再解引用 `undefined`。`buildDraft` 入口也再做一次 `parseToolCalls`，所以即使调用方直接传入 JSON 也不会抛。

同一解析器同时用于后端 Provider 回复校验，避免两处规则分叉。每个工具还拒绝多余字段，防止未知字段被悄悄带入。

### 浏览器实测

页面新增后端地址输入；留空使用内置模拟回复，填写后从 `services/api` 的测试服务取建议。两种来源都记录在结果里。

| 项 | 模拟回复 | HTTP 测试服务（脚本化 Provider） |
| --- | --- | --- |
| 来源标签 | `mock` | `api`，`taskId = task-2`，模型 `scripted-test-double` |
| 工具调用 | 3 个 | 3 个（同草稿） |
| 草稿节点／连线 | 2／1，输出改为 `agent-gain.audioOut` | 相同（逐字段一致） |
| 原图 WAV | 24,000 帧，峰值 32768 | 24,000 帧，峰值 32768 |
| 草稿 WAV | 24,000 帧，峰值 8192（比值 0.250） | 24,000 帧，峰值 8192 |
| 原工程 | 修订 0、1 节点、0 连线，未变 | 未变 |

未知工具演示：`{"tools":[{"tool":"delete-everything"}]}` 被拒绝为 `UNSUPPORTED_CAPABILITY · tools[0].tool delete-everything is not an approved tool`，工程修订仍为 0、节点仍为 1。页面没有未处理异常。

**真实模型仍未调用**：环境没有 `ANAE_AGENT_*` 凭据。上面的 `api` 来源是本地脚本化服务，不能算真实模型证据；真实 Provider 接通后应用同一页面、同一条指令复跑，并把来源标为真实服务。

### 测试

```powershell
node --test tests/agent/draft.test.ts     # 9 项（新增外部回复校验与过期判定）
npm.cmd test                              # 377 项
```

### 产物

[结果](../../../work/m4-02/m4-02-result.json) · `work/m4-02/downloads/mock-original.wav`、`mock-draft.wav`、`api-original.wav`、`api-draft.wav`。

### 边界

- 草稿仍只在内存副本上生成，应用与撤销由 M4-03 的编辑器入口负责。
- 工具集合仍是项目内约定，不是公共契约；接正式后端前需要连同 M4-01 的建议一起评审。

## 2026-12-04 · 真实建议接入正常画布（本轮实施记录）

### 改了什么

- **共用客户端。** 正常画布不再内置模拟与 HTTP 两套逻辑，改用 `agent-client.ts`：先查 `/healthz` 确定来源，再提交任务、轮询、取建议；建议在进入建图前按 `parseToolCalls` 白名单再校验一次。
- **请求基线。** 发起请求时记录 `generation`、`projectSession`、`graphId`、`revision`。建议返回后、草稿构建完成后各用 `canAcceptReply` 复核一次；任一不匹配就丢弃结果。换工程时 `projectSession` 递增，所以即使图 ID 与修订相同也会作废。
- **取消。** 面板新增「取消请求」：递增代次、abort 轮询，并用任务 ID 调后端 `/cancel`。取消后迟到或旧代的回复不会显示草稿。
- **来源。** 面板显示任务级来源：`真实模型`／`脚本化 HTTP 测试服务`／`内置模拟`，并附 Provider、任务 ID 和模型名；失败提示也带来源。
- **SDK 写入。** 草稿在工程副本上通过 `createPreviewEngine(...).apply` 生成（之前直接调 Core），正式图仍只读。
- **请求上下文。** 发送 `graph.catalog`：图上已有模块和本次允许新增的增益模块，带精确版本、端口和参数区间（M4-01 同批实现）。

### 浏览器实测

用脚本化 HTTP 测试服务（`/healthz` 返回 `source=scripted`，Provider 延迟 2.5 秒便于验证取消）和内置模拟两种来源：

| 场景 | 结果 |
| --- | --- |
| 脚本化建议 | 来源行 `脚本化 HTTP 测试服务 · scripted · task-1 · scripted-test-double`；草稿摘要含 `agent-gain`；正式工程修订仍为 0 |
| 请求中取消 | 提示「已取消建议请求，工程未改变」；等待 3.2 秒后仍无草稿，修订 0 |
| 锁定节点后生成 | `脚本化 HTTP 测试服务 建议未通过校验：LOCKED_SCOPE · calls[1] touches a locked node`；修订保持 1 |
| 生成后手工改参再应用 | 「工程已修改（修订 0 → 1），请重新生成草稿」；不提交 |
| 生成后切换工程 | 打开 `manual-project.soundgraph` 后草稿清空，提示「工程已切换，未应用的 Agent 草稿已丢弃」，修订 36 |
| 内置模拟（无后端地址） | 来源行与提示都显示「内置模拟」，修订 0 |

服务日志同时带来源：`task.created`／`task.terminal` 每行都有 `source:"scripted"`、`provider`、`mode`、`model`、`latencyMs`（本次延迟由 `ANAE_SCRIPT_DELAY_MS=2500` 设定，不是真实模型耗时）。

### 证据与复跑

- [结果](../../../work/m4-02/m4-02-result.json) · 服务日志 `work/m4-02-agent-api.log`。
- 复跑：先起 `npm.cmd run dev:agent-api:mock`（`ANAE_SCRIPT_DELAY_MS=2500`）与编辑器 `vite --port 5212`，再跑 `node work/m4-02/run-m4-02.mjs`（Chrome CDP 9266）。

### 真实模型

真实来源仍未调用：本机没有授权凭据。链路本身与来源无关——`/healthz` 返回 `source=real` 时，面板显示「真实模型」，失败时同样带来源。拿到凭据后按 M4-01 的步骤起真实入口，把面板后端地址改为 `http://127.0.0.1:8787` 即可复跑同一组场景。

### 自评对照验收条件

- 用同一句指令在正常画布生成草稿：通过（脚本化来源）。
- 生成、试听或丢弃时正式工程与撤销历史不变：通过（修订保持 0，撤销栈未新增）。
- 取消、迟到回复、锁定、手工编辑过期、切换工程、重复点击：均有明确结果，见上表与 M4-03。
