# SK-010 · 真实 Core 与试听切片

- A 负责。
- 目标为将示例 SoundGraph 校验、提交一次合法改参，并在浏览器中从明确手势触发低音量试听和停止。验证离线 WAV 产物。
- 可修改 `packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和该任务自己的 Core 运行时测试。涉及公共契约时另开共同评审任务。
- 依赖获批的 [0.1.0 契约](../../contracts/README.md)和 [tone-session 示例](../../contracts/examples/tone-session.json)。在 core 测试入口运行，不依赖 Studio。
- 验收需覆盖无效端口、非法参数、锁定层、过期修订、重复命令、取消与旧节点释放。试听验收对比改参前后的真实短声，检查 WAV 非静音、时长、峰值与样本有限值。
- 状态为待认领。后续可将固定波形与扫频原型纳入独立 CLAP 研究任务。
