# SK-000 · 架构与协作规范

- 目标为明确领域无关的产品边界、两人分工、模块依赖、接口草案和第一阶段验收。
- A 负责提交架构及契约草案，B 评审独立开发、事件消费、插件和适配边界。
- 允许修改根说明、`docs/`、`packages/contracts/`、`tests/contracts/`、`.github/` 和现阶段的局部 AGENTS.md。Core 与 Studio 目录先各保存模块工作说明。
- 依赖 [架构草案](../../ARCHITECTURE.md)、[0.1.0 契约草案](../../contracts/README.md)及现有研究记录。
- 验收者运行 Schema 验证、正反例和静态类型检查，核对两个后续任务有独立路径和共同示例。让新对话仅凭 README、STATUS、AGENTS 及一张任务卡复述可做的工作和验收方式。
- 状态为草案待人工评审。批准契约与 ADR 后才认领实现任务。GitHub 活动还需实际仓库及可验证的维护者账号。

## 本次交付文件

| 类别 | 更新或新增 |
| --- | --- |
| 仓库引导 | `README.md`、`AGENTS.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`.gitignore` |
| 产品和架构 | `docs/PROJECT.md`、`docs/ARCHITECTURE.md`、`docs/ROADMAP.md`、`docs/STATUS.md`、`docs/PROGRESS.md`、`docs/research/technical-feasibility.md` |
| ADR 和任务 | `docs/adr/0001-contract-first-modular-monolith.md`、`docs/adr/0002-plugins-domains-and-adapters.md`、`docs/development/tasks/README.md`、`sk-000-architecture.md`、`sk-010-core.md`、`sk-020-studio-mock.md`、`sk-030-runtime-integration.md` |
| 模块指南 | `packages/contracts/AGENTS.md`、`packages/anae-core/AGENTS.md`、`apps/studio/AGENTS.md` |
| 契约与检查 | `docs/contracts/README.md`、`docs/contracts/anae-0.1.0.schema.json`、`docs/contracts/examples/tone-session.json`、`packages/contracts/src/index.ts`、`packages/contracts/tsconfig.json`、`tests/contracts/test_examples.py`、`tests/contracts/types.ts` |
| GitHub 协作 | `.github/CODEOWNERS`、`.github/PULL_REQUEST_TEMPLATE.md`、`.github/ISSUE_TEMPLATE/development_task.md`、`.github/workflows/contract-checks.yml` |

公共接口变化为新增 0.1.0 草案，尚未进入发布版本。代码接手者从示例图、合法命令与三种任务终态开始，按相同契约独立实现，不将示例事件或产物标记为实测结果。
