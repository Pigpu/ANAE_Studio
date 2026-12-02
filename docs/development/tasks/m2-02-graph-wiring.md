# M2-02 · 引擎接线与试听

- **负责人** A。**依赖** [M2-01](m2-01-module-discovery.md) 的模块说明和声音图显示。
- **建议范围** Core、SDK、Web Audio 渲染器及对应测试。旧实验页继续用于回归。
- **交付** 从 SDK 提交新增节点、接线和输出变更，随后播放或导出新版本。
- **验收** 从声源直连输出开始，用 SDK 插入增益节点并降低音量。下载两份 WAV 验证音量变化。错误端口或成环连线应被拒绝，失败时仍可试听之前保存的版本。
- **状态** 流程调整待确认。图形操作见 [M2-03](m2-03-first-editable-canvas.md)。

## 执行交接

### 目标与开工条件

用公共 SDK 保存一份 440 Hz 正弦波直连输出的工程，再在同一个工程里插入增益节点，把声音调到原来的约四分之一。两份已保存的修订都要能在浏览器里试听和导出。端口写错或接成环时，用户应看到错误，并能继续听到最近一次成功保存的声音。

M2-01 提供模块注册、版本查询、声音图展示及三角波渲染。仓库记录显示它已通过技术验证，待人工验收并单独提交。Programmer 开工前须核对 M2-01 的验收结论和实际基线。当前目录有这部分源码，但 Git 无法识别仓库，因此无法核对分支、提交或未提交改动。`PROGRESS.md` 中的 `419cb32` 是 M1-05 的历史提交记录。若 Programmer 在另一个 worktree 执行，交接时须提供含 M2-01 的已验收提交及本卡版本。[M2-01 验收记录](m2-01-module-discovery.md) · [双对话流程](../two-chat-workflow.md)

计划阶段在 Node.js 24.18.0 和 npm 11.16.0 下复跑通过 18 项实验页测试、9 项 Core 与 SoundGraph 独立测试、8 项 Schema 测试和 11 项 CLAP 实验测试。契约类型检查及输出到临时目录的 Vite 构建也通过。下文的浏览器试听和 WAV 对照是 M2-02 的交付验收。

### 允许修改的路径

| 路径 | 用途 |
| --- | --- |
| `packages/anae-core/src/index.ts` | 实现已经写进契约的图操作，并复用现有事务。 |
| `packages/renderer-webaudio/src/index.ts` | 支持振荡器直连输出，并复用试听及离线编译。 |
| `packages/anae-core/src/index.test.mts`、`tests/engine-lab/core.test.ts` | 补测事务、SDK 路径和渲染器边界。 |
| `apps/engine-lab/graph-wiring-check.html`、`apps/engine-lab/src/graph-wiring-check.ts` | 新增独立的 Vite 开发验收入口，供用户点击试听、下载和触发错误用例。 |
| 本任务卡、`docs/PROGRESS.md`、`docs/STATUS.md` | 回填实现、实测和待验收事项。实现或验证状态发生变化时更新 `STATUS.md`。 |

### 复用接口与实现顺序

1. **先让 Core 保存接线。** `createAnaeCore` 目前只处理 `parameter.set` 和 `envelope.set`，而 `GraphOperation` 与 Schema 已定义 `node.add`、`connection.add`、`connection.remove`、`output.set`。先校验新操作的字段、对象形状及有限数值，再按顺序把操作应用到临时图。用 `validateSoundGraph` 校验最终图的模块及版本、参数、节点 ID、连接 ID、端口类型与方向、环路和输出引用。整批通过后才保存，修订号只加一，`graph.committed` 记录本次提交的全部操作。沿用 `lastCommit` 检查事件及重发行为。[Core](../../../packages/anae-core/src/index.ts) · [SoundGraph 校验器](../../../packages/soundgraph/src/index.ts) · [公共契约](../../contracts/README.md)
2. **用同一条渲染链试听和导出。** 当前 Web Audio 只接受「振荡器 → 增益 → 输出」。让 `createWebAudioRenderer` 使用同一套拓扑判断和节点调度来处理两个形状。直接输出时可以省去工程里的增益节点，试听音量与淡入淡出仍由渲染器的输出增益控制。复用正弦波工厂、注册振荡器解析器、频率和增益包络、停止与节点清理，以及单声道 WAV 编码。超出这两个拓扑的合法图返回 `UNSUPPORTED_CAPABILITY`。沿用现有离线格式和时长限制，回归旧纯音、三角波与激光扫频。[Web Audio 渲染器](../../../packages/renderer-webaudio/src/index.ts) · [WAV 基线](m1-01-wav-export.md)
3. **从 SDK 完成端到端验证。** 仿照 `engine.ts` 组装 Core、模块定义和 Web Audio 渲染器。验收页使用 `createPreviewEngine` 返回的 `listModules` 或 `describeModule` 查询模块，经 `apply` 提交 `graph.apply`。从 `readGraph` 取得当前修订后，再调用 `startPreview` 或 `render`。SDK 已经会取回 Core 保存的快照并拒绝过期修订，这条路径可以直接复用。验收页显示修订号、输出端口及连线，为下载文件附上修订号，并报告拒绝时的错误码。实验页首页 `/` 用于既有功能回归。[SDK](../../../packages/sdk/src/index.ts) · [实验页组装入口](../../../apps/engine-lab/src/engine.ts)

### 边界与回归

- Core 遇到缺字段、错误类型或非有限数值时应返回结构化错误。重复节点或连接 ID、未知端口、方向或类型不匹配、自环、跨节点形成的环，以及输出指向输入端口，都应被拒绝。删除不存在的连接返回 `NOT_FOUND`。精确版本未注册时沿用 `UNKNOWN_MODULE`。
- `output.set` 接受 `null`，空图或无输出的有效工程可以保存。试听和离线渲染这类工程时应返回 `UNSUPPORTED_CAPABILITY`，验收页可用后续成功提交恢复输出。
- 锁定层覆盖新节点归属、连接两端，以及切换或清空输出时涉及的原输出和新输出。改动触及锁定层时返回 `LOCKED_SCOPE`。批次后段出错时，核对修订号、完整快照和最近提交事件都和请求前一致。过期命令返回 `REVISION_CONFLICT`。同一个命令 ID 重发相同操作时返回原结果，同 ID 改内容返回 `INVALID_GRAPH`。
- 试听由点击触发，保留 `0.08` 的线性音量上限。验证停止可重复调用，重播及播放结束会释放旧节点。WAV 按工程增益渲染，检查导出过程和失败用例不会触发播放。

### 公共接口与审批

本计划使用 `0.1.0` 已定义的操作、字段和错误码。对调用方可见的变化是本地 SDK 的 `apply` 可以把这四种操作交给 Core 执行，试听和导出可以使用直连输出的已保存修订。现有调用方可沿用原签名和数据格式。

如果实现需要调整字段、签名、错误语义或跨包边界，先把影响和调用方迁移方式交回 Tech Leader 并等用户确认。该变更须同步更新 Schema、类型、示例、契约测试和文档。A 负责契约，B 评审调用方影响。破坏性变更须经两位开发者人工评审，架构决定写入 ADR。[契约协作规则](../../../packages/contracts/AGENTS.md) · [架构文档](../../ARCHITECTURE.md)

### 测试命令

从仓库根目录运行，回填实际命令、结果和失败用例。Vite 构建输出到临时目录。

```powershell
npm test
node --test packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts
python -m unittest discover -s tests/contracts -p 'test_*.py' -v
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
python -m unittest discover -s benchmarks/clap -p 'test_*.py'
npm run build -- --outDir "$env:TEMP/sonic-kiln-m2-02-build"
npm run dev
```

自动用例从 SDK 提交直连图和插入增益的批次，核对读回的图和提交事件。另用合法的临时操作加上末尾错误重现整批回滚。对比错误前后的快照和事件，并验证旧修订会被 SDK 拒绝。实际 WAV 和试听由下面的浏览器步骤验证。

### 人工验收

1. 打开 Vite 地址下的 `/graph-wiring-check.html`。页面通过 SDK 从空工程提交 440 Hz 振荡器和输出，显示修订 1，输出是 `osc.audioOut`。点击播放、停止，再下载第一份 WAV。
2. 点击「插入增益」。一条命令提交增益节点（`gain = 0.25`）、`osc.audioOut → amp.audioIn` 和输出 `amp.audioOut`。页面显示修订 2。再次试听并下载，音高应保持在约 440 Hz，音量应降低。用相同的 0.5 秒、48 kHz、单声道配置导出。两份 16 位 PCM WAV 应有 24,000 帧，峰值均大于零，第二份峰值应为第一份的 23% 至 27%。验收页报告两份下载对应的实测峰值。
3. 依次触发「错误端口」和「成环接线」。成环用例可从 `amp.audioOut` 接回 `amp.audioIn`，这样两个端口都合法，错误确实来自环路判断。两次请求都应显示 `INVALID_GRAPH`。再次试听并下载，页面保持修订 2，最近提交事件保持插入增益的操作，WAV 峰值与第二份一致。
4. 回到 Vite 首页 `/`，检查节点详情，切换三角波示例，验证播放、停止、WAV 下载及激光扫频。把浏览器版本、两份 WAV 的修订号和峰值、拒绝结果及回归结果写回此卡。用户确认验收通过后按 M2-02 单独提交。

## 2026-11-30 · 实施与验证记录

用户确认 M2-01 已通过人工验收，并说明其内容将在后续推翻。本次以当前目录为基线；Git 无法识别该目录，无法核对差异和提交。

Core 接受现有契约中的节点添加、连线添加和删除、输出设置，并在临时图上校验后提交。Web Audio 渲染器支持振荡器直连输出。SDK 签名和数据格式未变；调用方可以用既有操作提交接线并渲染直连图。新增开发验收页 `/graph-wiring-check.html`。

浏览器（Codex 内置浏览器，版本号未获取）中，修订 1 的 WAV 为 24,000 帧，16 位峰值绝对值 32768；插入 0.25 增益后，修订 2 为 24,000 帧，峰值 8192，为前者的 25%。错误端口和自环分别返回 `INVALID_GRAPH`；之后页面仍为修订 2，重新导出峰值 8192。两次点击了播放与停止；页面显示播放状态，但未进行人工听感判定。首页查看了增益详情，切换三角波并点击播放、停止和下载，保存并播放了激光扫频。

运行 `npm test`：19 项通过；`node --test packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts`：9 项通过；契约 Python 测试 8 项通过；CLAP 测试 11 项通过；契约类型检查和 `npm run build -- --outDir "$env:TEMP/sonic-kiln-m2-02-build"` 通过。`npm run dev` 因已有 Vite 进程拒绝启动，浏览器使用该进程的 5173 端口。

已知未完成项：新增自动测试尚未覆盖任务卡列出的全部锁定、字段形状、重复 ID、输出清空、节点释放及渲染器边界；验收页未显示最近提交事件，浏览器版本号和实际听感也未记录。验收页的播放启动与立即停止之间可能存在异步竞态，尚未验证。Vite 生产构建默认只包含首页，验收页用于开发服务器。上述项目完成前，本任务不能视为已通过技术验收。等待用户确认后才提交；当前目录也需要可用 Git 基线才能提交。
