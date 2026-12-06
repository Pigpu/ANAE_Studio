# ANAE Core 技术报告

2026-12-05 · 功能分支 `agent-real-model-validation` · 已提交基线 `a04c505`。文中涉及量化前峰值和草稿产物回收的改动在待验收工作区。报告依据源码和已有试验记录编写。

## Core 管什么

`packages/anae-core` 管工程状态。它接受一批工程操作，检查修订号、锁定范围、参数和连线，整批通过后提交新修订。实际发声由 `packages/renderer-webaudio` 负责。浏览器编辑器用公共 SDK 把两者接起来。平时说「ANAE 能不能做出这个声音」，要同时检查图能否表达、编辑器是否接得出来、渲染器是否按连接发声。 [Core 源码](../../../packages/anae-core/src/index.ts) · [SDK](../../../packages/sdk/src/index.ts) · [编辑器引擎入口](../../../apps/anae-editor/src/engine.ts)

## 从改图到导出有哪几层

| 层 | 当前实现 |
| --- | --- |
| ANAE Core | 读工程快照，查询模块及版本，验证并提交 `graph.apply`。支持增删节点、修改连线、设置参数与包络、声层和节点锁、增删时间线事件、设置输出。 |
| 公共 SDK | 向编辑器提供读图、查目录、应用操作、启动试听和离线渲染。渲染前核对请求的工程修订号，并把 Core 中的有效快照交给渲染器。 |
| SoundGraph 执行计划 | 校验并按依赖排列节点，为当前渲染生成只读快照。浏览器编辑器默认走执行计划，保留旧渲染路径用于对照。 |
| Web Audio 渲染器 | 解析节点与端口，创建 Web Audio 信号链，安排参数与事件。实时路径可试听，`OfflineAudioContext` 按指定时间和声道离线渲染。 |
| 浏览器编辑器 | 负责画布、试听会话、素材绑定、工程文件、草稿、一次撤销及产物导出。模型接入也在这里组织，应用和人工编辑共用同一 SDK。 |

[工程操作](../../../packages/contracts/src/index.ts) · [SDK 实现](../../../packages/sdk/src/index.ts) · [执行计划](../../../packages/soundgraph/src/execution-plan.ts) · [Web Audio 渲染](../../../packages/renderer-webaudio/src/index.ts)

## 一次编辑怎样提交

每条 `graph.apply` 带 `graphId`、`commandId`、`expectedRevision` 和操作数组。Core 先验证请求。已经成功的命令用相同 ID 和内容重放时，返回原来的结果。相同 ID 改了内容会拒绝。新命令的修订号与当前工程不符时，返回 `REVISION_CONFLICT`。节点或声层被锁时，受影响的操作返回 `LOCKED_SCOPE`。

Core 把整批操作作用于候选图，并校验最终图。全部通过才替换当前快照、将修订加一并记录 `graph.committed`。保存文件、草稿确认和撤销由编辑器发起。Agent 的应用步骤仍受相同的修订和锁规则约束。 [Core 事务代码](../../../packages/anae-core/src/index.ts) · [引擎契约](../../contracts/README.md)

## 现在能合成与导出什么

- 已接入正弦、FM、白噪声、粉红噪声、短噪声脉冲和采样播放器等声源。可使用低通、高通、带通、陷波、均衡、共振、失真、延迟和混响，也有增益、混音、声像、压缩、限幅、Gate 和 LFO。精确模块 ID、参数范围、端口及版本以目录为准。 [编辑器模块目录](../../../apps/anae-editor/src/engine.ts)
- 图中可以混合多条声路，用包络调度参数，也可通过控制线让同一 LFO 调节多路增益。浏览器播放实际的 Web Audio 信号，离线导出支持 44.1 或 48 kHz 的 PCM16 WAV。输入时长范围为 0.08–30 秒。 [路由](../../../packages/renderer-webaudio/src/graph-routing.ts) · [调度与渲染限制](../../../packages/renderer-webaudio/src/index.ts) · [WAV 编码](../../../packages/renderer-webaudio/src/wav.ts)
- 待验收工作区在 PCM16 编码前计算所有声道的真实峰值。这个数随 WAV 走本机产物存储，草稿检查可以读取并在过载时插入增益后重渲染。计算依据为 `0.85 / 原始峰值`。应用后保留这一级增益。公共 `RenderResult` 沿用原字段。 [渲染与峰值](../../../packages/renderer-webaudio/src/index.ts) · [草稿电平](../../../apps/anae-editor/src/draft-check.ts) · [本机产物](../../../apps/anae-editor/src/engine.ts)

## 已有试验能说明什么

| 证据 | 实测及范围 |
| --- | --- |
| 手工图在真实 Chrome 渲染 | 五秒、48 kHz、240,000 帧。翻滚和水声共用约 0.90 Hz 的控制，两条支路各自测得起伏，翻滚在尾段仍有信号。说明当前声源、滤波、增益及控制连接能实现这条声路。 |
| 脚本替身制造过载 | 两条正弦相加。量化前峰值 1.906 降至 0.850，修正后零满刻度样本。两份 96,000 帧的草稿和应用后 WAV 逐样本一致。一次撤销恢复原工程。 |
| 真实 Qwen 草稿 | 历史样本的翻滚节点是 0.05 秒脉冲，且未连接共享控制。渲染器保留了这个结构，翻滚在 1–2 秒和 3–5 秒测得全零。另有真实草稿证明峰值修正生效，但翻滚仍可能过短或被混音盖住。 |
| 听感与宿主 | 人工能否稳定辨认目标音效仍需试听。以上是浏览器实现和浏览器测量。Godot、Unity、DAW 的正式 Runtime 与交付另有路线任务。 |

[手工图与模型输出对照](../tasks/plan/m3-text-agent.md#m3-04-四层定位对照) · [电平验收](../tasks/m4-08d-mechanical-sound-acceptance.md) · [真实草稿记录](../tasks/m4-08e-plan-driven-generation.md) · [宿主路线](../tasks/plan/m6-ecosystem-runtime.md)

洗衣机样例已能在当前 Core、SoundGraph 和 Web Audio 上实现持续翻滚与共用控制。生成版必须先建立正确的声路，再检查电机和翻滚的混音比例。现有证据支持优先修正这条生成链路。若手工版和程序明确生成的同结构版本在实测时出现不同的声音，再沿图快照、执行计划和渲染逐层定位。
