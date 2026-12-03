# M2-51 · SoundGraph 升级收口与 Core／SDK 交接

- **负责人** Developer A，Developer B 审阅共享接口和 Mock 样例。
- **前置** [M2-31](m2-31-manual-prototype-acceptance.md)、[M2-49](m2-49-formal-project-pilot.md) 的隔离用例、[M2-50](m2-50-author-reusable-subgraph.md)。
- **状态** SDK 流程通过独立复验。交接文档仍依赖 Git 未收录的本地样例，需 [M2-51b](m2-51b-portable-sdk-handoff.md) 后由 Developer B 复跑并审阅。

## 执行交接

- 依据升级方案的十项验收，逐项标记已验证、待评审或延期，关联到可运行样例及真实 WAV。列清旧工程格式、正式格式状态、公开参数和已知限制。统一一份开发者启动命令和样例路径，避免历史工作目录依赖。
- 用现有公共 SDK 跑一条与未来 Agent 共用的流程：查模块、读图、提交一个有效改参、读取提交事件，覆盖过期修订和锁定拒绝。对照现有真实音频适配器与可替换测试替身的接口行为。补上同一资产两次运行和变更或停止一路时另一路不受干扰的复验依据。测试替身的事件标明来源。
- 范围为 `docs/contracts/`、架构升级文档、开发交接文档和测试／样例。公共契约如需调整，提交影响说明供评审。正式前端目录、真实模型和 Agent 服务留在后续里程碑。M4 主开发的放行条件仍是升级闭环完成与人工确认。
- 运行公共契约、类型检查、全套测试及编辑器构建。交付清单、复跑指南和未通过项的回退说明。

## 2026-12-03 · 交接记录

- 新增 [`docs/development/core-sdk-handoff.md`](../../development/core-sdk-handoff.md)：十项验收登记、SDK 流程、样例／WAV、兼容状态、待确认事项和 Agent 开工前检查清单。
- 新增 `tests/anae-editor/sdk-handoff.test.ts`：使用真实 Core 和公共 `createPreviewEngine`，注入测试替身渲染器，覆盖模块查询、读图、有效改参、`lastCommit`、过期修订和锁定拒绝。
- 更新 [`soundgraph-upgrade.md`](../../development/soundgraph-upgrade.md) 的十项验收状态，全部标记为已验证或已验证（试用／隔离），并链接交接文档。
- 真实 Web Audio 适配器证据沿用 M2-42／M2-46／M2-49／M2-31 的实际 WAV；两实例隔离和停止一路保留另一路输出的依据见交接文档。
- 公共 SoundGraph 0.2.0、SDK 方法名和命令格式未改；v4 包装仍是待评审提案，Agent 真实模型／服务未接入。
- 运行 `node --test tests/anae-editor/sdk-handoff.test.ts`、全套测试、契约、契约类型检查和编辑器构建，结果见交接文档。
