# M4-02 · 模块发现与受限建图

- **负责人** A。
- **前置** [M4-01](m4-01-agent-service.md)、[M2-26](m2-26-mixer-port-validation.md)。
- **状态** 工具校验、模拟与本地 HTTP 草稿已通过独立复验。真实模型返回待 M4-01 连通后验收。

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
