# Sonic Kiln — 协作开发规则

本文件记录适用于所有维护者、贡献者和 Coding Agent 的仓库协作约定。

Sonic Kiln 是面向程序化音频合成与声音设计的 Agent 原生开源框架。ANAE Core 与领域无关。科幻、机械、电子和交互声音是首批验证对象。领域术语和配方放在 Domain Pack，外部音频软件接入放在各自 Adapter。

## 工作规则
- 开始任务前读 [PROJECT](docs/PROJECT.md)、[ARCHITECTURE](docs/ARCHITECTURE.md)、[ROADMAP](docs/ROADMAP.md)、[STATUS](docs/STATUS.md)、[PROGRESS](docs/PROGRESS.md)，再读对应[任务卡](docs/development/tasks/README.md)、接口契约及路径上适用的局部 AGENTS.md。仓库文档提供交接上下文。只执行用户明确批准的小阶段。
- 每次先解释目标、相关概念、拟修改文件和验收办法；涉及架构变更先征求用户意见。每次完成后列出变更、实际运行的测试及结果、未解决问题、用户可亲自验证的步骤，并更新 PROGRESS.md。
- 先通过契约和研究验证争议最大的边界，按路线图小步推进听得见的原型。通过人工评审才启动下一阶段。每个任务结束更新任务卡和 PROGRESS，只有实现或验证状态变化时更新 STATUS，并记录公共接口变化与接手信息。
- UI 与 Agent 仅经公共 SDK 修改 SoundGraph。禁止引用跨包内部实现。公共接口变更同一 PR 更新 Schema、类型、示例、契约测试与文档，破坏性变更须经两位开发者人工评审。架构决定写 ADR。
- 开工检查 Git 状态与任务允许的路径。并行任务优先独立分支或 worktree，保留他人未提交改动。跨负责人修改先取得确认。没有 Git 元数据时如实记录，遵守宿主权限规则。
- 采用小而可测试的模块；严格 TypeScript；参数及外部输入必须校验。测试失败如实报告，不伪造指标或听感结论。
- 音频输出音量默认较低，须用户点击触发播放；停止旧音源并释放节点；避免削波。随机噪声使用可指定种子的生成器。离线渲染与试听尽可能共享同一音频图编译器。
- 禁止让 LLM 生成并执行任意 JavaScript/Python；模型只生成受限结构化工程或补丁，须经校验。API key 只存于后端环境变量，不提交 .env 或私密素材。
- 素材须有可再分发许可，标注来源；不要复制 FL Studio 专有插件或默认素材。第三方依赖遵守许可证。
- 不自动推送 GitHub、发布包或执行破坏性 Git 操作。Git 协作见 [CONTRIBUTING](CONTRIBUTING.md)。命名尚未完成全面商标及包名检索。
