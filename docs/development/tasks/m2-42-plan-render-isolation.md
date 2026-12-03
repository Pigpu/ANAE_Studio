# M2-42 · 验证同一计划的两次播放彼此独立

- **负责人** Developer A。
- **依赖** M2-41 自测及实际 WAV 对照通过。
- **状态** 双路播放、离线重叠渲染和 M2-40b 返修均通过 Tech Leader 独立复验。 [复验记录](../../PROGRESS.md#2026-12-03--fm共振与只读类型独立复验)

## 执行交接

- **目标** 用同一份只读计划发起两次独立运行，证明其中一次停止或重播时，另一份运行的播放、声音输出及随机行为保持一致。先用这个可复跑场景固定未来运行实例的验收条件。
- **范围** `tests/anae-editor/execution-plan-render.test.ts`、`tests/fixtures/plan-render/`、本卡和进度。复用 M2-41 的测试入口、现有 `startPreview`、停止句柄和离线渲染。每次运行使用独立的渲染状态。显式覆盖两个运行同时存活，避免靠连续调用证明隔离。
- **验收** 先得到 B 单独运行的基线，再交错启动 A 和 B。停止或重播 A 后，验证 B 仍在播放，只释放 A 的资源。另用同一份带固定种子的计划发起交错离线渲染，对比 B 与独立基线的真实 WAV，记录两个运行的 start／stop 顺序和测试结果。若发现旧播放机制存在共享状态问题，给出复现并返交 Tech Leader。
- **整批复测** 运行定向测试及 `npm.cmd test`，按 [M2-37](m2-37-webaudio-routing-integration.md) 的命令复跑契约、类型检查和编辑器／CLAP 构建。用默认编辑器实际核对旧工程的试听、停止和导出。结合 M2-41 的 WAV 对照提交证据。回退只撤本项新增验证。生产默认路径、跨包公开入口和通用 Runtime API 留到独立评审。

## 2026-12-03 · 实施与验证记录

### 验证入口

- [harness.ts](../../../tests/fixtures/plan-render/harness.ts) 增加 `previewSessions`：用两个独立 `createWebAudioPreview` 渲染器、同一 AudioContext 宿主，从同一 `plan.snapshot` 启动 A 和 B。
- 浏览器脚本 `work/m2-41/plan-render.mjs` 同时完成 M2-41 离线对照和本项播放隔离。两个运行各自持有 `PreviewSession` 和停止句柄。

### 播放顺序与结果

```text
start:A
start:B
stop:A
finished:A
alive:B=true
stop:B
finished:B
```

- A 和 B 同时存活 150 ms；停止 A 后再等 250 ms，A 的 `finished` 已结算，B 仍未结束。
- B 继续发声到自己的 1 秒会话，随后手动停止；监测和会话没有因 A 停止而结束。
- 顺序与结果在 [result.json](../../../work/m2-42/result.json)，预览函数源码在测试入口。

### 离线交错

同一份 `fixedSeedNoiseGraph` 计划快照：

1. 先渲染 B 单独基线。
2. 依次启动 A1、B1、A2、B2，四个离线渲染同时存活，顺序记录为 `start:A1`、`start:B1`、`start:A2`、`start:B2`。
3. 等待四路完成，比较 B1、B2 与基线。

| 文件 | 采样率 | 声道 | 帧数 | SHA-256 |
| --- | --- | --- | --- | --- |
| `noise-baseline.wav` | 48 kHz | 1 | 48,000 | `4b638e6b…` |
| `noise-interleaved-b1.wav` | 48 kHz | 1 | 48,000 | `4b638e6b…` |
| `noise-interleaved-b2.wav` | 48 kHz | 1 | 48,000 | `4b638e6b…` |
| `noise-interleaved-a1.wav` | 48 kHz | 1 | 48,000 | 与基线相同 |
| `noise-interleaved-a2.wav` | 48 kHz | 1 | 48,000 | 与基线相同 |

A1、A2 也与基线逐字节一致，说明同一计划两次运行的固定种子噪声没有串扰。

### 自动检查

- M2-41 的 `execution-plan-render.test.ts` 6 项通过；`npm.cmd test` 268 项通过。
- 本项没有新增生产代码，只新增测试入口和本地浏览器脚本。
- 回退只撤 `previewSessions`、隔离脚本和对应结果，保留 M2-41 的 WAV 对照。

### 已知问题

- “同时播放”是在同一页面、同一 AudioContext 宿主中的两个渲染器实例；不是通用 Runtime 的多实例会话。
- 停止隔离用 `PreviewSession.finished` 判断，没有对扬声器输出做声学录音。
- 浏览器脚本依赖 Chrome 的音频自动播放策略；复跑时使用允许自动播放的测试浏览器配置。
