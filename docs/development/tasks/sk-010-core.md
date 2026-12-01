# SK-010 · 真实 Core 与试听切片

此卡保留历史实现及测试细节。现行任务为 [M0-01 试听](m0-01-preview.md)、[M0-02 工程编辑](m0-02-graph-edits.md)和 [M1-01 WAV 导出](m1-01-wav-export.md)。交付状态以[任务索引](README.md)为准。

- A 负责。
- 目标为将示例 SoundGraph 校验、提交一次合法改参，并在浏览器中从明确手势触发低音量试听和停止。验证离线 WAV 产物。
- 可修改 `packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/`、本任务的测试和 `apps/engine-lab/` 的最小验收入口。涉及公共契约时另开共同评审任务。
- 依赖获批的 [0.1.0 契约](../../contracts/README.md)和 [tone-session 示例](../../contracts/examples/tone-session.json)。在 core 测试入口运行，不依赖 Studio。
- 验收需覆盖无效端口、非法参数、锁定层、过期修订、重复命令、取消与旧节点释放。试听验收对比改参前后的真实短声，检查 WAV 非静音、时长、峰值与样本有限值。
- 本地实验页已支持读取、校验、手动和指令改参、试听和离线 WAV 导出。完整运行时日志和 Studio 集成待实施。用户可从 [README](../../../README.md#try-the-engine-lab) 启动并试听，下载结果可用于后续 CLAP 研究。

## SoundGraph 独立验收

先看[实验页的配方](../../../apps/engine-lab/src/example.ts)。正弦波节点 `osc` 的 `frequency` 是 440 Hz。连线从 `osc.audioOut` 到增益节点的 `amp.audioIn`，工程输出是 `amp.audioOut`。

在项目根目录运行：

```powershell
node --test packages/soundgraph/src/index.test.mts
```

[独立测试](../../../packages/soundgraph/src/index.test.mts)直接调用 SoundGraph 校验器。合法配方通过，未知模块返回 `UNKNOWN_MODULE`，连到不存在的输入端口和 9000 Hz 越界频率均返回 `INVALID_GRAPH`。4 项通过。用户已验收，SoundGraph 在本地分支 `feat/sk-010-modules` 单独提交为 `e2b4b08`。

浏览器验收使用实验页的「SoundGraph 校验演示」。选择一个用例并点击「校验」，观察真实错误码和信息。演示使用配方副本，当前工程可继续试听和编辑。

## ANAE Core 独立验收

[Core 测试](../../../packages/anae-core/src/index.test.mts)覆盖合法修改、新版本与提交事件、非法批量修改、旧版本冲突、锁定层和重复请求。运行 `node --test packages/anae-core/src/index.test.mts` 可复现，5 项通过。

在实验页把频率改为 880 Hz，点击「保存纯音」，展开「最近一次 Core 事件」。然后点「用旧版本保存」。应看到 `REVISION_CONFLICT`，当前频率、工程版本和最近一次成功提交事件保持原值。Core 已单独提交为 `dde8ec3`。

## 本地指令与试听

在 Engine Lab 输入「做一个激光音」，点击「运行并试听」，可听到 0.2 秒短声。展开「查看指令生成的工程补丁」可看到 `1200 → 150 Hz` 包络和计划使用的工程修订号。接着输入「把音量调到 40%」，扫频保留且工程增益改为 `0.4`。输入「把频率改成 9000 Hz」应被 Core 拒绝，工程修订号不变。

[本地指令模块](../../../apps/engine-lab/src/local-command.ts)生成 0.1.0 契约的操作。实验页负责绑定目标工程与修订号，用现有 SDK 提交并试听。激光指令同时设置本次试听时长，该值暂由实验页管理。公共接口无需变更。Chrome 验证实际输出和错误处理。已提交为 `01aaa51`。

## 离线渲染与 WAV

在 Engine Lab 保存纯音或激光音后，点击「下载当前工程 WAV」。下载文件名包含已保存的工程修订号。实验页使用 48 kHz、16 位、单声道 PCM。打开文件核对声音，并和实验页试听对照。导出保留工程增益，试听另有低音量上限。

[SDK](../../../packages/sdk/src/index.ts) 实现现有 `AudioEngine.render`。渲染开始前核对当前修订，使用 Core 快照。试听和离线共用[节点及包络调度](../../../packages/renderer-webaudio/src/index.ts)，离线走 `OfflineAudioContext` 并编码为 [WAV](../../../packages/renderer-webaudio/src/wav.ts)。产物引用关联修订号，实验页用一次性本地 Blob 完成下载。当前格式限定为单声道 44.1 或 48 kHz，时长 0.08 到 2 秒。

Chrome 实际下载并校验 0.5 秒的纯音和 0.2 秒的下降扫频。文件非静音，扫频峰值约 0.60，修改未保存的输入框不影响导出。详见[进度记录](../../PROGRESS.md#2026-11-30--离线渲染与-wav-导出)。
