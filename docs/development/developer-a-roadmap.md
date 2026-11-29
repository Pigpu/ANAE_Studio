# Developer A 开发路线

第一条交付是 **读取一个 SoundGraph，提交一次改参，让人听见结果**。以 [SK-000](tasks/sk-000-architecture.md) 评审通过的契约为基线，先跑通 [SK-010](tasks/sk-010-core.md) 的最薄路径。下面是实现顺序和验收点，各小步单独提交。

## 0. 与 B 对齐共同输入输出

一起看 [公共契约](../contracts/README.md) 和 [tone-session 示例](../contracts/examples/tone-session.json)，确认三个问题。初始工程能读到什么，改参成功后返回什么，前端从哪里知道可以更新界面。用示例验证一次 `0 → 1` 的修订变化和 `graph.committed` 事件。把确认的 Git 提交记到两张任务卡，再从同一基线开各自分支。

## 1. SoundGraph 先做可验证的数据

在 `packages/soundgraph` 读入示例的初始工程和模块定义。Schema 检查数据形状，SoundGraph 校验不同对象之间的关系，例如节点引用的模块版本有没有注册、连线端口方向和信号类型是否匹配、参数是否在该模块的范围内。先用现有示例做正例，再用一个不存在的端口和一个超范围频率做反例。这个阶段可以直接用测试观察结果。

## 2. ANAE Core 与 SDK 打通一次编辑

在 `packages/anae-core` 和 `packages/sdk` 先接通 `readGraph`、`graph.apply` 里的 `parameter.set`，以及提交事件。可用独立的单操作测试把示例里的频率从 440 Hz 改到 880 Hz。成功后返回新修订号，提交事件只发一次。再覆盖越界、过期修订、锁定与同命令重试，确认失败后图保持原值。首个 PR 可以只到这里。随后补齐切片需要的连线和包络操作，再用完整示例验证一次批量提交。

## 3. Web Audio 渲染一个可听短声

在 `packages/renderer-webaudio` 将示例里的振荡器和增益编译成 Web Audio 节点。先做用户点击试听、停止和重复播放，再用同一编译逻辑离线渲染 WAV。核对频率变化听得见、停止能释放旧节点、WAV 时长和峰值符合预期。A 维护独立的测试入口，B 可以继续用 Mock 开发。

## 4. 与 B 接上同一页面

[SK-030](tasks/sk-030-runtime-integration.md) 用同一个 Studio 执行同一条改参命令。先接 Mock 看图和事件，再接真实引擎听声音。切换发生在应用组装入口。集成 PR 先验收这一条路径，再讨论后续扩充。

## 后续模块的进入条件

| A 负责的模块 | 什么时候开始 |
| --- | --- |
| 插件 SDK | Core 和渲染切片跑通后，与 B 选一个官方模块验证注册、发现、调参与真实渲染。 |
| Agent Runtime 与 API | 同一 SDK 能稳定编辑和回放事件后，先接一个受限的文本建图或改参工具调用。 |
| CLAP 与参数优化 | 可以独立走[短音实验](../research/technical-feasibility.md)。注入引擎前先验证评分是否能区分对照声音，并比较人工试听。 |

给 B 的可转发交接见 [Developer B 交接单](developer-b-handoff.md)。
