# 进度

## 2026-11-29 · 仓库协作规则

- 根目录 AGENTS.md 已调整为适用于维护者、贡献者和 Coding Agent 的协作规则。统一从 AGENTS.md 和任务卡进入新开发任务。
- 已检查仓库文档中相关引用，8 项契约测试通过。

## 2026-11-29 · 并行开发交接

- 已补齐 [Developer A 开发路线](development/developer-a-roadmap.md)和 [Developer B 交接单](development/developer-b-handoff.md)。双方先评审共同契约与事件示例，再从同一个提交各自开分支。
- 已读取 [AudioForge](https://github.com/cks-aoba/AudioForge) 远端的 `main` 初始提交。协作草案通过独立分支评审，状态仍为待人工确认。
- 本地复验 8 项契约测试通过。两份本地论文 PDF 的 SHA-256 与 arXiv 对应版本一致。

## 2026-11-29 · 架构与协作草案

- [SK-000](development/tasks/sk-000-architecture.md) 已准备评审。定位为面向程序化音频合成与声音设计的 Agent 原生开源框架。架构加入 Domain Pack 边界，核心契约覆盖时间事件、参数调制和通用节点。
- 发布待审的 0.1.0 公共契约草案。新增 Schema、TypeScript 签名、演示数据、契约测试、CI 配置和协作规范。具体实现与已知问题见 [STATUS](STATUS.md)。
- 本地环境为 Node.js 24.18.0、npm 11.16.0、Python 3.12.7、Git 2.56.0。契约测试 8 项通过，本机 TypeScript 6.0.3 检查通过，CI YAML 可解析，76 个本地文档链接和锚点已验证。npm registry 在本地受限，类型检查使用现有 VS Code 编译器。当前目录没有 Git 元数据。
- 待人工批准后认领 Core 和 Studio/Mock 小切片。已有的 [CLAP 短音验证](research/technical-feasibility.md#1-先跑通-clap-并检验短音信号)仍是独立研究任务。M0 试听页、运行时行为测试、实际音频和听评待实施。

## 已有研究

已完成两篇参考论文与许可核查，见[论文分析](research/paper-analysis.md)。之前的环境检查发现 Python 中可用 NumPy，未找到 PyTorch、Transformers 和 SoundFile。
