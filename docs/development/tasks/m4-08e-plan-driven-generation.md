# M4-08e · 用声层计划驱动普通建图

- **负责人** A，Tech Leader 独立复验。
- **前置** [M4-08b](m4-08b-washer-workbench.md)、[M4-08c](m4-08c-agent-render-feedback.md)、[M4-08d](m4-08d-mechanical-sound-acceptance.md)。
- **状态** 独立复验已验证计划传至普通建图及打印机 WAV。Qwen 洗衣机稳定性和声层的可听表现未通过。渲染修正应用后的实物对照待补。

## 2026-12-05 · Tech Leader 独立复验

在独立 Chrome 以同一 Qwen 模型、配方关闭、深度思考关闭进行对照。旧流程的洗衣机新增 7 个节点，WAV 240,000 帧、峰值 0.9031。只改提示组在脚本约一分钟观察窗口没有得到草稿，未计为成功或作为音质样本。计划组返回三层计划，两次建议后仍因引用不存在的 `motor-hum-filter` 失败。计划驱动的打印机得到三条连通路径并导出 144,000 帧、峰值 0.8831。声层状态证明图连通。预期节奏、实际听感和多次成功率仍需检验。

修正对照模式，使只改提示只发建图请求。计划字段与建图用量限本机入口实际使用，独立 HTTP 入口继续忽略计划和提示版本，并保持原快照字段。共享 TypeScript 客户端增加可选字段的正式对外接入仍需评审。

在本机的普通建图路径中把校验后的计划传给建图阶段。提示先保证计划需要的可听特征，再减少冗余节点。每组操作对应计划里的声层，显示共用控制、混音和未完成项。沿用隔离草稿及 SDK，保留旧客户端兼容路径。公开字段或事件改动先交影响说明。

固定 Qwen、关深度思考，用旧版、只改提示和计划驱动三组比较。禁用洗衣机专用配方，验证五秒洗衣机草稿和普通打印机。保存实际 WAV、可重开的图及声层对应记录，验证锁定和一次撤销。 [编排设计](../agent-orchestration-and-providers.md)

## 2026-12-05 · 计划驱动普通建图（本轮）

### 改动

- 计划随任务进入第二次调用：`CreateTaskInput` 增加可选的 `plan` 与 `promptVersion`，本地 Studio 入口（`acceptPlan`）用 `parseSoundPlan` 再校验一次后交给 Provider；独立 `/agent/tasks` 的请求体没变，旧客户端不受影响。
- `buildPrompt` 三档：`legacy`（本轮之前的提示）、`features`（先做计划里的听觉特征再精简，但没有计划内容）、`features + plan`（附上已校验的计划 JSON，要求按层给每个声层独立音频路径，节点用 `<层 id>-` 前缀）。
- 新增 `apps/anae-editor/src/plan-coverage.ts`：按节点前缀把草稿归到计划声层，取不到前缀时按模块回退；已在工程里的节点不参与归属。面板显示「声层对应」，对话写一行完成/缺口。
- 实验开关：`?recipes=off` 关闭洗衣机等配方，`?flow=old|prompt|plan` 选三组对照。需要模型修正时仍沿用原来的一次追加（`repairDraftInstruction`）。

### 真实 Qwen 三组对照（固定 `qwen3.8-omni-flash`，深度思考关，配方关闭）

| 用例 | 计划 | 实际建图 | 声层对应 | 草稿 WAV |
| --- | --- | --- | --- | --- |
| 洗衣机 · 旧流程 | 无 | 6 节点 | — | 240,000 帧、峰值 0.759 |
| 洗衣机 · 计划驱动（成功那次） | 3 层：电机、翻滚、水流（翻滚与水流共用节奏） | 11 节点，`motor-`／`tumble-`／`water-`／`rhythm-`／`mixer-` 前缀清楚 | 3 层全部完成（2／4／4 个节点） | 240,000 帧、峰值 0.963 |
| 洗衣机 · 计划驱动（另 3 次） | 每次 3 层 | 0 节点：模型给出非法调用 | — | — |
| 打印机 · 旧流程 | 无 | 6 节点 | — | 144,000 帧、峰值 0.869 |
| 打印机 · 计划驱动 | 3 层：电机、齿轮、纸张 | 11 节点 | 齿轮 3 个、纸张 2 个完成；电机没有接到输出 | 144,000 帧、峰值 0.911 |

成功那次的可重开工程与 WAV：`work/prog-m408e/downloads/plan-washer.soundgraph`、`plan-washer-draft.wav`、`plan-washer-applied.wav`。声层对应的核对：工程里 `motor-osc → motor-filter → mixer`、`tumble-burst → tumble-resonator → tumble-gate → mixer`、`water-noise → water-filter → water-gate → mixer`，共用节奏是 `rhythm-lfo → tumble-gate` 与 `water-mod-lfo → water-gate`。把计划层 id 按名字还原（motor／tumble／water）离线复核，结果是 3 层全部完成（2／4／4 个节点，`work/prog-m408e/coverage-check.mjs`）。

### 失败记录

- 5 次计划驱动的洗衣机里 3 次建图失败：两次 `calls[N].parameters.resonance is not declared by anae.bandpass`，两次引用不存在的节点（`lowpass-filter`、`gain-wash`）。追加的一次修正也没能救回来。这是模型侧的错误，计划本身每次都通过了校验。
- 打印机计划驱动一次成功；旧流程的打印机一次成功。
- 关掉配方后，旧流程的洗衣机只用 6 个节点，没有分层前缀；计划驱动成功那次的节点数翻倍但四层结构清楚。

### 本轮发现并修掉的两个问题

1. 默认画布保留下来的 `osc` 被按模块归到「电机」层，导致覆盖率把电机误判成「没有接到输出」。现在 `planCoverage` 接收草稿前已存在的节点并排除它们，新增单测覆盖。
2. 渲染检查的修正操作没有进入提交的操作列表：草稿检查后加了 `draft-trim`，应用时只提交模型原始操作，应用后导出峰值 1.0 而草稿是 0.963。现在修正操作并入草稿操作，应用和撤销提交的是同一张图。修复后的完整复跑列为待验（见下）。

### 测试与构建

| 命令 | 结果 |
| --- | --- |
| `node --test tests/agent/plan-driven-build.test.ts` | 4 项通过 |
| `node --test tests/anae-editor/plan-coverage.test.ts` | 4 项通过 |
| `npm test` | 471 项通过 |
| `python -m unittest discover -s tests/contracts -p "test_*.py"` | 11 项通过 |
| `npm run build:editor`、`npm run build` | 均通过 |

### 复跑

```powershell
npm run dev:studio -- --port 5180 --strictPort
chrome.exe --headless=new --remote-debugging-port=9333 --user-data-dir=work/prog-m408e/chrome about:blank
node work/prog-m408e/runs.mjs        # 旧流程、计划驱动、打印机、深度思考对照
node work/prog-m408e/retry.mjs       # 计划驱动的重试与失败记录
node work/prog-m408e/plan-washer.mjs # 成功那次：应用、保存工程、导出两份 WAV
```

结果在 `work/prog-m408e/m4-08e-runs.json`、`m4-08e-retries.json`、`m4-08e-plan-washer.json`。

### 待验

- 修正操作并入提交后的完整复跑（同一句话应得到草稿与应用后一致的 WAV）。
- 计划驱动洗衣机的成功率偏低（5 次里 2 次成功），需要换更稳的提示或让修正能针对非法参数再试一次。
