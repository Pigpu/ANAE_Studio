# 贡献指南

从 [STATUS](docs/STATUS.md) 确认已实现功能，阅读 [ARCHITECTURE](docs/ARCHITECTURE.md) 确认边界，在 [任务目录](docs/development/tasks/README.md) 认领一个有验收条件的任务。使用 Coding Agent 时把任务路径、分支或 worktree、允许修改的路径和适用的契约一起传给它。任务卡是交接记录。

## 分工与 Git

ANAE_Studio 当前从 `soundgraph` 继续 M2-R。查看 [GitHub 分支与开发计划](docs/development/github-branches.md) 可核对开发阶段、历史分支和下一阶段的验收基线。

A 负责 Core、SoundGraph、SDK、契约、后端、Agent Runtime 和音频反馈。B 负责 Studio、Mock 应用接入、官方插件、工作台、适配器和听评。契约和 ADR 需要两方审阅。跨负责人范围的改动先与对应负责人确认。

仓库接入 GitHub 后，在功能分支提交小型 PR，分支命名可用 `feat/<task-id>-<topic>`。多人或多个 Coding Agent 同时工作时，为每个任务选用独立分支和目录。创建 worktree 前检查 `git status --short --branch`，确认已有修改和路径，示例如下。

```powershell
git worktree add -b feat/sk-010-core ../sonic-kiln-sk-010 main
```

用 PR 描述说明接口、影响路径、已跑检查、已知问题和交接。公共接口改动同时提交 Schema、类型、测试和示例。破坏性变更注明兼容性与迁移，取得两位开发者人工批准后合并。只在明确授权时推送或发布。

## 验证与交接

从仓库根目录运行[公共契约检查](docs/contracts/README.md#兼容性与本地验收)。按任务卡运行应用或模块验收。涉及声音时保留实际输出及人工听评记录。提交研究或外部素材前记录来源、许可和署名。

完成后更新任务卡及 [PROGRESS](docs/PROGRESS.md)。实现或验收状态变更同步 [STATUS](docs/STATUS.md)。需要改变架构时新增或替换 [ADR](docs/adr/0001-contract-first-modular-monolith.md)，记录背景、决策、影响、验收和审批状态。

## 仓库管理员配置

当前协作仓库为 [ANAE_Studio](https://github.com/cks-aoba/ANAE_Studio)。将 `.github/CODEOWNERS` 的说明行替换为真实、具有仓库写权限的账号或团队。启用目标分支的 PR 审查要求，并在首次成功运行后选择实际显示的 `contracts` 检查为合并条件。仓库根许可证由维护者确认。[GitHub CODEOWNERS 说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)
