# 项目状态

最近更新于 2026-11-29。当前阶段为 [SK-000 架构与协作规范](development/tasks/sk-000-architecture.md)。架构和公共契约为草案，待两位维护者评审。

| 部分 | 当前状态 | 核验依据 |
| --- | --- | --- |
| 产品与架构 | 正式定位已统一。模块职责、依赖、Domain Pack、插件和 DAW 接入有文字方案。 | [PROJECT](PROJECT.md) · [ARCHITECTURE](ARCHITECTURE.md) |
| 研究与许可 | 已完成 CTAG、InstructFX2FX 文献及许可核查，CLAP 和合成搜索实验待执行。 | [研究报告](research/technical-feasibility.md) |
| 公共契约 | 0.1.0 草案、TypeScript 签名、Schema 及示例数据已落盘。 | [公共契约](contracts/README.md) |
| 本地检查 | Schema 与示例测试通过，TypeScript 通过本机 6.0.3 编译器检查，工作流 YAML 已解析。 | [契约验收命令](contracts/README.md#兼容性与本地验收) |
| 引擎、Studio 与 Mock | M0 尚无可运行试听页。Core、渲染器、Studio、Mock 和 Agent 均待代码实现。 | [并行任务](development/tasks/README.md) |
| 插件与外部软件 | 有清单草案及适配器边界，实际插件、WAV 分轨导入和 FL Studio 兼容性待验证。 | [ADR 0002](adr/0002-plugins-domains-and-adapters.md) |
| GitHub | 已创建 AudioForge 仓库，默认分支有初始提交。用独立分支评审协作基线。CODEOWNERS 待真实账号，远端 CI 与分支保护待验证。 | [AudioForge](https://github.com/cks-aoba/AudioForge) · [贡献指南](../CONTRIBUTING.md) |

批准架构和契约版本后，A 与 B 可分别认领 SK-010、SK-020。第一条集成验收要求以相同图、命令和事件契约切换引擎，并试听一个实际渲染的短声。长期领域范围适用于设计边界，首条集成路径的业务规模按任务卡控制。
